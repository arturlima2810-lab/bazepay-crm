import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { mkdtempSync, rmSync } from 'node:fs';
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
  const adapter = { setHandlers() {}, getStatus(id) { return connects.includes(id) ? { status: 'qr', qrDataUrl: 'data:image/png;base64,fixture-only' } : { status: 'disconnected' }; }, async connect(id) { connects.push(id); }, async close() {} };
  const dbPath = sharedPath || join(folder, 'crm.sqlite');
  const app = createApp({ dbPath, origin, env: { CRM_PUSH_ENABLED: 'false', ...env }, whatsapp: adapter });
  const admin = withAdmin ? createUser(app.db, { name: 'Admin reservado', email: 'admin@example.test', password, role: 'admin' }) : null;
  t.after(async () => { await app.close(); if (folder) rmSync(folder, { recursive: true, force: true }); });
  return { app, admin, request: requestFor(app), connects, dbPath };
}

test('public registration page is fresh, trailing slash canonicalizes and status discloses only availability', async t => {
  const f = fixture(t);
  const page = await f.request('GET', '/cadastro');
  assert.equal(page.status, 200); assert.match(page.headers.get('content-type'), /text\/html/); assert.equal(page.headers.get('cache-control'), 'no-store');
  const head = await f.request('HEAD', '/cadastro'); assert.equal(head.status, 200); assert.equal(head.bytes.length, 0);
  const slash = await f.request('GET', '/cadastro/'); assert.equal(slash.status, 308); assert.equal(slash.headers.get('location'), '/cadastro');
  assert.equal((await f.request('GET', '/cadastro/app.js')).status, 404);
  const status = await f.request('GET', '/api/registration/status');
  assert.deepEqual(status.data, { enabled: true }); assert.equal(status.headers.get('cache-control'), 'no-store');
});

test('self registration fixes manager role, creates one own channel and signs in with a protected cookie', async t => {
  const f = fixture(t);
  const result = await f.request('POST', '/api/auth/register', { ...signup('  New.Manager@Example.Test  '), displayPhone: '+55 (12) 95371-0000' });
  assert.equal(result.status, 201); assert.equal(result.data.user.email, 'new.manager@example.test');
  assert.equal(result.data.user.role, 'manager'); assert.equal(result.data.user.active, true);
  assert.equal(result.data.channel.managerId, result.data.user.id); assert.equal(result.data.channel.displayPhone, '5512953710000');
  assert.equal(result.data.channel.configured, false);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS count FROM channels WHERE manager_id=?').get(result.data.user.id).count, 1);
  assert.match(result.headers.get('set-cookie'), /HttpOnly/); assert.match(result.headers.get('set-cookie'), /SameSite=Strict/); assert.match(result.headers.get('set-cookie'), /Secure/);
  const serialized = JSON.stringify(result.data); assert.doesNotMatch(serialized, /password|password_hash|session|qrDataUrl|token_hash/);
  const session = await f.request('GET', '/api/session', undefined, { cookie: result.cookie }); assert.equal(session.data.user.id, result.data.user.id);
  const connect = await f.request('POST', `/api/channels/${result.data.channel.id}/connect`, {}, { cookie: result.cookie });
  assert.equal(connect.status, 200); assert.equal(connect.data.status, 'qr'); assert.deepEqual(f.connects, [result.data.channel.id]);
});

test('a new manager sees only their workspace and can use their daily tasks without reaching existing data', async t => {
  const f = fixture(t);
  const adminCookie = (await f.request('POST', '/api/auth/login', { email: f.admin.email, password })).cookie;
  const oldChannel = (await f.request('POST', '/api/channels', { name: 'Canal reservado', managerId: f.admin.id }, { cookie: adminCookie })).data.channel;
  const oldContact = (await f.request('POST', '/api/contacts', { name: 'Contato reservado', phone: '5511999990000', channelId: oldChannel.id }, { cookie: adminCookie })).data;
  const oldTask = (await f.request('POST', '/api/tasks', { title: 'Tarefa reservada', managerId: f.admin.id, dueAt: '2026-12-25T12:00:00Z' }, { cookie: adminCookie })).data.task;
  const joined = await f.request('POST', '/api/auth/register', signup());
  const own = { cookie: joined.cookie };
  const bootstrap = (await f.request('GET', '/api/bootstrap', undefined, own)).data;
  assert.deepEqual(bootstrap.users, [joined.data.user]); assert.deepEqual(bootstrap.contacts, []); assert.deepEqual(bootstrap.conversations, []); assert.deepEqual(bootstrap.tasks, []);
  assert.deepEqual(bootstrap.channels.map(c => c.id), [joined.data.channel.id]);
  assert.doesNotMatch(JSON.stringify(bootstrap), /Canal reservado|Contato reservado|Tarefa reservada|admin@example/);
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
  for (const [key, value] of Object.entries({ role: 'admin', active: true, managerId: f.admin.id, userId: f.admin.id, id: f.admin.id, channelId: 'existing-channel' })) {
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
  assert.deepEqual((await fresh.request('GET', '/api/registration/status')).data, { enabled: false });
  assert.equal((await fresh.request('POST', '/api/auth/register', signup())).status, 503);
  assert.equal(fresh.app.db.prepare('SELECT COUNT(*) AS count FROM users').get().count, 0);
  const disabled = fixture(t, { env: { CRM_REGISTRATION_ENABLED: 'false' } });
  assert.deepEqual((await disabled.request('GET', '/api/registration/status')).data, { enabled: false });
  assert.equal((await disabled.request('POST', '/api/auth/register', signup())).status, 503);
  assert.equal((await disabled.request('POST', '/api/auth/login', { email: disabled.admin.email, password })).status, 200);
});

test('simultaneous duplicate requests through separate app instances create only one account, channel and session', async t => {
  const f = fixture(t);
  const second = fixture(t, { withAdmin: false, sharedPath: f.dbPath });
  const responses = await Promise.all([f.request('POST', '/api/auth/register', signup('Same@Example.Test')), second.request('POST', '/api/auth/register', signup('same@example.test'))]);
  assert.deepEqual(responses.map(r => r.status).sort(), [201, 409]);
  const account = f.app.db.prepare('SELECT * FROM users WHERE email=?').get('same@example.test');
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS count FROM users WHERE email=?').get(account.email).count, 1);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS count FROM channels WHERE manager_id=?').get(account.id).count, 1);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS count FROM sessions WHERE user_id=?').get(account.id).count, 1);
});

test('an account, channel, session and activity roll back together if provisioning fails', async t => {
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
