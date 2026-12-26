import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createApp } from '../server/app.mjs';
import { createUser } from '../server/db.mjs';

const origin = 'https://archive.example.test';
const password = 'Archive-test-only-password-2026!';

async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'crm-archive-'));
  const disconnects = [], providerSessions = new Map();
  const whatsapp = { getStatus() { return { status: 'connected' }; }, async disconnect(id) { disconnects.push(id); providerSessions.delete(id); }, async close() {} };
  const app = createApp({ dbPath: join(dir, 'crm.sqlite'), origin, env: { CRM_PUSH_ENABLED: 'false' }, whatsapp });
  t.after(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); });
  async function request(method, path, body, cookie) {
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
    Object.assign(req, { method, url: path, headers: { ...(body === undefined ? {} : { origin, 'content-type': 'application/json' }), ...(cookie ? { cookie } : {}) }, socket: { remoteAddress: '192.0.2.66' } });
    const headers = new Headers(), chunks = []; let status;
    const res = { headersSent: false, setHeader(k, v) { headers.set(k, v); }, writeHead(s, h = {}) { status = s; Object.entries(h).forEach(([k, v]) => headers.set(k, v)); this.headersSent = true; }, write(v) { chunks.push(Buffer.from(v)); return true; }, end(v) { if (v !== undefined) chunks.push(Buffer.from(v)); } };
    await app.handler(req, res);
    const bytes = Buffer.concat(chunks);
    return { status, headers, data: bytes.length ? JSON.parse(bytes.toString()) : null, cookie: headers.get('set-cookie')?.split(';')[0] };
  }
  const users = {}, cookies = {};
  for (const [key, role] of [['admin', 'admin'], ['triage', 'admin'], ['alice', 'manager'], ['bob', 'manager']]) {
    users[key] = createUser(app.db, { name: `Fixture ${key}`, email: `${key}@archive.example.test`, password, role });
    const login = await request('POST', '/api/auth/login', { email: users[key].email, password });
    assert.equal(login.status, 200); cookies[key] = login.cookie;
  }
  async function resources(key = 'alice') {
    const channel = (await request('POST', '/api/channels', { name: 'Canal sintético preservado', managerId: users[key].id }, cookies.admin)).data.channel;
    providerSessions.set(channel.id, 'synthetic-existing-session');
    const contact = (await request('POST', '/api/contacts', { name: 'Seller sintético preservado', phone: '5511999997777', channelId: channel.id }, cookies.admin)).data;
    app.ingestMessage({ channelId: channel.id, providerId: `synthetic-message-${key}`, phone: contact.contact.phone, direction: 'in', type: 'text', text: 'Histórico de teste preservado', timestamp: new Date().toISOString() });
    const pending = (await request('POST', '/api/tasks', { managerId: users[key].id, title: 'Tarefa pendente', dueAt: new Date().toISOString() }, cookies.admin)).data.task;
    const done = (await request('POST', '/api/tasks', { managerId: users[key].id, title: 'Tarefa concluída', dueAt: new Date().toISOString() }, cookies.admin)).data.task;
    await request('PATCH', `/api/tasks/${done.id}`, { completed: true }, cookies.admin);
    return { channel, ...contact, pending, done };
  }
  async function ticket() {
    const result = await request('POST', '/api/tickets', { title: 'Chamado sintético', description: 'Preservação do histórico interno.', clientRequestId: randomUUID() }, cookies.bob);
    assert.equal(result.status, 201); return result.data.ticket;
  }
  function push(key) {
    const id = randomUUID(), at = new Date().toISOString(), session = app.db.prepare('SELECT token_hash FROM sessions WHERE user_id=?').get(users[key].id);
    app.db.prepare('INSERT INTO push_subscriptions(id,user_id,device_id,endpoint,p256dh,auth,session_hash,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)').run(id, users[key].id, randomUUID(), `https://fcm.googleapis.com/fcm/send/synthetic-${id}`, 'synthetic-key', 'synthetic-auth', session.token_hash, at, at);
    return id;
  }
  return { app, users, cookies, request, resources, ticket, push, disconnects, providerSessions };
}

