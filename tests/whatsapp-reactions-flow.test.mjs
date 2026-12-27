import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createServer} from 'node:http';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import {randomUUID} from 'node:crypto';
import {createWhatsappWeb} from '../server/whatsapp-web.mjs';
import {createApp} from '../server/app.mjs';
import {createUser} from '../server/db.mjs';

async function until(check){for(let n=0;n<200;n++){if(await check())return;await new Promise(resolve=>setTimeout(resolve,5));}assert.fail('The local WhatsApp flow did not settle');}

test('provider sticker wrappers and reaction events reach authenticated HTTP without creating reaction messages or changing attendance',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'crm-reactions-flow-'));
  const staticSticker=await readFile(new URL('./fixtures/received-sticker.webp',import.meta.url));
  const animatedSticker=await readFile(new URL('./fixtures/received-animated-sticker.webp',import.meta.url));
  const sockets=[];
  const runtime={
    async useSqliteAuthState({dbPath}){await writeFile(dbPath,'synthetic credentials only');return{state:{creds:{registered:true},keys:{}},async saveCreds(){},close(){}};},
    makeCacheableSignalKeyStore:keys=>keys,normalizeMessageContent:message=>message,
    toDataURL:async()=> 'data:image/png;base64,c3ludGhldGlj',
    makeWASocket(){const socket={ev:new EventEmitter(),user:{id:'5511777777777:2@s.whatsapp.net',name:'Número de teste'},connect(){return new Promise(resolve=>{socket.ready=resolve;});},async destroy(){socket.ready?.();},async disconnect(){},async downloadMediaMessage(message){return Readable.from([message.key.id==='animated'?animatedSticker:staticSticker]);}};sockets.push(socket);return socket;}
  };
  const adapter=createWhatsappWeb({authDir:join(directory,'whatsapp'),runtime});
  let app,server;
  t.after(async()=>{app?.closeEventStreams();if(server)await new Promise(resolve=>server.close(resolve));await app?.close();await rm(directory,{recursive:true,force:true});});
  server=createServer((req,res)=>app.handler(req,res));await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin=`http://127.0.0.1:${server.address().port}`;
  app=createApp({dbPath:join(directory,'crm.sqlite'),origin,env:{CRM_PUSH_ENABLED:'false'},whatsapp:adapter});
  const manager=createUser(app.db,{name:'Gerente de teste',email:'reaction-flow@local.test',password:'Reaction-flow-fixture-2026!'}),channelId=randomUUID();
  app.db.prepare('INSERT INTO channels(id,name,display_phone,manager_id,created_at) VALUES(?,?,?,?,?)').run(channelId,'Canal de teste','5511777777777',manager.id,new Date().toISOString());
  await adapter.connect(channelId);const socket=sockets[0];socket.ev.emit('connection.update',{connection:'open'});socket.ready?.();await until(()=>adapter.getStatus(channelId).status==='connected');
  const peer='5511888888888@s.whatsapp.net',stamp=1700000000;
  for(const [id,message]of [['text',{conversation:'Mensagem alvo'}],['static',{lottieStickerMessage:{message:{stickerMessage:{mimetype:'image/webp',fileLength:staticSticker.length}}}}],['animated',{stickerMessage:{mimetype:'image/webp',isAnimated:true,fileLength:animatedSticker.length}}]])socket.ev.emit('messages.upsert',{type:'notify',messages:[{key:{remoteJid:peer,id,fromMe:false},pushName:'Contato de teste',messageTimestamp:stamp,message}]});
  await until(()=>app.db.prepare('SELECT COUNT(*) AS n FROM messages').get().n===3);
  const login=await fetch(origin+'/api/auth/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({email:manager.email,password:'Reaction-flow-fixture-2026!'})});assert.equal(login.status,200);
  const cookie=login.headers.get('set-cookie').split(';')[0],get=async path=>fetch(origin+path,{headers:{Cookie:cookie}});
  const conversation=app.db.prepare('SELECT * FROM conversations').get(),rows=async()=>((await (await get(`/api/conversations/${conversation.id}/messages`)).json()).messages);
  const initial=await rows();assert.deepEqual(initial.map(message=>message.type).sort(),['sticker','sticker','text']);
  for(const id of ['static','animated']){const record=app.db.prepare('SELECT id FROM messages WHERE provider_id=?').get(id),dto=initial.find(message=>message.id===record.id);assert.ok(dto.media?.url);const response=await get(dto.media.url);assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'image/webp');assert.deepEqual(Buffer.from(await response.arrayBuffer()),id==='animated'?animatedSticker:staticSticker);assert.equal((await fetch(origin+dto.media.url)).status,401);}
  const target=initial.find(message=>message.type==='text'),before={...app.db.prepare('SELECT * FROM conversations WHERE id=?').get(conversation.id)},activity=app.db.prepare('SELECT COUNT(*) AS n FROM activity').get().n;
  const react=(id,text,ms)=>socket.ev.emit('messages.reaction',[{key:{remoteJid:peer,id:'text',fromMe:false},reaction:{key:{remoteJid:peer,id,fromMe:false},text,senderTimestampMs:ms}}]);
  react('reaction-one','👍',1700000001000);await until(async()=> (await rows()).find(message=>message.id===target.id).reactions?.some(reaction=>reaction.emoji==='👍'));
  react('reaction-two','❤️',1700000002000);await until(async()=> (await rows()).find(message=>message.id===target.id).reactions?.some(reaction=>reaction.emoji==='❤️'));
  react('reaction-one','👍',1700000001000);react('reaction-three','',1700000003000);await until(async()=> (await rows()).find(message=>message.id===target.id).reactions?.length===0);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM messages').get().n,3);assert.deepEqual({...app.db.prepare('SELECT * FROM conversations WHERE id=?').get(conversation.id)},before);assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM activity').get().n,activity);
  assert.equal((await rows()).some(message=>message.type==='unsupported'),false);
});
