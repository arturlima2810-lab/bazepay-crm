import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createApp, computeFrontendVersion, FRONTEND_VERSION_ASSETS } from '../server/app.mjs';
import { createUser } from '../server/db.mjs';

const origin='https://training.example.test',password='Training-fixture-only-2026!';
const lessonIds=['rotina','whatsapp','conversas','seller-ativo','agenda','resultados'];
// Synthetic file bytes exercise transport only; no recorded or generated audio.
const fixtures={mp4:Buffer.from(Array.from({length:128},(_,index)=>index)),jpg:Buffer.from([0xff,0xd8,0xff,0xe0,0x00,0x04,0xff,0xd9]),vtt:Buffer.from('WEBVTT\n\n00:00.000 --> 00:01.000\nAula de teste.\n')};
const mime={mp4:'video/mp4',jpg:'image/jpeg',vtt:'text/vtt; charset=utf-8'};
function requester(app) {
  return async(method,path,{cookie,body,headers={}}={})=>{
    const req=Readable.from(body===undefined?[]:[Buffer.from(JSON.stringify(body))]);
    Object.assign(req,{method,url:path,headers:{...(body===undefined?{}:{origin,'content-type':'application/json'}),...(cookie?{cookie}:{}),...headers},socket:{remoteAddress:'192.0.2.61'}});
    const responseHeaders=new Headers(),chunks=[],res=new EventEmitter();let status;
    Object.assign(res,{headersSent:false,writableLength:0,setHeader(k,v){responseHeaders.set(k,v);},writeHead(s,h={}){status=s;Object.entries(h).forEach(([k,v])=>responseHeaders.set(k,v));this.headersSent=true;},write(value){chunks.push(Buffer.from(value));return true;},end(value){if(value!==undefined)chunks.push(Buffer.from(value));}});
    await app.handler(req,res);
    const bytes=Buffer.concat(chunks);
    return {status,headers:responseHeaders,bytes,cookie:responseHeaders.get('set-cookie')?.split(';')[0],data:bytes.length&&responseHeaders.get('content-type')?.includes('application/json')?JSON.parse(bytes):null};
  };
}
async function fixture(t) {
  const folder=mkdtempSync(join(tmpdir(),'crm-training-')),assetRoot=join(folder,'assets');
  for(const name of FRONTEND_VERSION_ASSETS) {
    const path=join(assetRoot,name);mkdirSync(dirname(path),{recursive:true});
    writeFileSync(path,name==='training/lessons.js'?'window.CrmTrainingLessons=[{id:"rotina",title:"Rotina",sha256:"public-fixture-hash"}];':`Public fixture ${name}`);
  }
  for(const id of lessonIds)for(const ext of Object.keys(fixtures))writeFileSync(join(assetRoot,'training',`${id}-v1.${ext}`),fixtures[ext]);
  const options={dbPath:join(folder,'crm.sqlite'),origin,assetRoot,env:{CRM_PUSH_ENABLED:'false',CRM_WEBHOOK_AUTOSTART:'false'}};
  let app=createApp(options);
  const f={app,request:requester(app),folder,assetRoot,users:{},cookies:{},async reopen(){await app.close();app=createApp(options);f.app=app;f.request=requester(app);}};
  t.after(async()=>{await app.close();rmSync(folder,{recursive:true,force:true});});
  for(const key of ['master','manager']) {
    const user=createUser(app.db,{name:`Training ${key}`,email:`${key}@training.test`,password,role:key==='master'?'admin':'manager'});
    f.users[key]=user;
    const login=await f.request('POST','/api/auth/login',{body:{email:user.email,password}});
    assert.equal(login.status,200);f.cookies[key]=login.cookie;
  }
  return f;
}

