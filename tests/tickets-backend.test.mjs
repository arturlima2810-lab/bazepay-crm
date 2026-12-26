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

const origin = 'https://tickets.example.test';
const password = 'Tickets-test-only-password-2026!';
const input = (extra = {}) => ({ title: 'Dúvida de seller sintético', description: 'Solicitação interna de teste, sem dados reais.', clientRequestId: randomUUID(), ...extra });

async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'crm-tickets-'));
  const dbPath = join(dir, 'crm.sqlite');
  const open = () => createApp({ dbPath, origin, env: { CRM_PUSH_ENABLED: 'false' } });
  let app = open();
  t.after(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); });
  async function request(method, path, body, cookie, extra = {}) {
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
    Object.assign(req, { method, url: path, headers: { ...(body === undefined ? {} : { origin, 'content-type': 'application/json' }), ...(cookie ? { cookie } : {}), ...extra }, socket: { remoteAddress: '192.0.2.55' } });
    const headers = new Headers(), chunks = []; let status;
    const res = { headersSent: false, setHeader(k, v) { headers.set(k, v); }, writeHead(s, h = {}) { status = s; Object.entries(h).forEach(([k, v]) => headers.set(k, v)); this.headersSent = true; }, write(v) { chunks.push(Buffer.from(v)); return true; }, end(v) { if (v !== undefined) chunks.push(Buffer.from(v)); } };
    await app.handler(req, res);
    const bytes = Buffer.concat(chunks);
    return { status, headers, data: bytes.length ? JSON.parse(bytes.toString()) : null, cookie: headers.get('set-cookie')?.split(';')[0] };
  }
  const users = {}, cookies = {};
  for (const [key, role] of [['admin', 'admin'], ['triage', 'admin'], ['alice', 'manager'], ['bob', 'manager']]) {
    users[key] = createUser(app.db, { name: `Fixture ${key}`, email: `${key}@tickets.example.test`, password, role });
    const login = await request('POST', '/api/auth/login', { email: users[key].email, password });
    assert.equal(login.status, 200); cookies[key] = login.cookie;
  }
  async function create(body = input(), cookie = cookies.alice) { return request('POST', '/api/tickets', body, cookie); }
  async function contact(owner = 'alice', number = '5511999991111') {
    const channel = await request('POST', '/api/channels', { name: `Canal ${owner}`, managerId: users[owner].id }, cookies.admin);
    assert.equal(channel.status, 201);
    const response = await request('POST', '/api/contacts', { name: 'Seller sintético', phone: number, channelId: channel.data.channel.id }, cookies.admin);
    assert.equal(response.status, 201);
    return { ...response.data, channel: channel.data.channel };
  }
  async function stream(cookie) {
    const req = Readable.from([]);
    Object.assign(req, { method: 'GET', url: '/api/events', headers: { cookie }, socket: { remoteAddress: '192.0.2.55' } });
    const chunks = [], res = new EventEmitter();
    Object.assign(res, { writableLength: 0, headersSent: false, setHeader() {}, writeHead(status) { res.status = status; res.headersSent = true; }, write(value) { chunks.push(String(value)); return true; }, end() { res.ended = true; } });
    await app.handler(req, res);
    assert.equal(res.status, 200);
    return { get text() { return chunks.join(''); } };
  }
  return { get app() { return app; }, users, cookies, request, create, contact, stream, async restart() { await app.close(); app = open(); } };
}

