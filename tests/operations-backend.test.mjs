import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createApp} from '../server/app.mjs';
import {createUser} from '../server/db.mjs';

const origin='https://crm.example.test',password='Operations-test-only-2026!';
function requestFor(app){return async(method,path,body,cookie)=>{
  const req=Readable.from(body===undefined?[]:[Buffer.from(JSON.stringify(body))]);
  Object.assign(req,{method,url:path,headers:{...(body===undefined?{}:{origin,'content-type':'application/json'}),...(cookie?{cookie}:{})},socket:{remoteAddress:'192.0.2.1'}});
  const headers=new Headers(),chunks=[];let status;
  const res={headersSent:false,setHeader(k,v){headers.set(k,v);},writeHead(s,h={}){status=s;Object.entries(h).forEach(([k,v])=>headers.set(k,v));this.headersSent=true;},write(v){chunks.push(Buffer.from(v));return true;},end(v){if(v!==undefined)chunks.push(Buffer.from(v));}};
  await app.handler(req,res);const bytes=Buffer.concat(chunks);
  return{status,cookie:headers.get('set-cookie')?.split(';')[0],data:bytes.length&&headers.get('content-type')?.includes('application/json')?JSON.parse(bytes):null};
};}
async function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'crm-operations-api-')),states=new Map();let sender;
  const adapter={setHandlers(){},getStatus(id){return states.get(id)||{status:'connected'};},async sendText(id,to,text){return sender?sender({id,to,text}):{providerId:randomUUID(),status:'sent'};},async close(){}};
  const options={dbPath:join(root,'crm.sqlite'),origin,env:{CRM_PUSH_ENABLED:'false'},whatsapp:adapter};
  let app=createApp(options),request=requestFor(app);
  const accounts={admin:createUser(app.db,{name:'Master',email:'master@fixture.test',password,role:'admin'}),alice:createUser(app.db,{name:'Alice',email:'alice@fixture.test',password}),bob:createUser(app.db,{name:'Bob',email:'bob@fixture.test',password})};
  const cookies={};for(const[key,user]of Object.entries(accounts))cookies[key]=(await request('POST','/api/auth/login',{email:user.email,password})).cookie;
  const channels={};for(const key of ['alice','bob'])channels[key]=(await request('POST','/api/channels',{name:`Número ${key}`,managerId:accounts[key].id},cookies.admin)).data.channel;
  const result={app,request,accounts,cookies,channels,states,sender(fn){sender=fn;},async contact(key='alice',phone='5511999990000'){return(await result.request('POST','/api/contacts',{name:'Seller de teste',phone,channelId:channels[key].id},cookies[key])).data;},async bootstrap(key='admin'){return(await result.request('GET','/api/bootstrap',undefined,cookies[key])).data;},async reopen(){await app.close();app=createApp(options);request=requestFor(app);result.app=app;result.request=request;}};
  t.after(async()=>{await app.close();rmSync(root,{recursive:true,force:true});});return result;
}

test('a confirmed live reply automatically advances only lead and operational metrics follow the real messages',async t=>{
  const f=await fixture(t),{contact,conversation}=await f.contact();
  const inbound={channelId:f.channels.alice.id,providerId:'live-in',direction:'in',phone:contact.phone,type:'text',text:'Olá',timestamp:new Date().toISOString()};
  f.app.ingestMessage(inbound);
  let data=await f.bootstrap('alice'),conv=data.conversations.find(c=>c.id===conversation.id);
  assert.equal(data.contacts[0].stage,'lead');assert.equal(conv.operations.operationalStatus,'novo');assert.equal(conv.operations.origin.managerId,f.accounts.alice.id);
  const sent=await f.request('POST',`/api/conversations/${conversation.id}/messages`,{text:'Bom dia',clientRequestId:randomUUID()},f.cookies.alice);
  assert.equal(sent.status,200);assert.equal(sent.data.message.status,'sent');
  data=await f.bootstrap('alice');conv=data.conversations[0];assert.equal(data.contacts[0].stage,'conversa');assert.equal(conv.operations.operationalStatus,'em_conversa');
  assert.equal(f.app.db.prepare("SELECT COUNT(*) AS n FROM contact_stage_events WHERE source='automatic'").get().n,1);
  f.app.ingestMessage({...inbound,providerId:'next-in',timestamp:new Date(Date.now()+1).toISOString()});
  data=await f.bootstrap('alice');assert.equal(data.conversations[0].operations.operationalStatus,'aguardando');
  const metrics=data.operations.metricsByManager[0];assert.equal(metrics.receivedMessages,2);assert.equal(metrics.sentMessages,1);assert.equal(metrics.activationsRecorded,0);
  assert.deepEqual(data.operations.metricsByManager.map(m=>m.managerId),[f.accounts.alice.id]);
});

