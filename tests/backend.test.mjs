import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createApp } from '../server/app.mjs';
import { createUser } from '../server/db.mjs';

const origin = 'http://localhost:3000';
const password = 'test-only-password-987!';
function appRequest(app) {
  return async (method, path, body, cookie, extra = {}) => {
    const headers = { ...(body !== undefined ? { 'content-type': 'application/json', origin } : {}), ...(cookie ? { cookie } : {}), ...extra };
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
    Object.assign(req, { method, url: path, headers, socket: { remoteAddress: 'test-local' } });
    const responseHeaders = new Headers(); let status = 200, raw;
    const res = { headersSent: false, setHeader(k, v) { responseHeaders.set(k, v); }, writeHead(s, h) { status = s; for (const [k,v] of Object.entries(h || {})) responseHeaders.set(k, v); this.headersSent = true; }, end(value) { raw = value; } };
    await app.handler(req, res);
    const data = JSON.parse(String(raw));
    return { status, data, cookie: responseHeaders.get('set-cookie')?.split(';')[0], headers: responseHeaders };
  };
}
async function fixture(t, { configured = true, send } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'bazepay-crm-test-'));
  const sends = [], disconnects = [];
  let handlers;
  const adapter = {
    setHandlers(h) { handlers = h; },
    getStatus() { return { status: configured ? 'connected' : 'disconnected', qrDataUrl: configured ? undefined : 'data:image/png;base64,test-only' }; },
    async sendText(channelId, to, text) { sends.push({ channelId, to, text }); return send ? send({ channelId, to, text, handlers }) : { providerId: randomUUID() }; },
    async connect() {}, async disconnect(id) { disconnects.push(id); }, async close() {},
  };
  const app = createApp({ dbPath: join(root, 'crm.sqlite'), origin, env: { SEND_TIMEOUT_MS: '20' }, whatsapp: adapter });
  const admin = createUser(app.db, { name: 'Test Admin', email: 'admin@example.test', password, role: 'admin' });
  const alice = createUser(app.db, { name: 'Test Alice', email: 'alice@example.test', password });
  const bob = createUser(app.db, { name: 'Test Bob', email: 'bob@example.test', password });
  const request = appRequest(app);
  async function login(user) {
    const response = await request('POST', '/api/auth/login', { email: user.email, password });
    assert.equal(response.status, 200);
    return response.cookie;
  }
  const cookies = { admin: await login(admin), alice: await login(alice), bob: await login(bob) };
  async function channel(user) {
    const response = await request('POST', '/api/channels', { name: `${user.name} channel`, displayPhone: '5511999990000', managerId: user.id }, cookies.admin);
    assert.equal(response.status, 201); return response.data.channel;
  }
  const channels = { alice: await channel(alice), bob: await channel(bob) };
  async function contact(ch, ownerCookie = cookies.admin, number = '5511988880000') {
    const response = await request('POST', '/api/contacts', { name: 'Disposable Test Contact', phone: number, channelId: ch.id }, ownerCookie);
    assert.equal(response.status, 201); return response.data;
  }
  t.after(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });
  return { app, request, admin, alice, bob, cookies, channels, contact, sends, disconnects, root };
}

test('starts without contacts, conversations, tasks, messages, sample numbers or financial metrics', async t => {
  const f = await fixture(t, { configured: false });
  const { data } = await f.request('GET', '/api/bootstrap', undefined, f.cookies.admin);
  assert.deepEqual(data.contacts, []); assert.deepEqual(data.conversations, []); assert.deepEqual(data.tasks, []);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM messages').get().n, 0);
  for (const user of data.users) { assert.equal('password_hash' in user, false); assert.equal('password' in user, false); }
  assert.equal(data.channels.every(c => c.configured === false && c.phoneNumberId === null), true);
  assert.equal(JSON.stringify(data).includes('qrDataUrl'), false);
});

