import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createApp } from '../server/app.mjs';
import { createUser } from '../server/db.mjs';

const origin='https://activation.example.test',password='Activation-fixture-only-2026!';
function requester(app) {
  return async (method,path,body,cookie) => {
    const req=Readable.from(body===undefined?[]:[Buffer.from(JSON.stringify(body))]);
    Object.assign(req,{method,url:path,headers:{...(body===undefined?{}:{origin,'content-type':'application/json'}),...(cookie?{cookie}:{})},socket:{remoteAddress:'192.0.2.42'}});
    const headers=new Headers(),chunks=[];let status;
    const res={headersSent:false,setHeader(k,v){headers.set(k,v);},writeHead(s,h={}){status=s;Object.entries(h).forEach(([k,v])=>headers.set(k,v));this.headersSent=true;},write(v){chunks.push(Buffer.from(v));return true;},end(v){if(v!==undefined)chunks.push(Buffer.from(v));}};
    await app.handler(req,res);
    const bytes=Buffer.concat(chunks);
    return {status,cookie:headers.get('set-cookie')?.split(';')[0],data:bytes.length&&headers.get('content-type')?.includes('application/json')?JSON.parse(bytes):null};
  };
}
async function fixture(t) {
  const folder=mkdtempSync(join(tmpdir(),'crm-seller-activation-'));
  const options={dbPath:join(folder,'crm.sqlite'),origin,env:{CRM_PUSH_ENABLED:'false',CRM_WEBHOOK_AUTOSTART:'false'},webhookTransport:async()=>{throw new Error('A test must not send a webhook.');}};
  let app=createApp(options);
  const f={app,request:requester(app),users:{},cookies:{},channels:{},async reopen(){await app.close();app=createApp(options);f.app=app;f.request=requester(app);},async contact(owner='alice',suffix='1'){const result=await f.request('POST','/api/contacts',{name:`Seller ${suffix}`,phone:`551199999000${suffix}`,channelId:f.channels[owner],niche:'Serviços',source:'Indicação'},f.cookies[owner]);assert.equal(result.status,201);return result.data;}};
  t.after(async()=>{await app.close();rmSync(folder,{recursive:true,force:true});});
  for(const key of ['master','alice','bob']) {
    const user=createUser(app.db,{name:`Fixture ${key}`,email:`${key}@activation.test`,password,role:key==='master'?'admin':'manager'});
    f.users[key]=user;f.cookies[key]=(await f.request('POST','/api/auth/login',{email:user.email,password})).cookie;
    if(key!=='master') {
      const result=await f.request('POST','/api/channels',{name:`Canal ${key}`,managerId:user.id},f.cookies.master);
      assert.equal(result.status,201);f.channels[key]=result.data.channel.id;
    }
  }
  return f;
}
async function openEvents(f,key) {
  const req={method:'GET',url:'/api/events',headers:{cookie:f.cookies[key]},socket:{}};
  const res=new EventEmitter();res.chunks=[];res.headersSent=false;res.writableLength=0;
  res.setHeader=()=>{};res.writeHead=status=>{res.status=status;res.headersSent=true;};
  res.write=value=>{res.chunks.push(String(value));return true;};res.end=()=>{};
  await f.app.handler(req,res);assert.equal(res.status,200);return res;
}
const changes=stream=>stream.chunks.filter(chunk=>chunk.startsWith('event: change\n')).length;
const count=(db,table)=>db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;

