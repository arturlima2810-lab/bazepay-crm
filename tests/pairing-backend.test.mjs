import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createApp } from '../server/app.mjs';
import { createUser } from '../server/db.mjs';

const origin = 'https://crm.example.test';
const password = 'Pairing-test-only-password-2026!';
const pairingCode = 'ABCD1234';

function requests(app) {
  return async (method, path, body, cookie, extra = {}) => {
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
    Object.assign(req, { method, url: path, headers: { ...(body === undefined ? {} : { origin, 'content-type': 'application/json' }), ...(cookie ? { cookie } : {}), ...extra }, socket: { remoteAddress: '192.0.2.1' } });
    const headers = new Headers(), chunks = []; let status;
    const res = { headersSent: false, setHeader(k,v) { headers.set(k,v); }, writeHead(s,h = {}) { status=s; Object.entries(h).forEach(([k,v])=>headers.set(k,v)); this.headersSent=true; }, write(v) { chunks.push(Buffer.from(v)); return true; }, end(v) { if(v !== undefined) chunks.push(Buffer.from(v)); } };
    await app.handler(req,res);
    const bytes=Buffer.concat(chunks);
    return {status,headers,cookie:headers.get('set-cookie')?.split(';')[0],data:bytes.length && headers.get('content-type')?.includes('application/json')?JSON.parse(bytes.toString()):null};
  };
}

async function fixture(t, { pair, unavailable = false } = {}) {
  const directory=mkdtempSync(join(tmpdir(),'crm-pairing-api-'));
  const states=new Map(),calls=[],connects=[];
  const adapter={
    setHandlers() {}, getStatus(id) {return states.get(id) || {status:'disconnected'};},
    async connect(id) {connects.push(id);states.set(id,{status:'qr',qrDataUrl:'data:image/png;base64,cWE='});},
    async disconnect(id) {states.set(id,{status:'disconnected'});}, async close() {},
    ...(!unavailable?{async pairByNumber(id,phone) {
      calls.push({id,phone});
      const result=pair?await pair({id,phone,states}):{status:'pairing',pairingMethod:'number',pairingCode,pairingExpiresAt:new Date(Date.now()+120000).toISOString()};
      states.set(id,result);return result;
    }}:{}),
  };
  const app=createApp({dbPath:join(directory,'crm.sqlite'),origin,env:{CRM_PUSH_ENABLED:'false'},whatsapp:adapter});
  const request=requests(app);
  const admin=createUser(app.db,{name:'Master de teste',email:'master@example.test',password,role:'admin'});
  const owner=createUser(app.db,{name:'Gerente de teste',email:'owner@example.test',password});
  const other=createUser(app.db,{name:'Outro gerente',email:'other@example.test',password});
  const cookies={};
  for(const [key,account] of Object.entries({admin,owner,other})) cookies[key]=(await request('POST','/api/auth/login',{email:account.email,password})).cookie;
  const channel=(await request('POST','/api/channels',{name:'Canal de teste',managerId:owner.id},cookies.admin)).data.channel;
  t.after(async()=>{await app.close();rmSync(directory,{recursive:true,force:true});});
  return {app,request,admin,owner,other,cookies,channel,calls,states,connects};
}

test('number pairing is restricted to the authenticated channel owner or master and remains separate from CRM login',async t=>{
  const f=await fixture(t),path=`/api/channels/${f.channel.id}/pairing-code`;
  assert.equal((await f.request('POST',path,{phone:'5511999999999'})).status,401);
  assert.equal((await f.request('POST',path,{phone:'5511999999999'},f.cookies.other)).status,404);
  assert.equal((await f.request('POST',path,{phone:'5511999999999'},f.cookies.owner,{origin:'https://foreign.example'})).status,403);
  assert.equal((await f.request('GET',path,undefined,f.cookies.owner)).status,404);
  assert.equal(f.calls.length,0);
  const own=await f.request('POST',path,{phone:'+55 (11) 99999-9999'},f.cookies.owner);
  assert.equal(own.status,200);assert.equal(own.data.pairingCode,pairingCode);
  assert.equal(own.headers.get('cache-control'),'no-store');assert.equal(own.cookie,undefined);
  assert.deepEqual(f.calls,[{id:f.channel.id,phone:'5511999999999'}]);
  assert.equal((await f.request('POST',path,{phone:'5511999999999'},f.cookies.admin)).status,200);
});

