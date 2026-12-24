import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createApp, computeFrontendVersion, FRONTEND_VERSION_ASSETS } from '../server/app.mjs';
import { createUser } from '../server/db.mjs';

async function request(app,path,{method='GET',headers={}}={}){
  const req=Readable.from([]);Object.assign(req,{method,url:path,headers,socket:{remoteAddress:'version-fixture'}});
  let status;const responseHeaders=new Headers(),chunks=[];
  const res={headersSent:false,setHeader(k,v){responseHeaders.set(k,v);},writeHead(s,h={}){status=s;Object.entries(h).forEach(([k,v])=>responseHeaders.set(k,v));this.headersSent=true;},end(v){if(v!==undefined)chunks.push(Buffer.from(v));}};
  await app.handler(req,res);return{status,headers:responseHeaders,bytes:Buffer.concat(chunks)};
}
function fixture(t,options={}){
  const app=createApp({dbPath:':memory:',origin:'https://version.example.test',env:{CRM_PUSH_ENABLED:'false',...options.env},...options});
  t.after(()=>app.close());return app;
}

test('the version endpoint is public, read-only, no-store and independent of customer data or client parameters',async t=>{
  const app=fixture(t,{env:{CRM_PUSH_ENABLED:'false',CRM_SETUP_TOKEN:'server-private-fixture-value-only-123456789'}});
  const response=await request(app,'/api/version?token=client-private-fixture&version=pretend',{headers:{cookie:'crm_session=invalid-fixture'}});
  assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');assert.equal(response.headers.get('set-cookie'),null);
  const payload=JSON.parse(response.bytes.toString());assert.deepEqual(Object.keys(payload),['version']);assert.match(payload.version,/^[a-f0-9]{64}$/);
  assert.doesNotMatch(response.bytes.toString(),/private|pretend|token|email|customer/);
  createUser(app.db,{name:'Private fixture user',email:'private@version.test',password:'Private-fixture-password-2026!'});
  assert.equal(JSON.parse((await request(app,'/api/version')).bytes).version,payload.version);
  assert.equal((await request(app,'/api/version',{method:'POST'})).status===200,false);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM users').get().n,1);
});

test('every HTML entry point embeds exactly the advertised version and HEAD reports the expanded byte length',async t=>{
  const app=fixture(t),version=JSON.parse((await request(app,'/api/version')).bytes).version;
  for(const path of ['/','/cadastro','/index.html','/cadastro?v=b2&token=client-private-fixture']){
    const get=await request(app,path),head=await request(app,path,{method:'HEAD'});
    assert.equal(get.status,200);assert.equal(get.headers.get('cache-control'),'no-store');assert.equal(get.headers.get('set-cookie'),null);
    const html=get.bytes.toString();assert.equal((html.match(/name="crm-app-version"/g)||[]).length,1);
    assert.ok(html.includes(`<meta name="crm-app-version" content="${version}">`));assert.equal(html.includes('__CRM_APP_VERSION__'),false);assert.equal(html.includes('client-private-fixture'),false);
    assert.equal(head.status,200);assert.equal(head.bytes.length,0);assert.equal(Number(head.headers.get('content-length')),get.bytes.length);assert.equal(Number(get.headers.get('content-length')),get.bytes.length);
  }
});

test('the public fingerprint is reproducible, includes every fixed asset and ignores private files and modification times',t=>{
  const root=mkdtempSync(join(tmpdir(),'bazepay-version-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  for(const name of FRONTEND_VERSION_ASSETS){const path=join(root,name);mkdirSync(dirname(path),{recursive:true});writeFileSync(path,Buffer.from(`public fixture:${name}`));}
  const original=computeFrontendVersion(root);assert.match(original,/^[a-f0-9]{64}$/);assert.equal(computeFrontendVersion(root),original);
  writeFileSync(join(root,'crm.sqlite'),'private database fixture');writeFileSync(join(root,'.env'),'PRIVATE_FIXTURE=ignored');
  utimesSync(join(root,'app.js'),new Date(1000),new Date(2000));assert.equal(computeFrontendVersion(root),original);
  for(const name of FRONTEND_VERSION_ASSETS){const path=join(root,name),bytes=readFileSync(path);writeFileSync(path,Buffer.concat([bytes,Buffer.from('changed')]));assert.notEqual(computeFrontendVersion(root),original,name);writeFileSync(path,bytes);assert.equal(computeFrontendVersion(root),original,name);}
});

test('the served worker embeds the same public version with a fresh cache policy and accurate HEAD length',async t=>{
  const app=fixture(t),version=JSON.parse((await request(app,'/api/version')).bytes).version;
  const get=await request(app,'/sw.js?token=client-private-fixture'),head=await request(app,'/sw.js',{method:'HEAD'});
  assert.equal(get.status,200);assert.equal(get.headers.get('cache-control'),'no-cache, no-store');assert.equal(get.headers.get('service-worker-allowed'),'/');assert.equal(get.headers.get('set-cookie'),null);
  const worker=get.bytes.toString();assert.equal(worker.includes('__CRM_APP_VERSION__'),false);assert.ok(worker.includes(version));assert.equal(worker.includes('client-private-fixture'),false);
  assert.equal(head.status,200);assert.equal(head.bytes.length,0);assert.equal(Number(head.headers.get('content-length')),get.bytes.length);assert.equal(Number(get.headers.get('content-length')),get.bytes.length);
});
