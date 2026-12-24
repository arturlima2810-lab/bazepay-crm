import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { createApp } from '../server/app.mjs';
import { openDatabase, createUser } from '../server/db.mjs';
import { applyAdminProvisioning, AdminProvisioningError } from '../server/admin-provisioning.mjs';

const origin='https://invitations.example.test',password='Fixture-only-password-2026!';
const hash=value=>createHash('sha256').update(value).digest('hex');
function invitation(email='new-admin@example.test'){
  const token=randomBytes(32).toString('hex');
  return{token,entry:{email,name:'Administrador convidado',requireNew:true,tokenHash:hash(token),expiresAt:new Date(Date.now()+86400000).toISOString()}};
}
async function request(app,method,path,body,extra={}){
  const req=Readable.from(body===undefined?[]:[Buffer.from(JSON.stringify(body))]);
  Object.assign(req,{method,url:path,socket:{remoteAddress:'invitation-fixture'},headers:{...(body===undefined?{}:{origin,'content-type':'application/json'}),...extra}});
  const headers=new Headers(),chunks=[];let status;
  const res={headersSent:false,setHeader(k,v){headers.set(k,v);},writeHead(s,h={}){status=s;Object.entries(h).forEach(([k,v])=>headers.set(k,v));this.headersSent=true;},write(v){chunks.push(Buffer.from(v));return true;},end(v){if(v!==undefined)chunks.push(Buffer.from(v));}};
  await app.handler(req,res);const bytes=Buffer.concat(chunks);
  return{status,headers,cookie:headers.get('set-cookie')?.split(';')[0],data:headers.get('content-type')?.includes('application/json')&&bytes.length?JSON.parse(bytes.toString()):null};
}
function fixture(t,{existing=false}={}){
  const directory=mkdtempSync(join(tmpdir(),'bazepay-admin-invite-')),dbPath=join(directory,'crm.sqlite');
  const db=openDatabase(dbPath);
  const old=createUser(db,{name:'Nome anterior',email:'existing-admin@example.test',role:'admin',password});
  const inv=invitation(existing?old.email:undefined);if(existing)inv.entry.requireNew=false;
  const manifest={batchId:randomUUID(),admins:[inv.entry],renames:[]};
  db.close();
  const options={dbPath,origin,env:{CRM_PUSH_ENABLED:'false',CRM_ADMIN_PROVISIONING:JSON.stringify(manifest)}};
  let app=createApp(options);
  const value={app,old,inv,manifest,options,request:(...args)=>request(app,...args)};
  value.reopen=async()=>{await app.close();app=createApp(options);value.app=app;};
  t.after(async()=>{await app.close();rmSync(directory,{recursive:true,force:true});});
  return value;
}

test('a new administrator activates once with their own password and receives no automatic session',async t=>{
  const f=fixture(t);
  const status=await f.request('POST','/api/admin-invitations/status',{token:f.inv.token});
  assert.deepEqual(status.data,{email:f.inv.entry.email,name:f.inv.entry.name,activationRequired:true});assert.equal(status.cookie,undefined);
  const before=f.app.db.prepare('SELECT * FROM users WHERE email=?').get(f.inv.entry.email);
  assert.equal(before.role,'admin');assert.equal(before.active,0);assert.equal(before.admin_activation_required,1);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id=?').get(before.id).n,0);
  const activated=await f.request('POST','/api/admin-invitations/activate',{token:f.inv.token,name:'Nome escolhido',password});
  assert.equal(activated.status,200);assert.deepEqual(activated.data,{activated:true});assert.equal(activated.cookie,undefined);
  assert.equal((await f.request('GET','/api/session')).data.user,null);
  const login=await f.request('POST','/api/auth/login',{email:f.inv.entry.email,password});assert.equal(login.status,200);assert.equal(login.data.user.role,'admin');
  const boot=await f.request('GET','/api/bootstrap',undefined,{cookie:login.cookie});assert.equal(boot.status,200);assert.equal(boot.data.user.name,'Nome escolhido');
  assert.ok(boot.data.activity.every(a=>Object.hasOwn(a,'managerId')));
  const serialized=JSON.stringify(boot.data);assert.equal(serialized.includes(f.inv.token),false);assert.equal(serialized.includes(f.inv.entry.tokenHash),false);
});

