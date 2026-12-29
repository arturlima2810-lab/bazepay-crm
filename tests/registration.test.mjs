import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.mjs';
import { createUser } from '../server/db.mjs';

const origin = 'https://crm.example.test';
const password = 'Registration-test-only-2026!';
const signup = (email = 'manager@example.test') => ({ name: 'Gerente de teste', email, password });

function requestFor(app) {
  return async (method, path, body, { cookie, address = '192.0.2.1', headers: extra = {} } = {}) => {
    const headers = { ...(body === undefined ? {} : { origin, 'content-type': 'application/json' }), ...(cookie ? { cookie } : {}), ...extra };
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
    Object.assign(req, { method, url: path, headers, socket: { remoteAddress: address } });
    const responseHeaders = new Headers(), chunks = []; let status;
    const res = {
      headersSent: false,
      setHeader(key, value) { responseHeaders.set(key, value); },
      writeHead(value, values = {}) { status = value; Object.entries(values).forEach(([key, value]) => responseHeaders.set(key, value)); this.headersSent = true; },
      write(value) { chunks.push(Buffer.from(value)); return true; },
      end(value) { if (value !== undefined) chunks.push(Buffer.from(value)); },
    };
    await app.handler(req, res);
    const bytes = Buffer.concat(chunks);
    return { status, headers: responseHeaders, cookie: responseHeaders.get('set-cookie')?.split(';')[0], bytes, data: responseHeaders.get('content-type')?.includes('application/json') && bytes.length ? JSON.parse(bytes.toString()) : null };
  };
}

function fixture(t, { withAdmin = true, env = {}, sharedPath } = {}) {
  const folder = sharedPath ? null : mkdtempSync(join(tmpdir(), 'bazepay-registration-'));
  const connects = [];
  const adapter = { setHandlers() {}, getStatus(id) { return connects.includes(id) ? { status: 'qr', qrDataUrl: 'data:image/png;base64,fixture-only' } : { status: 'disconnected' }; }, async connect(id) { connects.push(id); }, async disconnect() {}, async close() {} };
  const dbPath = sharedPath || join(folder, 'crm.sqlite');
  const options = { dbPath, origin, env: { CRM_PUSH_ENABLED: 'false', ...env }, whatsapp: adapter };
  let app = createApp(options);
  const admin = withAdmin ? createUser(app.db, { name: 'Admin reservado', email: 'admin@example.test', password, role: 'admin' }) : null;
  t.after(async () => { await app.close(); if (folder) rmSync(folder, { recursive: true, force: true }); });
  const result = { app, admin, request: requestFor(app), connects, dbPath };
  result.reopen = async beforeOpen => { await app.close(); beforeOpen?.(); app=createApp(options); result.app=app; result.request=requestFor(app); };
  return result;
}

test('public registration page is fresh, trailing slash canonicalizes and status discloses only availability', async t => {
  const f = fixture(t);
  const page = await f.request('GET', '/cadastro');
  assert.equal(page.status, 200); assert.match(page.headers.get('content-type'), /text\/html/); assert.equal(page.headers.get('cache-control'), 'no-store');
  const head = await f.request('HEAD', '/cadastro'); assert.equal(head.status, 200); assert.equal(head.bytes.length, 0);
  const slash = await f.request('GET', '/cadastro/'); assert.equal(slash.status, 308); assert.equal(slash.headers.get('location'), '/cadastro');
  assert.equal((await f.request('GET', '/cadastro/app.js')).status, 404);
  const status = await f.request('GET', '/api/registration/status');
  assert.deepEqual(status.data, { enabled: true, approvalRequired: true }); assert.equal(status.headers.get('cache-control'), 'no-store');
});

