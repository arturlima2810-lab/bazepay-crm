import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {EventEmitter} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {createApp} from '../server/app.mjs';
import {createUser} from '../server/db.mjs';

const origin='https://reactions.example.test',password='Reactions-fixture-only-2026!',peer='5511999991234@s.whatsapp.net',otherPeer='5511888881234@s.whatsapp.net',group='120363123123@g.us',at=offset=>new Date(Date.UTC(2026,11,24,12,0,0,offset)).toISOString();
const webp=Buffer.from('RIFF\x10\x00\x00\x00WEBPfixture-only'),once='Mídia de visualização única. Abra no WhatsApp do celular.';
function requester(app){return async(method,path,body,cookie)=>{
  const req=Readable.from(body===undefined?[]:[Buffer.from(JSON.stringify(body))]);Object.assign(req,{method,url:path,headers:{...(body===undefined?{}:{origin,'content-type':'application/json'}),...(cookie?{cookie}:{})},socket:{remoteAddress:'reactions-fixture'}});
  const headers=new Headers(),chunks=[];let status;const res={headersSent:false,setHeader(k,v){headers.set(k,v);},writeHead(s,h={}){status=s;Object.entries(h).forEach(([k,v])=>headers.set(k,v));this.headersSent=true;},write(v){chunks.push(Buffer.from(v));return true;},end(v){if(v!==undefined)chunks.push(Buffer.from(v));}};
  await app.handler(req,res);const bytes=Buffer.concat(chunks);return{status,headers,cookie:headers.get('set-cookie')?.split(';')[0],data:headers.get('content-type')?.includes('application/json')&&bytes.length?JSON.parse(bytes):null,bytes};
};}
async function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'crm-reactions-')),references=new Set(),fetches=[];let callbacks={};
  const adapter={setHandlers(value){callbacks=value;},getStatus(){return{status:'connected'};},hasMediaReference(channel,id){return references.has(`${channel}:${id}`);},async fetchMedia(channel,id){fetches.push([channel,id]);return{buffer:webp,mimeType:'image/webp',fileName:'fixture.webp'};},async close(){}};
  const options={dbPath:join(dir,'crm.sqlite'),origin,env:{CRM_PUSH_ENABLED:'false',CRM_WEBHOOK_AUTOSTART:'false'},whatsapp:adapter,webhookTransport:async()=>({statusCode:204})};let app=createApp(options);
  const users={},cookies={},channels={};const f={app,request:requester(app),users,cookies,channels,references,fetches,callbacks:()=>callbacks,event(overrides={}){return{channelId:channels.alice,externalId:peer,phone:'5511999991234',providerId:'target',direction:'in',type:'text',text:'Fixture target',name:'Fixture customer',timestamp:at(0),...overrides};},reaction(overrides={}){return{channelId:channels.alice,externalId:peer,targetProviderId:'target',providerId:randomUUID(),senderId:peer,senderName:'Fixture reactor',emoji:'👍',timestamp:at(100),timestampSource:'provider',fromMe:false,targetFromMe:false,...overrides};},async messages(conversationId,owner='alice'){return f.request('GET',`/api/conversations/${conversationId}/messages`,undefined,cookies[owner]);},async bootstrap(owner='alice'){return(await f.request('GET','/api/bootstrap',undefined,cookies[owner])).data;},async reopen(){await app.close();app=createApp(options);f.app=app;f.request=requester(app);},async stream(owner){const chunks=[],res=new EventEmitter();Object.assign(res,{headersSent:false,writableLength:0,setHeader(){},writeHead(status){res.status=status;res.headersSent=true;},write(value){chunks.push(String(value));return true;},end(){res.ended=true;}});await app.handler({method:'GET',url:'/api/events',headers:{cookie:cookies[owner]},socket:{}},res);return{chunks,res};}};
  for(const id of ['master','alice','bob']){users[id]=createUser(app.db,{name:`Fixture ${id}`,email:`${id}@reactions.test`,password,role:id==='master'?'admin':'manager'});cookies[id]=(await f.request('POST','/api/auth/login',{email:users[id].email,password})).cookie;if(id!=='master'){channels[id]=randomUUID();app.db.prepare('INSERT INTO channels(id,name,display_phone,manager_id,created_at) VALUES(?,?,?,?,?)').run(channels[id],`Fixture ${id}`,'',users[id].id,at(0));}}
  t.after(async()=>{await app.close();rmSync(dir,{recursive:true,force:true});});return f;
}

