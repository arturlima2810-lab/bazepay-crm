import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, writeFile, stat, lstat, symlink, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createWhatsappWeb } from '../server/whatsapp-web.mjs';

const CHANNEL = '7a8544f8-3911-4200-813b-3446578c9221';
const OTHER = '8a8544f8-3911-4200-813b-3446578c9222';
const PN = '5511999999999@s.whatsapp.net';

async function until(predicate) {
  for (let i = 0; i < 200; i++) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail('condition did not settle');
}

async function fixture(t, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'crm-wa-test-'));
  const sockets = [], configurations = [], stores = [], events = [], statuses = [];
  const runtime = {
    useSqliteAuthState: async ({ dbPath }) => {
      await writeFile(dbPath, 'synthetic-session');
      const store = { state: { creds: { registered: true }, keys: {} }, saved: 0, closed: false,
        async saveCreds() { store.saved++; }, close() { store.closed = true; } };
      stores.push(store);
      return store;
    },
    makeCacheableSignalKeyStore: keys => keys,
    normalizeMessageContent: message => message,
    toDataURL: async () => 'data:image/png;base64,c3ludGhldGlj',
    makeWASocket: configuration => {
      configurations.push(configuration);
      const socket = { ev: new EventEmitter(), calls: [], user: { id: '5511888888888:2@s.whatsapp.net' },
        connect() { socket.calls.push('connect'); return new Promise((resolve, reject) => { socket.connected = resolve; socket.rejected = reject; }); },
        async destroy() { socket.calls.push('destroy'); socket.rejected?.(new Error('destroyed')); },
        async disconnect() { socket.calls.push('disconnect'); },
        async logout() { socket.calls.push('logout'); },
        async sendMessage(jid, content) { socket.calls.push({ jid, content }); return { key: { id: 'out-1' } }; },
      };
      sockets.push(socket);
      return socket;
    },
  };
  const adapter = createWhatsappWeb({ authDir: dir, runtime, onMessage: async event => events.push(event), onStatus: async event => statuses.push(event), ...options });
  t.after(async () => { await adapter.close(); await rm(dir, { recursive: true, force: true }); });
  async function open(id = CHANNEL) {
    await adapter.connect(id);
    const socket = sockets.at(-1);
    socket.ev.emit('connection.update', { connection: 'open' });
    socket.connected?.();
    await until(() => adapter.getStatus(id).status === 'connected');
    return socket;
  }
  return { adapter, dir, runtime, sockets, configurations, stores, events, statuses, open };
}

test('connect is idempotent, emits QR only in memory, and protects session files', async t => {
  const f = await fixture(t);
  await Promise.all([f.adapter.connect(CHANNEL), f.adapter.connect(CHANNEL)]);
  assert.equal(f.sockets.length, 1);
  const socket = f.sockets[0];
  socket.ev.emit('connection.update', { qr: 'synthetic-test-qr' });
  await until(() => f.adapter.getStatus(CHANNEL).status === 'qr');
  assert.equal(f.adapter.getStatus(CHANNEL).qrDataUrl, 'data:image/png;base64,c3ludGhldGlj');
  assert.equal((await stat(join(f.dir, CHANNEL))).mode & 0o777, 0o700);
  assert.equal((await stat(join(f.dir, CHANNEL, 'session.db'))).mode & 0o777, 0o600);
  assert.equal(await readFile(join(f.dir, CHANNEL, 'session.db'), 'utf8'), 'synthetic-session');
  socket.ev.emit('connection.update', { connection: 'open' });
  socket.connected();
  await until(() => f.adapter.getStatus(CHANNEL).status === 'connected');
  assert.equal(f.adapter.getStatus(CHANNEL).qrDataUrl, undefined);
  assert.equal(f.adapter.getStatus(CHANNEL).displayPhone, '+5511888888888');
  assert.equal(f.configurations[0].markOnlineOnConnect, false);
  assert.equal(f.configurations[0].shouldSyncHistoryMessage(), false);
});

