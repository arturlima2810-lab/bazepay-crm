import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { mkdtempSync, rmSync, statSync, readFileSync, writeFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes, randomUUID } from 'node:crypto';
import * as webpush from 'web-push';
import { createApp } from '../server/app.mjs';
import { createUser } from '../server/db.mjs';
import { validatePushEndpoint, isPublicPushAddress, loadVapidKeys, createPublicPushAgent } from '../server/push.mjs';

const origin = 'https://push-crm.example.test', password = 'test-only-password-987!';
function requestFor(app) {
  return async (method, url, body, cookie, extra = {}) => {
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
    Object.assign(req, { method, url, socket: { remoteAddress: 'test-local' }, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json', origin }), ...(cookie ? { cookie } : {}), ...extra } });
    const headers = new Headers(); let status, text;
    const res = { setHeader(k,v) { headers.set(k,v); }, writeHead(s,h) { status=s; for (const [k,v] of Object.entries(h || {})) headers.set(k,v); this.headersSent=true; }, end(value) { text = value; } };
    await app.handler(req, res);
    return { status, data: JSON.parse(String(text)), cookie: headers.get('set-cookie')?.split(';')[0] };
  };
}
function subscription(token = randomUUID()) { return { endpoint: `https://fcm.googleapis.com/fcm/send/${token}`, expirationTime: null, keys: { p256dh: webpush.generateVAPIDKeys().publicKey, auth: randomBytes(16).toString('base64url') } }; }
async function fixture(t, { send, env = {} } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'bazepay-push-test-')), calls = [];
  const transport = async (...args) => { calls.push(args); return send ? send(...args) : { statusCode: 201 }; };
  const app = createApp({ dbPath: join(directory, 'crm.sqlite'), origin, env: { CRM_PUSH_AUTOSTART: 'false', CRM_PUSH_TIMEOUT_MS: '20', ...env }, pushTransport: transport });
  const users = { admin: createUser(app.db,{name:'Test Admin',email:'admin@example.test',role:'admin',password}), alice: createUser(app.db,{name:'Test Alice',email:'alice@example.test',password}), bob: createUser(app.db,{name:'Test Bob',email:'bob@example.test',password}) };
  const request = requestFor(app), cookies = {};
  async function login(user) { const result=await request('POST','/api/auth/login',{email:user.email,password}); assert.equal(result.status,200); return result.cookie; }
  for (const [key,user] of Object.entries(users)) cookies[key] = await login(user);
  const channel = (await request('POST','/api/channels',{name:'Test Channel',managerId:users.alice.id},cookies.admin)).data.channel;
  const target = (await request('POST','/api/contacts',{name:'Test Contact',phone:'5511999990000',channelId:channel.id},cookies.admin)).data;
  const devices = {};
  async function register(who, supplied = subscription()) { const deviceId=randomUUID(); const result=await request('POST','/api/push/subscriptions',{deviceId,subscription:supplied},cookies[who]); assert.equal(result.status,201); devices[who]={deviceId,subscription:supplied}; return devices[who]; }
  function inbound(id=randomUUID(), extra={}) { return app.ingestMessage({channelId:channel.id,providerId:id,direction:'in',phone:target.contact.phone,type:'text',text:'PRIVATE_CONTACT_MESSAGE_SENTINEL',name:'PRIVATE_CUSTOMER_NAME',timestamp:new Date().toISOString(),...extra}); }
  t.after(async()=>{await app.close();rmSync(directory,{recursive:true,force:true});});
  return { app,request,users,cookies,channel,target,devices,register,inbound,calls,directory,transport,login };
}