test('authentication, origin checks, session flags, logout, and password revocation', async t => {
  const f = await fixture(t);
  assert.equal((await f.request('GET', '/api/bootstrap')).status, 401);
  const bad = await f.request('POST', '/api/auth/login', { email: f.admin.email, password: 'wrong' });
  assert.equal(bad.status, 401);
  assert.equal((await f.request('POST', '/api/auth/logout', {}, f.cookies.admin, { origin: 'https://attacker.example' })).status, 403);
  const login = await f.request('POST', '/api/auth/login', { email: f.admin.email, password });
  assert.match(login.headers.get('set-cookie'), /HttpOnly/);
  assert.match(login.headers.get('set-cookie'), /SameSite=Strict/);
  const changed = await f.request('POST', '/api/auth/password', { currentPassword: password, newPassword: 'new-test-only-password-987!' }, login.cookie);
  assert.equal(changed.status, 200);
  assert.equal((await f.request('GET', '/api/bootstrap', undefined, f.cookies.admin)).status, 401);
  assert.equal((await f.request('GET', '/api/session', undefined, login.cookie)).data.user, null);
  const logout = await f.request('POST', '/api/auth/logout', {}, f.cookies.alice);
  assert.equal(logout.status, 200);
  assert.equal((await f.request('GET', '/api/bootstrap', undefined, f.cookies.alice)).status, 401);
});

test('manager isolation covers reads, contacts, messages, QR, tasks and assignments', async t => {
  const f = await fixture(t);
  const a = await f.contact(f.channels.alice, f.cookies.alice);
  const b = await f.contact(f.channels.bob, f.cookies.bob);
  f.app.ingestMessage({ channelId: f.channels.alice.id, providerId: 'alice-private', direction: 'in', phone: a.contact.phone, type: 'text', text: 'Private Alice message', timestamp: new Date().toISOString() });
  const task = await f.request('POST', '/api/tasks', { managerId: f.alice.id, title: 'Private Alice task', dueAt: new Date().toISOString() }, f.cookies.alice);
  const mine = (await f.request('GET', '/api/bootstrap', undefined, f.cookies.bob)).data;
  assert.equal(mine.contacts.length, 1); assert.equal(mine.contacts[0].id, b.contact.id);
  assert.equal(mine.users.length, 1); assert.equal(mine.users[0].id, f.bob.id);
  assert.equal(mine.tasks.length, 0); assert.equal(JSON.stringify(mine).includes('Private Alice'), false);
  for (const [method, path, body] of [
    ['GET', `/api/conversations/${a.conversation.id}/messages`, undefined],
    ['POST', `/api/conversations/${a.conversation.id}/messages`, { text: 'x', clientRequestId: randomUUID() }],
    ['POST', `/api/conversations/${a.conversation.id}/notes`, { text: 'x' }],
    ['POST', `/api/conversations/${a.conversation.id}/read`, {}],
    ['PATCH', `/api/contacts/${a.contact.id}`, { name: 'changed' }],
    ['GET', `/api/channels/${f.channels.alice.id}/status`, undefined],
    ['POST', `/api/channels/${f.channels.alice.id}/connect`, {}],
    ['POST', `/api/channels/${f.channels.alice.id}/disconnect`, {}],
    ['PATCH', `/api/tasks/${task.data.task.id}`, { completed: true }],
  ]) assert.equal((await f.request(method, path, body, f.cookies.bob)).status, 404, path);
  assert.equal((await f.request('PATCH', `/api/conversations/${b.conversation.id}/assignee`, { assigneeId: f.alice.id }, f.cookies.bob)).status, 403);
  assert.equal((await f.request('POST', '/api/users', { name: 'Injected', email: 'injected@example.test', role: 'admin', password }, f.cookies.bob)).status, 403);
  assert.equal(f.sends.length, 0);
});

test('transferring a conversation moves contact, notes, messages and activity scope', async t => {
  const f = await fixture(t); const a = await f.contact(f.channels.alice);
  await f.request('POST', `/api/conversations/${a.conversation.id}/notes`, { text: 'Private transfer note' }, f.cookies.alice);
  const transfer = await f.request('PATCH', `/api/conversations/${a.conversation.id}/assignee`, { assigneeId: f.bob.id }, f.cookies.admin);
  assert.equal(transfer.status, 200);
  assert.equal((await f.request('GET', `/api/conversations/${a.conversation.id}/messages`, undefined, f.cookies.alice)).status, 404);
  assert.equal((await f.request('PATCH', `/api/contacts/${a.contact.id}`, { stage: 'ativo' }, f.cookies.alice)).status, 404);
  const mine = (await f.request('GET', '/api/bootstrap', undefined, f.cookies.alice)).data;
  assert.equal(mine.contacts.length, 0); assert.equal(mine.activity.some(a => a.conversationId === transfer.data.conversation.id), false);
  const theirs = await f.request('GET', `/api/conversations/${a.conversation.id}/messages`, undefined, f.cookies.bob);
  assert.equal(theirs.status, 200); assert.equal(theirs.data.messages[0].text, 'Private transfer note');
});