test('replay, concurrent activation and expiry are rejected while an applied batch remains restart-safe after expiry',async t=>{
  const f=fixture(t);
  const results=await Promise.all([f.request('POST','/api/admin-invitations/activate',{token:f.inv.token,name:'Primeiro',password}),f.request('POST','/api/admin-invitations/activate',{token:f.inv.token,name:'Segundo',password})]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,403]);
  assert.equal((await f.request('POST','/api/admin-invitations/status',{token:f.inv.token})).status,403);
  assert.equal((await f.request('POST','/api/admin-invitations/activate',{token:f.inv.token,name:'Repetido',password})).status,403);
  const second=invitation('expired-admin@example.test');
  applyAdminProvisioning(f.app.db,JSON.stringify({batchId:randomUUID(),admins:[second.entry]}));
  f.app.db.prepare('UPDATE admin_invitations SET expires_at=? WHERE token_hash=?').run(Date.now()-1,second.entry.tokenHash);
  assert.equal((await f.request('POST','/api/admin-invitations/status',{token:second.token})).status,403);
  const future=Date.now()+8*86400000;t.mock.method(Date,'now',()=>future);
  assert.equal(applyAdminProvisioning(f.app.db,JSON.stringify(f.manifest)).applied,false);
  assert.throws(()=>applyAdminProvisioning(f.app.db,JSON.stringify({batchId:randomUUID(),admins:[second.entry]})),AdminProvisioningError);
});

test('activation cannot inject a role, e-mail or another user and malformed data never consumes the invite',async t=>{
  const f=fixture(t);
  for(const field of ['role','email','active','userId','approvalStatus']){
    const result=await f.request('POST','/api/admin-invitations/activate',{token:f.inv.token,name:'Teste',password,[field]:'injected'});assert.equal(result.status,400);
  }
  assert.equal((await f.request('POST','/api/admin-invitations/activate',{token:f.inv.token,name:'Teste',password:'short'})).status,400);
  assert.equal((await f.request('POST','/api/admin-invitations/status',{token:f.inv.token})).data.activationRequired,true);
  assert.equal(f.app.db.prepare('SELECT role FROM users WHERE id=?').get(f.old.id).role,'admin');
  assert.equal((await f.request('POST','/api/auth/register',{name:'Public',email:'public@example.test',password,role:'admin'})).status,400);
});

test('invitation endpoints enforce origin, JSON and durable rate limits without exposing token values',async t=>{
  const f=fixture(t);
  assert.equal((await f.request('POST','/api/admin-invitations/status',{token:f.inv.token},{origin:'https://elsewhere.example'})).status,403);
  assert.equal((await f.request('POST','/api/admin-invitations/activate',{token:f.inv.token,name:'Teste',password},{'content-type':'text/plain'})).status,415);
  for(let i=0;i<30;i++)assert.equal((await f.request('POST','/api/admin-invitations/status',{token:'bad'})).status,403);
  await f.reopen();
  const blocked=await f.request('POST','/api/admin-invitations/status',{token:f.inv.token});assert.equal(blocked.status,429);assert.equal(blocked.data.error.code,'INVITATION_RATE_LIMIT');
  assert.equal(JSON.stringify(f.app.db.prepare('SELECT * FROM registration_limits').all()).includes(f.inv.token),false);
});

