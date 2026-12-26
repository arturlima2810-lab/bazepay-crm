import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createApp } from '../server/app.mjs';
import { createUser } from '../server/db.mjs';

const origin='https://names.example.test', password='Contact-names-fixture-only!';
function requestFor(app) { return async (method,path,body,cookie) => {
  const req=Readable.from(body===undefined?[]:[Buffer.from(JSON.stringify(body))]);
  Object.assign(req,{method,url:path,headers:{...(body===undefined?{}:{origin,'content-type':'application/json'}),...(cookie?{cookie}:{})},socket:{remoteAddress:'names-fixture'}});
  const headers=new Headers(),chunks=[];let status;
  const res={headersSent:false,setHeader(k,v){headers.set(k,v);},writeHead(s,h={}){status=s;Object.entries(h).forEach(([k,v])=>headers.set(k,v));this.headersSent=true;},write(v){chunks.push(Buffer.from(v));return true;},end(v){if(v!==undefined)chunks.push(Buffer.from(v));}};
  await app.handler(req,res);const bytes=Buffer.concat(chunks);
  return{status,cookie:headers.get('set-cookie')?.split(';')[0],data:bytes.length?JSON.parse(bytes):null};
}; }
async function fixture(t) {
  const folder=mkdtempSync(join(tmpdir(),'crm-contact-names-')),options={dbPath:join(folder,'crm.sqlite'),origin,env:{CRM_PUSH_ENABLED:'false'}};
  let app=createApp(options),request=requestFor(app);
  const users={},cookies={},channels={};
  for(const id of ['master','alice','bob']) {
    users[id]=createUser(app.db,{name:`Fixture ${id}`,email:`${id}@names.test`,password,role:id==='master'?'admin':'manager'});
    cookies[id]=(await request('POST','/api/auth/login',{email:users[id].email,password})).cookie;
    if(id!=='master') {channels[id]=randomUUID();app.db.prepare('INSERT INTO channels(id,name,display_phone,manager_id,created_at) VALUES(?,?,?,?,?)').run(channels[id],`WhatsApp ${id}`,'',users[id].id,new Date().toISOString());}
  }
  const f={app,users,cookies,channels,request,async bootstrap(id='alice'){return(await f.request('GET','/api/bootstrap',undefined,cookies[id])).data;},event(overrides={}){return{channelId:channels.alice,externalId:'99887766@lid',providerId:randomUUID(),direction:'in',type:'text',text:'Fixture message',timestamp:new Date().toISOString(),...overrides};},async reopen(){await app.close();app=createApp(options);f.app=app;f.request=requestFor(app);}};
  t.after(async()=>{await app.close();rmSync(folder,{recursive:true,force:true});});return f;
}

test('an inbound name enriches an unknown individual and later phone resolution preserves identity, ownership and history',async t=>{
  const f=await fixture(t),metadata=f.app.onChat({channelId:f.channels.alice,externalId:'99887766@lid'});
  assert.equal(metadata.contact.name,'Contato WhatsApp');
  const first=f.app.ingestMessage(f.event({name:'Marina Seller',senderName:'Marina Seller',senderId:'99887766@lid'}));
  let data=await f.bootstrap();assert.equal(data.contacts[0].name,'Marina Seller');assert.equal(data.contacts[0].phone,null);assert.equal(first.conversationId,metadata.conversation.id);
  f.app.ingestMessage(f.event({phone:'5511999991234',senderName:'Outro nome',senderId:'99887766@lid'}));
  data=await f.bootstrap();assert.equal(data.contacts.length,1);assert.equal(data.contacts[0].name,'Marina Seller');assert.equal(data.contacts[0].phone,'5511999991234');assert.equal(data.conversations[0].assigneeId,f.users.alice.id);
  await f.reopen();data=await f.bootstrap();assert.equal(data.contacts[0].name,'Marina Seller');assert.equal((await f.request('GET',`/api/conversations/${first.conversationId}/messages`,undefined,f.cookies.alice)).data.messages.length,2);
});

test('a duplicate can supply the missing name without another message, unread count, activity or origin',async t=>{
  const f=await fixture(t),event=f.event(),message=f.app.ingestMessage(event);
  const before=f.app.db.prepare('SELECT unread_count FROM conversations WHERE id=?').get(message.conversationId).unread_count;
  assert.doesNotThrow(()=>f.app.ingestMessage({...event,externalId:undefined,phone:undefined,name:'Replay sem identidade',senderName:'Replay sem identidade'}));
  assert.equal((await f.bootstrap()).contacts[0].name,'Contato WhatsApp');
  assert.equal(f.app.db.prepare('SELECT unread_count FROM conversations WHERE id=?').get(message.conversationId).unread_count,before);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM activity').get().n,1);
  f.app.ingestMessage({...event,externalId:'11223344@lid',name:'Outro destinatário',senderName:'Outro destinatário'});
  assert.equal((await f.bootstrap()).contacts[0].name,'Contato WhatsApp','a reused provider ID from another peer cannot supply this contact name');
  f.app.ingestMessage({...event,name:'Nome recuperado',senderName:'Nome recuperado',senderId:event.externalId});
  const data=await f.bootstrap();assert.equal(data.contacts[0].name,'Nome recuperado');
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM messages').get().n,1);assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM activity').get().n,1);assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM conversation_origins').get().n,1);
  assert.equal(data.conversations[0].unreadCount,before);
});