test('pause revokes manager sessions and disconnects only that manager channels', async t => {
  const f = await fixture(t);
  assert.equal((await f.request('PATCH', `/api/users/${f.alice.id}`, { active: false }, f.cookies.admin)).status, 200);
  assert.equal((await f.request('GET', '/api/bootstrap', undefined, f.cookies.alice)).status, 401);
  assert.equal((await f.request('POST', '/api/auth/login', { email: f.alice.email, password })).status, 401);
  assert.deepEqual(f.disconnects, [f.channels.alice.id]);
  assert.deepEqual(f.app.getChannelIds(), [f.channels.bob.id]);
});

test('an existing active admin can own a WhatsApp channel without another account or manager data exposure', async t => {
  const f = await fixture(t);
  const originalUsers = f.app.db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  const created = await f.request('POST', '/api/channels', { name: 'Admin WhatsApp', managerId: f.admin.id }, f.cookies.admin);
  assert.equal(created.status, 201); assert.equal(created.data.channel.managerId, f.admin.id);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM users').get().n, originalUsers);
  assert.equal((await f.request('GET', '/api/session', undefined, f.cookies.admin)).data.user.role, 'admin');
  assert.equal((await f.request('POST', `/api/channels/${created.data.channel.id}/connect`, {}, f.cookies.admin)).status, 200);
  const contact = await f.contact(created.data.channel, f.cookies.admin);
  assert.equal(contact.conversation.assigneeId, f.admin.id);
  f.app.ingestMessage({ channelId: created.data.channel.id, providerId: 'admin-owned-private-message', direction: 'in', phone: contact.contact.phone, type: 'text', text: 'Admin channel private test', timestamp: new Date().toISOString() });
  const adminBoot = (await f.request('GET', '/api/bootstrap', undefined, f.cookies.admin)).data;
  assert.equal(adminBoot.conversations.some(c => c.id === contact.conversation.id && c.assigneeId === f.admin.id), true);
  assert.equal(f.app.getChannelIds().includes(created.data.channel.id), true);
  const managerBoot = (await f.request('GET', '/api/bootstrap', undefined, f.cookies.alice)).data;
  assert.equal(managerBoot.channels.some(c => c.id === created.data.channel.id), false);
  assert.equal(managerBoot.contacts.some(c => c.id === contact.contact.id), false);
  assert.equal((await f.request('GET', `/api/conversations/${contact.conversation.id}/messages`, undefined, f.cookies.alice)).status, 404);
  assert.equal((await f.request('GET', `/api/channels/${created.data.channel.id}/status`, undefined, f.cookies.alice)).status, 404);
  assert.equal((await f.request('POST', '/api/channels', { name: 'Unauthorized self channel', managerId: f.alice.id }, f.cookies.alice)).status, 403);
});

test('channel responsibility rejects inactive managers and inactive administrators', async t => {
  const f = await fixture(t);
  const inactiveAdmin = createUser(f.app.db, { name: 'Inactive Test Admin', email: 'inactive-admin@example.test', password, role: 'admin' });
  f.app.db.prepare('UPDATE users SET active=0 WHERE id IN (?,?)').run(f.alice.id, inactiveAdmin.id);
  for (const ownerId of [f.alice.id, inactiveAdmin.id]) {
    const result = await f.request('POST', '/api/channels', { name: 'Must not be created', managerId: ownerId }, f.cookies.admin);
    assert.equal(result.status, 400); assert.equal(result.data.error.code, 'INVALID_MANAGER');
  }
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM channels').get().n, 2);
});

