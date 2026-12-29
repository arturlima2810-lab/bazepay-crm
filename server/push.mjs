import * as webpush from 'web-push';
import { Agent } from 'node:https';
import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { constants, mkdirSync, lstatSync, openSync, closeSync, fstatSync, readFileSync, writeFileSync, fchmodSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { randomUUID, createECDH } from 'node:crypto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const iso = () => new Date().toISOString();
export class PushError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code; } }
function reject(status, code, message) { throw new PushError(status, code, message); }
export function validDeviceId(value) { if (typeof value !== 'string' || !UUID.test(value)) reject(400, 'INVALID_PUSH_DEVICE', 'Aparelho de notificações inválido.'); return value.toLowerCase(); }
export function validatePushEndpoint(endpoint) {
  if (typeof endpoint !== 'string' || endpoint.length > 4096 || !/^https:\/\//i.test(endpoint)) reject(400, 'INVALID_PUSH_SUBSCRIPTION', 'Serviço de notificações não permitido.');
  let url; try { url = new URL(endpoint); } catch { reject(400, 'INVALID_PUSH_SUBSCRIPTION', 'Serviço de notificações não permitido.'); }
  const authority = /^https:\/\/([^/?#]+)/i.exec(endpoint)?.[1] || '';
  const host = url.hostname.toLowerCase();
  const provider = host === 'fcm.googleapis.com' || host === 'updates.push.services.mozilla.com' || host.endsWith('.push.apple.com') || host.endsWith('.notify.windows.com');
  if (url.protocol !== 'https:' || !provider || url.username || url.password || url.port || authority.includes(':') || url.hash || isIP(host) || url.pathname === '/' && !url.search) reject(400, 'INVALID_PUSH_SUBSCRIPTION', 'Serviço de notificações não permitido.');
  return url.href;
}
export function isPublicPushAddress(address) {
  if (isIP(address) === 6) return /^[23][0-9a-f]{0,3}:/i.test(address) && !/^2001:db8:/i.test(address);
  if (isIP(address) !== 4) return false;
  const [a,b,c] = address.split('.').map(Number);
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || b === 0 || (b === 2) || (b === 88 && c === 99))) || (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) || (a === 203 && b === 0 && c === 113));
}
export function createPublicPushAgent(resolveAddresses = dnsLookup) {
  return new Agent({ keepAlive: false, lookup(hostname, options, callback) {
    let timer;
    const deadline = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('PUSH_DNS_TIMEOUT')), 3000); timer.unref(); });
    Promise.race([resolveAddresses(hostname, { all: true, verbatim: true }), deadline]).then(addresses => {
      if (!addresses.length || addresses.some(item => !isPublicPushAddress(item.address))) throw new Error('PUSH_DNS_REJECTED');
      if (options?.all) callback(null, addresses); else callback(null, addresses[0].address, addresses[0].family);
    }).catch(error => callback(error)).finally(() => clearTimeout(timer));
  } });
}
function validKey(value, size) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+={0,2}$/.test(value)) return false;
  const bytes = Buffer.from(value, 'base64url');
  return bytes.length === size && bytes.toString('base64url') === value.replace(/=+$/, '') && (size !== 65 || bytes[0] === 4);
}
function validVapidPair(keys) {
  if (!validKey(keys?.publicKey, 65) || !validKey(keys?.privateKey, 32)) return false;
  try { const curve = createECDH('prime256v1'); curve.setPrivateKey(Buffer.from(keys.privateKey, 'base64url')); return curve.getPublicKey().equals(Buffer.from(keys.publicKey, 'base64url')); } catch { return false; }
}
function readKeys(path) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    const stat = fstatSync(fd); if (!stat.isFile() || stat.size > 4096) throw new Error('INVALID_VAPID_FILE');
    fchmodSync(fd, 0o600);
    const keys = JSON.parse(readFileSync(fd, 'utf8'));
    if (!validVapidPair(keys)) throw new Error('INVALID_VAPID_KEYS');
    return keys;
  } finally { if (fd !== undefined) closeSync(fd); }
}
export function loadVapidKeys({ dbPath, env = {} }) {
  if (env.VAPID_PUBLIC_KEY || env.VAPID_PRIVATE_KEY) {
    if (!validVapidPair({ publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY })) throw new Error('INVALID_VAPID_KEYS');
    return { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY };
  }
  if (dbPath === ':memory:') return webpush.generateVAPIDKeys();
  const path = resolve(env.CRM_PUSH_VAPID_PATH || join(dirname(resolve(dbPath)), 'push-vapid.json'));
  const folder = dirname(path); mkdirSync(folder, { recursive: true, mode: 0o700 });
  if (lstatSync(folder).isSymbolicLink()) throw new Error('INVALID_VAPID_DIRECTORY');
  try { return readKeys(path); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const keys = webpush.generateVAPIDKeys(); let fd;
  try {
    fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    writeFileSync(fd, JSON.stringify(keys));
    return keys;
  } catch (error) { if (error.code === 'EEXIST') return readKeys(path); throw error; }
  finally { if (fd !== undefined) closeSync(fd); }
}

export function createPushManager({ conversationAccess, db, dbPath, origin, env = {}, transport }) {
  let keys = null, stopped = false, active = null, timer;
  const testTransport = typeof transport === 'function';
  const enabledByPolicy = env.CRM_PUSH_ENABLED !== 'false' && (testTransport || (dbPath !== ':memory:' && new URL(origin).protocol === 'https:'));
  if (enabledByPolicy) { try { keys = loadVapidKeys({ dbPath, env }); } catch { keys = null; } }
  if (env.NODE_ENV === 'production' && enabledByPolicy) console.info(keys ? 'CRM Web Push ready' : 'CRM Web Push unavailable');
  const agent = createPublicPushAgent();
  const send = transport || webpush.sendNotification;
  const autoStart = env.CRM_PUSH_AUTOSTART !== 'false';
  const timeout = testTransport ? Math.max(10, Number(env.CRM_PUSH_TIMEOUT_MS) || 1000) : 10000;
  db.prepare("UPDATE push_deliveries SET status=CASE WHEN attempts>=3 THEN 'failed' ELSE 'pending' END WHERE status='sending'").run();
  function config() { return { enabled: !!keys && !stopped, publicKey: keys?.publicKey || null }; }
  function requireEnabled() { if (!keys || stopped) reject(503, 'PUSH_UNAVAILABLE', 'Notificações indisponíveis neste momento.'); }
  function status(userId, deviceId, browserSubscription = undefined, sessionHash = undefined) {
    deviceId = validDeviceId(deviceId);
    const sub = db.prepare('SELECT * FROM push_subscriptions WHERE user_id=? AND device_id=? AND (expiration_time IS NULL OR expiration_time>?)').get(userId, deviceId, Date.now());
    const matches = browserSubscription === undefined || !!(browserSubscription && browserSubscription.endpoint === sub?.endpoint && browserSubscription.keys?.p256dh === sub?.p256dh && browserSubscription.keys?.auth === sub?.auth);
    if (sub && matches && browserSubscription && sessionHash) db.prepare('UPDATE push_subscriptions SET session_hash=?,updated_at=? WHERE id=? AND user_id=?').run(sessionHash, iso(), sub.id, userId);
    return { subscribed: !!sub && matches };
  }
  function subscribe({ userId, sessionHash, deviceId, subscription }) {
    requireEnabled(); deviceId = validDeviceId(deviceId);
    if (!subscription || typeof subscription !== 'object' || !validKey(subscription.keys?.p256dh, 65) || !validKey(subscription.keys?.auth, 16)) reject(400, 'INVALID_PUSH_SUBSCRIPTION', 'Assinatura de notificações inválida.');
    const endpoint = validatePushEndpoint(subscription.endpoint);
    const expiration = subscription.expirationTime ?? null;
    if (expiration !== null && (!Number.isSafeInteger(expiration) || expiration <= Date.now())) reject(400, 'PUSH_SUBSCRIPTION_EXPIRED', 'A assinatura expirou. Ative novamente as notificações.');
    const existing = db.prepare('SELECT * FROM push_subscriptions WHERE endpoint=?').get(endpoint);
    if (existing && (existing.user_id !== userId || existing.device_id !== deviceId)) reject(409, 'PUSH_DEVICE_IN_USE', 'Esta assinatura já está vinculada. Desative as notificações neste navegador e ative novamente.');
    const own = db.prepare('SELECT id FROM push_subscriptions WHERE user_id=? AND device_id=?').get(userId, deviceId);
    const at = iso();
    db.prepare('INSERT INTO push_subscriptions(id,user_id,device_id,endpoint,expiration_time,p256dh,auth,session_hash,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id,device_id) DO UPDATE SET endpoint=excluded.endpoint,expiration_time=excluded.expiration_time,p256dh=excluded.p256dh,auth=excluded.auth,session_hash=excluded.session_hash,updated_at=excluded.updated_at').run(own?.id || randomUUID(), userId, deviceId, endpoint, expiration, subscription.keys.p256dh, subscription.keys.auth, sessionHash, at, at);
    return { subscribed: true, deviceId };
  }
  function unsubscribe(userId, deviceId) { deviceId = validDeviceId(deviceId); db.prepare('DELETE FROM push_subscriptions WHERE user_id=? AND device_id=?').run(userId, deviceId); return { subscribed: false }; }
  function revokeSession(hash) { if (hash) db.prepare('DELETE FROM push_subscriptions WHERE session_hash=?').run(hash); }
  function revokeUser(id) { db.prepare('DELETE FROM push_subscriptions WHERE user_id=?').run(id); }
  function insertDelivery(sub, eventKey, conversationId, kind) {
    db.prepare("INSERT OR IGNORE INTO push_deliveries(id,subscription_id,user_id,conversation_id,event_key,kind,next_attempt_at,created_at) VALUES(?,?,?,?,?,?,?,?)").run(randomUUID(), sub.id, sub.user_id, conversationId || null, eventKey, kind, Date.now(), iso());
  }
  function enqueueMessage({ messageId, conversationId, userId, eventKey=messageId }) {
    if (!keys || stopped) return;
    const subscriptions = db.prepare("SELECT push_subscriptions.* FROM push_subscriptions JOIN users ON users.id=push_subscriptions.user_id WHERE users.active=1 AND users.approval_status='approved' AND users.id=? AND (expiration_time IS NULL OR expiration_time>?)").all(userId, Date.now());
    for (const sub of subscriptions) insertDelivery(sub, eventKey, conversationId, 'message');
    if (autoStart) queueMicrotask(() => drain().catch(() => {}));
  }
  function enqueueTest(userId, deviceId) {
    requireEnabled(); deviceId = validDeviceId(deviceId);
    const sub = db.prepare('SELECT * FROM push_subscriptions WHERE user_id=? AND device_id=? AND (expiration_time IS NULL OR expiration_time>?)').get(userId, deviceId, Date.now());
    if (!sub) reject(404, 'PUSH_DEVICE_NOT_FOUND', 'Ative as notificações neste aparelho antes de testar.');
    if (db.prepare("SELECT 1 FROM push_deliveries WHERE subscription_id=? AND kind='test' AND created_at>? LIMIT 1").get(sub.id, new Date(Date.now() - 5000).toISOString())) reject(429, 'PUSH_TEST_RATE_LIMIT', 'Aguarde alguns segundos antes de testar novamente.');
    insertDelivery(sub, randomUUID(), null, 'test');
    if (autoStart) queueMicrotask(() => drain().catch(() => {}));
    return { queued: true };
  }
  async function drain() {
    if (active) return active;
    if (!keys || stopped) return;
    active = (async () => {
      db.prepare('DELETE FROM push_subscriptions WHERE expiration_time IS NOT NULL AND expiration_time<=?').run(Date.now());
      db.prepare("UPDATE push_deliveries SET status='expired',finished_at=? WHERE status='pending' AND created_at<?").run(iso(), new Date(Date.now() - 300000).toISOString());
      db.prepare("UPDATE push_deliveries SET status='failed',finished_at=? WHERE status='pending' AND attempts>=3").run(iso());
      for (let count = 0; count < 10 && !stopped; count++) {
        const job = db.prepare("SELECT push_deliveries.*,push_subscriptions.endpoint,push_subscriptions.p256dh,push_subscriptions.auth,push_subscriptions.expiration_time,users.active AS user_active,users.approval_status AS user_approval_status,conversations.assignee_id FROM push_deliveries JOIN push_subscriptions ON push_subscriptions.id=push_deliveries.subscription_id JOIN users ON users.id=push_deliveries.user_id LEFT JOIN conversations ON conversations.id=push_deliveries.conversation_id WHERE push_deliveries.status='pending' AND attempts<3 AND next_attempt_at<=? ORDER BY created_at,id LIMIT 1").get(Date.now());
        if (!job) break;
        if (!job.user_active || job.user_approval_status !== 'approved' || (job.conversation_id && (conversationAccess ? !conversationAccess(job.user_id,job.conversation_id) : job.assignee_id !== job.user_id))) { db.prepare("UPDATE push_deliveries SET status='cancelled',finished_at=? WHERE id=?").run(iso(), job.id); continue; }
        db.prepare("UPDATE push_deliveries SET status='sending',attempts=attempts+1 WHERE id=?").run(job.id);
        let deadline;
        try {
          validatePushEndpoint(job.endpoint);
          const subscription = { endpoint: job.endpoint, keys: { p256dh: job.p256dh, auth: job.auth } };
          const payload = JSON.stringify({ kind: job.kind === 'test' ? 'test' : 'message', title: job.kind === 'test' ? 'Teste de notificação do BazePay CRM' : 'Nova mensagem no BazePay CRM', body: job.kind === 'test' ? 'Este é um aviso de teste.' : 'Abra o aplicativo para consultar.', url: '/', tag: job.event_key });
          await Promise.race([Promise.resolve().then(() => {
            // Recheck revocation immediately before transmission; queued jobs
            // cannot outlive a logout, pause or password change.
            if (!db.prepare('SELECT 1 FROM push_subscriptions JOIN users ON users.id=push_subscriptions.user_id WHERE push_subscriptions.id=? AND users.active=1 AND users.approval_status=\'approved\'').get(job.subscription_id)) throw new PushError(400, 'PUSH_CANCELLED', 'Notificação cancelada.');
            if(job.conversation_id&&conversationAccess&&!conversationAccess(job.user_id,job.conversation_id))throw new PushError(400,'PUSH_CANCELLED','Notificação cancelada.');
            return send(subscription, payload, { TTL: 300, urgency: 'normal', timeout: 7000, agent, vapidDetails: { subject: origin, publicKey: keys.publicKey, privateKey: keys.privateKey } });
          }), new Promise((_, reject) => { deadline = setTimeout(() => reject(new Error('PUSH_TIMEOUT')), timeout); })]);
          db.prepare("UPDATE push_deliveries SET status='sent',finished_at=?,last_error=NULL WHERE id=?").run(iso(), job.id);
        } catch (error) {
          const status = Number(error?.statusCode) || (error instanceof PushError ? error.status : 0);
          if (status === 404 || status === 410) db.prepare('DELETE FROM push_subscriptions WHERE id=?').run(job.subscription_id);
          else {
            const retry = (!status || status === 429 || status >= 500) && job.attempts + 1 < 3;
            const retryAfter = Number(error?.headers?.['retry-after']) * 1000;
            const delay = Math.min(300000, Math.max(10000 * 2 ** job.attempts, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 0));
            db.prepare('UPDATE push_deliveries SET status=?,next_attempt_at=?,finished_at=?,last_error=? WHERE id=?').run(retry ? 'pending' : 'failed', Date.now() + delay, retry ? null : iso(), status ? `HTTP_${status}` : 'NETWORK_ERROR', job.id);
          }
        } finally { clearTimeout(deadline); }
      }
    })().finally(() => { active = null; });
    return active;
  }
  if (keys && autoStart) { timer = setInterval(() => { drain().catch(() => {}); }, 1000); timer.unref(); }
  return { config, status, subscribe, unsubscribe, revokeSession, revokeUser, enqueueMessage, enqueueTest, drain, async close() { stopped = true; clearInterval(timer); await active; agent.destroy(); } };
}
