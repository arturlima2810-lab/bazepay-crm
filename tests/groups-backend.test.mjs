import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import * as webpush from 'web-push';
import { createApp } from '../server/app.mjs';
import { createUser } from '../server/db.mjs';

const origin = 'https://groups.example.test';
const password = 'Groups-fixture-only-password!';
const groupJid = '120363123456789012@g.us';
const participant = '5511988880000@s.whatsapp.net';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aUeYAAAAASUVORK5CYII=', 'base64');

function requestFor(app) {
  return async (method, path, body, cookie) => {
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
    Object.assign(req, { method, url: path, headers: { ...(body === undefined ? {} : { origin, 'content-type': 'application/json' }), ...(cookie ? { cookie } : {}) }, socket: { remoteAddress: 'groups-fixture' } });
    const headers = new Headers(), chunks = []; let status;
    const res = { headersSent: false, setHeader(k,v) { headers.set(k,v); }, writeHead(s,h = {}) { status = s; Object.entries(h).forEach(([k,v]) => headers.set(k,v)); this.headersSent = true; }, write(v) { chunks.push(Buffer.from(v)); return true; }, end(v) { if(v !== undefined) chunks.push(Buffer.from(v)); } };
    await app.handler(req,res);
    const bytes = Buffer.concat(chunks);
    return { status, bytes, headers, cookie: headers.get('set-cookie')?.split(';')[0], data: headers.get('content-type')?.includes('application/json') && bytes.length ? JSON.parse(bytes.toString()) : null };
  };
}

async function fixture(t, { env = {}, echo = false } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'bazepay-groups-'));
  const dbPath = join(folder, 'crm.sqlite');
  const history = new Map(), sends = [], mediaSends = [], historyCalls = [], pushes = [];
  let handlers = {};
  const adapter = {
    setHandlers(value) { handlers = { ...handlers, ...value }; },
    getStatus(id) { return { status: 'connected', qrDataUrl: 'private-qr-not-bootstrap', ...(history.has(id) ? { history: history.get(id) } : {}) }; },
    async sendText(channelId, to, text) {
      sends.push({channelId,to,text}); const providerId = randomUUID();
      if (echo) handlers.onMessage({ channelId, externalId: to, chatType: 'group', name: 'Grupo WhatsApp', providerId, direction: 'out', type: 'text', text, senderId: '5511977770000@s.whatsapp.net', senderName: 'Responsável', timestamp: new Date().toISOString() });
      return { providerId };
    },
    async sendMedia(channelId,to,media) { mediaSends.push({channelId,to,media}); return {providerId:randomUUID()}; },
    async syncHistory(channelId,options) { historyCalls.push({channelId,options}); return {requested:true,status:'requested'}; },
    async close() {},
  };
  const options = { dbPath, origin, env: { CRM_PUSH_AUTOSTART:'false', ...env }, whatsapp:adapter, pushTransport:async (...args) => { pushes.push(args); return {statusCode:201}; } };
  let app = createApp(options);
  const admin = createUser(app.db,{name:'Admin privado',email:'admin@groups.test',password,role:'admin'});
  const alice = createUser(app.db,{name:'Alice',email:'alice@groups.test',password});
  const bob = createUser(app.db,{name:'Bob',email:'bob@groups.test',password});
  const result = {app,request:requestFor(app),admin,alice,bob,history,sends,mediaSends,historyCalls,pushes,dbPath,handlers:()=>handlers};
  const cookies = {};
  for (const user of [admin,alice,bob]) cookies[user.id] = (await result.request('POST','/api/auth/login',{email:user.email,password})).cookie;
  const channels = {};
  for (const user of [alice,bob]) channels[user.id] = (await result.request('POST','/api/channels',{name:`Canal ${user.name}`,managerId:user.id},cookies[admin.id])).data.channel;
  Object.assign(result,{cookies,channels});
  result.event = (overrides = {}) => ({channelId:channels[alice.id].id,externalId:groupJid,chatType:'group',name:'Equipe comercial',phone:null,providerId:randomUUID(),direction:'in',type:'text',text:'Mensagem de teste',senderId:participant,senderName:'Participante de teste',timestamp:'2026-12-24T12:00:00.000Z',...overrides});
  result.reopen = async beforeOpen => { await app.close(); beforeOpen?.(); app=createApp(options); result.app=app;result.request=requestFor(app); };
  t.after(async()=>{await app.close();rmSync(folder,{recursive:true,force:true});});
  return result;
}

