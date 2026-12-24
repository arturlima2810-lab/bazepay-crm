import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, writeFile, stat, lstat, symlink, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Readable } from 'node:stream';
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
  assert.equal(f.configurations[0].shouldSyncHistoryMessage(), true);
  assert.equal(f.configurations[0].syncFullHistory, true);
});

test('receives direct messages, flags appended history, keeps LIDs and own-device echoes, and never sends automatic read receipts', async t => {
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
  await until(() => f.events.length === 4);
  assert.equal(f.events[0].historical, true);
  assert.equal(f.events[1].direction, 'in');
  assert.equal(f.events[1].externalId, PN);
  assert.equal(f.events[1].phone, '+5511999999999');
  assert.equal(f.events[1].timestamp, '2023-11-14T22:13:20.000Z');
  assert.equal(f.events[2].externalId, '987654321@lid');
  assert.equal(f.events[2].direction, 'out');
  assert.equal(f.events[2].phone, '+5511999999999');
  assert.equal(f.events[3].type, 'audio');
  assert.match(f.events[3].mediaError, /download/);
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

test('downloads new direct media with streaming, real types and metadata, including phone echoes', async t => {
  const f = await fixture(t);
  const socket = await f.open();
  const downloads = [];
  socket.downloadMediaMessage = async (message, mode, options, context) => {
    downloads.push({ message, mode, options, context });
    return Readable.from([Buffer.from([0x11, 0x22]), Buffer.from([0x33, 0x44])]);
  };
  const definitions = [
    ['image', 'image/jpeg', { caption: 'Legenda sintética' }],
    ['audio', 'audio/ogg; codecs=opus', { seconds: 12, ptt: true }],
    ['video', 'video/mp4', { seconds: 8 }],
    ['document', 'application/pdf', { fileName: '../../contrato.pdf' }],
    ['sticker', 'image/webp', {}],
  ];
  socket.ev.emit('messages.upsert', { type: 'notify', messages: definitions.map(([type, mimetype, metadata], i) => ({
    key: { remoteJid: '987654321@lid', remoteJidAlt: PN, id: `media-${i}`, fromMe: i === 1 },
    message: { [`${type}Message`]: { mimetype, fileLength: 4, ...metadata } },
  })) });
  await until(() => f.events.length === 5);
  assert.deepEqual(f.events.map(event => event.type), ['image', 'audio', 'video', 'document', 'sticker']);
  assert.deepEqual(f.events[0].media.buffer, Buffer.from([0x11, 0x22, 0x33, 0x44]));
  assert.equal(f.events[0].text, 'Legenda sintética');
  assert.equal(f.events[1].media.mimeType, 'audio/ogg');
  assert.equal(f.events[1].media.seconds, 12);
  assert.equal(f.events[1].media.ptt, true);
  assert.equal(f.events[1].direction, 'out');
  assert.equal(f.events[3].media.fileName, 'contrato.pdf');
  assert.ok(downloads.every(call => call.mode === 'stream' && call.options.options.signal instanceof AbortSignal));
});

test('passes the socket reupload helper for expired media and does not expose media keys', async t => {
  const f = await fixture(t);
  const socket = await f.open();
  let reuploads = 0;
  socket.updateMediaMessage = async original => { reuploads++; return original; };
  socket.downloadMediaMessage = async (message, mode, options, context) => {
    await context.reuploadRequest(message);
    return Readable.from([Buffer.from('synthetic document bytes')]);
  };
  socket.ev.emit('messages.upsert', { type: 'notify', messages: [{
    key: { remoteJid: PN, id: 'reupload' },
    message: { documentMessage: { mimetype: 'application/pdf', mediaKey: Buffer.from('not-real-key'), directPath: '/synthetic-reference' } },
  }] });
  await until(() => f.events.length === 1);
  assert.equal(reuploads, 1);
  assert.equal(f.events[0].media.directPath, undefined);
  assert.equal(f.events[0].media.mediaKey, undefined);
  assert.equal(f.events[0].node, undefined);
});

test('media failures and oversize files preserve message type without disconnecting or blocking text', async t => {
  const f = await fixture(t);
  const socket = await f.open();
  let downloads = 0;
  socket.downloadMediaMessage = async () => { downloads++; throw new Error('synthetic media URL failure'); };
  socket.ev.emit('messages.upsert', { type: 'notify', messages: [
    { key: { remoteJid: PN, id: 'oversize' }, message: { audioMessage: { mimetype: 'audio/ogg', fileLength: 16 * 1024 * 1024 + 1 } } },
    { key: { remoteJid: PN, id: 'failed-file' }, message: { imageMessage: { mimetype: 'image/png' } } },
    { key: { remoteJid: PN, id: 'next-text' }, message: { conversation: 'A fila continua' } },
  ] });
  await until(() => f.events.length === 3);
  assert.equal(downloads, 1);
  assert.equal(f.events[0].type, 'audio');
  assert.match(f.events[0].mediaError, /16 MiB/);
  assert.equal(f.events[1].type, 'image');
  assert.match(f.events[1].mediaError, /baixar/);
  assert.equal(f.events[2].text, 'A fila continua');
  assert.equal(f.adapter.getStatus(CHANNEL).status, 'connected');
  assert.ok(!socket.calls.includes('disconnect'));
});

test('enforces streaming size cap even when declared length lies and aborts at the deadline', async t => {
  const f = await fixture(t, { mediaDownloadTimeoutMs: 15 });
  const socket = await f.open();
  let abortedSignal;
  socket.downloadMediaMessage = async (message, mode, options) => {
    if (message.key.id === 'stream-limit') return Readable.from([Buffer.alloc(1024 * 1024), Buffer.from([1])]);
    abortedSignal = options.options.signal;
    return new Promise(() => {});
  };
  socket.ev.emit('messages.upsert', { type: 'notify', messages: [
    { key: { remoteJid: PN, id: 'stream-limit' }, message: { stickerMessage: { mimetype: 'image/webp', fileLength: 1 } } },
    { key: { remoteJid: PN, id: 'download-timeout' }, message: { documentMessage: { mimetype: 'application/pdf' } } },
    { key: { remoteJid: PN, id: 'after-timeout' }, message: { conversation: 'Segue normalmente' } },
  ] });
  await until(() => f.events.length === 3);
  assert.match(f.events[0].mediaError, /1 MiB/);
  assert.match(f.events[1].mediaError, /tempo/);
  assert.equal(abortedSignal.aborted, true);
  assert.equal(f.events[2].text, 'Segue normalmente');
  assert.equal(f.adapter.getStatus(CHANNEL).status, 'connected');
});

test('view-once wrappers and flags are never downloaded or unwrapped into attachments', async t => {
  const f = await fixture(t);
  const socket = await f.open();
  let downloads = 0;
  socket.downloadMediaMessage = async () => { downloads++; return Readable.from([Buffer.from([1])]); };
  socket.ev.emit('messages.upsert', { type: 'notify', messages: [
    { key: { remoteJid: PN, id: 'once-wrapper' }, message: { ephemeralMessage: { message: { viewOnceMessageV2: { message: { imageMessage: { mimetype: 'image/jpeg', caption: 'Não extrair' } } } } } } },
    { key: { remoteJid: PN, id: 'once-flag' }, message: { audioMessage: { mimetype: 'audio/ogg', viewOnce: true } } },
  ] });
  await until(() => f.events.length === 2);
  assert.equal(downloads, 0);
  assert.deepEqual(f.events.map(event => event.type), ['image', 'audio']);
  assert.ok(f.events.every(event => !event.media && /visualização única/.test(event.mediaError)));
  assert.ok(!JSON.stringify(f.events).includes('Não extrair'));
});

test('deduplicates completed media downloads in durable cache and consults authoritative backend storage', async t => {
  const f = await fixture(t);
  const socket = await f.open();
  let downloads = 0;
  socket.downloadMediaMessage = async () => { downloads++; return Readable.from([Buffer.from([1, 2, 3])]); };
  const event = { type: 'notify', messages: [{ key: { remoteJid: PN, id: 'dedup-media' }, message: { documentMessage: { mimetype: 'application/pdf' } } }] };
  socket.ev.emit('messages.upsert', event);
  await until(() => f.events.length === 1);
  socket.ev.emit('messages.upsert', event);
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(downloads, 1);
  assert.equal(f.events.length, 1);
  let lookups = 0;
  f.adapter.setHandlers({ hasMessageMedia: async (channelId, providerId) => { lookups++; return providerId === 'already-in-app'; } });
  socket.ev.emit('messages.upsert', { type: 'notify', messages: [{ ...event.messages[0], key: { remoteJid: PN, id: 'already-in-app' } }] });
  await until(() => lookups === 1);
  assert.equal(downloads, 1);
});

test('sends media bytes unchanged and stores only returned encrypted references for provider retries', async t => {
  const f = await fixture(t);
  const socket = await f.open();
  let sentContent;
  const reference = { url: 'https://mmg.whatsapp.net/synthetic', directPath: '/synthetic', mediaKey: Buffer.from([1, 2, 3]), fileSha256: Buffer.from([4, 5]), fileLength: 4, mimetype: 'application/pdf', fileName: 'teste.pdf' };
  socket.sendMessage = async (jid, content) => { sentContent = content; return { key: { id: 'media-out' }, message: { documentMessage: { ...reference, buffer: Buffer.alloc(512 * 1024), jpegThumbnail: Buffer.alloc(64 * 1024) } } }; };
  const bytes = Buffer.from([0x00, 0x11, 0x22, 0x33]);
  assert.deepEqual(await f.adapter.sendMedia(CHANNEL, PN, { type: 'document', buffer: bytes, mimeType: 'application/pdf', fileName: '../teste.pdf', caption: 'Arquivo' }), { providerId: 'media-out' });
  assert.equal(sentContent.document, bytes);
  assert.equal(sentContent.fileName, 'teste.pdf');
  assert.equal(sentContent.caption, 'Arquivo');
  const replay = await f.configurations[0].getMessage({ id: 'media-out' });
  assert.equal(replay.documentMessage.directPath, '/synthetic');
  assert.deepEqual(replay.documentMessage.mediaKey, reference.mediaKey);
  assert.equal(replay.documentMessage.buffer, undefined);
  assert.equal(replay.documentMessage.jpegThumbnail, undefined);
  assert.ok(JSON.stringify(replay).length < 1024);
});

test('rejects wrong media types, MIME, sizes and voice note format before calling provider', async t => {
  const f = await fixture(t);
  const socket = await f.open();
  let calls = 0;
  socket.sendMessage = async () => { calls++; return { key: { id: 'should-not-send' } }; };
  const invalid = [
    { type: 'image', buffer: Buffer.from([1]), mimeType: 'text/html' },
    { type: 'image', buffer: Buffer.from([1]), mimeType: 'image/gif' },
    { type: 'document', buffer: Buffer.alloc(0), mimeType: 'application/pdf' },
    { type: 'sticker', buffer: Buffer.alloc(1024 * 1024 + 1), mimeType: 'image/webp' },
    { type: 'audio', buffer: Buffer.from([1]), mimeType: 'audio/mpeg', ptt: true },
    { type: 'audio', buffer: Buffer.from([1]), mimeType: 'audio/ogg', ptt: true },
    { type: 'audio', buffer: Buffer.from([1]), mimeType: 'audio/ogg', caption: 'Não cabe em áudio' },
  ];
  for (const value of invalid) await assert.rejects(f.adapter.sendMedia(CHANNEL, PN, value), error => error.definitive === true && ['WHATSAPP_INVALID_MEDIA', 'WHATSAPP_MEDIA_TOO_LARGE'].includes(error.code));
  assert.equal(calls, 0);
});

test('media provider failure remains uncertain and new media methods do not generate or convert audio', async t => {
  const f = await fixture(t);
  const socket = await f.open();
  let calls = 0, content;
  socket.sendMessage = async (jid, value) => { calls++; content = value; throw new Error('synthetic upload error'); };
  const bytes = Buffer.from([0x00, 0x11, 0x22, 0x33]);
  await assert.rejects(f.adapter.sendMedia(CHANNEL, PN, { type: 'audio', buffer: bytes, mimeType: 'audio/mpeg' }), error => error.code === 'WHATSAPP_SEND_UNCERTAIN' && error.uncertain);
  assert.equal(calls, 1);
  assert.equal(content.audio, bytes);
  assert.equal(content.ptt, false);
  assert.equal(content.mimetype, 'audio/mpeg');
});

test('imports phone-provided history in time order with names and LID mappings, without eager media downloads', async t => {
  const connectionUpdates = [];
  const f = await fixture(t, { onConnection: async (channelId, state) => connectionUpdates.push({ channelId, state }) });
  const socket = await f.open();
  let downloads = 0;
  socket.downloadMediaMessage = async () => { downloads++; return Readable.from([Buffer.from([1])]); };
  socket.ev.emit('messaging-history.set', {
    contacts: [{ id: '123456789@lid', name: 'Contato histórico' }],
    lidPnMappings: [{ lid: '123456789@lid', pn: PN }],
    progress: 100,
    peerDataRequestSessionId: 'synthetic-history-request',
    messages: [
      { key: { remoteJid: '123456789@lid', id: 'history-image' }, messageTimestamp: 1700000002, message: { imageMessage: { url: 'https://mmg.whatsapp.net/synthetic', mimetype: 'image/jpeg', mediaKey: Buffer.from([1]), caption: 'Imagem antiga' } } },
      { key: { remoteJid: '123456789@lid', id: 'history-text', fromMe: true }, messageTimestamp: 1700000001, pushName: 'Nome do gerente', message: { conversation: 'Texto antigo' } },
      { key: { remoteJid: 'not-user@g.us', id: 'history-group' }, messageTimestamp: 1700000000, message: { conversation: 'Grupo ignorado' } },
      { key: { remoteJid: PN, id: 'history-no-date' }, message: { conversation: 'Sem data não inventar' } },
    ],
  });
  await until(() => f.adapter.getStatus(CHANNEL).history.status === 'complete');
  assert.equal(downloads, 0);
  assert.deepEqual(f.events.map(event => event.providerId), ['history-text', 'history-image']);
  assert.ok(f.events.every(event => event.historical === true && event.phone === '+5511999999999' && event.name === 'Contato histórico'));
  assert.equal(f.events[1].mediaPending, true);
  assert.equal(f.events[1].media, undefined);
  assert.equal(f.adapter.getStatus(CHANNEL).history.received, 2);
  assert.ok(connectionUpdates.some(update => update.state.history?.received === 2));
  assert.ok(!socket.calls.includes('logout'));
});

test('fetches a cached history media reference lazily and rejects placeholders with no real reference', async t => {
  const f = await fixture(t);
  const socket = await f.open();
  let downloads = 0;
  socket.downloadMediaMessage = async (message, mode) => {
    downloads++;
    assert.equal(mode, 'stream');
    assert.equal(message.message.documentMessage.directPath, '/private-reference');
    assert.deepEqual(message.message.documentMessage.mediaKey, Buffer.from([1, 2, 3]));
    return Readable.from([Buffer.from([0x25, 0x50, 0x44, 0x46])]);
  };
  socket.ev.emit('messaging-history.set', { messages: [{
    key: { remoteJid: PN, id: 'lazy-file' }, messageTimestamp: 1700000000,
    message: { documentMessage: { url: 'https://mmg.whatsapp.net/synthetic', directPath: '/private-reference', mediaKey: Buffer.from([1, 2, 3]), mimetype: 'application/pdf', fileName: 'arquivo.pdf', jpegThumbnail: Buffer.alloc(200000) } },
  }] });
  await until(() => f.events.length === 1);
  assert.equal(downloads, 0);
  const media = await f.adapter.fetchMedia(CHANNEL, 'lazy-file');
  assert.equal(downloads, 1);
  assert.equal(media.mimeType, 'application/pdf');
  assert.equal(media.fileName, 'arquivo.pdf');
  assert.deepEqual(media.buffer, Buffer.from([0x25, 0x50, 0x44, 0x46]));
  await assert.rejects(f.adapter.fetchMedia(CHANNEL, 'old-placeholder-no-reference'), { code: 'WHATSAPP_MEDIA_NOT_FOUND' });
  assert.equal(downloads, 1);
});

test('history media references survive restart without QR or automatic download', async t => {
  const f = await fixture(t);
  const socket = await f.open();
  socket.ev.emit('messaging-history.set', { messages: [{
    key: { remoteJid: PN, id: 'durable-lazy-file' }, messageTimestamp: 1500000000,
    message: { documentMessage: { url: 'https://mmg.whatsapp.net/synthetic', mimetype: 'application/pdf', mediaKey: Buffer.from([9, 8]), fileName: 'old.pdf' } },
  }] });
  await until(() => f.events.length === 1);
  await f.adapter.close();
  const next = createWhatsappWeb({ authDir: f.dir, runtime: f.runtime });
  t.after(() => next.close());
  await next.restore([CHANNEL]);
  const restored = f.sockets.at(-1);
  restored.ev.emit('connection.update', { connection: 'open' });
  restored.connected?.();
  restored.downloadMediaMessage = async () => Readable.from([Buffer.from([1, 2, 3])]);
  await until(() => next.getStatus(CHANNEL).status === 'connected');
  const media = await next.fetchMedia(CHANNEL, 'durable-lazy-file');
  assert.equal(media.fileName, 'old.pdf');
  assert.deepEqual(media.buffer, Buffer.from([1, 2, 3]));
  assert.ok(!socket.calls.includes('logout'));
  assert.equal(f.sockets.length, 2);
});

test('requests older chat messages using an actual known anchor and ISO timestamp without relinking', async t => {
  const f = await fixture(t);
  const socket = await f.open();
  const requests = [];
  socket.fetchMessageHistory = async (...args) => { requests.push(args); return 'peer-request-id'; };
  const result = await f.adapter.syncHistory(CHANNEL, { remoteId: '123456789@lid', before: { providerId: 'known-oldest-id', timestamp: '2023-11-14T22:13:20.000Z', fromMe: true }, count: 50 });
  assert.equal(result.requested, true);
  assert.equal(result.requestId, 'peer-request-id');
  assert.deepEqual(requests, [[50, { remoteJid: '123456789@lid', id: 'known-oldest-id', fromMe: true }, 1700000000000]]);
  assert.equal(f.adapter.getStatus(CHANNEL).history.status, 'requested');
  assert.equal(f.sockets.length, 1);
  assert.ok(!socket.calls.includes('logout'));
});

test('uses durable earliest chat anchors for incremental channel history and reports unavailable honestly', async t => {
  const f = await fixture(t);
  const socket = await f.open();
  const requests = [];
  socket.fetchMessageHistory = async (...args) => { requests.push(args); return 'history-request'; };
  const noAnchor = await f.adapter.syncHistory(CHANNEL);
  assert.equal(noAnchor.requested, false);
  assert.equal(noAnchor.status, 'unavailable');
  assert.equal(requests.length, 0);
  socket.ev.emit('messaging-history.set', { messages: [
    { key: { remoteJid: PN, id: 'newer', fromMe: false }, messageTimestamp: 1700000002, message: { conversation: 'Mais nova' } },
    { key: { remoteJid: PN, id: 'oldest', fromMe: true }, messageTimestamp: 1700000000, message: { conversation: 'Mais antiga' } },
  ] });
  await until(() => f.events.length === 2);
  assert.equal((await f.adapter.syncHistory(CHANNEL)).requested, true);
  assert.equal(requests[0][1].id, 'oldest');
  assert.equal(requests[0][1].fromMe, true);
  assert.equal(requests[0][2], 1700000000000);
});

test('accepts a bounded backend anchor list, rejects invented or invalid anchors, and contains request errors', async t => {
  const f = await fixture(t);
  const socket = await f.open();
  socket.fetchMessageHistory = async () => { throw new Error('synthetic peer error'); };
  const anchor = { remoteId: PN, providerId: 'existing-id', timestamp: '2023-11-14T22:13:20.000Z', fromMe: false };
  const result = await f.adapter.syncHistory(CHANNEL, { anchors: [anchor] });
  assert.equal(result.requested, false);
  assert.equal(result.failed, 1);
  assert.equal(f.adapter.getStatus(CHANNEL).status, 'connected');
  await assert.rejects(f.adapter.syncHistory(CHANNEL, { anchors: Array(11).fill(anchor) }), { code: 'WHATSAPP_INVALID_HISTORY' });
  await assert.rejects(f.adapter.syncHistory(CHANNEL, { remoteId: PN, before: { timestamp: anchor.timestamp } }), { code: 'WHATSAPP_INVALID_HISTORY' });
  await assert.rejects(f.adapter.syncHistory(CHANNEL, { count: 101 }), { code: 'WHATSAPP_INVALID_HISTORY' });
});
