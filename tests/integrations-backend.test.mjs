import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createApp} from '../server/app.mjs';
import {createUser} from '../server/db.mjs';

const origin='https://crm.example.com',password='Integration-fixture-only-2026!',target='https://webhooks.example.com/bazepay';
function requester(app){return async(method,path,body,cookie,headers={})=>{
  const req=Readable.from(body===undefined?[]:[Buffer.from(JSON.stringify(body))]);
  Object.assign(req,{method,url:path,headers:{...(body===undefined?{}:{origin,'content-type':'application/json'}),...(cookie?{cookie}:{}),...headers},socket:{remoteAddress:'192.0.2.123'}});
  const responseHeaders=new Headers(),chunks=[];let status;
  const res={headersSent:false,setHeader(k,v){responseHeaders.set(k,v);},writeHead(s,h={}){status=s;Object.entries(h).forEach(([k,v])=>responseHeaders.set(k,v));this.headersSent=true;},write(v){chunks.push(Buffer.from(v));return true;},end(v){if(v!==undefined)chunks.push(Buffer.from(v));}};
  await app.handler(req,res);const bytes=Buffer.concat(chunks);return{status,headers:responseHeaders,cookie:responseHeaders.get('set-cookie')?.split(';')[0],data:bytes.length?JSON.parse(bytes):null};
};}
async function fixture(t){
  const folder=mkdtempSync(join(tmpdir(),'crm-integrations-')),calls=[];let send=async()=>({statusCode:204});
  const options={dbPath:join(folder,'crm.sqlite'),origin,env:{CRM_PUSH_ENABLED:'false',CRM_WEBHOOK_AUTOSTART:'false'},webhookTransport:async input=>{calls.push(input);return send(input);}};
  let app=createApp(options);const users={},cookies={},channels={};
  const f={app,request:requester(app),users,cookies,channels,calls,send(fn){send=fn;},async reopen(){await app.close();app=createApp(options);f.app=app;f.request=requester(app);},async integration(body={}){return f.request('POST','/api/integrations',{name:'Fixture integration',scopes:['contacts:read','conversations:read','tasks:read','tickets:read'],...body},cookies.master);},async api(key,resource,method='GET',body){return f.request(method,`/api/integrations/v1/${resource}`,body,undefined,{authorization:`Bearer ${key}`,origin:undefined});},event(channel='alice',overrides={}){return{channelId:channels[channel],externalId:'5511999991234@s.whatsapp.net',phone:'5511999991234',providerId:randomUUID(),direction:'in',type:'text',text:'PRIVATE MESSAGE CONTENT',name:'PRIVATE CUSTOMER NAME',senderName:'PRIVATE CUSTOMER NAME',timestamp:new Date().toISOString(),...overrides};}};
  for(const id of ['master','alice','bob']){users[id]=createUser(app.db,{name:`Fixture ${id}`,email:`${id}@integration.test`,password,role:id==='master'?'admin':'manager'});cookies[id]=(await f.request('POST','/api/auth/login',{email:users[id].email,password})).cookie;if(id!=='master'){channels[id]=randomUUID();app.db.prepare('INSERT INTO channels(id,name,display_phone,manager_id,created_at) VALUES(?,?,?,?,?)').run(channels[id],`Fixture ${id}`,'',users[id].id,new Date().toISOString());}}
  t.after(async()=>{await app.close();rmSync(folder,{recursive:true,force:true});});return f;
}