test('chat metadata creates a real group conversation without messages, unread, fake dates or sender-name renames', async t => {
  const f = await fixture(t);
  const activityBefore=f.app.db.prepare('SELECT COUNT(*) AS n FROM activity').get().n;
  const empty = f.app.onChat(f.event({name:'Grupo WhatsApp'}));
  assert.equal(empty.contact.chatType,'group');assert.equal(empty.contact.phone,null);assert.equal(empty.conversation.chatType,'group');
  assert.equal(empty.conversation.lastMessageAt,null);assert.equal(empty.conversation.lastCustomerMessageAt,null);assert.equal(empty.conversation.unreadCount,0);assert.equal(empty.conversation.lastMessage,null);
  f.app.onChat(f.event({name:'Grupo real de vendas'}));
  f.app.onChat(f.event({name:'Grupo WhatsApp'}));
  f.app.onChat(f.event({name:undefined,senderName:'Nome de participante'}));
  assert.equal(f.app.db.prepare('SELECT name FROM contacts WHERE id=?').get(empty.contact.id).name,'Grupo real de vendas');
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM contacts').get().n,1);assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM conversations').get().n,1);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM messages').get().n,0);assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM activity').get().n,activityBefore);
  f.app.ingestMessage(f.event({name:'Nome de participante',senderName:'Nome de participante'}));
  assert.equal(f.app.db.prepare('SELECT name FROM contacts WHERE id=?').get(empty.contact.id).name,'Grupo real de vendas');
  assert.equal(f.app.onChat(f.event({externalId:'status@broadcast'})),undefined);
  assert.equal(f.app.onChat(f.event({externalId:'123-bad@g.us'})),undefined);
});

test('group messages, authors, deduplication and separate channel identities survive a database reopen', async t => {
  const f=await fixture(t);
  const event=f.event({providerId:'same-provider-id'});
  const one=f.app.ingestMessage(event); f.app.ingestMessage(event);
  const two=f.app.ingestMessage({...event,channelId:f.channels[f.bob.id].id,name:'Nome no outro canal'});
  assert.notEqual(one.conversationId,two.conversationId);assert.equal(one.senderId,participant);assert.equal(one.senderName,'Participante de teste');
  f.app.ingestMessage(f.event({name:'Grupo WhatsApp',senderName:'Um participante diferente',historical:true,timestamp:'2026-12-22T10:00:00Z'}));
  const aliceData=(await f.request('GET','/api/bootstrap',undefined,f.cookies[f.alice.id])).data;
  assert.equal(aliceData.contacts.length,1);assert.equal(aliceData.contacts[0].name,'Equipe comercial');assert.equal(aliceData.contacts[0].phone,null);
  assert.equal(aliceData.conversations[0].unreadCount,1);assert.equal(aliceData.conversations[0].chatType,'group');
  await f.reopen();
  const messages=(await f.request('GET',`/api/conversations/${one.conversationId}/messages`,undefined,f.cookies[f.alice.id])).data.messages;
  assert.equal(messages.length,2);assert.equal(messages[1].senderId,participant);assert.equal(messages[1].senderName,'Participante de teste');
  const rows=f.app.db.prepare('SELECT * FROM contacts ORDER BY id').all();assert.equal(rows.length,2);assert.equal(rows.every(row=>row.chat_type==='group'&&row.phone===null),true);
});

test('group media, conversation history, metadata and commercial updates obey assignee scope', async t => {
  const f=await fixture(t);
  const message=f.app.ingestMessage(f.event({type:'image',text:'Foto do grupo',media:{buffer:png,mimeType:'image/png',fileName:'teste.png'}}));
  const own=f.cookies[f.alice.id],other=f.cookies[f.bob.id];
  const ownData=(await f.request('GET','/api/bootstrap',undefined,own)).data;
  assert.equal((await f.request('GET',message.media.url,undefined,own)).status,200);
  assert.equal((await f.request('GET',message.media.url,undefined,other)).status,404);
  assert.equal((await f.request('GET',`/api/conversations/${message.conversationId}/messages`,undefined,other)).status,404);
  assert.equal((await f.request('POST',`/api/conversations/${message.conversationId}/history`,{},other)).status,404);
  const contactId=ownData.contacts[0].id;
  assert.equal((await f.request('PATCH',`/api/contacts/${contactId}`,{stage:'ativo',monthlyVolumeCents:12345},own)).status,409);
  assert.equal((await f.request('PATCH',`/api/contacts/${contactId}`,{name:'Nome local'},own)).status,200);
  assert.equal((await f.request('POST',`/api/conversations/${message.conversationId}/notes`,{text:'Nota interna do grupo'},own)).status,201);
  assert.equal((await f.request('PATCH',`/api/conversations/${message.conversationId}/assignee`,{assigneeId:f.bob.id},f.cookies[f.admin.id])).status,200);
  assert.equal((await f.request('GET',message.media.url,undefined,own)).status,404);assert.equal((await f.request('GET',message.media.url,undefined,other)).status,200);
});