test('receives only new direct messages, keeps LIDs and own-device echoes, and never sends automatic read receipts', async t => {
  const f = await fixture(t);
  const socket = await f.open();
  const base = { key: { remoteJid: PN, id: 'in-1', fromMe: false }, message: { conversation: 'Mensagem sintética' }, messageTimestamp: 1700000000, pushName: 'Pessoa de teste' };
  socket.ev.emit('messages.upsert', { type: 'append', messages: [base] });
  socket.ev.emit('messages.upsert', { type: 'notify', messages: [
    { ...base, key: { ...base.key, remoteJid: '123@g.us' } },
    { ...base, key: { ...base.key, remoteJid: 'status@broadcast' } }, base,
    { ...base, key: { remoteJid: '987654321@lid', remoteJidAlt: PN, id: 'out-echo', fromMe: true }, message: { extendedTextMessage: { text: 'Eco sintético' } } },
    { ...base, key: { ...base.key, id: 'media' }, message: { audioMessage: {} } },
  ] });
  await until(() => f.events.length === 3);
  assert.equal(f.events[0].direction, 'in');
  assert.equal(f.events[0].externalId, PN);
  assert.equal(f.events[0].phone, '+5511999999999');
  assert.equal(f.events[0].timestamp, '2023-11-14T22:13:20.000Z');
  assert.equal(f.events[1].externalId, '987654321@lid');
  assert.equal(f.events[1].direction, 'out');
  assert.equal(f.events[1].phone, '+5511999999999');
  assert.equal(f.events[2].type, 'unsupported');
  assert.equal(socket.calls.length, 1);
});

test('maps real outbound receipts and ignores statuses of incoming messages', async t => {
  const f = await fixture(t);
  const socket = await f.open();
  socket.ev.emit('messages.update', [
    { key: { remoteJid: PN, id: 'a', fromMe: true }, update: { status: 2 } },
    { key: { remoteJid: PN, id: 'a', fromMe: true }, update: { status: 4 } },
    { key: { remoteJid: PN, id: 'incoming', fromMe: false }, update: { status: 4 } },
    { key: { remoteJid: 'group@g.us', id: 'group', fromMe: true }, update: { status: 4 } },
  ]);
  socket.ev.emit('message-receipt.update', [{ key: { remoteJid: PN, id: 'a', fromMe: true }, receipt: { receiptTimestamp: 1700000000 } }]);
  await until(() => f.statuses.length === 3);
  assert.deepEqual(f.statuses.map(x => x.status), ['sent', 'read', 'delivered']);
  assert.equal(f.statuses[2].timestamp, '2023-11-14T22:13:20.000Z');
});

test('send validates recipient, uses one provider call, and persists text for provider retry lookup', async t => {
  const f = await fixture(t);
  await assert.rejects(f.adapter.sendText(CHANNEL, PN, 'Olá'), { code: 'WHATSAPP_NOT_CONNECTED' });
  const socket = await f.open();
  await assert.rejects(f.adapter.sendText(CHANNEL, '123@g.us', 'Olá'), { code: 'WHATSAPP_INVALID_TARGET' });
  await assert.rejects(f.adapter.sendText(CHANNEL, PN, ' '), { code: 'WHATSAPP_INVALID_MESSAGE' });
  assert.deepEqual(await f.adapter.sendText(CHANNEL, '+55 (11) 99999-9999', 'Texto sintético'), { providerId: 'out-1' });
  assert.equal(socket.calls.filter(x => x?.jid).length, 1);
  assert.equal(socket.calls.find(x => x?.jid).jid, PN);
  assert.deepEqual(await f.configurations[0].getMessage({ id: 'out-1' }), { conversation: 'Texto sintético' });
});

test('a provider failure has unknown outcome and is never retried automatically', async t => {
  const f = await fixture(t);
  const socket = await f.open();
  let calls = 0;
  socket.sendMessage = async () => { calls++; throw new Error('synthetic socket failure'); };
  await assert.rejects(f.adapter.sendText(CHANNEL, PN, 'Sintética'), error => error.code === 'WHATSAPP_SEND_UNCERTAIN' && error.uncertain);
  assert.equal(calls, 1);
});

