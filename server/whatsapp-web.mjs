import { mkdir, chmod, lstat, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// No account credentials or QR strings are logged. These objects are private to
// this process; HTTP callers must authorize channel ownership before using them.
const quiet = { level: 'silent', trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {}, child() { return this; } };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const USER_JID = /^(\d{1,30})(?::\d+)?@(s\.whatsapp\.net|lid|hosted|hosted\.lid)$/;
const GROUP_JID = /^\d{1,30}(?:-\d{1,30})?@g\.us$/;
const STOP_CODES = new Set([401, 403, 411, 440]);
const PAIRING_ERRORS = {
  WHATSAPP_PAIRING_UNAVAILABLE: 'O pareamento por número não está disponível nesta conexão. Tente novamente em instantes.',
  WHATSAPP_PAIRING_TIMEOUT: 'O prazo do pareamento terminou. Solicite um novo código ou use o QR Code.',
  WHATSAPP_PAIRING_FAILED: 'Não foi possível gerar o código de pareamento. Confira o número e tente novamente.',
};
const WEEK = 7 * 24 * 60 * 60 * 1000;
const MIB = 1024 * 1024;
const MEDIA_LIMITS = { image: 25 * MIB, video: 25 * MIB, document: 25 * MIB, audio: 16 * MIB, sticker: MIB };
const MEDIA_MIMES = {
  image: new Set(['image/jpeg', 'image/png', 'image/webp']),
  video: new Set(['video/mp4', 'video/webm', 'video/quicktime', 'video/3gpp']),
  audio: new Set(['audio/ogg', 'audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/wav', 'audio/x-wav', 'audio/webm', 'audio/amr']),
  sticker: new Set(['image/webp']),
};
const MEDIA_NAMES = { image: 'Imagem', video: 'Vídeo', document: 'Documento', audio: 'Áudio', sticker: 'Figurinha' };
const DEFAULT_MIME = { image: 'image/jpeg', video: 'video/mp4', document: 'application/octet-stream', audio: 'audio/ogg', sticker: 'image/webp' };
const EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/3gpp': '3gp', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/webm': 'webm', 'audio/amr': 'amr', 'application/pdf': 'pdf' };

function failure(code, message, uncertain = false) {
  const error = new Error(message);
  error.code = code;
  error.uncertain = uncertain;
  return error;
}

function channelKey(id) {
  if (typeof id !== 'string' || !UUID.test(id)) throw failure('WHATSAPP_INVALID_CHANNEL', 'Canal inválido.');
  return id.toLowerCase();
}

function normalizedJid(jid) {
  if (typeof jid !== 'string') return null;
  if (GROUP_JID.test(jid)) return jid;
  const match = USER_JID.exec(jid);
  return match ? `${match[1]}@${match[2]}` : null;
}
function normalizedUserJid(jid) { const normalized = normalizedJid(jid); return normalized && !GROUP_JID.test(normalized) ? normalized : null; }
function displayName(value) { return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 160) || null : null; }

function phoneFromJid(jid) {
  const match = USER_JID.exec(jid || '');
  return match && ['s.whatsapp.net', 'hosted'].includes(match[2]) ? `+${match[1]}` : undefined;
}

function targetJid(to) {
  const jid = normalizedJid(to);
  if (jid) return jid;
  if (typeof to !== 'string' || !/^\+?[\d ()-]{7,25}$/.test(to)) throw failure('WHATSAPP_INVALID_TARGET', 'Destinatário inválido.');
  const phone = to.replace(/\D/g, '');
  if (!/^[1-9]\d{7,14}$/.test(phone)) throw failure('WHATSAPP_INVALID_TARGET', 'Informe o telefone com código do país e DDD.');
  return `${phone}@s.whatsapp.net`;
}

function pairingPhone(value) {
  if (typeof value !== 'string' || !/^\+?[\d ()-]{8,30}$/.test(value)) throw failure('WHATSAPP_INVALID_PHONE', 'Informe o número com código do país e DDD.');
  const phone = value.replace(/\D/g, '');
  if (!/^[1-9]\d{7,14}$/.test(phone)) throw failure('WHATSAPP_INVALID_PHONE', 'Informe o número com código do país e DDD.');
  return phone;
}

function linkedCredentials(creds) {
  if (!creds) return false;
  // Baileys' QR success persists account/me/signalIdentities without necessarily
  // setting registered. The number flow can stage me before registration; its
  // pairingCode without any account/identities marks that temporary state.
  const identities = Array.isArray(creds.signalIdentities) && creds.signalIdentities.length > 0;
  if (creds.registered === true || creds.account || identities) return true;
  return typeof creds.me?.id === 'string' && Boolean(creds.me.id) && !creds.pairingCode;
}

function messageTime(value) {
  const seconds = typeof value?.toNumber === 'function' ? value.toNumber() : Number(value);
  return Number.isFinite(seconds) && seconds > 0 && seconds < 8640000000000 ? new Date(seconds * 1000).toISOString() : new Date().toISOString();
}

function mediaFailure(code, message) {
  const error = failure(code, message);
  error.definitive = true;
  return error;
}

function mimeType(value, type, { receiving = false } = {}) {
  const mime = String(value || DEFAULT_MIME[type]).split(';', 1)[0].trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/.test(mime)) throw mediaFailure('WHATSAPP_INVALID_MEDIA', 'Tipo de arquivo inválido.');
  if (MEDIA_MIMES[type] && !MEDIA_MIMES[type].has(mime) && !(receiving && type === 'image' && mime === 'image/gif')) throw mediaFailure('WHATSAPP_INVALID_MEDIA', 'Formato de mídia não suportado. GIF pode ser enviado como documento.');
  return mime;
}

function fileName(value, type, mime) {
  const clean = typeof value === 'string' ? value.split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 180) : '';
  return clean && clean !== '.' && clean !== '..' ? clean : `${MEDIA_NAMES[type] || 'Arquivo'}.${EXTENSIONS[mime] || 'bin'}`;
}

function unwrapped(content, normalize) {
  let message = content;
  let viewOnce = false;
  for (let depth = 0; depth < 12 && message; depth++) {
    const once = message.viewOnceMessage || message.viewOnceMessageV2 || message.viewOnceMessageV2Extension;
    if (once?.message) { viewOnce = true; message = once.message; continue; }
    const nested = message.ephemeralMessage?.message || message.documentWithCaptionMessage?.message || message.deviceSentMessage?.message || message.lottieStickerMessage?.message || message.audioStickerMessage?.message;
    if (nested) { message = nested; continue; }
    break;
  }
  return { message: normalize ? normalize(message) : message, viewOnce };
}

function messageContent(content, normalize) {
  const { message, viewOnce } = unwrapped(content, normalize);
  const text = message?.conversation ?? message?.extendedTextMessage?.text;
  if (typeof text === 'string' && text) return { type: 'text', text };
  if (!message || !Object.keys(message).length || message.protocolMessage || message.senderKeyDistributionMessage || message.reactionMessage || message.encReactionMessage) return null;
  for (const type of Object.keys(MEDIA_LIMITS)) {
    const node = message[`${type}Message`];
    if (node) { const once = viewOnce || node.viewOnce === true; return { type, text: once ? 'Mídia de visualização única. Abra no WhatsApp do celular.' : String(node.caption || node.title || MEDIA_NAMES[type]).slice(0, 4096), node, viewOnce: once }; }
  }
  const contact = message.contactMessage;
  if (contact) return { type: 'text', text: `Contato: ${String(contact.displayName || 'Contato WhatsApp').slice(0, 160)}\n${String(contact.vcard || '').slice(0, 4000)}` };
  if (message.contactsArrayMessage) return { type: 'text', text: (message.contactsArrayMessage.contacts || []).slice(0, 20).map(c => `Contato: ${String(c.displayName || '').slice(0, 120)}\n${String(c.vcard || '').slice(0, 500)}`).join('\n\n') || 'Contatos compartilhados no WhatsApp.' };
  const location = message.locationMessage || message.liveLocationMessage;
  if (location) return { type: 'text', text: `Localização: ${String(location.name || location.address || '').slice(0, 500)}\n${Number(location.degreesLatitude)}, ${Number(location.degreesLongitude)}` };
  const pack=message.stickerPackMessage || message.audioStickerPackMessage;
  if(pack)return{type:'unsupported',text:`Pacote de figurinhas${displayName(pack.name)?`: ${displayName(pack.name)}`:''}. Abra no WhatsApp do celular para visualizar o pacote.`};
  return { type: 'unsupported', text: 'Mensagem recebida no WhatsApp. Abra no celular para visualizar.' };
}

