import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { createWhatsappWeb } from '../server/whatsapp-web.mjs';

const CHANNEL = '7a8544f8-3911-4200-813b-3446578c9221';
const OTHER = '8a8544f8-3911-4200-813b-3446578c9222';
const PHONE = '5511999999999';
const CODE = 'AB12CD34';
// Public auth-state shape returned by QR pairing in Baileys 7.3; the registered
// marker can remain false. These values are synthetic metadata, not real keys.
const QR_CREDS = { registered: false, me: { id: `${PHONE}:2@s.whatsapp.net`, name: 'Fixture QR' }, account: { details: 'synthetic-linked-account' }, signalIdentities: [{ identifier: { name: PHONE, deviceId: 2 }, identifierKey: 'synthetic-linked-identity' }], preservedMarker: 'keep-qr-session' };

async function until(predicate) {
  for (let i = 0; i < 250; i++) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 4));
  }
  assert.fail('condition did not settle');
}

async function fixture(t, { request = async () => CODE, registered = false, ...settings } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'crm-pairing-test-'));
  const sockets = [], stores = [], connections = [], messages = [];
  const runtime = {
    async useSqliteAuthState({ dbPath }) {
      let creds;
      try { creds = JSON.parse(await readFile(dbPath, 'utf8')); }
      catch (error) { if (error.code !== 'ENOENT') throw error; creds = { registered, synthetic: stores.length }; }
      const store = { state: { creds, keys: {} }, closed: false,
        async saveCreds() { await writeFile(dbPath, JSON.stringify(creds)); },
        close() { store.closed = true; },
      };
      await store.saveCreds(); stores.push(store); return store;
    },
    makeCacheableSignalKeyStore: keys => keys,
    normalizeMessageContent: value => value,
    toDataURL: async () => 'data:image/png;base64,c3ludGhldGlj',
    makeWASocket(config) {
      const socket = { config, ev: new EventEmitter(), calls: [], user: { id: `${PHONE}:2@s.whatsapp.net` },
        connect() { socket.calls.push('connect'); return new Promise((resolve, reject) => { socket.connected = resolve; socket.rejected = reject; }); },
        async destroy() { socket.calls.push('destroy'); socket.rejected?.(new Error('synthetic shutdown')); },
        async logout() { socket.calls.push('logout'); },
        async requestPairingCode(phone) { socket.calls.push({ pair: phone }); return request(socket, phone); },
      };
      sockets.push(socket); return socket;
    },
  };
  const adapter = createWhatsappWeb({ authDir: dir, runtime, onConnection: async (id, status) => connections.push({ id, ...status }), onMessage: async event => messages.push(event), ...settings });
  t.after(async () => { await adapter.close(); await rm(dir, { recursive: true, force: true }); });
  function qr(socket = sockets.at(-1)) { socket.ev.emit('connection.update', { qr: 'synthetic-provider-ready' }); }
  async function pair(id = CHANNEL, phone = PHONE) {
    await adapter.pairByNumber(id, phone); qr();
    await until(() => adapter.getStatus(id).status === 'pairing');
    return sockets.at(-1);
  }
  return { adapter, dir, runtime, sockets, stores, connections, messages, qr, pair };
}

