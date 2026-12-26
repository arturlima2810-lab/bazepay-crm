import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../server/db.mjs';
import { initOperations, recordConversationOrigin, recordStageChange, recordConversationActivity, getConversationOperations, getOperationsSnapshot, remapConversationOperations } from '../server/operations.mjs';

const NOW = '2026-12-24T20:00:00.000Z';
function fixture(t, { initialize = true } = {}) {
  const db = openDatabase(':memory:');t.after(() => db.close());
  const people = [ ['master','Master','admin',1,'approved'], ['alice','Alice','manager',1,'approved'], ['bob','Bob','manager',1,'approved'], ['archived','Arquivado','manager',0,'approved'], ['pending','Pendente','manager',0,'pending'] ];
  for (const [id,name,role,active,approval] of people) db.prepare('INSERT INTO users(id,name,email,role,password_hash,active,created_at,approval_status) VALUES(?,?,?,?,?,?,?,?)').run(id,name,`${id}@example.test`,role,'fixture-not-authentication',active,NOW,approval);
  for (const id of ['alice','bob']) db.prepare('INSERT INTO channels(id,name,display_phone,manager_id,created_at) VALUES(?,?,?,?,?)').run(id,`Canal ${id}`,'',id,NOW);
  const contact = (id, { stage = 'lead', group = false, createdAt = NOW } = {}) => {
    db.prepare('INSERT INTO contacts(id,name,phone,external_id,chat_type,stage,created_at) VALUES(?,?,?,?,?,?,?)').run(id,`Contato ${id}`,group ? null : '5511999999999',group ? `${id}@g.us` : null,group ? 'group' : 'direct',stage,createdAt);return id;
  };
  const conversation = (id, { contactId = id, channelId = 'alice', assigneeId = 'alice', ...options } = {}) => {
    if (!db.prepare('SELECT 1 FROM contacts WHERE id=?').get(contactId)) contact(contactId,options);
    db.prepare('INSERT INTO conversations(id,contact_id,channel_id,assignee_id) VALUES(?,?,?,?)').run(id,contactId,channelId,assigneeId);return id;
  };
  let sequence = 0;
  const message = (conversationId, direction, { status = direction === 'in' ? 'received' : 'sent', at = NOW, type = 'text' } = {}) => {
    const channel = db.prepare('SELECT channel_id FROM conversations WHERE id=?').get(conversationId).channel_id;
    db.prepare('INSERT INTO messages(id,conversation_id,channel_id,direction,type,text,status,created_at) VALUES(?,?,?,?,?,?,?,?)').run(`message-${++sequence}`,conversationId,channel,direction,type,'Fixture',status,at);
  };
  const viewer = id => ({ id });
  const metrics = (id, as = 'master', options = {}) => getOperationsSnapshot(db,viewer(as),{now:NOW,...options}).metricsByManager.find(row => row.managerId === id);
  if (initialize) initOperations(db);
  return { db, contact, conversation, message, viewer, metrics };
}

test('additive baseline records observation time without creating commercial history, messages or stage changes',t => {
  const f = fixture(t,{initialize:false});f.conversation('existing',{stage:'ativo',createdAt:'2000-01-01T00:00:00Z'});f.message('existing','in');
  const before = Date.now();initOperations(f.db);const after = Date.now();
  const origin = getConversationOperations(f.db,'existing',{now:NOW}).origin;
  assert.equal(origin.source,'baseline');assert.equal(origin.managerId,'alice');assert.ok(Date.parse(origin.recordedAt) >= before && Date.parse(origin.recordedAt) <= after);
  assert.equal(f.db.prepare('SELECT stage FROM contacts WHERE id=?').get('existing').stage,'ativo');
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM contact_stage_events').get().n,0);assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM messages').get().n,1);
  f.db.prepare("UPDATE channels SET manager_id='bob' WHERE id='alice'").run();f.db.prepare("UPDATE conversations SET assignee_id='bob' WHERE id='existing'").run();
  recordConversationOrigin(f.db,'existing',{source:'created'});initOperations(f.db);
  assert.deepEqual(getConversationOperations(f.db,'existing',{now:NOW}).origin,origin);
  assert.equal(f.metrics('alice').activationsRecorded,0);assert.equal(f.metrics('alice').contactsOrigin.baseline,1);
});