test('tickets work without WhatsApp, issue persistent protocols and preserve an immutable author/history on restart', async t => {
  const f = await fixture(t);
  const first = await f.create(input());
  assert.equal(first.status, 201);
  assert.equal(first.data.ticket.number, 1);
  assert.equal(first.data.ticket.createdById, f.users.alice.id);
  assert.equal(first.data.ticket.createdByName, f.users.alice.name);
  assert.equal(first.data.ticket.status, 'open');
  assert.equal(first.data.ticket.priority, 'normal');
  assert.equal(first.data.ticket.department, 'Triagem');
  assert.equal(first.data.ticket.assignedToId, null);
  assert.equal(first.data.events[0].actorName, f.users.alice.name);
  assert.deepEqual(first.data.events.map(event => event.kind), ['created']);
  const id = first.data.ticket.id;
  await f.request('POST', `/api/tickets/${id}/comments`, { text: 'Complemento que deve persistir.', clientRequestId: randomUUID() }, f.cookies.alice);
  f.app.db.prepare('UPDATE users SET name=? WHERE id=?').run('Nome alterado depois', f.users.alice.id);
  assert.throws(() => f.app.db.prepare('UPDATE tickets SET created_by_id=? WHERE id=?').run(f.users.bob.id, id), /immutable/);
  assert.throws(() => f.app.db.prepare('UPDATE ticket_events SET text=? WHERE ticket_id=?').run('editado', id), /immutable/);
  assert.throws(() => f.app.db.prepare('DELETE FROM ticket_events WHERE ticket_id=?').run(id), /immutable/);
  assert.throws(() => f.app.db.prepare('DELETE FROM tickets WHERE id=?').run(id), /cannot be deleted/);
  await f.restart();
  const detail = await f.request('GET', `/api/tickets/${id}`, undefined, f.cookies.alice);
  assert.equal(detail.status, 200);
  assert.equal(detail.data.ticket.createdByName, 'Fixture alice');
  assert.equal(detail.data.events[0].actorName, 'Fixture alice');
  assert.equal(detail.data.events[1].text, 'Complemento que deve persistir.');
  const next = await f.create();
  assert.equal(next.data.ticket.number, 2);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM channels').get().n, 0);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM push_deliveries').get().n, 0);
});

test('manager lists, bootstrap, detail and comments are creator-only while masters see every ticket', async t => {
  const f = await fixture(t);
  const a = await f.create(input({ title: 'Privado de Alice' }));
  const b = await f.create(input({ title: 'Privado de Bob' }), f.cookies.bob);
  for (const path of ['/api/tickets', '/api/bootstrap']) {
    const own = await f.request('GET', path, undefined, f.cookies.alice);
    assert.equal(own.status, 200);
    assert.deepEqual(own.data.tickets.map(ticket => ticket.id), [a.data.ticket.id]);
    assert.doesNotMatch(JSON.stringify(own.data.tickets), /Privado de Bob|bob@tickets/);
    assert.equal('description' in own.data.tickets[0], false);
    assert.equal('resolution' in own.data.tickets[0], false);
    const all = await f.request('GET', path, undefined, f.cookies.admin);
    assert.equal(all.data.tickets.length, 2);
  }
  const id = b.data.ticket.id;
  assert.equal((await f.request('GET', `/api/tickets/${id}`, undefined, f.cookies.alice)).status, 404);
  assert.equal((await f.request('POST', `/api/tickets/${id}/comments`, { text: 'Não autorizado', clientRequestId: randomUUID() }, f.cookies.alice)).status, 404);
  assert.equal((await f.request('PATCH', `/api/tickets/${a.data.ticket.id}`, { status: 'resolved', resolution: 'Injeção' }, f.cookies.alice)).status, 403);
  assert.equal((await f.request('DELETE', `/api/tickets/${a.data.ticket.id}`, {}, f.cookies.alice)).status, 404);
  assert.equal((await f.request('GET', `/api/tickets/${id}`, undefined, f.cookies.admin)).status, 200);
  assert.equal((await f.request('GET', '/api/tickets')).status, 401);
});