test('self registration creates a pending manager and own channel without issuing any session', async t => {
  const f = fixture(t);
  const result = await f.request('POST', '/api/auth/register', { ...signup('  New.Manager@Example.Test  '), displayPhone: '+55 (12) 95371-0000' });
  assert.equal(result.status, 201); assert.equal(result.data.user.email, 'new.manager@example.test');
  assert.equal(result.data.user.role, 'manager'); assert.equal(result.data.user.active, false); assert.equal(result.data.user.approvalStatus, 'pending');
  assert.equal(result.data.approvalRequired, true); assert.equal('channel' in result.data, false); assert.equal(result.cookie, undefined);
  const channel = f.app.db.prepare('SELECT * FROM channels WHERE manager_id=?').get(result.data.user.id);
  assert.equal(channel.display_phone,'5512953710000'); assert.equal(f.app.db.prepare('SELECT COUNT(*) AS count FROM channels WHERE manager_id=?').get(result.data.user.id).count, 1);
  assert.equal(f.app.getChannelIds().includes(channel.id),false); assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n,0);
  assert.doesNotMatch(JSON.stringify(result.data), /password|password_hash|session|qrDataUrl|token_hash/);
  assert.equal((await f.request('GET','/api/session')).data.user,null);
  const wrong = await f.request('POST','/api/auth/login',{email:result.data.user.email,password:'wrong-password'});
  assert.equal(wrong.status,401);
  const pending = await f.request('POST','/api/auth/login',{email:result.data.user.email,password});
  assert.equal(pending.status,403); assert.equal(pending.data.error.code,'ACCOUNT_PENDING'); assert.equal(pending.cookie,undefined);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n,0);
});

test('an approved manager signs in and sees only their workspace, channel and daily tasks', async t => {
  const f = fixture(t);
  const adminCookie = (await f.request('POST', '/api/auth/login', { email: f.admin.email, password })).cookie;
  const oldChannel = (await f.request('POST', '/api/channels', { name: 'Canal reservado', managerId: f.admin.id }, { cookie: adminCookie })).data.channel;
  const oldContact = (await f.request('POST', '/api/contacts', { name: 'Contato reservado', phone: '5511999990000', channelId: oldChannel.id }, { cookie: adminCookie })).data;
  const oldTask = (await f.request('POST', '/api/tasks', { title: 'Tarefa reservada', managerId: f.admin.id, dueAt: '2026-12-25T12:00:00Z' }, { cookie: adminCookie })).data.task;
  const joined = await f.request('POST', '/api/auth/register', signup());
  const approved = await f.request('POST', `/api/users/${joined.data.user.id}/approve`, {}, {cookie:adminCookie});
  assert.equal(approved.status,200); assert.equal(approved.cookie,undefined);
  const login = await f.request('POST','/api/auth/login',{email:joined.data.user.email,password});
  assert.equal(login.status,200); assert.match(login.headers.get('set-cookie'),/HttpOnly/); assert.match(login.headers.get('set-cookie'),/Secure/); assert.match(login.headers.get('set-cookie'),/SameSite=Strict/);
  const own = { cookie: login.cookie };
  const channelId=f.app.db.prepare('SELECT id FROM channels WHERE manager_id=?').get(joined.data.user.id).id;
  const bootstrap = (await f.request('GET', '/api/bootstrap', undefined, own)).data;
  assert.deepEqual(bootstrap.users, [{...approved.data.user,developer:false,developerOnly:false,capabilities:[]}]); assert.deepEqual(bootstrap.contacts, []); assert.deepEqual(bootstrap.conversations, []); assert.deepEqual(bootstrap.tasks, []);
  assert.deepEqual(bootstrap.channels.map(c => c.id), [channelId]);
  assert.doesNotMatch(JSON.stringify(bootstrap), /Canal reservado|Contato reservado|Tarefa reservada|admin@example/);
  assert.equal((await f.request('POST',`/api/channels/${channelId}/connect`,{},own)).status,200);
  assert.deepEqual(f.connects,[channelId]);
  assert.equal((await f.request('GET', `/api/channels/${oldChannel.id}/status`, undefined, own)).status, 404);
  assert.equal((await f.request('POST', `/api/channels/${oldChannel.id}/connect`, {}, own)).status, 404);
  assert.equal((await f.request('GET', `/api/conversations/${oldContact.conversation.id}/messages`, undefined, own)).status, 404);
  assert.equal((await f.request('PATCH', `/api/tasks/${oldTask.id}`, { completed: true }, own)).status, 404);
  assert.equal((await f.request('POST', '/api/tasks', { title: 'Falsa atribuição', managerId: f.admin.id, dueAt: '2026-12-25T12:00:00Z' }, own)).status, 403);
  const task = await f.request('POST', '/api/tasks', { title: 'Revisar retornos de hoje', dueAt: '2026-12-25T12:00:00Z' }, own);
  assert.equal(task.status, 201); assert.equal(task.data.task.managerId, joined.data.user.id);
  assert.equal((await f.request('PATCH', `/api/tasks/${task.data.task.id}`, { completed: true }, own)).status, 200);
  assert.equal((await f.request('POST', '/api/users', { ...signup('other@example.test'), role: 'manager' }, own)).status, 403);
  assert.equal((await f.request('PATCH', `/api/users/${f.admin.id}`, { active: false }, own)).status, 403);
  assert.equal((await f.request('POST', '/api/channels', { name: 'Outro', managerId: f.admin.id }, own)).status, 403);
});

