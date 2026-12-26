import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createApp } from '../server/app.mjs';
import { createUser } from '../server/db.mjs';

const origin = 'https://activity.example.test';
const password = 'Activity-test-only-password-2026!';
const phone = '5511999991111';
const groupJid = '120363999999999999@g.us';

async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'crm-activity-'));
  const open = () => createApp({ dbPath: join(dir, 'crm.sqlite'), origin, env: { CRM_PUSH_ENABLED: 'false' } });
  let app = open();
  t.after(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); });
  async function request(method, path, body, cookie) {
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
    Object.assign(req, { method, url: path, headers: { ...(body === undefined ? {} : { origin, 'content-type': 'application/json' }), ...(cookie ? { cookie } : {}) }, socket: { remoteAddress: '192.0.2.77' } });
    const headers = new Headers(), chunks = []; let status;
    const res = { headersSent: false, setHeader(k, v) { headers.set(k, v); }, writeHead(s, h = {}) { status = s; Object.entries(h).forEach(([k, v]) => headers.set(k, v)); this.headersSent = true; }, write(v) { chunks.push(Buffer.from(v)); return true; }, end(v) { if (v !== undefined) chunks.push(Buffer.from(v)); } };
    await app.handler(req, res);
    const bytes = Buffer.concat(chunks);
    return { status, data: bytes.length ? JSON.parse(bytes.toString()) : null, cookie: headers.get('set-cookie')?.split(';')[0] };
  }
  const users = {}, cookies = {}, channels = {};
  for (const [key, role] of [['admin', 'admin'], ['alice', 'manager'], ['bob', 'manager']]) {
    users[key] = createUser(app.db, { name: `Fixture ${key}`, email: `${key}@activity.example.test`, password, role });
    const login = await request('POST', '/api/auth/login', { email: users[key].email, password });
    assert.equal(login.status, 200); cookies[key] = login.cookie;
  }
  for (const key of ['alice', 'bob']) {
    const channel = await request('POST', '/api/channels', { name: `WhatsApp ${key}`, managerId: users[key].id }, cookies.admin);
    assert.equal(channel.status, 201); channels[key] = channel.data.channel;
  }
  const event = (overrides = {}) => ({ channelId: channels.alice.id, providerId: randomUUID(), externalId: `${phone}@s.whatsapp.net`, phone, name: 'Seller de fixture', direction: 'in', type: 'text', text: 'Conteúdo privado que não pertence ao contexto.', senderId: `${phone}@s.whatsapp.net`, senderName: 'Remetente da fixture', timestamp: new Date().toISOString(), ...overrides });
  async function activities(key = 'admin') {
    const result = await request('GET', '/api/bootstrap', undefined, cookies[key]);
    assert.equal(result.status, 200); return result.data.activity.filter(item => item.kind === 'message_received');
  }
  async function stream(key) {
    const req = Readable.from([]);
    Object.assign(req, { method: 'GET', url: '/api/events', headers: { cookie: cookies[key] }, socket: { remoteAddress: '192.0.2.77' } });
    const chunks = [], res = new EventEmitter();
    Object.assign(res, { writableLength: 0, headersSent: false, setHeader() {}, writeHead(status) { res.status = status; res.headersSent = true; }, write(value) { chunks.push(String(value)); return true; }, end() {} });
    await app.handler(req, res); assert.equal(res.status, 200);
    return { get text() { return chunks.join(''); } };
  }
  return { get app() { return app; }, request, users, cookies, channels, event, activities, stream, async restart() { await app.close(); app = open(); } };
}

test('incoming direct activity identifies the exact sender/conversation/channel without text, attachments or manager attribution', async t => {
  const f = await fixture(t), event = f.event();
  const message = f.app.ingestMessage(event);
  const rows = await f.activities('alice');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].actorId, null);
  assert.equal(rows[0].managerId, f.users.alice.id);
  assert.deepEqual(rows[0].context, { messageId: message.id, direction: 'in', senderName: event.senderName, senderId: event.senderId, conversationName: event.name, chatType: 'direct', channelName: f.channels.alice.name, senderAvailable: true });
  assert.equal(rows[0].conversationId, message.conversationId);
  assert.doesNotMatch(JSON.stringify(rows[0]), /Conteúdo privado|@activity\.example|password|qrDataUrl|pairingCode|mediaKey|buffer/);
  assert.equal('text' in rows[0].context, false);
});

test('group activity preserves different message senders and never substitutes the group name or latest participant', async t => {
  const f = await fixture(t);
  const base = { externalId: groupJid, chatType: 'group', phone: null, name: 'Grupo de fixture' };
  const one = f.app.ingestMessage(f.event({ ...base, senderName: 'Ana da fixture', senderId: '5511888881111@s.whatsapp.net' }));
  const two = f.app.ingestMessage(f.event({ ...base, senderName: 'Carlos da fixture', senderId: '5511888882222@s.whatsapp.net' }));
  const missing = f.app.ingestMessage(f.event({ ...base, senderName: undefined, senderId: undefined }));
  const activities = await f.activities();
  const byMessage = new Map(activities.map(row => [row.context.messageId, row.context]));
  assert.equal(byMessage.get(one.id).senderName, 'Ana da fixture');
  assert.equal(byMessage.get(two.id).senderName, 'Carlos da fixture');
  assert.equal(byMessage.get(missing.id).senderName, null);
  assert.equal(byMessage.get(missing.id).senderId, null);
  assert.equal(byMessage.get(missing.id).senderAvailable, false);
  for (const context of byMessage.values()) { assert.equal(context.conversationName, 'Grupo de fixture'); assert.equal(context.chatType, 'group'); }
});