test('push config is authenticated, VAPID is persistent private and no subscription secrets enter bootstrap',async t=>{
  const f=await fixture(t); assert.equal((await f.request('GET','/api/push/config')).status,401);
  const config=(await f.request('GET','/api/push/config',undefined,f.cookies.alice)).data;
  assert.equal(config.enabled,true); assert.equal(Buffer.from(config.publicKey,'base64url').length,65); assert.equal('privateKey' in config,false);
  const path=join(f.directory,'push-vapid.json'); assert.equal(statSync(path).mode&0o777,0o600);
  const keys=loadVapidKeys({dbPath:join(f.directory,'crm.sqlite')}); assert.equal(keys.publicKey,config.publicKey);
  const device=await f.register('alice'); const boot=(await f.request('GET','/api/bootstrap',undefined,f.cookies.alice)).data;
  const serialized=JSON.stringify(boot); assert.equal(serialized.includes(device.subscription.endpoint),false); assert.equal(serialized.includes(device.subscription.keys.auth),false); assert.equal(serialized.includes(keys.privateKey),false);
});

test('SSRF validation only admits known HTTPS providers and public resolved addresses',async()=>{
  for(const url of ['https://fcm.googleapis.com/fcm/send/test','https://updates.push.services.mozilla.com/wpush/v2/test','https://web.push.apple.com/test','https://a.push.apple.com/test','https://wns2.notify.windows.com/?token=test']) assert.equal(validatePushEndpoint(url),url);
  for(const url of ['http://fcm.googleapis.com/fcm/send/test','https://fcm.googleapis.com:443/fcm/send/test','https://fcm.googleapis.com:8443/test','https://user:password@fcm.googleapis.com/test','https://fcm.googleapis.com/test#secret','https://fcm.googleapis.com.evil.test/test','https://127.0.0.1/test','https://[::1]/test','https://localhost/test','https://notify.windows.com.evil.test/test']) assert.throws(()=>validatePushEndpoint(url));
  for(const ip of ['127.0.0.1','10.0.0.1','192.168.1.1','172.16.0.1','169.254.169.254','::1','fc00::1','fe80::1','::ffff:127.0.0.1','2001:db8::1']) assert.equal(isPublicPushAddress(ip),false,ip);
  for(const ip of ['8.8.8.8','1.1.1.1','2606:4700:4700::1111']) assert.equal(isPublicPushAddress(ip),true,ip);
  const agent=createPublicPushAgent(async()=>[{address:'127.0.0.1',family:4}]);
  await assert.rejects(new Promise((resolve,reject)=>agent.options.lookup('fcm.googleapis.com',{},error=>error?reject(error):resolve())),/PUSH_DNS_REJECTED/); agent.destroy();
});

test('subscriptions validate keys, expiration and ownership; status can reconcile a rotated browser subscription',async t=>{
  const f=await fixture(t); const alice=await f.register('alice');
  assert.equal((await f.request('GET',`/api/push/status?deviceId=${alice.deviceId}`,undefined,f.cookies.alice)).data.subscribed,true);
  assert.equal((await f.request('POST','/api/push/status',{deviceId:alice.deviceId,subscription:alice.subscription},f.cookies.alice)).data.subscribed,true);
  assert.equal((await f.request('POST','/api/push/status',{deviceId:alice.deviceId,subscription:null},f.cookies.alice)).data.subscribed,false);
  assert.equal((await f.request('POST','/api/push/status',{deviceId:alice.deviceId,subscription:subscription()},f.cookies.alice)).data.subscribed,false);
  assert.equal((await f.request('GET',`/api/push/status?deviceId=${alice.deviceId}`,undefined,f.cookies.bob)).data.subscribed,false);
  assert.equal((await f.request('POST','/api/push/subscriptions',{deviceId:randomUUID(),subscription:alice.subscription},f.cookies.bob)).status,409);
  assert.equal((await f.request('POST','/api/push/subscriptions',{deviceId:randomUUID(),subscription:{...subscription(),expirationTime:Date.now()-1}},f.cookies.alice)).status,400);
  assert.equal((await f.request('POST','/api/push/subscriptions',{deviceId:randomUUID(),subscription:{...subscription(),keys:{auth:'bad',p256dh:'bad'}}},f.cookies.alice)).status,400);
  assert.equal((await f.request('POST','/api/push/subscriptions',{deviceId:randomUUID(),subscription:subscription()},f.cookies.alice,{origin:'https://evil.test'})).status,403);
});