test('new origin follows channel ownership while stage credit follows the assignee and actual editor',t => {
  const f = fixture(t);f.conversation('new',{assigneeId:'bob'});
  const origin = recordConversationOrigin(f.db,'new',{at:NOW});assert.equal(origin.managerId,'alice');assert.equal(origin.source,'created');
  const event = recordStageChange(f.db,{contactId:'new',conversationId:'new',fromStage:'lead',toStage:'ativo',actorId:'master',source:'manual',at:NOW});
  assert.equal(event.creditedManagerId,'bob');assert.equal(event.actorId,'master');assert.equal(event.source,'manual');
  f.db.prepare("UPDATE conversations SET assignee_id='alice' WHERE id='new'").run();
  assert.equal(f.metrics('bob').activationsRecorded,1);assert.equal(f.metrics('alice').activationsRecorded,0);assert.equal(f.metrics('alice').contactsOrigin.created,1);
  assert.throws(() => f.db.prepare("UPDATE contact_stage_events SET credited_manager_id='master'").run(),/immutable/);
  assert.throws(() => f.db.prepare('DELETE FROM contact_stage_events').run(),/cannot be deleted/);
});

test('automation acknowledges only a new confirmed live reply, never history, groups or commercial advancement',t => {
  const f = fixture(t);f.conversation('lead');f.conversation('group',{group:true});
  const event = {conversationId:'lead',direction:'out',type:'text',status:'sent',at:NOW};
  for (const patch of [{historical:true},{direction:'in'},{status:'sending'},{status:'unknown'},{status:'failed'},{type:'unsupported'},{type:'system'},{conversationId:'group'}]) assert.equal(recordConversationActivity(f.db,{...event,...patch}),null);
  assert.equal(f.db.prepare("SELECT stage FROM contacts WHERE id='lead'").get().stage,'lead');
  const changed = recordConversationActivity(f.db,{...event,status:'accepted'});assert.equal(changed.toStage,'conversa');assert.equal(changed.actorId,null);assert.equal(changed.creditedManagerId,'alice');
  assert.equal(recordConversationActivity(f.db,event),null);assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM contact_stage_events').get().n,1);
  for (const stage of ['conversa','onboarding','ativo','perdido']) { f.conversation(stage,{stage});assert.equal(recordConversationActivity(f.db,{...event,conversationId:stage}),null);assert.equal(f.db.prepare('SELECT stage FROM contacts WHERE id=?').get(stage).stage,stage); }
  assert.throws(() => recordStageChange(f.db,{contactId:'lead',conversationId:'lead',fromStage:'conversa',toStage:'ativo',source:'automatic'}),/first reply/);
});

test('a delayed acknowledgement cannot override a later explicit reset to lead',t => {
  const f = fixture(t);f.conversation('reset');
  recordStageChange(f.db,{contactId:'reset',conversationId:'reset',fromStage:'conversa',toStage:'lead',actorId:'master',at:NOW});
  assert.equal(recordConversationActivity(f.db,{conversationId:'reset',direction:'out',type:'image',status:'sent',at:'2026-12-24T19:59:00Z'}),null);
  assert.equal(f.db.prepare("SELECT stage FROM contacts WHERE id='reset'").get().stage,'lead');
});

test('baseline history cannot become an automatic commercial change on reconnect',t => {
  const f = fixture(t,{initialize:false});f.conversation('old',{createdAt:'2000-01-01T00:00:00Z'});initOperations(f.db);
  assert.equal(recordConversationActivity(f.db,{conversationId:'old',direction:'out',type:'text',status:'sent',at:'2000-01-01T00:00:00Z'}),null);
  assert.equal(f.db.prepare("SELECT stage FROM contacts WHERE id='old'").get().stage,'lead');assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM contact_stage_events').get().n,0);
});