test('conversion credit and original manager survive assignment and reversible team removal',async t=>{
  const f=await fixture(t),{contact,conversation}=await f.contact();
  const activated=await f.request('PATCH',`/api/contacts/${contact.id}`,{stage:'ativo',conversationId:conversation.id},f.cookies.admin);
  assert.equal(activated.status,200);
  await f.request('PATCH',`/api/conversations/${conversation.id}/assignee`,{assigneeId:f.accounts.bob.id},f.cookies.admin);
  const archived=await f.request('POST',`/api/users/${f.accounts.alice.id}/archive`,{replacementId:f.accounts.bob.id},f.cookies.admin);
  assert.equal(archived.status,200);assert.equal((await f.request('GET','/api/bootstrap',undefined,f.cookies.alice)).status,401);
  const data=await f.bootstrap(),alice=data.operations.metricsByManager.find(m=>m.managerId===f.accounts.alice.id),bob=data.operations.metricsByManager.find(m=>m.managerId===f.accounts.bob.id);
  assert.equal(alice.activationsRecorded,1);assert.equal(bob.activationsRecorded,0);assert.equal(bob.stageCounts.ativo,1);
  assert.equal(data.conversations[0].operations.origin.managerId,f.accounts.alice.id);assert.equal(data.channels.find(c=>c.id===f.channels.alice.id).managerId,f.accounts.bob.id);
  assert.equal(f.app.db.prepare('SELECT actor_id FROM contact_stage_events').get().actor_id,f.accounts.admin.id);
});

test('historical messages never promote stages when later receipts arrive, even in a live conversation or with a future phone clock',async t=>{
  const f=await fixture(t),manual=await f.contact();
  const scenarios=[{phone:manual.contact.phone,timestamp:'2020-01-01T12:00:00.000Z'},{phone:'5511888880000',timestamp:'2020-01-01T12:00:00.000Z'},{phone:'5511777770000',timestamp:'2035-01-01T12:00:00.000Z'}];
  for(const[index,item]of scenarios.entries()){
    const providerId=`historical-out-${index}`;
    f.app.ingestMessage({channelId:f.channels.alice.id,providerId,direction:'out',historical:true,type:'text',text:'Resposta antiga',...item});
    f.app.ingestStatus({channelId:f.channels.alice.id,providerId,status:'read',timestamp:new Date().toISOString()});
  }
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM contact_stage_events').get().n,0);
  assert.equal(f.app.db.prepare("SELECT COUNT(*) AS n FROM contacts WHERE stage<>'lead'").get().n,0);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM messages WHERE is_historical=1').get().n,3);
  await f.reopen();
  f.app.ingestStatus({channelId:f.channels.alice.id,providerId:'historical-out-0',status:'read',timestamp:new Date().toISOString()});
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM contact_stage_events').get().n,0);
});

test('a new live outgoing message with second precision works after contact metadata was observed in the same second',async t=>{
  const f=await fixture(t),phone='5511666660000';
  const observed=f.app.onChat({channelId:f.channels.alice.id,externalId:`${phone}@s.whatsapp.net`,phone,name:'Contato descoberto'});
  f.app.ingestMessage({channelId:f.channels.alice.id,providerId:'new-live-second-clock',externalId:`${phone}@s.whatsapp.net`,phone,direction:'out',type:'text',text:'Resposta atual',timestamp:new Date(Math.floor(Date.now()/1000)*1000).toISOString()});
  assert.equal(f.app.db.prepare('SELECT stage FROM contacts WHERE id=?').get(observed.contact.id).stage,'conversa');
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM contact_stage_events').get().n,1);
});

test('commercial edits require the correct conversation when a contact is shared and cannot credit another manager by injection',async t=>{
  const f=await fixture(t),{contact,conversation}=await f.contact(),other=randomUUID();
  f.app.db.prepare('INSERT INTO conversations(id,contact_id,channel_id,assignee_id) VALUES(?,?,?,?)').run(other,contact.id,f.channels.bob.id,f.accounts.bob.id);
  assert.equal((await f.request('PATCH',`/api/contacts/${contact.id}`,{stage:'ativo'},f.cookies.admin)).status,409);
  assert.equal((await f.request('PATCH',`/api/contacts/${contact.id}`,{stage:'ativo',conversationId:other},f.cookies.alice)).status,404);
  assert.equal((await f.request('PATCH',`/api/contacts/${contact.id}`,{stage:'ativo',conversationId:other},f.cookies.admin)).status,200);
  const event=f.app.db.prepare('SELECT * FROM contact_stage_events').get();assert.equal(event.credited_manager_id,f.accounts.bob.id);assert.equal(event.conversation_id,other);assert.notEqual(event.conversation_id,conversation.id);
});

