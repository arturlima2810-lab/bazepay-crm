import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFileSync, createReadStream, closeSync, openSync, fstatSync, lstatSync, constants } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase, transaction, createUser, publicUser, checkPassword, hashPassword, now } from './db.mjs';
import { createMediaStore, decodeMedia, MEDIA_TYPES, MAX_MEDIA_BODY, MediaError, safeFileName } from './media.mjs';
import { createPushManager, PushError } from './push.mjs';
import { applyAdminProvisioning, AdminProvisioningError } from './admin-provisioning.mjs';
import { initOperations, recordConversationOrigin, recordStageChange, recordConversationActivity, getConversationOperations, getOperationsSnapshot, remapConversationOperations } from './operations.mjs';
import { createIntegrationManager, IntegrationError } from './integrations.mjs';
import { initGroupOperations, observeGroupConversation, observeGroupMessage, getGroupOperationsSnapshot, updateManagedGroup, getGroupPolicy, setGroupPolicy, decideGroupMessage, getManagedGroupDetail, transferManagedGroupsOnArchive, registerSharedGroupAccess, GroupOperationsError } from './group-operations.mjs';
import { createTicketWorkflow, TicketWorkflowError } from './ticket-workflow.mjs';
import { createOperationalCenter, OperationalCenterError } from './operational-center.mjs';
import { prepareOperationalBackup, markOperationalMigration } from './operational-backup.mjs';
import { createSharedSupport, SharedSupportError } from './shared-support.mjs';

const STAGES = new Set(['lead', 'conversa', 'onboarding', 'ativo', 'perdido']);
const STATUSES = new Set(['sent', 'delivered', 'read', 'failed']);
const RANK = { sending: 0, unknown: 0, accepted: 1, failed: 1, sent: 2, delivered: 3, read: 4, received: 4 };
const MAX_BODY = 65536;
const SESSION_HOURS = 12;
const GROUP_JID = /^\d+(?:-\d+)?@g\.us$/;
const USER_JID = /^\d+(?::\d+)?@(s\.whatsapp\.net|lid|hosted|hosted\.lid)$/;
const HISTORY_STATUSES = new Set(['idle', 'requested', 'syncing', 'complete', 'partial', 'paused', 'unavailable', 'error']);
const TICKET_STATUSES = new Set(['open', 'in_progress', 'waiting', 'resolved']);
const TICKET_PRIORITIES = new Set(['normal', 'high', 'urgent']);
const REQUEST_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TRAINING_FILE = /^(rotina|whatsapp|conversas|seller-ativo|agenda|resultados)-v1\.(mp4|jpg|vtt)$/;
const TRAINING_MIME = Object.freeze({mp4:'video/mp4',jpg:'image/jpeg',vtt:'text/vtt; charset=utf-8'});
const dummyHash = hashPassword(randomBytes(32).toString('hex'));
const VIEW_ONCE_ERROR='Mídia de visualização única. Abra no WhatsApp do celular.';
class ApiError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
function fail(status, code, message) { throw new ApiError(status, code, message); }
function string(value, label, max = 120, optional = false) {
  if (optional && (value === undefined || value === null)) return '';
  if (typeof value !== 'string' || (!optional && !value.trim()) || value.length > max) fail(400, 'INVALID_INPUT', `${label} inválido.`);
  return value.trim();
}
function iso(value, label) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) fail(400, 'INVALID_INPUT', `${label} inválido.`);
  return new Date(value).toISOString();
}
function phone(value) {
  const result = string(value, 'Telefone', 30).replace(/[\s()+.-]/g, '');
  if (!/^\d{8,15}$/.test(result)) fail(400, 'INVALID_INPUT', 'Use telefone com DDI e DDD.');
  return result;
}
function password(value) {
  if (typeof value !== 'string' || value.length < 12 || value.length > 256) fail(400, 'INVALID_PASSWORD', 'A senha precisa ter entre 12 e 256 caracteres.');
  return value;
}
function email(value) {
  const result = string(value, 'E-mail', 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result)) fail(400, 'INVALID_INPUT', 'E-mail inválido.');
  return result;
}
function parseTags(value) {
  if (!Array.isArray(value) || value.length > 20) fail(400, 'INVALID_INPUT', 'Use até 20 etiquetas.');
  return [...new Set(value.map(t => string(t, 'Etiqueta', 40)))];
}
function chatType(r) { return r?.chat_type === 'group' || GROUP_JID.test(r?.external_id || '') ? 'group' : 'direct'; }
function providerName(value) { return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 120) : ''; }
function personName(value) {
  const name = providerName(value);
  return !name || /^(?:Contato|Grupo) WhatsApp$/i.test(name) || USER_JID.test(name) || GROUP_JID.test(name) || /^\+?[\d\s().-]+$/.test(name) ? '' : name;
}
function fallbackContactName(row) {
  return !personName(row.name) || row.name === row.external_id || row.name === row.phone;
}
function messageTarget(r) {
  if (chatType(r) === 'group' || String(r?.external_id || '').endsWith('@g.us')) return GROUP_JID.test(r?.external_id || '') ? r.external_id : null;
  return USER_JID.test(r?.external_id || '') ? r.external_id : r?.phone;
}
function publicContact(r) { return { id: r.id, name: chatType(r) === 'direct' && fallbackContactName(r) ? r.phone || 'Contato WhatsApp' : r.name, phone: chatType(r) === 'group' ? null : r.phone, externalId: r.external_id, chatType: chatType(r), niche: r.niche, source: r.source, stage: r.stage, monthlyVolumeCents: r.monthly_volume_cents, tags: JSON.parse(r.tags), createdAt: r.created_at }; }
function basePublicMessage(r) { return { id: r.id, conversationId: r.conversation_id, direction: r.direction, type: r.type, text: r.text, status: r.status, createdAt: r.created_at, mediaPending: !!r.media_pending, ...(r.sender_id ? { senderId: r.sender_id } : {}), ...(r.sender_name ? { senderName: r.sender_name } : {}), ...(r.error ? { error: r.error } : {}), ...(r.media_key ? { media: { url: `/api/messages/${r.id}/media`, mimeType: r.media_mime, fileName: r.media_name, size: r.media_size, ...(r.media_seconds !== null ? { seconds: r.media_seconds } : {}), ...(r.type === 'audio' ? { ptt: !!r.media_ptt } : {}) } } : {}), ...(r.media_error ? { mediaError: r.media_error } : {}) }; }
function publicHistory(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const result = { status: HISTORY_STATUSES.has(value.status) ? value.status : 'idle', received: Number.isSafeInteger(value.received) && value.received >= 0 ? value.received : 0 };
  if (Number.isSafeInteger(value.chats) && value.chats >= 0) result.chats = value.chats;
  if (['idle', 'requested', 'complete', 'partial', 'unavailable', 'error'].includes(value.groupDiscovery)) result.groupDiscovery = value.groupDiscovery;
  for (const key of ['groups', 'groupDiscoveryTotal']) if (Number.isSafeInteger(value[key]) && value[key] >= 0) result[key] = value[key];
  if (Number.isFinite(value.progress) && value.progress >= 0 && value.progress <= 100) result.progress = value.progress;
  for (const key of ['updatedAt', 'lastReceivedAt', 'requestedAt', 'groupDiscoveryAt']) if (typeof value[key] === 'string' && Number.isFinite(Date.parse(value[key]))) result[key] = new Date(value[key]).toISOString();
  if (value.error) result.error = 'Não foi possível concluir a sincronização. Confira a conexão do celular e tente novamente.';
  if (value.groupDiscoveryError) result.groupDiscoveryError = 'Não foi possível concluir a atualização dos grupos. Tente novamente com o celular conectado.';
  return result;
}
function publicTask(r) { return { id: r.id, managerId: r.manager_id, title: r.title, dueAt: r.due_at, completedAt: r.completed_at }; }
function publicActivity(r, context) { return { id: r.id, actorId: r.actor_id, conversationId: r.conversation_id, managerId: r.manager_id, kind: r.kind, description: r.description, createdAt: r.created_at, ...(context ? { context } : {}) }; }
function tokenHash(value) { return createHash('sha256').update(value).digest('hex'); }
function htmlAttribute(value) { return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]); }
export const FRONTEND_VERSION_ASSETS = Object.freeze([
  'index.html','app.js','pwa.js','sw.js','notifications.js','manifest.webmanifest','offline.html',
  'training/lessons.js','operational-ui.js','operations.css',
  'icons/icon-192.png','icons/icon-512.png','icons/icon-maskable-192.png','icons/icon-maskable-512.png','icons/apple-touch-icon.png',
  'brand/baze-poster-720.webp','brand/logo-dark.svg','brand/symbol-dark.svg','brand/share-bazepay-v1.jpg',
  'brand/fonts/Unbounded-Latin.woff2','brand/fonts/Inter-Latin.woff2','brand/fonts/Inter-Latin-500.woff2','brand/fonts/Inter-Latin-600.woff2','brand/fonts/Inter-Latin-700.woff2',
]);
export function computeFrontendVersion(assetRoot = fileURLToPath(new URL('../', import.meta.url))) {
  const hash=createHash('sha256');
  for(const name of FRONTEND_VERSION_ASSETS){const bytes=readFileSync(join(assetRoot,name));hash.update(name).update('\0').update(String(bytes.length)).update('\0').update(bytes);}
  return hash.digest('hex');
}

