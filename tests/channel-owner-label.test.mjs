import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.mjs';
import { createUser } from '../server/db.mjs';

const origin = 'https://owner-label.example.test';
const password = 'Owner-label-test-only-password-2026!';

async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'crm-owner-label-'));
  const calls = [];
  const whatsapp = {
    getStatus() { return { status: 'qr', qrDataUrl: 'data:image/png;base64,cWE=', pairingCode: 'ABCD1234', pairingExpiresAt: '2099-01-01T00:00:00.000Z' }; },
    async connect(id) { calls.push({ type: 'connect', id }); },
    async disconnect(id) { calls.push({ type: 'disconnect', id }); },
    async pairByNumber(id) { calls.push({ type: 'pair', id }); return { status: 'connecting' }; },
    async close() {},
  };
  const app = createApp({ dbPath: join(dir, 'crm.sqlite'), origin, env: { CRM_PUSH_ENABLED: 'false' }, whatsapp });
  t.after(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); });
  async function request(method, path, body, cookie) {
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
    Object.assign(req, { method, url: path, headers: { ...(body === undefined ? {} : { origin, 'content-type': 'application/json' }), ...(cookie ? { cookie } : {}) }, socket: { remoteAddress: '192.0.2.15' } });
    const headers = new Headers(), chunks = []; let status;
    const res = { headersSent: false, setHeader(k, v) { headers.set(k, v); }, writeHead(s, h = {}) { status = s; Object.entries(h).forEach(([k, v]) => headers.set(k, v)); this.headersSent = true; }, write(v) { chunks.push(Buffer.from(v)); return true; }, end(v) { if (v !== undefined) chunks.push(Buffer.from(v)); } };
    await app.handler(req, res);
    const bytes = Buffer.concat(chunks);
    return { status, data: bytes.length ? JSON.parse(bytes.toString()) : null, cookie: headers.get('set-cookie')?.split(';')[0] };
  }
  const users = {}, cookies = {}, channels = {};
  for (const [key, role] of [['admin', 'admin'], ['owner', 'manager'], ['recipient', 'manager'], ['unrelated', 'manager']]) {
    users[key] = createUser(app.db, { name: `Fixture ${key}`, email: `${key}@owner-label.example.test`, password, role });
    const login = await request('POST', '/api/auth/login', { email: users[key].email, password });
    assert.equal(login.status, 200); cookies[key] = login.cookie;
  }
  for (const key of Object.keys(users)) {
    const created = await request('POST', '/api/channels', { name: `Canal ${key}`, managerId: users[key].id }, cookies.admin);
    assert.equal(created.status, 201); channels[key] = created.data.channel;
  }
  const created = await request('POST', '/api/contacts', { name: 'Contato transferido de fixture', phone: '5511999991111', channelId: channels.owner.id }, cookies.admin);
  assert.equal(created.status, 201);
  const transferred = await request('PATCH', `/api/conversations/${created.data.conversation.id}/assignee`, { assigneeId: users.recipient.id }, cookies.admin);
  assert.equal(transferred.status, 200);
  return { app, request, users, cookies, channels, calls, conversation: transferred.data.conversation };
}

test('transferred conversations include the channel owner name without expanding manager users or connection permissions', async t => {
  const f = await fixture(t);
  const response = await f.request('GET', '/api/bootstrap', undefined, f.cookies.recipient);
  assert.equal(response.status, 200);
  const data = response.data, inherited = data.channels.find(c => c.id === f.channels.owner.id);
  assert.equal(inherited.managerName, f.users.owner.name);
  assert.equal(inherited.managerId, f.users.owner.id);
  assert.equal(data.conversations.find(c => c.id === f.conversation.id).assigneeId, f.users.recipient.id);
  assert.deepEqual(data.users.map(u => u.id), [f.users.recipient.id]);
  assert.deepEqual(new Set(data.channels.map(c => c.id)), new Set([f.channels.owner.id, f.channels.recipient.id]));
  assert.doesNotMatch(JSON.stringify(data), /owner@owner-label|unrelated@owner-label|ABCD1234|qrDataUrl|pairingExpiresAt/);
  assert.equal('email' in inherited, false); assert.equal('role' in inherited, false); assert.equal('active' in inherited, false);
  for (const [method, operation, body] of [['GET', 'status', undefined], ['POST', 'connect', {}], ['POST', 'disconnect', {}], ['POST', 'pairing-code', { phone: '5511999999999' }]]) {
    const denied = await f.request(method, `/api/channels/${inherited.id}/${operation}`, body, f.cookies.recipient);
    assert.equal(denied.status, 404, operation);
  }
  assert.deepEqual(f.calls, []);
  assert.equal((await f.request('GET', `/api/conversations/${f.conversation.id}/messages`, undefined, f.cookies.recipient)).status, 200);
});

test('master sees the correct owner name for every authorized channel, including an admin-owned number', async t => {
  const f = await fixture(t);
  const response = await f.request('GET', '/api/bootstrap', undefined, f.cookies.admin);
  assert.equal(response.status, 200);
  assert.equal(response.data.channels.length, 4);
  for (const [key, channel] of Object.entries(f.channels)) {
    assert.equal(channel.managerName, f.users[key].name, 'channel creation response uses the same projection');
    assert.equal(response.data.channels.find(c => c.id === channel.id).managerName, f.users[key].name);
  }
  assert.equal((await f.request('GET', `/api/channels/${f.channels.owner.id}/status`, undefined, f.cookies.admin)).status, 200);
});

test('paused or pending channel owners retain their legitimate display name without adding unrelated channels or user records', async t => {
  const f = await fixture(t);
  for (const approval of ['approved', 'pending']) {
    f.app.db.prepare('UPDATE users SET active=0,approval_status=? WHERE id=?').run(approval, f.users.owner.id);
    const response = await f.request('GET', '/api/bootstrap', undefined, f.cookies.recipient);
    assert.equal(response.status, 200);
    assert.equal(response.data.channels.find(c => c.id === f.channels.owner.id).managerName, f.users.owner.name);
    assert.deepEqual(response.data.users.map(u => u.id), [f.users.recipient.id]);
    assert.equal(response.data.channels.some(c => c.id === f.channels.unrelated.id), false);
    assert.equal((await f.request('GET', `/api/channels/${f.channels.owner.id}/status`, undefined, f.cookies.recipient)).status, 404);
    const master = await f.request('GET', '/api/bootstrap', undefined, f.cookies.admin);
    assert.equal(master.data.channels.find(c => c.id === f.channels.owner.id).managerName, f.users.owner.name);
  }
});