test('only an explicitly new live message bypasses baseline timestamp precision, never history or a manual decision',t => {
  const f = fixture(t), at = '2026-12-24T19:59:59.000Z';
  for(const id of ['live','history','manual']) {f.conversation(id);recordConversationOrigin(f.db,id,{source:'baseline',at:NOW});}
  const event = {conversationId:'live',direction:'out',type:'text',status:'sent',at};
  assert.equal(recordConversationActivity(f.db,event),null);
  assert.equal(recordConversationActivity(f.db,{...event,newMessage:'true'}),null);
  assert.equal(recordConversationActivity(f.db,{...event,newMessage:true}).toStage,'conversa');
  assert.equal(recordConversationActivity(f.db,{...event,conversationId:'history',historical:true,newMessage:true}),null);
  assert.equal(f.db.prepare("SELECT stage FROM contacts WHERE id='history'").get().stage,'lead');
  recordStageChange(f.db,{contactId:'manual',conversationId:'manual',fromStage:'conversa',toStage:'lead',actorId:'master',at:NOW});
  assert.equal(recordConversationActivity(f.db,{...event,conversationId:'manual',newMessage:true}),null);
  assert.equal(f.db.prepare("SELECT stage FROM contacts WHERE id='manual'").get().stage,'lead');
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM contact_stage_events WHERE source='automatic'").get().n,1);
});

test('operational status has explicit precedence and configurable inactivity without mutating commercial stage',t => {
  const f = fixture(t);f.conversation('new');f.message('new','in');
  assert.equal(getConversationOperations(f.db,'new',{now:NOW}).operationalStatus,'novo');
  f.conversation('talking',{stage:'onboarding'});f.message('talking','in',{at:'2026-12-24T18:00:00Z'});f.message('talking','out',{at:'2026-12-24T19:00:00Z'});f.message('talking','out',{status:'unknown'});
  assert.equal(getConversationOperations(f.db,'talking',{now:NOW}).operationalStatus,'em_conversa');
  f.message('talking','in',{at:NOW});assert.equal(getConversationOperations(f.db,'talking',{now:NOW}).operationalStatus,'aguardando');
  assert.equal(getConversationOperations(f.db,'talking',{now:NOW}).commercialStage,'onboarding');
  f.conversation('old',{createdAt:'2026-12-17T20:00:00Z'});assert.equal(getConversationOperations(f.db,'old',{now:NOW}).operationalStatus,'inativo');
  assert.equal(getConversationOperations(f.db,'old',{now:NOW,inactiveDays:8}).operationalStatus,'novo');
  f.conversation('group',{group:true});assert.equal(getConversationOperations(f.db,'group',{now:NOW}).operationalStatus,null);assert.equal(getConversationOperations(f.db,'missing'),null);
});

test('new attendance requires a real confirmed reply and same-second activity follows arrival order rather than random IDs',t => {
  const f=fixture(t);f.conversation('exact');
  assert.equal(getConversationOperations(f.db,'exact',{now:NOW}).lastActivityAt,null,'contact creation is not message activity');
  const insert=(id,direction,type,status,at=NOW)=>f.db.prepare('INSERT INTO messages(id,conversation_id,channel_id,direction,type,text,status,created_at) VALUES(?,?,?,?,?,?,?,?)').run(id,'exact','alice',direction,type,'Fixture',status,at);
  insert('z-initial','in','text','received');insert('z-unsupported','out','unsupported','sent');insert('z-pending','out','text','sending','2026-12-24T21:00:00Z');
  let result=getConversationOperations(f.db,'exact',{now:NOW});assert.equal(result.operationalStatus,'novo');assert.equal(result.lastActivityAt,NOW);
  insert('a-first-reply','out','text','sent');result=getConversationOperations(f.db,'exact',{now:NOW});assert.equal(result.operationalStatus,'em_conversa');
  insert('0-next-inbound','in','text','received');result=getConversationOperations(f.db,'exact',{now:NOW});assert.equal(result.operationalStatus,'aguardando');
  const snapshot=getOperationsSnapshot(f.db,f.viewer('alice'),{now:NOW});
  assert.equal(snapshot.conversationOperations[0].lastActivityAt,NOW);assert.equal(snapshot.conversationOperations[0].operationalStatus,'aguardando');
  assert.equal(snapshot.metricsByManager[0].sentMessages,1);assert.deepEqual(snapshot.metricsByManager[0].operationalCounts,{novo:0,em_conversa:0,aguardando:1,inativo:0});
  assert.equal(f.db.prepare("SELECT stage FROM contacts WHERE id='exact'").get().stage,'lead','classification alone does not mutate commercial evidence');
});