test('management is master-only and same-origin JSON, while API keys and webhook secrets appear only on deliberate creation or rotation',async t=>{
  const f=await fixture(t);
  assert.equal((await f.request('GET','/api/integrations')).status,401);assert.equal((await f.request('GET','/api/integrations',undefined,f.cookies.alice)).status,403);
  assert.equal((await f.request('POST','/api/integrations',{name:'X',scopes:['contacts:read']},f.cookies.master,{origin:'https://foreign.example.com'})).status,403);
  assert.equal((await f.request('POST','/api/integrations',{},f.cookies.master,{'content-type':'text/plain'})).status,415);
  const created=await f.integration();assert.equal(created.status,201);assert.match(created.data.apiKey,/^baze_[A-Za-z0-9_-]{43}$/);assert.match(created.data.webhookSecret,/^whsec_/);assert.equal(created.headers.get('set-cookie'),null);
  const{id}=created.data.integration,stored=f.app.db.prepare('SELECT * FROM integrations WHERE id=?').get(id);assert.notEqual(stored.token_hash,created.data.apiKey);assert.equal(stored.token_hash.length,64);
  const listing=await f.request('GET','/api/integrations',undefined,f.cookies.master);assert.doesNotMatch(JSON.stringify(listing.data),new RegExp(`${created.data.apiKey}|${created.data.webhookSecret}|token_hash|webhook_secret`));
  const boot=await f.request('GET','/api/bootstrap',undefined,f.cookies.master);assert.equal(Object.hasOwn(boot.data,'integrations'),false);assert.doesNotMatch(JSON.stringify(boot.data),/baze_|whsec_/);
  const rotated=await f.request('POST',`/api/integrations/${id}/rotate`,{},f.cookies.master);assert.equal(rotated.status,200);assert.notEqual(rotated.data.apiKey,created.data.apiKey);assert.equal((await f.api(created.data.apiKey,'contacts')).status,401);assert.equal((await f.api(rotated.data.apiKey,'contacts')).status,200);
  const secret=await f.request('POST',`/api/integrations/${id}/rotate-webhook-secret`,{},f.cookies.master);assert.notEqual(secret.data.webhookSecret,created.data.webhookSecret);assert.equal(Object.hasOwn(secret.data,'apiKey'),false);
  assert.equal((await f.integration({role:'admin'})).status,400);assert.equal((await f.integration({webhook:{url:'http://localhost/secret',enabled:true,events:['message.received']}})).status,400);
});