test('inbound deduplication persists a single contact/message and monotonic statuses', async t => {
  const f = await fixture(t);
  const event = { channelId: f.channels.alice.id, providerId: 'provider-in-1', direction: 'in', phone: '5511977770000', externalId: '5511977770000@s.whatsapp.net', name: 'Disposable Inbound', type: 'text', text: 'Test incoming', timestamp: '2026-12-24T12:00:00.000Z' };
  f.app.ingestMessage(event); f.app.ingestMessage(event);
  let data = (await f.request('GET', '/api/bootstrap', undefined, f.cookies.alice)).data;
  assert.equal(data.contacts.length, 1); assert.equal(data.conversations.length, 1); assert.equal(data.conversations[0].unreadCount, 1);
  const conv = data.conversations[0];
  const sent = await f.request('POST', `/api/conversations/${conv.id}/messages`, { text: 'Test outgoing', clientRequestId: randomUUID() }, f.cookies.alice);
  const row = f.app.db.prepare('SELECT * FROM messages WHERE id=?').get(sent.data.message.id);
  f.app.ingestStatus({ channelId: f.channels.alice.id, providerId: row.provider_id, status: 'read', timestamp: '2026-12-24T12:00:04.000Z' });
  f.app.ingestStatus({ channelId: f.channels.alice.id, providerId: row.provider_id, status: 'sent', timestamp: '2026-12-24T12:00:02.000Z' });
  f.app.ingestStatus({ channelId: f.channels.alice.id, providerId: row.provider_id, status: 'failed', timestamp: '2026-12-24T12:00:01.000Z' });
  assert.equal(f.app.db.prepare('SELECT status FROM messages WHERE id=?').get(row.id).status, 'read');
  f.app.ingestMessage({ ...event, providerId: 'media-unsupported', type: 'unsupported', text: 'Documento recebido. Abra no WhatsApp.' });
  const messages = (await f.request('GET', `/api/conversations/${conv.id}/messages`, undefined, f.cookies.alice)).data.messages;
  assert.equal(messages.length, 3); assert.equal(messages.some(m => m.type === 'unsupported'), true);
});

test('outbound idempotency never retries an uncertain provider send', async t => {
  const f = await fixture(t, { send: async () => { throw new Error('TEST_TIMEOUT'); } });
  const a = await f.contact(f.channels.alice);
  const id = randomUUID();
  const first = await f.request('POST', `/api/conversations/${a.conversation.id}/messages`, { text: 'Test only', clientRequestId: id }, f.cookies.alice);
  assert.equal(first.data.message.status, 'unknown');
  const second = await f.request('POST', `/api/conversations/${a.conversation.id}/messages`, { text: 'Test only', clientRequestId: id }, f.cookies.alice);
  assert.equal(second.data.message.id, first.data.message.id); assert.equal(f.sends.length, 1);
  const conflict = await f.request('POST', `/api/conversations/${a.conversation.id}/messages`, { text: 'Changed', clientRequestId: id }, f.cookies.alice);
  assert.equal(conflict.status, 409); assert.equal(f.sends.length, 1);
});

test('known pre-send rejection is failed while a hanging operation becomes unknown', async t => {
  const f = await fixture(t, { send: async () => { const error = new Error('TEST_ONLY'); error.code = 'WHATSAPP_NOT_CONNECTED'; throw error; } });
  const a = await f.contact(f.channels.alice);
  const result = await f.request('POST', `/api/conversations/${a.conversation.id}/messages`, { text: 'Test only', clientRequestId: randomUUID() }, f.cookies.alice);
  assert.equal(result.data.message.status, 'failed');
  const g = await fixture(t, { send: () => new Promise(() => {}) });
  const b = await g.contact(g.channels.bob);
  const timeout = await g.request('POST', `/api/conversations/${b.conversation.id}/messages`, { text: 'Test only', clientRequestId: randomUUID() }, g.cookies.bob);
  assert.equal(timeout.data.message.status, 'unknown');
});