test('reactions replace per author, deduplicate events and update only the authorized message without new unread, preview, metrics or webhook records',async t=>{
  const f=await fixture(t);await f.request('POST','/api/integrations',{name:'Metadata fixture',scopes:['contacts:read'],webhook:{url:'https://webhooks.example.com/reactions-fixture',enabled:true,events:['message.received']}},f.cookies.master);
  const message=f.app.ingestMessage(f.event()),before=await f.bootstrap(),alice=await f.stream('alice'),bob=await f.stream('bob'),reaction=f.reaction({providerId:'source-one'});
  f.callbacks().onReaction(reaction);f.callbacks().onReaction(reaction);f.app.onReaction(f.reaction({providerId:'source-two',emoji:'❤️',timestamp:at(200)}));
  const result=await f.messages(message.conversationId),after=await f.bootstrap();assert.equal(result.data.messages.length,1);assert.deepEqual(result.data.messages[0].reactions,[{emoji:'❤️',senderId:peer,senderName:'Fixture reactor',fromMe:false}]);
  for(const key of ['lastMessageAt','lastCustomerMessageAt','unreadCount'])assert.equal(after.conversations[0][key],before.conversations[0][key]);assert.equal(after.conversations[0].lastMessage.text,before.conversations[0].lastMessage.text);assert.deepEqual(after.operations,before.operations);assert.equal(after.activity.length,before.activity.length);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM messages').get().n,1);assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM integration_deliveries').get().n,1);assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM push_deliveries').get().n,0);
  assert.equal(alice.chunks.filter(chunk=>chunk.includes('event: change')).length,2);assert.equal(bob.chunks.filter(chunk=>chunk.includes('event: change')).length,0);assert.equal(alice.chunks.every(chunk=>!/❤️|Fixture reactor|source-one/.test(chunk)),true);
});

test('a reaction and its removal can precede the target, survive restart, and cannot be resurrected by older events',async t=>{
  const f=await fixture(t);f.app.onReaction(f.reaction({providerId:'pending-add',timestamp:at(100)}));f.app.onReaction(f.reaction({providerId:'pending-remove',emoji:'',timestamp:at(300)}));
  for(const table of ['messages','contacts','conversations','activity'])assert.equal(f.app.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n,0);
  await f.reopen();f.app.onReaction(f.reaction({providerId:'older-after-restart',timestamp:at(200)}));const target=f.app.ingestMessage(f.event());assert.deepEqual((await f.messages(target.conversationId)).data.messages[0].reactions,[]);
  f.app.onReaction(f.reaction({providerId:'later-readd',emoji:'😂',timestamp:at(400)}));await f.reopen();assert.equal((await f.messages(target.conversationId)).data.messages[0].reactions[0].emoji,'😂');assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM messages').get().n,1);
});

test('known clocks outrank unknown arrival order, enrichment retains event identity and removal wins equal timestamps',async t=>{
  const f=await fixture(t),target=f.app.ingestMessage(f.event()),unknown=f.reaction({providerId:'unknown-source',emoji:'🔥',timestamp:null,timestampSource:'unknown'});
  f.app.onReaction(unknown);assert.equal((await f.messages(target.conversationId)).data.messages[0].reactions[0].emoji,'🔥');
  f.app.onReaction(f.reaction({providerId:'known-source',emoji:'❤️',timestamp:at(200)}));f.app.onReaction(f.reaction({providerId:'unknown-late',emoji:'😂',timestamp:null,timestampSource:'unknown'}));assert.equal((await f.messages(target.conversationId)).data.messages[0].reactions[0].emoji,'❤️');
  f.app.onReaction({...unknown,timestamp:at(300),timestampSource:'provider'});assert.equal((await f.messages(target.conversationId)).data.messages[0].reactions[0].emoji,'🔥');
  f.app.onReaction({...unknown,emoji:'😡',timestamp:at(500),timestampSource:'provider'});assert.equal((await f.messages(target.conversationId)).data.messages[0].reactions[0].emoji,'🔥','an existing source event cannot mutate its emoji');
  f.app.onReaction(f.reaction({providerId:'a-remove-at-same-clock',emoji:'',timestamp:at(300)}));f.app.onReaction(f.reaction({providerId:'z-add-at-same-clock',emoji:'👍',timestamp:at(300)}));assert.deepEqual((await f.messages(target.conversationId)).data.messages[0].reactions,[]);
});