test('text and media sends use the exact valid group JID, keep authors from echoes and reject malformed group targets', async t => {
  const f=await fixture(t,{echo:true});
  const inbound=f.app.ingestMessage(f.event());
  const own=f.cookies[f.alice.id],requestId=randomUUID();
  const sent=await f.request('POST',`/api/conversations/${inbound.conversationId}/messages`,{text:'Resposta autorizada apenas no mock',clientRequestId:requestId},own);
  assert.equal(sent.status,200);assert.equal(sent.data.message.senderName,'Responsável');assert.equal(f.sends.length,1);assert.equal(f.sends[0].to,groupJid);
  await f.request('POST',`/api/conversations/${inbound.conversationId}/messages`,{text:'Resposta autorizada apenas no mock',clientRequestId:requestId},own);assert.equal(f.sends.length,1);
  const file=await f.request('POST',`/api/conversations/${inbound.conversationId}/media`,{type:'image',mimeType:'image/png',fileName:'teste.png',data:png.toString('base64'),clientRequestId:randomUUID()},own);
  assert.equal(file.status,200);assert.equal(f.mediaSends.length,1);assert.equal(f.mediaSends[0].to,groupJid);assert.deepEqual(f.mediaSends[0].media.buffer,png);
  const before=f.app.db.prepare('SELECT COUNT(*) AS n FROM messages').get().n;
  f.app.db.prepare("UPDATE contacts SET external_id='bad@g.us',phone='5511999990000' WHERE id=(SELECT contact_id FROM conversations WHERE id=?)").run(inbound.conversationId);
  const rejected=await f.request('POST',`/api/conversations/${inbound.conversationId}/messages`,{text:'Não enviar',clientRequestId:randomUUID()},own);
  assert.equal(rejected.status,409);assert.equal(rejected.data.error.code,'CONTACT_UNREACHABLE');assert.equal(f.sends.length,1);assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM messages').get().n,before);
});

test('group history requests carry real group and participant anchors and never use metadata as message timestamps', async t => {
  const f=await fixture(t);let clock=Date.now();t.mock.method(Date,'now',()=>clock);
  const metadata=f.app.onChat(f.event());
  assert.equal((await f.request('POST',`/api/conversations/${metadata.conversation.id}/history`,{},f.cookies[f.alice.id])).status,409);
  const message=f.app.ingestMessage(f.event({providerId:'known-group-anchor',historical:true,timestamp:'2026-12-20T11:12:13Z'}));
  const channel=await f.request('POST',`/api/channels/${f.channels[f.alice.id].id}/history`,{},f.cookies[f.alice.id]);assert.equal(channel.status,200);
  assert.deepEqual(f.historyCalls[0].options.anchors[0],{remoteId:groupJid,providerId:'known-group-anchor',timestamp:'2026-12-20T11:12:13.000Z',fromMe:false,participantId:participant});
  clock+=16000;
  assert.equal((await f.request('POST',`/api/conversations/${message.conversationId}/history`,{},f.cookies[f.alice.id])).status,200);
  assert.deepEqual(f.historyCalls[1].options.before,{providerId:'known-group-anchor',timestamp:'2026-12-20T11:12:13.000Z',fromMe:false,participantId:participant});
});