test('new inbound notifies only current assignee with generic payload, never duplicates/history/echo/receipt',async t=>{
  const f=await fixture(t); await f.register('admin'); await f.register('alice'); await f.register('bob');
  const message=f.inbound('inbound-unique'); f.inbound('inbound-unique'); f.inbound('old-history',{historical:true}); f.inbound('echo-own',{direction:'out'});
  f.app.ingestStatus({channelId:f.channel.id,providerId:'echo-own',status:'read',timestamp:new Date().toISOString()});
  await f.app.flushPush(); assert.equal(f.calls.length,1); assert.equal(f.calls[0][0].endpoint,f.devices.alice.subscription.endpoint);
  const payload=JSON.parse(f.calls[0][1]); assert.deepEqual(payload,{kind:'message',title:'Nova mensagem no BazePay CRM',body:'Abra o aplicativo para consultar.',url:'/',tag:message.id});
  assert.equal(f.calls[0][1].includes('PRIVATE_'),false); assert.equal(f.calls[0][2].vapidDetails.subject,origin);
  await f.app.flushPush(); assert.equal(f.calls.length,1);
  await f.request('PATCH',`/api/conversations/${f.target.conversation.id}/assignee`,{assigneeId:f.users.bob.id},f.cookies.admin);
  f.inbound('after-transfer'); await f.app.flushPush(); assert.equal(f.calls.at(-1)[0].endpoint,f.devices.bob.subscription.endpoint);
});

test('replaying an old message after first subscription never creates a delayed notification',async t=>{
  const f=await fixture(t); f.inbound('before-opt-in'); await f.register('alice'); f.inbound('before-opt-in'); await f.app.flushPush(); assert.equal(f.calls.length,0);
});

test('pending approval blocks queued push, new enqueue and stale sessions even if active is inconsistent',async t=>{
  const f=await fixture(t);await f.register('alice');f.inbound('queued-before-pending');
  f.app.db.prepare("UPDATE users SET approval_status='pending',active=1 WHERE id=?").run(f.users.alice.id);
  await f.app.flushPush();assert.equal(f.calls.length,0);
  assert.equal(f.app.db.prepare("SELECT status FROM push_deliveries LIMIT 1").get().status,'cancelled');
  f.inbound('must-not-enqueue');assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM push_deliveries').get().n,1);
  assert.equal((await f.request('GET','/api/push/config',undefined,f.cookies.alice)).status,401);
  const approved=await f.request('POST',`/api/users/${f.users.alice.id}/approve`,{},f.cookies.admin);assert.equal(approved.status,200);
  assert.equal((await f.request('GET','/api/bootstrap',undefined,f.cookies.alice)).status,401);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id=?').get(f.users.alice.id).n,0);
  assert.ok(await f.login(f.users.alice));
});

test('explicit test targets only the supplied own device and never claims delivery',async t=>{
  const f=await fixture(t); const alice=await f.register('alice'); await f.register('bob');
  assert.equal((await f.request('POST','/api/push/test',{deviceId:alice.deviceId},f.cookies.bob)).status,404);
  assert.equal((await f.request('POST','/api/push/unsubscribe',{deviceId:alice.deviceId},f.cookies.bob)).status,200);
  const result=await f.request('POST','/api/push/test',{deviceId:alice.deviceId},f.cookies.alice); assert.equal(result.status,202); assert.deepEqual(result.data,{queued:true});
  await f.app.flushPush(); assert.equal(f.calls.length,1); assert.equal(f.calls[0][0].endpoint,alice.subscription.endpoint);
  assert.equal((await f.request('POST','/api/push/test',{deviceId:alice.deviceId},f.cookies.alice)).status,429);
});