test('provider millisecond enrichment corrects same-second reaction order without another event, message, statistic or push',async t=>{
  const f=await fixture(t),target=f.app.ingestMessage(f.event()),before=await f.bootstrap(),stream=await f.stream('alice'),later=f.reaction({providerId:'same-second-later',emoji:'❤️',timestamp:at(0),timestampSource:'message'});
  f.app.onReaction(later);f.app.onReaction(f.reaction({providerId:'same-second-earlier',emoji:'👍',timestamp:at(500)}));assert.equal((await f.messages(target.conversationId)).data.messages[0].reactions[0].emoji,'👍');
  const enriched={...later,timestamp:at(900),timestampSource:'provider'};f.app.onReaction(enriched);const changes=stream.chunks.length;f.app.onReaction(enriched);
  assert.equal((await f.messages(target.conversationId)).data.messages[0].reactions[0].emoji,'❤️');assert.equal(stream.chunks.length,changes);assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM message_reaction_events').get().n,2);
  const stored=f.app.db.prepare('SELECT occurred_at,timestamp_source FROM message_reaction_events WHERE provider_id=?').get(later.providerId);assert.equal(stored.occurred_at,at(900));assert.equal(stored.timestamp_source,'provider');
  const after=await f.bootstrap();assert.deepEqual(after.operations,before.operations);assert.equal(after.conversations[0].unreadCount,before.conversations[0].unreadCount);assert.equal(after.activity.length,before.activity.length);assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM messages').get().n,1);assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM push_deliveries').get().n,0);
});

test('channel, chat and target direction remain exact and reaction access follows the current conversation assignee',async t=>{
  const f=await fixture(t),a=f.app.ingestMessage(f.event()),b=f.app.ingestMessage(f.event({channelId:f.channels.bob}));
  f.app.onReaction(f.reaction({providerId:'same-source',emoji:'❤️'}));f.app.onReaction(f.reaction({channelId:f.channels.bob,providerId:'same-source',emoji:'😂'}));
  f.app.onReaction(f.reaction({externalId:otherPeer,providerId:'wrong-chat',emoji:'😡'}));f.app.onReaction(f.reaction({providerId:'wrong-direction',targetFromMe:true,emoji:'😡'}));
  assert.equal((await f.messages(a.conversationId)).data.messages[0].reactions[0].emoji,'❤️');assert.equal((await f.messages(b.conversationId,'bob')).data.messages[0].reactions[0].emoji,'😂');assert.equal((await f.messages(a.conversationId,'bob')).status,404);
  await f.request('PATCH',`/api/conversations/${a.conversationId}/assignee`,{assigneeId:f.users.bob.id},f.cookies.master);assert.equal((await f.messages(a.conversationId)).status,404);assert.equal((await f.messages(a.conversationId,'bob')).data.messages[0].reactions[0].emoji,'❤️');
  assert.equal(f.app.db.prepare("SELECT COUNT(*) AS n FROM message_reaction_events WHERE provider_id IN ('wrong-chat','wrong-direction')").get().n,0);
});

test('group reactions keep independent participants and explicit LID aliases without substituting the CRM administrator for a device author',async t=>{
  const f=await fixture(t),target=f.app.ingestMessage(f.event({externalId:group,chatType:'group',phone:null,name:'Fixture group'}));
  f.app.onReaction(f.reaction({externalId:group,senderId:'99887766@lid',providerId:'lid-actor',emoji:'👍'}));
  f.app.onReaction(f.reaction({externalId:group,senderId:peer,senderIdAlt:'99887766@lid',providerId:'mapped-actor',emoji:'❤️',timestamp:at(200)}));
  f.app.onReaction(f.reaction({externalId:group,senderId:otherPeer,senderName:'Other participant',providerId:'other-actor',emoji:'👍'}));
  f.app.onReaction(f.reaction({externalId:group,senderId:null,senderName:null,fromMe:true,providerId:'own-device',emoji:'✅'}));
  const reactions=(await f.messages(target.conversationId)).data.messages[0].reactions;assert.equal(reactions.length,3);assert.equal(reactions.find(item=>item.senderId===peer).emoji,'❤️');assert.equal(reactions.find(item=>item.fromMe).senderName,'Número conectado');assert.doesNotMatch(JSON.stringify(reactions),/Fixture master/);
  f.app.onReaction(f.reaction({externalId:group,senderId:otherPeer,providerId:'remove-one-participant',emoji:'',timestamp:at(300)}));assert.equal((await f.messages(target.conversationId)).data.messages[0].reactions.length,2);
});

