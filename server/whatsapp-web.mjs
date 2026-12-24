import { mkdir, chmod, lstat, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// No account credentials or QR strings are logged. These objects are private to
// this process; HTTP callers must authorize channel ownership before using them.
const quiet = { level: 'silent', trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {}, child() { return this; } };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const USER_JID = /^(\d{1,30})(?::\d+)?@(s\.whatsapp\.net|lid|hosted|hosted\.lid)$/;
const STOP_CODES = new Set([401, 403, 411, 440]);
const WEEK = 7 * 24 * 60 * 60 * 1000;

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
  const match = USER_JID.exec(jid);
  return match ? `${match[1]}@${match[2]}` : null;
}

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

function messageTime(value) {
  const seconds = typeof value?.toNumber === 'function' ? value.toNumber() : Number(value);
  return Number.isFinite(seconds) && seconds > 0 && seconds < 8640000000000 ? new Date(seconds * 1000).toISOString() : new Date().toISOString();
}

function textContent(content, normalize) {
  const message = normalize ? normalize(content) : content;
  const text = message?.conversation ?? message?.extendedTextMessage?.text;
  if (typeof text === 'string' && text) return { type: 'text', text };
  if (!message || !Object.keys(message).length || message.protocolMessage || message.senderKeyDistributionMessage) return null;
  const media = message.imageMessage ? 'Imagem' : message.videoMessage ? 'Vídeo' : message.audioMessage ? 'Áudio' : message.documentMessage ? 'Documento' : message.stickerMessage ? 'Figurinha' : 'Mensagem';
  return { type: 'unsupported', text: `${media} recebida no WhatsApp. Abra no celular para visualizar.` };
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
    toDataURL: qr.toDataURL || qr.default?.toDataURL,
    browser: baileys.Browsers?.ubuntu?.('BazePay CRM'),
  };
}

/**
 * One stateful adapter per process. Run a single service instance with a durable
 * WA_AUTH_DIR. Baileys owns the established WhatsApp protocol implementation.
 * `runtime` is a dependency-injection seam for network-free tests.
 */