test('session expiration preserves opt-in, while authenticated logout after re-login revokes the physical device',async t=>{
  const f=await fixture(t); const alice=await f.register('alice');
  f.app.db.prepare('UPDATE sessions SET expires_at=? WHERE user_id=?').run('2000-01-01T00:00:00.000Z',f.users.alice.id);
  f.inbound(); await f.app.flushPush(); assert.equal(f.calls.length,1);
  const newCookie=await f.login(f.users.alice);
  await f.request('POST','/api/auth/logout',{deviceId:alice.deviceId},newCookie);
  f.inbound(); await f.app.flushPush(); assert.equal(f.calls.length,1); assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id=?').get(f.users.alice.id).n,0);
});

test('a confirmed own browser subscription refreshes its session binding without creating a new subscription',async t=>{
  const f=await fixture(t); const alice=await f.register('alice');
  f.app.db.prepare('UPDATE sessions SET expires_at=? WHERE user_id=?').run('2000-01-01T00:00:00.000Z',f.users.alice.id);
  const cookie=await f.login(f.users.alice);
  const status=await f.request('POST','/api/push/status',{deviceId:alice.deviceId,subscription:alice.subscription},cookie);
  assert.equal(status.data.subscribed,true);assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get().n,1);
  await f.request('POST','/api/auth/logout',{},cookie);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get().n,0);
});

test('a subscription request with a delayed body cannot resurrect push after logout revokes its session',async t=>{
  const f=await fixture(t); const deviceId=randomUUID(), sub=subscription();
  let release, started; const gate=new Promise(resolve=>{release=resolve;}); const reading=new Promise(resolve=>{started=resolve;});
  const req={method:'POST',url:'/api/push/subscriptions',headers:{origin,'content-type':'application/json',cookie:f.cookies.alice},socket:{},async *[Symbol.asyncIterator](){started();await gate;yield Buffer.from(JSON.stringify({deviceId,subscription:sub}));}};
  let status, body;const res={setHeader(){},writeHead(value){status=value;this.headersSent=true;},end(value){body=value;}};
  const pending=f.app.handler(req,res);await reading;
  await f.request('POST','/api/auth/logout',{},f.cookies.alice);release();await pending;
  assert.equal(status,401);assert.equal(JSON.parse(body).error.code,'AUTH_REQUIRED');assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get().n,0);
});

test('an admin owning a channel receives that channel push without broadcasting to other admins',async t=>{
  const f=await fixture(t); await f.register('admin'); await f.register('alice');
  const channel=(await f.request('POST','/api/channels',{name:'Own Admin Channel',managerId:f.users.admin.id},f.cookies.admin)).data.channel;
  f.inbound('admin-channel-message',{channelId:channel.id,phone:'5511988880000'});await f.app.flushPush();
  assert.equal(f.calls.length,1);assert.equal(f.calls[0][0].endpoint,f.devices.admin.subscription.endpoint);
});

test('logout, password change and pause delete queued work before background delivery',async t=>{
  for(const action of ['logout','password','pause']) {
    const f=await fixture(t); await f.register('alice'); f.inbound();
    if(action==='logout') await f.request('POST','/api/auth/logout',{},f.cookies.alice);
    if(action==='password') await f.request('POST','/api/auth/password',{currentPassword:password,newPassword:'new-test-password-987!'},f.cookies.alice);
    if(action==='pause') await f.request('PATCH',`/api/users/${f.users.alice.id}`,{active:false},f.cookies.admin);
    await f.app.flushPush(); assert.equal(f.calls.length,0,action); assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get().n,0);
  }
});