test('existing administrators keep their password, id, sessions, phone and history when only renamed, and provisioning is idempotent',async t=>{
  const f=fixture(t,{existing:true});
  assert.equal((await f.request('POST','/api/admin-invitations/status',{token:f.inv.token})).data.activationRequired,false);
  const login=await f.request('POST','/api/auth/login',{email:f.old.email,password});assert.equal(login.status,200);
  const before=f.app.db.prepare('SELECT * FROM users WHERE id=?').get(f.old.id);
  const channel=(await f.request('POST','/api/channels',{name:'Canal anterior',displayPhone:'5511999990000',managerId:f.old.id},{cookie:login.cookie})).data.channel;
  f.app.ingestMessage({channelId:channel.id,providerId:'preserved',direction:'in',phone:'5511988880000',type:'text',text:'Histórico preservado',timestamp:'2026-12-24T12:00:00Z'});
  const rename=invitation('another-new@example.test');const manifest={batchId:randomUUID(),admins:[rename.entry],renames:[{email:f.old.email,name:'Nome atualizado',channelNames:[{from:'Canal anterior',to:'Canal atualizado'}]}]};
  const result=applyAdminProvisioning(f.app.db,JSON.stringify(manifest));assert.equal(result.renamed,1);assert.equal(result.channelRenamed,1);assert.equal(result.adminAccounts,2);
  assert.equal((await f.request('GET','/api/bootstrap',undefined,{cookie:login.cookie})).status,200);
  const after=f.app.db.prepare('SELECT * FROM users WHERE id=?').get(f.old.id);assert.equal(after.id,before.id);assert.equal(after.password_hash,before.password_hash);assert.equal(after.role,before.role);
  const row=f.app.db.prepare('SELECT * FROM channels WHERE id=?').get(channel.id);assert.equal(row.display_phone,'5511999990000');assert.equal(row.name,'Canal atualizado');
  assert.equal(f.app.db.prepare("SELECT COUNT(*) AS n FROM messages WHERE text='Histórico preservado'").get().n,1);
  assert.equal((await f.request('POST','/api/admin-invitations/activate',{token:f.inv.token,name:'Não mudar',password:'Another-fixture-password-2026!'})).status,409);
  const count=f.app.db.prepare('SELECT COUNT(*) AS n FROM admin_invitations').get().n;
  assert.equal(applyAdminProvisioning(f.app.db,JSON.stringify(manifest)).applied,false);assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM admin_invitations').get().n,count);
  assert.throws(()=>applyAdminProvisioning(f.app.db,JSON.stringify({...manifest,renames:[]})),AdminProvisioningError);
});

test('requireNew collisions, missing rename targets and malformed manifests roll back the whole batch with a generic failure',async t=>{
  const f=fixture(t),first=invitation('would-be-created@example.test'),collision=invitation(f.old.email);
  const before=f.app.db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  for(const manifest of [{batchId:randomUUID(),admins:[first.entry,collision.entry]},{batchId:randomUUID(),admins:[first.entry],renames:[{email:'missing@example.test',name:'Inexistente'}]},{batchId:randomUUID(),admins:[first.entry,{...collision.entry,tokenHash:'invalid'}]}]){
    const batches=f.app.db.prepare('SELECT COUNT(*) AS n FROM admin_provisioning_batches').get().n;
    assert.throws(()=>applyAdminProvisioning(f.app.db,JSON.stringify(manifest)),error=>error instanceof AdminProvisioningError&&!error.message.includes(first.entry.email));
    assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM users').get().n,before);assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM admin_provisioning_batches').get().n,batches);
    assert.equal(f.app.db.prepare('SELECT 1 FROM admin_invitations WHERE token_hash=?').get(first.entry.tokenHash),undefined);
  }
});