test('registration rejects authority fields and cannot take over another channel or administrator email', async t => {
  const f = fixture(t);
  for (const [key, value] of Object.entries({ role: 'admin', active: true, approvalStatus: 'approved', approval_status:'approved', managerId: f.admin.id, userId: f.admin.id, id: f.admin.id, channelId: 'existing-channel' })) {
    const result = await f.request('POST', '/api/auth/register', { ...signup(), [key]: value });
    assert.equal(result.status, 400); assert.equal(result.data.error.code, 'INVALID_REGISTRATION_FIELD');
  }
  const collision = await f.request('POST', '/api/auth/register', signup('ADMIN@EXAMPLE.TEST'));
  assert.equal(collision.status, 409); assert.equal(collision.data.error.code, 'EMAIL_EXISTS');
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS count FROM users').get().count, 1);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS count FROM channels').get().count, 0);
});

test('validation, origin and JSON checks prevent partial accounts and authenticated users are not silently replaced', async t => {
  const f = fixture(t);
  for (const values of [{ ...signup(), name: '' }, { ...signup(), name: 'x'.repeat(121) }, { ...signup(), email: 'invalid' }, { ...signup(), password: 'short' }, { ...signup(), displayPhone: 'abc' }]) {
    assert.equal((await f.request('POST', '/api/auth/register', values)).status, 400);
  }
  assert.equal((await f.request('POST', '/api/auth/register', signup(), { headers: { origin: 'https://elsewhere.example' } })).status, 403);
  assert.equal((await f.request('POST', '/api/auth/register', signup(), { headers: { 'content-type': 'text/plain' } })).status, 415);
  const login = await f.request('POST', '/api/auth/login', { email: f.admin.email, password });
  const result = await f.request('POST', '/api/auth/register', signup(), { cookie: login.cookie });
  assert.equal(result.status, 409); assert.equal(result.data.error.code, 'ALREADY_AUTHENTICATED'); assert.equal(result.cookie, undefined);
  assert.equal((await f.request('GET', '/api/session', undefined, { cookie: login.cookie })).data.user.id, f.admin.id);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS count FROM users').get().count, 1);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS count FROM channels').get().count, 0);
});