test('minimal seller activation preserves fields, notifies only owner and masters, and retries create no new evidence or deliveries',async t=>{
  const f=await fixture(t),{contact,conversation}=await f.contact();
  f.app.db.prepare('UPDATE contacts SET monthly_volume_cents=?,tags=? WHERE id=?').run(12345,JSON.stringify(['Fixture']),contact.id);
  const before=f.app.db.prepare('SELECT * FROM contacts WHERE id=?').get(contact.id);
  const configured=await f.request('POST','/api/integrations',{name:'Activation fixture',scopes:['contacts:read'],webhook:{url:'https://hooks.example.com/activation',enabled:true,events:['contact.updated']}},f.cookies.master);
  assert.equal(configured.status,201);
  const master=await openEvents(f,'master'),alice=await openEvents(f,'alice'),bob=await openEvents(f,'bob');
  const beforeActivity=count(f.app.db,'activity'),body={stage:'ativo',conversationId:conversation.id};
  const activated=await f.request('PATCH',`/api/contacts/${contact.id}`,body,f.cookies.alice);
  assert.equal(activated.status,200);assert.equal(activated.data.contact.stage,'ativo');
  assert.deepEqual({...f.app.db.prepare('SELECT * FROM contacts WHERE id=?').get(contact.id)},{...before,stage:'ativo'});
  const evidence=f.app.db.prepare('SELECT * FROM contact_stage_events').get();
  assert.equal(evidence.source,'manual');assert.equal(evidence.actor_id,f.users.alice.id);assert.equal(evidence.credited_manager_id,f.users.alice.id);assert.equal(evidence.conversation_id,conversation.id);
  assert.equal(count(f.app.db,'activity'),beforeActivity+1);assert.equal(count(f.app.db,'integration_deliveries'),1);assert.equal(count(f.app.db,'messages'),0);
  assert.equal(changes(master),1);assert.equal(changes(alice),1);assert.equal(changes(bob),0);
  assert.equal(alice.chunks.at(-1),'event: change\ndata: {}\n\n');
  const activity=f.app.db.prepare('SELECT * FROM activity ORDER BY rowid DESC LIMIT 1').get();assert.equal(activity.actor_id,f.users.alice.id);assert.equal(activity.kind,'contact_updated');
  const repeats=await Promise.all([f.request('PATCH',`/api/contacts/${contact.id}`,body,f.cookies.alice),f.request('PATCH',`/api/contacts/${contact.id}`,body,f.cookies.master)]);
  assert.deepEqual(repeats.map(result=>result.status),[200,200]);
  assert.equal(count(f.app.db,'contact_stage_events'),1);assert.equal(count(f.app.db,'activity'),beforeActivity+1);assert.equal(count(f.app.db,'integration_deliveries'),1);
  assert.equal(changes(master),1);assert.equal(changes(alice),1);assert.equal(changes(bob),0);
  await f.reopen();
  assert.equal((await f.request('PATCH',`/api/contacts/${contact.id}`,body,f.cookies.alice)).status,200);
  assert.deepEqual(f.app.db.prepare('SELECT * FROM contact_stage_events').get(),evidence);
  assert.equal(count(f.app.db,'activity'),beforeActivity+1);assert.equal(count(f.app.db,'integration_deliveries'),1);
  const generic=await f.request('PATCH',`/api/contacts/${contact.id}`,{...body,name:'Nome editado'},f.cookies.alice);
  assert.equal(generic.status,200);assert.equal(generic.data.contact.name,'Nome editado');
  assert.equal(count(f.app.db,'activity'),beforeActivity+2);assert.equal(count(f.app.db,'integration_deliveries'),2);assert.equal(count(f.app.db,'contact_stage_events'),1);
});

test('a master activation credits the selected responsible and preserves the actual editor in the analytic metrics',async t=>{
  const f=await fixture(t),{contact,conversation}=await f.contact();
  const activated=await f.request('PATCH',`/api/contacts/${contact.id}`,{stage:'ativo',conversationId:conversation.id},f.cookies.master);
  assert.equal(activated.status,200);
  const evidence=f.app.db.prepare('SELECT * FROM contact_stage_events').get();
  assert.equal(evidence.actor_id,f.users.master.id);assert.equal(evidence.credited_manager_id,f.users.alice.id);assert.equal(evidence.source,'manual');
  const bootstrap=(await f.request('GET','/api/bootstrap',undefined,f.cookies.master)).data;
  const alice=bootstrap.operations.metricsByManager.find(metric=>metric.managerId===f.users.alice.id),master=bootstrap.operations.metricsByManager.find(metric=>metric.managerId===f.users.master.id);
  assert.equal(alice.activationsRecorded,1);assert.equal(alice.stageCounts.ativo,1);assert.equal(master.activationsRecorded,0);
  assert.equal(count(f.app.db,'messages'),0);
});

