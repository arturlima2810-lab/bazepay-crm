import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openDatabase, createUser, transaction } from '../server/db.mjs';
import { createOperationalCenter } from '../server/operational-center.mjs';
import { createTicketWorkflow } from '../server/ticket-workflow.mjs';
import { initGroupOperations,setGroupPolicy,observeGroupConversation,observeGroupMessage,updateManagedGroup,getGroupOperationsSnapshot } from '../server/group-operations.mjs';

const errorStatus=status=>error=>error.status===status;
function fixture(t){
  const db=openDatabase(':memory:');t.after(()=>db.close());let time='2026-12-28T12:00:00.000Z',notifications=0;
  const users={};for(const[name,role]of[['master','admin'],['otherMaster','admin'],['alice','manager'],['bob','manager'],['substitute','manager'],['developer','manager']])users[name]=createUser(db,{name,email:`${name}@center.test`,role,password:'Center-test-only-password-2026!'});
  const workflow=createTicketWorkflow({db,clock:()=>time}),states=[];initGroupOperations(db,{at:time});setGroupPolicy(db,users.master,{configured:true,timeZone:'UTC',weekdays:[1,2,3,4,5],startTime:'09:00',endTime:'18:00',teamIds:['5511999999000@s.whatsapp.net']},{at:time});
  const center=createOperationalCenter({db,getGroups:(user,options)=>getGroupOperationsSnapshot(db,user,options),channels:()=>states,ticketProjection:row=>workflow.projectTicket(row),clock:()=>time,notify:()=>notifications++});center.setDevelopmentIssues(()=>workflow.listIssues(users.master).issues);
  function contact(name='Seller sintético'){const id=randomUUID();db.prepare('INSERT INTO contacts(id,name,phone,chat_type,created_at) VALUES(?,?,?,?,?)').run(id,name,'5511888888000','direct',time);return id;}
  function channel(owner=users.alice){const id=randomUUID();db.prepare('INSERT INTO channels(id,name,display_phone,manager_id,created_at) VALUES(?,?,?,?,?)').run(id,'Número de teste','5511999999000',owner.id,time);states.push({id,name:'Número de teste',managerId:owner.id,status:'connected',history:{status:'complete',groupDiscovery:'complete'}});return id;}
  function direct(owner=users.alice,sellerId=contact()){const id=randomUUID(),channelId=channel(owner);db.prepare('INSERT INTO conversations(id,contact_id,channel_id,assignee_id) VALUES(?,?,?,?)').run(id,sellerId,channelId,owner.id);return{id,sellerId,channelId};}
  function group(owner=users.alice,{sellerId=contact(),kind='seller',substituteId=null,managerId=owner.id}={}){const id=randomUUID(),contactId=randomUUID(),channelId=channel(owner),jid=`${Date.now()}${states.length}@g.us`;db.prepare('INSERT INTO contacts(id,name,phone,chat_type,external_id,created_at) VALUES(?,?,?,?,?,?)').run(contactId,'Grupo de teste','','group',jid,time);db.prepare('INSERT INTO conversations(id,contact_id,channel_id,assignee_id) VALUES(?,?,?,?)').run(id,contactId,channelId,owner.id);const groupId=observeGroupConversation(db,id,{at:time});updateManagedGroup(db,users.master,groupId,{kind,managerId,substituteId,...(kind==='seller'?{sellerContactId:sellerId}:{})},{at:time});return{id,contactId,sellerId,channelId,groupId};}
  function message(g,{direction='in',createdAt=time,text='Fonte privada da conversa'}={}){const id=randomUUID();db.prepare('INSERT INTO messages(id,conversation_id,channel_id,direction,type,text,status,created_at,provider_id,sender_id,sender_name) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(id,g.id,g.channelId,direction,'text',text,direction==='in'?'received':'sent',createdAt,randomUUID(),direction==='in'?'5511888888000@s.whatsapp.net':'5511999999000@s.whatsapp.net',direction==='in'?'Seller':'Equipe');observeGroupMessage(db,id,{at:time,channelStates:states});return id;}
  function task(owner=users.alice,title='Tarefa de teste'){const id=randomUUID();db.prepare('INSERT INTO tasks VALUES(?,?,?,?,NULL,?)').run(id,owner.id,title,'2026-12-29T15:00:00Z',time);return id;}
  function ticket(owner=users.alice,{sellerId=null,groupId=null,priority='normal',dueAt=null}={}){const id=randomUUID();db.prepare('INSERT INTO tickets(id,created_by_id,created_by_name,title,description,contact_id,created_at,updated_at,client_request_id,request_digest) VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,owner.id,owner.name,'CHAMADO-PRIVADO-'+owner.name,'Descrição privada',sellerId,time,time,randomUUID(),'fixture');const prepared=workflow.prepareCreate({workflowPriority:priority,dueAt},owner);if(groupId)prepared.origin={messageId:null,conversationId:null,groupId,groupName:'Grupo de teste',managerId:owner.id,messageAt:time,messageType:'text',excerpt:'Mensagem privada'};workflow.attachCreated(id,owner,prepared);return id;}
  return{db,users,workflow,center,states,contact,direct,group,message,task,ticket,setTime(value){time=value;},get notifications(){return notifications;}};
}

test('center preserves actual actors and denies forged roles, inactive accounts and developer profiles',t=>{
  const f=fixture(t);f.group();assert.throws(()=>f.center.setPolicy({...f.users.alice,role:'admin'},{reportEnabled:false}),errorStatus(403));assert.throws(()=>f.center.reports({...f.users.alice,role:'admin'}),errorStatus(403));assert.throws(()=>f.center.snapshot({id:'system',role:'admin'}),errorStatus(403));
  f.workflow.setDeveloper(f.users.master,f.users.developer.id,true);assert.throws(()=>f.center.snapshot(f.users.developer),errorStatus(403));f.db.prepare('UPDATE users SET active=0 WHERE id=?').run(f.users.alice.id);assert.throws(()=>f.center.snapshot(f.users.alice),errorStatus(403));
});

test('a substitute without source access cannot open seller details, notes, tasks or raw history',t=>{
  const f=fixture(t),g=f.group(f.users.alice,{substituteId:f.users.substitute.id});f.message(g);const snapshot=f.center.snapshot(f.users.substitute);assert.equal(snapshot.groups.length,1);assert.equal(snapshot.groups[0].limitedAccess,true);assert.deepEqual(snapshot.groups[0].conversationIds,[]);assert.equal(snapshot.monitoring[0].lastRelevantMessage,null);
  assert.throws(()=>f.center.seller(f.users.substitute,g.sellerId),errorStatus(404));assert.throws(()=>f.center.note(f.users.substitute,g.sellerId,{text:'Tentativa sem acesso',clientRequestId:randomUUID()}),errorStatus(404));assert.throws(()=>f.center.seller(f.users.bob,g.sellerId),errorStatus(404));
});

test('seller history contains only authorized conversations, own notes, own tickets and own tasks for managers',t=>{
  const f=fixture(t),sellerId=f.contact(),a=f.direct(f.users.alice,sellerId),b=f.direct(f.users.bob,sellerId),g=f.group(f.users.alice,{sellerId});f.message(g);
  for(const[conv,owner,description]of[[a,f.users.alice,'ATIVIDADE-ALICE'],[b,f.users.bob,'ATIVIDADE-BOB']])f.db.prepare('INSERT INTO activity VALUES(?,?,?,?,?,?,?)').run(randomUUID(),owner.id,conv.id,owner.id,'message_received',description,'2026-12-28T12:00:00Z');
  f.center.note(f.users.alice,sellerId,{text:'NOTA-ALICE',clientRequestId:randomUUID()});f.center.note(f.users.bob,sellerId,{text:'NOTA-BOB',clientRequestId:randomUUID()});f.center.note(f.users.master,sellerId,{text:'NOTA-MASTER',clientRequestId:randomUUID()});
  const taskA=f.task(f.users.alice,'TAREFA-ALICE'),taskB=f.task(f.users.bob,'TAREFA-BOB');f.center.linkTask(taskA,sellerId,f.users.alice);f.center.linkTask(taskB,sellerId,f.users.bob);f.ticket(f.users.alice,{sellerId});f.ticket(f.users.bob,{sellerId});
  const own=f.center.seller(f.users.alice,sellerId);assert.equal(own.notes.length,1);assert.equal(own.tasks.length,1);assert.equal(own.tickets.length,1);assert.deepEqual(own.conversations.map(c=>c.id),[a.id]);assert.doesNotMatch(JSON.stringify(own),/NOTA-BOB|NOTA-MASTER|TAREFA-BOB|CHAMADO-PRIVADO-bob|ATIVIDADE-BOB/);assert.match(JSON.stringify(own),/NOTA-ALICE|TAREFA-ALICE/);
  const all=f.center.seller(f.users.master,sellerId);assert.equal(all.notes.length,3);assert.equal(all.tasks.length,2);assert.equal(all.tickets.length,2);assert.equal(all.conversations.length,2);
});

test('task links enforce ownership and seller access, remain idempotent and work inside a caller transaction',t=>{
  const f=fixture(t),a=f.direct(),other=f.direct(f.users.bob),task=f.task(),foreign=f.task(f.users.bob);
  assert.throws(()=>f.center.linkTask(foreign,a.sellerId,f.users.alice),errorStatus(404));assert.throws(()=>f.center.linkTask(task,other.sellerId,f.users.alice),errorStatus(404));assert.throws(()=>f.center.linkTask(randomUUID(),a.sellerId,f.users.master),errorStatus(404));
  transaction(f.db,()=>f.center.linkTask(task,a.sellerId,f.users.alice));assert.equal(f.center.linkTask(task,a.sellerId,f.users.alice).linked,true);assert.throws(()=>f.center.linkTask(task,other.sellerId,f.users.master),errorStatus(409));assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM operational_task_links').get().n,1);
});

test('seller notes deduplicate retries, authenticate the author name and roll back when audit cannot be recorded',t=>{
  const f=fixture(t),a=f.direct(),body={text:'Observação original',clientRequestId:randomUUID()};f.center.note({...f.users.alice,name:'Nome forjado'},a.sellerId,body);const before=f.notifications;f.center.note(f.users.alice,a.sellerId,body);assert.equal(f.notifications,before);assert.equal(f.center.seller(f.users.alice,a.sellerId).notes[0].actorName,'alice');assert.throws(()=>f.center.note(f.users.alice,a.sellerId,{...body,text:'Outro conteúdo'}),errorStatus(409));assert.throws(()=>f.center.note(f.users.alice,a.sellerId,{text:'teste',clientRequestId:'-'.repeat(36)}),errorStatus(400));
  f.db.exec("CREATE TRIGGER synthetic_note_audit_failure BEFORE INSERT ON activity BEGIN SELECT RAISE(ABORT,'audit unavailable'); END");assert.throws(()=>f.center.note(f.users.alice,a.sellerId,{text:'Deve reverter',clientRequestId:randomUUID()}),/audit unavailable/);assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM operational_seller_notes').get().n,1);
});

test('alerts deduplicate, acknowledge per account and start a new acknowledgement cycle after resolution',t=>{
  const f=fixture(t),g=f.group();f.states[0].status='disconnected';const first=f.center.snapshot(f.users.master),alert=first.alerts.find(a=>a.kind==='whatsapp_disconnected');assert.ok(alert);f.center.acknowledge(f.users.master,alert.id);assert.equal(f.center.snapshot(f.users.master).alerts.find(a=>a.id===alert.id).acknowledged,true);assert.equal(f.center.snapshot(f.users.otherMaster).alerts.find(a=>a.id===alert.id).acknowledged,false);
  f.center.snapshot(f.users.master);assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM operational_alerts WHERE kind='whatsapp_disconnected'").get().n,1);f.states[0].status='connected';assert.equal(f.center.snapshot(f.users.master).alerts.some(a=>a.id===alert.id),false);f.states[0].status='disconnected';const resumed=f.center.snapshot(f.users.master).alerts.find(a=>a.id===alert.id);assert.equal(resumed.acknowledged,false);assert.equal(f.db.prepare('SELECT cycle FROM operational_alerts WHERE id=?').get(alert.id).cycle,2);assert.throws(()=>f.center.acknowledge(f.users.bob,alert.id),errorStatus(404));
});

test('incomplete or absent channel history remains partial and creates a sync alert without pretending success',t=>{
  const f=fixture(t),g=f.group();let snap=f.center.snapshot(f.users.master);assert.equal(snap.coverage.complete,true);f.states[0].history={status:'running'};snap=f.center.snapshot(f.users.master);assert.equal(snap.coverage.complete,false);assert.ok(snap.coverage.reasons.includes('history_incomplete'));assert.ok(snap.alerts.some(a=>a.kind==='sync_failure'));
  f.states[0].history=undefined;snap=f.center.snapshot(f.users.master);assert.equal(snap.summary.coverage.complete,false);assert.ok(snap.alerts.some(a=>a.kind==='sync_failure'));f.states[0].history={status:'complete',groupDiscovery:'partial'};assert.equal(f.center.snapshot(f.users.master).coverage.complete,false);f.states[0].history={status:'complete',groupDiscovery:'complete'};assert.equal(f.center.snapshot(f.users.master).alerts.some(a=>a.kind==='sync_failure'),false);
});

test('ticket alerts stay creator-scoped even when another manager shares the canonical seller group',t=>{
  const f=fixture(t),g=f.group(f.users.alice,{substituteId:f.users.substitute.id});f.ticket(f.users.alice,{sellerId:g.sellerId,groupId:g.groupId,priority:'critical',dueAt:'2026-12-28T10:00:00Z'});const master=f.center.snapshot(f.users.master);assert.ok(master.alerts.some(a=>a.kind==='critical_problem'));assert.ok(master.alerts.some(a=>a.kind==='ticket_overdue'));const limited=f.center.snapshot(f.users.substitute);assert.equal(limited.alerts.some(a=>['critical_problem','ticket_overdue'].includes(a.kind)),false);assert.doesNotMatch(JSON.stringify(limited),/CHAMADO-PRIVADO-alice/);
});

test('quiet hours and configured active master recipients affect internal notification eligibility only',t=>{
  const f=fixture(t);f.group();f.states[0].status='disconnected';f.center.setPolicy(f.users.master,{alertRecipients:[f.users.master.id],quietStart:'22:00',quietEnd:'07:00'});assert.ok(f.center.snapshot(f.users.master).alerts.every(a=>a.notificationEligible));assert.ok(f.center.snapshot(f.users.otherMaster).alerts.every(a=>!a.notificationEligible));assert.ok(f.center.snapshot(f.users.alice).alerts.every(a=>!a.notificationEligible));
  f.setTime('2026-12-28T23:00:00Z');assert.ok(f.center.snapshot(f.users.master).alerts.every(a=>!a.notificationEligible));assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM push_deliveries').get().n,0);f.db.prepare('UPDATE users SET admin_activation_required=1 WHERE id=?').run(f.users.otherMaster.id);assert.throws(()=>f.center.setPolicy(f.users.master,{alertRecipients:[f.users.otherMaster.id]}),errorStatus(400));
});

test('SLA alerts use measured business waiting time and never restart after a second seller message',t=>{
  const f=fixture(t),g=f.group();f.message(g,{createdAt:'2026-12-28T11:20:00Z'});f.message(g,{createdAt:'2026-12-28T11:59:00Z'});const snap=f.center.snapshot(f.users.master);assert.equal(snap.monitoring[0].pendingSince,'2026-12-28T11:20:00Z');assert.equal(snap.summary.waiting,1);assert.equal(snap.summary.critical,1);assert.equal(snap.alerts.filter(a=>a.kind==='seller_unanswered').length,1);f.message(g,{direction:'out'});assert.equal(f.center.snapshot(f.users.master).alerts.some(a=>a.kind==='seller_unanswered'),false);
});

test('daily reports finalize once only on configured business dates after the reporting time and do not backfill missing days',t=>{
  const f=fixture(t);f.group();f.center.tick();assert.equal(f.center.reports(f.users.master).reports.length,0);assert.equal(f.center.reports(f.users.master).preview.finalized,false);f.setTime('2026-12-28T18:00:00Z');f.center.tick();const first=f.center.reports(f.users.master);assert.equal(first.report.day,'2026-12-28');assert.equal(first.report.finalized,true);assert.equal(first.report.externalDeliveryEnabled,false);assert.equal(first.report.coverage.complete,true);f.center.tick();assert.equal(f.center.reports(f.users.master).reports.length,1);
  setGroupPolicy(f.db,f.users.master,{holidays:['2026-12-29']},{at:'2026-12-28T18:00:00Z'});f.setTime('2026-12-29T18:30:00Z');f.center.tick();f.setTime('2027-01-02T19:00:00Z');f.center.tick();assert.equal(f.center.reports(f.users.master).reports.length,1);f.setTime('2027-01-04T18:30:00Z');f.center.tick();assert.deepEqual(f.center.reports(f.users.master).reports.map(r=>r.day),['2027-01-04','2026-12-28']);assert.equal(f.center.reports(f.users.master,'2026-12-30').report,null);assert.equal(f.center.reports(f.users.master,'2026-12-30').preview,null);assert.throws(()=>f.center.reports(f.users.master,'2026-02-30'),errorStatus(400));
});

test('reports honor ISO Sunday schedules, preserve partial coverage and never send external messages',t=>{
  const f=fixture(t);f.group();setGroupPolicy(f.db,f.users.master,{weekdays:[7]},{at:'2026-12-28T12:00:00Z'});f.states[0].history={status:'partial'};f.setTime('2027-01-03T19:00:00Z');f.center.tick();const result=f.center.reports(f.users.master);assert.equal(result.report.day,'2027-01-03');assert.equal(result.report.coverage.complete,false);assert.equal(result.report.summary.coverage.complete,false);assert.equal(result.report.externalDeliveryEnabled,false);assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM messages').get().n,0);assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM push_deliveries').get().n,0);
});