test('create and comment retries are idempotent per creator and reject conflicting payloads without extra events', async t => {
  const f = await fixture(t), body = input();
  const simultaneous = await Promise.all([f.create(body), f.create(body)]);
  assert.deepEqual(simultaneous.map(response => response.status).sort(), [200, 201]);
  const id = simultaneous[0].data.ticket.id;
  assert.equal(simultaneous[1].data.ticket.id, id);
  assert.equal((await f.create({ ...body, title: 'Outro conteúdo' })).status, 409);
  const other = await f.create(body, f.cookies.bob);
  assert.equal(other.status, 201);
  assert.notEqual(other.data.ticket.id, id);
  const comment = { text: 'Comentário idempotente', clientRequestId: randomUUID() };
  const results = await Promise.all([f.request('POST', `/api/tickets/${id}/comments`, comment, f.cookies.alice), f.request('POST', `/api/tickets/${id}/comments`, comment, f.cookies.alice)]);
  assert.deepEqual(results.map(response => response.status).sort(), [200, 201]);
  assert.equal((await f.request('POST', `/api/tickets/${id}/comments`, { ...comment, text: 'Alterado' }, f.cookies.alice)).status, 409);
  const masterComment = await f.request('POST', `/api/tickets/${id}/comments`, comment, f.cookies.admin);
  assert.equal(masterComment.status, 201);
  assert.equal(masterComment.data.events.filter(event => event.kind === 'created').length, 1);
  assert.equal(masterComment.data.events.filter(event => event.kind === 'comment').length, 2);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM tickets').get().n, 2);
});

test('master triage records every change and resolution, validates assignees, and preserves old resolutions when reopening', async t => {
  const f = await fixture(t), created = await f.create(), id = created.data.ticket.id;
  for (const assignedToId of [f.users.alice.id, randomUUID()]) assert.equal((await f.request('PATCH', `/api/tickets/${id}`, { assignedToId }, f.cookies.admin)).status, 400);
  for (const state of [{ active: 0, approval: 'approved', activation: 0 }, { active: 1, approval: 'pending', activation: 0 }, { active: 1, approval: 'approved', activation: 1 }]) {
    f.app.db.prepare('UPDATE users SET active=?,approval_status=?,admin_activation_required=? WHERE id=?').run(state.active, state.approval, state.activation, f.users.triage.id);
    assert.equal((await f.request('PATCH', `/api/tickets/${id}`, { assignedToId: f.users.triage.id }, f.cookies.admin)).status, 400);
  }
  f.app.db.prepare("UPDATE users SET active=1,approval_status='approved',admin_activation_required=0 WHERE id=?").run(f.users.triage.id);
  const triage = await f.request('PATCH', `/api/tickets/${id}`, { status: 'in_progress', priority: 'high', department: 'Financeiro', assignedToId: f.users.triage.id }, f.cookies.admin);
  assert.equal(triage.status, 200);
  assert.equal(triage.data.ticket.assignedToName, f.users.triage.name);
  assert.deepEqual(triage.data.events.map(event => event.kind), ['created', 'status_changed', 'priority_changed', 'department_changed', 'assignment_changed']);
  assert.equal((await f.request('PATCH', `/api/tickets/${id}`, { status: 'resolved' }, f.cookies.admin)).data.error.code, 'TICKET_RESOLUTION_REQUIRED');
  const resolved = await f.request('PATCH', `/api/tickets/${id}`, { status: 'resolved', resolution: 'Orientação enviada ao gerente pelo chamado.' }, f.cookies.admin);
  assert.equal(resolved.status, 200);
  assert.ok(Date.parse(resolved.data.ticket.resolvedAt));
  assert.equal(resolved.data.events.at(-1).kind, 'resolved');
  const same = await f.request('PATCH', `/api/tickets/${id}`, { status: 'resolved' }, f.cookies.admin);
  assert.equal(same.data.events.length, resolved.data.events.length);
  const reopened = await f.request('PATCH', `/api/tickets/${id}`, { status: 'waiting', assignedToId: null }, f.cookies.admin);
  assert.equal(reopened.data.ticket.resolvedAt, null);
  assert.equal(reopened.data.ticket.resolution, null);
  assert.equal(reopened.data.ticket.assignedToId, null);
  assert.equal(reopened.data.events.some(event => event.kind === 'resolved' && event.text === 'Orientação enviada ao gerente pelo chamado.'), true);
  assert.equal((await f.request('PATCH', `/api/tickets/${id}`, { status: 'resolved' }, f.cookies.admin)).status, 400);
});