test('number pairing waits for provider readiness, is single-flight, and keeps codes out of public callbacks', async t => {
  const f = await fixture(t);
  const snapshots = await Promise.all([f.adapter.pairByNumber(CHANNEL, `+55 (11) 99999-9999`), f.adapter.pairByNumber(CHANNEL, PHONE)]);
  assert.equal(f.sockets.length, 1);
  assert.ok(snapshots.every(s => s.status === 'connecting' && s.pairingMethod === 'number'));
  assert.equal(f.sockets[0].calls.filter(c => c.pair).length, 0);
  f.qr(); f.qr();
  await until(() => f.adapter.getStatus(CHANNEL).status === 'pairing');
  const state = f.adapter.getStatus(CHANNEL);
  assert.equal(state.pairingCode, CODE);
  assert.ok(Date.parse(state.pairingExpiresAt) > Date.now());
  assert.ok(Date.parse(state.pairingExpiresAt) <= Date.now() + 120_000);
  assert.equal(state.qrDataUrl, undefined);
  assert.equal(f.sockets[0].calls.filter(c => c.pair).length, 1);
  assert.equal(f.sockets[0].calls.find(c => c.pair).pair, PHONE);
  await f.adapter.pairByNumber(CHANNEL, PHONE);
  f.sockets[0].ev.emit('connection.update', { connection: 'connecting', qr: 'refresh' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.adapter.getStatus(CHANNEL).status, 'pairing');
  assert.equal(JSON.stringify(f.connections).includes(CODE), false);
  assert.equal(JSON.stringify(f.connections).includes(PHONE), false);
  assert.equal(f.connections.some(c => 'pairingCode' in c || 'pairingExpiresAt' in c || 'qrDataUrl' in c), false);
  assert.equal((await readFile(join(f.dir, CHANNEL, 'session.db'), 'utf8')).includes(CODE), false);
});

test('QR remains the default and switching methods preserves history and rejects stale provider output', async t => {
  let finish;
  const f = await fixture(t, { request: () => new Promise(resolve => { finish = resolve; }), pairingCooldownMs: 0 });
  await f.adapter.connect(CHANNEL); f.qr();
  await until(() => f.adapter.getStatus(CHANNEL).status === 'qr');
  const first = f.sockets[0];
  first.ev.emit('messages.upsert', { type: 'notify', messages: [{ key: { remoteJid: `${PHONE}@s.whatsapp.net`, id: 'anchor-before-switch' }, messageTimestamp: 1700000000, message: { conversation: 'Histórico sintético preservado' } }] });
  await until(() => f.messages.length === 1);
  await f.adapter.pairByNumber(CHANNEL, PHONE);
  assert.ok(first.calls.includes('destroy'));
  assert.equal(first.calls.includes('logout'), false);
  f.qr(); await until(() => typeof finish === 'function');
  const numberSocket = f.sockets.at(-1);
  await f.adapter.connect(CHANNEL);
  assert.ok(numberSocket.calls.includes('destroy'));
  assert.equal(numberSocket.calls.includes('logout'), false);
  f.qr(); await until(() => f.adapter.getStatus(CHANNEL).status === 'qr');
  finish(CODE); first.ev.emit('connection.update', { qr: 'stale-qr' });
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(f.adapter.getStatus(CHANNEL).status, 'qr');
  assert.equal(f.adapter.getStatus(CHANNEL).pairingCode, undefined);
  assert.equal(f.adapter.getStatus(CHANNEL).pairingMethod, undefined);
  const db = new DatabaseSync(join(f.dir, CHANNEL, 'retry-messages.db'), { readOnly: true });
  try { assert.equal(db.prepare('SELECT provider_id FROM history_anchors').get().provider_id, 'anchor-before-switch'); }
  finally { db.close(); }
});

test('switching phone resets unlinked credentials and never lets an old expiry clear the new code', async t => {
  const f = await fixture(t, { pairingCodeTtlMs: 300, pairingCooldownMs: 0, request: async (_, phone) => phone === PHONE ? CODE : 'ZX98YU76' });
  await f.pair();
  const firstExpiry = Date.parse(f.adapter.getStatus(CHANNEL).pairingExpiresAt);
  await new Promise(resolve => setTimeout(resolve, 180));
  f.stores.at(-1).state.creds.temporaryMarker = 'old-unlinked-auth';
  const second = '5511888888888';
  await f.adapter.pairByNumber(CHANNEL, second); f.qr();
  await until(() => f.adapter.getStatus(CHANNEL).pairingCode === 'ZX98YU76');
  assert.equal(f.sockets.length, 2);
  assert.equal(f.sockets[1].config.auth.creds.temporaryMarker, undefined);
  assert.equal(f.sockets[0].calls.includes('logout'), false);
  assert.equal(f.sockets[1].calls.filter(c => c.pair).length, 1);
  await new Promise(resolve => setTimeout(resolve, Math.max(0, firstExpiry - Date.now() + 15)));
  assert.equal(f.adapter.getStatus(CHANNEL).pairingCode, 'ZX98YU76');
});

test('expired local code is removed and a late provider event cannot revive the retired attempt', async t => {
  const f = await fixture(t, { pairingCodeTtlMs: 25 });
  const socket = await f.pair();
  await until(() => socket.calls.includes('destroy'));
  const state = f.adapter.getStatus(CHANNEL);
  assert.equal(state.status, 'error');
  assert.equal(state.errorCode, 'WHATSAPP_PAIRING_TIMEOUT');
  assert.equal(state.pairingCode, undefined);
  assert.equal(state.pairingExpiresAt, undefined);
  socket.ev.emit('connection.update', { connection: 'open', qr: 'stale' });
  assert.equal(f.adapter.getStatus(CHANNEL).status, 'error');
});

test('provider timeout and readiness timeout are bounded without holding the connection event queue', async t => {
  const f = await fixture(t, { pairingRequestTimeoutMs: 25, request: () => new Promise(() => {}) });
  await f.adapter.pairByNumber(CHANNEL, PHONE); f.qr();
  await until(() => f.adapter.getStatus(CHANNEL).errorCode === 'WHATSAPP_PAIRING_TIMEOUT');
  await f.adapter.pairByNumber(OTHER, PHONE);
  await until(() => f.adapter.getStatus(OTHER).errorCode === 'WHATSAPP_PAIRING_TIMEOUT');
  assert.equal(f.sockets[1].calls.filter(c => c.pair).length, 0);
  assert.equal(f.connections.some(c => c.status === 'error'), true);
});

test('a socket connection failure keeps number instructions and a sanitized retry state', async t => {
  const f = await fixture(t);
  const makeSocket = f.runtime.makeWASocket;
  f.runtime.makeWASocket = config => {
    const socket = makeSocket(config);
    socket.connect = async () => { throw new Error('provider secret not for the interface'); };
    return socket;
  };
  await f.adapter.pairByNumber(CHANNEL, PHONE);
  await until(() => f.adapter.getStatus(CHANNEL).errorCode === 'WHATSAPP_PAIRING_UNAVAILABLE');
  const state = f.adapter.getStatus(CHANNEL);
  assert.equal(state.status, 'error');
  assert.equal(state.pairingMethod, 'number');
  assert.equal(state.pairingCode, undefined);
  assert.doesNotMatch(state.error, /provider secret|QR Code/);
});

test('provider errors, missing method and invalid codes expose fixed messages only', async t => {
  const f = await fixture(t, { pairingCooldownMs: 0, request: async () => { throw new Error(`private-provider-error-${CODE}`); } });
  await f.adapter.pairByNumber(CHANNEL, PHONE); f.qr();
  await until(() => f.adapter.getStatus(CHANNEL).status === 'error');
  assert.equal(f.adapter.getStatus(CHANNEL).errorCode, 'WHATSAPP_PAIRING_FAILED');
  assert.equal(JSON.stringify(f.adapter.getStatus(CHANNEL)).includes('private-provider'), false);
  assert.equal(JSON.stringify(f.connections).includes(CODE), false);
  await f.adapter.pairByNumber(CHANNEL, PHONE);
  delete f.sockets.at(-1).requestPairingCode; f.qr();
  await until(() => f.adapter.getStatus(CHANNEL).errorCode === 'WHATSAPP_PAIRING_UNAVAILABLE');
  await f.adapter.pairByNumber(CHANNEL, PHONE);
  f.sockets.at(-1).requestPairingCode = async () => 'invalid-code'; f.qr();
  await until(() => f.adapter.getStatus(CHANNEL).errorCode === 'WHATSAPP_PAIRING_FAILED');
  assert.equal(f.adapter.getStatus(CHANNEL).pairingCode, undefined);
});

test('registered and connected sessions are reused without requesting a code or resetting credentials', async t => {
  const f = await fixture(t, { registered: true });
  const state = await f.adapter.pairByNumber(CHANNEL, PHONE);
  assert.equal(state.status, 'connecting');
  assert.equal(state.pairingMethod, undefined);
  assert.equal(f.stores.length, 1);
  const socket = f.sockets[0];
  socket.ev.emit('connection.update', { connection: 'open' }); socket.connected();
  await until(() => f.adapter.getStatus(CHANNEL).status === 'connected');
  assert.equal((await f.adapter.pairByNumber(CHANNEL, '5511888888888')).status, 'connected');
  assert.equal(f.sockets.length, 1);
  assert.equal(socket.calls.filter(c => c.pair).length, 0);
  assert.equal(socket.calls.includes('destroy'), false);
  assert.equal(socket.calls.includes('logout'), false);
});

test('successful registration clears code and expiry without interrupting the connected socket', async t => {
  const f = await fixture(t, { pairingCodeTtlMs: 40 });
  const socket = await f.pair();
  socket.config.auth.creds.registered = true;
  assert.equal(f.adapter.getStatus(CHANNEL).pairingCode, undefined);
  assert.equal(f.adapter.getStatus(CHANNEL).status, 'connecting');
  socket.ev.emit('creds.update', {});
  socket.ev.emit('connection.update', { connection: 'open' }); socket.connected();
  await until(() => f.adapter.getStatus(CHANNEL).status === 'connected');
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(f.adapter.getStatus(CHANNEL).status, 'connected');
  assert.equal(f.adapter.getStatus(CHANNEL).pairingCode, undefined);
  assert.equal(f.adapter.getStatus(CHANNEL).pairingMethod, undefined);
  assert.equal(socket.calls.includes('destroy'), false);
});

test('invalid numbers, conflicting pending requests and channel-local cooldown are rejected safely', async t => {
  const f = await fixture(t, { request: () => new Promise(() => {}) });
  for (const value of [null, 5511999999999, '', '01199999999', '55letters999', '+1234567890123456', '5511999999999@s.whatsapp.net']) {
    await assert.rejects(f.adapter.pairByNumber(CHANNEL, value), { code: 'WHATSAPP_INVALID_PHONE' });
  }
  assert.equal(f.sockets.length, 0);
  await f.adapter.pairByNumber(CHANNEL, PHONE); f.qr();
  await until(() => f.sockets[0].calls.some(c => c.pair));
  await assert.rejects(f.adapter.pairByNumber(CHANNEL, '5511888888888'), { code: 'WHATSAPP_PAIRING_BUSY' });
  await f.adapter.connect(CHANNEL);
  await assert.rejects(f.adapter.pairByNumber(CHANNEL, PHONE), { code: 'WHATSAPP_PAIRING_RATE_LIMIT' });
  assert.equal((await f.adapter.pairByNumber(OTHER, PHONE)).status, 'connecting');
});

test('five-attempt limit counts fresh requests while idempotent polls do not consume it', async t => {
  const f = await fixture(t, { pairingCooldownMs: 0 });
  for (let i = 0; i < 5; i++) {
    const phone = `551199999999${i}`;
    await f.pair(CHANNEL, phone);
    await f.adapter.pairByNumber(CHANNEL, phone);
  }
  assert.equal(f.sockets.length, 5);
  await assert.rejects(f.adapter.pairByNumber(CHANNEL, '5511888888888'), { code: 'WHATSAPP_PAIRING_RATE_LIMIT' });
});

test('close removes in-memory pairing data and restore never requests or re-exposes a previous code', async t => {
  const f = await fixture(t);
  await f.pair(); await f.adapter.close();
  assert.equal(f.adapter.getStatus(CHANNEL).pairingCode, undefined);
  assert.equal(f.adapter.getStatus(CHANNEL).pairingMethod, undefined);
  const restored = createWhatsappWeb({ authDir: f.dir, runtime: f.runtime, syncHistoryOnRestore: false, discoverGroupsOnRestore: false });
  t.after(() => restored.close());
  const states = await restored.restore([CHANNEL]);
  assert.equal(states[0].pairingCode, undefined);
  assert.equal(states[0].pairingMethod, undefined);
  f.qr(); await until(() => restored.getStatus(CHANNEL).status === 'qr');
  assert.equal(f.sockets.at(-1).calls.filter(c => c.pair).length, 0);
  await restored.close();
});

test('QR-linked credentials with registered:false survive restore, reconnect and method calls without a reset', async t => {
  const f = await fixture(t);
  const path = join(f.dir, CHANNEL, 'session.db');
  await mkdir(join(f.dir, CHANNEL));
  await writeFile(path, JSON.stringify(QR_CREDS));
  const states = await f.adapter.restore([CHANNEL]);
  assert.equal(states[0].status, 'connecting');
  assert.equal(states[0].pairingMethod, undefined);
  assert.equal(f.stores.length, 1, 'loading a linked QR session must not regenerate auth');
  assert.deepEqual(f.sockets[0].config.auth.creds, QR_CREDS);
  await f.adapter.pairByNumber(CHANNEL, PHONE);
  await f.adapter.connect(CHANNEL);
  assert.equal(f.sockets.length, 1);
  assert.equal(f.sockets[0].calls.filter(c => c.pair).length, 0);
  f.sockets[0].ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { statusCode: 403 } } });
  await until(() => f.adapter.getStatus(CHANNEL).status === 'error');
  await f.adapter.connect(CHANNEL);
  assert.equal(f.stores.length, 2, 'reconnect must load once, without deleting linked credentials');
  assert.deepEqual(f.sockets[1].config.auth.creds, QR_CREDS);
  f.sockets[1].ev.emit('connection.update', { connection: 'open' }); f.sockets[1].connected();
  await until(() => f.adapter.getStatus(CHANNEL).status === 'connected');
  await f.adapter.close();
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), QR_CREDS);
  const restored = createWhatsappWeb({ authDir: f.dir, runtime: f.runtime, syncHistoryOnRestore: false, discoverGroupsOnRestore: false });
  t.after(() => restored.close());
  await restored.restore([CHANNEL]);
  await restored.pairByNumber(CHANNEL, '5511888888888');
  assert.equal(f.stores.length, 3);
  assert.deepEqual(f.sockets.at(-1).config.auth.creds, QR_CREDS);
  assert.equal(f.sockets.some(socket => socket.calls.some(c => c.pair)), false);
  await restored.close();
});