test('Bearer API enforces each permission and responsible before querying, paginates without text/media leakage and never uses session authentication',async t=>{
  const f=await fixture(t);f.app.ingestMessage(f.event());f.app.ingestMessage(f.event('alice',{phone:'5511888881234',externalId:'5511888881234@s.whatsapp.net'}));f.app.ingestMessage(f.event('bob'));
  const created=await f.integration({managerId:f.users.alice.id}),key=created.data.apiKey;
  const page=await f.api(key,'contacts?limit=1');assert.equal(page.status,200);assert.equal(page.data.items.length,1);assert.ok(page.data.nextCursor);
  const next=await f.api(key,`contacts?limit=1&cursor=${page.data.nextCursor}`);assert.equal(next.data.items.length,1);assert.notEqual(next.data.items[0].id,page.data.items[0].id);assert.equal(next.data.nextCursor,null);
  const convs=await f.api(key,'conversations');assert.equal(convs.data.items.length,2);assert.equal(convs.data.items.every(item=>item.assigneeId===f.users.alice.id),true);assert.doesNotMatch(JSON.stringify(convs.data),/PRIVATE MESSAGE CONTENT|lastMessage"|media|senderName/);
  const people=await f.api(key,'managers');assert.deepEqual(people.data.items,[{id:f.users.alice.id,name:f.users.alice.name}]);assert.doesNotMatch(JSON.stringify(people.data),/email|password/);
  const limited=(await f.integration({managerId:f.users.alice.id,scopes:['contacts:read']})).data.apiKey;assert.equal((await f.api(limited,'tickets')).status,403);assert.equal((await f.api(key,'contacts?limit=101')).status,400);
  assert.equal((await f.request('GET','/api/integrations/v1/contacts',undefined,f.cookies.master)).status,401);assert.equal((await f.request('GET','/api/bootstrap',undefined,undefined,{authorization:`Bearer ${key}`})).status,401);
  f.app.db.prepare('UPDATE users SET active=0 WHERE id=?').run(f.users.master.id);assert.equal((await f.api(key,'contacts')).status,401);
  f.app.db.prepare("UPDATE users SET active=1,role='manager' WHERE id=?").run(f.users.master.id);assert.equal((await f.api(key,'contacts')).status,401,'the original token owner must remain a master');
});

test('contact API recovers the same authorized legacy name as the CRM without borrowing another responsible conversation',async t=>{
  const f=await fixture(t),message=f.app.ingestMessage(f.event('alice',{name:undefined,senderName:undefined})),contactId=f.app.db.prepare('SELECT contact_id FROM conversations WHERE id=?').get(message.conversationId).contact_id,other=randomUUID();
  f.app.db.prepare('INSERT INTO conversations(id,contact_id,channel_id,assignee_id) VALUES(?,?,?,?)').run(other,contactId,f.channels.bob,f.users.bob.id);
  const insert=(conversation,channel,name)=>f.app.db.prepare("INSERT INTO messages(id,conversation_id,channel_id,direction,type,text,status,created_at,sender_name) VALUES(?,?,?,'in','text','private fixture','received',?,?)").run(randomUUID(),conversation,channel,new Date().toISOString(),name);
  insert(other,f.channels.bob,'Nome conhecido somente por Bob');
  const alice=(await f.integration({managerId:f.users.alice.id,scopes:['contacts:read']})).data.apiKey,bob=(await f.integration({managerId:f.users.bob.id,scopes:['contacts:read']})).data.apiKey;
  assert.equal((await f.api(alice,'contacts')).data.items[0].name,'5511999991234');assert.equal((await f.api(bob,'contacts')).data.items[0].name,'Nome conhecido somente por Bob');
  insert(message.conversationId,f.channels.alice,'Nome conhecido por Alice');
  assert.equal((await f.api(alice,'contacts')).data.items[0].name,'Nome conhecido por Alice');assert.equal((await f.api(bob,'contacts')).data.items[0].name,'Nome conhecido somente por Bob');
  assert.equal(f.app.db.prepare('SELECT name FROM contacts WHERE id=?').get(contactId).name,'5511999991234');
  await f.request('PATCH',`/api/conversations/${message.conversationId}/assignee`,{assigneeId:f.users.bob.id},f.cookies.master);assert.equal((await f.api(alice,'contacts')).data.items.length,0);
});

test('management reports effective access separately from its enabled configuration',async t=>{
  const f=await fixture(t),owner=createUser(f.app.db,{name:'Backup master',email:'backup@integration.test',password,role:'admin'}),cookie=(await f.request('POST','/api/auth/login',{email:owner.email,password})).cookie;
  const created=await f.request('POST','/api/integrations',{name:'Effective access fixture',managerId:f.users.alice.id,scopes:['contacts:read']},cookie),id=created.data.integration.id;
  const status=async()=>((await f.request('GET','/api/integrations',undefined,f.cookies.master)).data.integrations.find(item=>item.id===id).accessStatus);
  assert.equal(await status(),'active');f.app.db.prepare('UPDATE users SET active=0 WHERE id=?').run(f.users.alice.id);assert.equal(await status(),'scope_unavailable');
  f.app.db.prepare('UPDATE users SET active=1 WHERE id=?').run(f.users.alice.id);f.app.db.prepare('UPDATE users SET active=0 WHERE id=?').run(owner.id);assert.equal(await status(),'owner_unavailable');
  f.app.db.prepare('UPDATE users SET active=1 WHERE id=?').run(owner.id);f.app.db.prepare('UPDATE integrations SET token_expires_at=? WHERE id=?').run('2000-01-01T00:00:00Z',id);assert.equal(await status(),'expired');
  await f.request('PATCH',`/api/integrations/${id}`,{enabled:false},f.cookies.master);assert.equal(await status(),'disabled');
});

test('external task creation stays in scope, validates its owner, is idempotent across retries and restart, and cannot inject additional fields',async t=>{
  const f=await fixture(t),created=await f.integration({managerId:f.users.alice.id,scopes:['tasks:read','tasks:write'],webhook:{url:target,enabled:true,events:['task.created']}}),key=created.data.apiKey;
  const body={title:'A deliberate fixture task',dueAt:'2026-12-31T18:00:00Z',clientRequestId:randomUUID()};
  const first=await f.api(key,'tasks','POST',body);assert.equal(first.status,201);assert.equal(first.data.task.managerId,f.users.alice.id);assert.equal(first.headers.get('set-cookie'),null);
  assert.equal((await f.api(key,'tasks','POST',{...body,managerId:f.users.bob.id})).status,400);assert.equal((await f.api(key,'tasks','POST',{...body,role:'admin'})).status,400);
  assert.equal((await f.api(key,'tasks','POST',{...body,title:'Changed'})).status,409);
  await f.reopen();const retry=await f.api(key,'tasks','POST',body);assert.equal(retry.status,200);assert.equal(retry.data.task.id,first.data.task.id);assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n,1);assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM integration_deliveries').get().n,1);
  f.app.db.prepare('UPDATE tasks SET manager_id=? WHERE id=?').run(f.users.bob.id,first.data.task.id);assert.equal((await f.api(key,'tasks','POST',body)).status,404,'idempotent replay cannot retrieve a task transferred out of the token scope');
  f.app.db.prepare('UPDATE users SET active=0 WHERE id=?').run(f.users.alice.id);assert.equal((await f.api(key,'tasks','POST',{...body,clientRequestId:randomUUID()})).status,401);await f.app.flushWebhooks();assert.equal(f.calls.length,0);
});