// Only encrypted WhatsApp media references and display metadata are retained for
// provider retries. Uploaded file bytes and thumbnails never enter this cache.
function replayContent(content, normalize) {
  const { message } = unwrapped(content, normalize);
  if (!message) return null;
  if (typeof message.conversation === 'string') return { conversation: message.conversation };
  if (message.extendedTextMessage?.text) return { extendedTextMessage: { text: message.extendedTextMessage.text } };
  const fields = ['url', 'directPath', 'mediaKey', 'fileSha256', 'fileEncSha256', 'fileLength', 'mediaKeyTimestamp', 'mimetype', 'fileName', 'caption', 'title', 'seconds', 'ptt', 'width', 'height', 'gifPlayback', 'isAnimated', 'isLottie', 'streamingSidecar', 'firstFrameLength', 'firstFrameSidecar', 'thumbnailDirectPath', 'thumbnailEncSha256', 'thumbnailSha256', 'thumbnailHeight', 'thumbnailWidth'];
  for (const type of Object.keys(MEDIA_LIMITS)) {
    const node = message[`${type}Message`];
    if (!node) continue;
    const safe = {};
    for (const key of fields) if (node[key] !== undefined && (!ArrayBuffer.isView(node[key]) || node[key].byteLength <= 64 * 1024)) safe[key] = node[key];
    return { [`${type}Message`]: safe };
  }
  return null;
}

function bufferReviver(key, value) {
  return value?.type === 'Buffer' && Array.isArray(value.data) ? Buffer.from(value.data) : value;
}