test('training manifest is public JavaScript and participates in the version without hashing video bytes',async t=>{
  const f=await fixture(t),path='/training/lessons.js';
  assert.ok(FRONTEND_VERSION_ASSETS.includes('training/lessons.js'));
  assert.equal(FRONTEND_VERSION_ASSETS.some(name=>/\.(mp4|jpg|vtt)$/.test(name)&&name.startsWith('training/')),false);
  const get=await f.request('GET',path),head=await f.request('HEAD',path);
  assert.equal(get.status,200);assert.equal(get.headers.get('content-type'),'text/javascript; charset=utf-8');assert.equal(get.headers.get('cache-control'),'no-cache');
  assert.equal(get.headers.get('set-cookie'),null);assert.equal(get.headers.get('access-control-allow-origin'),null);assert.match(get.bytes.toString(),/window\.CrmTrainingLessons/);
  assert.deepEqual(get.bytes,readFileSync(join(f.assetRoot,'training/lessons.js')));
  assert.equal(head.status,200);assert.equal(head.bytes.length,0);assert.equal(Number(head.headers.get('content-length')),get.bytes.length);
  const original=computeFrontendVersion(f.assetRoot),apiVersion=(await f.request('GET','/api/version')).data;
  assert.deepEqual(apiVersion,{version:original});
  writeFileSync(join(f.assetRoot,'training/rotina-v1.mp4'),Buffer.from('Different synthetic fixture bytes.'));
  assert.equal(computeFrontendVersion(f.assetRoot),original);
  writeFileSync(join(f.assetRoot,'training/lessons.js'),'window.CrmTrainingLessons=[{id:"rotina",sha256:"changed-public-metadata"}];');
  const changed=computeFrontendVersion(f.assetRoot);assert.notEqual(changed,original);
  await f.reopen();assert.deepEqual((await f.request('GET','/api/version')).data,{version:changed});
});

test('approved manager and master can read and HEAD every fixed training asset with bounded private caching',async t=>{
  const f=await fixture(t),counts=f.app.db.prepare('SELECT (SELECT COUNT(*) FROM contacts) AS contacts,(SELECT COUNT(*) FROM activity) AS activity,(SELECT COUNT(*) FROM messages) AS messages').get();
  for(const key of ['manager','master'])for(const id of lessonIds)for(const ext of Object.keys(fixtures)) {
    const path=`/api/training/${id}-v1.${ext}`,get=await f.request('GET',path,{cookie:f.cookies[key],headers:{origin:'https://external.example.test'}}),head=await f.request('HEAD',path,{cookie:f.cookies[key]});
    assert.equal(get.status,200,path);assert.deepEqual(get.bytes,fixtures[ext]);assert.equal(get.headers.get('content-type'),mime[ext]);
    assert.equal(Number(get.headers.get('content-length')),fixtures[ext].length);assert.equal(get.headers.get('accept-ranges'),'bytes');
    assert.equal(get.headers.get('cache-control'),'private, max-age=300, must-revalidate');assert.equal(get.headers.get('vary'),'Cookie');
    assert.equal(get.headers.get('access-control-allow-origin'),null);assert.equal(get.headers.get('location'),null);assert.equal(get.headers.get('set-cookie'),null);
    assert.equal(get.headers.get('x-content-type-options'),'nosniff');assert.equal(head.status,200);assert.equal(head.bytes.length,0);assert.equal(Number(head.headers.get('content-length')),fixtures[ext].length);
  }
  assert.deepEqual(f.app.db.prepare('SELECT (SELECT COUNT(*) FROM contacts) AS contacts,(SELECT COUNT(*) FROM activity) AS activity,(SELECT COUNT(*) FROM messages) AS messages').get(),counts);
});