test('archive transfers operational ownership atomically, preserves all data and WhatsApp session IDs, and revokes only the removed person', async t => {
  const f = await fixture(t), data = await f.resources();
  f.push('alice'); f.push('bob');
  const passwordHash = f.app.db.prepare('SELECT password_hash FROM users WHERE id=?').get(f.users.alice.id).password_hash;
  const message = f.app.db.prepare('SELECT * FROM messages WHERE conversation_id=?').get(data.conversation.id);
  const result = await f.request('POST', `/api/users/${f.users.alice.id}/archive`, { replacementId: f.users.bob.id }, f.cookies.admin);
  assert.equal(result.status, 200);
  assert.deepEqual(result.data.transferred, { conversations: 1, tasks: 1, channels: 1, tickets: 0 });
  assert.equal(result.data.user.active, false); assert.ok(Date.parse(result.data.user.archivedAt));
  assert.equal(f.app.db.prepare('SELECT assignee_id FROM conversations WHERE id=?').get(data.conversation.id).assignee_id, f.users.bob.id);
  assert.equal(f.app.db.prepare('SELECT manager_id FROM channels WHERE id=?').get(data.channel.id).manager_id, f.users.bob.id);
  assert.equal(f.app.db.prepare('SELECT manager_id FROM tasks WHERE id=?').get(data.pending.id).manager_id, f.users.bob.id);
  assert.equal(f.app.db.prepare('SELECT manager_id FROM tasks WHERE id=?').get(data.done.id).manager_id, f.users.alice.id);
  assert.deepEqual(f.app.db.prepare('SELECT * FROM messages WHERE id=?').get(message.id), message);
  assert.equal(f.app.db.prepare('SELECT name FROM contacts WHERE id=?').get(data.contact.id).name, data.contact.name);
  assert.equal(f.app.db.prepare('SELECT password_hash FROM users WHERE id=?').get(f.users.alice.id).password_hash, passwordHash);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id=?').get(f.users.alice.id).n, 0);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id=?').get(f.users.alice.id).n, 0);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id=?').get(f.users.bob.id).n, 1);
  assert.deepEqual(f.disconnects, []);
  assert.equal(f.providerSessions.get(data.channel.id), 'synthetic-existing-session');
  assert.ok(f.app.getChannelIds().includes(data.channel.id));
  assert.equal((await f.request('GET', '/api/bootstrap', undefined, f.cookies.alice)).status, 401);
  assert.equal((await f.request('POST', '/api/auth/login', { email: f.users.alice.email, password })).status, 401);
  const bob = await f.request('GET', '/api/bootstrap', undefined, f.cookies.bob);
  assert.equal(bob.data.channels.find(c => c.id === data.channel.id).managerName, f.users.bob.name);
  assert.equal(bob.data.conversations.some(c => c.id === data.conversation.id), true);
  const admin = await f.request('GET', '/api/bootstrap', undefined, f.cookies.admin);
  assert.equal(admin.data.users.find(user => user.id === f.users.alice.id).archivedAt, result.data.user.archivedAt);
  const again = await f.request('POST', `/api/users/${f.users.alice.id}/archive`, {}, f.cookies.admin);
  assert.deepEqual(again.data.transferred, { conversations: 0, tasks: 0, channels: 0, tickets: 0 });
});

test('archive moves assigned tickets to a replacement admin or clears assignment for a manager without changing creator/history', async t => {
  for (const replacement of ['admin', 'alice']) {
    const f = await fixture(t), data = await f.resources('triage'), ticket = await f.ticket();
    await f.request('PATCH', `/api/tickets/${ticket.id}`, { assignedToId: f.users.triage.id }, f.cookies.admin);
    const before = (await f.request('GET', `/api/tickets/${ticket.id}`, undefined, f.cookies.admin)).data;
    const result = await f.request('POST', `/api/users/${f.users.triage.id}/archive`, { replacementId: f.users[replacement].id }, f.cookies.admin);
    assert.equal(result.status, 200); assert.equal(result.data.transferred.tickets, 1);
    const after = (await f.request('GET', `/api/tickets/${ticket.id}`, undefined, f.cookies.bob)).data;
    assert.equal(after.ticket.createdById, before.ticket.createdById);
    assert.equal(after.ticket.createdByName, before.ticket.createdByName);
    assert.deepEqual(after.events.slice(0, -1), before.events);
    assert.equal(after.events.at(-1).kind, 'assignment_changed');
    assert.equal(after.events.at(-1).actorId, f.users.admin.id);
    assert.equal(after.ticket.assignedToId, replacement === 'admin' ? f.users.admin.id : null);
    assert.equal(f.app.db.prepare('SELECT manager_id FROM channels WHERE id=?').get(data.channel.id).manager_id, f.users[replacement].id);
    assert.deepEqual(f.disconnects, []);
  }
});