test('reconnect policy is bounded and stops for revoked, replaced, unpaired or forbidden sessions', async t => {
  const f = await fixture(t);
  await f.adapter.connect(CHANNEL);
  const policy = f.configurations[0].reconnect;
  assert.equal(policy({ statusCode: 515, attempt: 1, isLoggedIn: true }), 0);
  assert.equal(policy({ statusCode: 408, attempt: 3, isLoggedIn: true }), 4000);
  assert.equal(policy({ statusCode: 408, attempt: 7, isLoggedIn: true }), false);
  for (const statusCode of [401, 403, 411, 440]) assert.equal(policy({ statusCode, attempt: 1, isLoggedIn: true }), false);
  assert.equal(policy({ statusCode: 408, attempt: 1, isLoggedIn: false }), false);
  assert.equal(policy({ statusCode: 408, attempt: 1, isLoggedIn: true, initiatedBy: 'local' }), false);
});

test('explicit disconnect logs out only that channel; stale sockets cannot replace its new QR', async t => {
  const f = await fixture(t);
  const old = await f.open();
  await f.open(OTHER);
  await f.adapter.disconnect(CHANNEL);
  assert.ok(old.calls.includes('logout'));
  assert.equal(f.adapter.getStatus(CHANNEL).status, 'disconnected');
  await assert.rejects(lstat(join(f.dir, CHANNEL)), { code: 'ENOENT' });
  assert.ok(await stat(join(f.dir, OTHER)));
  await f.adapter.connect(CHANNEL);
  old.ev.emit('connection.update', { qr: 'stale-synthetic-qr', connection: 'open' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.adapter.getStatus(CHANNEL).status, 'connecting');
});

test('shutdown preserves sessions and restore ignores channels that were never paired', async t => {
  const f = await fixture(t);
  await f.open();
  await f.adapter.close();
  assert.ok(await stat(join(f.dir, CHANNEL, 'session.db')));
  assert.ok(!f.sockets[0].calls.includes('logout'));
  const next = createWhatsappWeb({ authDir: f.dir, runtime: f.runtime });
  t.after(() => next.close());
  await next.restore([CHANNEL, OTHER]);
  assert.equal(f.sockets.length, 2);
  assert.equal(next.getStatus(CHANNEL).status, 'connecting');
  assert.equal(next.getStatus(OTHER).status, 'disconnected');
});

test('rejects path traversal and symlink storage without touching another directory', async t => {
  const f = await fixture(t);
  assert.throws(() => f.adapter.getStatus('../outside'), { code: 'WHATSAPP_INVALID_CHANNEL' });
  const outside = await mkdtemp(join(tmpdir(), 'crm-wa-outside-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await writeFile(join(outside, 'keep.txt'), 'keep');
  await symlink(outside, join(f.dir, CHANNEL));
  await assert.rejects(f.adapter.connect(CHANNEL), { code: 'WHATSAPP_UNSAFE_STORAGE' });
  assert.equal(await readFile(join(outside, 'keep.txt'), 'utf8'), 'keep');
});

test('passkey challenge reports an actionable error instead of waiting forever', async t => {
  const f = await fixture(t);
  await f.adapter.connect(CHANNEL);
  f.sockets[0].ev.emit('connection.update', { passkeyRequired: true });
  await until(() => f.adapter.getStatus(CHANNEL).status === 'error');
  assert.match(f.adapter.getStatus(CHANNEL).error, /passkey/);
  assert.ok(f.sockets[0].calls.includes('disconnect'));
});

test('storage callback failures are contained and stop reception without unhandled rejections', async t => {
  const f = await fixture(t, { onMessage: async () => { throw new Error('synthetic storage fault'); } });
  const socket = await f.open();
  socket.ev.emit('messages.upsert', { type: 'notify', messages: [{ key: { remoteJid: PN, id: 'x' }, message: { conversation: 'synthetic' } }] });
  await until(() => f.adapter.getStatus(CHANNEL).status === 'error');
  assert.ok(socket.calls.includes('disconnect'));
});