test('linked-device echo before provider response merges instead of duplicating and preserves read status', async t => {
  const f = await fixture(t, { send: async ({ channelId, to, text, handlers }) => {
    handlers.onMessage({ channelId, providerId: 'echo-race-id', direction: 'out', phone: to, externalId: `${to}@s.whatsapp.net`, type: 'text', text, timestamp: new Date().toISOString() });
    handlers.onStatus({ channelId, providerId: 'echo-race-id', status: 'read', timestamp: new Date().toISOString() });
    return { providerId: 'echo-race-id' };
  } });
  const a = await f.contact(f.channels.alice);
  const result = await f.request('POST', `/api/conversations/${a.conversation.id}/messages`, { text: 'Test race', clientRequestId: randomUUID() }, f.cookies.alice);
  assert.equal(result.data.message.status, 'read');
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM messages').get().n, 1);
});

test('pagination preserves messages sharing an identical timestamp and LID identity without a phone', async t => {
  const f = await fixture(t);
  for (let i = 0; i < 101; i++) f.app.ingestMessage({ channelId: f.channels.alice.id, providerId: `page-${i}`, direction: 'in', externalId: '123456789@lid', type: 'text', text: `Test ${i}`, timestamp: '2026-12-24T12:00:00.000Z' });
  const boot = (await f.request('GET', '/api/bootstrap', undefined, f.cookies.alice)).data;
  assert.equal(boot.contacts.length, 1); assert.equal(boot.contacts[0].phone, null);
  const page1 = (await f.request('GET', `/api/conversations/${boot.conversations[0].id}/messages`, undefined, f.cookies.alice)).data;
  assert.equal(page1.messages.length, 100); assert.equal(page1.hasMore, true);
  const page2 = (await f.request('GET', `/api/conversations/${boot.conversations[0].id}/messages?before=${encodeURIComponent(page1.nextBefore)}`, undefined, f.cookies.alice)).data;
  assert.equal(page2.messages.length, 1); assert.equal(page2.hasMore, false);
  assert.equal(new Set([...page1.messages, ...page2.messages].map(m => m.id)).size, 101);
});

test('late provider success reconciles unknown sends and removes duplicate echo plus empty identity rows', async t => {
  const f = await fixture(t, { send: ({ channelId, text, handlers }) => new Promise(resolve => {
    setTimeout(() => {
      handlers.onMessage({ channelId, providerId: 'late-provider-id', direction: 'out', externalId: '987654321@lid', type: 'text', text, timestamp: new Date().toISOString() });
      resolve({ providerId: 'late-provider-id' });
    }, 40);
  }) });
  const a = await f.contact(f.channels.alice);
  const result = await f.request('POST', `/api/conversations/${a.conversation.id}/messages`, { text: 'Late test only', clientRequestId: randomUUID() }, f.cookies.alice);
  assert.equal(result.data.message.status, 'unknown');
  await new Promise(resolve => setTimeout(resolve, 40));
  const current = f.app.db.prepare('SELECT * FROM messages WHERE id=?').get(result.data.message.id);
  assert.equal(current.status, 'sent'); assert.equal(current.provider_id, 'late-provider-id');
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM messages').get().n, 1);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM contacts').get().n, 1);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM conversations').get().n, 1);
  assert.equal(f.sends.length, 1);
});

test('notes do not replace the last real message used to detect waiting customers', async t => {
  const f = await fixture(t); const a = await f.contact(f.channels.alice);
  f.app.ingestMessage({ channelId: f.channels.alice.id, providerId: 'waiting-customer', direction: 'in', phone: a.contact.phone, type: 'text', text: 'Waiting customer test', timestamp: new Date(Date.now() - 1000).toISOString() });
  await f.request('POST', `/api/conversations/${a.conversation.id}/notes`, { text: 'Internal note only' }, f.cookies.alice);
  const boot = (await f.request('GET', '/api/bootstrap', undefined, f.cookies.alice)).data;
  assert.equal(boot.conversations[0].lastMessage.direction, 'in');
});

test('API login rate limiting and static file allowlist reject unsafe requests', async t => {
  const f = await fixture(t);
  for (let i = 0; i < 8; i++) assert.equal((await f.request('POST', '/api/auth/login', { email: 'missing@example.test', password: 'wrong' })).status, 401);
  assert.equal((await f.request('POST', '/api/auth/login', { email: 'missing@example.test', password: 'wrong' })).status, 429);
  assert.equal((await f.request('GET', '/server/db.mjs')).status, 404);
  assert.equal((await f.request('GET', '/var/crm.sqlite')).status, 404);
});