test('partial linked-account evidence and legacy login identity are never discarded as temporary auth', async t => {
  for (const evidence of [{ account: { details: 'synthetic-partial-account' } }, { signalIdentities: [{ identifier: { name: PHONE } }] }, { me: { id: `${PHONE}@s.whatsapp.net` } }]) {
    const f = await fixture(t);
    const creds = { registered: false, ...evidence, preservedMarker: 'conservative-auth-preservation' };
    await mkdir(join(f.dir, CHANNEL));
    await writeFile(join(f.dir, CHANNEL, 'session.db'), JSON.stringify(creds));
    const state = await f.adapter.pairByNumber(CHANNEL, PHONE);
    assert.equal(state.pairingMethod, undefined);
    assert.equal(f.stores.length, 1);
    assert.deepEqual(f.sockets[0].config.auth.creds, creds);
    assert.equal(f.sockets[0].calls.filter(c => c.pair).length, 0);
  }
});

test('a staged number identity with pairingCode but no linked account remains replaceable', async t => {
  const f = await fixture(t);
  await mkdir(join(f.dir, CHANNEL));
  await writeFile(join(f.dir, CHANNEL, 'session.db'), JSON.stringify({ registered: false, me: { id: `${PHONE}@s.whatsapp.net` }, pairingCode: 'OLD00000', oldTemporaryMarker: 'discard-unlinked-only' }));
  await f.pair();
  assert.equal(f.stores.length, 2);
  assert.equal(f.sockets[0].config.auth.creds.oldTemporaryMarker, undefined);
  assert.equal(f.adapter.getStatus(CHANNEL).pairingCode, CODE);
  assert.equal(f.sockets[0].calls.filter(c => c.pair).length, 1);
});

test('linked identity update clears a pending code even when the SDK never flips registered', async t => {
  const f = await fixture(t, { pairingCodeTtlMs: 35 });
  const socket = await f.pair();
  Object.assign(socket.config.auth.creds, structuredClone(QR_CREDS));
  assert.equal(f.adapter.getStatus(CHANNEL).pairingCode, undefined);
  socket.ev.emit('creds.update', {});
  await until(() => f.adapter.getStatus(CHANNEL).pairingMethod === undefined);
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(socket.calls.includes('destroy'), false);
  await f.adapter.pairByNumber(CHANNEL, PHONE);
  assert.equal(socket.calls.filter(c => c.pair).length, 1);
  socket.ev.emit('connection.update', { connection: 'open' }); socket.connected();
  await until(() => f.adapter.getStatus(CHANNEL).status === 'connected');
});