test('training files require a currently approved active session, including HEAD and range reads',async t=>{
  const f=await fixture(t),path='/api/training/rotina-v1.mp4';
  for(const method of ['GET','HEAD'])assert.equal((await f.request(method,path,{headers:{range:'bytes=0-3'}})).status,401);
  assert.equal((await f.request('GET',path,{cookie:f.cookies.manager})).status,200);
  const states=[{active:1,approval_status:'pending',archived_at:null,admin_activation_required:0},{active:0,approval_status:'approved',archived_at:null,admin_activation_required:0},{active:1,approval_status:'approved',archived_at:'2026-12-24T00:00:00.000Z',admin_activation_required:0},{active:1,approval_status:'approved',archived_at:null,admin_activation_required:1}];
  for(const state of states) {
    f.app.db.prepare('UPDATE users SET active=?,approval_status=?,archived_at=?,admin_activation_required=? WHERE id=?').run(state.active,state.approval_status,state.archived_at,state.admin_activation_required,f.users.manager.id);
    for(const method of ['GET','HEAD']) {
      const result=await f.request(method,path,{cookie:f.cookies.manager,headers:{range:'bytes=0-3'}});
      assert.equal(result.status,401);assert.equal(result.headers.get('cache-control'),'no-store');
    }
  }
  assert.equal((await f.request('GET',path,{cookie:f.cookies.master})).status,200);
});

test('MP4 seeking supports byte ranges, suffixes, HEAD and deterministic unsatisfiable responses',async t=>{
  const f=await fixture(t),path='/api/training/conversas-v1.mp4',cookie=f.cookies.manager,size=fixtures.mp4.length;
  for(const [range,start,end]of [['bytes=2-7',2,7],['bytes=120-',120,127],['bytes=-4',124,127],['bytes=0-9999',0,127],['bytes=0-0',0,0]]) {
    const result=await f.request('GET',path,{cookie,headers:{range}});
    assert.equal(result.status,206);assert.equal(result.headers.get('content-range'),`bytes ${start}-${end}/${size}`);assert.equal(Number(result.headers.get('content-length')),end-start+1);assert.deepEqual(result.bytes,fixtures.mp4.subarray(start,end+1));
  }
  const head=await f.request('HEAD',path,{cookie,headers:{range:'bytes=3-10'}});
  assert.equal(head.status,206);assert.equal(head.headers.get('content-range'),`bytes 3-10/${size}`);assert.equal(Number(head.headers.get('content-length')),8);assert.equal(head.bytes.length,0);
  for(const range of ['bytes=9999-','bytes=8-2','bytes=-0','bytes=-','bytes=0-1,4-5','items=0-5','bytes=9007199254740993-']) {
    const result=await f.request('GET',path,{cookie,headers:{range}});
    assert.equal(result.status,416,range);assert.equal(result.headers.get('content-range'),`bytes */${size}`);assert.equal(result.headers.get('cache-control'),'no-store');assert.equal(result.bytes.length,0);
  }
});

test('the training allowlist blocks traversal, alternate extensions, public media paths, missing files and symlinks',async t=>{
  const f=await fixture(t),cookie=f.cookies.manager;
  for(const path of ['/api/training/lessons.js','/api/training/rotina-v2.mp4','/api/training/desconhecida-v1.mp4','/api/training/rotina-v1.html','/api/training/rotina-v1.MP4','/api/training/%72otina-v1.mp4','/api/training/..%2f..%2f.env','/api/training/%2e%2e/%2e%2e/.env','/training/rotina-v1.mp4']) {
    const result=await f.request('GET',path,{cookie});assert.equal(result.status,404,path);assert.equal(result.headers.get('location'),null);
  }
  const missing=join(f.assetRoot,'training/resultados-v1.mp4');rmSync(missing);
  assert.equal((await f.request('GET','/api/training/resultados-v1.mp4',{cookie})).status,404);
  const secret=join(f.folder,'private-fixture.txt');writeFileSync(secret,'PRIVATE_FIXTURE_NOT_A_LESSON');symlinkSync(secret,missing);
  const symlink=await f.request('GET','/api/training/resultados-v1.mp4',{cookie});assert.equal(symlink.status,404);assert.equal(symlink.bytes.includes(Buffer.from('PRIVATE_FIXTURE')),false);
  renameSync(join(f.assetRoot,'training'),join(f.assetRoot,'training-original'));
  const external=join(f.folder,'external-training');mkdirSync(external);writeFileSync(join(external,'rotina-v1.mp4'),'PRIVATE_FIXTURE_NOT_A_LESSON');symlinkSync(external,join(f.assetRoot,'training'));
  assert.equal((await f.request('GET','/api/training/rotina-v1.mp4',{cookie})).status,404);
});