test('pairing credentials are available only in private channel status and never bootstrap, channel identity or activity',async t=>{
  const f=await fixture(t),path=`/api/channels/${f.channel.id}`;
  await f.request('POST',`${path}/pairing-code`,{phone:'5511999999999'},f.cookies.owner);
  const privateStatus=await f.request('GET',`${path}/status`,undefined,f.cookies.owner);
  assert.equal(privateStatus.data.pairingCode,pairingCode);assert.equal(privateStatus.headers.get('cache-control'),'no-store');
  assert.equal((await f.request('GET',`${path}/status`,undefined,f.cookies.other)).status,404);
  for(const cookie of [f.cookies.admin,f.cookies.owner]) {
    const publicData=await f.request('GET','/api/bootstrap',undefined,cookie);
    assert.doesNotMatch(JSON.stringify(publicData.data),/ABCD1234|pairingCode|pairingExpiresAt|qrDataUrl/);
  }
  assert.equal(f.app.db.prepare('SELECT display_phone FROM channels WHERE id=?').get(f.channel.id).display_phone,'');
  const activity=f.app.db.prepare("SELECT description FROM activity WHERE kind='whatsapp_pairing'").all();
  assert.equal(activity.length,1);assert.doesNotMatch(JSON.stringify(activity),/ABCD1234|5511999999999/);
});

test('invalid input, paused owners and pending managers cannot initiate number pairing',async t=>{
  const f=await fixture(t),path=`/api/channels/${f.channel.id}/pairing-code`;
  for(const body of [{},{phone:5511999999999},{phone:'0123456789'},{phone:'5511invalid'},{phone:'1'.repeat(31)},{phone:'5511999999999',role:'admin'}]) assert.equal((await f.request('POST',path,body,f.cookies.owner)).status,400);
  assert.equal(f.calls.length,0);
  await f.request('PATCH',`/api/users/${f.owner.id}`,{active:false},f.cookies.admin);
  assert.equal((await f.request('POST',path,{phone:'5511999999999'},f.cookies.admin)).status,409);
  assert.equal((await f.request('POST',path,{phone:'5511999999999'},f.cookies.owner)).status,401);
  const pending=createUser(f.app.db,{name:'Pendente',email:'pending@example.test',password,approvalStatus:'pending'}),id=randomUUID();
  f.app.db.prepare('INSERT INTO channels(id,name,display_phone,manager_id,created_at) VALUES(?,?,?,?,?)').run(id,'Pendente','',pending.id,new Date().toISOString());
  assert.equal((await f.request('POST',`/api/channels/${id}/pairing-code`,{phone:'5511999999999'},f.cookies.admin)).status,409);
  assert.equal(f.calls.length,0);
});

test('provider errors and throttling return controlled messages without leaking provider details',async t=>{
  let errorCode='WHATSAPP_PAIRING_RATE_LIMIT';
  const f=await fixture(t,{pair:async()=>{throw Object.assign(new Error('provider secret ABCD1234'),{code:errorCode});}}),path=`/api/channels/${f.channel.id}/pairing-code`;
  for(const [code,status] of [['WHATSAPP_PAIRING_RATE_LIMIT',429],['WHATSAPP_PAIRING_BUSY',429],['WHATSAPP_INVALID_PHONE',400],['WHATSAPP_PAIRING_TIMEOUT',504],['WHATSAPP_PAIRING_UNAVAILABLE',503],['BAD_PROVIDER_RAW',502]]) {
    errorCode=code;const result=await f.request('POST',path,{phone:'5511999999999'},f.cookies.owner);
    assert.equal(result.status,status);assert.doesNotMatch(JSON.stringify(result.data),/provider secret|ABCD1234|BAD_PROVIDER_RAW/);
  }
});

test('unavailable number pairing preserves the QR alternative',async t=>{
  const f=await fixture(t,{unavailable:true}),path=`/api/channels/${f.channel.id}`;
  assert.equal((await f.request('POST',`${path}/pairing-code`,{phone:'5511999999999'},f.cookies.owner)).status,503);
  const qr=await f.request('POST',`${path}/connect`,{},f.cookies.owner);
  assert.equal(qr.status,200);assert.equal(qr.data.status,'qr');assert.equal(f.connects.length,1);
});

test('a session revoked while a pairing request waits cannot receive its credential',async t=>{
  let finish,entered;
  const started=new Promise(resolve=>{entered=resolve;});
  const pending=new Promise(resolve=>{finish=resolve;});
  const f=await fixture(t,{pair:async()=>{entered();await pending;return {status:'pairing',pairingCode,pairingMethod:'number'};}}),path=`/api/channels/${f.channel.id}/pairing-code`;
  const request=f.request('POST',path,{phone:'5511999999999'},f.cookies.owner);
  await started;
  await f.request('POST','/api/auth/logout',{},f.cookies.owner);
  finish();const result=await request;
  assert.equal(result.status,401);assert.doesNotMatch(JSON.stringify(result.data),/ABCD1234/);
});