test('registration is unavailable before initial admin setup and can be disabled without affecting login', async t => {
  const fresh = fixture(t, { withAdmin: false });
  assert.deepEqual((await fresh.request('GET', '/api/registration/status')).data, { enabled: false, approvalRequired: true });
  assert.equal((await fresh.request('POST', '/api/auth/register', signup())).status, 503);
  assert.equal(fresh.app.db.prepare('SELECT COUNT(*) AS count FROM users').get().count, 0);
  const disabled = fixture(t, { env: { CRM_REGISTRATION_ENABLED: 'false' } });
  assert.deepEqual((await disabled.request('GET', '/api/registration/status')).data, { enabled: false, approvalRequired: true });
  assert.equal((await disabled.request('POST', '/api/auth/register', signup())).status, 503);
  assert.equal((await disabled.request('POST', '/api/auth/login', { email: disabled.admin.email, password })).status, 200);
});

test('simultaneous duplicate registrations create one pending account, one channel and no session', async t => {
  const f = fixture(t);
  const second = fixture(t, { withAdmin: false, sharedPath: f.dbPath });
  const responses = await Promise.all([f.request('POST', '/api/auth/register', signup('Same@Example.Test')), second.request('POST', '/api/auth/register', signup('same@example.test'))]);
  assert.deepEqual(responses.map(r => r.status).sort(), [201, 409]);
  const account = f.app.db.prepare('SELECT * FROM users WHERE email=?').get('same@example.test');
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS count FROM users WHERE email=?').get(account.email).count, 1);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS count FROM channels WHERE manager_id=?').get(account.id).count, 1);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS count FROM sessions WHERE user_id=?').get(account.id).count, 0);
});

test('an account, channel and pending activity roll back together if provisioning fails', async t => {
  const f = fixture(t);
  t.mock.method(console, 'error', () => {});
  f.app.db.exec("CREATE TRIGGER registration_failure BEFORE INSERT ON channels BEGIN SELECT RAISE(ABORT, 'test provisioning failure'); END");
  const result = await f.request('POST', '/api/auth/register', signup());
  assert.equal(result.status, 500); assert.equal(result.cookie, undefined);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS count FROM users').get().count, 1);
  for (const table of ['channels', 'sessions', 'activity']) assert.equal(f.app.db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count, 0);
});

test('shared-peer rate limit accepts twenty managers, persists across app restart and ignores forwarded spoofing', async t => {
  const f = fixture(t);
  for (let i = 0; i < 20; i++) assert.equal((await f.request('POST', '/api/auth/register', signup(`manager${i}@example.test`))).status, 201);
  for (let i = 20; i < 30; i++) assert.equal((await f.request('POST', '/api/auth/register', { ...signup(), email: 'invalid' })).status, 400);
  const second = fixture(t, { withAdmin: false, sharedPath: f.dbPath });
  const blocked = await second.request('POST', '/api/auth/register', signup('next@example.test'), { headers: { 'x-forwarded-for': '8.8.8.8' } });
  assert.equal(blocked.status, 429); assert.equal(blocked.data.error.code, 'REGISTRATION_RATE_LIMIT');
  const serialized = JSON.stringify(f.app.db.prepare('SELECT * FROM registration_limits').all()); assert.doesNotMatch(serialized, /192\.0\.2\.1|8\.8\.8\.8/);
});

test('global registration rate limit bounds requests spread across peers', async t => {
  const f = fixture(t);
  for (let i = 0; i < 100; i++) assert.equal((await f.request('POST', '/api/auth/register', { ...signup(), email: 'invalid' }, { address: `192.0.2.${i + 1}` })).status, 400);
  const result = await f.request('POST', '/api/auth/register', signup(), { address: '198.51.100.1' });
  assert.equal(result.status, 429); assert.equal(result.data.error.code, 'REGISTRATION_RATE_LIMIT');
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS count FROM users').get().count, 1);
});