test('snapshots deduplicate contacts, separate groups and exclude unconfirmed sends and system notes',t => {
  const f = fixture(t);f.conversation('a',{contactId:'same',stage:'ativo'});f.conversation('b',{contactId:'same',channelId:'bob'});f.conversation('g',{group:true});
  for (const id of ['a','b','g']) recordConversationOrigin(f.db,id,{at:NOW});
  f.message('a','in');f.message('a','out',{status:'accepted'});f.message('b','out',{status:'unknown'});f.message('b','system');f.message('g','out');
  const row = f.metrics('alice');assert.equal(row.contacts,1);assert.equal(row.totalConversations,2);assert.equal(row.groupConversations,1);assert.equal(row.stageCounts.ativo,1);
  assert.equal(row.receivedMessages,1);assert.equal(row.sentMessages,1);assert.equal(Object.values(row.operationalCounts).reduce((a,b)=>a+b,0),2);
  assert.equal(row.contactsOrigin.created,1);assert.equal(f.metrics('bob').contactsOrigin.created,1);
  assert.equal(row.activationsRecorded,0,'pre-existing active stage must not fabricate conversion events');
});

test('manager scope is enforced against database role, with only authorized origin names and aggregate own historical credit',t => {
  const f = fixture(t);f.conversation('a');f.conversation('b',{channelId:'bob',assigneeId:'bob'});recordConversationOrigin(f.db,'a',{at:NOW});recordConversationOrigin(f.db,'b',{at:NOW});
  recordStageChange(f.db,{contactId:'a',conversationId:'a',fromStage:'lead',toStage:'ativo',actorId:'master',at:NOW});f.db.prepare("UPDATE conversations SET assignee_id='bob' WHERE id='a'").run();
  const alice = getOperationsSnapshot(f.db,{id:'alice',role:'admin'},{now:NOW});assert.deepEqual(alice.metricsByManager.map(row=>row.managerId),['alice']);assert.equal(alice.metricsByManager[0].contacts,0);assert.equal(alice.metricsByManager[0].activationsRecorded,1);assert.equal(alice.origins.length,0);
  const bob = getOperationsSnapshot(f.db,f.viewer('bob'),{now:NOW});assert.deepEqual(bob.origins.map(row=>row.managerName).sort(),['Alice','Bob']);assert.doesNotMatch(JSON.stringify(bob),/@example|password|token/);
  assert.deepEqual(bob.conversationOperations.map(row=>row.conversationId).sort(),['a','b']);
  assert.deepEqual(bob.conversationOperations.find(row=>row.conversationId==='a'),{conversationId:'a',...getConversationOperations(f.db,'a',{now:NOW})});
  for (const id of ['pending','archived','missing']) assert.equal(getOperationsSnapshot(f.db,{id,role:'admin'},{now:NOW}).metricsByManager.length,0);
  assert.ok(getOperationsSnapshot(f.db,f.viewer('master'),{now:NOW}).metricsByManager.some(row=>row.managerId==='archived'));
  if(!f.db.prepare('PRAGMA table_info(users)').all().some(row=>row.name==='archived_at'))f.db.exec('ALTER TABLE users ADD COLUMN archived_at TEXT');
  f.db.prepare("UPDATE users SET active=1,archived_at=? WHERE id='archived'").run(NOW);
  assert.equal(getOperationsSnapshot(f.db,{id:'archived',role:'admin'},{now:NOW}).metricsByManager.length,0);
});