test('archive is master-only, protects self and last master, and requires an eligible replacement when work exists', async t => {
  const f = await fixture(t), path = `/api/users/${f.users.alice.id}/archive`;
  await f.resources();
  assert.equal((await f.request('POST', path, {}, f.cookies.bob)).status, 403);
  assert.equal((await f.request('POST', path, {})).status, 401);
  assert.equal((await f.request('POST', `/api/users/${f.users.admin.id}/archive`, {}, f.cookies.admin)).data.error.code, 'SELF_ARCHIVE_FORBIDDEN');
  f.app.db.prepare('UPDATE users SET active=0 WHERE id=?').run(f.users.triage.id);
  assert.equal((await f.request('POST', `/api/users/${f.users.admin.id}/archive`, {}, f.cookies.admin)).data.error.code, 'LAST_ACTIVE_ADMIN');
  assert.equal((await f.request('POST', path, {}, f.cookies.admin)).data.error.code, 'REPLACEMENT_REQUIRED');
  for (const replacementId of [f.users.alice.id, f.users.triage.id, randomUUID()]) assert.equal((await f.request('POST', path, { replacementId }, f.cookies.admin)).data.error.code, 'INVALID_REPLACEMENT');
  f.app.db.prepare("UPDATE users SET approval_status='pending' WHERE id=?").run(f.users.bob.id);
  assert.equal((await f.request('POST', path, { replacementId: f.users.bob.id }, f.cookies.admin)).status, 400);
  f.app.db.prepare("UPDATE users SET approval_status='approved',archived_at=? WHERE id=?").run(new Date().toISOString(), f.users.bob.id);
  assert.equal((await f.request('POST', path, { replacementId: f.users.bob.id }, f.cookies.admin)).status, 400);
  assert.equal((await f.request('POST', path, { active: false }, f.cookies.admin)).status, 400);
  assert.equal(f.app.db.prepare('SELECT archived_at FROM users WHERE id=?').get(f.users.alice.id).archived_at, null);
});

test('restore preserves credentials, does not resurrect sessions or old assignments, and legacy activate/approve cannot bypass archive', async t => {
  const f = await fixture(t), resources = await f.resources();
  await f.request('POST', `/api/users/${f.users.alice.id}/archive`, { replacementId: f.users.bob.id }, f.cookies.admin);
  for (const active of [true, false]) assert.equal((await f.request('PATCH', `/api/users/${f.users.alice.id}`, { active }, f.cookies.admin)).data.error.code, 'USER_ARCHIVED');
  assert.equal((await f.request('POST', `/api/users/${f.users.alice.id}/approve`, {}, f.cookies.admin)).data.error.code, 'USER_ARCHIVED');
  assert.equal((await f.request('POST', `/api/users/${f.users.alice.id}/restore`, {}, f.cookies.bob)).status, 403);
  const restored = await f.request('POST', `/api/users/${f.users.alice.id}/restore`, {}, f.cookies.admin);
  assert.equal(restored.status, 200); assert.equal(restored.data.user.archivedAt, null); assert.equal(restored.data.user.active, true);
  assert.equal(restored.cookie, undefined);
  assert.equal((await f.request('GET', '/api/bootstrap', undefined, f.cookies.alice)).status, 401);
  const login = await f.request('POST', '/api/auth/login', { email: f.users.alice.email, password });
  assert.equal(login.status, 200);
  assert.equal((await f.request('GET', `/api/conversations/${resources.conversation.id}/messages`, undefined, login.cookie)).status, 404);
  const pending = createUser(f.app.db, { name: 'Fixture pending', email: 'pending@archive.example.test', password, approvalStatus: 'pending' });
  await f.request('POST', `/api/users/${pending.id}/archive`, {}, f.cookies.admin);
  assert.equal((await f.request('POST', `/api/users/${pending.id}/approve`, {}, f.cookies.admin)).status, 409);
  const pendingRestore = await f.request('POST', `/api/users/${pending.id}/restore`, {}, f.cookies.admin);
  assert.equal(pendingRestore.data.user.active, false); assert.equal(pendingRestore.data.user.approvalStatus, 'pending');
  assert.equal((await f.request('POST', `/api/users/${pending.id}/approve`, {}, f.cookies.admin)).data.user.active, true);
  await f.request('PATCH', `/api/users/${f.users.bob.id}`, { active: false }, f.cookies.admin);
  const stillPaused = await f.request('POST', `/api/users/${f.users.bob.id}/restore`, {}, f.cookies.admin);
  assert.equal(stillPaused.data.user.active, false, 'restore must not reactivate an account that was never archived');
});