test('pending accounts cannot reach APIs, QR, restore or push even with an inconsistent active flag and stale session', async t => {
  const f=fixture(t);
  const joined=await f.request('POST','/api/auth/register',signup());
  const id=joined.data.user.id,channel=f.app.db.prepare('SELECT * FROM channels WHERE manager_id=?').get(id);
  const raw=randomBytes(32).toString('hex');
  f.app.db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(createHash('sha256').update(raw).digest('hex'),id,new Date(Date.now()+3600000).toISOString());
  f.app.db.prepare('UPDATE users SET active=1 WHERE id=?').run(id);
  const pending={cookie:`crm_session=${raw}`};
  for(const path of ['/api/bootstrap','/api/events','/api/push/config',`/api/channels/${channel.id}/status`]) assert.equal((await f.request('GET',path,undefined,pending)).status,401,path);
  for(const path of [`/api/channels/${channel.id}/connect`,'/api/push/subscriptions','/api/push/test']) assert.equal((await f.request('POST',path,{},pending)).status,401,path);
  assert.equal((await f.request('GET','/api/session',undefined,pending)).data.user,null);
  assert.equal((await f.request('POST','/api/auth/login',{email:joined.data.user.email,password})).data.error.code,'ACCOUNT_PENDING');
  assert.equal(f.app.getChannelIds().includes(channel.id),false);
  const adminCookie=(await f.request('POST','/api/auth/login',{email:f.admin.email,password})).cookie;
  assert.equal((await f.request('POST',`/api/channels/${channel.id}/connect`,{},{cookie:adminCookie})).status,409);
  assert.equal((await f.request('POST','/api/channels',{name:'Não permitido',managerId:id},{cookie:adminCookie})).status,400);
  assert.equal((await f.request('POST','/api/tasks',{title:'Não permitido',managerId:id,dueAt:'2026-12-25T12:00:00Z'},{cookie:adminCookie})).status,400);
  assert.deepEqual(f.connects,[]);
});

test('only administrators approve individual managers, with one audit event and no automatic session or paused-account bypass', async t => {
  const f=fixture(t);
  const adminCookie=(await f.request('POST','/api/auth/login',{email:f.admin.email,password})).cookie;
  const manager=createUser(f.app.db,{name:'Gerente já aprovado',email:'approved@example.test',password});
  const managerCookie=(await f.request('POST','/api/auth/login',{email:manager.email,password})).cookie;
  const first=(await f.request('POST','/api/auth/register',signup('first@example.test'))).data.user;
  const second=(await f.request('POST','/api/auth/register',signup('second@example.test'))).data.user;
  assert.equal((await f.request('POST',`/api/users/${first.id}/approve`,{})).status,401);
  assert.equal((await f.request('POST',`/api/users/${first.id}/approve`,{},{cookie:managerCookie})).status,403);
  const bypass=await f.request('PATCH',`/api/users/${first.id}`,{active:true},{cookie:adminCookie});
  assert.equal(bypass.status,409);assert.equal(bypass.data.error.code,'APPROVAL_REQUIRED');
  assert.equal((await f.request('POST',`/api/users/${first.id}/approve`,{},{cookie:adminCookie,headers:{origin:'https://elsewhere.example'}})).status,403);
  const peer=fixture(t,{withAdmin:false,sharedPath:f.dbPath});
  const results=await Promise.all([f.request('POST',`/api/users/${first.id}/approve`,{managerId:second.id,role:'admin'},{cookie:adminCookie}),peer.request('POST',`/api/users/${first.id}/approve`,{},{cookie:adminCookie})]);
  for(const result of results){assert.equal(result.status,200);assert.equal(result.data.user.id,first.id);assert.equal(result.data.user.role,'manager');assert.equal(result.data.user.active,true);assert.equal(result.data.user.approvalStatus,'approved');assert.equal(result.cookie,undefined);}
  const events=f.app.db.prepare("SELECT * FROM activity WHERE manager_id=? AND kind='user_approved'").all(first.id);
  assert.equal(events.length,1);assert.equal(events[0].actor_id,f.admin.id);
  assert.equal(f.app.db.prepare('SELECT approval_status FROM users WHERE id=?').get(second.id).approval_status,'pending');
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id=?').get(first.id).n,0);
  const login=await f.request('POST','/api/auth/login',{email:first.email,password});assert.equal(login.status,200);
  const listed=(await f.request('GET','/api/bootstrap',undefined,{cookie:adminCookie})).data.users;
  assert.equal(listed.find(u=>u.id===second.id).approvalStatus,'pending');
  assert.equal((await f.request('PATCH',`/api/users/${first.id}`,{active:false},{cookie:adminCookie})).status,200);
  assert.equal((await f.request('GET','/api/bootstrap',undefined,{cookie:login.cookie})).status,401);
  const repeated=await f.request('POST',`/api/users/${first.id}/approve`,{},{cookie:adminCookie});assert.equal(repeated.data.user.active,false);
  assert.equal(f.app.db.prepare("SELECT COUNT(*) AS n FROM activity WHERE manager_id=? AND kind='user_approved'").get(first.id).n,1);
  const activated=await f.request('PATCH',`/api/users/${first.id}`,{active:true},{cookie:adminCookie});assert.equal(activated.status,200);assert.equal(activated.data.user.approvalStatus,'approved');
  assert.equal((await f.request('POST',`/api/users/${f.admin.id}/approve`,{},{cookie:adminCookie})).status,404);
});