test('provider echo reconciliation preserves seller ticket links and one automatic stage event on the canonical conversation',async t=>{
  const f=await fixture(t),{contact,conversation}=await f.contact();let ticketId;
  f.sender(async({id,text})=>{
    const echo=f.app.ingestMessage({channelId:id,providerId:'echo-provider-id',externalId:'99900001@lid',direction:'out',type:'text',text,timestamp:new Date().toISOString()});
    const temporary=f.app.db.prepare('SELECT contact_id FROM conversations WHERE id=?').get(echo.conversationId);
    const created=await f.request('POST','/api/tickets',{title:'Problema do seller de teste',description:'Detalhes de teste preservados no chamado.',contactId:temporary.contact_id,clientRequestId:randomUUID()},f.cookies.alice);
    assert.equal(created.status,201);ticketId=created.data.ticket.id;
    return{providerId:'echo-provider-id',status:'sent'};
  });
  const sent=await f.request('POST',`/api/conversations/${conversation.id}/messages`,{text:'Resposta com eco',clientRequestId:randomUUID()},f.cookies.alice);
  assert.equal(sent.status,200);assert.equal(sent.data.message.status,'sent');
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM conversations').get().n,1);assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM contacts').get().n,1);
  assert.equal(f.app.db.prepare('SELECT stage FROM contacts WHERE id=?').get(contact.id).stage,'conversa');
  const stageEvents=f.app.db.prepare('SELECT * FROM contact_stage_events').all();assert.equal(stageEvents.length,1);assert.equal(stageEvents[0].conversation_id,conversation.id);
  assert.equal(f.app.db.prepare('SELECT contact_id FROM tickets WHERE id=?').get(ticketId).contact_id,contact.id);
  assert.deepEqual(f.app.db.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('the first historical-eligibility migration protects legacy future-clock messages while keeping new inserts eligible',async t=>{
  const f=await fixture(t),{contact,conversation}=await f.contact();
  const legacyId=randomUUID(),legacyAt='2035-01-01T12:00:00.000Z';
  f.app.db.prepare("INSERT INTO messages(id,conversation_id,channel_id,direction,type,text,status,created_at,provider_id) VALUES(?,?,?,'out','text',?,'sent',?,?)").run(legacyId,conversation.id,f.channels.alice.id,'Conteúdo legado preservado.',legacyAt,'legacy-future-clock');
  f.app.db.prepare('UPDATE conversations SET last_message_at=? WHERE id=?').run(legacyAt,conversation.id);
  // Recreate a pre-feature database: no eligibility column or operations tables.
  // Everything is synthetic and confined to the fixture's temporary directory.
  f.app.db.exec('DROP TABLE contact_stage_events; DROP TABLE conversation_origins; ALTER TABLE messages DROP COLUMN is_historical;');
  const before=JSON.parse(JSON.stringify(f.app.db.prepare('SELECT * FROM messages WHERE id=?').get(legacyId)));
  await f.reopen();
  const {is_historical,...after}=f.app.db.prepare('SELECT * FROM messages WHERE id=?').get(legacyId);
  assert.equal(is_historical,1,'pre-migration messages are ineligible for new automatic stage evidence, regardless of their phone clock');
  assert.deepEqual(after,before,'migration must preserve message identity, text, delivery status and timestamps');
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM messages').get().n,1);
  assert.equal(f.app.db.prepare('SELECT source FROM conversation_origins WHERE conversation_id=?').get(conversation.id).source,'baseline');
  f.app.ingestStatus({channelId:f.channels.alice.id,providerId:'legacy-future-clock',status:'read',timestamp:new Date().toISOString()});
  assert.equal(f.app.db.prepare('SELECT stage FROM contacts WHERE id=?').get(contact.id).stage,'lead');
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM contact_stage_events').get().n,0);
  const clientRequestId=randomUUID();
  const sent=await f.request('POST',`/api/conversations/${conversation.id}/messages`,{text:'Resposta nova após a migração.',clientRequestId},f.cookies.alice);
  assert.equal(sent.status,200);assert.equal(sent.data.message.status,'sent');
  assert.equal(f.app.db.prepare('SELECT is_historical FROM messages WHERE client_request_id=?').get(clientRequestId).is_historical,0);
  assert.equal(f.app.db.prepare('SELECT stage FROM contacts WHERE id=?').get(contact.id).stage,'conversa');
  assert.equal(f.app.db.prepare("SELECT COUNT(*) AS n FROM contact_stage_events WHERE source='automatic'").get().n,1);
  await f.reopen();
  assert.equal(f.app.db.prepare('SELECT is_historical FROM messages WHERE id=?').get(legacyId).is_historical,1);
  assert.equal(f.app.db.prepare('SELECT is_historical FROM messages WHERE client_request_id=?').get(clientRequestId).is_historical,0,'later restarts must not relabel post-migration messages');
  assert.deepEqual(f.app.db.prepare('PRAGMA foreign_key_check').all(),[]);
});
