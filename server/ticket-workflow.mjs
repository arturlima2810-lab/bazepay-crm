import { randomUUID, createHash } from 'node:crypto';
import { transaction, now, publicUser } from './db.mjs';

export const WORKFLOW_STATUSES = Object.freeze({open:'Aberto',triage:'Em triagem',assigned:'Encaminhado ao responsável',development:'Em desenvolvimento',waiting_third_party:'Aguardando terceiro',waiting_seller:'Aguardando seller',validation:'Em validação',resolved:'Resolvido',closed:'Encerrado'});
export const WORKFLOW_PRIORITIES = Object.freeze({low:'Baixa',normal:'Normal',high:'Alta',urgent:'Urgente',critical:'Crítica'});
export const TICKET_CATEGORIES = Object.freeze({technical:'Problemas técnicos',payments:'Pagamentos',withdrawals:'Saques',integrations:'Integrações',api_webhooks:'API e webhooks',registration:'Cadastro e aprovação',financial:'Financeiro',compliance:'Compliance',other:'Outros'});
export const DEVELOPMENT_STAGES = Object.freeze({backlog:'Pendências',analysis:'Em análise',development:'Em desenvolvimento',testing:'Em testes',validation:'Aguardando validação',done:'Finalizados'});
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CLOSED=new Set(['resolved','closed']);
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const coarseStatus=status=>CLOSED.has(status)?'resolved':status==='open'?'open':status.startsWith('waiting_')?'waiting':'in_progress';
const coarsePriority=priority=>priority==='low'?'normal':priority==='critical'?'urgent':priority;
const canonicalStatus=status=>({open:'open',in_progress:'development',waiting:'waiting_seller',resolved:'resolved'}[status]||'open');

export class TicketWorkflowError extends Error {
  constructor(status,code,message){super(message);this.status=status;this.code=code;}
}
export function initTicketWorkflow(db){
  db.exec(`
    CREATE TABLE IF NOT EXISTS ticket_workflow (
      ticket_id TEXT PRIMARY KEY REFERENCES tickets(id),category TEXT NOT NULL DEFAULT 'other',
      workflow_status TEXT NOT NULL DEFAULT 'open',workflow_priority TEXT NOT NULL DEFAULT 'normal',due_at TEXT,
      origin_message_id TEXT,origin_conversation_id TEXT,
      origin_group_id TEXT,origin_group_name TEXT,origin_manager_id TEXT REFERENCES users(id),
      origin_message_at TEXT,origin_message_type TEXT,origin_excerpt TEXT,request_payload_digest TEXT,
      reopened_count INTEGER NOT NULL DEFAULT 0 CHECK(reopened_count>=0));
    CREATE INDEX IF NOT EXISTS ticket_workflow_origin ON ticket_workflow(origin_message_id);
    CREATE TABLE IF NOT EXISTS ticket_attachments (
      id TEXT PRIMARY KEY,ticket_id TEXT NOT NULL REFERENCES tickets(id),actor_id TEXT NOT NULL REFERENCES users(id),
      file_name TEXT NOT NULL,mime_type TEXT NOT NULL,media_key TEXT NOT NULL,media_size INTEGER NOT NULL,
      caption TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,source_message_id TEXT,
      client_request_id TEXT NOT NULL,request_digest TEXT NOT NULL,UNIQUE(ticket_id,actor_id,client_request_id));
    CREATE TABLE IF NOT EXISTS user_capabilities (
      user_id TEXT NOT NULL REFERENCES users(id),capability TEXT NOT NULL CHECK(capability='developer'),
      granted_by_id TEXT NOT NULL REFERENCES users(id),granted_at TEXT NOT NULL,PRIMARY KEY(user_id,capability));
    CREATE TABLE IF NOT EXISTS development_access_events (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT NOT NULL UNIQUE,actor_id TEXT NOT NULL REFERENCES users(id),
      user_id TEXT NOT NULL REFERENCES users(id),enabled INTEGER NOT NULL,created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS development_issues (
      number INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT NOT NULL UNIQUE,title TEXT NOT NULL,
      technical_summary TEXT NOT NULL,severity TEXT NOT NULL,stage TEXT NOT NULL,due_at TEXT,
      assigned_to_id TEXT REFERENCES users(id),created_by_id TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL,updated_at TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1,
      client_request_id TEXT NOT NULL,request_digest TEXT NOT NULL,UNIQUE(created_by_id,client_request_id));
    CREATE TABLE IF NOT EXISTS development_issue_tickets (
      issue_id TEXT NOT NULL REFERENCES development_issues(id),ticket_id TEXT NOT NULL REFERENCES tickets(id),
      linked_by_id TEXT NOT NULL REFERENCES users(id),linked_at TEXT NOT NULL,PRIMARY KEY(issue_id,ticket_id));
    CREATE TABLE IF NOT EXISTS development_issue_events (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT NOT NULL UNIQUE,issue_id TEXT NOT NULL REFERENCES development_issues(id),
      actor_id TEXT NOT NULL REFERENCES users(id),actor_name TEXT NOT NULL,kind TEXT NOT NULL,text TEXT NOT NULL,
      created_at TEXT NOT NULL,client_request_id TEXT,request_digest TEXT,UNIQUE(issue_id,actor_id,client_request_id));
    CREATE INDEX IF NOT EXISTS development_issue_assignee ON development_issues(assigned_to_id,updated_at);
    CREATE INDEX IF NOT EXISTS development_issue_event_order ON development_issue_events(issue_id,sequence);
    CREATE TRIGGER IF NOT EXISTS ticket_attachment_no_update BEFORE UPDATE ON ticket_attachments BEGIN SELECT RAISE(ABORT,'Ticket attachments are immutable'); END;
    CREATE TRIGGER IF NOT EXISTS ticket_attachment_no_delete BEFORE DELETE ON ticket_attachments BEGIN SELECT RAISE(ABORT,'Ticket attachments cannot be deleted'); END;
    CREATE TRIGGER IF NOT EXISTS development_event_no_update BEFORE UPDATE ON development_issue_events BEGIN SELECT RAISE(ABORT,'Development events are immutable'); END;
    CREATE TRIGGER IF NOT EXISTS development_event_no_delete BEFORE DELETE ON development_issue_events BEGIN SELECT RAISE(ABORT,'Development events are immutable'); END;
    CREATE TRIGGER IF NOT EXISTS development_access_no_update BEFORE UPDATE ON development_access_events BEGIN SELECT RAISE(ABORT,'Access events are immutable'); END;
    CREATE TRIGGER IF NOT EXISTS development_access_no_delete BEFORE DELETE ON development_access_events BEGIN SELECT RAISE(ABORT,'Access events are immutable'); END;
  `);
  if(!db.prepare('PRAGMA table_info(ticket_workflow)').all().some(column=>column.name==='request_payload_digest'))db.exec('ALTER TABLE ticket_workflow ADD COLUMN request_payload_digest TEXT');
  db.exec("CREATE TRIGGER IF NOT EXISTS ticket_request_payload_immutable BEFORE UPDATE OF request_payload_digest ON ticket_workflow WHEN NEW.request_payload_digest IS NOT OLD.request_payload_digest BEGIN SELECT RAISE(ABORT,'Ticket request payload is immutable'); END");
}