export function createWhatsappWeb({
  authDir = process.env.WA_AUTH_DIR || resolve('work/runtime/whatsapp'),
  onMessage, onStatus, onConnection, runtime, getMessage,
  maxReconnectAttempts = 6, sendTimeoutMs = 30_000,
} = {}) {
  const root = resolve(authDir);
  const channels = new Map();
  let handlers = { onMessage, onStatus, onConnection };
  let runtimePromise;
  let closed = false;

  function setHandlers(next) { handlers = { ...handlers, ...next }; }
  function getSlot(id) {
    const key = channelKey(id);
    if (!channels.has(key)) channels.set(key, { id: key, status: 'disconnected', generation: 0, queue: Promise.resolve(), listeners: [], qrRevision: 0 });
    return channels.get(key);
  }
  function current(slot, generation) { return !closed && slot.generation === generation && !slot.stopping; }
  function getStatus(id) {
    const slot = getSlot(id);
    return {
      status: slot.status,
      ...(slot.status === 'qr' && slot.qrDataUrl ? { qrDataUrl: slot.qrDataUrl } : {}),
      ...(slot.displayPhone ? { displayPhone: slot.displayPhone } : {}),
      ...(slot.error ? { error: slot.error } : {}),
    };
  }
  async function status(slot, value, error) {
    slot.status = value;
    slot.error = error;
    if (value !== 'qr') { slot.qrDataUrl = undefined; slot.qrRevision++; }
    // Connection callbacks receive a public snapshot, never a QR credential.
    if (handlers.onConnection) await handlers.onConnection(slot.id, { status: value, displayPhone: slot.displayPhone, error });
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
  }
  async function secureFiles(slot) {
    for (const name of ['session.db', 'session.db-wal', 'session.db-shm', 'retry-messages.db', 'retry-messages.db-wal', 'retry-messages.db-shm']) await protectFile(join(slot.directory, name));
  }
  async function retire(slot, { logout = false, erase = false } = {}) {
    slot.stopping = true;
    slot.generation++;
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

  async function start(slot) {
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
    slot.auth = await deps.useSqliteAuthState({ dbPath: join(slot.directory, 'session.db'), driver: 'node:sqlite' });
    if (!current(slot, generation)) { slot.auth.close?.(); slot.auth = null; return; }
    slot.retryDb = new DatabaseSync(join(slot.directory, 'retry-messages.db'));
    slot.retryDb.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; CREATE TABLE IF NOT EXISTS outgoing (id TEXT PRIMARY KEY, content TEXT NOT NULL, created_at INTEGER NOT NULL)');
    slot.retryDb.prepare('DELETE FROM outgoing WHERE created_at < ?').run(Date.now() - WEEK);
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
      ...(deps.browser ? { browser: deps.browser } : {}),
      markOnlineOnConnect: false,
      syncFullHistory: false,
      shouldSyncHistoryMessage: () => false,
      shouldIgnoreJid: jid => !normalizedJid(jid),
      getMessage: async key => {
        if (getMessage) {
          const stored = await getMessage(slot.id, key.id);
          if (stored) return stored;
        }
        const saved = slot.retryDb?.prepare('SELECT content FROM outgoing WHERE id = ?').get(key.id || '');
        return saved ? JSON.parse(saved.content) : undefined;
      },
    });
    slot.socket = socket;
    const listen = (name, listener) => { slot.listeners.push([name, listener]); socket.ev.on(name, listener); };
    listen('creds.update', () => enqueue(slot, generation, async () => { await slot.auth.saveCreds(); await secureFiles(slot); }));
    listen('connection.update', update => enqueue(slot, generation, async () => {
      if (update.passkeyRequired) {
        await status(slot, 'error', 'Este número exige confirmação com passkey. A biblioteca de conexão ainda não suporta essa etapa.');
        await socket.disconnect?.();
        return;
      }
      if (update.qr) {
        const revision = ++slot.qrRevision;
        const data = await deps.toDataURL(update.qr, { type: 'image/png', errorCorrectionLevel: 'M', margin: 2, width: 320 });
        if (!current(slot, generation) || revision !== slot.qrRevision) return;
        slot.qrDataUrl = data;
        await status(slot, 'qr');
      }
      if (update.connection === 'connecting' && slot.status !== 'qr') await status(slot, 'connecting');
      if (update.connection === 'open') {
        slot.displayPhone = phoneFromJid(socket.user?.id);
        await slot.auth.saveCreds();
        await secureFiles(slot);
        await status(slot, 'connected');
      }
      if (update.connection === 'close') {
        const code = Number(update.lastDisconnect?.error?.output?.statusCode || update.lastDisconnect?.error?.statusCode || 0);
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
      if (event.type !== 'notify' || !handlers.onMessage) return;
      for (const message of event.messages || []) {
        const key = message.key || {};
        const externalId = normalizedJid(key.remoteJid);
        if (!externalId || !key.id || !message.message) continue;
        const content = textContent(message.message, deps.normalizeMessageContent);
        if (!content) continue;
        const phone = phoneFromJid(externalId) || phoneFromJid(key.remoteJidAlt);
        await handlers.onMessage({
          channelId: slot.id, providerId: key.id, externalId,
          ...(phone ? { phone } : {}), ...(message.pushName ? { name: String(message.pushName).slice(0, 160) } : {}),
          direction: key.fromMe ? 'out' : 'in', ...content,
          timestamp: messageTime(message.messageTimestamp), status: key.fromMe ? 'sent' : 'received',
        });
      }
      // Baileys emits delivery receipts during decryption. The application never
      // sends read receipts automatically and never claims a durable pre-ACK.
    }));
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
        const receiptTime = receipt.readTimestamp || receipt.playedTimestamp || receipt.receiptTimestamp;
        const statusName = receipt.readTimestamp || receipt.playedTimestamp ? 'read' : receipt.receiptTimestamp ? 'delivered' : null;
        if (statusName) await handlers.onStatus({ channelId: slot.id, providerId: key.id, status: statusName, timestamp: messageTime(receiptTime) });
      }
    }));
    // Never await the scan in the HTTP request. The UI polls getStatus().
    Promise.resolve().then(() => socket.connect()).catch(async () => {
      if (current(slot, generation) && slot.status !== 'connected' && slot.status !== 'error' && slot.status !== 'disconnected') {
        await status(slot, 'error', 'A conexão não foi concluída. Clique em conectar para gerar um novo QR Code.').catch(() => {});
      }
    });
  }

  async function connect(id) {
    const slot = getSlot(id);
    if (slot.startPromise) { await slot.startPromise; return getStatus(id); }
    if (slot.socket && ['connecting', 'qr', 'connected'].includes(slot.status)) return getStatus(id);
    slot.startPromise = start(slot).catch(async error => {
      await retire(slot).catch(() => {});
      await status(slot, 'error', error.code === 'WHATSAPP_VERSION' ? error.message : 'Não foi possível iniciar a conexão. Verifique a configuração do servidor.').catch(() => {});
      throw failure(error.code || 'WHATSAPP_START_FAILED', slot.error);
    }).finally(() => { slot.startPromise = null; });
    await slot.startPromise;
    return getStatus(id);
  }
  async function disconnect(id) {
    const slot = getSlot(id);
    if (slot.startPromise) await slot.startPromise.catch(() => {});
    await slot.queue.catch(() => {});
    await retire(slot, { logout: true, erase: true });
    slot.displayPhone = undefined;
    await status(slot, 'disconnected');
    return getStatus(id);
  }
  async function sendText(id, to, text) {
    const slot = getSlot(id);
    if (slot.status !== 'connected' || !slot.socket) throw failure('WHATSAPP_NOT_CONNECTED', 'Conecte o WhatsApp pelo QR Code antes de enviar.');
    const jid = targetJid(to);
    if (typeof text !== 'string' || !text.trim() || text.length > 4096) throw failure('WHATSAPP_INVALID_MESSAGE', 'A mensagem deve ter entre 1 e 4096 caracteres.');
    const socket = slot.socket;
    const generation = slot.generation;
    let timer;
    try {
      const sent = await Promise.race([
        socket.sendMessage(jid, { text }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('send timeout')), sendTimeoutMs); }),
      ]);
      if (!sent?.key?.id) throw new Error('missing provider id');
      if (current(slot, generation) && slot.retryDb) {
        slot.retryDb.prepare('INSERT OR REPLACE INTO outgoing (id, content, created_at) VALUES (?, ?, ?)').run(sent.key.id, JSON.stringify({ conversation: text }), Date.now());
        slot.retryDb.prepare('DELETE FROM outgoing WHERE created_at < ?').run(Date.now() - WEEK);
        await secureFiles(slot);
      }
      return { providerId: sent.key.id };
    } catch {
      // A failed network acknowledgement is ambiguous. Retrying here can send a
      // duplicate message; the backend records an unknown outcome for review.
      throw failure('WHATSAPP_SEND_UNCERTAIN', 'Não foi possível confirmar o envio. Confira no WhatsApp antes de tentar novamente.', true);
    } finally { clearTimeout(timer); }
  }
  async function restore(ids) {
    const results = [];
    for (const id of ids) {
      const key = channelKey(id);
      if (await present(join(root, key, 'session.db'))) {
        try { results.push({ channelId: key, ...await connect(key) }); }
        catch { results.push({ channelId: key, ...getStatus(key) }); }
      }
    }
    return results;
  }
  async function close() {
    if (closed) return;
    closed = true;
    for (const slot of channels.values()) {
      if (slot.startPromise) await slot.startPromise.catch(() => {});
      await slot.queue.catch(() => {});
      await retire(slot);
      slot.status = 'disconnected';
    }
  }
  return { setHandlers, connect, disconnect, getStatus, sendText, restore, close };
}