test('seller links require an authorized direct contact and snapshots never grant access after a transfer', async t => {
  const f = await fixture(t), seller = await f.contact();
  const body = input({ contactId: seller.contact.id });
  const created = await f.create(body), id = created.data.ticket.id;
  assert.equal(created.status, 201);
  assert.equal(created.data.ticket.sellerName, seller.contact.name);
  assert.equal(created.data.ticket.sellerPhone, seller.contact.phone);
  assert.equal((await f.create(input({ contactId: seller.contact.id }), f.cookies.bob)).status, 404);
  await f.request('PATCH', `/api/conversations/${seller.conversation.id}/assignee`, { assigneeId: f.users.bob.id }, f.cookies.admin);
  assert.equal((await f.request('GET', `/api/conversations/${seller.conversation.id}/messages`, undefined, f.cookies.alice)).status, 404);
  const original = await f.create(body);
  assert.equal(original.status, 200); assert.equal(original.data.ticket.id, id);
  assert.equal((await f.create(input({ contactId: seller.contact.id }))).status, 404);
  assert.equal((await f.request('GET', `/api/tickets/${id}`, undefined, f.cookies.bob)).status, 404);
  assert.equal((await f.request('GET', `/api/tickets/${id}`, undefined, f.cookies.alice)).data.ticket.sellerName, seller.contact.name);
  f.app.ingestMessage({ channelId: seller.channel.id, providerId: 'synthetic-group-ticket', externalId: '120363999999999999@g.us', chatType: 'group', direction: 'in', type: 'text', text: 'Fixture de grupo', name: 'Grupo sintético', timestamp: new Date().toISOString(), historical: true });
  const group = f.app.db.prepare("SELECT id FROM contacts WHERE chat_type='group'").get();
  const rejected = await f.create(input({ contactId: group.id }), f.cookies.admin);
  assert.equal(rejected.status, 400); assert.equal(rejected.data.error.code, 'INVALID_TICKET_CONTACT');
});

test('a new manager comment reopens a resolved ticket once while admin comments and idempotent old retries preserve its status', async t => {
  const f = await fixture(t), created = await f.create(), id = created.data.ticket.id;
  await f.request('PATCH', `/api/tickets/${id}`, { status: 'resolved', resolution: 'Primeira resolução preservada.', department: 'Financeiro', assignedToId: f.users.triage.id }, f.cookies.admin);
  const adminComment = await f.request('POST', `/api/tickets/${id}/comments`, { text: 'Comentário do administrador.', clientRequestId: randomUUID() }, f.cookies.admin);
  assert.equal(adminComment.data.ticket.status, 'resolved');
  const comment = { text: 'Ainda preciso de ajuda com este problema.', clientRequestId: randomUUID() };
  const reopened = await f.request('POST', `/api/tickets/${id}/comments`, comment, f.cookies.alice);
  assert.equal(reopened.status, 201);
  assert.equal(reopened.data.ticket.status, 'open');
  assert.equal(reopened.data.ticket.resolution, null); assert.equal(reopened.data.ticket.resolvedAt, null);
  assert.equal(reopened.data.ticket.department, 'Financeiro'); assert.equal(reopened.data.ticket.assignedToId, f.users.triage.id);
  assert.deepEqual(reopened.data.events.slice(-2).map(event => event.kind), ['status_changed', 'comment']);
  assert.equal(reopened.data.events.some(event => event.kind === 'resolved' && event.text === 'Primeira resolução preservada.'), true);
  const duplicate = await f.request('POST', `/api/tickets/${id}/comments`, comment, f.cookies.alice);
  assert.equal(duplicate.status, 200); assert.equal(duplicate.data.events.length, reopened.data.events.length);
  const closedAgain = await f.request('PATCH', `/api/tickets/${id}`, { status: 'resolved', resolution: 'Segunda resolução preservada.' }, f.cookies.admin);
  const oldRetry = await f.request('POST', `/api/tickets/${id}/comments`, comment, f.cookies.alice);
  assert.equal(oldRetry.status, 200); assert.equal(oldRetry.data.ticket.status, 'resolved');
  assert.equal(oldRetry.data.events.length, closedAgain.data.events.length);
  assert.equal(oldRetry.data.ticket.resolution, 'Segunda resolução preservada.');
});