test('webhooks are off until configured and live incoming events contain only metadata, respect responsible scope and ignore history and duplicates',async t=>{
  const f=await fixture(t);await f.integration({managerId:f.users.alice.id});f.app.ingestMessage(f.event());assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM integration_deliveries').get().n,0);
  await f.integration({managerId:f.users.alice.id,webhook:{url:target,enabled:true,events:['message.received']}});
  const event=f.event();f.app.ingestMessage(event);f.app.ingestMessage(event);f.app.ingestMessage(f.event('alice',{historical:true}));f.app.ingestMessage(f.event('bob'));await f.app.flushWebhooks();
  assert.equal(f.calls.length,1);const payload=JSON.parse(f.calls[0].body);assert.equal(payload.type,'message.received');assert.equal(payload.data.managerId,f.users.alice.id);assert.ok(payload.data.messageId);assert.equal(f.calls[0].eventId,payload.id);
  assert.doesNotMatch(f.calls[0].body,/PRIVATE|5511999991234|text|name|phone|media|secret|password/i);
  const saved=f.app.db.prepare('SELECT status,attempts,status_code FROM integration_deliveries').get();assert.deepEqual({...saved},{status:'delivered',attempts:1,status_code:204});
});

test('all mutation event types are durable and enqueued in the same transaction as contacts, tasks and tickets',async t=>{
  const f=await fixture(t),created=await f.integration({webhook:{url:target,enabled:true,events:['contact.created','contact.updated','task.created','task.updated','ticket.created','ticket.updated']}});
  const contact=await f.request('POST','/api/contacts',{channelId:f.channels.alice,name:'Private fixture seller',phone:'5511777771234'},f.cookies.alice);assert.equal(contact.status,201);
  await f.request('PATCH',`/api/contacts/${contact.data.contact.id}`,{stage:'onboarding'},f.cookies.alice);
  const task=await f.request('POST','/api/tasks',{title:'Private fixture task',dueAt:'2026-12-31T12:00:00Z'},f.cookies.alice);await f.request('PATCH',`/api/tasks/${task.data.task.id}`,{completed:true},f.cookies.alice);
  const ticket=await f.request('POST','/api/tickets',{title:'Private fixture title',description:'Private fixture description',clientRequestId:randomUUID()},f.cookies.alice);await f.request('POST',`/api/tickets/${ticket.data.ticket.id}/comments`,{text:'Private fixture comment',clientRequestId:randomUUID()},f.cookies.alice);
  assert.deepEqual(f.app.db.prepare('SELECT DISTINCT event_type FROM integration_deliveries ORDER BY event_type').all().map(row=>row.event_type),['contact.created','contact.updated','task.created','task.updated','ticket.created','ticket.updated']);
  assert.doesNotMatch(JSON.stringify(f.app.db.prepare('SELECT payload FROM integration_deliveries').all()),/Private fixture|5511777771234/);
  const before=f.app.db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n;
  f.app.db.exec("CREATE TEMP TRIGGER integration_fixture_failure BEFORE INSERT ON integration_deliveries BEGIN SELECT RAISE(ABORT,'fixture queue failure'); END;");
  const failed=await f.request('POST','/api/tasks',{title:'Must roll back',dueAt:'2026-12-31T12:00:00Z'},f.cookies.alice);assert.equal(failed.status,500);assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n,before);f.app.db.exec('DROP TRIGGER integration_fixture_failure');
  const history=await f.request('GET',`/api/integrations/${created.data.integration.id}/deliveries`,undefined,f.cookies.master);assert.equal(history.data.deliveries.length,6);assert.doesNotMatch(JSON.stringify(history.data),/payload|Private fixture|whsec_|baze_/);
});