test('manual names and group subjects survive participant names and sent-device sender names never name the recipient',async t=>{
  const f=await fixture(t),manual=await f.request('POST','/api/contacts',{name:'Nome cadastrado pela equipe',phone:'5511888881234',channelId:f.channels.alice},f.cookies.alice);
  f.app.ingestMessage(f.event({externalId:'5511888881234@s.whatsapp.net',phone:'5511888881234',name:'Push name remoto',senderName:'Push name remoto'}));
  assert.equal((await f.bootstrap()).contacts.find(c=>c.id===manual.data.contact.id).name,'Nome cadastrado pela equipe');
  const outbound=f.app.ingestMessage(f.event({externalId:'77665544@lid',direction:'out',senderName:'Nome do gerente',senderId:'5511777771234@s.whatsapp.net'}));
  assert.equal((await f.bootstrap()).contacts.find(c=>c.id===f.app.db.prepare('SELECT contact_id FROM conversations WHERE id=?').get(outbound.conversationId).contact_id).name,'Contato WhatsApp');
  const group='120363112233@g.us';f.app.onChat({channelId:f.channels.alice,externalId:group,chatType:'group',name:'Equipe real'});
  f.app.ingestMessage(f.event({externalId:group,chatType:'group',name:'Participante',senderName:'Participante',senderId:'5511666661234@s.whatsapp.net'}));
  assert.equal((await f.bootstrap()).contacts.find(c=>c.externalId===group).name,'Equipe real');
});

test('legacy name recovery uses only inbound names from authorized individual conversations and does not rewrite stored data',async t=>{
  const f=await fixture(t),initial=f.app.ingestMessage(f.event()),contactId=f.app.db.prepare('SELECT contact_id FROM conversations WHERE id=?').get(initial.conversationId).contact_id,other=randomUUID();
  f.app.db.prepare('INSERT INTO conversations(id,contact_id,channel_id,assignee_id) VALUES(?,?,?,?)').run(other,contactId,f.channels.bob,f.users.bob.id);
  const insert=(conversation,channel,direction,name)=>f.app.db.prepare('INSERT INTO messages(id,conversation_id,channel_id,direction,type,text,status,created_at,sender_name) VALUES(?,?,?,?,?,?,?,?,?)').run(randomUUID(),conversation,channel,direction,'text','Fixture',direction==='in'?'received':'sent',new Date().toISOString(),name);
  insert(other,f.channels.bob,'in','Nome exclusivo do canal Bob');insert(initial.conversationId,f.channels.alice,'out','Nome do gerente');
  assert.equal((await f.bootstrap('alice')).contacts[0].name,'Contato WhatsApp');assert.equal((await f.bootstrap('bob')).contacts[0].name,'Nome exclusivo do canal Bob');
  insert(initial.conversationId,f.channels.alice,'in','Nome conhecido pela Alice');
  assert.equal((await f.bootstrap('alice')).contacts[0].name,'Nome conhecido pela Alice');assert.equal((await f.bootstrap('bob')).contacts[0].name,'Nome exclusivo do canal Bob');
  assert.equal(f.app.db.prepare('SELECT name FROM contacts WHERE id=?').get(contactId).name,'Contato WhatsApp');
  await f.request('PATCH',`/api/conversations/${initial.conversationId}/assignee`,{assigneeId:f.users.bob.id},f.cookies.master);
  assert.equal((await f.bootstrap('alice')).contacts.length,0);
});

test('a known PN supplies the fallback telephone while opaque LID identifiers never become contact names',async t=>{
  const f=await fixture(t);f.app.ingestMessage(f.event({externalId:'5511999994321@s.whatsapp.net',name:'5511999994321@s.whatsapp.net'}));
  f.app.ingestMessage(f.event({externalId:'123456789012345@lid',name:'123456789012345@lid',senderName:'123456789012345@lid'}));
  const data=await f.bootstrap();assert.equal(data.contacts.find(c=>c.externalId==='5511999994321@s.whatsapp.net').name,'5511999994321');assert.equal(data.contacts.find(c=>c.externalId==='123456789012345@lid').name,'Contato WhatsApp');
  assert.equal(data.contacts.find(c=>c.externalId==='123456789012345@lid').phone,null);
  assert.equal(data.activity.every(event=>event.context.senderName===null),true,'opaque identifiers and phone fallbacks are not recorded as person names');
});