test('an already-active retry still validates contact and conversation scope, group exclusion and matching identity',async t=>{
  const f=await fixture(t),a=await f.contact(),b=await f.contact('bob','2'),other=await f.contact('alice','3');
  f.app.db.prepare("UPDATE contacts SET stage='ativo' WHERE id=?").run(a.contact.id);
  const beforeActivity=count(f.app.db,'activity');
  assert.equal((await f.request('PATCH',`/api/contacts/${a.contact.id}`,{stage:'ativo',conversationId:a.conversation.id},f.cookies.bob)).status,404);
  assert.equal((await f.request('PATCH',`/api/contacts/${a.contact.id}`,{stage:'ativo',conversationId:b.conversation.id},f.cookies.alice)).status,404);
  const mismatch=await f.request('PATCH',`/api/contacts/${a.contact.id}`,{stage:'ativo',conversationId:other.conversation.id},f.cookies.alice);
  assert.equal(mismatch.status,400);assert.equal(mismatch.data.error.code,'CONTACT_CONVERSATION_MISMATCH');
  assert.equal((await f.request('PATCH',`/api/contacts/${a.contact.id}`,{stage:'invalid',conversationId:a.conversation.id},f.cookies.alice)).status,400);
  const groupContact=randomUUID(),groupConversation=randomUUID();
  f.app.db.prepare("INSERT INTO contacts(id,name,external_id,chat_type,stage,created_at) VALUES(?,?,?,'group','ativo',?)").run(groupContact,'Fixture group','120363123456789012@g.us',new Date().toISOString());
  f.app.db.prepare('INSERT INTO conversations(id,contact_id,channel_id,assignee_id) VALUES(?,?,?,?)').run(groupConversation,groupContact,f.channels.alice,f.users.alice.id);
  const group=await f.request('PATCH',`/api/contacts/${groupContact}`,{stage:'ativo',conversationId:groupConversation},f.cookies.alice);
  assert.equal(group.status,409);assert.equal(group.data.error.code,'GROUP_CONTACT_FIELDS');
  assert.equal(count(f.app.db,'contact_stage_events'),0);assert.equal(count(f.app.db,'activity'),beforeActivity);
});

test('messages and historical imports never infer a seller activation',async t=>{
  const f=await fixture(t),{contact,conversation}=await f.contact();
  const event={channelId:f.channels.alice,phone:contact.phone,type:'text',text:'Fixture message',timestamp:new Date().toISOString()};
  f.app.ingestMessage({...event,providerId:'historical-activation-fixture',direction:'out',historical:true});
  f.app.ingestMessage({...event,providerId:'incoming-activation-fixture',direction:'in'});
  f.app.ingestMessage({...event,providerId:'reply-activation-fixture',direction:'out'});
  assert.notEqual(f.app.db.prepare('SELECT stage FROM contacts WHERE id=?').get(contact.id).stage,'ativo');
  assert.equal(f.app.db.prepare("SELECT COUNT(*) AS n FROM contact_stage_events WHERE to_stage='ativo'").get().n,0);
  const messageCount=count(f.app.db,'messages');
  assert.equal((await f.request('PATCH',`/api/contacts/${contact.id}`,{stage:'ativo',conversationId:conversation.id},f.cookies.alice)).status,200);
  assert.equal(count(f.app.db,'messages'),messageCount);
  assert.equal(f.app.db.prepare("SELECT COUNT(*) AS n FROM contact_stage_events WHERE to_stage='ativo' AND source='manual'").get().n,1);
});