test('the additive approval migration preserves existing admin, manual, paused and earlier self-registered accounts and their sessions', async t => {
  const f=fixture(t);
  const manual=createUser(f.app.db,{name:'Manual antigo',email:'manual@example.test',password});
  const priorSignup=createUser(f.app.db,{name:'Cadastro anterior',email:'prior@example.test',password});
  const paused=createUser(f.app.db,{name:'Pausado anterior',email:'paused@example.test',password});
  f.app.db.prepare('UPDATE users SET active=0 WHERE id=?').run(paused.id);
  f.app.db.prepare('INSERT INTO activity VALUES(?,?,NULL,?,?,?,?)').run(randomUUID(),priorSignup.id,priorSignup.id,'manager_self_registered','Autocadastro anterior','2026-12-24T12:00:00Z');
  const cookies=[];
  for(const account of [f.admin,manual,priorSignup]) cookies.push((await f.request('POST','/api/auth/login',{email:account.email,password})).cookie);
  const authSentinel=join(f.dbPath+'-whatsapp-auth-preserved');writeFileSync(authSentinel,'fixture-auth-material',{mode:0o600});
  const sessionCount=f.app.db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n;
  await f.reopen(()=>{const legacy=new DatabaseSync(f.dbPath);legacy.exec('ALTER TABLE users DROP COLUMN approval_status');legacy.close();});
  const users=f.app.db.prepare('SELECT * FROM users').all();assert.equal(users.every(u=>u.approval_status==='approved'),true);
  assert.equal(f.app.db.prepare('SELECT active FROM users WHERE id=?').get(paused.id).active,0);
  assert.equal(f.app.db.prepare('SELECT active FROM users WHERE id=?').get(priorSignup.id).active,1);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n,sessionCount);
  for(const cookie of cookies) assert.equal((await f.request('GET','/api/bootstrap',undefined,{cookie})).status,200);
  assert.equal(readFileSync(authSentinel,'utf8'),'fixture-auth-material');
  const pending=(await f.request('POST','/api/auth/register',signup('after-migration@example.test'))).data.user;
  await f.reopen();
  assert.equal(f.app.db.prepare('SELECT approval_status FROM users WHERE id=?').get(pending.id).approval_status,'pending');
  assert.equal((await f.request('POST','/api/auth/login',{email:pending.email,password})).data.error.code,'ACCOUNT_PENDING');
  const approved=await f.request('POST',`/api/users/${pending.id}/approve`,{},{cookie:cookies[0]});assert.equal(approved.status,200);
  await f.reopen();assert.equal(f.app.db.prepare('SELECT approval_status FROM users WHERE id=?').get(pending.id).approval_status,'approved');
});