test('only an explicit alternate peer binds a LID reaction to a known PN message and malformed reaction inputs cannot create state',async t=>{
  const f=await fixture(t),target=f.app.ingestMessage(f.event());f.app.onReaction(f.reaction({externalId:'88776655@lid',providerId:'unmapped-peer',emoji:'😡'}));assert.deepEqual((await f.messages(target.conversationId)).data.messages[0].reactions,[]);
  f.app.onReaction(f.reaction({externalId:'88776655@lid',externalIdAlt:peer,providerId:'mapped-peer',emoji:'🇧🇷'}));assert.equal((await f.messages(target.conversationId)).data.messages[0].reactions[0].emoji,'🇧🇷');
  for(const patch of [{emoji:'x'.repeat(33)},{emoji:'\n'},{senderId:null},{timestamp:'not-a-date'},{externalId:'bad@g.us'},{targetFromMe:undefined}])f.app.onReaction(f.reaction({providerId:randomUUID(),...patch}));assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM message_reaction_events').get().n,1);
});

test('a replayed legacy sticker can recover from a confirmed reference without duplicating unread, activity or messages',async t=>{
  const f=await fixture(t),event=f.event({providerId:'legacy-sticker',type:'unsupported',text:'Mensagem recebida no WhatsApp. Abra no celular para visualizar.'}),message=f.app.ingestMessage(event),before=await f.bootstrap();
  assert.equal(message.mediaRetryable,false);assert.equal((await f.request('POST',`/api/messages/${message.id}/media/fetch`,{},f.cookies.alice)).status,409);
  f.references.add(`${f.channels.alice}:legacy-sticker`);const upgraded=f.app.ingestMessage({...event,type:'sticker',mediaPending:true,mediaError:'O download não terminou a tempo. Tente carregar o arquivo novamente.'});assert.equal(upgraded.type,'sticker');assert.equal(upgraded.mediaRetryable,true);assert.match(upgraded.mediaError,/download/);
  const loaded=await f.request('POST',`/api/messages/${message.id}/media/fetch`,{},f.cookies.alice);assert.equal(loaded.status,200);assert.equal(loaded.data.message.media.mimeType,'image/webp');assert.equal(loaded.data.message.mediaPending,false);assert.equal(loaded.data.message.mediaRetryable,false);assert.equal((await f.request('GET',loaded.data.message.media.url,undefined,f.cookies.alice)).status,200);
  const after=await f.bootstrap();assert.equal(after.conversations[0].unreadCount,before.conversations[0].unreadCount);assert.equal(after.activity.length,before.activity.length);assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM messages').get().n,1);await f.reopen();assert.equal((await f.messages(message.conversationId)).data.messages[0].media.mimeType,'image/webp');
});

test('view-once media stays protected across events, legacy rows, retries and restart even if a buffer or reference is offered',async t=>{
  const f=await fixture(t),event=f.event({providerId:'protected-sticker',type:'sticker',text:once,mediaViewOnce:true,mediaError:once,media:{buffer:webp,mimeType:'image/webp',fileName:'not-stored.webp'}});f.references.add(`${f.channels.alice}:protected-sticker`);const message=f.app.ingestMessage(event);
  assert.equal(message.mediaPending,false);assert.equal(message.mediaRetryable,false);assert.equal(message.media,undefined);assert.equal(f.app.db.prepare('SELECT media_view_once FROM messages WHERE id=?').get(message.id).media_view_once,1);
  assert.equal((await f.request('POST',`/api/messages/${message.id}/media/fetch`,{},f.cookies.alice)).status,409);assert.equal((await f.request('GET',`/api/messages/${message.id}/media`,undefined,f.cookies.alice)).status,404);assert.equal(f.fetches.length,0);
  f.app.db.prepare('UPDATE messages SET media_view_once=0,media_pending=1,media_error=? WHERE id=?').run('Erro genérico legado.',message.id);await f.reopen();const legacy=(await f.messages(message.conversationId)).data.messages[0];assert.equal(legacy.mediaRetryable,false);assert.equal(legacy.mediaPending,false);assert.equal(legacy.mediaError,once);assert.equal((await f.request('POST',`/api/messages/${message.id}/media/fetch`,{},f.cookies.alice)).status,409);assert.equal(f.fetches.length,0);assert.equal(f.app.db.prepare('SELECT text FROM messages WHERE id=?').get(message.id).text,once);
});