test('delivery retries are bounded and persistent, expired leases resume, while disable and a transfer cancel queued scoped events',async t=>{
  const f=await fixture(t),created=await f.integration({managerId:f.users.alice.id,webhook:{url:target,enabled:true,events:['message.received']}});
  const message=f.app.ingestMessage(f.event());f.send(async()=>({statusCode:503}));await f.app.flushWebhooks();let delivery=f.app.db.prepare('SELECT * FROM integration_deliveries').get();assert.equal(delivery.status,'pending');assert.equal(delivery.attempts,1);
  await f.request('PATCH',`/api/integrations/${created.data.integration.id}`,{name:'Renamed fixture'},f.cookies.master);assert.equal(f.app.db.prepare('SELECT status FROM integration_deliveries').get().status,'pending','renaming does not discard a pending event');
  await f.reopen();f.app.db.prepare("UPDATE integration_deliveries SET status='sending',lease_until=?,next_attempt_at=0").run(Date.now()-1);f.send(async()=>({statusCode:204}));await f.app.flushWebhooks();delivery=f.app.db.prepare('SELECT * FROM integration_deliveries').get();assert.equal(delivery.status,'delivered');assert.equal(delivery.attempts,2);
  f.app.ingestMessage(f.event());await f.request('PATCH',`/api/conversations/${message.conversationId}/assignee`,{assigneeId:f.users.bob.id},f.cookies.master);await f.app.flushWebhooks();assert.equal(f.app.db.prepare("SELECT COUNT(*) AS n FROM integration_deliveries WHERE status='cancelled'").get().n,1);
  const next=f.app.ingestMessage(f.event('alice',{externalId:'5511666661234@s.whatsapp.net',phone:'5511666661234'}));assert.ok(next);
  await f.request('PATCH',`/api/integrations/${created.data.integration.id}`,{enabled:false},f.cookies.master);await f.app.flushWebhooks();assert.equal(f.app.db.prepare("SELECT COUNT(*) AS n FROM integration_deliveries WHERE status IN ('pending','sending')").get().n,0);assert.equal((await f.api(created.data.apiKey,'contacts')).status,401);
});