test('ticket counts follow immutable creator and tolerate databases without the optional tickets table',t => {
  const f = fixture(t);
  for (const [id,status] of [['one','open'],['two','resolved'],['three','waiting']]) f.db.prepare('INSERT INTO tickets(id,created_by_id,created_by_name,title,description,status,created_at,updated_at,client_request_id,request_digest) VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,'alice','Alice','Chamado de fixture','Descrição de fixture',status,NOW,NOW,id,'fixture');
  assert.equal(f.metrics('alice').openTickets,2);assert.equal(f.metrics('alice').resolvedTickets,1);assert.equal(f.metrics('bob').openTickets,0);
  f.db.prepare("UPDATE tickets SET assigned_to_id='bob'").run();assert.equal(f.metrics('alice').openTickets,2);assert.equal(f.metrics('bob').openTickets,0);
  f.db.exec('DROP TABLE ticket_events; DROP TABLE tickets;');assert.equal(f.metrics('alice').openTickets,0);
});

test('echo reconciliation preserves audit credit and destination origin, allowing only matching channel and chat type',t => {
  const f = fixture(t);f.conversation('source');f.conversation('destination',{assigneeId:'bob'});f.conversation('foreign',{channelId:'bob'});
  recordConversationOrigin(f.db,'source',{source:'baseline',at:'2026-12-23T00:00:00Z'});recordConversationOrigin(f.db,'destination',{at:NOW});
  const event = recordStageChange(f.db,{contactId:'source',conversationId:'source',fromStage:'lead',toStage:'ativo',actorId:'master',at:NOW});
  assert.throws(()=>remapConversationOperations(f.db,'source','foreign'),/matching channel/);
  const result = remapConversationOperations(f.db,'source','destination');assert.equal(result.eventsMoved,1);assert.equal(result.originMoved,false);
  const row = f.db.prepare('SELECT * FROM contact_stage_events WHERE id=?').get(event.id);assert.equal(row.contact_id,'destination');assert.equal(row.conversation_id,'destination');assert.equal(row.credited_manager_id,'alice');assert.equal(row.actor_id,'master');assert.equal(row.created_at,NOW);
  assert.equal(getConversationOperations(f.db,'destination',{now:NOW}).origin.source,'created');
  f.db.prepare("DELETE FROM conversations WHERE id='source'").run();f.db.prepare("DELETE FROM contacts WHERE id='source'").run();assert.equal(f.metrics('alice').activationsRecorded,1);
});

test('a remapped outgoing echo promotes the canonical lead with one unchanged automatic event',t => {
  const f = fixture(t), intentAt = '2026-12-24T19:59:00.000Z';
  f.conversation('intent',{assigneeId:'bob'});recordConversationOrigin(f.db,'intent',{at:intentAt});
  f.conversation('lid-echo');recordConversationOrigin(f.db,'lid-echo',{at:NOW});
  const original = recordConversationActivity(f.db,{conversationId:'lid-echo',direction:'out',type:'text',status:'sent',at:NOW});
  assert.equal(original.creditedManagerId,'alice');
  remapConversationOperations(f.db,'lid-echo','intent');
  assert.equal(f.db.prepare("SELECT stage FROM contacts WHERE id='intent'").get().stage,'lead');
  const reused = recordConversationActivity(f.db,{conversationId:'intent',direction:'out',type:'text',status:'sent',at:intentAt});
  assert.equal(f.db.prepare("SELECT stage FROM contacts WHERE id='intent'").get().stage,'conversa');
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM contact_stage_events').get().n,1);
  assert.equal(reused.id,original.id);assert.equal(reused.creditedManagerId,'alice');assert.equal(reused.createdAt,NOW);assert.equal(reused.actorId,null);
  assert.equal(recordConversationActivity(f.db,{conversationId:'intent',direction:'out',type:'text',status:'sent',at:intentAt}),null);
  // Explicit manual decisions still win over the same old acknowledgement.
  f.db.prepare("UPDATE contacts SET stage='lead' WHERE id='intent'").run();
  recordStageChange(f.db,{contactId:'intent',conversationId:'intent',fromStage:'conversa',toStage:'lead',actorId:'master',at:'2026-12-24T20:01:00.000Z'});
  assert.equal(recordConversationActivity(f.db,{conversationId:'intent',direction:'out',type:'text',status:'sent',at:intentAt}),null);
  assert.equal(f.db.prepare("SELECT stage FROM contacts WHERE id='intent'").get().stage,'lead');
});

test('manual evidence rejects mismatched contacts and no-op changes without adding events',t => {
  const f = fixture(t);f.conversation('a');f.conversation('b');
  assert.equal(recordStageChange(f.db,{contactId:'a',conversationId:'a',fromStage:'lead',toStage:'lead'}),null);
  assert.throws(()=>recordStageChange(f.db,{contactId:'b',conversationId:'a',fromStage:'lead',toStage:'ativo'}),/does not match/);
  assert.throws(()=>recordConversationOrigin(f.db,'a',{source:'invented'}),/Invalid origin/);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM contact_stage_events').get().n,0);
});