export function createTicketWorkflow({db,fail=(status,code,message)=>{throw new TicketWorkflowError(status,code,message);},clock=now,resolveMessageContext,canReadTicket}={}){
  initTicketWorkflow(db);
  const atomic=fn=>db.isTransaction?fn():transaction(db,fn);
  function fields(body,allowed){if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(key=>!allowed.includes(key)))fail(400,'INVALID_TICKET_FIELD','Use apenas os campos disponíveis nesta operação.');}
  function text(value,label,max,optional=false){if(optional&&(value===null||value===undefined||value===''))return null;if(typeof value!=='string'||!value.trim()||value.trim().length>max||/[\u0000]/.test(value))fail(400,'INVALID_INPUT',`${label} inválido.`);return value.trim();}
  function id(value,label='Identificador'){if(typeof value!=='string'||!UUID.test(value))fail(400,'INVALID_INPUT',`${label} inválido.`);return value.toLowerCase();}
  function date(value){if(value===null||value==='')return null;if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T/.test(value)||!Number.isFinite(Date.parse(value)))fail(400,'INVALID_TICKET_DUE','Informe um prazo válido.');return new Date(value).toISOString();}
  function choice(value,choices,label){if(typeof value!=='string'||!Object.hasOwn(choices,value))fail(400,'INVALID_INPUT',`${label} inválido.`);return value;}
  function actor(user){const account=user?.id&&db.prepare("SELECT * FROM users WHERE id=? AND active=1 AND approval_status='approved' AND admin_activation_required=0 AND archived_at IS NULL").get(user.id);if(!account)fail(401,'AUTH_REQUIRED','Entre na sua conta para continuar.');return account;}
  function admin(user){const account=actor(user);if(account.role!=='admin')fail(403,'FORBIDDEN','Apenas administradores podem executar esta ação.');return account;}
  function isDeveloper(user){return !!(user?.id&&db.prepare("SELECT 1 FROM user_capabilities WHERE user_id=? AND capability='developer'").get(user.id));}
  function enrichUser(user){if(!user)return null;const safe=Object.hasOwn(user,'password_hash')?publicUser(user):user,developer=isDeveloper(user);return{...safe,developer,developerOnly:user.role!=='admin'&&developer,capabilities:developer?['developer']:[]};}
  function ticketRow(ticketId,user){const account=actor(user),row=db.prepare('SELECT * FROM tickets WHERE id=?').get(ticketId);if(!row||account.role!=='admin'&&(isDeveloper(account)||!(canReadTicket?canReadTicket(row,account):row.created_by_id===account.id)))fail(404,'NOT_FOUND','Chamado não encontrado.');return row;}
  function ticketAudit(ticketId,user,kind,content,at=clock()){db.prepare('INSERT INTO ticket_events(id,ticket_id,actor_id,actor_name,kind,text,created_at) VALUES(?,?,?,?,?,?,?)').run(randomUUID(),ticketId,user.id,user.name,kind,content,at);}
  function overlay(row){const extra=db.prepare('SELECT * FROM ticket_workflow WHERE ticket_id=?').get(row.id);return extra||{ticket_id:row.id,category:'other',workflow_status:canonicalStatus(row.status),workflow_priority:row.priority,due_at:null,reopened_count:db.prepare("SELECT COUNT(*) AS n FROM ticket_events WHERE ticket_id=? AND (kind='reopened' OR kind='status_changed' AND text LIKE '%reaberto%')").get(row.id).n};}
  function ensureOverlay(row){if(!db.prepare('SELECT 1 FROM ticket_workflow WHERE ticket_id=?').get(row.id)){const old=overlay(row);db.prepare('INSERT INTO ticket_workflow(ticket_id,category,workflow_status,workflow_priority,due_at,reopened_count) VALUES(?,?,?,?,?,?)').run(row.id,old.category,old.workflow_status,old.workflow_priority,old.due_at,old.reopened_count);}return overlay(row);}
  function projectTicket(row,{detail=false,user}={}){
    if(user)ticketRow(row.id,user);const extra=overlay(row),origin=extra.origin_message_id?{messageId:extra.origin_message_id,conversationId:extra.origin_conversation_id,groupId:extra.origin_group_id,groupName:extra.origin_group_name,managerId:extra.origin_manager_id,messageAt:extra.origin_message_at,messageType:extra.origin_message_type,...(detail?{excerpt:extra.origin_excerpt}:{} )}:null;
    return{category:extra.category,workflowStatus:extra.workflow_status,workflowPriority:extra.workflow_priority,dueAt:extra.due_at,origin,reopenedCount:extra.reopened_count,...(detail?{attachments:listAttachments(row.id,user)}:{attachmentCount:db.prepare('SELECT COUNT(*) AS n FROM ticket_attachments WHERE ticket_id=?').get(row.id).n})};
  }
  function createRequestSignature(body){
    const nullableId=(value,label)=>value===undefined||value===null||value===''?null:id(value,label);
    const priority=choice(body.priority??'normal',{normal:'Normal',high:'Alta',urgent:'Urgente'},'Prioridade');
    return hash([text(body.title,'Título',160),text(body.description,'Descrição',8000),priority,nullableId(body.contactId,'Seller'),nullableId(body.messageId,'Mensagem'),choice(body.category??'other',TICKET_CATEGORIES,'Categoria'),choice(body.workflowPriority??priority,WORKFLOW_PRIORITIES,'Prioridade'),body.dueAt===undefined?null:date(body.dueAt)]);
  }
  function storedCreateSignature(ticketId,user){ticketRow(ticketId,user);return db.prepare('SELECT request_payload_digest FROM ticket_workflow WHERE ticket_id=?').get(ticketId)?.request_payload_digest||null;}
  function prepareCreate(body,user){
    const account=actor(user);if(isDeveloper(account)&&account.role!=='admin')fail(403,'FORBIDDEN','O perfil de desenvolvimento recebe apenas problemas encaminhados.');
    const category=choice(body.category??'other',TICKET_CATEGORIES,'Categoria'),workflowPriority=choice(body.workflowPriority??body.priority??'normal',WORKFLOW_PRIORITIES,'Prioridade'),dueAt=body.dueAt===undefined?null:date(body.dueAt);let origin=null,sellerContactId=null;
    if(body.messageId!==undefined&&body.messageId!==null&&body.messageId!==''){
      const messageId=id(body.messageId,'Mensagem'),message=db.prepare('SELECT m.*,c.assignee_id,c.contact_id,p.name AS contact_name,p.chat_type,p.external_id FROM messages m JOIN conversations c ON c.id=m.conversation_id JOIN contacts p ON p.id=c.contact_id WHERE m.id=?').get(messageId);
      if(!message||message.direction==='system')fail(404,'NOT_FOUND','Mensagem não encontrada.');
      const context=resolveMessageContext?resolveMessageContext(messageId,account):account.role==='admin'||message.assignee_id===account.id?{}:null;
      if(!context||typeof context!=='object')fail(404,'NOT_FOUND','Mensagem não encontrada.');
      const group=message.chat_type==='group'||String(message.external_id||'').endsWith('@g.us');sellerContactId=context.sellerContactId||(!group?message.contact_id:null);
      if(sellerContactId&&!db.prepare("SELECT 1 FROM contacts WHERE id=? AND chat_type='direct'").get(sellerContactId))fail(400,'INVALID_TICKET_CONTACT','Seller vinculado inválido.');
      origin={messageId,conversationId:message.conversation_id,groupId:group?(context.groupId||message.external_id):null,groupName:group?(context.groupName||message.contact_name):null,managerId:context.managerId||message.assignee_id,messageAt:message.created_at,messageType:message.type,excerpt:String(message.text||'').slice(0,2000)};
    }
    const prepared={category,workflowStatus:'open',workflowPriority,dueAt,origin,sellerContactId,legacyPriority:coarsePriority(workflowPriority)};
    return{...prepared,digestParts:[category,workflowPriority,dueAt,origin?.messageId||null]};
  }
  function attachCreated(ticketId,user,prepared,at=clock()){
    const account=actor(user),row=ticketRow(ticketId,account);if(row.created_by_id!==account.id&&account.role!=='admin')fail(404,'NOT_FOUND','Chamado não encontrado.');
    const requestDigest=prepared.requestPayloadDigest??null;if(requestDigest!==null&&(typeof requestDigest!=='string'||!/^[a-f0-9]{64}$/.test(requestDigest)))fail(400,'INVALID_REQUEST_ID','Assinatura da solicitação inválida.');
    return atomic(()=>{const origin=prepared.origin;db.prepare('INSERT OR IGNORE INTO ticket_workflow(ticket_id,category,workflow_status,workflow_priority,due_at,origin_message_id,origin_conversation_id,origin_group_id,origin_group_name,origin_manager_id,origin_message_at,origin_message_type,origin_excerpt,request_payload_digest) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(ticketId,prepared.category,prepared.workflowStatus,prepared.workflowPriority,prepared.dueAt,origin?.messageId||null,origin?.conversationId||null,origin?.groupId||null,origin?.groupName||null,origin?.managerId||null,origin?.messageAt||null,origin?.messageType||null,origin?.excerpt||null,requestDigest);return projectTicket(row);});
  }
  function update(ticketId,user,patch){
    const account=admin(user),row=ticketRow(ticketId,account);fields(patch,['workflowStatus','workflowPriority','category','dueAt','resolution']);
    return atomic(()=>{const current=ensureOverlay(row),next={...current};if(Object.hasOwn(patch,'workflowStatus'))next.workflow_status=choice(patch.workflowStatus,WORKFLOW_STATUSES,'Etapa');if(Object.hasOwn(patch,'workflowPriority'))next.workflow_priority=choice(patch.workflowPriority,WORKFLOW_PRIORITIES,'Prioridade');if(Object.hasOwn(patch,'category'))next.category=choice(patch.category,TICKET_CATEGORIES,'Categoria');if(Object.hasOwn(patch,'dueAt'))next.due_at=date(patch.dueAt);
      let resolution=row.resolution;if(Object.hasOwn(patch,'resolution'))resolution=text(patch.resolution,'Resolução',8000);
      if(CLOSED.has(next.workflow_status)&&!resolution)fail(400,'TICKET_RESOLUTION_REQUIRED','Descreva a resolução antes de encerrar o chamado.');
      if(Object.hasOwn(patch,'resolution')&&!CLOSED.has(next.workflow_status))fail(400,'INVALID_TICKET_RESOLUTION','A resolução é registrada ao encerrar o chamado.');
      const changes=[],at=clock();for(const [key,kind,label,labels]of[['workflow_status','status_changed','Etapa',WORKFLOW_STATUSES],['workflow_priority','priority_changed','Prioridade',WORKFLOW_PRIORITIES],['category','category_changed','Categoria',TICKET_CATEGORIES],['due_at','due_changed','Prazo',null]])if(next[key]!==current[key])changes.push([kind,`${label}: ${labels?.[current[key]]||current[key]||'Não informado'} → ${labels?.[next[key]]||next[key]||'Não informado'}.`]);
      if(CLOSED.has(current.workflow_status)&&!CLOSED.has(next.workflow_status)){next.reopened_count++;changes.push(['reopened','Chamado reaberto pelo administrador.']);}
      if(CLOSED.has(next.workflow_status)&&(resolution!==row.resolution||!CLOSED.has(current.workflow_status)))changes.push(['resolved',resolution]);
      if(changes.length){db.prepare('UPDATE ticket_workflow SET workflow_status=?,workflow_priority=?,category=?,due_at=?,reopened_count=? WHERE ticket_id=?').run(next.workflow_status,next.workflow_priority,next.category,next.due_at,next.reopened_count,ticketId);db.prepare('UPDATE tickets SET status=?,priority=?,updated_at=?,resolution=?,resolved_at=? WHERE id=?').run(coarseStatus(next.workflow_status),coarsePriority(next.workflow_priority),at,CLOSED.has(next.workflow_status)?resolution:null,CLOSED.has(next.workflow_status)?row.resolved_at||at:null,ticketId);for(const[kind,content]of changes)ticketAudit(ticketId,account,kind,content,at);}
      return{changed:changes.length>0,managerId:row.created_by_id,...projectTicket(db.prepare('SELECT * FROM tickets WHERE id=?').get(ticketId))};});
  }
  function syncLegacy(ticketId,user,{before,at=clock()}={}){
    const account=actor(user),row=ticketRow(ticketId,account),current=ensureOverlay(before||row),next={...current};
    if(coarseStatus(current.workflow_status)!==row.status)next.workflow_status=canonicalStatus(row.status);
    if(coarsePriority(current.workflow_priority)!==row.priority)next.workflow_priority=row.priority;
    if(before?.status==='resolved'&&row.status!=='resolved'&&CLOSED.has(current.workflow_status))next.reopened_count++;
    db.prepare('UPDATE ticket_workflow SET workflow_status=?,workflow_priority=?,reopened_count=? WHERE ticket_id=?').run(next.workflow_status,next.workflow_priority,next.reopened_count,ticketId);
    return projectTicket(row);
  }
  function reopen(ticketId,user,at=clock()){
    const account=actor(user),row=ticketRow(ticketId,account),current=ensureOverlay(row);if(!CLOSED.has(current.workflow_status)&&row.status!=='resolved')return false;
    return atomic(()=>{db.prepare("UPDATE ticket_workflow SET workflow_status='open',reopened_count=reopened_count+1 WHERE ticket_id=?").run(ticketId);db.prepare("UPDATE tickets SET status='open',resolution=NULL,resolved_at=NULL,updated_at=? WHERE id=?").run(at,ticketId);ticketAudit(ticketId,account,'reopened','Chamado reaberto pelo autor.',at);return true;});
  }
  function attachmentDTO(row){return{id:row.id,ticketId:row.ticket_id,fileName:row.file_name,mimeType:row.mime_type,size:row.media_size,caption:row.caption,createdAt:row.created_at,url:`/api/tickets/${row.ticket_id}/attachments/${row.id}`};}
  function listAttachments(ticketId,user){if(user)ticketRow(ticketId,user);return db.prepare('SELECT * FROM ticket_attachments WHERE ticket_id=? ORDER BY created_at,id').all(ticketId).map(attachmentDTO);}
  function attachment(ticketId,attachmentId,user){ticketRow(ticketId,user);const row=db.prepare('SELECT * FROM ticket_attachments WHERE id=? AND ticket_id=?').get(attachmentId,ticketId);if(!row)fail(404,'NOT_FOUND','Anexo não encontrado.');return row;}
  function prepareAttachment(ticketId,user,{media,clientRequestId,caption='',sourceMessageId=null}={}){
    const account=actor(user);ticketRow(ticketId,account);const requestId=id(clientRequestId,'Solicitação'),note=caption?text(caption,'Legenda',1000):'',previous=db.prepare('SELECT * FROM ticket_attachments WHERE ticket_id=? AND actor_id=? AND client_request_id=?').get(ticketId,account.id,requestId);
    if(sourceMessageId)sourceMessageId=id(sourceMessageId,'Mensagem de origem');
    // The immutable evidence survives reconciliation/deletion of its source.
    // A source retry can return it without reading the now-absent message.
    if(!media&&sourceMessageId){if(previous){if(previous.source_message_id!==sourceMessageId||previous.caption!==note)fail(409,'IDEMPOTENCY_CONFLICT','Identificador já usado em outro anexo.');return{duplicate:true,attachment:attachmentDTO(previous)};}return{duplicate:false,requiresSource:true};}
    if(!media||typeof media.key!=='string'||!/^[a-f0-9]{64}\.bin$/.test(media.key)||!Number.isSafeInteger(media.size)||media.size<=0||media.size>25*1024*1024)fail(400,'INVALID_MEDIA','Arquivo inválido.');
    const name=text(media.fileName,'Nome do arquivo',120),mime=text(media.mimeType,'Formato',120);if(/[\u0000-\u001f\u007f/\\]/.test(media.fileName)||/[\u0000-\u001f\u007f]/.test(media.mimeType)||!/^[-a-z0-9!#$&^_.+]+\/[-a-z0-9!#$&^_.+]+$/.test(mime))fail(400,'INVALID_MEDIA','Metadados do arquivo inválidos.');
    const digest=hash([media.key,media.size,name,mime,note,sourceMessageId]);if(previous){if(previous.request_digest!==digest)fail(409,'IDEMPOTENCY_CONFLICT','Identificador já usado em outro anexo.');return{duplicate:true,attachment:attachmentDTO(previous)};}
    if(sourceMessageId){const source=db.prepare('SELECT * FROM messages WHERE id=?').get(sourceMessageId);if(!source||source.media_view_once||source.text==='Mídia de visualização única. Abra no WhatsApp do celular.'||source.media_error==='Mídia de visualização única. Abra no WhatsApp do celular.'||source.media_key!==media.key)fail(400,'INVALID_MEDIA','A mídia de origem não pode ser anexada.');const context=resolveMessageContext?resolveMessageContext(sourceMessageId,account):db.prepare('SELECT 1 FROM conversations WHERE id=? AND (?=\'admin\' OR assignee_id=?)').get(source.conversation_id,account.role,account.id);if(!context)fail(404,'NOT_FOUND','Mensagem não encontrada.');}
    return{duplicate:false,actorId:account.id,actorName:account.name,requestId,note,name,mime,digest,sourceMessageId};
  }
  function addAttachment(ticketId,user,input={}){
    return atomic(()=>{const prepared=prepareAttachment(ticketId,user,input);if(prepared.duplicate)return{created:false,attachment:prepared.attachment};if(prepared.requiresSource)fail(400,'INVALID_MEDIA','Informe a mídia de origem.');const{actorId,actorName,requestId,note,name,mime,digest,sourceMessageId}=prepared,media=input.media,at=clock(),attachmentId=randomUUID();db.prepare('INSERT INTO ticket_attachments(id,ticket_id,actor_id,file_name,mime_type,media_key,media_size,caption,created_at,source_message_id,client_request_id,request_digest) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(attachmentId,ticketId,actorId,name,mime,media.key,media.size,note,at,sourceMessageId,requestId,digest);ticketAudit(ticketId,{id:actorId,name:actorName},'attachment_added',`Evidência anexada: ${name}.`,at);db.prepare('UPDATE tickets SET updated_at=? WHERE id=?').run(at,ticketId);return{created:true,attachment:attachmentDTO(db.prepare('SELECT * FROM ticket_attachments WHERE id=?').get(attachmentId))};});
  }
  function listDeveloperUsers(user){admin(user);return db.prepare("SELECT u.id,u.name,u.email FROM users u JOIN user_capabilities c ON c.user_id=u.id AND c.capability='developer' WHERE u.active=1 AND u.approval_status='approved' AND u.admin_activation_required=0 AND u.archived_at IS NULL ORDER BY u.name").all();}
  function setDeveloper(user,targetId,enabled){const account=admin(user);id(targetId,'Pessoa');if(typeof enabled!=='boolean')fail(400,'INVALID_INPUT','Informe o estado do acesso de desenvolvimento.');const target=db.prepare('SELECT * FROM users WHERE id=?').get(targetId);if(!target||target.role==='admin'||enabled&&(!target.active||target.approval_status!=='approved'||target.admin_activation_required||target.archived_at))fail(400,'INVALID_DEVELOPER','Selecione uma pessoa aprovada e ativa sem perfil master.');
    if(enabled&&!isDeveloper(target)){const hasTable=name=>!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name),counts={channels:db.prepare('SELECT COUNT(*) AS n FROM channels WHERE manager_id=?').get(targetId).n,conversations:db.prepare('SELECT COUNT(*) AS n FROM conversations WHERE assignee_id=?').get(targetId).n,tasks:db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE manager_id=? AND completed_at IS NULL').get(targetId).n,groups:hasTable('managed_groups')?db.prepare('SELECT COUNT(*) AS n FROM managed_groups WHERE manager_id=? OR substitute_id=?').get(targetId,targetId).n:0,integrations:hasTable('integrations')?db.prepare('SELECT COUNT(*) AS n FROM integrations WHERE manager_id=? AND enabled=1').get(targetId).n:0};if(Object.values(counts).some(Boolean))fail(409,'DEVELOPER_OPERATIONAL_WORK','Transfira os números, conversas, grupos e tarefas pendentes e desative os escopos de integração antes de ativar o perfil de desenvolvimento.');}
    return atomic(()=>{const changed=isDeveloper(target)!==enabled;if(changed){const at=clock();if(enabled)db.prepare("INSERT INTO user_capabilities(user_id,capability,granted_by_id,granted_at) VALUES(?,'developer',?,?)").run(targetId,account.id,at);else db.prepare("DELETE FROM user_capabilities WHERE user_id=? AND capability='developer'").run(targetId);db.prepare('INSERT INTO development_access_events(id,actor_id,user_id,enabled,created_at) VALUES(?,?,?,?,?)').run(randomUUID(),account.id,targetId,Number(enabled),at);}return{changed,user:enrichUser(target)};});}
  function issueRow(issueId,user){const account=actor(user),row=db.prepare('SELECT * FROM development_issues WHERE id=?').get(issueId);if(!row||account.role!=='admin'&&(!isDeveloper(account)||row.assigned_to_id!==account.id))fail(404,'NOT_FOUND','Problema técnico não encontrado.');return row;}
  function developerAssignee(value){if(value===null||value==='')return null;const assigned=db.prepare("SELECT * FROM users WHERE id=? AND active=1 AND approval_status='approved' AND admin_activation_required=0 AND archived_at IS NULL").get(id(value,'Desenvolvedor'));if(!assigned||assigned.role==='admin'||!isDeveloper(assigned))fail(400,'INVALID_DEVELOPER','Selecione um desenvolvedor ativo.');return assigned.id;}
  function issueDTO(row,user){const links=db.prepare('SELECT t.id,t.contact_id FROM development_issue_tickets l JOIN tickets t ON t.id=l.ticket_id WHERE l.issue_id=?').all(row.id);return{id:row.id,number:row.number,title:row.title,technicalSummary:row.technical_summary,severity:row.severity,stage:row.stage,dueAt:row.due_at,assignedToId:row.assigned_to_id,assignedToName:row.assigned_to_id?db.prepare('SELECT name FROM users WHERE id=?').get(row.assigned_to_id)?.name||null:null,createdAt:row.created_at,updatedAt:row.updated_at,version:row.version,ticketCount:links.length,affectedSellerCount:new Set(links.map(link=>link.contact_id).filter(Boolean)).size,recurrenceCount:Math.max(0,links.length-1),...(user.role==='admin'?{ticketIds:links.map(link=>link.id)}:{})};}
  function issueEvent(issueId,user,kind,content,at=clock(),requestId=null,digest=null){db.prepare('INSERT INTO development_issue_events(id,issue_id,actor_id,actor_name,kind,text,created_at,client_request_id,request_digest) VALUES(?,?,?,?,?,?,?,?,?)').run(randomUUID(),issueId,user.id,user.name,kind,content,at,requestId,digest);}
  function listIssues(user){const account=actor(user);if(account.role!=='admin'&&!isDeveloper(account))fail(403,'FORBIDDEN','Acesso restrito ao desenvolvimento.');const rows=account.role==='admin'?db.prepare('SELECT * FROM development_issues ORDER BY updated_at DESC,number DESC').all():db.prepare('SELECT * FROM development_issues WHERE assigned_to_id=? ORDER BY updated_at DESC,number DESC').all(account.id);return{issues:rows.map(row=>issueDTO(row,account)),developers:account.role==='admin'?listDeveloperUsers(account):[],stages:DEVELOPMENT_STAGES};}
  function issueDetail(issueId,user){const account=actor(user),row=issueRow(issueId,account);return{issue:issueDTO(row,account),events:db.prepare('SELECT * FROM development_issue_events WHERE issue_id=? ORDER BY sequence').all(issueId).map(event=>({id:event.id,actorId:event.actor_id,actorName:event.actor_name,kind:event.kind,text:event.text,createdAt:event.created_at}))};}
  function createIssue(user,body){const account=admin(user);fields(body,['title','technicalSummary','severity','stage','dueAt','assignedToId','ticketIds','clientRequestId']);const requestId=id(body.clientRequestId,'Solicitação'),title=text(body.title,'Assunto técnico',160),technicalSummary=text(body.technicalSummary,'Resumo técnico autorizado',8000),severity=choice(body.severity??'normal',WORKFLOW_PRIORITIES,'Gravidade'),stage=choice(body.stage??'backlog',DEVELOPMENT_STAGES,'Etapa'),dueAt=body.dueAt===undefined?null:date(body.dueAt),assignedToId=body.assignedToId===undefined?null:developerAssignee(body.assignedToId);
    if(body.ticketIds!==undefined&&(!Array.isArray(body.ticketIds)||body.ticketIds.length>100))fail(400,'INVALID_TICKET_LINK','Vincule até 100 chamados por problema.');const ticketIds=[...new Set((body.ticketIds||[]).map(value=>id(value,'Chamado')))].sort(),digest=hash([title,technicalSummary,severity,stage,dueAt,assignedToId,ticketIds]);
    return atomic(()=>{const previous=db.prepare('SELECT * FROM development_issues WHERE created_by_id=? AND client_request_id=?').get(account.id,requestId);if(previous){if(previous.request_digest!==digest)fail(409,'IDEMPOTENCY_CONFLICT','Identificador já usado em outro problema.');return{created:false,...issueDetail(previous.id,account)};}for(const ticketId of ticketIds)ticketRow(ticketId,account);const issueId=randomUUID(),at=clock();db.prepare('INSERT INTO development_issues(id,title,technical_summary,severity,stage,due_at,assigned_to_id,created_by_id,created_at,updated_at,client_request_id,request_digest) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(issueId,title,technicalSummary,severity,stage,dueAt,assignedToId,account.id,at,at,requestId,digest);for(const ticketId of ticketIds)db.prepare('INSERT INTO development_issue_tickets(issue_id,ticket_id,linked_by_id,linked_at) VALUES(?,?,?,?)').run(issueId,ticketId,account.id,at);issueEvent(issueId,account,'created','Problema técnico encaminhado para desenvolvimento.',at);return{created:true,...issueDetail(issueId,account)};});
  }
  function updateIssue(issueId,user,body){const account=actor(user),row=issueRow(issueId,account),master=account.role==='admin';fields(body,master?['title','technicalSummary','severity','stage','dueAt','assignedToId','version']:['stage','version']);if(!Object.keys(body).some(key=>key!=='version'))fail(400,'INVALID_INPUT','Informe uma alteração.');if(body.version!==undefined&&(!Number.isSafeInteger(body.version)||body.version!==row.version))fail(409,'DEVELOPMENT_CONFLICT','O problema foi alterado. Reabra os dados antes de salvar.');const next={...row};if(Object.hasOwn(body,'title'))next.title=text(body.title,'Assunto técnico',160);if(Object.hasOwn(body,'technicalSummary'))next.technical_summary=text(body.technicalSummary,'Resumo técnico autorizado',8000);if(Object.hasOwn(body,'severity'))next.severity=choice(body.severity,WORKFLOW_PRIORITIES,'Gravidade');if(Object.hasOwn(body,'stage'))next.stage=choice(body.stage,DEVELOPMENT_STAGES,'Etapa');if(Object.hasOwn(body,'dueAt'))next.due_at=date(body.dueAt);if(Object.hasOwn(body,'assignedToId'))next.assigned_to_id=developerAssignee(body.assignedToId);
    if(!master&&row.stage==='done')fail(409,'DEVELOPMENT_FINISHED','O problema foi finalizado. Solicite a reabertura ao administrador.');
    if(!master&&next.stage==='done')fail(403,'DEVELOPMENT_VALIDATION_REQUIRED','Envie para validação. O administrador finaliza o problema.');
    return atomic(()=>{const changes=[];for(const[key,label]of[['title','Assunto técnico'],['technical_summary','Resumo técnico'],['severity','Gravidade'],['stage','Etapa'],['due_at','Prazo'],['assigned_to_id','Desenvolvedor']])if(next[key]!==row[key])changes.push(key==='stage'?`Etapa: ${DEVELOPMENT_STAGES[row.stage]} → ${DEVELOPMENT_STAGES[next.stage]}.`:`${label} atualizado.`);if(changes.length){const at=clock();db.prepare('UPDATE development_issues SET title=?,technical_summary=?,severity=?,stage=?,due_at=?,assigned_to_id=?,updated_at=?,version=version+1 WHERE id=?').run(next.title,next.technical_summary,next.severity,next.stage,next.due_at,next.assigned_to_id,at,issueId);for(const content of changes)issueEvent(issueId,account,'updated',content,at);}return{changed:changes.length>0,...issueDetail(issueId,account)};});
  }
  function linkTicket(issueId,ticketId,user,{remove=false}={}){const account=admin(user);issueRow(issueId,account);ticketRow(ticketId,account);return atomic(()=>{const exists=!!db.prepare('SELECT 1 FROM development_issue_tickets WHERE issue_id=? AND ticket_id=?').get(issueId,ticketId),changed=remove?exists:!exists;if(changed){const at=clock();if(remove)db.prepare('DELETE FROM development_issue_tickets WHERE issue_id=? AND ticket_id=?').run(issueId,ticketId);else db.prepare('INSERT INTO development_issue_tickets(issue_id,ticket_id,linked_by_id,linked_at) VALUES(?,?,?,?)').run(issueId,ticketId,account.id,at);db.prepare('UPDATE development_issues SET updated_at=?,version=version+1 WHERE id=?').run(at,issueId);issueEvent(issueId,account,remove?'ticket_unlinked':'ticket_linked',remove?'Um chamado foi desvinculado.':'Um chamado relacionado foi vinculado.',at);}return{changed,...issueDetail(issueId,account)};});}
  function commentIssue(issueId,user,body){const account=actor(user);issueRow(issueId,account);fields(body,['text','clientRequestId']);const content=text(body.text,'Comentário técnico',4000),requestId=id(body.clientRequestId,'Solicitação'),digest=hash(content);return atomic(()=>{const previous=db.prepare('SELECT request_digest FROM development_issue_events WHERE issue_id=? AND actor_id=? AND client_request_id=?').get(issueId,account.id,requestId);if(previous){if(previous.request_digest!==digest)fail(409,'IDEMPOTENCY_CONFLICT','Identificador já usado em outro comentário.');return{created:false,...issueDetail(issueId,account)};}const at=clock();issueEvent(issueId,account,'comment',content,at,requestId,digest);db.prepare('UPDATE development_issues SET updated_at=?,version=version+1 WHERE id=?').run(at,issueId);return{created:true,...issueDetail(issueId,account)};});}
  return{projectTicket,createRequestSignature,storedCreateSignature,prepareCreate,attachCreated,update,syncLegacy,reopen,isDeveloper,enrichUser,setDeveloper,listDeveloperUsers,prepareAttachment,addAttachment,listAttachments,attachment,listIssues,issueDetail,createIssue,updateIssue,linkTicket,commentIssue,constants:{statuses:WORKFLOW_STATUSES,priorities:WORKFLOW_PRIORITIES,categories:TICKET_CATEGORIES,stages:DEVELOPMENT_STAGES}};
}