test('token expiration, per-key request limits and maximum delivery attempts fail closed without exposing credentials',async t=>{
  const f=await fixture(t),created=await f.integration({webhook:{url:target,enabled:true,events:['message.received']}}),id=created.data.integration.id;
  f.app.db.prepare('INSERT INTO integration_limits VALUES(?,?,?)').run(`key:${id}`,Math.floor(Date.now()/60000)*60000,120);assert.equal((await f.api(created.data.apiKey,'contacts')).status,429);
  f.app.db.prepare('DELETE FROM integration_limits').run();f.app.db.prepare('UPDATE integrations SET token_expires_at=? WHERE id=?').run('2000-01-01T00:00:00Z',id);assert.equal((await f.api(created.data.apiKey,'contacts')).status,401);
  await f.request('POST',`/api/integrations/${id}/rotate`,{},f.cookies.master);f.app.ingestMessage(f.event());f.send(async()=>({statusCode:503}));
  for(let i=0;i<5;i++){f.app.db.prepare('UPDATE integration_deliveries SET next_attempt_at=0').run();await f.app.flushWebhooks();}
  const row=f.app.db.prepare('SELECT status,attempts FROM integration_deliveries').get();assert.deepEqual({...row},{status:'failed',attempts:5});assert.equal(f.calls.length,5);
});

test('queue capacity and retained terminal history are bounded without blocking incoming WhatsApp, and the integration count is limited',async t=>{
  const f=await fixture(t),created=await f.integration({webhook:{url:target,enabled:true,events:['message.received']}}),id=created.data.integration.id,at=new Date().toISOString();
  const insert=f.app.db.prepare('INSERT INTO integration_deliveries(id,integration_id,event_id,event_type,payload,revision,status,next_attempt_at,created_at,updated_at) VALUES(?,?,?,?,?,1,?,?,?,?)');
  for(let index=0;index<1000;index++)insert.run(randomUUID(),id,randomUUID(),'message.received','{}','pending',Date.now()+86400000,at,at);
  for(let index=0;index<60;index++)insert.run(randomUUID(),id,randomUUID(),'message.received','{}','delivered',Date.now(),at,at);
  assert.ok(f.app.ingestMessage(f.event()));
  assert.equal(f.app.db.prepare("SELECT COUNT(*) AS n FROM integration_deliveries WHERE status='pending'").get().n,1000);assert.equal(f.app.db.prepare("SELECT COUNT(*) AS n FROM integration_deliveries WHERE status IN ('delivered','failed','cancelled')").get().n,50);
  assert.equal(f.app.db.prepare("SELECT COUNT(*) AS n FROM integration_deliveries WHERE status='failed' AND attempts=0").get().n,1);
  for(let index=0;index<19;index++)assert.equal((await f.integration()).status,201);
  assert.equal((await f.integration()).status,409);assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM integrations').get().n,20);
  const history=await f.request('GET',`/api/integrations/${id}/deliveries?limit=50`,undefined,f.cookies.master);assert.equal(history.data.deliveries.length,50);assert.equal((await f.request('GET',`/api/integrations/${id}/deliveries?limit=51`,undefined,f.cookies.master)).status,400);
});

test('disabling an integration aborts its in-flight delivery and cannot mark it successful afterward',async t=>{
  const f=await fixture(t),created=await f.integration({webhook:{url:target,enabled:true,events:['message.received']}});
  f.send(input=>new Promise((resolve,reject)=>input.signal.addEventListener('abort',()=>reject(new Error('fixture cancelled')),{once:true})));
  f.app.ingestMessage(f.event());const running=f.app.flushWebhooks();
  for(let index=0;index<50&&!f.calls.length;index++)await new Promise(resolve=>setTimeout(resolve,5));
  assert.equal(f.calls.length,1);await f.request('PATCH',`/api/integrations/${created.data.integration.id}`,{enabled:false},f.cookies.master);await running;
  assert.equal(f.calls[0].signal.aborted,true);assert.equal(f.app.db.prepare('SELECT status FROM integration_deliveries').get().status,'cancelled');
});