test('404/410 removes expired endpoints and 429/5xx retries are bounded and durable',async t=>{
  for(const code of [404,410]) { const f=await fixture(t,{send:async()=>{throw {statusCode:code};}}); await f.register('alice'); f.inbound(); await f.app.flushPush(); assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get().n,0); }
  const f=await fixture(t,{send:async()=>{throw {statusCode:503};}}); await f.register('alice'); f.inbound();
  for(let attempt=1;attempt<=3;attempt++) { f.app.db.prepare('UPDATE push_deliveries SET next_attempt_at=0').run(); await f.app.flushPush(); assert.equal(f.calls.length,attempt); }
  const job=f.app.db.prepare('SELECT * FROM push_deliveries').get(); assert.equal(job.attempts,3); assert.equal(job.status,'failed'); await f.app.flushPush(); assert.equal(f.calls.length,3);
  const other=await fixture(t,{send:async()=>{throw {statusCode:429,headers:{'retry-after':'30'}};}}); await other.register('alice'); other.inbound(); await other.app.flushPush();
  assert.ok(other.app.db.prepare('SELECT next_attempt_at FROM push_deliveries').get().next_attempt_at>Date.now()+25000);
});

test('expired subscriptions and stale queued messages never send and transfer cancels an old recipient job',async t=>{
  const f=await fixture(t); await f.register('alice'); f.inbound();
  f.app.db.prepare('UPDATE push_subscriptions SET expiration_time=?').run(Date.now()-1); await f.app.flushPush(); assert.equal(f.calls.length,0);
  await f.register('alice'); f.inbound(); f.app.db.prepare('UPDATE push_deliveries SET created_at=?').run('2000-01-01T00:00:00.000Z'); await f.app.flushPush(); assert.equal(f.calls.length,0);
  f.inbound(); await f.request('PATCH',`/api/conversations/${f.target.conversation.id}/assignee`,{assigneeId:f.users.bob.id},f.cookies.admin); await f.app.flushPush(); assert.equal(f.calls.length,0);
});

test('restart keeps VAPID and durable pending work but never grants a fourth delivery attempt',async t=>{
  const f=await fixture(t);await f.register('alice');f.inbound('exhausted-before-restart');
  f.app.db.prepare("UPDATE push_deliveries SET status='sending',attempts=3").run();
  const restarted=createApp({dbPath:join(f.directory,'crm.sqlite'),origin,env:{CRM_PUSH_AUTOSTART:'false'},pushTransport:f.transport});
  try{
    await restarted.flushPush();assert.equal(f.calls.length,0);assert.equal(restarted.db.prepare('SELECT status FROM push_deliveries').get().status,'failed');
    f.inbound('new-pending-durable');await restarted.flushPush();assert.equal(f.calls.length,1);
    assert.equal(JSON.parse(readFileSync(join(f.directory,'push-vapid.json'),'utf8')).publicKey,f.calls[0][2].vapidDetails.publicKey);
  }finally{await restarted.close();}
});

test('invalid or symlink VAPID files disable push without replacing keys or breaking the CRM',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'bazepay-vapid-test-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,'push-vapid.json'); writeFileSync(path,'invalid-test-only');
  const app=createApp({dbPath:join(dir,'crm.sqlite'),origin,env:{CRM_PUSH_AUTOSTART:'false'},pushTransport:async()=>({statusCode:201})});
  try { const user=createUser(app.db,{name:'Test',email:'test@example.test',password,role:'admin'}); const request=requestFor(app);const cookie=(await request('POST','/api/auth/login',{email:user.email,password})).cookie;assert.equal((await request('GET','/api/push/config',undefined,cookie)).data.enabled,false);assert.equal((await request('GET','/api/bootstrap',undefined,cookie)).status,200);assert.equal(readFileSync(path,'utf8'),'invalid-test-only'); } finally {await app.close();}
  const link=join(dir,'symlink.json');symlinkSync(path,link);assert.throws(()=>loadVapidKeys({dbPath:join(dir,'crm.sqlite'),env:{CRM_PUSH_VAPID_PATH:link}}));
});