test('provisioning exposes only safe typed reasons and rolls back collision, missing-target and database failures',async t=>{
  const f=fixture(t),fresh=invitation('uncommitted@example.test'),collision=invitation(f.old.email);
  const cases=[['INVALID_MANIFEST','{bad-json'],['BATCH_MISMATCH',JSON.stringify({...f.manifest,renames:[{email:f.old.email,name:'Changed'}]})],['NEW_ACCOUNT_COLLISION',JSON.stringify({batchId:randomUUID(),admins:[fresh.entry,collision.entry]})],['RENAME_TARGET_MISSING',JSON.stringify({batchId:randomUUID(),admins:[fresh.entry],renames:[{email:'missing@example.test',name:'Missing'}]})]];
  const userCount=f.app.db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  for(const [reason,raw] of cases)assert.throws(()=>applyAdminProvisioning(f.app.db,raw),error=>{
    assert.equal(error.reason,reason);assert.equal(error.code,'ADMIN_PROVISIONING_INVALID');
    if(reason==='NEW_ACCOUNT_COLLISION'){assert.equal(error.details.entryIndex,1);assert.equal(error.details.existingRole,'admin');assert.equal(error.details.existingActive,true);}
    if(reason==='RENAME_TARGET_MISSING')assert.equal(error.details.entryIndex,0);
    const safe=JSON.stringify({message:error.message,reason:error.reason,...error.details});
    for(const privateValue of [f.old.email,fresh.entry.email,fresh.token,fresh.entry.tokenHash])assert.equal(safe.includes(privateValue),false);
    return true;
  });
  f.app.db.exec("CREATE TRIGGER invitation_write_failure BEFORE INSERT ON users BEGIN SELECT RAISE(ABORT,'private database detail'); END");
  assert.throws(()=>applyAdminProvisioning(f.app.db,JSON.stringify({batchId:randomUUID(),admins:[fresh.entry]})),error=>error instanceof AdminProvisioningError&&error.reason==='DB_WRITE_FAILED'&&!error.message.includes('private'));
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM users').get().n,userCount);
  assert.equal(f.app.db.prepare('SELECT 1 FROM admin_invitations WHERE token_hash=?').get(fresh.entry.tokenHash),undefined);
});

test('startup may continue after a fully rolled-back batch only when a usable existing administrator remains',async t=>{
  const logs=[];t.mock.method(console,'error',(...args)=>logs.push(args));
  const f=fixture(t),fresh=invitation('not-created@example.test'),collision=invitation(f.old.email);
  const manifest={batchId:randomUUID(),admins:[fresh.entry,collision.entry]};
  const recovered=createApp({...f.options,env:{...f.options.env,CRM_ADMIN_PROVISIONING:JSON.stringify(manifest)}});
  try{
    assert.equal((await request(recovered,'GET','/healthz')).status,200);
    assert.equal((await request(recovered,'POST','/api/auth/login',{email:f.old.email,password})).status,200);
    assert.equal((await request(recovered,'POST','/api/admin-invitations/status',{token:fresh.token})).status,403);
    assert.equal(recovered.db.prepare('SELECT 1 FROM users WHERE email=?').get(fresh.entry.email),undefined);
    assert.equal(recovered.db.prepare('SELECT 1 FROM admin_provisioning_batches WHERE batch_id=?').get(manifest.batchId),undefined);
    const diagnostic=JSON.parse(logs[0][1]);assert.equal(diagnostic.reason,'NEW_ACCOUNT_COLLISION');assert.equal(diagnostic.entryIndex,1);assert.equal(diagnostic.existingActiveAdmins,1);assert.equal(diagnostic.continued,true);
    assert.equal(JSON.stringify(logs).includes(f.old.email),false);assert.equal(JSON.stringify(logs).includes(fresh.token),false);
  }finally{await recovered.close();}
  const directory=mkdtempSync(join(tmpdir(),'bazepay-no-active-admin-')),dbPath=join(directory,'crm.sqlite');
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const db=openDatabase(dbPath);const paused=createUser(db,{name:'Pausado',email:'paused-admin@example.test',role:'admin',password});db.prepare('UPDATE users SET active=0 WHERE id=?').run(paused.id);db.close();
  const blocked=invitation(paused.email);
  assert.throws(()=>createApp({dbPath,origin,env:{CRM_PUSH_ENABLED:'false',CRM_ADMIN_PROVISIONING:JSON.stringify({batchId:randomUUID(),admins:[blocked.entry]})}}),error=>error instanceof AdminProvisioningError&&error.reason==='NEW_ACCOUNT_COLLISION');
  const last=JSON.parse(logs.at(-1)[1]);assert.equal(last.existingActiveAdmins,0);assert.equal(last.continued,false);
});
