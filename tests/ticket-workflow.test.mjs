import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openDatabase, createUser, now, transaction } from '../server/db.mjs';
import { createTicketWorkflow, initTicketWorkflow, WORKFLOW_STATUSES, WORKFLOW_PRIORITIES } from '../server/ticket-workflow.mjs';

function fixture(t,options={}){
  const db=openDatabase(':memory:');t.after(()=>db.close());let time='2026-12-28T12:00:00.000Z';
  const users={};for(const [name,role]of[['master','admin'],['otherMaster','admin'],['alice','manager'],['bob','manager'],['developer','manager'],['otherDeveloper','manager']])users[name]=createUser(db,{name,email:`${name}@workflow.test`,role,password:'Isolated-test-password-2026!'});
  const service=createTicketWorkflow({db,clock:()=>time,...options});
  function ticket(owner=users.alice,extra={}){const ticketId=randomUUID();db.prepare('INSERT INTO tickets(id,created_by_id,created_by_name,title,description,created_at,updated_at,client_request_id,request_digest,contact_id) VALUES(?,?,?,?,?,?,?,?,?,?)').run(ticketId,owner.id,owner.name,extra.title||'Chamado de teste','DESCRICAO-PRIVADA-DO-CLIENTE',time,time,randomUUID(),'test-digest',extra.contactId||null);return db.prepare('SELECT * FROM tickets WHERE id=?').get(ticketId);}
  function chat(owner=users.alice,{group=false,contactId}={}){const channelId=randomUUID(),conversationId=randomUUID(),ownContact=contactId||randomUUID();db.prepare('INSERT INTO channels(id,name,display_phone,manager_id,created_at) VALUES(?,?,?,?,?)').run(channelId,'WhatsApp de teste','5511999999999',owner.id,time);if(!contactId)db.prepare('INSERT INTO contacts(id,name,phone,external_id,chat_type,created_at) VALUES(?,?,?,?,?,?)').run(ownContact,group?'Grupo sintético':'Seller sintético',group?'':'5511999911111',group?'12000000000000000@g.us':'5511999911111@s.whatsapp.net',group?'group':'direct',time);db.prepare('INSERT INTO conversations(id,contact_id,channel_id,assignee_id) VALUES(?,?,?,?)').run(conversationId,ownContact,channelId,owner.id);return{conversationId,contactId:ownContact,channelId};}
  function message(conversation,extra={}){const messageId=randomUUID();db.prepare('INSERT INTO messages(id,conversation_id,channel_id,direction,type,text,status,created_at,media_key,media_size,media_mime,media_name,media_view_once) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(messageId,conversation.conversationId,conversation.channelId,extra.direction||'in',extra.type||'text',extra.text||'CLIENTE-PRIVADO-5511999911111','received',time,extra.mediaKey||null,extra.size||null,extra.mime||null,extra.fileName||null,extra.viewOnce?1:0);return messageId;}
  return{db,service,users,ticket,chat,message,setTime(value){time=value;}};
}
const statusError=(status,code)=>error=>error.status===status&&(!code||error.code===code);

test('workflow migration is additive, repeatable and leaves legacy rows, constraints and immutable audit intact',t=>{
  const f=fixture(t),row=f.ticket();f.db.prepare("UPDATE tickets SET status='waiting',priority='urgent' WHERE id=?").run(row.id);const before=f.db.prepare('SELECT * FROM tickets WHERE id=?').get(row.id);
  initTicketWorkflow(f.db);initTicketWorkflow(f.db);
  assert.deepEqual(f.db.prepare('SELECT * FROM tickets WHERE id=?').get(row.id),before);
  const projected=f.service.projectTicket(before);assert.equal(projected.workflowStatus,'waiting_seller');assert.equal(projected.workflowPriority,'urgent');assert.equal(projected.category,'other');assert.equal(projected.origin,null);assert.equal(projected.attachmentCount,0);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM ticket_workflow').get().n,0);
  assert.throws(()=>f.db.prepare("UPDATE tickets SET priority='critical' WHERE id=?").run(row.id),/CHECK/);
  assert.throws(()=>f.db.prepare('DELETE FROM tickets WHERE id=?').run(row.id),/cannot be deleted/);
});

test('opening from a message derives immutable context and seller under existing conversation permissions',t=>{
  const f=fixture(t),chat=f.chat(),messageId=f.message(chat),prepared=f.service.prepareCreate({messageId,workflowPriority:'critical',category:'technical',dueAt:'2026-12-29T12:00:00Z'},f.users.alice);
  assert.equal(prepared.sellerContactId,chat.contactId);assert.equal(prepared.origin.conversationId,chat.conversationId);assert.equal(prepared.origin.messageAt,'2026-12-28T12:00:00.000Z');assert.equal(prepared.origin.managerId,f.users.alice.id);assert.equal(prepared.legacyPriority,'urgent');
  assert.throws(()=>f.service.prepareCreate({messageId},f.users.bob),statusError(404));
  assert.throws(()=>f.service.prepareCreate({messageId:'not-a-message'},f.users.master),statusError(400));
  assert.throws(()=>f.service.prepareCreate({messageId:f.message(chat,{direction:'system'})},f.users.master),statusError(404));
  const row=f.ticket(f.users.alice,{contactId:prepared.sellerContactId});f.service.attachCreated(row.id,f.users.alice,prepared);f.db.prepare('UPDATE messages SET text=? WHERE id=?').run('Mensagem modificada no teste',messageId);
  const detail=f.service.projectTicket(row,{detail:true,user:f.users.alice});assert.equal(detail.origin.excerpt,'CLIENTE-PRIVADO-5511999911111');assert.equal(detail.workflowPriority,'critical');
  assert.equal('excerpt' in f.service.projectTicket(row).origin,false);assert.throws(()=>f.service.projectTicket(row,{detail:true,user:f.users.bob}),statusError(404));
});

test('group message origins use authorized canonical group linkage and never treat a group itself as a seller',t=>{
  const f=fixture(t),group=f.chat(f.users.alice,{group:true}),seller=f.chat(f.users.bob),messageId=f.message(group);
  const service=createTicketWorkflow({db:f.db,resolveMessageContext:(id,user)=>id===messageId&&user.id===f.users.alice.id?{groupId:'canonical-group',groupName:'Grupo seller',sellerContactId:seller.contactId,managerId:f.users.bob.id}:null});
  const prepared=service.prepareCreate({messageId},f.users.alice);assert.equal(prepared.sellerContactId,seller.contactId);assert.equal(prepared.origin.groupId,'canonical-group');assert.equal(prepared.origin.groupName,'Grupo seller');assert.equal(prepared.origin.managerId,f.users.bob.id);
  assert.throws(()=>service.prepareCreate({messageId},f.users.master),statusError(404));
  const withoutLink=f.service.prepareCreate({messageId},f.users.alice);assert.equal(withoutLink.sellerContactId,null);assert.equal(withoutLink.origin.groupId,'12000000000000000@g.us');
});

test('message echo reconciliation can remove a source row without deleting immutable ticket context or evidence',t=>{
  const f=fixture(t),chat=f.chat(),key='c'.repeat(64)+'.bin',messageId=f.message(chat,{type:'image',mediaKey:key,size:321,mime:'image/webp',fileName:'evidencia.webp'}),prepared=f.service.prepareCreate({messageId},f.users.alice),row=f.ticket();f.service.attachCreated(row.id,f.users.alice,prepared);const evidence=f.service.addAttachment(row.id,f.users.alice,{media:{key,fileName:'evidencia.webp',mimeType:'image/webp',size:321},sourceMessageId:messageId,clientRequestId:randomUUID()});
  f.db.prepare('DELETE FROM messages WHERE id=?').run(messageId);const context=f.service.projectTicket(row,{detail:true,user:f.users.alice});assert.equal(context.origin.messageId,messageId);assert.equal(context.origin.excerpt,'CLIENTE-PRIVADO-5511999911111');assert.equal(context.attachments.length,1);assert.equal(f.service.attachment(row.id,evidence.attachment.id,f.users.alice).media_key,key);
});

test('all canonical steps and priorities preserve legacy storage and record resolution and reopening once',t=>{
  const f=fixture(t),row=f.ticket();f.service.attachCreated(row.id,f.users.alice,f.service.prepareCreate({},f.users.alice));
  for(const priority of Object.keys(WORKFLOW_PRIORITIES)){const result=f.service.update(row.id,f.users.master,{workflowPriority:priority});assert.equal(result.workflowPriority,priority);assert.ok(['normal','high','urgent'].includes(f.db.prepare('SELECT priority FROM tickets WHERE id=?').get(row.id).priority));}
  for(const stage of Object.keys(WORKFLOW_STATUSES)){const result=f.service.update(row.id,f.users.master,{workflowStatus:stage,...(['resolved','closed'].includes(stage)?{resolution:'Correção demonstrada na base isolada.'}:{})});assert.equal(result.workflowStatus,stage);assert.ok(['open','in_progress','waiting','resolved'].includes(f.db.prepare('SELECT status FROM tickets WHERE id=?').get(row.id).status));}
  assert.equal(f.service.update(row.id,f.users.master,{workflowStatus:'open'}).reopenedCount,1);
  const before=f.db.prepare('SELECT COUNT(*) AS n FROM ticket_events').get().n;assert.equal(f.service.update(row.id,f.users.master,{workflowStatus:'open'}).changed,false);assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM ticket_events').get().n,before);
  assert.throws(()=>f.service.update(row.id,f.users.alice,{workflowStatus:'triage'}),statusError(403));assert.throws(()=>f.service.update(row.id,f.users.master,{workflowStatus:'deleted'}),statusError(400));assert.throws(()=>f.service.update(row.id,f.users.master,{workflowStatus:'resolved'}),statusError(400,'TICKET_RESOLUTION_REQUIRED'));
});

test('legacy updates synchronize canonical metadata and preserve manager comment reopening counters',t=>{
  const f=fixture(t),row=f.ticket();f.service.attachCreated(row.id,f.users.alice,f.service.prepareCreate({workflowPriority:'critical'},f.users.alice));f.service.update(row.id,f.users.master,{workflowStatus:'closed',resolution:'Primeira conclusão.'});const before=f.db.prepare('SELECT * FROM tickets WHERE id=?').get(row.id);
  f.db.prepare("UPDATE tickets SET status='open',resolution=NULL,resolved_at=NULL WHERE id=?").run(row.id);f.service.syncLegacy(row.id,f.users.alice,{before});assert.equal(f.service.projectTicket(row).workflowStatus,'open');assert.equal(f.service.projectTicket(row).reopenedCount,1);assert.equal(f.service.projectTicket(row).workflowPriority,'critical');
  const current=f.db.prepare('SELECT * FROM tickets WHERE id=?').get(row.id);f.db.prepare("UPDATE tickets SET status='waiting',priority='high' WHERE id=?").run(row.id);f.service.syncLegacy(row.id,f.users.master,{before:current});assert.equal(f.service.projectTicket(row).workflowStatus,'waiting_seller');assert.equal(f.service.projectTicket(row).workflowPriority,'high');
});

test('workflow changes and evidence insertion roll back when immutable audit cannot be written',t=>{
  const f=fixture(t),row=f.ticket();f.db.exec("CREATE TRIGGER synthetic_workflow_audit_failure BEFORE INSERT ON ticket_events BEGIN SELECT RAISE(ABORT,'test audit unavailable'); END");
  assert.throws(()=>f.service.update(row.id,f.users.master,{workflowStatus:'triage',workflowPriority:'critical'}),/audit unavailable/);assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM ticket_workflow').get().n,0);assert.equal(f.db.prepare('SELECT status FROM tickets WHERE id=?').get(row.id).status,'open');
  assert.throws(()=>f.service.addAttachment(row.id,f.users.alice,{media:{key:'a'.repeat(64)+'.bin',fileName:'evidencia.pdf',mimeType:'application/pdf',size:100},clientRequestId:randomUUID()}),/audit unavailable/);assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM ticket_attachments').get().n,0);
});

test('ticket evidence is private, immutable, idempotent and rejects view-once source copies',t=>{
  const f=fixture(t),row=f.ticket(),media={key:'b'.repeat(64)+'.bin',fileName:'evidencia.pdf',mimeType:'application/pdf',size:120},input={media,caption:'Evidência de teste',clientRequestId:randomUUID()};
  const created=f.service.addAttachment(row.id,f.users.alice,input);assert.equal(created.created,true);assert.equal(created.attachment.fileName,'evidencia.pdf');assert.equal('media_key' in created.attachment,false);assert.match(created.attachment.url,/^\/api\/tickets\//);
  assert.equal(f.service.addAttachment(row.id,f.users.alice,input).created,false);assert.equal(f.service.listAttachments(row.id,f.users.alice).length,1);assert.throws(()=>f.service.addAttachment(row.id,f.users.alice,{...input,caption:'Outro conteúdo'}),statusError(409));assert.throws(()=>f.service.attachment(row.id,created.attachment.id,f.users.bob),statusError(404));
  assert.equal(f.service.attachment(row.id,created.attachment.id,f.users.master).media_key,media.key);assert.throws(()=>f.db.prepare('UPDATE ticket_attachments SET caption=?').run('Apagar prova'),/immutable/);
  const chat=f.chat(),source=f.message(chat,{type:'image',mediaKey:media.key,viewOnce:true});assert.throws(()=>f.service.addAttachment(row.id,f.users.alice,{...input,clientRequestId:randomUUID(),sourceMessageId:source}),statusError(400));
  assert.throws(()=>f.service.addAttachment(row.id,f.users.alice,{...input,media:{...media,fileName:'bad\r\nX-Test:1'}}),statusError(400));assert.throws(()=>f.service.addAttachment(row.id,f.users.alice,{...input,media:{...media,mimeType:'application/pdf\r\n'}}),statusError(400));
});

test('developer capability requires explicit master action, rejects operational managers and revokes paused accounts safely',t=>{
  const f=fixture(t);assert.equal(f.service.enrichUser(null),null);assert.equal(f.service.enrichUser(f.users.developer).developerOnly,false);assert.throws(()=>f.service.setDeveloper(f.users.alice,f.users.developer.id,true),statusError(403));assert.throws(()=>f.service.setDeveloper(f.users.master,f.users.master.id,true),statusError(400));
  f.chat(f.users.alice);assert.throws(()=>f.service.setDeveloper(f.users.master,f.users.alice.id,true),statusError(409,'DEVELOPER_OPERATIONAL_WORK'));
  const enabled=f.service.setDeveloper(f.users.master,f.users.developer.id,true);assert.equal(enabled.changed,true);assert.equal(enabled.user.developer,true);assert.equal(enabled.user.developerOnly,true);assert.deepEqual(enabled.user.capabilities,['developer']);assert.doesNotMatch(JSON.stringify(enabled),/password_hash|scrypt:/);assert.doesNotMatch(JSON.stringify(f.service.enrichUser(f.db.prepare('SELECT * FROM users WHERE id=?').get(f.users.developer.id))),/password_hash|scrypt:/);assert.equal(f.service.setDeveloper(f.users.master,f.users.developer.id,true).changed,false);assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM development_access_events').get().n,1);
  assert.deepEqual(f.service.listDeveloperUsers(f.users.master).map(user=>user.id),[f.users.developer.id]);f.db.prepare('UPDATE users SET active=0 WHERE id=?').run(f.users.developer.id);assert.equal(f.service.setDeveloper(f.users.master,f.users.developer.id,false).changed,true);assert.equal(f.service.isDeveloper(f.users.developer),false);assert.throws(()=>f.db.prepare('DELETE FROM development_access_events').run(),/immutable/);
});

test('development board exposes only explicitly authorized technical content to the assigned developer',t=>{
  const f=fixture(t);for(const target of[f.users.developer,f.users.otherDeveloper])f.service.setDeveloper(f.users.master,target.id,true);
  const seller=f.chat(),a=f.ticket(f.users.alice,{contactId:seller.contactId}),b=f.ticket(f.users.bob,{contactId:seller.contactId}),c=f.ticket(f.users.alice),body={title:'Falha no ambiente de teste',technicalSummary:'RESUMO-TECNICO-SELECIONADO',severity:'critical',stage:'backlog',assignedToId:f.users.developer.id,ticketIds:[a.id,b.id,c.id,a.id],clientRequestId:randomUUID()};
  const created=f.service.createIssue(f.users.master,body),issueId=created.issue.id;assert.equal(created.created,true);assert.equal(created.issue.ticketCount,3);assert.equal(created.issue.affectedSellerCount,1);assert.equal(created.issue.recurrenceCount,2);assert.equal(f.service.createIssue(f.users.master,body).created,false);
  const technical=f.service.issueDetail(issueId,f.users.developer);assert.equal(technical.issue.technicalSummary,'RESUMO-TECNICO-SELECIONADO');assert.equal('ticketIds' in technical.issue,false);assert.doesNotMatch(JSON.stringify(technical),/DESCRICAO-PRIVADA|5511999911111|CLIENTE-PRIVADO|contactId|origin|sellerName|conversationId/);assert.equal(f.service.listIssues(f.users.developer).developers.length,0);assert.equal(f.service.listIssues(f.users.otherDeveloper).issues.length,0);
  assert.throws(()=>f.service.issueDetail(issueId,f.users.otherDeveloper),statusError(404));assert.throws(()=>f.service.listIssues(f.users.alice),statusError(403));assert.throws(()=>f.service.projectTicket(a,{detail:true,user:f.users.developer}),statusError(404));assert.throws(()=>f.service.prepareCreate({},f.users.developer),statusError(403));
  assert.throws(()=>f.service.updateIssue(issueId,f.users.developer,{severity:'low'}),statusError(400));assert.throws(()=>f.service.updateIssue(issueId,f.users.developer,{stage:'done'}),statusError(403));
  const changed=f.service.updateIssue(issueId,f.users.developer,{stage:'analysis',version:created.issue.version});assert.equal(changed.issue.stage,'analysis');assert.throws(()=>f.service.updateIssue(issueId,f.users.master,{stage:'testing',version:created.issue.version}),statusError(409));
  f.service.updateIssue(issueId,f.users.master,{stage:'done'});assert.equal(f.service.issueDetail(issueId,f.users.developer).issue.stage,'done');assert.throws(()=>f.service.updateIssue(issueId,f.users.developer,{stage:'analysis'}),statusError(409,'DEVELOPMENT_FINISHED'));
});

test('granting developer access rejects substitute group responsibility and enabled external integration scopes',t=>{
  const f=fixture(t);f.db.exec('CREATE TABLE managed_groups(id TEXT PRIMARY KEY,manager_id TEXT,substitute_id TEXT); CREATE TABLE integrations(id TEXT PRIMARY KEY,manager_id TEXT,enabled INTEGER NOT NULL)');const group=randomUUID(),integration=randomUUID();f.db.prepare('INSERT INTO managed_groups VALUES(?,?,?)').run(group,f.users.alice.id,f.users.developer.id);assert.throws(()=>f.service.setDeveloper(f.users.master,f.users.developer.id,true),statusError(409,'DEVELOPER_OPERATIONAL_WORK'));f.db.prepare('UPDATE managed_groups SET substitute_id=NULL WHERE id=?').run(group);f.db.prepare('INSERT INTO integrations VALUES(?,?,1)').run(integration,f.users.developer.id);assert.throws(()=>f.service.setDeveloper(f.users.master,f.users.developer.id,true),statusError(409,'DEVELOPER_OPERATIONAL_WORK'));f.db.prepare('UPDATE integrations SET enabled=0 WHERE id=?').run(integration);assert.equal(f.service.setDeveloper(f.users.master,f.users.developer.id,true).user.developerOnly,true);
});

test('technical comments, links and reassignment are audited and idempotent without leaking ticket contents',t=>{
  const f=fixture(t);for(const target of[f.users.developer,f.users.otherDeveloper])f.service.setDeveloper(f.users.master,target.id,true);const a=f.ticket(),b=f.ticket(f.users.bob),created=f.service.createIssue(f.users.master,{title:'Problema teste',technicalSummary:'Conteúdo técnico aprovado',assignedToId:f.users.developer.id,ticketIds:[a.id],clientRequestId:randomUUID()}),id=created.issue.id;
  const comment={text:'Análise técnica de teste.',clientRequestId:randomUUID()},first=f.service.commentIssue(id,f.users.developer,comment);assert.equal(first.created,true);assert.equal(f.service.commentIssue(id,f.users.developer,comment).created,false);assert.throws(()=>f.service.commentIssue(id,f.users.developer,{...comment,text:'Outro conteúdo'}),statusError(409));assert.throws(()=>f.service.linkTicket(id,b.id,f.users.developer),statusError(403));
  assert.equal(f.service.linkTicket(id,b.id,f.users.master).changed,true);assert.equal(f.service.linkTicket(id,b.id,f.users.master).changed,false);assert.equal(f.service.issueDetail(id,f.users.developer).issue.ticketCount,2);assert.equal(f.service.linkTicket(id,b.id,f.users.master,{remove:true}).changed,true);assert.equal(f.service.linkTicket(id,b.id,f.users.master,{remove:true}).changed,false);
  f.service.updateIssue(id,f.users.master,{assignedToId:f.users.otherDeveloper.id});assert.throws(()=>f.service.issueDetail(id,f.users.developer),statusError(404));assert.equal(f.service.listIssues(f.users.otherDeveloper).issues.length,1);assert.doesNotMatch(JSON.stringify(f.service.issueDetail(id,f.users.otherDeveloper)),/DESCRICAO-PRIVADA/);assert.throws(()=>f.db.prepare('DELETE FROM development_issue_events').run(),/immutable/);
});

test('issue creation and capability changes roll back atomically if an audit insert fails',t=>{
  const f=fixture(t);f.db.exec("CREATE TRIGGER synthetic_access_failure BEFORE INSERT ON development_access_events BEGIN SELECT RAISE(ABORT,'access audit unavailable'); END");assert.throws(()=>f.service.setDeveloper(f.users.master,f.users.developer.id,true),/audit unavailable/);assert.equal(f.service.isDeveloper(f.users.developer),false);f.db.exec('DROP TRIGGER synthetic_access_failure');
  f.service.setDeveloper(f.users.master,f.users.developer.id,true);const row=f.ticket();f.db.exec("CREATE TRIGGER synthetic_development_failure BEFORE INSERT ON development_issue_events BEGIN SELECT RAISE(ABORT,'issue audit unavailable'); END");assert.throws(()=>f.service.createIssue(f.users.master,{title:'Falha atômica',technicalSummary:'Somente teste',assignedToId:f.users.developer.id,ticketIds:[row.id],clientRequestId:randomUUID()}),/audit unavailable/);assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM development_issues').get().n,0);assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM development_issue_tickets').get().n,0);
});