test('ticket creation, comments and master changes roll back atomically if an audit insert fails', async t => {
  const f = await fixture(t);
  f.app.db.exec("CREATE TRIGGER synthetic_ticket_failure BEFORE INSERT ON ticket_events BEGIN SELECT RAISE(ABORT,'synthetic test failure'); END");
  assert.equal((await f.create()).status, 500);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM tickets').get().n, 0);
  f.app.db.exec('DROP TRIGGER synthetic_ticket_failure');
  const created = await f.create(), id = created.data.ticket.id;
  assert.equal(created.data.ticket.number, 1);
  const before = f.app.db.prepare('SELECT * FROM tickets WHERE id=?').get(id);
  f.app.db.exec("CREATE TRIGGER synthetic_ticket_failure BEFORE INSERT ON ticket_events BEGIN SELECT RAISE(ABORT,'synthetic test failure'); END");
  assert.equal((await f.request('PATCH', `/api/tickets/${id}`, { status: 'in_progress', priority: 'urgent' }, f.cookies.admin)).status, 500);
  assert.equal((await f.request('POST', `/api/tickets/${id}/comments`, { text: 'Rollback de comentário', clientRequestId: randomUUID() }, f.cookies.alice)).status, 500);
  assert.deepEqual(f.app.db.prepare('SELECT * FROM tickets WHERE id=?').get(id), before);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM ticket_events WHERE ticket_id=?').get(id).n, 1);
});

test('ticket SSE only invalidates creator and master views with an empty payload and no OS push', async t => {
  const f = await fixture(t);
  const alice = await f.stream(f.cookies.alice), bob = await f.stream(f.cookies.bob), admin = await f.stream(f.cookies.admin);
  const created = await f.create(input({ title: 'Não transportar título pelo SSE' }));
  assert.match(alice.text, /event: change\ndata: \{\}/);
  assert.match(admin.text, /event: change\ndata: \{\}/);
  assert.doesNotMatch(bob.text, /event: change/);
  assert.doesNotMatch(alice.text, /Não transportar|ticket|description|seller/);
  await f.request('PATCH', `/api/tickets/${created.data.ticket.id}`, { department: 'Financeiro' }, f.cookies.admin);
  assert.equal((alice.text.match(/event: change/g) || []).length, 2);
  assert.doesNotMatch(bob.text, /event: change/);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM push_deliveries').get().n, 0);
});

test('ticket input and mutation guards reject elevation, invalid limits, foreign origins and malformed requests', async t => {
  const f = await fixture(t), body = input();
  for (const extra of [{ status: 'resolved' }, { createdById: f.users.bob.id }, { department: 'Oculto' }, { assignedToId: f.users.admin.id }, { resolution: 'Fechado' }, { role: 'admin' }]) assert.equal((await f.create({ ...body, ...extra })).status, 400);
  for (const extra of [{ title: '' }, { title: 'x'.repeat(161) }, { description: 'x'.repeat(8001) }, { priority: 'highest' }, { clientRequestId: 'not-a-uuid' }]) assert.equal((await f.create({ ...body, ...extra })).status, 400);
  assert.equal((await f.request('POST', '/api/tickets', body, f.cookies.alice, { origin: 'https://foreign.example' })).status, 403);
  assert.equal((await f.request('POST', '/api/tickets', body, f.cookies.alice, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await f.request('POST', '/api/tickets', body, f.cookies.alice, { 'content-length': '65537' })).status, 413);
  const created = await f.create(), id = created.data.ticket.id;
  for (const patch of [{ title: 'Não permitido' }, { createdById: f.users.bob.id }, { status: 'deleted' }, { priority: 'critical' }, { department: 'x'.repeat(81) }, { resolution: 'Ainda aberto' }]) assert.equal((await f.request('PATCH', `/api/tickets/${id}`, patch, f.cookies.admin)).status, 400);
  assert.equal((await f.request('POST', `/api/tickets/${id}/comments`, { text: 'x'.repeat(4001), clientRequestId: randomUUID() }, f.cookies.alice)).status, 400);
  await f.request('PATCH', `/api/users/${f.users.alice.id}`, { active: false }, f.cookies.admin);
  assert.equal((await f.request('GET', '/api/tickets', undefined, f.cookies.alice)).status, 401);
});