test('an activation-pending admin remains inactive after restore and cannot bypass the invitation through archive', async t => {
  const f = await fixture(t);
  f.app.db.prepare('UPDATE users SET active=0,admin_activation_required=1 WHERE id=?').run(f.users.triage.id);
  assert.equal((await f.request('POST', `/api/users/${f.users.triage.id}/archive`, {}, f.cookies.admin)).status, 200);
  const result = await f.request('POST', `/api/users/${f.users.triage.id}/restore`, {}, f.cookies.admin);
  assert.equal(result.status, 200); assert.equal(result.data.user.archivedAt, null); assert.equal(result.data.user.active, false);
  assert.equal(f.app.db.prepare('SELECT admin_activation_required FROM users WHERE id=?').get(f.users.triage.id).admin_activation_required, 1);
  assert.equal((await f.request('POST', '/api/auth/login', { email: f.users.triage.email, password })).data.error.code, 'ADMIN_ACTIVATION_REQUIRED');
});

test('failed ticket audit insertion rolls back archive, transfers, session and push revocation together', async t => {
  const f = await fixture(t), data = await f.resources('triage'), ticket = await f.ticket();
  await f.request('PATCH', `/api/tickets/${ticket.id}`, { assignedToId: f.users.triage.id }, f.cookies.admin);
  f.push('triage');
  const beforeUser = f.app.db.prepare('SELECT * FROM users WHERE id=?').get(f.users.triage.id);
  const beforeEvents = f.app.db.prepare('SELECT COUNT(*) AS n FROM ticket_events WHERE ticket_id=?').get(ticket.id).n;
  f.app.db.exec("CREATE TRIGGER synthetic_archive_failure BEFORE INSERT ON ticket_events WHEN NEW.kind='assignment_changed' BEGIN SELECT RAISE(ABORT,'synthetic archive rollback'); END");
  const result = await f.request('POST', `/api/users/${f.users.triage.id}/archive`, { replacementId: f.users.bob.id }, f.cookies.admin);
  assert.equal(result.status, 500);
  assert.deepEqual(f.app.db.prepare('SELECT * FROM users WHERE id=?').get(f.users.triage.id), beforeUser);
  assert.equal(f.app.db.prepare('SELECT assignee_id FROM conversations WHERE id=?').get(data.conversation.id).assignee_id, f.users.triage.id);
  assert.equal(f.app.db.prepare('SELECT manager_id FROM channels WHERE id=?').get(data.channel.id).manager_id, f.users.triage.id);
  assert.equal(f.app.db.prepare('SELECT manager_id FROM tasks WHERE id=?').get(data.pending.id).manager_id, f.users.triage.id);
  assert.equal(f.app.db.prepare('SELECT assigned_to_id FROM tickets WHERE id=?').get(ticket.id).assigned_to_id, f.users.triage.id);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM ticket_events WHERE ticket_id=?').get(ticket.id).n, beforeEvents);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id=?').get(f.users.triage.id).n, 1);
  assert.equal((await f.request('GET', '/api/bootstrap', undefined, f.cookies.triage)).status, 200);
  assert.deepEqual(f.disconnects, []);
});