test('duplicates, historical imports and outgoing messages never duplicate or invent received-message activities', async t => {
  const f = await fixture(t), event = f.event();
  f.app.ingestMessage(event); f.app.ingestMessage(event);
  f.app.ingestMessage({ ...event, providerId: randomUUID(), historical: true, timestamp: '2000-01-01T00:00:00.000Z' });
  f.app.ingestMessage({ ...event, providerId: randomUUID(), direction: 'out' });
  const attachment = f.app.ingestMessage({ ...event, providerId: randomUUID(), type: 'image', text: 'Legenda privada de fixture', mediaPending: true });
  const activities = await f.activities();
  assert.equal(activities.length, 2);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM activity_message_context').get().n, 2);
  assert.equal(activities.some(row => row.context.messageId === attachment.id), true);
  assert.doesNotMatch(JSON.stringify(activities), /Legenda privada|Conteúdo privado|mediaPending/);
});

test('activity context follows current conversation authorization after transfer and never expands the users list', async t => {
  const f = await fixture(t);
  const message = f.app.ingestMessage(f.event());
  f.app.ingestMessage(f.event({ channelId: f.channels.bob.id, providerId: randomUUID(), senderName: 'Privado de Bob', name: 'Outro seller' }));
  assert.equal((await f.activities('alice')).length, 1);
  await f.request('PATCH', `/api/conversations/${message.conversationId}/assignee`, { assigneeId: f.users.bob.id }, f.cookies.admin);
  assert.equal((await f.activities('alice')).length, 0);
  const bob = await f.request('GET', '/api/bootstrap', undefined, f.cookies.bob);
  assert.deepEqual(bob.data.users.map(user => user.id), [f.users.bob.id]);
  assert.equal(bob.data.activity.filter(item => item.kind === 'message_received').length, 2);
  assert.equal((await f.activities('admin')).length, 2);
  assert.equal((await f.request('GET', '/api/bootstrap')).status, 401);
});

test('message snapshots survive rename/restart while seven-column legacy activities explicitly lack sender evidence', async t => {
  const f = await fixture(t), message = f.app.ingestMessage(f.event({ externalId: groupJid, chatType: 'group', phone: null, name: 'Grupo original', senderName: 'Participante original' }));
  const original = (await f.activities())[0];
  const legacyId = randomUUID(), legacyAt = '2001-02-03T04:05:06.000Z';
  f.app.db.prepare('INSERT INTO activity VALUES(?,?,?,?,?,?,?)').run(legacyId, f.users.admin.id, message.conversationId, f.users.alice.id, 'message_received', 'Nova mensagem recebida pelo WhatsApp.', legacyAt);
  const contactId = f.app.db.prepare('SELECT contact_id FROM conversations WHERE id=?').get(message.conversationId).contact_id;
  f.app.db.prepare('UPDATE contacts SET name=? WHERE id=?').run('Grupo renomeado', contactId);
  f.app.db.prepare('UPDATE channels SET name=? WHERE id=?').run('Canal renomeado', f.channels.alice.id);
  f.app.ingestMessage(f.event({ externalId: groupJid, chatType: 'group', phone: null, name: 'Grupo renomeado', senderName: 'Último participante diferente' }));
  assert.throws(() => f.app.db.prepare('UPDATE activity_message_context SET sender_name=? WHERE activity_id=?').run('Remetente adulterado', original.id), /immutable/);
  await f.restart();
  const rows = await f.activities('alice');
  assert.deepEqual(rows.find(row => row.id === original.id), original);
  const legacy = rows.find(row => row.id === legacyId);
  assert.equal(legacy.createdAt, legacyAt);
  assert.deepEqual(legacy.context, { messageId: null, direction: 'in', senderName: null, senderId: null, conversationName: 'Grupo renomeado', chatType: 'group', channelName: 'Canal renomeado', senderAvailable: false });
  assert.equal(f.app.db.prepare('PRAGMA table_info(activity)').all().length, 7);
});

test('context insertion is atomic with the exact message and activity and SSE continues to send only empty invalidations', async t => {
  const f = await fixture(t);
  const alice = await f.stream('alice'), bob = await f.stream('bob'), admin = await f.stream('admin');
  const before = { messages: f.app.db.prepare('SELECT COUNT(*) AS n FROM messages').get().n, activity: f.app.db.prepare('SELECT COUNT(*) AS n FROM activity').get().n };
  f.app.db.exec("CREATE TRIGGER synthetic_activity_failure BEFORE INSERT ON activity_message_context BEGIN SELECT RAISE(ABORT,'synthetic context failure'); END");
  assert.throws(() => f.app.ingestMessage(f.event()), /synthetic context failure/);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM messages').get().n, before.messages);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM activity').get().n, before.activity);
  assert.doesNotMatch(alice.text, /event: change/);
  f.app.db.exec('DROP TRIGGER synthetic_activity_failure');
  f.app.ingestMessage(f.event());
  assert.match(alice.text, /event: change\ndata: \{\}/); assert.match(admin.text, /event: change\ndata: \{\}/);
  assert.doesNotMatch(bob.text, /event: change/);
  assert.doesNotMatch(alice.text, /Remetente|Seller|Conteúdo|messageId|senderName|551199/);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM push_deliveries').get().n, 0);
});
