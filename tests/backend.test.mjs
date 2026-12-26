import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { mkdtempSync, rmSync, readdirSync, statSync, symlinkSync, readFileSync, closeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { createApp } from '../server/app.mjs';
import { createUser } from '../server/db.mjs';
import { createMediaStore, validateMedia } from '../server/media.mjs';

const origin = 'http://localhost:3000';
const password = 'test-only-password-987!';
function appRequest(app) {
  return async (method, path, body, cookie, extra = {}) => {
    const headers = { ...(body !== undefined ? { 'content-type': 'application/json', origin } : {}), ...(cookie ? { cookie } : {}), ...extra };
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
    Object.assign(req, { method, url: path, headers, socket: { remoteAddress: 'test-local' } });
    const responseHeaders = new Headers(); let status = 200; const chunks = [];
    const res = { headersSent: false, setHeader(k, v) { responseHeaders.set(k, v); }, writeHead(s, h) { status = s; for (const [k,v] of Object.entries(h || {})) responseHeaders.set(k, v); this.headersSent = true; }, write(value) { chunks.push(Buffer.from(value)); return true; }, end(value) { if (value !== undefined) chunks.push(Buffer.from(value)); } };
    await app.handler(req, res);
    const bytes = Buffer.concat(chunks);
    const data = bytes.length && responseHeaders.get('content-type')?.includes('application/json') ? JSON.parse(bytes.toString()) : null;
    return { status, data, bytes, cookie: responseHeaders.get('set-cookie')?.split(';')[0], headers: responseHeaders };
  };
}
async function fixture(t, { configured = true, send, sendMedia, syncHistory, fetchMedia, env = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'bazepay-crm-test-'));
  const sends = [], mediaSends = [], historyCalls = [], mediaFetches = [], disconnects = [];
  let handlers;
  const adapter = {
    setHandlers(h) { handlers = h; },
    getStatus() { return { status: configured ? 'connected' : 'disconnected', qrDataUrl: configured ? undefined : 'data:image/png;base64,test-only' }; },
    async sendText(channelId, to, text) { sends.push({ channelId, to, text }); return send ? send({ channelId, to, text, handlers }) : { providerId: randomUUID() }; },
    async sendMedia(channelId, to, media) { mediaSends.push({ channelId, to, media }); return sendMedia ? sendMedia({ channelId, to, media, handlers }) : { providerId: randomUUID() }; },
    async syncHistory(channelId, options) { historyCalls.push({ channelId, options }); return syncHistory ? syncHistory({ channelId, options }) : { requested: true, status: 'requested' }; },
    async fetchMedia(channelId, providerId) { mediaFetches.push({ channelId, providerId }); return fetchMedia ? fetchMedia({ channelId, providerId }) : { buffer: tinyPng, mimeType: 'image/png', fileName: 'history-photo.png' }; },
    async connect() {}, async disconnect(id) { disconnects.push(id); }, async close() {},
  };
  const app = createApp({ dbPath: join(root, 'crm.sqlite'), origin, env: { SEND_TIMEOUT_MS: '20', ...env }, whatsapp: adapter });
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
  return { app, request, admin, alice, bob, cookies, channels, contact, sends, mediaSends, historyCalls, mediaFetches, disconnects, root };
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

test('each manager dashboard receives only own work, calendar tasks, ticket counts, activity and operation metrics before and after a transfer',async t=>{
  const f=await fixture(t),a=await f.contact(f.channels.alice,f.cookies.alice,'5511999991001'),b=await f.contact(f.channels.bob,f.cookies.bob,'5511999992002'),clock=Date.now();
  await f.request('PATCH',`/api/contacts/${a.contact.id}`,{name:'Alice-only seller'},f.cookies.alice);await f.request('PATCH',`/api/contacts/${b.contact.id}`,{name:'Bob-only seller'},f.cookies.bob);
  const message=(owner,contact,id,direction,offset)=>f.app.ingestMessage({channelId:f.channels[owner].id,phone:contact.phone,providerId:id,direction,type:'text',text:`${owner}-only content`,timestamp:new Date(clock+offset).toISOString()});
  message('alice',a.contact,'alice-dashboard-in','in',0);message('alice',a.contact,'alice-dashboard-out','out',1);message('alice',a.contact,'alice-dashboard-next','in',2);message('bob',b.contact,'bob-dashboard-in','in',0);
  await f.request('PATCH',`/api/contacts/${a.contact.id}`,{stage:'ativo',conversationId:a.conversation.id},f.cookies.alice);
  const taskA=await f.request('POST','/api/tasks',{title:'Alice-only calendar task',dueAt:'2026-12-31T12:00:00Z'},f.cookies.alice),taskB=await f.request('POST','/api/tasks',{title:'Bob-only calendar task',dueAt:'2026-12-30T12:00:00Z'},f.cookies.bob);
  assert.equal(taskA.status,201);assert.equal(taskA.data.task.managerId,f.alice.id);assert.equal(taskB.data.task.managerId,f.bob.id);
  assert.equal((await f.request('POST','/api/tasks',{managerId:f.bob.id,title:'Forbidden reassignment',dueAt:'2026-12-31T12:00:00Z'},f.cookies.alice)).status,403);
  assert.equal((await f.request('PATCH',`/api/tasks/${taskB.data.task.id}`,{completed:true},f.cookies.alice)).status,404);
  for(const owner of ['alice','bob'])assert.equal((await f.request('POST','/api/tickets',{title:`${owner}-only ticket`,description:`${owner}-only details`,clientRequestId:randomUUID()},f.cookies[owner])).status,201);
  const bootstrap=async owner=>(await f.request('GET','/api/bootstrap',undefined,f.cookies[owner])).data;
  for(const [owner,person,contact,task,received,sent,status,active,activation]of [['alice',f.alice,a,taskA,2,1,'aguardando',1,1],['bob',f.bob,b,taskB,1,0,'novo',0,0]]){
    const data=await bootstrap(owner),metric=data.operations.metricsByManager[0],other=owner==='alice'?'bob':'alice';
    assert.deepEqual(data.users.map(user=>user.id),[person.id]);assert.deepEqual(data.contacts.map(row=>row.id),[contact.contact.id]);assert.deepEqual(data.conversations.map(row=>row.id),[contact.conversation.id]);assert.deepEqual(data.tasks.map(row=>row.id),[task.data.task.id]);assert.equal(data.tasks[0].dueAt,task.data.task.dueAt);
    assert.equal(data.activity.every(row=>row.conversationId===contact.conversation.id||!row.conversationId&&row.managerId===person.id),true);assert.equal(data.tickets.length,1);assert.equal(data.tickets[0].createdById,person.id);
    assert.deepEqual(data.operations.metricsByManager.map(row=>row.managerId),[person.id]);assert.equal(metric.contacts,1);assert.equal(metric.receivedMessages,received);assert.equal(metric.sentMessages,sent);assert.equal(metric.operationalCounts[status],1);assert.equal(metric.stageCounts.ativo,active);assert.equal(metric.activationsRecorded,activation);assert.equal(metric.openTickets,1);
    assert.deepEqual(data.operations.conversationOperations.map(row=>row.conversationId),[contact.conversation.id]);assert.deepEqual(data.operations.origins.map(row=>row.conversationId),[contact.conversation.id]);assert.doesNotMatch(JSON.stringify(data),new RegExp(`${other}-only|${other==='alice'?'Alice-only':'Bob-only'}`));
  }
  await f.request('PATCH',`/api/conversations/${a.conversation.id}/assignee`,{assigneeId:f.bob.id},f.cookies.admin);
  const previous=await bootstrap('alice'),next=await bootstrap('bob');
  assert.deepEqual(previous.contacts,[]);assert.deepEqual(previous.conversations,[]);assert.equal(previous.activity.some(row=>row.conversationId===a.conversation.id),false);assert.deepEqual(previous.operations.conversationOperations,[]);assert.deepEqual(previous.operations.origins,[]);
  assert.deepEqual(previous.tasks.map(row=>row.id),[taskA.data.task.id]);assert.equal(previous.tickets[0].createdById,f.alice.id);assert.equal(previous.operations.metricsByManager[0].receivedMessages,0);assert.equal(previous.operations.metricsByManager[0].sentMessages,0);assert.equal(previous.operations.metricsByManager[0].activationsRecorded,1,'own historical activation credit does not become another manager metric');
  assert.equal(next.contacts.length,2);assert.equal(next.conversations.length,2);assert.deepEqual(next.tasks.map(row=>row.id),[taskB.data.task.id]);assert.equal(next.operations.metricsByManager[0].receivedMessages,3);assert.equal(next.operations.metricsByManager[0].sentMessages,1);assert.equal(next.operations.metricsByManager[0].activationsRecorded,0);assert.equal((await f.request('GET',`/api/conversations/${a.conversation.id}/messages`,undefined,f.cookies.alice)).status,404);
});

test('a manager with no personal WhatsApp still has own agenda and transferred work without gaining channel controls or master permissions',async t=>{
  const f=await fixture(t),receiver=createUser(f.app.db,{name:'Receiver with no number',email:'receiver-no-number@example.test',password}),cookie=(await f.request('POST','/api/auth/login',{email:receiver.email,password})).cookie;
  const before=(await f.request('GET','/api/bootstrap',undefined,cookie)).data;assert.deepEqual(before.channels,[]);assert.deepEqual(before.contacts,[]);assert.deepEqual(before.conversations,[]);assert.deepEqual(before.operations.metricsByManager.map(row=>row.managerId),[receiver.id]);
  const ownTask=await f.request('POST','/api/tasks',{title:'Receiver-only calendar task',dueAt:'2026-12-31T12:00:00Z'},cookie);assert.equal(ownTask.status,201);assert.equal(ownTask.data.task.managerId,receiver.id);
  const b=await f.contact(f.channels.bob,f.cookies.bob);f.app.ingestMessage({channelId:f.channels.bob.id,phone:b.contact.phone,providerId:'transferred-without-own-number',direction:'in',type:'text',text:'Assigned conversation fixture',timestamp:new Date().toISOString()});
  await f.request('PATCH',`/api/conversations/${b.conversation.id}/assignee`,{assigneeId:receiver.id},f.cookies.admin);
  const data=(await f.request('GET','/api/bootstrap',undefined,cookie)).data;
  assert.deepEqual(data.users.map(user=>user.id),[receiver.id]);assert.deepEqual(data.channels.map(channel=>channel.id),[f.channels.bob.id]);assert.equal(data.channels[0].managerId,f.bob.id);assert.equal(data.channels[0].managerName,f.bob.name);assert.deepEqual(data.contacts.map(contact=>contact.id),[b.contact.id]);assert.deepEqual(data.tasks.map(task=>task.id),[ownTask.data.task.id]);assert.equal(data.operations.metricsByManager[0].contacts,1);assert.equal(data.operations.metricsByManager[0].receivedMessages,1);
  assert.equal((await f.request('GET',`/api/conversations/${b.conversation.id}/messages`,undefined,cookie)).status,200);
  for(const [method,operation,body]of [['GET','status',undefined],['POST','connect',{}],['POST','disconnect',{}],['POST','pairing-code',{phone:'5511999999999'}]])assert.equal((await f.request(method,`/api/channels/${f.channels.bob.id}/${operation}`,body,cookie)).status,404,operation);
  assert.equal((await f.request('GET','/api/integrations',undefined,cookie)).status,403);assert.equal((await f.request('POST','/api/channels',{name:'Forbidden own channel',managerId:receiver.id},cookie)).status,403);assert.equal((await f.request('POST','/api/users',{name:'Forbidden admin',email:'forbidden-master@example.test',password,role:'admin'},cookie)).status,403);assert.equal(f.sends.length,0);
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

const tinyPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l1kAAAAASUVORK5CYII=', 'base64');
const testOggHeader = Buffer.from('OggS\x00\x00test-container-header-OpusHead-test-only');

test('inbound photo, voice audio, sticker, video and document persist private media without leaking file keys', async t => {
  const f = await fixture(t); const a = await f.contact(f.channels.alice);
  const files = [
    { type: 'image', buffer: tinyPng, mimeType: 'image/png', fileName: '../../photo.png' },
    { type: 'audio', buffer: testOggHeader, mimeType: 'audio/ogg; codecs=opus', fileName: 'voice.ogg', seconds: 3, ptt: true },
    { type: 'sticker', buffer: Buffer.from('RIFF\x10\x00\x00\x00WEBPtest-only'), mimeType: 'image/webp', fileName: 'sticker.webp' },
    { type: 'video', buffer: Buffer.from('\x00\x00\x00\x18ftypmp42test-only'), mimeType: 'video/mp4', fileName: 'video.mp4' },
    { type: 'document', buffer: Buffer.from('<html><script>testOnly()</script></html>'), mimeType: 'text/html', fileName: 'test.html' },
  ];
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const received = f.app.ingestMessage({ channelId: f.channels.alice.id, providerId: `media-${i}`, direction: 'in', phone: a.contact.phone, type: file.type, text: 'Caption test', media: file, timestamp: new Date().toISOString() });
    assert.equal(received.type, file.type); assert.ok(received.media.url); assert.equal(received.media.size, file.buffer.length);
    assert.equal('key' in received.media, false); assert.equal(JSON.stringify(received).includes(f.root), false); assert.equal(received.media.fileName.includes('/'), false);
    const response = await f.request('GET', received.media.url, undefined, f.cookies.alice);
    assert.equal(response.status, 200); assert.deepEqual(response.bytes, file.buffer); assert.match(response.headers.get('cache-control'), /no-store/);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    if (file.type === 'document') { assert.match(response.headers.get('content-disposition'), /^attachment/); assert.match(response.headers.get('content-security-policy'), /sandbox/); }
    assert.equal(f.app.hasMessageMedia(f.channels.alice.id, `media-${i}`), true);
  }
  const directory = join(f.root, 'media');
  assert.equal(statSync(directory).mode & 0o777, 0o700);
  for (const file of readdirSync(directory)) assert.equal(statSync(join(directory, file)).mode & 0o777, 0o600);
  const previousFiles = readdirSync(directory).length;
  f.app.ingestMessage({ channelId: f.channels.alice.id, providerId: 'media-0', direction: 'in', phone: a.contact.phone, type: 'image', media: files[0], timestamp: new Date().toISOString() });
  assert.equal(readdirSync(directory).length, previousFiles);
  const restored = createApp({ dbPath: join(f.root, 'crm.sqlite'), origin, env: {} });
  try {
    const persisted = restored.db.prepare("SELECT * FROM messages WHERE provider_id='media-1'").get();
    assert.equal(persisted.media_mime, 'audio/ogg'); assert.equal(persisted.media_ptt, 1); assert.equal(persisted.media_seconds, 3);
    const response = await appRequest(restored)('GET', `/api/messages/${persisted.id}/media`, undefined, f.cookies.alice);
    assert.deepEqual(response.bytes, testOggHeader);
  } finally { await restored.close(); }
});

test('media GET, HEAD, ranges and scope follow the conversation after transfer', async t => {
  const f = await fixture(t); const a = await f.contact(f.channels.alice);
  const message = f.app.ingestMessage({ channelId: f.channels.alice.id, providerId: 'range-audio', direction: 'in', phone: a.contact.phone, type: 'audio', media: { buffer: testOggHeader, mimeType: 'audio/ogg', fileName: 'voice.ogg' }, timestamp: new Date().toISOString() });
  assert.equal((await f.request('GET', message.media.url)).status, 401);
  assert.equal((await f.request('GET', message.media.url, undefined, f.cookies.bob)).status, 404);
  const head = await f.request('HEAD', message.media.url, undefined, f.cookies.alice);
  assert.equal(head.status, 200); assert.equal(head.bytes.length, 0); assert.equal(Number(head.headers.get('content-length')), testOggHeader.length);
  const range = await f.request('GET', message.media.url, undefined, f.cookies.alice, { range: 'bytes=2-7' });
  assert.equal(range.status, 206); assert.deepEqual(range.bytes, testOggHeader.subarray(2, 8)); assert.equal(range.headers.get('content-range'), `bytes 2-7/${testOggHeader.length}`);
  const suffix = await f.request('GET', message.media.url, undefined, f.cookies.alice, { range: 'bytes=-4' });
  assert.equal(suffix.status, 206); assert.deepEqual(suffix.bytes, testOggHeader.subarray(-4));
  assert.equal((await f.request('GET', message.media.url, undefined, f.cookies.alice, { range: 'bytes=999999-' })).status, 416);
  assert.equal((await f.request('GET', message.media.url, undefined, f.cookies.alice, { range: 'bytes=0-2,4-6' })).status, 416);
  const attachment = await f.request('GET', `${message.media.url}?download=1`, undefined, f.cookies.alice);
  assert.match(attachment.headers.get('content-disposition'), /^attachment/);
  await f.request('PATCH', `/api/conversations/${a.conversation.id}/assignee`, { assigneeId: f.bob.id }, f.cookies.admin);
  assert.equal((await f.request('GET', message.media.url, undefined, f.cookies.alice)).status, 404);
  assert.equal((await f.request('GET', message.media.url, undefined, f.cookies.bob)).status, 200);
});

test('media upload sends once, preserves stored attachment across echo and rejects reused IDs with changed contents', async t => {
  const f = await fixture(t, { sendMedia: async ({ channelId, to, media, handlers }) => {
    handlers.onMessage({ channelId, providerId: 'outbound-photo-echo', direction: 'out', phone: to, type: media.type, media, text: media.caption, timestamp: new Date().toISOString() });
    return { providerId: 'outbound-photo-echo' };
  } });
  const a = await f.contact(f.channels.alice);
  const body = { type: 'image', data: tinyPng.toString('base64'), mimeType: 'image/png', fileName: 'photo.png', caption: 'Only test caption', clientRequestId: randomUUID() };
  const first = await f.request('POST', `/api/conversations/${a.conversation.id}/media`, body, f.cookies.alice);
  assert.equal(first.status, 200); assert.equal(first.data.message.type, 'image'); assert.ok(first.data.message.media.url);
  const second = await f.request('POST', `/api/conversations/${a.conversation.id}/media`, body, f.cookies.alice);
  assert.equal(second.data.message.id, first.data.message.id); assert.equal(f.mediaSends.length, 1);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM messages').get().n, 1);
  assert.equal(readdirSync(join(f.root, 'media')).length, 1);
  assert.equal((await f.request('POST', `/api/conversations/${a.conversation.id}/media`, { ...body, caption: 'Different caption' }, f.cookies.alice)).status, 409);
  const downloaded = await f.request('GET', first.data.message.media.url, undefined, f.cookies.alice);
  assert.deepEqual(downloaded.bytes, tinyPng);
  assert.equal((await f.request('POST', `/api/conversations/${a.conversation.id}/media`, body, f.cookies.bob)).status, 404);
});

test('media validates MIME, base64, per-type sizes, quotas and incoming failure never drops following text', async t => {
  const f = await fixture(t, { env: { CRM_MEDIA_QUOTA_BYTES: String(tinyPng.length) } }); const a = await f.contact(f.channels.alice);
  const route = `/api/conversations/${a.conversation.id}/media`;
  const base = { type: 'image', data: tinyPng.toString('base64'), mimeType: 'image/png', fileName: 'photo.png', clientRequestId: randomUUID() };
  assert.equal((await f.request('POST', route, { ...base, data: Buffer.from('<svg onload=test()>').toString('base64') }, f.cookies.alice)).status, 400);
  assert.equal((await f.request('POST', route, { ...base, mimeType: 'image/svg+xml' }, f.cookies.alice)).status, 400);
  assert.equal((await f.request('POST', route, { ...base, data: '!!!!' }, f.cookies.alice)).status, 400);
  assert.throws(() => validateMedia({ type: 'audio', buffer: Buffer.alloc(16 * 1024 * 1024 + 1), mimeType: 'audio/ogg', fileName: 'large.ogg' }), error => error.code === 'MEDIA_TOO_LARGE');
  assert.throws(() => validateMedia({ type: 'sticker', buffer: Buffer.alloc(1024 * 1024 + 1), mimeType: 'image/webp', fileName: 'large.webp' }), error => error.code === 'MEDIA_TOO_LARGE');
  assert.throws(() => validateMedia({ type: 'document', buffer: Buffer.alloc(25 * 1024 * 1024 + 1), mimeType: 'application/octet-stream', fileName: 'large.bin' }), error => error.code === 'MEDIA_TOO_LARGE');
  assert.equal((await f.request('POST', route, base, f.cookies.alice)).status, 200);
  const inbound = f.app.ingestMessage({ channelId: f.channels.alice.id, providerId: 'quota-full', direction: 'in', phone: a.contact.phone, type: 'audio', media: { buffer: testOggHeader, mimeType: 'audio/ogg', fileName: 'voice.ogg' }, timestamp: new Date().toISOString() });
  assert.equal(inbound.type, 'audio'); assert.ok(inbound.mediaError); assert.equal(inbound.media, undefined);
  const failed = f.app.ingestMessage({ channelId: f.channels.alice.id, providerId: 'download-failed', direction: 'in', phone: a.contact.phone, type: 'image', mediaError: 'test-only failed download', timestamp: new Date().toISOString() });
  assert.ok(failed.mediaError);
  const text = f.app.ingestMessage({ channelId: f.channels.alice.id, providerId: 'text-after-failure', direction: 'in', phone: a.contact.phone, type: 'text', text: 'Text still works', timestamp: new Date().toISOString() });
  assert.equal(text.text, 'Text still works'); assert.equal(readdirSync(join(f.root, 'media')).length, 1);
});

test('media storage rejects traversal keys and symlinks without overwriting existing files', t => {
  const root = mkdtempSync(join(tmpdir(), 'bazepay-media-store-test-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, 'media'), store = createMediaStore({ directory });
  const file = store.save({ type: 'image', buffer: tinyPng, mimeType: 'image/png', fileName: '../../safe.png' });
  assert.equal(file.fileName.includes('/'), false);
  assert.throws(() => store.open('../private.sqlite', 1), error => error.code === 'MEDIA_NOT_FOUND');
  const persisted = readFileSync(join(directory, file.key));
  assert.deepEqual(persisted, tinyPng);
  const other = createMediaStore({ directory }); const handle = other.open(file.key, tinyPng.length); closeSync(handle.fd);
  symlinkSync(join(directory, file.key), join(directory, `${'a'.repeat(64)}.bin`));
  assert.throws(() => store.open(`${'a'.repeat(64)}.bin`, tinyPng.length), error => error.code === 'MEDIA_NOT_FOUND');
  symlinkSync(directory, join(root, 'symlink-root'));
  assert.throws(() => createMediaStore({ directory: join(root, 'symlink-root') }).save({ type: 'image', buffer: tinyPng, mimeType: 'image/png' }), error => error.code === 'MEDIA_STORAGE_UNAVAILABLE');
  assert.deepEqual(readFileSync(join(directory, file.key)), tinyPng);
});

test('authorization and the single upload slot reject large bodies before reading them', async t => {
  let complete;
  const f = await fixture(t, { sendMedia: () => new Promise(resolve => { complete = resolve; }) }); const a = await f.contact(f.channels.alice);
  let read = false;
  const req = { method: 'POST', url: `/api/conversations/${a.conversation.id}/media`, headers: { origin, 'content-type': 'application/json', cookie: f.cookies.bob }, socket: {}, async *[Symbol.asyncIterator]() { read = true; yield Buffer.alloc(1024); } };
  let status, body;
  const res = { setHeader() {}, writeHead(value) { status = value; }, end(value) { body = value; } };
  await f.app.handler(req, res); assert.equal(status, 404); assert.equal(read, false); assert.equal(JSON.parse(body).error.code, 'NOT_FOUND');
  const upload = { type: 'image', data: tinyPng.toString('base64'), mimeType: 'image/png', fileName: 'photo.png', clientRequestId: randomUUID() };
  const uncertain = await f.request('POST', `/api/conversations/${a.conversation.id}/media`, upload, f.cookies.alice);
  assert.equal(uncertain.data.message.status, 'unknown');
  req.headers.cookie = f.cookies.alice;
  await f.app.handler(req, res); assert.equal(status, 429); assert.equal(read, false);
  complete({ providerId: 'late-media-upload' }); await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(f.app.db.prepare('SELECT status FROM messages WHERE id=?').get(uncertain.data.message.id).status, 'accepted');
});

test('historical messages preserve order and never increment unread or create live activity', async t => {
  const f = await fixture(t); const a = await f.contact(f.channels.alice);
  f.app.ingestMessage({ channelId: f.channels.alice.id, providerId: 'live-new', direction: 'in', phone: a.contact.phone, type: 'text', text: 'Live message', timestamp: '2026-12-24T12:00:00.000Z' });
  const event = { channelId: f.channels.alice.id, providerId: 'historical-old', historical: true, direction: 'in', phone: a.contact.phone, type: 'text', text: 'Older history message', timestamp: '2025-01-01T08:00:00.000Z' };
  f.app.ingestMessage(event); f.app.ingestMessage(event);
  const pending = f.app.ingestMessage({ ...event, providerId: 'history-photo-lazy', type: 'image', mediaPending: true });
  assert.equal(pending.mediaPending, true); assert.equal(pending.mediaError, undefined);
  const boot = (await f.request('GET', '/api/bootstrap', undefined, f.cookies.alice)).data;
  assert.equal(boot.conversations[0].unreadCount, 1); assert.equal(boot.conversations[0].lastMessageAt, '2026-12-24T12:00:00.000Z');
  assert.equal(boot.activity.filter(e => e.kind === 'message_received').length, 1);
  const messages = (await f.request('GET', `/api/conversations/${a.conversation.id}/messages`, undefined, f.cookies.alice)).data.messages;
  assert.equal(messages.length, 3); assert.equal(messages.at(-1).text, 'Live message');
});

test('history APIs authorize scope and pass real oldest timestamps or known channel anchors', async t => {
  const f = await fixture(t); const a = await f.contact(f.channels.alice);
  f.app.ingestMessage({ channelId: f.channels.alice.id, providerId: 'real-history-anchor', direction: 'in', phone: a.contact.phone, type: 'text', text: 'Known message', timestamp: '2025-01-01T08:00:00.000Z' });
  assert.equal((await f.request('POST', `/api/channels/${f.channels.alice.id}/history`, {}, f.cookies.bob)).status, 404);
  assert.equal((await f.request('POST', `/api/conversations/${a.conversation.id}/history`, {}, f.cookies.bob)).status, 404);
  const result = await f.request('POST', `/api/conversations/${a.conversation.id}/history`, {}, f.cookies.alice);
  assert.equal(result.status, 200); assert.equal(result.data.requested, true);
  assert.deepEqual(f.historyCalls[0].options.before, { providerId: 'real-history-anchor', timestamp: '2025-01-01T08:00:00.000Z', fromMe: false });
  assert.equal(f.historyCalls[0].options.remoteId, `${a.contact.phone}@s.whatsapp.net`);
  assert.equal((await f.request('POST', `/api/channels/${f.channels.alice.id}/history`, {}, f.cookies.alice)).status, 429);
  const b = await f.contact(f.channels.bob);
  f.app.ingestMessage({ channelId: f.channels.bob.id, providerId: 'bob-known-anchor', direction: 'out', phone: b.contact.phone, type: 'text', text: 'Known outbound', timestamp: '2025-02-01T08:00:00.000Z' });
  assert.equal((await f.request('POST', `/api/channels/${f.channels.bob.id}/history`, {}, f.cookies.bob)).status, 200);
  assert.equal(f.historyCalls[1].options.anchors[0].providerId, 'bob-known-anchor');
  assert.equal(f.historyCalls[1].options.anchors[0].fromMe, true);
});

test('lazy historical media fetch upgrades the same message without unread changes or duplicate downloads', async t => {
  const f = await fixture(t); const a = await f.contact(f.channels.alice);
  const message = f.app.ingestMessage({ channelId: f.channels.alice.id, providerId: 'lazy-media', historical: true, direction: 'in', phone: a.contact.phone, type: 'image', mediaPending: true, timestamp: '2025-01-01T08:00:00.000Z' });
  const route = `/api/messages/${message.id}/media/fetch`;
  assert.equal((await f.request('POST', route, {}, f.cookies.bob)).status, 404); assert.equal(f.mediaFetches.length, 0);
  const result = await f.request('POST', route, {}, f.cookies.alice);
  assert.equal(result.status, 200); assert.equal(result.data.message.id, message.id); assert.equal(result.data.message.mediaPending, false); assert.ok(result.data.message.media.url);
  assert.equal((await f.request('POST', route, {}, f.cookies.alice)).status, 200); assert.equal(f.mediaFetches.length, 1);
  assert.equal(f.app.db.prepare('SELECT unread_count FROM conversations WHERE id=?').get(a.conversation.id).unread_count, 0);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM messages').get().n, 1);
});

test('temporary lazy media failure keeps an explicit retry available', async t => {
  let attempts = 0;
  const f = await fixture(t, { fetchMedia: () => { if (++attempts === 1) throw new Error('TEST_TRANSIENT_TIMEOUT'); return { buffer: tinyPng, mimeType: 'image/png', fileName: 'retry.png' }; } });
  const a = await f.contact(f.channels.alice);
  const message = f.app.ingestMessage({ channelId: f.channels.alice.id, providerId: 'retry-lazy-media', historical: true, direction: 'in', phone: a.contact.phone, type: 'image', mediaPending: true, timestamp: '2025-01-01T08:00:00.000Z' });
  const path = `/api/messages/${message.id}/media/fetch`;
  const failed = await f.request('POST', path, {}, f.cookies.alice);
  assert.equal(failed.data.message.mediaPending, true); assert.ok(failed.data.message.mediaError);
  const retried = await f.request('POST', path, {}, f.cookies.alice);
  assert.equal(retried.data.message.mediaPending, false); assert.ok(retried.data.message.media.url); assert.equal(attempts, 2);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM messages').get().n, 1);
});

test('streaming a multi-chunk media file removes per-chunk backpressure listeners', async t => {
  const f = await fixture(t); const a = await f.contact(f.channels.alice);
  const buffer = Buffer.alloc(1024 * 1024, 123);
  const message = f.app.ingestMessage({ channelId: f.channels.alice.id, providerId: 'large-document-stream', direction: 'in', phone: a.contact.phone, type: 'document', media: { buffer, mimeType: 'application/octet-stream', fileName: 'test.bin' }, timestamp: new Date().toISOString() });
  const req = { method: 'GET', url: message.media.url, headers: { cookie: f.cookies.alice }, socket: {} };
  const res = new EventEmitter(); const chunks = []; let maxCloseListeners = 0;
  res.setHeader = () => {}; res.writeHead = status => { res.status = status; res.headersSent = true; };
  res.write = chunk => { chunks.push(Buffer.from(chunk)); queueMicrotask(() => { maxCloseListeners = Math.max(maxCloseListeners, res.listenerCount('close')); res.emit('drain'); }); return false; };
  res.end = () => {};
  await f.app.handler(req, res);
  assert.equal(res.status, 200); assert.deepEqual(Buffer.concat(chunks), buffer); assert.ok(chunks.length > 10);
  assert.ok(maxCloseListeners <= 2); assert.equal(res.listenerCount('close'), 0); assert.equal(res.listenerCount('drain'), 0);
});

async function openTestEvents(f, cookie) {
  const req = { method: 'GET', url: '/api/events', headers: { cookie }, socket: {} };
  const res = new EventEmitter(); res.chunks = []; res.ended = false;
  res.setHeader = () => {}; res.writeHead = status => { res.status = status; res.headersSent = true; };
  res.write = data => { res.chunks.push(String(data)); return true; };
  res.end = data => { if (data) res.chunks.push(String(data)); res.ended = true; };
  await f.app.handler(req, res);
  return res;
}
test('SSE sends scoped generic changes and revocation closes streams immediately', async t => {
  const f = await fixture(t); const a = await f.contact(f.channels.alice);
  const admin = await openTestEvents(f, f.cookies.admin), alice = await openTestEvents(f, f.cookies.alice), bob = await openTestEvents(f, f.cookies.bob);
  assert.equal(alice.status, 200); assert.match(alice.chunks.join(''), /event: ready/);
  const beforeBob = bob.chunks.length;
  f.app.ingestMessage({ channelId: f.channels.alice.id, providerId: 'sse-private-message', direction: 'in', phone: a.contact.phone, type: 'text', text: 'Private body never on SSE', timestamp: new Date().toISOString() });
  assert.match(admin.chunks.join(''), /event: change/); assert.match(alice.chunks.join(''), /event: change/); assert.equal(bob.chunks.length, beforeBob);
  assert.equal(alice.chunks.join('').includes('Private body'), false);
  await f.request('PATCH', `/api/conversations/${a.conversation.id}/assignee`, { assigneeId: f.bob.id }, f.cookies.admin);
  assert.match(bob.chunks.join(''), /event: change/);
  await f.request('POST', '/api/auth/logout', {}, f.cookies.alice); assert.equal(alice.ended, true); assert.equal(bob.ended, false);
  f.app.closeEventStreams(); assert.equal(admin.ended, true); assert.equal(bob.ended, true);
});

test('SSE enforces three streams per user and heartbeat closes expired sessions', async t => {
  const f = await fixture(t, { env: { SSE_HEARTBEAT_MS: '10' } });
  const streams = [];
  for (let i = 0; i < 3; i++) streams.push(await openTestEvents(f, f.cookies.alice));
  const rejected = await openTestEvents(f, f.cookies.alice); assert.equal(rejected.status, 429);
  f.app.db.prepare('UPDATE sessions SET expires_at=? WHERE user_id=?').run('2000-01-01T00:00:00.000Z', f.alice.id);
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(streams.every(stream => stream.ended), true);
});