test('initial setup is disabled without a sufficiently long server secret and rejects wrong tokens', async t => {
  const candidate = 'test-only-setup-token-00000000000000000000000000';
  for (const configured of [undefined, '', 'too-short', candidate]) {
    const app = createApp({ dbPath: ':memory:', origin, env: { CRM_SETUP_TOKEN: configured } });
    t.after(() => app.close()); const request = appRequest(app);
    const token = configured === candidate ? 'wrong-but-long-enough-test-token-000000000' : candidate;
    const status = await request('POST', '/api/setup/status', { token });
    const created = await request('POST', '/api/setup', { token, name: 'Test Admin', email: 'admin@example.test', password });
    assert.equal(status.status, 403); assert.equal(created.status, 403);
    assert.deepEqual(status.data, { error: { code: 'SETUP_UNAVAILABLE', message: 'Configuração inicial indisponível.' } });
    assert.equal(JSON.stringify(created.data).includes(token), false);
    assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 0);
  }
});

test('first admin setup validates credentials, creates an authenticated session and permanently closes the gate', async t => {
  const token = 'test-only-setup-token-11111111111111111111111111';
  const app = createApp({ dbPath: ':memory:', origin, env: { CRM_SETUP_TOKEN: token } });
  t.after(() => app.close()); const request = appRequest(app);
  assert.equal((await request('POST', '/api/setup/status', { token }, undefined, { origin: 'https://attacker.example' })).status, 403);
  assert.deepEqual((await request('POST', '/api/setup/status', { token })).data, { available: true });
  const weak = await request('POST', '/api/setup', { token, name: 'Test Admin', email: 'admin@example.test', password: 'short' });
  assert.equal(weak.status, 400); assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 0);
  const created = await request('POST', '/api/setup', { token, name: 'Test Admin', email: 'admin@example.test', password });
  assert.equal(created.status, 201); assert.equal(created.data.user.role, 'admin'); assert.ok(created.cookie);
  assert.match(created.headers.get('set-cookie'), /HttpOnly/);
  const session = await request('GET', '/api/session', undefined, created.cookie);
  assert.equal(session.data.user.id, created.data.user.id);
  const boot = await request('GET', '/api/bootstrap', undefined, created.cookie);
  assert.equal(boot.status, 200); assert.equal(boot.data.users.length, 1);
  assert.equal(JSON.stringify(boot.data).includes(token), false); assert.equal(JSON.stringify(boot.data).includes(password), false); assert.equal(JSON.stringify(boot.data).includes('password_hash'), false);
  const audit = app.db.prepare('SELECT * FROM activity').all();
  assert.equal(audit.length, 1); assert.equal(audit[0].kind, 'initial_admin_created'); assert.equal(JSON.stringify(audit).includes(token), false);
  for (const active of [1, 0]) {
    app.db.prepare('UPDATE users SET active=?').run(active);
    assert.equal((await request('POST', '/api/setup/status', { token })).status, 403);
    assert.equal((await request('POST', '/api/setup', { token, name: 'Second Admin', email: 'second@example.test', password })).status, 403);
  }
  assert.equal(app.db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin'").get().n, 1);
});

test('concurrent setup requests through separate app instances create exactly one admin', async t => {
  const root = mkdtempSync(join(tmpdir(), 'bazepay-crm-setup-test-'));
  const token = 'test-only-setup-token-22222222222222222222222222';
  const options = { dbPath: join(root, 'crm.sqlite'), origin, env: { CRM_SETUP_TOKEN: token } };
  const first = createApp(options), second = createApp(options);
  t.after(async () => { await first.close(); await second.close(); rmSync(root, { recursive: true, force: true }); });
  const results = await Promise.all([
    appRequest(first)('POST', '/api/setup', { token, name: 'First contender', email: 'first@example.test', password }),
    appRequest(second)('POST', '/api/setup', { token, name: 'Second contender', email: 'second@example.test', password }),
  ]);
  assert.deepEqual(results.map(r => r.status).sort(), [201, 403]);
  assert.equal(first.db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin'").get().n, 1);
  assert.equal(second.db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 1);
});