test('historical groups, metadata and duplicates create no new unread activity or push deliveries', async t => {
  const f=await fixture(t),cookie=f.cookies[f.alice.id];
  const subscription={endpoint:'https://fcm.googleapis.com/fcm/send/groups-fixture-only',expirationTime:null,keys:{p256dh:webpush.generateVAPIDKeys().publicKey,auth:Buffer.alloc(16,1).toString('base64url')}};
  assert.equal((await f.request('POST','/api/push/subscriptions',{deviceId:randomUUID(),subscription},cookie)).status,201);
  f.app.onChat(f.event());
  const event=f.event({historical:true,providerId:'old-group-message'});f.app.ingestMessage(event);f.app.ingestMessage(event);await f.app.flushPush();
  assert.equal(f.pushes.length,0);assert.equal(f.app.db.prepare('SELECT unread_count FROM conversations LIMIT 1').get().unread_count,0);
  const live=f.event({providerId:'live-group-message'});f.app.ingestMessage(live);f.app.ingestMessage(live);await f.app.flushPush();assert.equal(f.pushes.length,1);
  assert.doesNotMatch(f.pushes[0][1],/Equipe comercial|Participante|5511988880000|Mensagem de teste/);
});

test('channel history and production history logs expose only whitelisted progress and generic errors', async t => {
  const logs=[];t.mock.method(console,'info',(...args)=>logs.push(args));
  const f=await fixture(t,{env:{NODE_ENV:'production',CRM_PUSH_ENABLED:'false'}});
  const channelId=f.channels[f.alice.id].id;
  const value={status:'partial',received:4,progress:100,chats:2,updatedAt:'2026-12-24T15:00:00Z',lastReceivedAt:'2026-12-24T14:59:59Z',groupDiscovery:'partial',groups:2,groupDiscoveryTotal:3,groupDiscoveryAt:'2026-12-24T15:00:00Z',groupDiscoveryError:'secret groupJID token',error:'private request provider credentials',requestId:'secret-id',qrDataUrl:'private-qr',cache:{messages:['private-message']}};
  f.history.set(channelId,value);f.app.onHistory(channelId,value);f.app.onHistory(channelId,value);
  const bootstrap=(await f.request('GET','/api/bootstrap',undefined,f.cookies[f.alice.id])).data;
  const publicValue=bootstrap.channels[0].history;
  assert.equal(publicValue.status,'partial');assert.equal(publicValue.received,4);assert.equal(publicValue.groupDiscovery,'partial');assert.equal(publicValue.groups,2);assert.equal(publicValue.progress,100);
  assert.equal(publicValue.updatedAt,'2026-12-24T15:00:00.000Z');assert.match(publicValue.error,/Não foi possível/);assert.match(publicValue.groupDiscoveryError,/Não foi possível/);
  assert.doesNotMatch(JSON.stringify(bootstrap),/secret|private-|requestId|qrDataUrl|cache/);
  assert.equal(logs.length,1);assert.equal(logs[0][0],'CRM WhatsApp history');
  assert.deepEqual(JSON.parse(logs[0][1]),{status:'partial',received:4,progress:100,groupDiscovery:'partial',groups:2,groupDiscoveryTotal:3});
  assert.doesNotMatch(JSON.stringify(logs),/secret|private|@g.us|channelId|5511/);
});

test('participant-specific receipts do not mark a whole group as read and additive migrations preserve old direct messages', async t => {
  const f=await fixture(t);
  const group=f.app.ingestMessage(f.event({providerId:'outgoing-group',direction:'out'}));
  f.app.ingestStatus({channelId:f.channels[f.alice.id].id,providerId:'outgoing-group',status:'read',participantId:participant});
  assert.equal(f.app.db.prepare('SELECT status FROM messages WHERE id=?').get(group.id).status,'sent');
  const direct=f.app.ingestMessage(f.event({chatType:'direct',externalId:'5511988889999@s.whatsapp.net',phone:'5511988889999',providerId:'old-direct',name:'Contato real',senderId:undefined,senderName:undefined}));
  await f.reopen(()=>{const legacy=new DatabaseSync(f.dbPath);legacy.exec('ALTER TABLE messages DROP COLUMN sender_id; ALTER TABLE messages DROP COLUMN sender_name; ALTER TABLE contacts DROP COLUMN chat_type;');legacy.close();});
  const preserved=f.app.db.prepare('SELECT * FROM messages WHERE id=?').get(direct.id);assert.equal(preserved.text,'Mensagem de teste');assert.equal(preserved.sender_id,null);
  const contact=f.app.db.prepare('SELECT contacts.* FROM contacts JOIN conversations ON conversations.contact_id=contacts.id WHERE conversations.id=?').get(direct.conversationId);assert.equal(contact.chat_type,'direct');
  const migratedGroup=f.app.db.prepare('SELECT contacts.* FROM contacts JOIN conversations ON conversations.contact_id=contacts.id WHERE conversations.id=?').get(group.conversationId);assert.equal(migratedGroup.chat_type,'group');
});
