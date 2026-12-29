import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { mkdtempSync,rmSync,readdirSync,existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createApp } from '../server/app.mjs';
import { createUser } from '../server/db.mjs';

async function fixture(t){
  const directory=mkdtempSync(join(tmpdir(),'crm-evidence-preflight-')),mediaDirectory=join(directory,'media'),origin='https://evidence.example.test',password='Evidence-test-password-2026!',app=createApp({dbPath:join(directory,'crm.sqlite'),origin,env:{CRM_PUSH_ENABLED:'false',CRM_MEDIA_DIR:mediaDirectory,CRM_MEDIA_QUOTA_BYTES:'2048'}});t.after(async()=>{await app.close();rmSync(directory,{recursive:true,force:true});});
  async function request(method,path,body,cookie){const req=Readable.from(body===undefined?[]:[Buffer.from(JSON.stringify(body))]);Object.assign(req,{method,url:path,headers:{...(body===undefined?{}:{origin,'content-type':'application/json'}),...(cookie?{cookie}:{})},socket:{remoteAddress:'192.0.2.70'}});const headers=new Headers(),chunks=[];let status;const res={headersSent:false,setHeader(k,v){headers.set(k,v);},writeHead(s,h={}){status=s;Object.entries(h).forEach(([k,v])=>headers.set(k,v));this.headersSent=true;},write(value){chunks.push(Buffer.from(value));return true;},end(value){if(value!==undefined)chunks.push(Buffer.from(value));}};await app.handler(req,res);const bytes=Buffer.concat(chunks);return{status,data:bytes.length?JSON.parse(bytes):null,cookie:headers.get('set-cookie')?.split(';')[0]};}
  const users={},cookies={};for(const[name,role]of[['master','admin'],['alice','manager'],['bob','manager']]){users[name]=createUser(app.db,{name,email:`${name}@evidence.test`,role,password});cookies[name]=(await request('POST','/api/auth/login',{email:users[name].email,password})).cookie;}
  const response=await request('POST','/api/tickets',{title:'Evidência de teste',description:'Fluxo privado de teste',clientRequestId:randomUUID()},cookies.alice);assert.equal(response.status,201);const ticketId=response.data.ticket.id;
  return{app,users,cookies,request,ticketId,files:()=>existsSync(mediaDirectory)?readdirSync(mediaDirectory):[],input:(fill=1)=>({fileName:'evidencia.pdf',mimeType:'application/pdf',type:'document',data:Buffer.alloc(700,fill).toString('base64'),clientRequestId:randomUUID(),caption:'Evidência autorizada'})};
}

test('evidence validates identity, caption, request shape and ticket ACL before persisting any file',async t=>{
  const f=await fixture(t),url=`/api/tickets/${f.ticketId}/attachments`;
  for(const change of[{clientRequestId:'invalid'},{caption:'x'.repeat(1001)},{unexpectedField:true},{sourceMessageId:randomUUID()}]){const result=await f.request('POST',url,{...f.input(),...change},f.cookies.alice);assert.equal(result.status,400);assert.deepEqual(f.files(),[]);}
  assert.equal((await f.request('POST',url,f.input(),f.cookies.bob)).status,404);assert.equal((await f.request('POST',url,f.input())).status,401);assert.deepEqual(f.files(),[]);assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM ticket_attachments').get().n,0);
});

test('evidence retries and idempotency conflicts cannot consume quota with orphan files or duplicate audit',async t=>{
  const f=await fixture(t),url=`/api/tickets/${f.ticketId}/attachments`,body=f.input(),created=await f.request('POST',url,body,f.cookies.alice);assert.equal(created.status,201);assert.equal(f.files().length,1);const audit=f.app.db.prepare('SELECT COUNT(*) AS n FROM ticket_events').get().n;
  const retry=await f.request('POST',url,body,f.cookies.alice);assert.equal(retry.status,200);assert.equal(retry.data.attachment.id,created.data.attachment.id);
  for(const fill of[2,3,4,5]){const result=await f.request('POST',url,{...body,data:f.input(fill).data},f.cookies.alice);assert.equal(result.status,409);assert.equal(f.files().length,1);}
  assert.equal((await f.request('POST',url,{...body,caption:'Outro conteúdo'},f.cookies.alice)).status,409);assert.equal(f.files().length,1);assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM ticket_events').get().n,audit);
  const next=await f.request('POST',url,f.input(7),f.cookies.alice);assert.equal(next.status,201);assert.equal(f.files().length,2);assert.equal((await f.request('POST',url,f.input(8),f.cookies.alice)).status,507);assert.equal(f.files().length,2);assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM ticket_attachments').get().n,2);
});

test('source evidence retries preserve the immutable attachment after message echo reconciliation',async t=>{
  const f=await fixture(t),url=`/api/tickets/${f.ticketId}/attachments`,upload=await f.request('POST',url,f.input(),f.cookies.alice),stored=f.app.db.prepare('SELECT * FROM ticket_attachments WHERE id=?').get(upload.data.attachment.id),channelId=randomUUID(),contactId=randomUUID(),conversationId=randomUUID(),messageId=randomUUID(),at=new Date().toISOString();
  f.app.db.prepare('INSERT INTO channels(id,name,display_phone,manager_id,created_at) VALUES(?,?,?,?,?)').run(channelId,'Canal de teste','5511999990000',f.users.alice.id,at);f.app.db.prepare('INSERT INTO contacts(id,name,phone,chat_type,created_at) VALUES(?,?,?,?,?)').run(contactId,'Contato de teste','5511888880000','direct',at);f.app.db.prepare('INSERT INTO conversations(id,contact_id,channel_id,assignee_id) VALUES(?,?,?,?)').run(conversationId,contactId,channelId,f.users.alice.id);f.app.db.prepare('INSERT INTO messages(id,conversation_id,channel_id,direction,type,text,status,created_at,media_key,media_size,media_name,media_mime) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(messageId,conversationId,channelId,'in','document','Mídia recebida.','received',at,stored.media_key,stored.media_size,stored.file_name,stored.mime_type);
  const body={sourceMessageId:messageId,clientRequestId:randomUUID(),caption:'Fonte autorizada'},created=await f.request('POST',url,body,f.cookies.alice);assert.equal(created.status,201);assert.equal(f.files().length,1);f.app.db.prepare('DELETE FROM messages WHERE id=?').run(messageId);const retry=await f.request('POST',url,body,f.cookies.alice);assert.equal(retry.status,200);assert.equal(retry.data.attachment.id,created.data.attachment.id);assert.equal((await f.request('POST',url,{...body,sourceMessageId:randomUUID()},f.cookies.alice)).status,409);assert.equal(f.files().length,1);assert.equal((await f.request('GET',created.data.attachment.url,undefined,f.cookies.bob)).status,404);
});

test('evidence audit failure occurs before writing bytes and a storage quota failure rolls back the attachment row',async t=>{
  const f=await fixture(t),url=`/api/tickets/${f.ticketId}/attachments`;f.app.db.exec("CREATE TRIGGER synthetic_evidence_audit_failure BEFORE INSERT ON ticket_events BEGIN SELECT RAISE(ABORT,'evidence audit unavailable'); END");const failed=await f.request('POST',url,f.input(),f.cookies.alice);assert.equal(failed.status,500);assert.deepEqual(f.files(),[]);assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM ticket_attachments').get().n,0);f.app.db.exec('DROP TRIGGER synthetic_evidence_audit_failure');assert.equal((await f.request('POST',url,f.input(),f.cookies.alice)).status,201);
});