export function createApp({ dbPath = process.env.CRM_DB_PATH || 'var/crm.sqlite', origin = process.env.APP_ORIGIN || 'http://localhost:3000', env = process.env, whatsapp = null, pushTransport, webhookTransport, assetRoot = fileURLToPath(new URL('../', import.meta.url)) } = {}) {
  const appOrigin = new URL(origin).origin;
  if (env.NODE_ENV === 'production' && !appOrigin.startsWith('https://')) throw new Error('APP_ORIGIN HTTPS é obrigatório em produção.');
  const publicAssetRoot = resolve(assetRoot);
  const frontendVersion = computeFrontendVersion(publicAssetRoot);
  const db = openDatabase(dbPath);
  try { transaction(db, () => initOperations(db)); } catch (error) { db.close(); throw error; }
  const operationsOptions = { inactiveDays: env.CRM_INACTIVE_DAYS || 7, conversationAllowed:(_user,row)=>!sharedSupport?.isSharedConversation(row.id) };
  let ticketWorkflow, operationalCenter, sharedSupport, disposeSharedAccess;
  const replyReservations=new Map();
  try {
    const backupPath=prepareOperationalBackup(db,dbPath,{production:env.NODE_ENV==='production',version:'shared-support-v2'});
    transaction(db,()=>{
      initGroupOperations(db);
      sharedSupport=createSharedSupport({db});
      disposeSharedAccess=registerSharedGroupAccess(db,sharedSupport);
      ticketWorkflow=createTicketWorkflow({db,fail,canReadTicket:(row,user)=>canReadTicketRow(row,user),hasSharedResponsibilities:id=>sharedSupport.hasOperationalResponsibilities(id),canManageAttendance:(id,user)=>user?.id==='system'&&user?.role==='admin'||sharedSupport.canAccessGroup(user,db.prepare('SELECT group_id FROM support_attendances WHERE id=?').get(id)?.group_id),resolveMessageContext:(messageId,user)=>{
        const row=db.prepare('SELECT m.conversation_id,c.contact_id,c.assignee_id,p.chat_type,p.external_id FROM messages m JOIN conversations c ON c.id=m.conversation_id JOIN contacts p ON p.id=c.contact_id WHERE m.id=?').get(messageId);
        if(!row)return null;conversation(row.conversation_id,user);
        const group=db.prepare('SELECT g.* FROM managed_group_links l JOIN managed_groups g ON g.id=l.group_id WHERE l.conversation_id=?').get(row.conversation_id);
        const shared=sharedSupport.isSharedConversation(row.conversation_id),context=shared?sharedSupport.attendanceForMessage(user,messageId):null;
        if(shared&&!context?.attendanceId)fail(409,'ATTENDANCE_REQUIRED','Abra o chamado a partir de um atendimento da fila compartilhada.');
        return{groupId:group?.id,groupName:group?.name,sellerContactId:group?.seller_contact_id|| (row.chat_type==='direct'?row.contact_id:null),managerId:shared?context?.followUpManagerId||user.id:group?.manager_id||row.assignee_id,shared,...context};
      }});
      operationalCenter=createOperationalCenter({db,getGroups:(user,options)=>getGroupOperationsSnapshot(db,user,options),channels:()=>db.prepare('SELECT * FROM channels ORDER BY name').all().map(publicChannel),ticketProjection:row=>ticketWorkflow.projectTicket(row),sharedSupport:(user,options)=>sharedSupport.snapshot(user,options),canReadConversation:(user,id)=>canReadConversation(user,id),canReadTicket:(row,user)=>canReadTicketRow(row,user),notify:()=>notifyChange()});
      sharedSupport.setOwnerChangeHandler(({attendanceId,toOwnerId,actor,at})=>ticketWorkflow.syncAttendanceFollowUp(attendanceId,actor||{id:'system',role:'admin',name:'Sistema'},toOwnerId,{at}));
      markOperationalMigration(db,backupPath,{version:'shared-support-v2'});
    });
    if(backupPath)console.info('CRM shared support backup verified before migration');
    operationalCenter.setDevelopmentIssues(()=>{const adminAccount=db.prepare("SELECT * FROM users WHERE role='admin' AND active=1 AND approval_status='approved' AND admin_activation_required=0 AND archived_at IS NULL LIMIT 1").get();return adminAccount?ticketWorkflow.listIssues(adminAccount).issues:[];});
  } catch(error){db.close();throw error;}
  let adminProvisioning;
  try { adminProvisioning = applyAdminProvisioning(db, env.CRM_ADMIN_PROVISIONING); }
  catch (error) {
    let existingActiveAdmins=0;
    try { existingActiveAdmins=db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin' AND active=1 AND approval_status='approved' AND admin_activation_required=0 AND archived_at IS NULL").get().n; } catch {}
    const safe=error instanceof AdminProvisioningError;
    const continued=safe&&existingActiveAdmins>0&&db.isTransaction===false;
    console.error('CRM admin provisioning failed',JSON.stringify({reason:safe?error.reason:'DB_WRITE_FAILED',...(safe?error.details:{}),existingActiveAdmins,continued}));
    if(!continued){db.close();throw error;}
  }
  if (adminProvisioning && env.NODE_ENV === 'production') console.info('CRM admin provisioning', JSON.stringify(adminProvisioning));
  const push = createPushManager({ db, dbPath, origin: appOrigin, env, transport: pushTransport,conversationAccess:(id,conversationId)=>canReadConversation({id},conversationId) });
  const integrations = createIntegrationManager({ db, env, transport: webhookTransport,conversationAllowed:(integration,id)=>!integration.manager_id||canReadConversation({id:integration.manager_id},id),conversationIdsForIntegration:integration=>db.prepare('SELECT id FROM conversations WHERE assignee_id=?').all(integration.manager_id).filter(c=>canReadConversation({id:integration.manager_id},c.id)).map(c=>c.id), contactProjection: (row, integration) => scopedPublicContact(row, integration.manager_id ? { id: integration.manager_id, role: 'manager' } : { id: integration.owner_id, role: 'admin' }) });
  const mediaStore = createMediaStore({ directory: env.CRM_MEDIA_DIR || join(dirname(resolve(dbPath)), 'media'), quotaBytes: env.CRM_MEDIA_QUOTA_BYTES });
  const mediaUploads = new WeakSet();
  const deferredMediaUploads = new WeakSet();
  const historyRequests = new Map();
  const eventClients = new Set();
  const historySnapshots = new Map();
  let activeMediaUploads = 0;
  const loginAttempts = new Map();
  const setupSecret = typeof env.CRM_SETUP_TOKEN === 'string' && env.CRM_SETUP_TOKEN.length >= 32 && env.CRM_SETUP_TOKEN.length <= 512 ? env.CRM_SETUP_TOKEN : null;
  let closed = false;
  // A process restart cannot safely infer whether an in-flight remote send reached WhatsApp.
  db.prepare("UPDATE messages SET status='unknown',error='Envio interrompido. Confira no WhatsApp antes de enviar novamente.' WHERE status='sending'").run();

  function session(req) {
    const raw = /(?:^|;\s*)crm_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
    if (!raw) return null;
    return db.prepare("SELECT users.* FROM sessions JOIN users ON users.id=sessions.user_id WHERE sessions.token_hash=? AND sessions.expires_at>? AND users.active=1 AND users.approval_status='approved' AND users.admin_activation_required=0 AND users.archived_at IS NULL").get(tokenHash(raw), now()) || null;
  }
  function cookie(value, expires = false) {
    return `crm_session=${value}; Path=/; HttpOnly; SameSite=Strict; ${appOrigin.startsWith('https:') ? 'Secure; ' : ''}Max-Age=${expires ? 0 : SESSION_HOURS * 3600}`;
  }
  function setupAllowed(token) {
    const validShape = typeof token === 'string' && token.length >= 32 && token.length <= 512;
    const expected = Buffer.from(tokenHash(setupSecret || ''), 'hex');
    const provided = Buffer.from(tokenHash(validShape ? token : ''), 'hex');
    const matches = timingSafeEqual(expected, provided);
    if (!setupSecret || !validShape || !matches || db.prepare("SELECT 1 FROM users WHERE role='admin' LIMIT 1").get()) fail(403, 'SETUP_UNAVAILABLE', 'Configuração inicial indisponível.');
  }
  function issueSession(account) {
    if (!db.prepare("SELECT 1 FROM users WHERE id=? AND active=1 AND approval_status='approved' AND admin_activation_required=0 AND archived_at IS NULL").get(account.id)) fail(403, 'ACCOUNT_UNAVAILABLE', 'Este acesso ainda não está liberado. Fale com o administrador.');
    const raw = randomBytes(32).toString('hex');
    db.prepare('DELETE FROM sessions WHERE expires_at<=?').run(now());
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(tokenHash(raw), account.id, new Date(Date.now() + SESSION_HOURS * 3600000).toISOString());
    return cookie(raw);
  }
  function admin(user) { if (user.role !== 'admin') fail(403, 'FORBIDDEN', 'Apenas administradores podem executar esta ação.'); }
  const developerOnly=user=>!!user&&user.role!=='admin'&&ticketWorkflow.isDeveloper(user);
  const exposedUser=user=>ticketWorkflow.enrichUser(user?publicUser(user):null);
  function manager(id, allowAdmin = false) {
    const u = db.prepare("SELECT * FROM users WHERE id=? AND active=1 AND approval_status='approved' AND admin_activation_required=0 AND archived_at IS NULL").get(id);
    if (!u || developerOnly(u) || (u.role !== 'manager' && !(allowAdmin && u.role === 'admin'))) fail(400, 'INVALID_MANAGER', allowAdmin ? 'Selecione um responsável ativo.' : 'Selecione um gerente ativo.');
    return u;
  }
  function canReadConversation(user,id){
    if(user?.id==='system'&&user.role==='admin')return true;
    const account=user?.id&&db.prepare("SELECT * FROM users WHERE id=? AND active=1 AND approval_status='approved' AND admin_activation_required=0 AND archived_at IS NULL").get(user.id),row=db.prepare('SELECT * FROM conversations WHERE id=?').get(id);
    if(!account||!row||developerOnly(account))return false;if(account.role==='admin')return true;
    return sharedSupport.isSharedConversation(id)?sharedSupport.canAccessConversation(account,id):row.assignee_id===account.id;
  }
  function canReadTicketRow(row,user){return !!row&&(user.role==='admin'||!developerOnly(user)&&(row.created_by_id===user.id||sharedSupport.canReadTicket(user,row)));}
  function supportVersion(user){const member=db.prepare('SELECT enabled FROM support_members WHERE user_id=?').get(user.id),groups=db.prepare('SELECT s.group_id,s.team_id,g.kind FROM support_group_teams s JOIN managed_groups g ON g.id=s.group_id ORDER BY s.group_id').all();return tokenHash(JSON.stringify([member?.enabled||0,groups]));}
  function supportChannelStates(){return db.prepare('SELECT * FROM channels ORDER BY name').all().map(publicChannel);}
  function supportSnapshot(user){return sharedSupport.snapshot(user,{channelStates:supportChannelStates()});}
  function groupForConversation(id){return db.prepare('SELECT group_id FROM managed_group_links WHERE conversation_id=?').get(id)?.group_id||null;}
  function conversation(id, user) {
    const c = db.prepare('SELECT * FROM conversations WHERE id=?').get(id);
    if (!c || !canReadConversation(user,id)) fail(404, 'NOT_FOUND', 'Conversa não encontrada.');
    return c;
  }
  function channelOwned(id, user) {
    const ch = db.prepare('SELECT * FROM channels WHERE id=?').get(id);
    if (!ch || (user.role !== 'admin' && ch.manager_id !== user.id)) fail(404, 'NOT_FOUND', 'Canal não encontrado.');
    return ch;
  }
  function contactScoped(id, user) {
    const c = db.prepare('SELECT * FROM contacts WHERE id=?').get(id);
    if (!c || (user.role !== 'admin' && !db.prepare('SELECT id FROM conversations WHERE contact_id=?').all(id).some(row=>canReadConversation(user,row.id)))) fail(404, 'NOT_FOUND', 'Contato não encontrado.');
    return c;
  }
  function activity({ actorId = null, conversationId = null, managerId = null, kind, description, messageContext }) {
    const id = randomUUID();
    db.prepare('INSERT INTO activity VALUES(?,?,?,?,?,?,?)').run(id, actorId, conversationId, managerId, kind, description, now());
    if (messageContext) db.prepare('INSERT INTO activity_message_context(activity_id,message_id,sender_name,sender_id,conversation_name,chat_type,channel_name) VALUES(?,?,?,?,?,?,?)').run(id, messageContext.messageId, messageContext.senderName, messageContext.senderId, messageContext.conversationName, messageContext.chatType, messageContext.channelName);
    notifyChange({ conversationId, managerIds: managerId ? [managerId] : [] });
    return id;
  }
  function messageActivityContext(row) {
    if (row.kind !== 'message_received') return null;
    const recorded = db.prepare('SELECT * FROM activity_message_context WHERE activity_id=?').get(row.id);
    if (recorded) return { messageId: recorded.message_id, direction: 'in', senderName: recorded.sender_name, senderId: recorded.sender_id, conversationName: recorded.conversation_name, chatType: recorded.chat_type, channelName: recorded.channel_name, senderAvailable: !!(recorded.sender_name || recorded.sender_id) };
    // Legacy activities cannot be tied to a particular message. Conversation
    // context is useful, but its latest message is not evidence of who sent this.
    const conversation = db.prepare('SELECT contacts.name,contacts.chat_type,contacts.external_id,channels.name AS channel_name FROM conversations JOIN contacts ON contacts.id=conversations.contact_id JOIN channels ON channels.id=conversations.channel_id WHERE conversations.id=?').get(row.conversation_id);
    return { messageId: null, direction: 'in', senderName: null, senderId: null, conversationName: conversation?.name || null, chatType: conversation ? chatType(conversation) : null, channelName: conversation?.channel_name || null, senderAvailable: false };
  }
  function closeEvents(client) {
    if (!eventClients.delete(client)) return;
    clearInterval(client.timer); client.res.end();
  }
  function revalidateEvents() {
    for (const client of eventClients) if (closed || !session(client.req)) closeEvents(client);
  }
  function notifyChange({ conversationId, managerIds = [] } = {}) {
    if (closed) return;
    const assigned = conversationId && db.prepare('SELECT assignee_id FROM conversations WHERE id=?').get(conversationId)?.assignee_id;
    const sharedGroupId=conversationId&&sharedSupport.isSharedConversation(conversationId)?groupForConversation(conversationId):null;
    const recipients = new Set([...managerIds, ...(sharedGroupId?sharedSupport.recipientIds(sharedGroupId):assigned?[assigned]:[])]);
    for (const client of eventClients) {
      const account = session(client.req);
      if (!account) { closeEvents(client); continue; }
      if (account.role === 'admin' || recipients.has(account.id)) {
        if (client.res.writableLength > 65536) { closeEvents(client); continue; }
        try { client.res.write('event: change\ndata: {}\n\n'); } catch { closeEvents(client); }
      }
    }
  }
  function openEvents(req, res, user) {
    if (eventClients.size >= 100 || [...eventClients].filter(client => client.userId === user.id).length >= 3) fail(429, 'EVENT_STREAM_LIMIT', 'Há muitas conexões abertas. Feche outras abas e tente novamente.');
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'private, no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('event: ready\ndata: {}\n\n');
    const client = { req, res, userId: user.id, timer: null };
    const interval = env.NODE_ENV === 'production' ? 15000 : Math.max(10, Number(env.SSE_HEARTBEAT_MS) || 15000);
    client.timer = setInterval(() => { if (closed || !session(req)) closeEvents(client); else { try { res.write(': heartbeat\n\n'); } catch { closeEvents(client); } } }, interval);
    client.timer.unref(); eventClients.add(client);
    res.once?.('close', () => closeEvents(client));
  }
  function viewOnceMedia(row){return !!row.media_view_once||row.text===VIEW_ONCE_ERROR||row.media_error===VIEW_ONCE_ERROR;}
  function reactionsFor(messageId){return db.prepare("SELECT * FROM message_reactions WHERE message_id=? AND emoji<>'' ORDER BY actor_key").all(messageId).map(row=>({emoji:row.emoji,senderId:row.sender_id,senderName:row.sender_name,fromMe:!!row.from_me}));}
  function publicMessage(row){
    const result=basePublicMessage(row),protectedMedia=viewOnceMedia(row);let reference=false;
    if(!protectedMedia&&!row.media_key&&MEDIA_TYPES.has(row.type)&&row.provider_id){try{reference=whatsapp?.hasMediaReference?.(row.channel_id,row.provider_id)===true;}catch{}}
    if(protectedMedia){delete result.media;result.mediaPending=false;result.mediaError=VIEW_ONCE_ERROR;}
    return{...result,mediaRetryable:reference,reactions:reactionsFor(row.id)};
  }
  const normalizedReactionId=value=>typeof value==='string'&&USER_JID.test(value)?value.replace(/:\d+(?=@)/,''):null;
  function reactionChat(value){return typeof value==='string'&&GROUP_JID.test(value)?value:normalizedReactionId(value);}
  function reactionTarget(channelId,providerId){return db.prepare('SELECT m.*,p.external_id,p.phone,p.chat_type FROM messages m JOIN conversations c ON c.id=m.conversation_id JOIN contacts p ON p.id=c.contact_id WHERE m.channel_id=? AND m.provider_id=?').get(channelId,providerId);}
  function reactionMatches(event,target){
    if(!!event.target_from_me!==(target.direction==='out')||!['in','out'].includes(target.direction))return false;
    if(chatType(target)==='group')return event.chat_id===target.external_id;
    const peers=[event.chat_id,event.chat_id_alt].filter(Boolean);
    return peers.some(peer=>!GROUP_JID.test(peer)&&(peer===reactionChat(target.external_id)||/^(\d{8,15})@(?:s\.whatsapp\.net|hosted)$/.exec(peer)?.[1]===target.phone));
  }
  function newerReaction(next,current){
    if(!current)return true;
    if(next.occurred_at!==current.occurred_at){if(!next.occurred_at)return false;if(!current.occurred_at)return true;return next.occurred_at>current.occurred_at;}
    if(!next.occurred_at)return next.sequence>current.sequence;
    if((next.emoji==='')!==(current.emoji===''))return next.emoji==='';
    return next.provider_id>current.provider_id;
  }
  function rebuildReactions(channelId,targetProviderId){
    const target=reactionTarget(channelId,targetProviderId),all=db.prepare('SELECT rowid AS sequence,* FROM message_reaction_events WHERE channel_id=? AND target_provider_id=? ORDER BY rowid').all(channelId,targetProviderId),events=target?all.filter(event=>reactionMatches(event,target)):all,aliases=new Map(),latest=new Map();
    for(const event of events){const ids=[event.sender_id,event.sender_id_alt].filter(Boolean),pn=ids.find(id=>/@(?:s\.whatsapp\.net|hosted)$/.test(id));if(pn&&ids.some(id=>/@(?:lid|hosted\.lid)$/.test(id)))for(const id of ids)aliases.set(id,pn);}
    for(const event of events){const actor=event.from_me?'self':aliases.get(event.sender_id)||event.sender_id,chat=target?reactionChat(target.external_id)||`${target.phone}@s.whatsapp.net`:event.chat_id,key=`${chat}\0${actor}`,current=latest.get(key);if(newerReaction(event,current?.event))latest.set(key,{event,actor,chat});}
    db.prepare('DELETE FROM message_reactions WHERE channel_id=? AND target_provider_id=?').run(channelId,targetProviderId);
    const insert=db.prepare('INSERT INTO message_reactions(channel_id,chat_id,target_provider_id,actor_key,message_id,sender_id,sender_name,from_me,emoji,occurred_at,event_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)');
    for(const{event,actor,chat}of latest.values())insert.run(channelId,chat,targetProviderId,actor,target?.id||null,event.sender_id,event.sender_name,event.from_me,event.emoji,event.occurred_at,event.provider_id);
    return target;
  }
  function ingestReaction(event){
    if(closed||!event||!db.prepare('SELECT 1 FROM channels WHERE id=?').get(event.channelId))return;
    const chat=reactionChat(event.externalId),chatAlt=reactionChat(event.externalIdAlt),sender=normalizedReactionId(event.senderId),senderAlt=normalizedReactionId(event.senderIdAlt);
    if(!chat||typeof event.fromMe!=='boolean'||typeof event.targetFromMe!=='boolean'||!event.fromMe&&!sender||typeof event.providerId!=='string'||!event.providerId||event.providerId.length>512||typeof event.targetProviderId!=='string'||!event.targetProviderId||event.targetProviderId.length>512||typeof event.emoji!=='string'||event.emoji.length>64||[...event.emoji].length>32||/[\u0000-\u001f\u007f]/.test(event.emoji))return;
    const occurred=typeof event.timestamp==='string'&&Number.isFinite(Date.parse(event.timestamp))?new Date(event.timestamp).toISOString():null;
    if(event.timestamp!==null&&event.timestamp!==undefined&&!occurred)return;
    const record={chat_id:chat,chat_id_alt:!GROUP_JID.test(chat)&&chatAlt&&!GROUP_JID.test(chatAlt)?chatAlt:null,target_provider_id:event.targetProviderId,target_from_me:Number(event.targetFromMe),sender_id:sender,sender_id_alt:senderAlt,sender_name:personName(event.senderName)||(event.fromMe?'Número conectado':null),from_me:Number(event.fromMe),emoji:event.emoji,occurred_at:occurred,timestamp_source:occurred?(event.timestampSource==='message'?'message':'provider'):'unknown'};
    let changedTarget;
    transaction(db,()=>{
      const target=reactionTarget(event.channelId,event.targetProviderId);if(target&&!reactionMatches(record,target))return;
      const before=target?JSON.stringify(reactionsFor(target.id)):null,previous=db.prepare('SELECT * FROM message_reaction_events WHERE channel_id=? AND provider_id=?').get(event.channelId,event.providerId);
      if(previous){
        if(previous.chat_id!==record.chat_id||previous.target_provider_id!==record.target_provider_id||previous.target_from_me!==record.target_from_me||previous.from_me!==record.from_me||previous.emoji!==record.emoji||previous.sender_id!==record.sender_id)return;
        const upgraded=!!record.occurred_at&&(!previous.occurred_at||previous.timestamp_source==='message'&&record.timestamp_source==='provider'),name=!previous.sender_name&&record.sender_name,alt=!previous.chat_id_alt&&record.chat_id_alt,senderAlias=!previous.sender_id_alt&&record.sender_id_alt;
        if(!upgraded&&!name&&!alt&&!senderAlias)return;
        db.prepare('UPDATE message_reaction_events SET occurred_at=CASE WHEN ? THEN ? ELSE occurred_at END,timestamp_source=CASE WHEN ? THEN ? ELSE timestamp_source END,sender_name=COALESCE(sender_name,?),chat_id_alt=COALESCE(chat_id_alt,?),sender_id_alt=COALESCE(sender_id_alt,?) WHERE channel_id=? AND provider_id=?').run(Number(upgraded),record.occurred_at,Number(upgraded),record.timestamp_source,record.sender_name,record.chat_id_alt,record.sender_id_alt,event.channelId,event.providerId);
      }else db.prepare('INSERT INTO message_reaction_events(channel_id,provider_id,chat_id,chat_id_alt,target_provider_id,target_from_me,sender_id,sender_id_alt,sender_name,from_me,emoji,occurred_at,timestamp_source,received_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(event.channelId,event.providerId,record.chat_id,record.chat_id_alt,record.target_provider_id,record.target_from_me,record.sender_id,record.sender_id_alt,record.sender_name,record.from_me,record.emoji,record.occurred_at,record.timestamp_source,now());
      const updated=rebuildReactions(event.channelId,event.targetProviderId);if(updated&&before!==JSON.stringify(reactionsFor(updated.id)))changedTarget=updated;
    });
    if(changedTarget)notifyChange({conversationId:changedTarget.conversation_id});
  }
  function publicChannel(r) {
    const state = whatsapp?.getStatus(r.id);
    const history = publicHistory(state?.history);
    const managerName = db.prepare('SELECT name FROM users WHERE id=?').get(r.manager_id)?.name || null;
    return { id: r.id, name: r.name, displayPhone: state?.displayPhone || r.display_phone, managerId: r.manager_id, managerName, phoneNumberId: r.phone_number_id, configured: state?.status === 'connected', ...(['disconnected','connecting','qr','pairing','connected','error'].includes(state?.status) ? { status: state.status } : {}), ...(history ? { history } : {}) };
  }
  function publicConversation(r, operations, user, support) {
    const last = db.prepare('SELECT * FROM messages WHERE conversation_id=? AND direction<>\'system\' ORDER BY created_at DESC,id DESC LIMIT 1').get(r.id);
    return { id: r.id, contactId: r.contact_id, channelId: r.channel_id, assigneeId: r.assignee_id, chatType: chatType(db.prepare('SELECT * FROM contacts WHERE id=?').get(r.contact_id)), lastMessageAt: r.last_message_at, lastCustomerMessageAt: r.last_customer_message_at, unreadCount: r.unread_count, lastMessage: last ? publicMessage(last) : null, operations: operations || getConversationOperations(db, r.id, operationsOptions),...(user&&sharedSupport.isSharedConversation(r.id)?{sharedAccess:canReadConversation(user,r.id),sharedGroupId:groupForConversation(r.id),sharedReply:sharedSupport.conversationReplyState(user,r.id),sharedAttendance:(support||supportSnapshot(user)).queue.find(a=>a.groupId===groupForConversation(r.id)&&a.status!=='resolved')||null}:{} ) };
  }
  function contactIntegrationEvent(type,contactId,conversationId,at=now()) {
    const contact=db.prepare('SELECT id,stage FROM contacts WHERE id=?').get(contactId),conv=conversationId?db.prepare('SELECT * FROM conversations WHERE id=? AND contact_id=?').get(conversationId,contactId):null;
    if(contact&&conv)integrations.enqueue(type,{contactId:contact.id,conversationId:conv.id,channelId:conv.channel_id,managerId:conv.assignee_id,stage:contact.stage},at);
  }
  function operationalActivity(event) {
    const changed=recordConversationActivity(db,event);
    if(changed)contactIntegrationEvent('contact.updated',changed.contactId,changed.conversationId,changed.createdAt);
    return changed;
  }
  function ticketIntegrationEvent(type,id,at=now()) {
    const row=db.prepare('SELECT * FROM tickets WHERE id=?').get(id);
    if(row)integrations.enqueue(type,{ticketId:row.id,managerId:row.created_by_id,status:row.status,priority:row.priority,createdAt:row.created_at,updatedAt:row.updated_at,resolvedAt:row.resolved_at},at);
  }
  function ticketFields(body, fields) {
    if (Object.keys(body).some(key => !fields.includes(key))) fail(400, 'INVALID_TICKET_FIELD', 'Use apenas os campos disponíveis nesta operação do chamado.');
  }
  function ticketRequestId(value) {
    if (typeof value !== 'string' || !REQUEST_UUID.test(value)) fail(400, 'INVALID_REQUEST_ID', 'Identificador da solicitação inválido.');
    return value.toLowerCase();
  }
  function ticket(id, user) {
    const row = db.prepare('SELECT * FROM tickets WHERE id=?').get(id);
    if (!canReadTicketRow(row,user)) fail(404, 'NOT_FOUND', 'Chamado não encontrado.');
    return row;
  }
  function publicTicket(row, detail = false) {
    return { id: row.id, number: row.number, createdById: row.created_by_id, createdByName: row.created_by_name,
      title: row.title, priority: row.priority, status: row.status, department: row.department,
      assignedToId: row.assigned_to_id, assignedToName: row.assigned_to_id ? db.prepare('SELECT name FROM users WHERE id=?').get(row.assigned_to_id)?.name || null : null,
      contactId: row.contact_id, sellerName: row.seller_name, sellerPhone: row.seller_phone,
      createdAt: row.created_at, updatedAt: row.updated_at, resolvedAt: row.resolved_at,
      ...(detail ? { description: row.description, resolution: row.resolution } : {}),
      ...ticketWorkflow.projectTicket(row,{detail}),
      sharedVisible:!!db.prepare('SELECT attendance_id FROM ticket_workflow WHERE ticket_id=? AND attendance_id IS NOT NULL').get(row.id),
    };
  }
  function ticketSummaries(user) {
    const rows = db.prepare('SELECT * FROM tickets ORDER BY updated_at DESC,number DESC').all().filter(row=>canReadTicketRow(row,user));
    return rows.map(row => publicTicket(row));
  }
  function ticketDetail(row) {
    return { ticket: publicTicket(row, true), events: db.prepare('SELECT * FROM ticket_events WHERE ticket_id=? ORDER BY sequence').all(row.id).map(event => ({ id: event.id, ticketId: event.ticket_id, actorId: event.actor_id, actorName: event.actor_name, kind: event.kind, text: event.text, createdAt: event.created_at })) };
  }
  function ticketEvent(ticketId, actor, kind, text, at, requestId = null, digest = null) {
    db.prepare('INSERT INTO ticket_events(id,ticket_id,actor_id,actor_name,kind,text,created_at,client_request_id,request_digest) VALUES(?,?,?,?,?,?,?,?,?)').run(randomUUID(), ticketId, actor.id, actor.name, kind, text, at, requestId, digest);
  }
  function bootstrap(user) {
    if(developerOnly(user))return{user:exposedUser(user),users:[exposedUser(user)],channels:[],contacts:[],conversations:[],tasks:[],activity:[],tickets:[],operations:null};
    const operations = getOperationsSnapshot(db, user, operationsOptions);
    const operationsByConversation = new Map(operations.conversationOperations.map(item => [item.conversationId, item]));
    const support=supportSnapshot(user);
    const conversations=db.prepare("SELECT * FROM conversations ORDER BY COALESCE(last_message_at,'') DESC").all().filter(row=>canReadConversation(user,row.id)),contactIds=new Set(conversations.map(c=>c.contact_id)),channelIds=new Set(conversations.map(c=>c.channel_id));
    const contacts=db.prepare('SELECT * FROM contacts ORDER BY created_at DESC').all().filter(row=>user.role==='admin'||contactIds.has(row.id));
    const channels=db.prepare('SELECT * FROM channels ORDER BY name').all().filter(row=>user.role==='admin'||row.manager_id===user.id||channelIds.has(row.id));
    const tasks=user.role==='admin'?db.prepare('SELECT * FROM tasks ORDER BY due_at').all():db.prepare('SELECT * FROM tasks WHERE manager_id=? ORDER BY due_at').all(user.id);
    const activities=user.role==='admin'?db.prepare('SELECT * FROM activity ORDER BY created_at DESC LIMIT 100').all():db.prepare("SELECT * FROM activity WHERE conversation_id IN (SELECT value FROM json_each(?)) OR (conversation_id IS NULL AND manager_id=?) ORDER BY created_at DESC LIMIT 100").all(JSON.stringify(conversations.map(c=>c.id)),user.id);
    const exposedChannel=row=>{const result=publicChannel(row);if(user.role!=='admin'&&row.manager_id!==user.id&&result.history)result.history=Object.fromEntries(Object.entries(result.history).filter(([key])=>['status','groupDiscovery','error','groupDiscoveryError'].includes(key)));return result;};
    return {user:{...exposedUser(user),supportMembershipVersion:supportVersion(user)},users:user.role==='admin'?db.prepare('SELECT * FROM users ORDER BY name').all().map(exposedUser):[exposedUser(user)],channels:channels.map(exposedChannel),contacts:contacts.map(row=>scopedPublicContact(row,user)),conversations:conversations.map(row=>publicConversation(row,operationsByConversation.get(row.id),user,support)),tasks:tasks.map(publicTask),activity:activities.map(row=>publicActivity(row,messageActivityContext(row))),tickets:ticketSummaries(user),operations};
  }
  function scopedPublicContact(row, user) {
    if (chatType(row) !== 'direct' || !fallbackContactName(row)) return publicContact(row);
    const names = db.prepare(`SELECT m.sender_name FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.contact_id=? AND m.direction='in' AND m.sender_name IS NOT NULL ${user.role === 'admin' ? '' : 'AND c.assignee_id=?'} ORDER BY m.created_at DESC,m.rowid DESC LIMIT 20`).all(row.id, ...(user.role === 'admin' ? [] : [user.id]));
    const name = names.map(message => personName(message.sender_name)).find(Boolean);
    return publicContact(name ? { ...row, name } : row);
  }
  function advanceStatus(channelId, providerId, historical = false) {
    const m = db.prepare('SELECT * FROM messages WHERE channel_id=? AND provider_id=?').get(channelId, providerId);
    if (!m) return;
    const events = db.prepare('SELECT * FROM message_status_events WHERE channel_id=? AND provider_id=? ORDER BY occurred_at').all(channelId, providerId);
    let status = m.status, error = m.error;
    for (const event of events) {
      if ((RANK[event.status] ?? -1) > (RANK[status] ?? -1) || (event.status === 'failed' && ['sending', 'accepted', 'unknown'].includes(status))) {
        status = event.status; error = event.status === 'failed' ? (event.error || 'Falha no envio pelo WhatsApp.') : null;
      }
    }
    db.prepare('UPDATE messages SET status=?,error=? WHERE id=?').run(status, error, m.id);
    if(status!==m.status){observeGroupMessage(db,m.id,{historical:historical||!!m.is_historical});sharedSupport.observeMessage(m.id);}
    if(status!==m.status) operationalActivity({ conversationId:m.conversation_id, direction:m.direction, type:m.type, status, historical:historical || !!m.is_historical, at:m.created_at });
  }
  function ingestStatus(event) {
    if (closed) return;
    if (!event || !STATUSES.has(event.status) || !event.channelId || !event.providerId) return;
    // A receipt from one group participant does not describe the whole group.
    if (event.participant || event.participantId) return;
    if (!db.prepare('SELECT 1 FROM channels WHERE id=?').get(event.channelId)) return;
    const at = iso(event.timestamp || now(), 'Data do evento');
    transaction(db, () => {
      db.prepare('INSERT OR IGNORE INTO message_status_events VALUES(?,?,?,?,?)').run(event.channelId, String(event.providerId), event.status, at, event.error ? String(event.error).slice(0, 500) : null);
      advanceStatus(event.channelId, String(event.providerId));
    });
    const target = db.prepare('SELECT conversation_id FROM messages WHERE channel_id=? AND provider_id=?').get(event.channelId, String(event.providerId));
    if (target) notifyChange({ conversationId: target.conversation_id });
  }
  function chatIdentity(event) {
    const external = typeof event.externalId === 'string' ? event.externalId.trim().slice(0, 150) : null;
    const isGroup = event.chatType === 'group' || !!external?.endsWith('@g.us');
    if (isGroup && !GROUP_JID.test(external || '')) return null;
    const peerPhone = !isGroup && /^(\d{8,15})(?::\d+)?@(?:s\.whatsapp\.net|hosted)$/.exec(external || '')?.[1];
    const number = !isGroup && event.phone ? String(event.phone).replace(/\D/g, '').slice(0, 15) : peerPhone || null;
    if (!external && !number) return null;
    return { external, number, type: isGroup ? 'group' : 'direct' };
  }
  function upsertChat(channel, event, at, metadata = false) {
    const identity = chatIdentity(event);
    if (!identity) return null;
    const { external, number, type } = identity;
    const providedName = type === 'group' ? providerName(event.name) : personName(event.name) || (event.direction === 'in' ? personName(event.senderName) : '');
    const candidate = type === 'group' && !metadata && providedName === providerName(event.senderName) ? '' : providedName;
    let changed = false,created = false;
    let contact = db.prepare('SELECT contacts.* FROM contacts JOIN conversations ON conversations.contact_id=contacts.id WHERE conversations.channel_id=? AND contacts.chat_type=? AND ((? IS NOT NULL AND contacts.external_id=?) OR (? IS NOT NULL AND contacts.phone=?)) LIMIT 1').get(channel.id, type, external, external, number, number);
    if (!contact) {
      const id = randomUUID();
      db.prepare("INSERT INTO contacts(id,name,phone,external_id,chat_type,source,stage,created_at) VALUES(?,?,?,?,?,?,'lead',?)").run(id, candidate || (type === 'group' ? 'Grupo WhatsApp' : number || 'Contato WhatsApp'), number, external, type, 'WhatsApp', at);
      contact = db.prepare('SELECT * FROM contacts WHERE id=?').get(id); changed = true; created = true;
    } else {
      if (external && !contact.external_id) { db.prepare('UPDATE contacts SET external_id=? WHERE id=?').run(external, contact.id); changed = true; }
      if (number && !contact.phone) { db.prepare('UPDATE contacts SET phone=? WHERE id=?').run(number, contact.id); changed = true; }
      const realGroupName = type === 'group' && candidate && candidate !== 'Grupo WhatsApp' && candidate !== external;
      const unknownDirectName = type === 'direct' && fallbackContactName(contact);
      if (candidate && candidate !== contact.name && (realGroupName || unknownDirectName)) { db.prepare('UPDATE contacts SET name=? WHERE id=?').run(candidate, contact.id); changed = true; }
      if (changed) contact = db.prepare('SELECT * FROM contacts WHERE id=?').get(contact.id);
    }
    let conv = db.prepare('SELECT * FROM conversations WHERE contact_id=? AND channel_id=?').get(contact.id, channel.id);
    if (!conv) {
      const id = randomUUID();
      db.prepare('INSERT INTO conversations(id,contact_id,channel_id,assignee_id) VALUES(?,?,?,?)').run(id, contact.id, channel.id, channel.manager_id);
      recordConversationOrigin(db, id, metadata || event.historical ? {source:'baseline'} : {at});
      conv = db.prepare('SELECT * FROM conversations WHERE id=?').get(id); changed = true;
    }
    observeGroupConversation(db,conv.id);
    conv=db.prepare('SELECT * FROM conversations WHERE id=?').get(conv.id);
    if(created&&!metadata&&!event.historical)contactIntegrationEvent('contact.created',contact.id,conv.id,at);
    return { contact, conversation: conv, changed };
  }
  function ingestChat(event) {
    if (closed || !event?.channelId || !chatIdentity(event)) return;
    const channel = db.prepare('SELECT * FROM channels WHERE id=?').get(event.channelId);
    if (!channel) return;
    const result = transaction(db, () => upsertChat(channel, event, now(), true));
    if (result?.changed) notifyChange({ conversationId: result.conversation.id });
    return result && { contact: publicContact(result.contact), conversation: publicConversation(result.conversation) };
  }
  function ingestMessage(event) {
    if (closed) return;
    if (!event || !event.channelId || !event.providerId || !['in', 'out'].includes(event.direction) || !chatIdentity(event)) return;
    const channel = db.prepare('SELECT * FROM channels WHERE id=?').get(event.channelId);
    if (!channel) return;
    const at = iso(event.timestamp || now(), 'Data da mensagem');
    const senderId = typeof event.senderId === 'string' && USER_JID.test(event.senderId) ? event.senderId : null;
    const senderName = personName(event.senderName) || null;
    const result = transaction(db, () => {
      const duplicate = db.prepare('SELECT * FROM messages WHERE channel_id=? AND provider_id=?').get(channel.id, String(event.providerId));
      if (duplicate) {
        const existingChat = db.prepare('SELECT c.*,p.external_id,p.phone,p.chat_type FROM conversations c JOIN contacts p ON p.id=c.contact_id WHERE c.id=?').get(duplicate.conversation_id);
        const identity = chatIdentity(event);
        const samePeer = identity && existingChat && event.direction === duplicate.direction && identity.type === chatType(existingChat) && (identity.external && identity.external === existingChat.external_id || identity.number && identity.number === existingChat.phone);
        if (samePeer) upsertChat(channel, event, at);
        if(samePeer&&event.mediaViewOnce)db.prepare('UPDATE messages SET media_view_once=1,media_pending=0,media_error=? WHERE id=?').run(VIEW_ONCE_ERROR,duplicate.id);
        if (samePeer && MEDIA_TYPES.has(event.type) && !duplicate.media_key) persistEventMedia(duplicate.id, event);
        if (event.direction === 'out' && RANK[duplicate.status] < RANK.sent) db.prepare('UPDATE messages SET status=\'sent\',error=NULL WHERE id=?').run(duplicate.id);
        if (samePeer && (senderId || senderName)) db.prepare('UPDATE messages SET sender_id=COALESCE(sender_id,?),sender_name=COALESCE(sender_name,?) WHERE id=?').run(senderId, senderName, duplicate.id);
        advanceStatus(channel.id, String(event.providerId), !!event.historical);
        if(!event.historical && !duplicate.is_historical && event.direction==='out' && RANK[duplicate.status]<RANK.sent)operationalActivity({conversationId:duplicate.conversation_id,direction:'out',type:duplicate.type,status:'sent',at:duplicate.created_at});
        rebuildReactions(channel.id,String(event.providerId));
        if(samePeer){observeGroupMessage(db,duplicate.id,{historical:!!event.historical||!!duplicate.is_historical});sharedSupport.observeMessage(duplicate.id);}
        return publicMessage(db.prepare('SELECT * FROM messages WHERE id=?').get(duplicate.id));
      }
      const chat = upsertChat(channel, event, at);
      const conv = chat.conversation;
      const id = randomUUID();
      const type = event.type === 'text' || MEDIA_TYPES.has(event.type) ? event.type : 'unsupported';
      const text = type === 'text' ? String(event.text || '').slice(0, 16384) : String(event.text || 'Mídia recebida.').slice(0, 1000);
      db.prepare('INSERT INTO messages(id,conversation_id,channel_id,direction,type,text,status,created_at,provider_id,sender_id,sender_name) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(id, conv.id, channel.id, event.direction, type, text, event.direction === 'in' ? 'received' : 'sent', at, String(event.providerId), senderId, senderName);
      if(event.historical)db.prepare('UPDATE messages SET is_historical=1 WHERE id=?').run(id);
      if(event.mediaViewOnce)db.prepare('UPDATE messages SET media_view_once=1,media_pending=0,media_error=? WHERE id=?').run(VIEW_ONCE_ERROR,id);
      if (MEDIA_TYPES.has(type)) persistEventMedia(id, event);
      db.prepare('UPDATE conversations SET last_message_at=MAX(COALESCE(last_message_at,\'\'),?),last_customer_message_at=CASE WHEN ?=\'in\' THEN MAX(COALESCE(last_customer_message_at,\'\'),?) ELSE last_customer_message_at END,unread_count=unread_count+? WHERE id=?').run(at, event.direction, at, event.direction === 'in' && !event.historical ? 1 : 0, conv.id);
      advanceStatus(channel.id, String(event.providerId), !!event.historical);
      operationalActivity({conversationId:conv.id,direction:event.direction,type,status:event.direction==='out'?'sent':'received',historical:!!event.historical,newMessage:!event.historical,at});
      if (event.direction === 'in' && !event.historical) {
        const grouped = chatType(chat.contact) === 'group';
        const peerId = !grouped ? USER_JID.test(chat.contact.external_id || '') ? chat.contact.external_id : /^\d{8,15}$/.test(chat.contact.phone || '') ? `${chat.contact.phone}@s.whatsapp.net` : null : null;
        activity({ conversationId: conv.id, managerId: conv.assignee_id, kind: 'message_received', description: 'Nova mensagem recebida pelo WhatsApp.', messageContext: {
          messageId: id, senderName: senderName || (!grouped ? personName(event.name) || personName(chat.contact.name) : '') || null,
          senderId: senderId || peerId, conversationName: providerName(chat.contact.name) || (grouped ? 'Grupo WhatsApp' : 'Contato WhatsApp'),
          chatType: grouped ? 'group' : 'direct', channelName: providerName(channel.name) || 'Canal WhatsApp',
        } });
      }
      if (event.direction === 'in' && !event.historical){const groupId=groupForConversation(conv.id),shared=sharedSupport.isSharedConversation(conv.id),recipients=shared?sharedSupport.recipientIds(groupId):[conv.assignee_id];for(const userId of recipients)push.enqueueMessage({messageId:id,conversationId:conv.id,userId,...(shared?{eventKey:groupId+':'+String(event.providerId)}:{})});}
      if (event.direction === 'in' && !event.historical) integrations.enqueue('message.received',{messageId:id,conversationId:conv.id,contactId:chat.contact.id,channelId:channel.id,managerId:conv.assignee_id,status:'received'},at);
      rebuildReactions(channel.id,String(event.providerId));
      observeGroupMessage(db,id,{historical:!!event.historical});
      sharedSupport.observeMessage(id);
      return publicMessage(db.prepare('SELECT * FROM messages WHERE id=?').get(id));
    });
    if (result) notifyChange({ conversationId: result.conversationId });
    return result;
  }
  function setMessageMedia(id, media) {
    db.prepare('UPDATE messages SET media_key=?,media_mime=?,media_name=?,media_size=?,media_seconds=?,media_ptt=?,media_error=NULL,media_pending=0 WHERE id=?').run(media.key, media.mimeType, media.fileName, media.size, media.seconds ?? null, media.ptt ? 1 : 0, id);
  }
  function persistEventMedia(id, event) {
    const stored=db.prepare('SELECT * FROM messages WHERE id=?').get(id);
    if(event.mediaViewOnce||stored&&viewOnceMedia(stored)){db.prepare('UPDATE messages SET media_view_once=1,media_pending=0,media_error=? WHERE id=?').run(VIEW_ONCE_ERROR,id);return;}
    const providedError=typeof event.mediaError==='string'?event.mediaError.replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,500):'';
    if (!event.media?.buffer&&(event.mediaPending||providedError)) { db.prepare('UPDATE messages SET type=?,media_pending=1,media_error=? WHERE id=?').run(event.type,providedError||null,id); return; }
    try {
      if (!event.media?.buffer) throw new MediaError(400, 'MEDIA_UNAVAILABLE', 'Não foi possível carregar esta mídia. Abra-a no WhatsApp.');
      const saved = mediaStore.save({ ...event.media, type: event.type });
      setMessageMedia(id, saved);
      db.prepare('UPDATE messages SET type=? WHERE id=?').run(event.type, id);
    } catch (error) {
      const message = error instanceof MediaError ? error.message : 'Não foi possível armazenar esta mídia. Abra-a no WhatsApp.';
      db.prepare('UPDATE messages SET type=?,media_error=?,media_pending=1 WHERE id=?').run(event.type, message, id);
    }
  }
  function completeSend(id, channelId, result) {
    if (!result?.providerId) throw new Error('UNKNOWN_DELIVERY');
    if (closed) return;
    transaction(db, () => {
      const current = db.prepare('SELECT * FROM messages WHERE id=?').get(id);
      if (!current) return;
      const echoed = db.prepare('SELECT * FROM messages WHERE channel_id=? AND provider_id=? AND id<>?').get(channelId, String(result.providerId), id);
      let status = result.status === 'sent' ? 'sent' : 'accepted';
      if (RANK[current.status] > RANK[status]) status = current.status;
      if (echoed) {
        if (RANK[echoed.status] > RANK[status]) status = echoed.status;
        if (!current.media_key && echoed.media_key) setMessageMedia(id, { key: echoed.media_key, mimeType: echoed.media_mime, fileName: echoed.media_name, size: echoed.media_size, seconds: echoed.media_seconds, ptt: !!echoed.media_ptt });
        if (echoed.sender_id || echoed.sender_name) db.prepare('UPDATE messages SET sender_id=COALESCE(sender_id,?),sender_name=COALESCE(sender_name,?) WHERE id=?').run(echoed.sender_id, echoed.sender_name, id);
        const oldSource=db.prepare('SELECT observed_id FROM group_message_sources WHERE message_id=?').get(echoed.id),newSource=db.prepare('SELECT observed_id FROM group_message_sources WHERE message_id=?').get(id);
        if(oldSource&&newSource&&oldSource.observed_id!==newSource.observed_id)throw new Error('GROUP_ECHO_IDENTITY_CONFLICT');
        if(oldSource){db.prepare('INSERT OR IGNORE INTO group_message_sources(message_id,observed_id) VALUES(?,?)').run(id,oldSource.observed_id);db.prepare('DELETE FROM group_message_sources WHERE message_id=?').run(echoed.id);}
        db.prepare('DELETE FROM messages WHERE id=?').run(echoed.id);
        if (echoed.conversation_id !== current.conversation_id) {
          const other = db.prepare('SELECT * FROM conversations WHERE id=?').get(echoed.conversation_id);
          const destination = db.prepare('SELECT * FROM conversations WHERE id=?').get(current.conversation_id);
          const otherContact = other && db.prepare('SELECT * FROM contacts WHERE id=?').get(other.contact_id);
          if (otherContact?.external_id && destination) db.prepare('UPDATE contacts SET external_id=COALESCE(external_id,?) WHERE id=?').run(otherContact.external_id, destination.contact_id);
          if (other && !db.prepare('SELECT 1 FROM managed_group_links WHERE conversation_id=?').get(other.id) && !db.prepare('SELECT 1 FROM ticket_workflow WHERE origin_conversation_id=?').get(other.id) && !db.prepare('SELECT 1 FROM messages WHERE conversation_id=?').get(other.id) && !db.prepare('SELECT 1 FROM activity WHERE conversation_id=?').get(other.id)) {
            remapConversationOperations(db, other.id, destination.id);
            db.prepare('DELETE FROM conversations WHERE id=?').run(other.id);
            if (!db.prepare('SELECT 1 FROM conversations WHERE contact_id=?').get(other.contact_id) && !db.prepare('SELECT 1 FROM managed_groups WHERE seller_contact_id=?').get(other.contact_id) && !db.prepare('SELECT 1 FROM operational_seller_notes WHERE contact_id=?').get(other.contact_id) && !db.prepare('SELECT 1 FROM operational_task_links WHERE contact_id=?').get(other.contact_id)) {
              db.prepare('UPDATE tickets SET contact_id=? WHERE contact_id=?').run(destination.contact_id,other.contact_id);
              db.prepare('DELETE FROM contacts WHERE id=?').run(other.contact_id);
            }
          }
        }
      }
      db.prepare('UPDATE messages SET provider_id=?,status=?,error=NULL WHERE id=?').run(String(result.providerId), status, id);
      rebuildReactions(channelId,String(result.providerId));
      observeGroupMessage(db,id);
      sharedSupport.observeMessage(id);
      const proof=sharedSupport.replyActor(id),replyToken=replyReservations.get(id)||proof?.token;if(replyToken){sharedSupport.finishReply(replyToken,{status,messageId:id});replyReservations.delete(id);}
      advanceStatus(channelId, String(result.providerId));
      const confirmed=db.prepare('SELECT status FROM messages WHERE id=?').get(id);
      operationalActivity({conversationId:current.conversation_id,direction:current.direction,type:current.type,status:confirmed.status,at:current.created_at});
      notifyChange({ conversationId: current.conversation_id });
    });
  }
  function releaseMediaUpload(req) {
    if (mediaUploads.delete(req)) activeMediaUploads--;
  }
  async function sendIntent(id, channelId, operation, onSettled) {
    try {
      let timer;
      const timeout = Math.max(10, Math.min(Number(env.SEND_TIMEOUT_MS) || 30000, 120000));
      const pending = Promise.resolve().then(operation).then(result => { completeSend(id, channelId, result); return result; }).finally(() => onSettled?.());
      try { await Promise.race([pending, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('SEND_TIMEOUT')), timeout); })]); }
      finally { clearTimeout(timer); }
    } catch (error) {
      const definitive = error?.definitive === true || ['WHATSAPP_NOT_CONNECTED', 'WHATSAPP_INVALID_TARGET', 'WHATSAPP_INVALID_MEDIA', 'WHATSAPP_MEDIA_TOO_LARGE'].includes(error?.code);
      if (!closed){db.prepare('UPDATE messages SET status=?,error=? WHERE id=?').run(definitive ? 'failed' : 'unknown', definitive ? 'O WhatsApp recusou o envio. Confira a conexão, o arquivo e o destinatário.' : 'Não foi possível confirmar o envio. Confira no WhatsApp antes de tentar novamente.', id);const token=replyReservations.get(id)||sharedSupport.replyActor(id)?.token;if(token)sharedSupport.finishReply(token,{status:definitive?'failed':'unknown',messageId:id});if(definitive)replyReservations.delete(id);}
    }
  }
  async function serveFile(req, res, {fd,size,mime,disposition,cacheControl='private, no-store'}) {
    let start = 0, end = size - 1, status = 200;
    const range = req.headers.range;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match || (!match[1] && !match[2])) { closeSync(fd); res.writeHead(416, { 'Content-Range': `bytes */${size}`, 'Cache-Control': 'no-store' }); return res.end(); }
      if (!match[1]) { const suffix = Number(match[2]); start = Math.max(0, size - suffix); if (!suffix) start = size; }
      else { start = Number(match[1]); end = match[2] ? Math.min(Number(match[2]), size - 1) : end; }
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size || end < start) { closeSync(fd); res.writeHead(416, { 'Content-Range': `bytes */${size}`, 'Cache-Control': 'no-store' }); return res.end(); }
      status = 206;
    }
    res.writeHead(status, { 'Content-Type': mime, 'Content-Length': end - start + 1, 'Content-Disposition': disposition, 'Accept-Ranges': 'bytes', 'Cache-Control': cacheControl, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox", ...(status === 206 ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}) });
    if (req.method === 'HEAD') { closeSync(fd); return res.end(); }
    const stream = createReadStream(null, { fd, autoClose: true, start, end });
    const abort = () => stream.destroy();
    res.once?.('close', abort);
    try {
      for await (const chunk of stream) {
        if (res.destroyed) break;
        if (!res.write(chunk)) await new Promise(resolve => {
          const settled = () => { res.off('drain', settled); res.off('close', settled); resolve(); };
          res.once('drain', settled); res.once('close', settled);
        });
      }
      if (!res.destroyed) res.end();
    } finally { res.off?.('close', abort); stream.destroy(); }
  }
  async function serveMedia(req, res, url, message) {
    const file = mediaStore.open(message.media_key, message.media_size);
    const name = safeFileName(message.media_name, message.type);
    const attachment = message.type === 'document' || url.searchParams.get('download') === '1';
    const disposition = `${attachment ? 'attachment' : 'inline'}; filename="${name.replace(/[^a-zA-Z0-9._ -]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
    return serveFile(req,res,{...file,mime:message.media_mime,disposition});
  }
  async function serveTraining(req,res,name) {
    const match=TRAINING_FILE.exec(name);
    if(!match)fail(404,'NOT_FOUND','Aula não encontrada.');
    let fd,size;
    try {
      const directory=join(publicAssetRoot,'training'),folder=lstatSync(directory);
      if(!folder.isDirectory() || folder.isSymbolicLink())throw new Error('Unavailable training directory.');
      fd=openSync(join(directory,name),constants.O_RDONLY | constants.O_NOFOLLOW);
      const stat=fstatSync(fd);size=stat.size;
      if(!stat.isFile() || !Number.isSafeInteger(size) || size<=0)throw new Error('Unavailable training file.');
    } catch {
      if(fd!==undefined)closeSync(fd);
      fail(404,'NOT_FOUND','Aula não encontrada.');
    }
    res.setHeader('Vary','Cookie');
    return serveFile(req,res,{fd,size,mime:TRAINING_MIME[match[2]],disposition:`inline; filename="${name}"`,cacheControl:'private, max-age=300, must-revalidate'});
  }
  whatsapp?.setHandlers?.({ onMessage: ingestMessage, onStatus: ingestStatus, onChat: ingestChat, onHistory, onReaction: ingestReaction });
  const operationalTimer=setInterval(()=>{try{if(!closed){sharedSupport.tick();operationalCenter.tick();notifyChange({managerIds:sharedSupport.team({id:'system',role:'admin'}).members.map(m=>m.userId||m.id)});}}catch(error){console.error('CRM operational scheduling failed',error?.code||error?.name||'Error');}},30000);
  operationalTimer.unref();

  async function readBody(req, limit = MAX_BODY) {
    if (Number(req.headers['content-length']) > limit) fail(413, 'BODY_TOO_LARGE', 'Requisição muito grande.');
    const chunks = []; let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) fail(413, 'BODY_TOO_LARGE', 'Requisição muito grande.');
      chunks.push(chunk);
    }
    try { const result = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); if (!result || Array.isArray(result) || typeof result !== 'object') throw new Error(); return result; }
    catch { fail(400, 'INVALID_JSON', 'JSON inválido.'); }
  }
  function json(res, status, body, headers = {}) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }); res.end(JSON.stringify(body)); }
  function limited(req, address) {
    const cutoff = Date.now() - 15 * 60 * 1000;
    for (const [key, entry] of loginAttempts) if (entry.at < cutoff) loginAttempts.delete(key);
    if (loginAttempts.size > 10000) loginAttempts.delete(loginAttempts.keys().next().value);
    const key = `${req.socket?.remoteAddress || ''}:${address}`;
    const entry = loginAttempts.get(key);
    if (entry?.count >= 8 && entry.at > cutoff) fail(429, 'RATE_LIMIT', 'Muitas tentativas. Aguarde 15 minutos.');
    loginAttempts.set(key, { count: (entry?.count || 0) + 1, at: entry?.at || Date.now() });
    return key;
  }
  function registrationEnabled() {
    return env.CRM_REGISTRATION_ENABLED !== 'false' && !!db.prepare("SELECT 1 FROM users WHERE role='admin' LIMIT 1").get();
  }
  function limitRegistration(req, invitation = false) {
    // Use the actual remote peer, not client-controlled forwarded headers. The
    // generous peer limit also accommodates a shared reverse proxy or office.
    const at = Date.now(), windowMs = 15 * 60 * 1000;
    const windowStart = Math.floor(at / windowMs) * windowMs;
    const peer = tokenHash(String(req.socket?.remoteAddress || 'unknown'));
    transaction(db, () => {
      db.prepare('DELETE FROM registration_limits WHERE window_start<?').run(windowStart);
      for (const [bucket, maximum] of [[`${invitation ? 'invitation:' : ''}global`, 100], [`${invitation ? 'invitation:' : ''}peer:${peer}`, 30]]) {
        const count = db.prepare('SELECT attempts FROM registration_limits WHERE bucket=? AND window_start=?').get(bucket, windowStart)?.attempts || 0;
        if (count >= maximum) fail(429, invitation ? 'INVITATION_RATE_LIMIT' : 'REGISTRATION_RATE_LIMIT', 'Muitas solicitações foram recebidas. Aguarde alguns minutos e tente novamente.');
        db.prepare('INSERT INTO registration_limits(bucket,window_start,attempts) VALUES(?,?,1) ON CONFLICT(bucket) DO UPDATE SET window_start=excluded.window_start,attempts=registration_limits.attempts+1').run(bucket, windowStart);
      }
    });
  }
  function provisionManager({ name, email, password, displayPhone = '' }) {
    const account = createUser(db, { name, email, password, role: 'manager', approvalStatus: 'pending' });
    const channelId = randomUUID();
    db.prepare('INSERT INTO channels(id,name,display_phone,manager_id,phone_number_id,created_at) VALUES(?,?,?,?,NULL,?)').run(channelId, `WhatsApp ${account.name}`, displayPhone, account.id, now());
    activity({ actorId: account.id, managerId: account.id, kind: 'manager_registration_pending', description: 'Cadastro de gerente aguardando aprovação do administrador.' });
    return { account, channel: publicChannel(db.prepare('SELECT * FROM channels WHERE id=?').get(channelId)) };
  }
  function adminInvitation(token) {
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/i.test(token)) fail(403, 'INVITATION_UNAVAILABLE', 'Este convite não está disponível ou expirou.');
    const invitation = db.prepare("SELECT admin_invitations.*,users.email,users.name,users.role,users.active,users.approval_status,users.admin_activation_required,users.archived_at FROM admin_invitations JOIN users ON users.id=admin_invitations.user_id WHERE token_hash=? AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at>?").get(tokenHash(token.toLowerCase()), Date.now());
    if (!invitation || invitation.archived_at || invitation.role !== 'admin' || invitation.approval_status !== 'approved' || (invitation.activation_required && (!invitation.admin_activation_required || invitation.active))) fail(403, 'INVITATION_UNAVAILABLE', 'Este convite não está disponível ou expirou.');
    return invitation;
  }

  async function route(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; worker-src 'self'; manifest-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; media-src 'self' blob:; object-src 'none'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    if (appOrigin.startsWith('https:')) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    const url = new URL(req.url, appOrigin), path = url.pathname, method = req.method;
    if (method === 'GET' && path === '/healthz') return json(res, 200, { ok: true });
    if (method === 'GET' && path === '/api/version') return json(res, 200, { version: frontendVersion });
    if (['GET', 'HEAD'].includes(method) && path === '/cadastro/') {
      res.writeHead(308, { Location: '/cadastro', 'Cache-Control': 'no-store' });
      return res.end();
    }
    const staticFiles = {
      '/': ['index.html', 'text/html; charset=utf-8', 'no-store'],
      '/cadastro': ['index.html', 'text/html; charset=utf-8', 'no-store'],
      '/index.html': ['index.html', 'text/html; charset=utf-8', 'no-store'],
      '/app.js': ['app.js', 'text/javascript; charset=utf-8', 'no-cache'],
      '/operational-ui.js': ['operational-ui.js','text/javascript; charset=utf-8','no-cache'],
      '/operations.css': ['operations.css','text/css; charset=utf-8','no-cache'],
      '/pwa.js': ['pwa.js', 'text/javascript; charset=utf-8', 'no-cache'],
      '/notifications.js': ['notifications.js', 'text/javascript; charset=utf-8', 'no-cache'],
      '/training/lessons.js': ['training/lessons.js', 'text/javascript; charset=utf-8', 'no-cache'],
      '/sw.js': ['sw.js', 'text/javascript; charset=utf-8', 'no-cache, no-store'],
      '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json; charset=utf-8', 'no-cache'],
      '/offline.html': ['offline.html', 'text/html; charset=utf-8', 'public, max-age=0, must-revalidate'],
      '/icons/icon-192.png': ['icons/icon-192.png', 'image/png', 'public, max-age=86400'],
      '/icons/icon-512.png': ['icons/icon-512.png', 'image/png', 'public, max-age=86400'],
      '/icons/icon-maskable-192.png': ['icons/icon-maskable-192.png', 'image/png', 'public, max-age=86400'],
      '/icons/icon-maskable-512.png': ['icons/icon-maskable-512.png', 'image/png', 'public, max-age=86400'],
      '/icons/apple-touch-icon.png': ['icons/apple-touch-icon.png', 'image/png', 'public, max-age=86400'],
      '/brand/baze-poster-720.webp': ['brand/baze-poster-720.webp', 'image/webp', 'public, max-age=86400'],
      '/brand/logo-dark.svg': ['brand/logo-dark.svg', 'image/svg+xml', 'public, max-age=86400'],
      '/brand/symbol-dark.svg': ['brand/symbol-dark.svg', 'image/svg+xml', 'public, max-age=86400'],
      '/brand/share-bazepay-v1.jpg': ['brand/share-bazepay-v1.jpg', 'image/jpeg', 'public, max-age=86400'],
      '/brand/fonts/Unbounded-Latin.woff2': ['brand/fonts/Unbounded-Latin.woff2', 'font/woff2', 'public, max-age=86400'],
      '/brand/fonts/Inter-Latin.woff2': ['brand/fonts/Inter-Latin.woff2', 'font/woff2', 'public, max-age=86400'],
      '/brand/fonts/Inter-Latin-500.woff2': ['brand/fonts/Inter-Latin-500.woff2', 'font/woff2', 'public, max-age=86400'],
      '/brand/fonts/Inter-Latin-600.woff2': ['brand/fonts/Inter-Latin-600.woff2', 'font/woff2', 'public, max-age=86400'],
      '/brand/fonts/Inter-Latin-700.woff2': ['brand/fonts/Inter-Latin-700.woff2', 'font/woff2', 'public, max-age=86400'],
    };
    if (['GET', 'HEAD'].includes(method) && Object.hasOwn(staticFiles, path)) {
      const [name, mime, cacheControl] = staticFiles[path];
      try {
        let data = readFileSync(join(publicAssetRoot,name));
        if (name === 'sw.js') data = Buffer.from(data.toString('utf8').replaceAll('__CRM_APP_VERSION__', frontendVersion));
        if (name === 'index.html') {
          const sharePath = path === '/cadastro' ? '/cadastro' : '/';
          const shareVersion = url.searchParams.get('v') === 'b2' ? '?v=b2' : '';
          data = Buffer.from(data.toString('utf8')
            .replaceAll('__CRM_APP_VERSION__', frontendVersion)
            .replaceAll('__CRM_SHARE_URL__', htmlAttribute(`${appOrigin}${sharePath}${shareVersion}`))
            .replaceAll('__CRM_SHARE_IMAGE__', htmlAttribute(`${appOrigin}/brand/share-bazepay-v1.jpg`)));
        }
        res.writeHead(200, { 'Content-Type': mime, 'Content-Length': data.length, 'Cache-Control': cacheControl, ...(path === '/sw.js' ? { 'Service-Worker-Allowed': '/' } : {}) });
        return res.end(method === 'HEAD' ? undefined : data);
      } catch { fail(404, 'NOT_FOUND', 'Página não encontrada.'); }
    }
    if (!path.startsWith('/api/')) fail(404, 'NOT_FOUND', 'Rota não encontrada.');
    if(path.startsWith('/api/integrations/v1/')) {
      const mutation=!['GET','HEAD'].includes(method);
      if(req.headers.origin&&req.headers.origin!==appOrigin)fail(403,'ORIGIN_REJECTED','Origem da requisição não permitida.');
      if(mutation&&!(req.headers['content-type']||'').toLowerCase().startsWith('application/json'))fail(415,'JSON_REQUIRED','Envie JSON nesta operação.');
      const body=mutation?await readBody(req):null,result=integrations.external(method,path,body,req.headers,url.searchParams,req.socket?.remoteAddress);
      if(result.managerIds)notifyChange({managerIds:result.managerIds});
      return json(res,result.status,result.body);
    }
    const mutation = !['GET', 'HEAD'].includes(method);
    if (mutation) {
      if (req.headers.origin !== appOrigin) fail(403, 'ORIGIN_REJECTED', 'Origem da requisição não permitida.');
      if (!(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) fail(415, 'JSON_REQUIRED', 'Envie JSON nesta operação.');
    }
    let user = session(req);
    const developerAllowed=()=>path==='/api/session'||path==='/api/bootstrap'||path==='/api/events'||path==='/api/auth/logout'||path==='/api/auth/password'||path==='/api/development'||path.startsWith('/api/development/')||path.startsWith('/api/push/');
    if(developerOnly(user)&&!developerAllowed())fail(403,'DEVELOPER_SCOPE','Este acesso é restrito ao desenvolvimento.');
    const uploadRoute = method === 'POST' && /^\/api\/conversations\/([^/]+)\/media$/.exec(path);
    if (uploadRoute) {
      if (!user) fail(401, 'AUTH_REQUIRED', 'Entre na sua conta para continuar.');
      conversation(uploadRoute[1], user);
      if (activeMediaUploads >= 1) fail(429, 'MEDIA_UPLOAD_BUSY', 'Outro arquivo está sendo processado. Aguarde antes de enviar mais uma mídia.');
      activeMediaUploads++; mediaUploads.add(req);
    }
    const evidenceUpload=method==='POST'&&/^\/api\/tickets\/([^/]+)\/attachments$/.exec(path);
    if(evidenceUpload){if(!user)fail(401,'AUTH_REQUIRED','Entre na sua conta para continuar.');ticket(evidenceUpload[1],user);if(activeMediaUploads>=1)fail(429,'MEDIA_UPLOAD_BUSY','Outro arquivo está sendo processado.');activeMediaUploads++;mediaUploads.add(req);}
    const body = mutation ? await readBody(req, uploadRoute||evidenceUpload ? MAX_MEDIA_BODY : MAX_BODY) : null;
    if (mutation) user = session(req);
    if(developerOnly(user)&&!developerAllowed())fail(403,'DEVELOPER_SCOPE','Este acesso é restrito ao desenvolvimento.');
    if (method === 'GET' && path === '/api/session') return json(res, 200, { user: exposedUser(user) });
    if (method === 'GET' && path === '/api/registration/status') return json(res, 200, { enabled: registrationEnabled(), approvalRequired: true });
    if (method === 'POST' && path === '/api/admin-invitations/status') {
      limitRegistration(req, true);
      const invitation = adminInvitation(body.token);
      return json(res, 200, { email: invitation.email, name: invitation.name, activationRequired: !!invitation.activation_required });
    }
    if (method === 'POST' && path === '/api/admin-invitations/activate') {
      if (user) fail(409, 'ALREADY_AUTHENTICATED', 'Saia da conta atual antes de ativar este convite.');
      limitRegistration(req, true);
      if (Object.keys(body).some(key => !['token','name','password'].includes(key))) fail(400, 'INVALID_INVITATION_FIELD', 'Use apenas os dados de ativação deste convite.');
      const name = string(body.name, 'Nome'), hashed = hashPassword(password(body.password));
      transaction(db, () => {
        const invitation = adminInvitation(body.token);
        if (!invitation.activation_required) fail(409, 'INVITATION_ALREADY_CONFIGURED', 'Esta conta já possui senha. Entre com o acesso existente.');
        db.prepare('UPDATE admin_invitations SET consumed_at=? WHERE token_hash=?').run(now(), invitation.token_hash);
        db.prepare("UPDATE users SET name=?,password_hash=?,active=1,approval_status='approved',admin_activation_required=0 WHERE id=? AND role='admin'").run(name, hashed, invitation.user_id);
        db.prepare('DELETE FROM sessions WHERE user_id=?').run(invitation.user_id);
        push.revokeUser(invitation.user_id);
        activity({ actorId: invitation.user_id, managerId: invitation.user_id, kind: 'admin_invitation_activated', description: 'Convite de acesso administrativo ativado.' });
      });
      return json(res, 200, { activated: true });
    }
    if (method === 'POST' && path === '/api/auth/register') {
      if (!registrationEnabled()) fail(503, 'REGISTRATION_UNAVAILABLE', 'O cadastro de gerentes não está disponível neste momento.');
      if (user) fail(409, 'ALREADY_AUTHENTICATED', 'Você já está conectado. Saia da conta antes de criar outro acesso.');
      limitRegistration(req);
      if (['role', 'active', 'approvalStatus', 'approval_status', 'managerId', 'userId', 'id', 'channelId'].some(key => Object.hasOwn(body, key))) fail(400, 'INVALID_REGISTRATION_FIELD', 'O cadastro cria somente seu próprio acesso de gerente.');
      const values = { name: string(body.name, 'Nome'), email: email(body.email), password: password(body.password) };
      const displayPhone = body.displayPhone ? phone(body.displayPhone) : '';
      const result = transaction(db, () => {
        if (!registrationEnabled()) fail(503, 'REGISTRATION_UNAVAILABLE', 'O cadastro de gerentes não está disponível neste momento.');
        if (db.prepare('SELECT 1 FROM users WHERE email=?').get(values.email)) fail(409, 'EMAIL_EXISTS', 'Este e-mail já possui acesso. Entre com sua conta ou fale com o administrador.');
        return provisionManager({ ...values, displayPhone });
      });
      return json(res, 201, { user: result.account, approvalRequired: true });
    }
    if (method === 'POST' && path === '/api/setup/status') {
      setupAllowed(body.token);
      return json(res, 200, { available: true });
    }
    if (method === 'POST' && path === '/api/setup') {
      // The first-admin gate and account creation share one write transaction;
      // a second process cannot pass the gate between the check and INSERT.
      const result = transaction(db, () => {
        setupAllowed(body.token);
        const account = createUser(db, { name: string(body.name, 'Nome'), email: email(body.email), role: 'admin', password: password(body.password) });
        const sessionCookie = issueSession(account);
        activity({ actorId: account.id, managerId: account.id, kind: 'initial_admin_created', description: 'Administrador inicial cadastrado.' });
        return { account, sessionCookie };
      });
      return json(res, 201, { user: result.account }, { 'Set-Cookie': result.sessionCookie });
    }
    if (method === 'POST' && path === '/api/auth/login') {
      const address = email(body.email); const key = limited(req, address);
      const p = typeof body.password === 'string' && body.password.length <= 256 ? body.password : '';
      const account = db.prepare('SELECT * FROM users WHERE email=?').get(address);
      const valid = checkPassword(p, account?.password_hash || dummyHash);
      if (!account || !valid) fail(401, 'INVALID_CREDENTIALS', 'E-mail ou senha inválidos.');
      if (account.archived_at) fail(401, 'INVALID_CREDENTIALS', 'E-mail ou senha inválidos.');
      if (account.approval_status === 'pending') fail(403, 'ACCOUNT_PENDING', 'Seu cadastro aguarda aprovação do administrador. Você poderá entrar após a liberação.');
      if (account.admin_activation_required) fail(403, 'ADMIN_ACTIVATION_REQUIRED', 'Ative seu acesso pelo convite administrativo recebido.');
      if (!account.active) fail(401, 'INVALID_CREDENTIALS', 'E-mail ou senha inválidos.');
      const sessionCookie = issueSession(account);
      loginAttempts.delete(key);
      return json(res, 200, { user: exposedUser(account) }, { 'Set-Cookie': sessionCookie });
    }
    if (method === 'POST' && path === '/api/auth/logout') {
      const raw = /(?:^|;\s*)crm_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
      if (user && body.deviceId) { try { push.unsubscribe(user.id, body.deviceId); } catch (error) { if (!(error instanceof PushError)) throw error; } }
      if (raw) { push.revokeSession(tokenHash(raw)); db.prepare('DELETE FROM sessions WHERE token_hash=?').run(tokenHash(raw)); }
      revalidateEvents();
      return json(res, 200, {}, { 'Set-Cookie': cookie('', true) });
    }
    if (!user) fail(401, 'AUTH_REQUIRED', 'Entre na sua conta para continuar.');
    const trainingDownload=['GET','HEAD'].includes(method) && /^\/api\/training\/([^/]+)$/.exec(path);
    if(trainingDownload)return serveTraining(req,res,trainingDownload[1]);
    if(path==='/api/integrations'||path.startsWith('/api/integrations/')) {
      const result=integrations.manage(method,path,body,user,url.searchParams);
      return json(res,result.status,result.body);
    }
    if (method === 'GET' && path === '/api/push/config') return json(res, 200, push.config());
    if (method === 'GET' && path === '/api/push/status') return json(res, 200, push.status(user.id, url.searchParams.get('deviceId')));
    if (method === 'POST' && path === '/api/push/status') {
      const raw = /(?:^|;\s*)crm_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
      return json(res, 200, push.status(user.id, body.deviceId, body.subscription ?? null, tokenHash(raw)));
    }
    if (method === 'POST' && path === '/api/push/subscriptions') {
      const raw = /(?:^|;\s*)crm_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
      return json(res, 201, push.subscribe({ userId: user.id, sessionHash: tokenHash(raw), deviceId: body.deviceId, subscription: body.subscription }));
    }
    if (method === 'POST' && path === '/api/push/unsubscribe') return json(res, 200, push.unsubscribe(user.id, body.deviceId));
    const pushDelete = method === 'DELETE' && /^\/api\/push\/subscriptions\/([^/]+)$/.exec(path);
    if (pushDelete) return json(res, 200, push.unsubscribe(user.id, pushDelete[1]));
    if (method === 'POST' && path === '/api/push/test') return json(res, 202, push.enqueueTest(user.id, body.deviceId));
    if (method === 'GET' && path === '/api/events') return openEvents(req, res, user);


    if(path==='/api/support'&&method==='GET')return json(res,200,supportSnapshot(user));
    if(path==='/api/support/team'&&method==='GET')return json(res,200,{team:sharedSupport.team(user)});
    if(path.startsWith('/api/support/')){
      const beforeIds=sharedSupport.team({id:'system',role:'admin'}).members.map(m=>m.userId||m.id),extraIds=[user.id];let result;
      let supportMatch;
      if(method==='PATCH'&&(supportMatch=/^\/api\/support\/members\/([^/]+)$/.exec(path))){result=sharedSupport.setMember(user,supportMatch[1],body);extraIds.push(supportMatch[1]);}
      if(method==='POST'&&path==='/api/support/groups'){
        admin(user);if(Array.isArray(body.groupIds))for(const id of body.groupIds)extraIds.push(...db.prepare('SELECT c.assignee_id FROM managed_group_links l JOIN conversations c ON c.id=l.conversation_id WHERE l.group_id=?').all(id).map(c=>c.assignee_id));
        result=sharedSupport.assignGroups(user,body);sharedSupport.sync();
      }
      if(method==='POST'&&(supportMatch=/^\/api\/support\/groups\/([^/]+)\/reconcile$/.exec(path)))result=sharedSupport.reconcileUnassignedReply(user,supportMatch[1],body);
      if(method==='PATCH'&&path==='/api/support/availability')result=sharedSupport.setAvailability(user,body);
      if(method==='PATCH'&&path==='/api/support/policy')result=sharedSupport.setPolicy(user,body);
      if((supportMatch=/^\/api\/support\/attendances\/([^/]+)(?:\/(claim|transfer|release|state|resolve|reopen|reconcile))?$/.exec(path))){
        if(method==='GET'&&!supportMatch[2])return json(res,200,sharedSupport.detail(user,supportMatch[1],{channelStates:supportChannelStates()}));
        if(method==='POST'&&supportMatch[2]){
          const action=supportMatch[2],allowed={claim:['version'],transfer:['version','targetManagerId','reason'],release:['version','reason'],state:['version','status','reason'],resolve:['version','reason'],reopen:['version','reason'],reconcile:['version','status','reason']}[action];
          if(Object.keys(body).some(key=>!allowed.includes(key)))fail(400,'INVALID_SUPPORT_FIELD','Use apenas os campos disponíveis no atendimento.');
          result=action==='reconcile'?sharedSupport.reconcileReply(user,supportMatch[1],body):action==='state'?sharedSupport.setState(user,supportMatch[1],body):sharedSupport[action](user,supportMatch[1],body);
        }
      }
      if(result!==undefined){notifyChange({managerIds:[...beforeIds,...sharedSupport.team({id:'system',role:'admin'}).members.map(m=>m.userId||m.id),...extraIds].filter(Boolean)});return json(res,200,result);}
    }
    if(path==='/api/operation'&&method==='GET')return json(res,200,operationalCenter.snapshot(user));
    if(path==='/api/operation/policy'){
      if(method==='GET')return json(res,200,{policy:getGroupPolicy(db,user)});
      if(method==='PATCH'){transaction(db,()=>setGroupPolicy(db,user,body));notifyChange({managerIds:db.prepare('SELECT manager_id AS id FROM managed_groups UNION SELECT substitute_id AS id FROM managed_groups').all().map(r=>r.id).filter(Boolean)});return json(res,200,{policy:getGroupPolicy(db,user)});}
    }
    if(path==='/api/operation/center-policy'){
      admin(user);if(method==='GET')return json(res,200,{centerPolicy:operationalCenter.policy()});
      if(method==='PATCH')return json(res,200,{centerPolicy:operationalCenter.setPolicy(user,body)});
    }
    if(path==='/api/operation/reports'&&method==='GET')return json(res,200,operationalCenter.reports(user,url.searchParams.get('date')));
    let operationalMatch;
    if((operationalMatch=/^\/api\/operation\/groups\/([^/]+)$/.exec(path))){
      if(method==='PATCH'){const before=getManagedGroupDetail(db,user,operationalMatch[1]).group;transaction(db,()=>updateManagedGroup(db,user,operationalMatch[1],body));const after=getManagedGroupDetail(db,user,operationalMatch[1]).group;notifyChange({managerIds:[before.managerId,before.substituteId,after.managerId,after.substituteId].filter(Boolean)});}
      if(['GET','PATCH'].includes(method))return json(res,200,getManagedGroupDetail(db,user,operationalMatch[1],{channelStates:db.prepare('SELECT * FROM channels').all().map(publicChannel)}));
    }
    if(method==='POST'&&(operationalMatch=/^\/api\/operation\/messages\/([^/]+)\/decision$/.exec(path))){const source=db.prepare('SELECT conversation_id FROM messages WHERE id=?').get(operationalMatch[1]);if(source&&sharedSupport.isSharedConversation(source.conversation_id))fail(409,'SHARED_ATTENDANCE_REQUIRED','Use a fila compartilhada para resolver este atendimento.');const result=transaction(db,()=>decideGroupMessage(db,user,operationalMatch[1],body));const target=db.prepare('SELECT conversation_id FROM messages WHERE id=?').get(operationalMatch[1]);notifyChange({conversationId:target?.conversation_id});return json(res,200,result);}
    if(method==='POST'&&(operationalMatch=/^\/api\/operation\/alerts\/([^/]+)\/ack$/.exec(path)))return json(res,200,operationalCenter.acknowledge(user,operationalMatch[1]));
    if((operationalMatch=/^\/api\/operation\/sellers\/([^/]+)(?:\/(notes))?$/.exec(path))){
      if(method==='GET'&&!operationalMatch[2])return json(res,200,operationalCenter.seller(user,operationalMatch[1]));
      if(method==='POST'&&operationalMatch[2]==='notes')return json(res,201,operationalCenter.note(user,operationalMatch[1],body));
    }
    if(method==='PATCH'&&(operationalMatch=/^\/api\/users\/([^/]+)\/developer$/.exec(path))){
      admin(user);if(Object.keys(body).some(k=>k!=='enabled'))fail(400,'INVALID_INPUT','Informe apenas a permissão de desenvolvimento.');
      const result=transaction(db,()=>{const result=ticketWorkflow.setDeveloper(user,operationalMatch[1],body.enabled);if(result.changed){db.prepare('DELETE FROM sessions WHERE user_id=?').run(operationalMatch[1]);push.revokeUser(operationalMatch[1]);}return result;});revalidateEvents();notifyChange();return json(res,200,result);
    }
    if(path==='/api/development'){
      if(method==='GET')return json(res,200,ticketWorkflow.listIssues(user));
      if(method==='POST'){const result=ticketWorkflow.createIssue(user,body);notifyChange({managerIds:[result.issue.assignedToId].filter(Boolean)});return json(res,result.created?201:200,result);}
    }
    if((operationalMatch=/^\/api\/development\/([^/]+)(?:\/(comments|tickets)(?:\/([^/]+))?)?$/.exec(path))){
      const [,,kind,related]=operationalMatch;
      if(method==='GET'&&!kind)return json(res,200,ticketWorkflow.issueDetail(operationalMatch[1],user));
      let result;
      const before= ticketWorkflow.issueDetail(operationalMatch[1],user);
      if(method==='PATCH'&&!kind)result=ticketWorkflow.updateIssue(operationalMatch[1],user,body);
      if(method==='POST'&&kind==='comments')result=ticketWorkflow.commentIssue(operationalMatch[1],user,body);
      if(['POST','DELETE'].includes(method)&&kind==='tickets'&&related)result=ticketWorkflow.linkTicket(operationalMatch[1],related,user,{remove:method==='DELETE'});
      if(result){notifyChange({managerIds:[before.issue.assignedToId,result.issue.assignedToId].filter(Boolean)});return json(res,200,result);}
    }
    if((operationalMatch=/^\/api\/tickets\/([^/]+)\/workflow$/.exec(path))&&method==='PATCH'){const result=ticketWorkflow.update(operationalMatch[1],user,body);if(result.changed){ticketIntegrationEvent('ticket.updated',operationalMatch[1]);notifyChange({managerIds:[result.managerId]});}return json(res,200,ticketDetail(ticket(operationalMatch[1],user)));}
    if((operationalMatch=/^\/api\/tickets\/([^/]+)\/attachments(?:\/([^/]+))?$/.exec(path))){
      const ticketId=operationalMatch[1];
      if(['GET','HEAD'].includes(method)&&operationalMatch[2]){const row=ticketWorkflow.attachment(ticketId,operationalMatch[2],user),file=mediaStore.open(row.media_key,row.media_size);return serveFile(req,res,{...file,mime:row.mime_type,disposition:`attachment; filename*=UTF-8''${encodeURIComponent(safeFileName(row.file_name))}`});}
      if(method==='GET'&&!operationalMatch[2])return json(res,200,{attachments:ticketWorkflow.listAttachments(ticketId,user)});
      if(method==='POST'&&!operationalMatch[2]){
        const current=ticket(ticketId,user);ticketFields(body,['type','mimeType','fileName','data','clientRequestId','caption','sourceMessageId']);
        const clientRequestId=ticketRequestId(body.clientRequestId),caption=body.caption===undefined?'':string(body.caption,'Legenda',1000,true),sourceMessageId=body.sourceMessageId?ticketRequestId(body.sourceMessageId):null;
        if(sourceMessageId&&body.data!==undefined)fail(400,'INVALID_MEDIA','Escolha um arquivo ou uma mensagem de origem.');
        let saved,decoded;
        if(sourceMessageId){const known=ticketWorkflow.prepareAttachment(ticketId,user,{clientRequestId,caption,sourceMessageId});if(known.duplicate)return json(res,200,{created:false,attachment:known.attachment});const source=db.prepare('SELECT * FROM messages WHERE id=?').get(sourceMessageId);if(!source)fail(404,'NOT_FOUND','Mensagem não encontrada.');conversation(source.conversation_id,user);if(viewOnceMedia(source)||!source.media_key)fail(409,'MEDIA_UNAVAILABLE','Arquivo de origem não disponível.');saved={key:source.media_key,size:source.media_size,fileName:source.media_name,mimeType:source.media_mime};}
        else{decoded=decodeMedia({...body,type:'document'});saved={key:createHash('sha256').update(decoded.buffer).digest('hex')+'.bin',size:decoded.buffer.length,fileName:decoded.fileName,mimeType:decoded.mimeType};}
        const preflight=ticketWorkflow.prepareAttachment(ticketId,user,{media:saved,clientRequestId,caption,sourceMessageId});if(preflight.duplicate)return json(res,200,{created:false,attachment:preflight.attachment});
        const result=transaction(db,()=>{const result=ticketWorkflow.addAttachment(ticketId,user,{media:saved,clientRequestId,caption,sourceMessageId});if(decoded&&result.created)mediaStore.save(decoded);return result;});if(result.created)notifyChange({managerIds:[current.created_by_id]});return json(res,result.created?201:200,result);
      }
    }
    const mediaDownload = ['GET', 'HEAD'].includes(method) && /^\/api\/messages\/([^/]+)\/media$/.exec(path);
    if (mediaDownload) {
      const message = db.prepare('SELECT * FROM messages WHERE id=?').get(mediaDownload[1]);
      if (!message) fail(404, 'NOT_FOUND', 'Mídia não encontrada.');
      conversation(message.conversation_id, user);
      if(viewOnceMedia(message))fail(404,'MEDIA_UNAVAILABLE',VIEW_ONCE_ERROR);
      if (!message.media_key) fail(404, 'MEDIA_NOT_FOUND', 'Arquivo de mídia não disponível.');
      return serveMedia(req, res, url, message);
    }
    if (method === 'GET' && path === '/api/bootstrap') return json(res, 200, bootstrap(user));
    if (path === '/api/tickets' && method === 'GET') return json(res, 200, { tickets: ticketSummaries(user) });
    if (path === '/api/tickets' && method === 'POST') {
      ticketFields(body, ['title','description','priority','contactId','clientRequestId','messageId','category','workflowPriority','dueAt']);
      const title = string(body.title, 'Título', 160), description = string(body.description, 'Descrição', 8000);
      const requestId=ticketRequestId(body.clientRequestId),payloadSignature=ticketWorkflow.createRequestSignature({...body,title,description});
      const previousRequest=db.prepare('SELECT * FROM tickets WHERE created_by_id=? AND client_request_id=?').get(user.id,requestId),storedSignature=previousRequest?ticketWorkflow.storedCreateSignature(previousRequest.id,user):null;
      if(storedSignature){if(storedSignature!==payloadSignature)fail(409,'IDEMPOTENCY_CONFLICT','Identificador já usado em outro chamado.');return json(res,200,ticketDetail(ticket(previousRequest.id,user)));}
      const prepared=ticketWorkflow.prepareCreate(body,user);
      const priority = body.workflowPriority===undefined?(body.priority===undefined?'normal':body.priority):prepared.legacyPriority;
      if (!TICKET_PRIORITIES.has(priority)) fail(400, 'INVALID_TICKET_PRIORITY', 'Prioridade do chamado inválida.');
      const contactId = prepared.sellerContactId || (body.contactId === undefined || body.contactId === null || body.contactId === '' ? null : string(body.contactId, 'Contato', 36));
      if(prepared.sellerContactId&&body.contactId&&body.contactId!==prepared.sellerContactId)fail(400,'INVALID_TICKET_CONTACT','O seller precisa corresponder à mensagem de origem.');
      if (contactId && !REQUEST_UUID.test(contactId)) fail(400, 'INVALID_TICKET_CONTACT', 'Contato do chamado inválido.');
      const digest = tokenHash(JSON.stringify([title, description, priority, contactId,...(Object.keys(body).some(k=>['messageId','category','workflowPriority','dueAt'].includes(k))?prepared.digestParts:[])]));
      const result = transaction(db, () => {
        const duplicate = db.prepare('SELECT * FROM tickets WHERE created_by_id=? AND client_request_id=?').get(user.id, requestId);
        if (duplicate) {
          if (duplicate.request_digest !== digest) fail(409, 'IDEMPOTENCY_CONFLICT', 'Identificador já usado em outro chamado.');
          return { created: false, row: duplicate };
        }
        const seller = contactId ? (prepared.sellerContactId?db.prepare('SELECT * FROM contacts WHERE id=?').get(contactId):contactScoped(contactId, user)) : null;
        if (seller && chatType(seller) !== 'direct') fail(400, 'INVALID_TICKET_CONTACT', 'Vincule um contato individual ao chamado; grupos não são sellers.');
        const id = randomUUID(), at = now();
        db.prepare('INSERT INTO tickets(id,created_by_id,created_by_name,title,description,priority,contact_id,seller_name,seller_phone,created_at,updated_at,client_request_id,request_digest) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id, user.id, user.name, title, description, priority, contactId, seller?.name || null, seller?.phone || null, at, at, requestId, digest);
        ticketEvent(id, user, 'created', 'Chamado aberto.', at);
        ticketWorkflow.attachCreated(id,user,{...prepared,requestPayloadDigest:payloadSignature},at);
        ticketIntegrationEvent('ticket.created',id,at);
        return { created: true, row: db.prepare('SELECT * FROM tickets WHERE id=?').get(id) };
      });
      if (result.created) notifyChange({ managerIds: [user.id] });
      return json(res, result.created ? 201 : 200, ticketDetail(result.row));
    }
    const ticketRoute = /^\/api\/tickets\/([^/]+)(?:\/(comments))?$/.exec(path);
    if (ticketRoute) {
      if (method === 'GET' && !ticketRoute[2]) return json(res, 200, ticketDetail(ticket(ticketRoute[1], user)));
      if (method === 'POST' && ticketRoute[2] === 'comments') {
        const current = ticket(ticketRoute[1], user);
        ticketFields(body, ['text', 'clientRequestId']);
        const text = string(body.text, 'Comentário', 4000), requestId = ticketRequestId(body.clientRequestId), digest = tokenHash(text);
        const created = transaction(db, () => {
          const duplicate = db.prepare('SELECT request_digest FROM ticket_events WHERE ticket_id=? AND actor_id=? AND client_request_id=?').get(current.id, user.id, requestId);
          if (duplicate) {
            if (duplicate.request_digest !== digest) fail(409, 'IDEMPOTENCY_CONFLICT', 'Identificador já usado em outro comentário.');
            return false;
          }
          const at = now();
          const latest = ticket(current.id, user);
          if (user.role === 'manager' && latest.status === 'resolved') {
            db.prepare("UPDATE tickets SET status='open',resolution=NULL,resolved_at=NULL WHERE id=?").run(current.id);
            ticketEvent(current.id, user, 'status_changed', 'Chamado reaberto pelo autor ao enviar um novo comentário.', at);
          }
          ticketWorkflow.syncLegacy(current.id,user,{before:latest,at});
          ticketEvent(current.id, user, 'comment', text, at, requestId, digest);
          db.prepare('UPDATE tickets SET updated_at=? WHERE id=?').run(at, current.id);
          ticketIntegrationEvent('ticket.updated',current.id,at);
          return true;
        });
        if (created) notifyChange({ managerIds: [current.created_by_id] });
        return json(res, created ? 201 : 200, ticketDetail(ticket(current.id, user)));
      }
      if (method === 'PATCH' && !ticketRoute[2]) {
        admin(user);
        const current = ticket(ticketRoute[1], user);
        ticketFields(body, ['status','priority','department','assignedToId','resolution','workflowStatus','workflowPriority','category','dueAt']);
        const extended=Object.fromEntries(Object.entries(body).filter(([key])=>['workflowStatus','workflowPriority','category','dueAt'].includes(key)));
        if(Object.keys(extended).length){
          const legacy=Object.fromEntries(Object.entries(body).filter(([key])=>['department','assignedToId'].includes(key)));
          if('status'in body||'priority'in body)fail(400,'INVALID_TICKET_FIELD','Use os campos do fluxo ampliado sem duplicar status ou prioridade.');
          if('resolution'in body)extended.resolution=body.resolution;
          let mutated=false;transaction(db,()=>{
            const nextDepartment='department'in legacy?string(legacy.department,'Departamento',80):current.department;
            let assigned=current.assigned_to_id;if('assignedToId'in legacy){assigned=legacy.assignedToId||null;if(assigned&&!db.prepare("SELECT 1 FROM users WHERE id=? AND role='admin' AND active=1 AND approval_status='approved' AND admin_activation_required=0 AND archived_at IS NULL").get(assigned))fail(400,'INVALID_TICKET_ASSIGNEE','Selecione um administrador ativo.');}
            const result=ticketWorkflow.update(current.id,user,extended);mutated=result.changed||nextDepartment!==current.department||assigned!==current.assigned_to_id;const at=now();
            if(nextDepartment!==current.department)ticketEvent(current.id,user,'department_changed',`Departamento: ${current.department} → ${nextDepartment}.`,at);
            if(assigned!==current.assigned_to_id)ticketEvent(current.id,user,'assignment_changed',assigned?'Responsável interno atualizado.':'Responsável interno removido.',at);
            db.prepare('UPDATE tickets SET department=?,assigned_to_id=?,updated_at=CASE WHEN department<>? OR assigned_to_id IS NOT ? THEN ? ELSE updated_at END WHERE id=?').run(nextDepartment,assigned,nextDepartment,assigned,at,current.id);
            if(mutated)ticketIntegrationEvent('ticket.updated',current.id,at);
          });if(mutated)notifyChange({managerIds:[current.created_by_id]});return json(res,200,ticketDetail(ticket(current.id,user)));
        }
        if (!Object.keys(body).length) fail(400, 'INVALID_TICKET_FIELD', 'Informe uma alteração para o chamado.');
        const next = { ...current };
        if (Object.hasOwn(body, 'status')) {
          if (!TICKET_STATUSES.has(body.status)) fail(400, 'INVALID_TICKET_STATUS', 'Status do chamado inválido.');
          next.status = body.status;
        }
        if (Object.hasOwn(body, 'priority')) {
          if (!TICKET_PRIORITIES.has(body.priority)) fail(400, 'INVALID_TICKET_PRIORITY', 'Prioridade do chamado inválida.');
          next.priority = body.priority;
        }
        if (Object.hasOwn(body, 'department')) next.department = string(body.department, 'Departamento', 80);
        if (Object.hasOwn(body, 'assignedToId')) {
          if (body.assignedToId === null || body.assignedToId === '') next.assigned_to_id = null;
          else {
            const assigned = db.prepare("SELECT id FROM users WHERE id=? AND role='admin' AND active=1 AND approval_status='approved' AND admin_activation_required=0 AND archived_at IS NULL").get(string(body.assignedToId, 'Responsável', 36));
            if (!assigned) fail(400, 'INVALID_TICKET_ASSIGNEE', 'Selecione um administrador ativo para o chamado.');
            next.assigned_to_id = assigned.id;
          }
        }
        if (Object.hasOwn(body, 'resolution')) next.resolution = string(body.resolution, 'Resolução', 8000);
        if (next.status === 'resolved' && !next.resolution) fail(400, 'TICKET_RESOLUTION_REQUIRED', 'Descreva a resolução antes de fechar o chamado.');
        if (Object.hasOwn(body, 'resolution') && next.status !== 'resolved') fail(400, 'INVALID_TICKET_RESOLUTION', 'A resolução é registrada ao fechar o chamado.');
        const at = now(), changes = [];
        const statusNames = { open: 'Aberto', in_progress: 'Em andamento', waiting: 'Aguardando', resolved: 'Resolvido' };
        const priorityNames = { normal: 'Normal', high: 'Alta', urgent: 'Urgente' };
        if (next.status !== current.status) changes.push(['status_changed', `Status: ${statusNames[current.status]} → ${statusNames[next.status]}.`]);
        if (next.priority !== current.priority) changes.push(['priority_changed', `Prioridade: ${priorityNames[current.priority]} → ${priorityNames[next.priority]}.`]);
        if (next.department !== current.department) changes.push(['department_changed', `Departamento: ${current.department} → ${next.department}.`]);
        if (next.assigned_to_id !== current.assigned_to_id) changes.push(['assignment_changed', next.assigned_to_id ? `Responsável: ${db.prepare('SELECT name FROM users WHERE id=?').get(next.assigned_to_id).name}.` : 'Responsável removido.']);
        if (next.status !== 'resolved') { next.resolved_at = null; next.resolution = null; }
        else {
          next.resolved_at = current.status === 'resolved' ? current.resolved_at : at;
          if (next.resolution !== current.resolution || current.status !== 'resolved') changes.push(['resolved', next.resolution]);
        }
        if (changes.length) {
          transaction(db, () => {
            db.prepare('UPDATE tickets SET status=?,priority=?,department=?,assigned_to_id=?,resolution=?,resolved_at=?,updated_at=? WHERE id=?').run(next.status, next.priority, next.department, next.assigned_to_id, next.resolution, next.resolved_at, at, current.id);
            for (const [kind, text] of changes) ticketEvent(current.id, user, kind, text, at);
            ticketWorkflow.syncLegacy(current.id,user,{before:current,at});
            ticketIntegrationEvent('ticket.updated',current.id,at);
          });
          notifyChange({ managerIds: [current.created_by_id] });
        }
        return json(res, 200, ticketDetail(ticket(current.id, user)));
      }
    }
    if (method === 'POST' && path === '/api/auth/password') {
      if (typeof body.currentPassword !== 'string' || body.currentPassword.length > 256 || !checkPassword(body.currentPassword, user.password_hash)) fail(400, 'INVALID_PASSWORD', 'Senha atual inválida.');
      const hashed = hashPassword(password(body.newPassword));
      transaction(db, () => { db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hashed, user.id); push.revokeUser(user.id); db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id); activity({ actorId: user.id, managerId: user.id, kind: 'password_changed', description: 'Senha alterada e sessões encerradas.' }); });
      revalidateEvents();
      return json(res, 200, {}, { 'Set-Cookie': cookie('', true) });
    }
    if (method === 'POST' && path === '/api/users') {
      admin(user);
      if (body.role !== 'manager') fail(400, 'INVALID_ROLE', 'Cadastre gerentes por esta tela.');
      const values = { name: string(body.name, 'Nome'), email: email(body.email), role: 'manager', password: password(body.password) };
      if (db.prepare('SELECT 1 FROM users WHERE email=?').get(values.email)) fail(409, 'EMAIL_EXISTS', 'Este e-mail já está cadastrado.');
      const created = createUser(db, values);
      activity({ actorId: user.id, managerId: created.id, kind: 'user_created', description: 'Gerente cadastrado.' });
      return json(res, 201, { user: created });
    }
    let match;
    if (method === 'POST' && (match = /^\/api\/users\/([^/]+)\/(archive|restore)$/.exec(path))) {
      admin(user);
      const restoring = match[2] === 'restore';
      if (Object.keys(body).some(key => restoring || key !== 'replacementId')) fail(400, restoring ? 'INVALID_RESTORE_FIELD' : 'INVALID_ARCHIVE_FIELD', 'Use apenas os campos disponíveis nesta operação da equipe.');
      const result = transaction(db, () => {
        const target = db.prepare('SELECT * FROM users WHERE id=?').get(match[1]);
        if (!target) fail(404, 'NOT_FOUND', 'Pessoa não encontrada.');
        const transferred = { conversations: 0, tasks: 0, channels: 0, tickets: 0 };
        if (restoring) {
          if (!target.archived_at) return { user: publicUser(target), transferred, notify: [] };
          db.prepare('UPDATE users SET archived_at=NULL,active=? WHERE id=?').run(target.approval_status === 'approved' && !target.admin_activation_required ? 1 : 0, target.id);
          db.prepare('INSERT INTO activity(id,actor_id,conversation_id,manager_id,kind,description,created_at) VALUES(?,?,NULL,?,?,?,?)').run(randomUUID(), user.id, target.id, 'user_restored', 'Pessoa restaurada na equipe; dados preservados.', now());
          return { user: publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(target.id)), transferred, notify: [target.id] };
        }
        if (target.archived_at) return { user: publicUser(target), transferred, notify: [] };
        const activeAdmins = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin' AND active=1 AND approval_status='approved' AND admin_activation_required=0 AND archived_at IS NULL").get().n;
        if (target.role === 'admin' && target.active && target.approval_status === 'approved' && !target.admin_activation_required && activeAdmins <= 1) fail(409, 'LAST_ACTIVE_ADMIN', 'Mantenha ao menos um administrador ativo na equipe.');
        if (target.id === user.id) fail(409, 'SELF_ARCHIVE_FORBIDDEN', 'Você não pode remover seu próprio acesso da equipe.');
        const conversations = db.prepare('SELECT COUNT(*) AS n FROM conversations WHERE assignee_id=?').get(target.id).n;
        const tasks = db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE manager_id=? AND completed_at IS NULL').get(target.id).n;
        const channels = db.prepare('SELECT COUNT(*) AS n FROM channels WHERE manager_id=?').get(target.id).n;
        const replacementId = body.replacementId === undefined || body.replacementId === null || body.replacementId === '' ? null : string(body.replacementId, 'Responsável substituto', 36);
        if ((conversations || tasks || channels) && !replacementId) fail(409, 'REPLACEMENT_REQUIRED', 'Escolha um responsável para preservar os atendimentos, tarefas pendentes e canais desta pessoa.');
        const replacement = replacementId ? db.prepare("SELECT * FROM users WHERE id=? AND active=1 AND approval_status='approved' AND admin_activation_required=0 AND archived_at IS NULL").get(replacementId) : null;
        if (replacementId && (!replacement || developerOnly(replacement) || replacement.id === target.id)) fail(400, 'INVALID_REPLACEMENT', 'Selecione outra pessoa ativa e aprovada da equipe.');
        const at = now(), assignedTickets = db.prepare('SELECT id,created_by_id FROM tickets WHERE assigned_to_id=?').all(target.id);
        if (replacement) {
          transferred.conversations = Number(db.prepare('UPDATE conversations SET assignee_id=? WHERE assignee_id=?').run(replacement.id, target.id).changes);
          transferred.tasks = Number(db.prepare('UPDATE tasks SET manager_id=? WHERE manager_id=? AND completed_at IS NULL').run(replacement.id, target.id).changes);
          transferred.channels = Number(db.prepare('UPDATE channels SET manager_id=? WHERE manager_id=?').run(replacement.id, target.id).changes);
        }
        const ticketAssignee = replacement?.role === 'admin' ? replacement.id : null;
        for (const assigned of assignedTickets) {
          db.prepare('UPDATE tickets SET assigned_to_id=?,updated_at=? WHERE id=?').run(ticketAssignee, at, assigned.id);
          ticketEvent(assigned.id, user, 'assignment_changed', ticketAssignee ? `Responsável: ${replacement.name}. Acesso anterior removido da equipe.` : 'Responsável removido após o arquivamento do acesso anterior.', at);
        }
        transferred.tickets = assignedTickets.length;
        transferManagedGroupsOnArchive(db,user,target.id,replacement?.id||null,{at});
        db.prepare('UPDATE users SET active=0,archived_at=? WHERE id=?').run(at, target.id);
        sharedSupport.tick();
        db.prepare('DELETE FROM sessions WHERE user_id=?').run(target.id);
        push.revokeUser(target.id);
        db.prepare('INSERT INTO activity(id,actor_id,conversation_id,manager_id,kind,description,created_at) VALUES(?,?,NULL,?,?,?,?)').run(randomUUID(), user.id, target.id, 'user_archived', 'Pessoa removida da equipe; dados e histórico preservados.', at);
        return { user: publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(target.id)), transferred, notify: [target.id, ...(replacement ? [replacement.id] : []), ...assignedTickets.map(row => row.created_by_id)] };
      });
      revalidateEvents();
      if (result.notify.length) notifyChange({ managerIds: result.notify });
      return json(res, 200, { user: result.user, transferred: result.transferred });
    }
    if (method === 'POST' && (match = /^\/api\/users\/([^/]+)\/approve$/.exec(path))) {
      admin(user);
      const approved = transaction(db, () => {
        const target = db.prepare('SELECT * FROM users WHERE id=?').get(match[1]);
        if (!target) fail(404, 'NOT_FOUND', 'Gerente não encontrado.');
        if (target.archived_at) fail(409, 'USER_ARCHIVED', 'Restaure esta pessoa na equipe antes de alterar seu acesso.');
        if (target.role !== 'manager') fail(404, 'NOT_FOUND', 'Gerente não encontrado.');
        if (target.approval_status === 'pending') {
          db.prepare('DELETE FROM sessions WHERE user_id=?').run(target.id);
          push.revokeUser(target.id);
          db.prepare("UPDATE users SET approval_status='approved',active=1 WHERE id=? AND approval_status='pending'").run(target.id);
          activity({ actorId: user.id, managerId: target.id, kind: 'user_approved', description: 'Acesso do gerente aprovado pelo administrador.' });
        }
        return publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(target.id));
      });
      return json(res, 200, { user: approved });
    }
    if (method === 'PATCH' && (match = /^\/api\/users\/([^/]+)$/.exec(path))) {
      admin(user); if (typeof body.active !== 'boolean') fail(400, 'INVALID_INPUT', 'Status inválido.');
      const target = db.prepare('SELECT * FROM users WHERE id=?').get(match[1]);
      if (!target) fail(404, 'NOT_FOUND', 'Gerente não encontrado.');
      if (target.archived_at) fail(409, 'USER_ARCHIVED', 'Restaure esta pessoa na equipe antes de alterar seu acesso.');
      if (target.role !== 'manager') fail(404, 'NOT_FOUND', 'Gerente não encontrado.');
      if (body.active && target.approval_status === 'pending') fail(409, 'APPROVAL_REQUIRED', 'Aprove o cadastro deste gerente antes de ativar o acesso.');
      transaction(db, () => { db.prepare('UPDATE users SET active=? WHERE id=?').run(body.active ? 1 : 0, target.id); if (!body.active) push.revokeUser(target.id); db.prepare('DELETE FROM sessions WHERE user_id=?').run(target.id); activity({ actorId: user.id, managerId: target.id, kind: body.active ? 'user_activated' : 'user_paused', description: body.active ? 'Acesso do gerente ativado.' : 'Acesso do gerente pausado.' });if(!body.active)sharedSupport.tick(); });
      revalidateEvents();
      if (!body.active && whatsapp) for (const ch of db.prepare('SELECT id FROM channels WHERE manager_id=?').all(target.id)) await whatsapp.disconnect(ch.id);
      return json(res, 200, { user: publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(target.id)) });
    }
    if (method === 'POST' && path === '/api/channels') {
      admin(user); const owner = manager(body.managerId, true);
      const name = string(body.name, 'Nome do canal'), displayPhone = body.displayPhone ? phone(body.displayPhone) : '';
      const id = randomUUID();
      db.prepare('INSERT INTO channels(id,name,display_phone,manager_id,phone_number_id,created_at) VALUES(?,?,?,?,NULL,?)').run(id, name, displayPhone, owner.id, now());
      activity({ actorId: user.id, managerId: owner.id, kind: 'channel_created', description: 'Canal WhatsApp cadastrado.' });
      return json(res, 201, { channel: publicChannel(db.prepare('SELECT * FROM channels WHERE id=?').get(id)) });
    }
    if ((match = /^\/api\/channels\/([^/]+)\/(status|connect|disconnect|pairing-code)$/.exec(path))) {
      const ch = channelOwned(match[1], user); const operation = match[2];
      if (!whatsapp) {
        if (operation === 'status' && method === 'GET') return json(res, 200, { status: 'disconnected', error: 'Integração WhatsApp não configurada no servidor.' });
        fail(503, 'WHATSAPP_UNAVAILABLE', 'Integração WhatsApp não configurada no servidor.');
      }
      if (operation === 'status' && method === 'GET') return json(res, 200, await whatsapp.getStatus(ch.id));
      if (operation === 'pairing-code' && method === 'POST') {
        if (!db.prepare("SELECT 1 FROM users WHERE id=? AND active=1 AND approval_status='approved' AND archived_at IS NULL").get(ch.manager_id)) fail(409, 'MANAGER_PAUSED', 'Aprove e ative o responsável antes de conectar.');
        if (Object.keys(body).some(key => key !== 'phone')) fail(400, 'INVALID_INPUT', 'Informe apenas o número do WhatsApp.');
        const number = phone(body.phone);
        if (!/^[1-9]\d{7,14}$/.test(number)) fail(400, 'INVALID_INPUT', 'Use telefone com DDI e DDD.');
        if (typeof whatsapp.pairByNumber !== 'function') fail(503, 'WHATSAPP_PAIRING_UNAVAILABLE', 'A conexão por número está indisponível no servidor. Use o QR Code.');
        let result;
        try { result = await whatsapp.pairByNumber(ch.id, number); }
        catch (error) {
          const errors = {
            WHATSAPP_INVALID_PHONE: [400, 'Use telefone com DDI e DDD.'],
            WHATSAPP_PAIRING_BUSY: [429, 'Já existe uma solicitação em andamento. Aguarde alguns instantes.'],
            WHATSAPP_PAIRING_RATE_LIMIT: [429, 'Aguarde antes de solicitar outro código para este canal.'],
            WHATSAPP_PAIRING_UNAVAILABLE: [503, 'A conexão por número está indisponível. Use o QR Code.'],
            WHATSAPP_PAIRING_TIMEOUT: [504, 'O WhatsApp demorou para responder. Aguarde e tente novamente.'],
          };
          const entry = errors[error?.code];
          if (entry) fail(entry[0], error.code, entry[1]);
          fail(502, 'WHATSAPP_PAIRING_FAILED', 'Não foi possível solicitar o código. Confira o número e tente novamente.');
        }
        // A pause or reassignment while the adapter was starting must not reveal
        // the linking credential to a session that no longer owns this channel.
        const currentUser = session(req);
        if (!currentUser) fail(401, 'UNAUTHENTICATED', 'Sua sessão expirou. Entre novamente.');
        channelOwned(ch.id, currentUser);
        if (!db.prepare("SELECT 1 FROM users WHERE id=? AND active=1 AND approval_status='approved' AND archived_at IS NULL").get(ch.manager_id)) fail(409, 'MANAGER_PAUSED', 'Aprove e ative o responsável antes de conectar.');
        activity({ actorId: currentUser.id, managerId: ch.manager_id, kind: 'whatsapp_pairing', description: 'Conexão do WhatsApp por número solicitada.' });
        return json(res, 200, result);
      }
      if (method === 'POST' && ['connect', 'disconnect'].includes(operation)) {
        if (operation === 'connect' && !db.prepare("SELECT 1 FROM users WHERE id=? AND active=1 AND approval_status='approved' AND archived_at IS NULL").get(ch.manager_id)) fail(409, 'MANAGER_PAUSED', 'Aprove e ative o gerente antes de conectar.');
        await whatsapp[operation](ch.id);
        activity({ actorId: user.id, managerId: ch.manager_id, kind: `whatsapp_${operation}`, description: operation === 'connect' ? 'Conexão do WhatsApp solicitada.' : 'WhatsApp desconectado.' });
        return json(res, 200, await whatsapp.getStatus(ch.id));
      }
    }
    if (method === 'POST' && ((match = /^\/api\/channels\/([^/]+)\/history$/.exec(path)) || /^\/api\/conversations\/([^/]+)\/history$/.test(path))) {
      if (!whatsapp?.syncHistory) fail(503, 'HISTORY_UNAVAILABLE', 'Sincronização de histórico indisponível.');
      let channelId, options, targetConversation;
      if (match) {
        const ch = channelOwned(match[1], user); channelId = ch.id;
        const anchors = [];
        const recent = db.prepare('SELECT conversations.*,contacts.external_id,contacts.phone FROM conversations JOIN contacts ON contacts.id=conversations.contact_id WHERE conversations.channel_id=? ORDER BY last_message_at DESC LIMIT 10').all(ch.id);
        for (const c of recent) {
          const latest = db.prepare("SELECT * FROM messages WHERE conversation_id=? AND provider_id IS NOT NULL AND direction IN ('in','out') ORDER BY created_at DESC,id DESC LIMIT 1").get(c.id);
          const remoteId = c.external_id || (c.phone ? `${c.phone}@s.whatsapp.net` : null);
          if (latest && remoteId) anchors.push({ remoteId, providerId: latest.provider_id, timestamp: latest.created_at, fromMe: latest.direction === 'out', ...(GROUP_JID.test(remoteId) && USER_JID.test(latest.sender_id || '') ? { participantId: latest.sender_id } : {}) });
        }
        options = { anchors, count: 50, chatCount: 100, messagesPerChat: 50 };
      } else {
        targetConversation = conversation(/^\/api\/conversations\/([^/]+)\/history$/.exec(path)[1], user); channelId = targetConversation.channel_id;
        const target = db.prepare('SELECT * FROM contacts WHERE id=?').get(targetConversation.contact_id);
        const oldest = db.prepare("SELECT * FROM messages WHERE conversation_id=? AND provider_id IS NOT NULL AND direction IN ('in','out') ORDER BY created_at,id LIMIT 1").get(targetConversation.id);
        const remoteId = target.external_id || (target.phone ? `${target.phone}@s.whatsapp.net` : null);
        if (!oldest || !remoteId) fail(409, 'HISTORY_UNAVAILABLE', 'Ainda não há uma mensagem conhecida para buscar o histórico anterior.');
        options = { remoteId, before: { providerId: oldest.provider_id, timestamp: oldest.created_at, fromMe: oldest.direction === 'out', ...(GROUP_JID.test(remoteId) && USER_JID.test(oldest.sender_id || '') ? { participantId: oldest.sender_id } : {}) }, count: 50 };
      }
      if ((historyRequests.get(channelId) || 0) > Date.now() - 15000) fail(429, 'HISTORY_BUSY', 'Aguarde a sincronização em andamento antes de solicitar novamente.');
      historyRequests.set(channelId, Date.now());
      const result = await whatsapp.syncHistory(channelId, options);
      if(targetConversation)conversation(targetConversation.id,user);else channelOwned(channelId,user);
      if (result?.requested) notifyChange({ conversationId: targetConversation?.id, managerIds: [db.prepare('SELECT manager_id FROM channels WHERE id=?').get(channelId)?.manager_id] });
      return json(res, 200, result || { requested: false, status: 'unavailable' });
    }
    if (method === 'POST' && (match = /^\/api\/messages\/([^/]+)\/media\/fetch$/.exec(path))) {
      const message = db.prepare('SELECT * FROM messages WHERE id=?').get(match[1]);
      if (!message) fail(404, 'NOT_FOUND', 'Mídia não encontrada.');
      conversation(message.conversation_id, user);
      if(viewOnceMedia(message))fail(409,'MEDIA_UNAVAILABLE',VIEW_ONCE_ERROR);
      if (message.media_key) return json(res, 200, { message: publicMessage(message) });
      if (!MEDIA_TYPES.has(message.type) || !message.provider_id || !whatsapp?.fetchMedia) fail(409, 'MEDIA_UNAVAILABLE', 'Esta mídia não está disponível para download pelo CRM.');
      if(whatsapp.hasMediaReference&&whatsapp.hasMediaReference(message.channel_id,message.provider_id)!==true)fail(409,'MEDIA_UNAVAILABLE','O CRM não recebeu a referência deste arquivo. Abra a mensagem no WhatsApp do celular.');
      if (activeMediaUploads >= 1) fail(429, 'MEDIA_UPLOAD_BUSY', 'Outro arquivo está sendo processado. Aguarde antes de baixar esta mídia.');
      activeMediaUploads++; mediaUploads.add(req);
      try {
        const media = await whatsapp.fetchMedia(message.channel_id, message.provider_id);
        persistEventMedia(message.id, { type: message.type, media });
      } catch { db.prepare('UPDATE messages SET media_pending=1,media_error=? WHERE id=?').run('Não foi possível baixar esta mídia. Tente novamente com o celular conectado; o arquivo pode ter expirado no WhatsApp.', message.id); }
      conversation(message.conversation_id,user);
      notifyChange({ conversationId: message.conversation_id });
      return json(res, 200, { message: publicMessage(db.prepare('SELECT * FROM messages WHERE id=?').get(message.id)) });
    }
    if (method === 'POST' && path === '/api/contacts') {
      const ch = channelOwned(body.channelId, user); manager(ch.manager_id, true);
      const name = string(body.name, 'Nome'), number = phone(body.phone), niche = string(body.niche, 'Nicho', 120, true), source = body.source === undefined ? 'Manual' : string(body.source, 'Origem', 80);
      const existing = db.prepare('SELECT contacts.id FROM contacts JOIN conversations ON contacts.id=conversations.contact_id WHERE conversations.channel_id=? AND contacts.phone=?').get(ch.id, number);
      if (existing) fail(409, 'CONTACT_EXISTS', 'Este telefone já tem conversa neste canal.');
      const contactId = randomUUID(), convId = randomUUID();
      transaction(db, () => { db.prepare('INSERT INTO contacts(id,name,phone,niche,source,created_at) VALUES(?,?,?,?,?,?)').run(contactId, name, number, niche, source, now()); db.prepare('INSERT INTO conversations(id,contact_id,channel_id,assignee_id) VALUES(?,?,?,?)').run(convId, contactId, ch.id, ch.manager_id); recordConversationOrigin(db,convId); activity({ actorId: user.id, conversationId: convId, managerId: ch.manager_id, kind: 'contact_created', description: 'Contato cadastrado.' }); contactIntegrationEvent('contact.created',contactId,convId); });
      return json(res, 201, { contact: publicContact(db.prepare('SELECT * FROM contacts WHERE id=?').get(contactId)), conversation: publicConversation(db.prepare('SELECT * FROM conversations WHERE id=?').get(convId)) });
    }
    if (method === 'PATCH' && (match = /^\/api\/contacts\/([^/]+)$/.exec(path))) {
      const c = contactScoped(match[1], user);if(user.role!=='admin'&&!db.prepare('SELECT 1 FROM conversations WHERE contact_id=? AND assignee_id=?').get(c.id,user.id))fail(403,'FORBIDDEN','Seu acesso compartilhado permite atendimento, sem alterar este cadastro.'); const updated = { ...c };
      let stageConversation;
      if(Object.hasOwn(body,'conversationId')) {
        stageConversation=conversation(string(body.conversationId,'Conversa',120),user);
        if(stageConversation.contact_id!==c.id)fail(400,'CONTACT_CONVERSATION_MISMATCH','A conversa não corresponde a este contato.');
      }
      if (chatType(c) === 'group' && ['niche', 'source', 'stage', 'monthlyVolumeCents'].some(key => Object.hasOwn(body, key))) fail(409, 'GROUP_CONTACT_FIELDS', 'Grupos não possuem dados comerciais de seller.');
      if ('name' in body) updated.name = string(body.name, 'Nome');
      if ('niche' in body) updated.niche = string(body.niche, 'Nicho', 120, true);
      if ('source' in body) updated.source = string(body.source, 'Origem', 80);
      if ('stage' in body) { if (!STAGES.has(body.stage)) fail(400, 'INVALID_INPUT', 'Etapa inválida.'); updated.stage = body.stage; }
      if ('monthlyVolumeCents' in body) { if (body.monthlyVolumeCents !== null && (!Number.isSafeInteger(body.monthlyVolumeCents) || body.monthlyVolumeCents < 0)) fail(400, 'INVALID_INPUT', 'Volume mensal inválido.'); updated.monthly_volume_cents = body.monthlyVolumeCents; }
      if ('tags' in body) updated.tags = JSON.stringify(parseTags(body.tags));
      if(updated.stage!==c.stage && !stageConversation) {
        const candidates=user.role==='admin'?db.prepare('SELECT * FROM conversations WHERE contact_id=?').all(c.id):db.prepare('SELECT * FROM conversations WHERE contact_id=? AND assignee_id=?').all(c.id,user.id);
        if(candidates.length!==1)fail(409,'CONVERSATION_REQUIRED','Escolha a conversa do responsável para registrar esta mudança de etapa.');
        stageConversation=candidates[0];
      }
      if(c.stage==='ativo' && Object.hasOwn(body,'stage') && body.stage==='ativo' && Object.hasOwn(body,'conversationId') && Object.keys(body).length===2) {
        return json(res,200,{contact:publicContact(c)});
      }
      transaction(db, () => {
        db.prepare('UPDATE contacts SET name=?,niche=?,source=?,stage=?,monthly_volume_cents=?,tags=? WHERE id=?').run(updated.name, updated.niche, updated.source, updated.stage, updated.monthly_volume_cents, updated.tags, c.id);
        if(updated.stage!==c.stage)recordStageChange(db,{contactId:c.id,conversationId:stageConversation.id,fromStage:c.stage,toStage:updated.stage,actorId:user.id,source:'manual'});
        const conv=stageConversation || (user.role==='admin'?db.prepare('SELECT * FROM conversations WHERE contact_id=? ORDER BY last_message_at DESC LIMIT 1').get(c.id):db.prepare('SELECT * FROM conversations WHERE contact_id=? AND assignee_id=? ORDER BY last_message_at DESC LIMIT 1').get(c.id,user.id));
        activity({ actorId: user.id, conversationId: conv?.id, managerId: conv?.assignee_id, kind: 'contact_updated', description: 'Dados do contato atualizados.' });
        if(conv)contactIntegrationEvent('contact.updated',c.id,conv.id);
      });
      return json(res, 200, { contact: publicContact(db.prepare('SELECT * FROM contacts WHERE id=?').get(c.id)) });
    }
    if ((match = /^\/api\/conversations\/([^/]+)\/messages$/.exec(path))) {
      const c = conversation(match[1], user);
      if (method === 'GET') {
        const before = url.searchParams.get('before'); let rows;
        if (before) {
          const [at, id] = before.split('~'); const checked = iso(at, 'Cursor');
          rows = id ? db.prepare('SELECT * FROM messages WHERE conversation_id=? AND (created_at<? OR (created_at=? AND id<?)) ORDER BY created_at DESC,id DESC LIMIT 101').all(c.id, checked, checked, id) : db.prepare('SELECT * FROM messages WHERE conversation_id=? AND created_at<? ORDER BY created_at DESC,id DESC LIMIT 101').all(c.id, checked);
        } else rows = db.prepare('SELECT * FROM messages WHERE conversation_id=? ORDER BY created_at DESC,id DESC LIMIT 101').all(c.id);
        const hasMore = rows.length > 100; rows = rows.slice(0, 100); const oldest = rows.at(-1);
        return json(res, 200, { messages: rows.reverse().map(publicMessage), hasMore, nextBefore: hasMore && oldest ? `${oldest.created_at}~${oldest.id}` : null });
      }
      if (method === 'POST') {
        const text = string(body.text, 'Mensagem', 4096);
        if (typeof body.clientRequestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.clientRequestId)) fail(400, 'INVALID_REQUEST_ID', 'Identificador de envio inválido.');
        const duplicate = db.prepare('SELECT * FROM messages WHERE conversation_id=? AND client_request_id=?').get(c.id, body.clientRequestId);
        if (duplicate) { if (duplicate.type !== 'text' || duplicate.text !== text) fail(409, 'IDEMPOTENCY_CONFLICT', 'Identificador já usado em outra mensagem.');if(sharedSupport.isSharedConversation(c.id))sharedSupport.assertReplyReplay(user,c.id,body.clientRequestId); return json(res, 200, { message: publicMessage(duplicate) }); }
        if (!whatsapp || (await whatsapp.getStatus(c.channel_id))?.status !== 'connected') fail(409, 'WHATSAPP_DISCONNECTED', 'Conecte o WhatsApp deste canal antes de enviar.');
        const target = db.prepare('SELECT * FROM contacts WHERE id=?').get(c.contact_id);
        const to = messageTarget(target);
        if (!to) fail(409, 'CONTACT_UNREACHABLE', 'Contato sem identificador para envio.');
        const id = randomUUID(), at = now();
        let reservation;
        transaction(db,()=>{conversation(c.id,user);if(sharedSupport.isSharedConversation(c.id))reservation=sharedSupport.reserveReply(user,c.id,{clientRequestId:body.clientRequestId});
          db.prepare('INSERT INTO messages(id,conversation_id,channel_id,direction,type,text,status,created_at,client_request_id) VALUES(?,?,?,\'out\',\'text\',?,\'sending\',?,?)').run(id,c.id,c.channel_id,text,at,body.clientRequestId);
          if(reservation?.token)sharedSupport.bindReply(reservation.token,id);
          db.prepare('UPDATE conversations SET last_message_at=MAX(COALESCE(last_message_at,\'\'),?) WHERE id=?').run(at,c.id);
        });
        if(reservation?.token){replyReservations.set(id,reservation.token);notifyChange({conversationId:c.id});}
        await sendIntent(id,c.channel_id,()=>{try{conversation(c.id,user);}catch(error){error.definitive=true;throw error;}return whatsapp.sendText(c.channel_id,to,text);});
        conversation(c.id,user);
        return json(res, 200, { message: publicMessage(db.prepare('SELECT * FROM messages WHERE id=?').get(id)) });
      }
    }
    if (method === 'POST' && uploadRoute) {
      const c = conversation(uploadRoute[1], user);
      if (typeof body.clientRequestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.clientRequestId)) fail(400, 'INVALID_REQUEST_ID', 'Identificador de envio inválido.');
      const media = decodeMedia(body), caption = string(body.caption, 'Legenda', 4096, true);
      if (media.type === 'image' && media.mimeType === 'image/gif') fail(400, 'INVALID_MEDIA_MIME', 'Envie GIF como documento ou vídeo.');
      const digest = createHash('sha256').update(JSON.stringify([media.type, media.mimeType, media.fileName, caption, !!media.ptt])).update(media.buffer).digest('hex');
      const duplicate = db.prepare('SELECT * FROM messages WHERE conversation_id=? AND client_request_id=?').get(c.id, body.clientRequestId);
      if (duplicate) { if (duplicate.request_digest !== digest) fail(409, 'IDEMPOTENCY_CONFLICT', 'Identificador já usado em outra mensagem.');if(sharedSupport.isSharedConversation(c.id))sharedSupport.assertReplyReplay(user,c.id,body.clientRequestId); return json(res, 200, { message: publicMessage(duplicate) }); }
      if (!whatsapp?.sendMedia || (await whatsapp.getStatus(c.channel_id))?.status !== 'connected') fail(409, 'WHATSAPP_DISCONNECTED', 'Conecte o WhatsApp deste canal antes de enviar.');
      const target = db.prepare('SELECT * FROM contacts WHERE id=?').get(c.contact_id);
      const to = messageTarget(target);
      if (!to) fail(409, 'CONTACT_UNREACHABLE', 'Contato sem identificador para envio.');
      const id = randomUUID(), at = now();let reservation;
      transaction(db, () => {
        conversation(c.id,user);if(sharedSupport.isSharedConversation(c.id))reservation=sharedSupport.reserveReply(user,c.id,{clientRequestId:body.clientRequestId});
        const saved=mediaStore.save(media);
        db.prepare('INSERT INTO messages(id,conversation_id,channel_id,direction,type,text,status,created_at,client_request_id,request_digest) VALUES(?,?,?,\'out\',?,?,\'sending\',?,?,?)').run(id, c.id, c.channel_id, media.type, caption, at, body.clientRequestId, digest);
        setMessageMedia(id, saved);if(reservation?.token)sharedSupport.bindReply(reservation.token,id);
        db.prepare('UPDATE conversations SET last_message_at=MAX(COALESCE(last_message_at,\'\'),?) WHERE id=?').run(at, c.id);
      });
      if(reservation?.token){replyReservations.set(id,reservation.token);notifyChange({conversationId:c.id});}
      deferredMediaUploads.add(req);
      await sendIntent(id, c.channel_id, () => {try{conversation(c.id,user);}catch(error){error.definitive=true;throw error;}return whatsapp.sendMedia(c.channel_id, to, { ...media, caption });}, () => { deferredMediaUploads.delete(req); releaseMediaUpload(req); });
      conversation(c.id,user);return json(res, 200, { message: publicMessage(db.prepare('SELECT * FROM messages WHERE id=?').get(id)) });
    }
    if (method === 'POST' && (match = /^\/api\/conversations\/([^/]+)\/read$/.exec(path))) { const c = conversation(match[1], user); db.prepare('UPDATE conversations SET unread_count=0 WHERE id=?').run(c.id); notifyChange({ conversationId: c.id }); return json(res, 200, {}); }
    if (method === 'POST' && (match = /^\/api\/conversations\/([^/]+)\/notes$/.exec(path))) {
      const c = conversation(match[1], user), text = string(body.text, 'Nota', 4000), id = randomUUID();
      transaction(db, () => { db.prepare('INSERT INTO messages(id,conversation_id,channel_id,direction,type,text,status,created_at) VALUES(?,?,?,\'system\',\'text\',?,\'received\',?)').run(id, c.id, c.channel_id, text, now()); activity({ actorId: user.id, conversationId: c.id, managerId: c.assignee_id, kind: 'note_created', description: 'Nota interna adicionada.' }); });
      return json(res, 201, { message: publicMessage(db.prepare('SELECT * FROM messages WHERE id=?').get(id)) });
    }
    if (method === 'PATCH' && (match = /^\/api\/conversations\/([^/]+)\/assignee$/.exec(path))) {
      admin(user); const c = conversation(match[1], user), next = manager(body.assigneeId);
      if(sharedSupport.isSharedConversation(c.id))fail(409,'SHARED_ATTENDANCE_REQUIRED','Transfira o atendimento pela fila compartilhada.');
      const groupLink=db.prepare('SELECT group_id FROM managed_group_links WHERE conversation_id=?').get(c.id);if(groupLink){transaction(db,()=>updateManagedGroup(db,user,groupLink.group_id,{managerId:next.id}));notifyChange({managerIds:[c.assignee_id,next.id]});return json(res,200,{conversation:publicConversation(db.prepare('SELECT * FROM conversations WHERE id=?').get(c.id))});}
      transaction(db, () => { db.prepare('UPDATE conversations SET assignee_id=? WHERE id=?').run(next.id, c.id); activity({ actorId: user.id, conversationId: c.id, managerId: next.id, kind: 'conversation_assigned', description: 'Conversa atribuída a outro gerente.' }); });
      notifyChange({ conversationId: c.id, managerIds: [c.assignee_id, next.id] });
      return json(res, 200, { conversation: publicConversation(db.prepare('SELECT * FROM conversations WHERE id=?').get(c.id)) });
    }
    if (method === 'POST' && path === '/api/tasks') {
      const owner = body.managerId || user.id; if(developerOnly(db.prepare('SELECT * FROM users WHERE id=?').get(owner)))fail(400,'INVALID_MANAGER','Selecione um responsável operacional.'); if (user.role !== 'admin' && owner !== user.id) fail(403, 'FORBIDDEN', 'Crie tarefas apenas para sua conta.');
      if (!db.prepare("SELECT 1 FROM users WHERE id=? AND active=1 AND approval_status='approved' AND admin_activation_required=0 AND archived_at IS NULL").get(owner)) fail(400, 'INVALID_MANAGER', 'Responsável inválido.');
      const title = string(body.title, 'Título', 250), dueAt = iso(body.dueAt, 'Prazo'), id = randomUUID();
      transaction(db,()=>{const at=now();db.prepare('INSERT INTO tasks VALUES(?,?,?,?,NULL,?)').run(id, owner, title, dueAt, at);
      if(body.contactId)operationalCenter.linkTask(id,body.contactId,user);
      activity({ actorId: user.id, managerId: owner, kind: 'task_created', description: 'Tarefa criada.' });integrations.enqueue('task.created',{taskId:id,managerId:owner,dueAt,completedAt:null},at);});
      return json(res, 201, { task: publicTask(db.prepare('SELECT * FROM tasks WHERE id=?').get(id)) });
    }
    if (method === 'PATCH' && (match = /^\/api\/tasks\/([^/]+)$/.exec(path))) {
      const task = db.prepare('SELECT * FROM tasks WHERE id=?').get(match[1]);
      if (!task || (user.role !== 'admin' && task.manager_id !== user.id)) fail(404, 'NOT_FOUND', 'Tarefa não encontrada.');
      if (typeof body.completed !== 'boolean') fail(400, 'INVALID_INPUT', 'Status inválido.');
      transaction(db,()=>{const completedAt=body.completed?now():null;db.prepare('UPDATE tasks SET completed_at=? WHERE id=?').run(completedAt,task.id);if(completedAt!==task.completed_at)integrations.enqueue('task.updated',{taskId:task.id,managerId:task.manager_id,dueAt:task.due_at,completedAt});});
      notifyChange({ managerIds: [task.manager_id] });
      return json(res, 200, { task: publicTask(db.prepare('SELECT * FROM tasks WHERE id=?').get(task.id)) });
    }
    fail(404, 'NOT_FOUND', 'Rota não encontrada.');
  }
  async function handler(req, res) {
    try { await route(req, res); }
    catch (error) {
      if (res.headersSent) { res.end(); return; }
      const known = error instanceof ApiError || error instanceof MediaError || error instanceof PushError || error instanceof IntegrationError || error instanceof GroupOperationsError || error instanceof TicketWorkflowError || error instanceof OperationalCenterError || error instanceof SharedSupportError;
      const status = known ? error.status : 500;
      if (status === 500) console.error('CRM request failed:', error?.code || error?.name || 'Error');
      json(res, status, { error: { code: known ? error.code : 'INTERNAL_ERROR', message: known ? error.message : 'Não foi possível concluir a operação.' } });
    }
    finally { if (!deferredMediaUploads.has(req)) releaseMediaUpload(req); }
  }
  function closeEventStreams() { for (const client of [...eventClients]) closeEvents(client); }
  function onConnection(channelId) { if (!closed) notifyChange({ managerIds: [db.prepare('SELECT manager_id FROM channels WHERE id=?').get(channelId)?.manager_id] }); }
  function onHistory(channelId, snapshot) {
    if (closed) return;
    const channel = db.prepare('SELECT * FROM channels WHERE id=?').get(channelId);
    const history = publicHistory(snapshot);
    if (!channel || !history) return;
    const serialized = JSON.stringify(history);
    if (historySnapshots.get(channelId) === serialized) return;
    historySnapshots.set(channelId, serialized);
    const owners = db.prepare('SELECT DISTINCT assignee_id FROM conversations WHERE channel_id=?').all(channelId).map(row => row.assignee_id);
    notifyChange({ managerIds: [channel.manager_id, ...owners] });
    if (env.NODE_ENV === 'production') console.info('CRM WhatsApp history', JSON.stringify({ status: history.status, received: history.received, ...(history.progress !== undefined ? { progress: history.progress } : {}), ...(history.groupDiscovery ? { groupDiscovery: history.groupDiscovery } : {}), ...(history.groups !== undefined ? { groups: history.groups } : {}), ...(history.groupDiscoveryTotal !== undefined ? { groupDiscoveryTotal: history.groupDiscoveryTotal } : {}) }));
  }
  return { handler, db, ingestMessage, ingestStatus, onReaction: ingestReaction, onChat: ingestChat, onHistory, onConnection, closeEventStreams, flushPush: () => push.drain(), flushWebhooks: () => integrations.drain(), hasMessageMedia: (channelId, providerId) => !closed && !!db.prepare('SELECT 1 FROM messages WHERE channel_id=? AND provider_id=? AND media_key IS NOT NULL').get(channelId, providerId), getChannelIds: () => db.prepare("SELECT channels.id FROM channels JOIN users ON users.id=channels.manager_id WHERE users.active=1 AND users.approval_status='approved' AND users.archived_at IS NULL").all().map(r => r.id), close: async () => { closed = true; clearInterval(operationalTimer); disposeSharedAccess?.(); closeEventStreams(); await push.close(); await integrations.close(); await whatsapp?.close?.(); db.close(); } };
}