async function present(path) {
  try { return await lstat(path); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

async function privateDirectory(path) {
  const existing = await present(path);
  if (existing && (!existing.isDirectory() || existing.isSymbolicLink())) throw failure('WHATSAPP_UNSAFE_STORAGE', 'Diretório de sessões inválido.');
  await mkdir(path, { recursive: true, mode: 0o700 });
  await chmod(path, 0o700);
}

async function protectFile(path) {
  const stat = await present(path);
  if (!stat) return;
  if (!stat.isFile() || stat.isSymbolicLink()) throw failure('WHATSAPP_UNSAFE_STORAGE', 'Arquivo de sessão inválido.');
  await chmod(path, 0o600);
}

async function defaultRuntime() {
  const [baileys, qr] = await Promise.all([import('baileys'), import('qrcode')]);
  if (typeof baileys.useSqliteAuthState !== 'function') throw failure('WHATSAPP_VERSION', 'Instale a versão de Baileys definida no projeto.');
  return {
    makeWASocket: baileys.default,
    useSqliteAuthState: baileys.useSqliteAuthState,
    makeCacheableSignalKeyStore: baileys.makeCacheableSignalKeyStore,
    normalizeMessageContent: baileys.normalizeMessageContent,
    downloadMediaMessage: baileys.downloadMediaMessage,
    BufferJSON: baileys.BufferJSON,
    toDataURL: qr.toDataURL || qr.default?.toDataURL,
    browser: baileys.Browsers?.ubuntu?.('BazePay CRM'),
    desktopBrowser: baileys.Browsers?.macOS?.('Desktop'),
  };
}

/**
 * One stateful adapter per process. Run a single service instance with a durable
 * WA_AUTH_DIR. Baileys owns the established WhatsApp protocol implementation.
 * `runtime` is a dependency-injection seam for network-free tests.
 */
export function createWhatsappWeb({
  authDir = process.env.WA_AUTH_DIR || resolve('work/runtime/whatsapp'),
  onMessage, onStatus, onConnection, onHistory, onChat, onReaction, hasMessageMedia, runtime, getMessage,
  maxReconnectAttempts = 6, sendTimeoutMs = 30_000, mediaDownloadTimeoutMs = 30_000,
  groupMetadataTimeoutMs = 3000, syncHistoryOnRestore = true,
  discoverGroupsOnRestore = true, groupDiscoveryLimit = 1000,
  pairingCodeTtlMs = 120_000, pairingRequestTimeoutMs = 15_000,
  pairingCooldownMs = 30_000, pairingRateWindowMs = 15 * 60_000,
} = {}) {
  const root = resolve(authDir);
  const channels = new Map();
  let handlers = { onMessage, onStatus, onConnection, onHistory, onChat, onReaction, hasMessageMedia };
  let runtimePromise;
  let closed = false;

  function setHandlers(next) { handlers = { ...handlers, ...next }; }
  function getSlot(id) {
    const key = channelKey(id);
    if (!channels.has(key)) channels.set(key, { id: key, status: 'disconnected', generation: 0, queue: Promise.resolve(), controlQueue: Promise.resolve(), historyQueue: Promise.resolve(), history: { status: 'idle', received: 0, groupDiscovery: 'idle', groups: 0 }, listeners: [], qrRevision: 0, pairingRevision: 0, pairingAttempts: [], groupFetches: new Map(), groupActive: 0, groupRequests: [] });
    return channels.get(key);
  }
  function current(slot, generation) { return !closed && slot.generation === generation && !slot.stopping; }
  function getStatus(id) {
    const slot = getSlot(id);
    const linkedPairing = slot.pairingMethod === 'number' && registered(slot);
    const expired = !linkedPairing && slot.pairingCode && Date.parse(slot.pairingExpiresAt) <= Date.now();
    if (expired) failPairing(slot, slot.generation, slot.pairingRevision, 'WHATSAPP_PAIRING_TIMEOUT');
    return {
      status: expired ? 'error' : linkedPairing && slot.status !== 'connected' ? 'connecting' : slot.status,
      ...(slot.status === 'qr' && slot.qrDataUrl ? { qrDataUrl: slot.qrDataUrl } : {}),
      ...(!linkedPairing && slot.pairingMethod === 'number' ? { pairingMethod: 'number' } : {}),
      ...(!linkedPairing && !expired && slot.status === 'pairing' && slot.pairingCode ? { pairingCode: slot.pairingCode, pairingExpiresAt: slot.pairingExpiresAt } : {}),
      ...(slot.displayPhone ? { displayPhone: slot.displayPhone } : {}),
      ...(expired ? { error: PAIRING_ERRORS.WHATSAPP_PAIRING_TIMEOUT, errorCode: 'WHATSAPP_PAIRING_TIMEOUT' } : slot.error ? { error: slot.error, ...(slot.errorCode ? { errorCode: slot.errorCode } : {}) } : {}),
      history: { ...slot.history },
    };
  }
  function clearPairing(slot, { keepMethod = false } = {}) {
    slot.pairingRevision++;
    clearTimeout(slot.pairingReadyTimer);
    clearTimeout(slot.pairingExpiryTimer);
    slot.pairingCancel?.();
    slot.pairingCancel = undefined;
    slot.pairingCode = undefined;
    slot.pairingExpiresAt = undefined;
    slot.pairingRequested = false;
    if (!keepMethod) { slot.pairingMethod = undefined; slot.pairingPhone = undefined; }
  }
  function registered(slot) { return slot.status === 'connected' || linkedCredentials(slot.auth?.state?.creds); }
  function operate(slot, work) {
    const operation = slot.controlQueue.then(work);
    slot.controlQueue = operation.catch(() => {});
    return operation;
  }
  async function status(slot, value, error, errorCode) {
    slot.status = value;
    slot.error = error;
    slot.errorCode = errorCode;
    if (['connected', 'disconnected', 'error'].includes(value)) clearPairing(slot, { keepMethod: value === 'error' && slot.pairingMethod === 'number' });
    if (value !== 'qr') { slot.qrDataUrl = undefined; slot.qrRevision++; }
    // Connection callbacks receive a public snapshot, never a QR or pairing credential.
    if (handlers.onConnection) await handlers.onConnection(slot.id, { status: value, displayPhone: slot.displayPhone, error });
  }
  function failPairing(slot, generation, revision, code) {
    if (!current(slot, generation) || slot.pairingRevision !== revision || registered(slot)) return;
    // Do not await provider readiness from the event queue that delivers it.
    return enqueue(slot, generation, async () => {
      if (slot.pairingRevision !== revision || registered(slot)) return;
      await status(slot, 'error', PAIRING_ERRORS[code] || PAIRING_ERRORS.WHATSAPP_PAIRING_FAILED, code);
      await retire(slot, { preservePairingMethod: true });
    });
  }
  function requestNumberPairing(slot, socket, generation) {
    if (slot.pairingMethod !== 'number' || slot.pairingRequested || registered(slot) || !current(slot, generation)) return;
    slot.pairingRequested = true;
    clearTimeout(slot.pairingReadyTimer);
    const revision = slot.pairingRevision;
    const phone = slot.pairingPhone;
    if (typeof socket.requestPairingCode !== 'function') { failPairing(slot, generation, revision, 'WHATSAPP_PAIRING_UNAVAILABLE'); return; }
    let timer;
    const deadline = new Promise((_, reject) => {
      slot.pairingCancel = () => reject(failure('WHATSAPP_PAIRING_CANCELLED', 'Pareamento cancelado.'));
      timer = setTimeout(() => reject(failure('WHATSAPP_PAIRING_TIMEOUT', PAIRING_ERRORS.WHATSAPP_PAIRING_TIMEOUT)), Math.max(10, Math.min(Number(pairingRequestTimeoutMs) || 15_000, 15_000)));
      timer.unref?.();
    });
    Promise.race([Promise.resolve().then(() => {
      if (!current(slot, generation) || slot.pairingRevision !== revision || registered(slot)) throw failure('WHATSAPP_PAIRING_CANCELLED', 'Pareamento cancelado.');
      return socket.requestPairingCode(phone);
    }), deadline]).then(code => {
      if (typeof code !== 'string' || !/^[A-Z0-9]{8}$/i.test(code)) throw new Error('invalid pairing response');
      return enqueue(slot, generation, async () => {
        if (slot.pairingRevision !== revision || registered(slot)) return;
        slot.pairingCode = code.toUpperCase();
        const ttl = Math.max(10, Math.min(Number(pairingCodeTtlMs) || 120_000, 120_000));
        slot.pairingExpiresAt = new Date(Date.now() + ttl).toISOString();
        await status(slot, 'pairing');
        if (!current(slot, generation) || slot.pairingRevision !== revision) return;
        slot.pairingExpiryTimer = setTimeout(() => failPairing(slot, generation, revision, 'WHATSAPP_PAIRING_TIMEOUT'), ttl);
        slot.pairingExpiryTimer.unref?.();
      });
    }).catch(error => {
      if (slot.pairingRevision === revision) failPairing(slot, generation, revision, error.code === 'WHATSAPP_PAIRING_TIMEOUT' ? error.code : 'WHATSAPP_PAIRING_FAILED');
    }).finally(() => {
      clearTimeout(timer);
      if (slot.pairingRevision === revision) slot.pairingCancel = undefined;
    });
  }
  function enqueue(slot, generation, work) {
    slot.queue = slot.queue.then(async () => {
      if (!current(slot, generation)) return;
      await work();
    }).catch(async () => {
      if (!current(slot, generation)) return;
      await status(slot, 'error', 'Não foi possível gravar uma atualização do WhatsApp. Reconecte após verificar o servidor.').catch(() => {});
      // Do not keep receiving into a failing storage callback.
      try { await slot.socket?.disconnect?.(); } catch {}
    });
    return slot.queue;
  }
  async function historyStatus(slot, update) {
    slot.history = { ...slot.history, ...update, updatedAt: new Date().toISOString() };
    if (handlers.onHistory) await handlers.onHistory(slot.id, { ...slot.history });
    if (handlers.onConnection) await handlers.onConnection(slot.id, { status: slot.status, displayPhone: slot.displayPhone, history: { ...slot.history } });
  }
  async function publishChat(slot, externalId, name) {
    if (!handlers.onChat) return;
    const group = GROUP_JID.test(externalId);
    try { await handlers.onChat({ channelId: slot.id, externalId, chatType: group ? 'group' : 'direct', ...(name ? { name } : {}), ...(group ? { phone: null } : phoneFromJid(externalId) ? { phone: phoneFromJid(externalId) } : {}) }); } catch { /* Display metadata cannot interrupt message delivery. */ }
  }
  async function rememberGroup(slot, jid, subject, { publishUnchanged = false } = {}) {
    if (!GROUP_JID.test(jid) || !slot.retryDb) return;
    const name = displayName(subject);
    const previous = slot.retryDb.prepare('SELECT subject FROM history_groups WHERE id=?').get(jid);
    slot.retryDb.prepare('INSERT INTO history_groups(id,subject,updated_at) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET subject=COALESCE(excluded.subject,history_groups.subject),updated_at=CASE WHEN excluded.subject IS NOT NULL THEN excluded.updated_at ELSE history_groups.updated_at END').run(jid, name, name ? Date.now() : 0);
    if (!previous || publishUnchanged || (name && name !== previous.subject)) await publishChat(slot, jid, name || previous?.subject);
  }
  function requestGroupSubject(slot, socket, jid, generation) {
    if (!GROUP_JID.test(jid) || typeof socket.groupMetadata !== 'function' || !current(slot, generation)) return;
    const cached = slot.retryDb?.prepare('SELECT updated_at FROM history_groups WHERE id=?').get(jid);
    const at = Date.now();
    if ((cached?.updated_at || 0) > at - 3600000 || (slot.groupFetches.get(jid) || 0) > at - 3600000) return;
    slot.groupRequests = slot.groupRequests.filter(time => time > at - 60000);
    if (slot.groupActive >= 2 || slot.groupRequests.length >= 10) return;
    if (slot.groupFetches.size >= 500) slot.groupFetches.delete(slot.groupFetches.keys().next().value);
    slot.groupFetches.set(jid, at); slot.groupRequests.push(at); slot.groupActive++;
    let timer;
    const timeout = Math.max(10, Math.min(Number(groupMetadataTimeoutMs) || 3000, 3000));
    const deadline = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('group metadata timeout')), timeout); timer.unref(); });
    Promise.race([Promise.resolve().then(() => socket.groupMetadata(jid)), deadline]).then(metadata => {
      if (!current(slot, generation) || (metadata?.id && metadata.id !== jid)) return;
      const name = displayName(metadata?.subject);
      if (name) return enqueue(slot, generation, () => rememberGroup(slot, jid, name));
    }).catch(() => {}).finally(() => { clearTimeout(timer); slot.groupActive--; });
  }
  async function rememberChat(slot, chat, { publish = true } = {}) {
    const id = normalizedJid(chat?.id);
    if (!id) return;
    if (GROUP_JID.test(id)) { await rememberGroup(slot, id, chat.subject || chat.name || chat.displayName); return; }
    const name = displayName(chat.name || chat.displayName || chat.notify || chat.verifiedName);
    const phone = phoneFromJid(chat.phoneNumber) || phoneFromJid(id);
    slot.retryDb.prepare('INSERT INTO history_contacts(id,name,phone) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET name=COALESCE(excluded.name,history_contacts.name),phone=COALESCE(excluded.phone,history_contacts.phone)').run(id, name, phone || null);
    if (publish) await publishChat(slot, id, name);
  }
  async function discoverGroups(slot, socket, generation) {
    if (!current(slot, generation)) return;
    if (typeof socket.groupFetchAllParticipating !== 'function') {
      await historyStatus(slot, { groupDiscovery: 'unavailable', groupDiscoveryError: 'A biblioteca desta conexão não oferece a listagem de grupos. Os grupos recebidos pelo WhatsApp continuarão aparecendo.' });
      return;
    }
    let timer;
    try {
      await historyStatus(slot, { groupDiscovery: 'requested', groupDiscoveryError: undefined });
      const inventory = await Promise.race([
        Promise.resolve().then(() => socket.groupFetchAllParticipating()),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('group inventory timeout')), 5000); timer.unref(); }),
      ]);
      if (!current(slot, generation)) return;
      if (!inventory || typeof inventory !== 'object' || Array.isArray(inventory)) throw new Error('invalid group inventory');
      const groups = new Map();
      for (const [id, metadata] of Object.entries(inventory)) {
        if (GROUP_JID.test(id) && metadata && typeof metadata === 'object' && (!metadata.id || metadata.id === id)) groups.set(id, displayName(metadata.subject));
      }
      const limit = Math.max(1, Math.min(Math.trunc(Number(groupDiscoveryLimit)) || 1000, 1000));
      const selected = [...groups].slice(0, limit);
      for (let offset = 0; offset < selected.length; offset += 25) {
        if (!current(slot, generation) || slot.status === 'error') return;
        await enqueue(slot, generation, async () => {
          for (const [id, subject] of selected.slice(offset, offset + 25)) await rememberGroup(slot, id, subject, { publishUnchanged: true });
          await secureFiles(slot);
        });
        await new Promise(resolve => setImmediate(resolve));
      }
      if (current(slot, generation)) await historyStatus(slot, {
        groupDiscovery: groups.size > limit ? 'partial' : 'complete', groups: selected.length,
        groupDiscoveryTotal: groups.size, groupDiscoveryAt: new Date().toISOString(),
        groupDiscoveryError: groups.size > limit ? `A listagem foi limitada a ${limit} grupos nesta conexão. Nenhuma mensagem foi criada por esta listagem.` : undefined,
      });
    } catch {
      if (current(slot, generation)) await historyStatus(slot, { groupDiscovery: 'error', groupDiscoveryError: 'Não foi possível listar os grupos agora. A conexão foi preservada; os grupos recebidos pelo WhatsApp continuarão aparecendo.' }).catch(() => {});
    } finally { clearTimeout(timer); }
  }
  function rememberMessage(slot, deps, message, content) {
    const key = message.key;
    const remoteId = normalizedJid(key?.remoteJid);
    const at = messageTime(message.messageTimestamp);
    if (!remoteId || !key?.id || !slot.retryDb) return;
    slot.retryDb.prepare(`INSERT INTO history_anchors(remote_id,provider_id,timestamp,from_me,participant) VALUES(?,?,?,?,?)
      ON CONFLICT(remote_id) DO UPDATE SET provider_id=excluded.provider_id,timestamp=excluded.timestamp,from_me=excluded.from_me,participant=excluded.participant
      WHERE excluded.timestamp < history_anchors.timestamp`).run(remoteId, key.id, at, key.fromMe ? 1 : 0, normalizedUserJid(key.participant));
    if (content.node && !content.viewOnce) {
      const safe = { key: { id: key.id, remoteJid: remoteId, fromMe: Boolean(key.fromMe), ...(key.remoteJidAlt ? { remoteJidAlt: key.remoteJidAlt } : {}), ...(normalizedUserJid(key.participant) ? { participant: normalizedUserJid(key.participant) } : {}), ...(normalizedUserJid(key.participantAlt) ? { participantAlt: normalizedUserJid(key.participantAlt) } : {}) }, message: replayContent(message.message, deps.normalizeMessageContent), messageTimestamp: message.messageTimestamp,
        ...(message.pushName ? { pushName: String(message.pushName).slice(0, 160) } : {}) };
      const encoded = JSON.stringify(safe, deps.BufferJSON?.replacer);
      if (Buffer.byteLength(encoded) <= 256 * 1024) slot.retryDb.prepare('INSERT OR REPLACE INTO incoming_media(id,message,created_at) VALUES(?,?,?)').run(key.id, encoded, Date.now());
    }
  }
  async function emitReaction(slot,socket,targetKey,reaction,generation,{pushName,messageTimestamp}={}) {
    if(!handlers.onReaction || !current(slot,generation) || !targetKey || !reaction)return;
    const sourceKey=reaction.key || {},sourceChat=normalizedJid(sourceKey.remoteJid),targetChat=normalizedJid(targetKey.remoteJid),externalId=sourceChat || targetChat;
    if(sourceKey.remoteJid && !sourceChat || targetKey.remoteJid && !targetChat)return;
    const sourceAlt=normalizedUserJid(sourceKey.remoteJidAlt),targetAlt=normalizedUserJid(targetKey.remoteJidAlt);
    const externalIdAlt=GROUP_JID.test(externalId || '')?null:sourceChat && targetChat && sourceChat!==targetChat?targetChat:sourceAlt || targetAlt;
    const validId=id=>typeof id==='string' && id.length>0 && id.length<=256 && !/[\u0000-\u001f\u007f]/.test(id),emoji=reaction.text??'';
    if(!externalId || !validId(sourceKey.id) || !validId(targetKey.id) || typeof emoji!=='string' || emoji.length>64 || /[\u0000-\u001f\u007f]/.test(emoji))return;
    if(sourceChat && targetChat && sourceChat!==targetChat && sourceAlt!==targetChat && targetAlt!==sourceChat)return;
    if(GROUP_JID.test(externalId) && targetChat && targetChat!==externalId)return;
    const fromMe=sourceKey.fromMe===true,group=GROUP_JID.test(externalId);
    const senderId=fromMe?normalizedUserJid(socket.user?.id) || normalizedUserJid(sourceKey.participant):group?normalizedUserJid(sourceKey.participant):normalizedUserJid(sourceKey.remoteJid) || normalizedUserJid(externalId);
    if(!fromMe && !senderId)return;
    const senderIdAlt=fromMe?null:normalizedUserJid(group?sourceKey.participantAlt:sourceKey.remoteJidAlt);
    const directory=senderId && slot.retryDb?.prepare('SELECT name FROM history_contacts WHERE id=?').get(senderId);
    const alternateDirectory=senderIdAlt && slot.retryDb?.prepare('SELECT name FROM history_contacts WHERE id=?').get(senderIdAlt);
    const senderName=displayName(fromMe?socket.user?.name || directory?.name:pushName || directory?.name || alternateDirectory?.name);
    const numeric=value=>{try{return typeof value?.toNumber==='function'?value.toNumber():Number(value);}catch{return NaN;}};
    const providerMs=numeric(reaction.senderTimestampMs),fallbackSeconds=numeric(messageTimestamp);
    const validTime=value=>Number.isSafeInteger(value) && value>0 && value<8640000000000000;
    const timestampSource=validTime(providerMs)?'provider':validTime(fallbackSeconds*1000)?'message':'unknown';
    const timestamp=timestampSource==='unknown'?null:new Date(timestampSource==='provider'?providerMs:fallbackSeconds*1000).toISOString();
    const event={channelId:slot.id,externalId,targetProviderId:targetKey.id,providerId:sourceKey.id,senderId,senderName,emoji,timestamp,timestampSource,fromMe,targetFromMe:targetKey.fromMe===true,
      ...(externalIdAlt && externalIdAlt!==externalId?{externalIdAlt}:{}),...(senderIdAlt && senderIdAlt!==senderId?{senderIdAlt}:{})};
    const fingerprint=JSON.stringify(event);slot.reactionsSeen ||= new Map();
    if(slot.reactionsSeen.get(sourceKey.id)===fingerprint)return;
    await handlers.onReaction(event);
    if(!current(slot,generation))return;
    slot.reactionsSeen.set(sourceKey.id,fingerprint);
    if(slot.reactionsSeen.size>2048)slot.reactionsSeen.delete(slot.reactionsSeen.keys().next().value);
  }
  async function processMessages(slot, socket, deps, messages, historical, generation) {
    if (!handlers.onMessage && !handlers.onReaction) return 0;
    let processed = 0;
    for (const message of messages || []) {
      if (!current(slot, generation)) return processed;
      const key = message.key || {};
      const externalId = normalizedJid(key.remoteJid);
      if (!externalId || !key.id) continue;
      const raw=unwrapped(message.message,deps.normalizeMessageContent).message;
      if(raw?.reactionMessage) {
        await emitReaction(slot,socket,raw.reactionMessage.key,{...raw.reactionMessage,key},generation,{pushName:message.pushName,messageTimestamp:message.messageTimestamp});
        continue;
      }
      if(raw?.encReactionMessage)continue; // Baileys emits its verified reaction separately.
      for(const reaction of Array.isArray(message.reactions)?message.reactions:[])await emitReaction(slot,socket,key,reaction,generation);
      if(!handlers.onMessage || !message.message)continue;
      if (historical && (!Number.isFinite(Number(message.messageTimestamp)) || Number(message.messageTimestamp) <= 0)) continue;
      const content = messageContent(message.message, deps.normalizeMessageContent);
      if (!content) continue;
      const group = GROUP_JID.test(externalId);
      if (group) {
        await rememberGroup(slot, externalId);
        requestGroupSubject(slot, socket, externalId, generation);
      }
      rememberMessage(slot, deps, message, content);
      const isMedia = Object.hasOwn(MEDIA_LIMITS, content.type);
      if (isMedia) {
        const completed = handlers.hasMessageMedia ? await handlers.hasMessageMedia(slot.id, key.id) : slot.retryDb?.prepare('SELECT 1 FROM completed_media WHERE id=?').get(key.id);
        if (completed) continue;
      }
      let attachment = {};
      if (isMedia) attachment = historical && !content.viewOnce ? { mediaPending: true } : await receiveMedia(slot, socket, deps, message, content);
      if (!current(slot, generation)) return processed;
      const directory = slot.retryDb?.prepare('SELECT name,phone FROM history_contacts WHERE id=?').get(externalId);
      const alternateId = !group && /@(?:lid|hosted\.lid)$/.test(externalId) && /^[1-9]\d{7,14}(?::\d+)?@(s\.whatsapp\.net|hosted)$/.test(key.remoteJidAlt || '') ? normalizedUserJid(key.remoteJidAlt) : null;
      const alternateDirectory = alternateId ? slot.retryDb?.prepare('SELECT name FROM history_contacts WHERE id=?').get(alternateId) : null;
      const contactName = directory?.name || alternateDirectory?.name;
      const phone = group ? null : phoneFromJid(externalId) || phoneFromJid(key.remoteJidAlt) || directory?.phone;
      // A sent-device echo's pushName can be the manager's own name, not the
      // recipient. Use the phone-provided contact directory for that case.
      const name = group ? slot.retryDb?.prepare('SELECT subject FROM history_groups WHERE id=?').get(externalId)?.subject || 'Grupo WhatsApp' : key.fromMe ? contactName : message.pushName || contactName;
      const senderId = group ? normalizedUserJid(key.participant) || normalizedUserJid(message.participant) || (key.fromMe ? normalizedUserJid(socket.user?.id) : null) : key.fromMe ? normalizedUserJid(socket.user?.id) : normalizedUserJid(externalId);
      const senderDirectory = senderId ? slot.retryDb?.prepare('SELECT name FROM history_contacts WHERE id=?').get(senderId) : null;
      const senderName = senderId ? displayName(key.fromMe ? socket.user?.name || senderDirectory?.name : message.pushName || senderDirectory?.name || (!group ? contactName : null)) : null;
      await handlers.onMessage({
        channelId: slot.id, providerId: key.id, externalId,
        ...(group ? { phone: null } : phone ? { phone } : {}), ...(name ? { name: String(name).slice(0, 160) } : {}),
        chatType: group ? 'group' : 'direct', senderId, senderName,
        direction: key.fromMe ? 'out' : 'in', type: group && content.viewOnce ? 'unsupported' : content.type, text: content.text, ...attachment,
        timestamp: messageTime(message.messageTimestamp), status: key.fromMe ? 'sent' : 'received',
        ...(content.viewOnce?{mediaViewOnce:true}:{}),
        ...(historical ? { historical: true } : {}),
      });
      processed++;
      if (attachment.media && slot.retryDb) {
        slot.retryDb.prepare('INSERT OR REPLACE INTO completed_media(id,created_at) VALUES(?,?)').run(key.id, Date.now());
        slot.retryDb.prepare('DELETE FROM completed_media WHERE created_at < ?').run(Date.now() - WEEK);
      }
    }
    await secureFiles(slot);
    return processed;
  }
  async function secureFiles(slot) {
    for (const name of ['session.db', 'session.db-wal', 'session.db-shm', 'retry-messages.db', 'retry-messages.db-wal', 'retry-messages.db-shm']) await protectFile(join(slot.directory, name));
  }
  async function receiveMedia(slot, socket, deps, message, parsed) {
    const { type, node, viewOnce } = parsed;
    if (viewOnce) return { mediaError: 'Mídia de visualização única. Abra no WhatsApp do celular.' };
    if(type==='sticker' && (node.isLottie===true || /lottie|tgsticker|application\/was/i.test(node.mimetype || '')))return{mediaError:'Figurinha em formato Lottie ainda não pode ser exibida aqui. Abra no WhatsApp do celular.'};
    const limit = MEDIA_LIMITS[type];
    const declaredLength = typeof node.fileLength?.toNumber === 'function' ? node.fileLength.toNumber() : Number(node.fileLength || 0);
    if (Number.isFinite(declaredLength) && declaredLength > limit) return { mediaError: `Arquivo maior que o limite de ${limit / MIB} MiB para este tipo de mídia.` };
    let mime;
    try { mime = mimeType(node.mimetype, type, { receiving: true }); } catch (error) { return { mediaError: error.message }; }
    const controller = new AbortController();
    const timeoutMs = Math.max(10, Math.min(Number(mediaDownloadTimeoutMs) || 30_000, 30_000));
    let stream, timer, expired = false;
    const download = socket.downloadMediaMessage?.bind(socket) || deps.downloadMediaMessage;
    if (!download) return { mediaError: 'O servidor não oferece download deste arquivo. Abra no WhatsApp do celular.' };
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        expired = true;
        const error = mediaFailure('WHATSAPP_MEDIA_TIMEOUT', 'O download não terminou a tempo. Abra o arquivo no WhatsApp do celular.');
        controller.abort(error);
        stream?.destroy?.(error);
        reject(error);
      }, timeoutMs);
    });
    const work = (async () => {
      // The SDK downloader does not unwrap lottieStickerMessage. Pass the
      // already selected media node; keys and reupload stay with Baileys.
      const selected=type==='sticker'?{...message,message:{stickerMessage:node}}:message;
      stream = await download(selected, 'stream', { options: { signal: controller.signal } }, {
        logger: quiet,
        reuploadRequest: async original => {
          if (expired || controller.signal.aborted) throw new Error('download cancelled');
          if (!socket.updateMediaMessage) throw new Error('reupload unavailable');
          return socket.updateMediaMessage(original);
        },
      });
      if (expired) { stream?.destroy?.(); throw new Error('download expired'); }
      const chunks = [];
      let total = 0;
      for await (const chunk of stream) {
        if (expired) throw new Error('download expired');
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += bytes.length;
        if (total > limit) {
          const error = mediaFailure('WHATSAPP_MEDIA_TOO_LARGE', `Arquivo maior que o limite de ${limit / MIB} MiB para este tipo de mídia.`);
          controller.abort(error);
          stream.destroy?.(error);
          throw error;
        }
        chunks.push(bytes);
      }
      if (!total) throw new Error('empty media');
      // The library verifies the full decrypted stream at its natural end. Do
      // not publish partially downloaded bytes or a range download.
      const seconds = Number(node.seconds);
      return { buffer: Buffer.concat(chunks, total), mimeType: mime, fileName: fileName(node.fileName, type, mime),
        ...(Number.isFinite(seconds) && seconds >= 0 && seconds <= 86400 ? { seconds } : {}),
        ...(type === 'audio' ? { ptt: node.ptt === true } : {}),
      };
    })();
    try { return { media: await Promise.race([work, deadline]) }; }
    catch (error) {
      controller.abort();
      stream?.destroy?.();
      return { mediaError: ['WHATSAPP_MEDIA_TOO_LARGE', 'WHATSAPP_MEDIA_TIMEOUT'].includes(error.code) ? error.message : 'Não foi possível baixar o arquivo. Abra no WhatsApp do celular.' };
    } finally { clearTimeout(timer); }
  }
  async function saveReplay(slot, deps, id, content) {
    const replay = replayContent(content, deps.normalizeMessageContent);
    if (!replay || !slot.retryDb) return;
    const encoded = JSON.stringify(replay, deps.BufferJSON?.replacer);
    if (Buffer.byteLength(encoded) > 256 * 1024) return;
    slot.retryDb.prepare('INSERT OR REPLACE INTO outgoing (id, content, created_at) VALUES (?, ?, ?)').run(id, encoded, Date.now());
    slot.retryDb.prepare('DELETE FROM outgoing WHERE created_at < ?').run(Date.now() - WEEK);
    await secureFiles(slot);
  }
  async function retire(slot, { logout = false, erase = false, preservePairingMethod = false } = {}) {
    slot.stopping = true;
    slot.generation++;
    const method = preservePairingMethod ? slot.pairingMethod : undefined;
    clearPairing(slot);
    slot.pairingMethod = method;
    slot.qrRevision++;
    slot.qrDataUrl = undefined;
    const socket = slot.socket;
    slot.socket = null;
    for (const [name, listener] of slot.listeners) socket?.ev?.off?.(name, listener);
    slot.listeners = [];
    if (socket) {
      if (logout) { try { await socket.logout?.('Desconectado pelo usuário do CRM'); } catch {} }
      try {
        if (socket.destroy) await socket.destroy();
        else socket.end?.(new Error('CRM shutdown'));
      } catch {}
    }
    let saveError;
    try { await slot.auth?.saveCreds?.(); } catch (error) { saveError = error; }
    finally {
      slot.auth?.close?.(); slot.auth = null;
      slot.retryDb?.close(); slot.retryDb = null;
      if (erase && slot.directory) await rm(slot.directory, { recursive: true, force: true });
      slot.stopping = false;
    }
    if (saveError && !erase) throw saveError;
  }

  async function start(slot, { phone } = {}) {
    if (closed) throw failure('WHATSAPP_CLOSED', 'O serviço está encerrando.');
    await slot.queue.catch(() => {});
    await retire(slot);
    const generation = slot.generation;
    slot.directory = join(root, slot.id);
    await privateDirectory(root);
    await privateDirectory(slot.directory);
    for (const name of ['session.db', 'retry-messages.db']) await protectFile(join(slot.directory, name));
    await status(slot, 'connecting');
    const deps = await (runtimePromise ||= Promise.resolve(runtime || defaultRuntime()));
    if (!current(slot, generation)) return;
    const sessionPath = join(slot.directory, 'session.db');
    const existingSession = await present(sessionPath);
    slot.auth = await deps.useSqliteAuthState({ dbPath: sessionPath, driver: 'node:sqlite' });
    if (!current(slot, generation)) { slot.auth.close?.(); slot.auth = null; return; }
    if (existingSession && !linkedCredentials(slot.auth.state.creds)) {
      // A new explicit attempt replaces only unlinked provider credentials.
      // Conversation anchors and media references in retry-messages.db survive.
      slot.auth.close?.(); slot.auth = null;
      for (const name of ['session.db', 'session.db-wal', 'session.db-shm']) {
        const path = join(slot.directory, name);
        await protectFile(path);
        await rm(path, { force: true });
      }
      slot.auth = await deps.useSqliteAuthState({ dbPath: sessionPath, driver: 'node:sqlite' });
      if (!current(slot, generation)) { slot.auth.close?.(); slot.auth = null; return; }
    }
    if (!linkedCredentials(slot.auth.state.creds)) {
      slot.displayPhone = undefined;
      if (phone) { slot.pairingMethod = 'number'; slot.pairingPhone = phone; }
    }
    slot.retryDb = new DatabaseSync(join(slot.directory, 'retry-messages.db'));
    slot.retryDb.exec(`PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS outgoing (id TEXT PRIMARY KEY, content TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS completed_media (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS incoming_media (id TEXT PRIMARY KEY, message TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS history_anchors (remote_id TEXT PRIMARY KEY, provider_id TEXT NOT NULL, timestamp TEXT NOT NULL, from_me INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS history_contacts (id TEXT PRIMARY KEY, name TEXT, phone TEXT);
      CREATE TABLE IF NOT EXISTS history_groups (id TEXT PRIMARY KEY, subject TEXT, updated_at INTEGER NOT NULL DEFAULT 0)`);
    if (!slot.retryDb.prepare('PRAGMA table_info(history_anchors)').all().some(column => column.name === 'participant')) slot.retryDb.exec('ALTER TABLE history_anchors ADD COLUMN participant TEXT');
    slot.retryDb.prepare('DELETE FROM outgoing WHERE created_at < ?').run(Date.now() - WEEK);
    slot.retryDb.prepare('DELETE FROM completed_media WHERE created_at < ?').run(Date.now() - WEEK);
    await secureFiles(slot);
    const reconnect = context => {
      if (!current(slot, generation) || context.initiatedBy === 'local' || STOP_CODES.has(context.statusCode)) return false;
      const retry = context.attempt <= maxReconnectAttempts && (context.statusCode === 515 || context.isLoggedIn);
      if (!retry) {
        enqueue(slot, generation, () => status(slot, 'error', 'A conexão foi interrompida. Clique em conectar para tentar novamente.'));
        return false;
      }
      return context.statusCode === 515 ? 0 : Math.min(30_000, 1000 * 2 ** Math.max(0, context.attempt - 1));
    };
    const socket = deps.makeWASocket({
      auth: { creds: slot.auth.state.creds, keys: deps.makeCacheableSignalKeyStore(slot.auth.state.keys, quiet) },
      logger: quiet,
      autoConnect: false,
      reconnect,
      ...((!linkedCredentials(slot.auth.state.creds) && deps.desktopBrowser) || deps.browser ? { browser: !linkedCredentials(slot.auth.state.creds) && deps.desktopBrowser ? deps.desktopBrowser : deps.browser } : {}),
      markOnlineOnConnect: false,
      syncFullHistory: true,
      autoImportGroupHistory: true,
      shouldSyncHistoryMessage: () => true,
      shouldIgnoreJid: jid => !normalizedJid(jid),
      getMessage: async key => {
        if (getMessage) {
          const stored = await getMessage(slot.id, key.id);
          if (stored) return stored;
        }
        const saved = slot.retryDb?.prepare('SELECT content FROM outgoing WHERE id = ?').get(key.id || '');
        return saved ? JSON.parse(saved.content, deps.BufferJSON?.reviver || bufferReviver) : undefined;
      },
    });
    slot.socket = socket;
    const listen = (name, listener) => { slot.listeners.push([name, listener]); socket.ev.on(name, listener); };
    listen('creds.update', () => enqueue(slot, generation, async () => {
      await slot.auth.saveCreds(); await secureFiles(slot);
      if (slot.pairingMethod === 'number' && linkedCredentials(slot.auth.state.creds)) {
        clearPairing(slot);
        if (slot.status !== 'connected') await status(slot, 'connecting');
      }
    }));
    listen('connection.update', update => enqueue(slot, generation, async () => {
      if (update.passkeyRequired) {
        await status(slot, 'error', 'Este número exige confirmação com passkey. A biblioteca de conexão ainda não suporta essa etapa.');
        await socket.disconnect?.();
        return;
      }
      if (update.qr) {
        if (slot.pairingMethod === 'number') requestNumberPairing(slot, socket, generation);
        else {
          const revision = ++slot.qrRevision;
          const data = await deps.toDataURL(update.qr, { type: 'image/png', errorCorrectionLevel: 'M', margin: 2, width: 320 });
          if (!current(slot, generation) || revision !== slot.qrRevision) return;
          slot.qrDataUrl = data;
          await status(slot, 'qr');
        }
      }
      if (update.connection === 'connecting' && !['qr', 'pairing'].includes(slot.status)) await status(slot, 'connecting');
      if (update.connection === 'open') {
        slot.displayPhone = phoneFromJid(socket.user?.id);
        await slot.auth.saveCreds();
        await secureFiles(slot);
        await status(slot, 'connected');
        if (slot.restoreHistoryPending && syncHistoryOnRestore) {
          slot.restoreHistoryPending = false;
          Promise.resolve().then(() => current(slot, generation) ? syncHistory(slot.id) : undefined).catch(async () => {
            if (current(slot, generation)) await historyStatus(slot, { status: 'error', error: 'Não foi possível solicitar o histórico disponível ao celular.' }).catch(() => {});
          });
        }
        if (slot.restoreGroupsPending && discoverGroupsOnRestore) {
          slot.restoreGroupsPending = false;
          Promise.resolve().then(() => discoverGroups(slot, socket, generation)).catch(() => {});
        }
      }
      if (update.connection === 'close') {
        const code = Number(update.lastDisconnect?.error?.output?.statusCode || update.lastDisconnect?.error?.statusCode || 0);
        if (slot.pairingMethod === 'number' && !registered(slot)) {
          failPairing(slot, generation, slot.pairingRevision, 'WHATSAPP_PAIRING_FAILED');
          return;
        }
        if (code === 401) {
          await retire(slot, { erase: true });
          slot.displayPhone = undefined;
          await status(slot, 'disconnected', 'O dispositivo foi desvinculado. Gere um novo QR Code.');
        } else if ([403, 411, 440].includes(code)) {
          await status(slot, 'error', code === 440 ? 'A sessão foi aberta em outro servidor. Mantenha apenas uma instância do CRM.' : 'O WhatsApp recusou esta sessão. Confira os dispositivos conectados no celular.');
        } else if (slot.status !== 'error') {
          // Baileys owns bounded backoff through the reconnect callback above.
          await status(slot, 'connecting');
        }
      }
    }));
    listen('messages.upsert', event => enqueue(slot, generation, async () => {
      if (!['notify', 'append'].includes(event.type)) return;
      await processMessages(slot, socket, deps, event.messages, event.type === 'append', generation);
      // Baileys emits delivery receipts during decryption. The application never
      // sends read receipts automatically and never claims a durable pre-ACK.
    }));
    listen('messages.reaction',updates=>enqueue(slot,generation,async()=>{
      for(const update of Array.isArray(updates)?updates:[])await emitReaction(slot,socket,update?.key,update?.reaction,generation);
    }));
    for (const eventName of ['groups.upsert', 'groups.update']) listen(eventName, groups => enqueue(slot, generation, async () => {
      for (const group of groups || []) if (GROUP_JID.test(group?.id || '')) await rememberGroup(slot, group.id, group.subject);
      await secureFiles(slot);
    }));
    for (const eventName of ['chats.upsert', 'chats.update']) listen(eventName, chats => enqueue(slot, generation, async () => {
      for (const chat of chats || []) await rememberChat(slot, chat);
      await secureFiles(slot);
    }));
    for (const eventName of ['contacts.upsert', 'contacts.update']) listen(eventName, contacts => enqueue(slot, generation, async () => {
      for (const contact of contacts || []) await rememberChat(slot, contact, { publish: false });
      await secureFiles(slot);
    }));
    listen('messaging-history.set', event => {
      // Yield between small batches so new messages and connection updates can
      // interleave with a large phone-provided history chunk.
      slot.historyQueue = slot.historyQueue.then(async () => {
        if (!current(slot, generation)) return;
        await enqueue(slot, generation, async () => {
          for (const contact of event.contacts || []) await rememberChat(slot, contact, { publish: false });
          for (const chat of event.chats || []) await rememberChat(slot, chat);
          for (const mapping of event.lidPnMappings || []) {
            const id = normalizedUserJid(mapping.lid), phone = phoneFromJid(mapping.pn);
            if (id && phone) slot.retryDb.prepare('INSERT INTO history_contacts(id,phone) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET phone=excluded.phone').run(id, phone);
          }
          await historyStatus(slot, { status: 'syncing', ...(Number.isFinite(event.progress) ? { progress: event.progress } : {}), ...(event.peerDataRequestSessionId ? { requestId: event.peerDataRequestSessionId } : {}) });
        });
        const messages = [...(event.messages || [])].sort((a, b) => Number(a.messageTimestamp || 0) - Number(b.messageTimestamp || 0));
        for (let offset = 0; offset < messages.length; offset += 50) {
          if (!current(slot, generation) || slot.status === 'error') return;
          await enqueue(slot, generation, async () => {
            const processed = await processMessages(slot, socket, deps, messages.slice(offset, offset + 50), true, generation);
            await historyStatus(slot, { received: slot.history.received + processed, ...(processed ? { lastReceivedAt: new Date().toISOString() } : {}) });
          });
          await new Promise(resolve => setImmediate(resolve));
        }
        if (current(slot, generation)) await enqueue(slot, generation, () => historyStatus(slot, { status: event.progress === 100 ? 'complete' : 'partial' }));
      }).catch(async () => { if (current(slot, generation)) await historyStatus(slot, { status: 'error', error: 'Não foi possível importar este lote do histórico.' }).catch(() => {}); });
    });
    listen('messaging-history.status', event => enqueue(slot, generation, () => historyStatus(slot, {
      phaseStatus: event.status,
      ...(event.status === 'paused' ? { status: 'paused' } : {}),
    })));
    listen('messages.update', updates => enqueue(slot, generation, async () => {
      if (!handlers.onStatus) return;
      for (const { key = {}, update = {} } of updates || []) {
        if (!key.fromMe || !normalizedJid(key.remoteJid) || !key.id) continue;
        const statusName = ({ 0: 'failed', 2: 'sent', 3: 'delivered', 4: 'read', 5: 'read' })[update.status];
        if (statusName) await handlers.onStatus({ channelId: slot.id, providerId: key.id, status: statusName, timestamp: new Date().toISOString() });
      }
    }));
    listen('message-receipt.update', updates => enqueue(slot, generation, async () => {
      if (!handlers.onStatus) return;
      for (const { key = {}, receipt = {} } of updates || []) {
        if (!key.fromMe || !normalizedJid(key.remoteJid) || !key.id) continue;
        // A group member's receipt is not an aggregate read/delivered status for
        // the whole group. Only the provider's messages.update can advance it.
        if (GROUP_JID.test(key.remoteJid)) continue;
        const receiptTime = receipt.readTimestamp || receipt.playedTimestamp || receipt.receiptTimestamp;
        const statusName = receipt.readTimestamp || receipt.playedTimestamp ? 'read' : receipt.receiptTimestamp ? 'delivered' : null;
        if (statusName) await handlers.onStatus({ channelId: slot.id, providerId: key.id, status: statusName, timestamp: messageTime(receiptTime) });
      }
    }));
    if (slot.pairingMethod === 'number') {
      const revision = slot.pairingRevision;
      slot.pairingReadyTimer = setTimeout(() => failPairing(slot, generation, revision, 'WHATSAPP_PAIRING_TIMEOUT'), Math.max(10, Math.min(Number(pairingRequestTimeoutMs) || 15_000, 15_000)));
      slot.pairingReadyTimer.unref?.();
    }
    // Never await the scan in the HTTP request. The UI polls getStatus().
    Promise.resolve().then(() => socket.connect()).catch(async () => {
      if (current(slot, generation) && slot.status !== 'connected' && slot.status !== 'error' && slot.status !== 'disconnected') {
        if (slot.pairingMethod === 'number') {
          failPairing(slot, generation, slot.pairingRevision, 'WHATSAPP_PAIRING_UNAVAILABLE');
          return;
        }
        await status(slot, 'error', 'A conexão não foi concluída. Clique em conectar para gerar um novo QR Code.').catch(() => {});
      }
    });
  }

  async function beginStart(slot, options) {
    slot.startPromise = start(slot, options).catch(async error => {
      await retire(slot).catch(() => {});
      if (options?.phone) {
        slot.pairingMethod = 'number';
        await status(slot, 'error', PAIRING_ERRORS.WHATSAPP_PAIRING_UNAVAILABLE, 'WHATSAPP_PAIRING_UNAVAILABLE').catch(() => {});
        throw failure('WHATSAPP_PAIRING_UNAVAILABLE', PAIRING_ERRORS.WHATSAPP_PAIRING_UNAVAILABLE);
      }
      await status(slot, 'error', error.code === 'WHATSAPP_VERSION' ? error.message : 'Não foi possível iniciar a conexão. Verifique a configuração do servidor.').catch(() => {});
      throw failure(error.code || 'WHATSAPP_START_FAILED', slot.error);
    }).finally(() => { slot.startPromise = null; });
    await slot.startPromise;
    return getStatus(slot.id);
  }
  async function connect(id) {
    const slot = getSlot(id);
    return operate(slot, async () => {
      if (slot.socket && ['connecting', 'qr', 'connected'].includes(slot.status) && (slot.pairingMethod !== 'number' || registered(slot))) return getStatus(id);
      return beginStart(slot);
    });
  }
  async function pairByNumber(id, value) {
    const phone = pairingPhone(value);
    const slot = getSlot(id);
    return operate(slot, async () => {
      if (closed) throw failure('WHATSAPP_PAIRING_UNAVAILABLE', PAIRING_ERRORS.WHATSAPP_PAIRING_UNAVAILABLE);
      if (slot.socket && registered(slot)) return getStatus(id);
      if (slot.socket && slot.pairingMethod === 'number' && ['connecting', 'pairing'].includes(slot.status)) {
        if (slot.pairingPhone === phone && (!slot.pairingExpiresAt || Date.parse(slot.pairingExpiresAt) > Date.now())) return getStatus(id);
        if (slot.pairingRequested && !slot.pairingCode) throw failure('WHATSAPP_PAIRING_BUSY', 'Já existe uma solicitação de código em andamento. Aguarde ou use o QR Code.');
      }
      const now = Date.now();
      const windowMs = Math.max(10, Math.min(Number(pairingRateWindowMs) || 15 * 60_000, 15 * 60_000));
      const cooldown = Math.max(0, Math.min(Number(pairingCooldownMs) || 0, 30_000));
      slot.pairingAttempts = slot.pairingAttempts.filter(at => at > now - windowMs);
      if (slot.pairingAttempts.length >= 5 || (slot.pairingAttempts.length && now - slot.pairingAttempts.at(-1) < cooldown)) throw failure('WHATSAPP_PAIRING_RATE_LIMIT', 'Aguarde antes de solicitar outro código de pareamento.');
      slot.pairingAttempts.push(now);
      return beginStart(slot, { phone });
    });
  }
  async function disconnect(id) {
    const slot = getSlot(id);
    return operate(slot, async () => {
      await slot.queue.catch(() => {});
      await retire(slot, { logout: true, erase: true });
      slot.displayPhone = undefined;
      await status(slot, 'disconnected');
      return getStatus(id);
    });
  }
  async function sendText(id, to, text) {
    const slot = getSlot(id);
    if (slot.status !== 'connected' || !slot.socket) throw failure('WHATSAPP_NOT_CONNECTED', 'Conecte o WhatsApp pelo QR Code antes de enviar.');
    const jid = targetJid(to);
    if (typeof text !== 'string' || !text.trim() || text.length > 4096) throw failure('WHATSAPP_INVALID_MESSAGE', 'A mensagem deve ter entre 1 e 4096 caracteres.');
    return sendContent(slot, jid, { text }, { conversation: text });
  }
  async function sendContent(slot, jid, content, fallbackReplay) {
    const socket = slot.socket;
    const generation = slot.generation;
    let timer;
    try {
      const sent = await Promise.race([
        socket.sendMessage(jid, content, { mediaUploadTimeoutMs: Math.min(sendTimeoutMs, 30_000) }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('send timeout')), sendTimeoutMs); }),
      ]);
      if (!sent?.key?.id) throw new Error('missing provider id');
      if (current(slot, generation) && slot.retryDb) {
        const deps = await runtimePromise;
        await saveReplay(slot, deps, sent.key.id, sent.message || fallbackReplay);
      }
      return { providerId: sent.key.id };
    } catch {
      // A failed network acknowledgement is ambiguous. Retrying here can send a
      // duplicate message; the backend records an unknown outcome for review.
      throw failure('WHATSAPP_SEND_UNCERTAIN', 'Não foi possível confirmar o envio. Confira no WhatsApp antes de tentar novamente.', true);
    } finally { clearTimeout(timer); }
  }
  async function sendMedia(id, to, media) {
    const slot = getSlot(id);
    if (slot.status !== 'connected' || !slot.socket) throw failure('WHATSAPP_NOT_CONNECTED', 'Conecte o WhatsApp pelo QR Code antes de enviar.');
    const jid = targetJid(to);
    if (!media || !Object.hasOwn(MEDIA_LIMITS, media.type) || !Buffer.isBuffer(media.buffer) || !media.buffer.length) throw mediaFailure('WHATSAPP_INVALID_MEDIA', 'Arquivo de mídia inválido.');
    if (media.buffer.length > MEDIA_LIMITS[media.type]) throw mediaFailure('WHATSAPP_MEDIA_TOO_LARGE', `O limite para este tipo de mídia é ${MEDIA_LIMITS[media.type] / MIB} MiB.`);
    const mime = mimeType(media.mimeType, media.type);
    if (media.caption !== undefined && (typeof media.caption !== 'string' || media.caption.length > 4096)) throw mediaFailure('WHATSAPP_INVALID_MEDIA', 'A legenda deve ter até 4096 caracteres.');
    if (media.caption && ['audio', 'sticker'].includes(media.type)) throw mediaFailure('WHATSAPP_INVALID_MEDIA', 'Áudio e figurinha não aceitam legenda. Envie o texto separadamente.');
    if (media.ptt !== undefined && typeof media.ptt !== 'boolean') throw mediaFailure('WHATSAPP_INVALID_MEDIA', 'Opção de mensagem de voz inválida.');
    if (media.ptt && (media.type !== 'audio' || mime !== 'audio/ogg' || media.buffer.subarray(0, 512).indexOf(Buffer.from('OpusHead')) < 0)) throw mediaFailure('WHATSAPP_INVALID_MEDIA', 'Mensagem de voz precisa ser um arquivo Ogg Opus existente. Nenhuma conversão é realizada.');
    const content = { [media.type]: media.buffer, mimetype: media.ptt ? 'audio/ogg; codecs=opus' : mime };
    if (media.caption) content.caption = media.caption;
    if (media.type === 'document') content.fileName = fileName(media.fileName, media.type, mime);
    if (media.type === 'audio') content.ptt = media.ptt === true;
    return sendContent(slot, jid, content);
  }
  async function fetchMedia(id, providerId) {
    const slot = getSlot(id);
    if (slot.status !== 'connected' || !slot.socket) throw failure('WHATSAPP_NOT_CONNECTED', 'Conecte o WhatsApp antes de carregar o arquivo.');
    if (typeof providerId !== 'string' || !providerId || providerId.length > 512) throw mediaFailure('WHATSAPP_INVALID_MEDIA', 'Identificador de arquivo inválido.');
    const row = slot.retryDb?.prepare('SELECT message FROM incoming_media WHERE id=?').get(providerId);
    if (!row) throw failure('WHATSAPP_MEDIA_NOT_FOUND', 'O CRM não recebeu a referência deste arquivo. Abra a mensagem no celular; mídias antigas sem referência não podem ser recuperadas pelo CRM.');
    const deps = await runtimePromise;
    const message = JSON.parse(row.message, deps.BufferJSON?.reviver || bufferReviver);
    const content = messageContent(message.message, deps.normalizeMessageContent);
    if (!content || !Object.hasOwn(MEDIA_LIMITS, content.type) || content.viewOnce) throw failure('WHATSAPP_MEDIA_UNAVAILABLE', 'Este arquivo não pode ser carregado pelo CRM.');
    const result = await receiveMedia(slot, slot.socket, deps, message, content);
    if (!result.media) throw failure('WHATSAPP_MEDIA_UNAVAILABLE', result.mediaError || 'Não foi possível carregar este arquivo.');
    return result.media;
  }
  async function syncHistory(id, options = {}) {
    const slot = getSlot(id);
    if (slot.status !== 'connected' || !slot.socket) throw failure('WHATSAPP_NOT_CONNECTED', 'Conecte o WhatsApp antes de solicitar o histórico.');
    if (!options || typeof options !== 'object' || Array.isArray(options)) throw failure('WHATSAPP_INVALID_HISTORY', 'Opções de histórico inválidas.');
    const count = options.count === undefined ? 50 : Number(options.count);
    if (!Number.isInteger(count) || count < 1 || count > 100) throw failure('WHATSAPP_INVALID_HISTORY', 'Solicite entre 1 e 100 mensagens por conversa.');
    const anchor = value => {
      const remoteId = normalizedJid(value.remoteId);
      const before = value.before || value;
      const timestamp = typeof before.timestamp === 'number' ? before.timestamp : Date.parse(before.timestamp);
      if (!remoteId || typeof before.providerId !== 'string' || !before.providerId || before.providerId.length > 512 || !Number.isFinite(timestamp) || timestamp <= 0) throw failure('WHATSAPP_INVALID_HISTORY', 'A conversa precisa de uma mensagem e data conhecidas para carregar mensagens anteriores.');
      const participant = GROUP_JID.test(remoteId) ? normalizedUserJid(before.participant || before.participantId || before.senderId) : null;
      return { remoteId, key: { remoteJid: remoteId, id: before.providerId, fromMe: before.fromMe === true, ...(participant ? { participant } : {}) }, timestamp };
    };
    let anchors;
    if (options.remoteId) anchors = [anchor(options)];
    else if (options.anchors !== undefined) {
      if (!Array.isArray(options.anchors) || options.anchors.length > 10) throw failure('WHATSAPP_INVALID_HISTORY', 'Solicite até 10 conversas por vez.');
      anchors = options.anchors.map(anchor);
    } else anchors = slot.retryDb.prepare('SELECT remote_id AS remoteId,provider_id AS providerId,timestamp,from_me AS fromMe,participant FROM history_anchors ORDER BY timestamp DESC LIMIT 10').all().map(value => anchor({ ...value, fromMe: Boolean(value.fromMe) }));
    const socket = slot.socket;
    const generation = slot.generation;
    const request = async action => {
      let timer;
      try { return await Promise.race([action(), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('history request timeout')), 5000); })]); }
      finally { clearTimeout(timer); }
    };
    if (!options.remoteId && !anchors.length && typeof socket.fetchRecentConversations === 'function') {
      const chatCount = Math.max(1, Math.min(Number(options.chatCount) || 10, 10));
      await historyStatus(slot, { status: 'requested', requestedAt: new Date().toISOString(), error: undefined });
      try {
        const requestId = await request(() => socket.fetchRecentConversations(chatCount, count));
        return { requested: true, status: 'requested', ...(requestId ? { requestId } : {}), message: 'Pedido enviado ao celular. O histórico disponível chegará em lotes.' };
      } catch { await historyStatus(slot, { status: 'error', error: 'Não foi possível solicitar o histórico ao celular.' }); return { requested: false, status: 'error', message: slot.history.error }; }
    }
    if (!anchors.length) {
      const message = 'Não há uma mensagem conhecida para solicitar histórico nesta sessão. O histórico completo só é oferecido pelo WhatsApp na vinculação inicial; esta conexão foi preservada.';
      await historyStatus(slot, { status: 'unavailable', error: message });
      return { requested: false, status: 'unavailable', message };
    }
    if (typeof socket.fetchMessageHistory !== 'function') throw failure('WHATSAPP_HISTORY_UNAVAILABLE', 'A biblioteca instalada não oferece histórico sob demanda.');
    await historyStatus(slot, { status: 'requested', requestedAt: new Date().toISOString(), error: undefined });
    const results = new Array(anchors.length);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(3, anchors.length) }, async () => {
      for (;;) {
        const position = next++;
        if (position >= anchors.length || !current(slot, generation)) return;
        const item = anchors[position];
        try {
          const requestId = await request(() => socket.fetchMessageHistory(count, item.key, item.timestamp));
          results[position] = { requested: true, remoteId: item.remoteId, requestId };
        } catch { results[position] = { requested: false, remoteId: item.remoteId }; }
      }
    }));
    const sent = results.filter(result => result?.requested);
    if (!sent.length) await historyStatus(slot, { status: 'error', error: 'Não foi possível solicitar o histórico. Confira se o celular está conectado à internet.' });
    return { requested: sent.length > 0, status: sent.length ? 'requested' : 'error', requests: sent.length, failed: anchors.length - sent.length,
      ...(sent.length === 1 && sent[0].requestId ? { requestId: sent[0].requestId } : {}),
      message: sent.length ? 'Pedido enviado ao celular. Somente as mensagens disponíveis serão importadas; mantenha o WhatsApp conectado à internet.' : slot.history.error };
  }
  async function restore(ids) {
    const results = [];
    for (const id of ids) {
      const key = channelKey(id);
      if (await present(join(root, key, 'session.db'))) {
        try { getSlot(key).restoreHistoryPending = true; getSlot(key).restoreGroupsPending = true; results.push({ channelId: key, ...await connect(key) }); }
        catch { results.push({ channelId: key, ...getStatus(key) }); }
      }
    }
    return results;
  }
  async function close() {
    if (closed) return;
    closed = true;
    for (const slot of channels.values()) {
      await slot.controlQueue.catch(() => {});
      if (slot.startPromise) await slot.startPromise.catch(() => {});
      await slot.queue.catch(() => {});
      await retire(slot);
      slot.status = 'disconnected';
    }
  }
  function hasMediaReference(id,providerId) {
    if(closed || typeof providerId!=='string')return false;
    try {
      const slot=channels.get(channelKey(id));
      const row=slot?.retryDb?.prepare('SELECT message FROM incoming_media WHERE id=?').get(providerId);
      if(!row)return false;
      const content=messageContent(JSON.parse(row.message).message);
      return Boolean(content?.node && !content.viewOnce && !(content.type==='sticker' && (content.node.isLottie===true || /lottie|tgsticker|application\/was/i.test(content.node.mimetype || ''))) && (typeof content.node.url==='string' && content.node.url || typeof content.node.directPath==='string' && content.node.directPath));
    } catch{return false;}
  }
  return { setHandlers, connect, pairByNumber, disconnect, getStatus, sendText, sendMedia, fetchMedia, hasMediaReference, syncHistory, restore, close };
}
