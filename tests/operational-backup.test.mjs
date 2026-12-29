import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,statSync,readdirSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {openDatabase,createUser,transaction} from '../server/db.mjs';
import {prepareOperationalBackup,markOperationalMigration} from '../server/operational-backup.mjs';
import {initGroupOperations} from '../server/group-operations.mjs';

test('the production pre-migration snapshot preserves committed source data and can be reopened independently before additive changes',t=>{
  const folder=mkdtempSync(join(tmpdir(),'crm-operations-backup-')),path=join(folder,'crm.sqlite'),db=openDatabase(path);t.after(()=>{db.close();rmSync(folder,{recursive:true,force:true});});
  const admin=createUser(db,{name:'Master preservado',email:'backup@operations.test',role:'admin',password:'Backup-only-fixture-password!'}),channel=randomUUID(),contact=randomUUID(),conversation=randomUUID(),message=randomUUID();
  db.prepare('INSERT INTO channels(id,name,display_phone,manager_id,created_at) VALUES(?,?,?,?,?)').run(channel,'Número preservado','5511999990000',admin.id,'2026-12-28T12:00:00Z');
  db.prepare("INSERT INTO contacts(id,name,external_id,chat_type,created_at) VALUES(?,?,?,'group',?)").run(contact,'Grupo preservado','120363999123@g.us','2026-12-28T12:00:00Z');
  db.prepare('INSERT INTO conversations(id,contact_id,channel_id,assignee_id) VALUES(?,?,?,?)').run(conversation,contact,channel,admin.id);
  db.prepare("INSERT INTO messages(id,conversation_id,channel_id,direction,type,text,status,provider_id,created_at) VALUES(?,?,?,'in','text',?,'received',?,?)").run(message,conversation,channel,'Conversa preservada integralmente: ação, evidência 👍','provider-preserved','2026-12-28T12:00:00Z');
  const before=db.prepare('SELECT * FROM messages WHERE id=?').get(message),backup=prepareOperationalBackup(db,path,{production:true});assert.ok(backup);assert.equal(statSync(backup).mode&0o777,0o600);assert.equal(statSync(dirname(backup)).mode&0o777,0o700);
  const snapshot=new DatabaseSync(backup,{readOnly:true});try{assert.deepEqual(snapshot.prepare('SELECT * FROM messages WHERE id=?').get(message),before);assert.equal(snapshot.prepare('SELECT COUNT(*) AS n FROM conversations').get().n,1);assert.equal(snapshot.prepare("SELECT 1 FROM sqlite_master WHERE name='managed_groups'").get(),undefined);}finally{snapshot.close();}
  transaction(db,()=>{initGroupOperations(db);markOperationalMigration(db,backup);});assert.deepEqual(db.prepare('SELECT * FROM messages WHERE id=?').get(message),before);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM managed_groups').get().n,1);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM group_service_episodes').get().n,0);
  assert.equal(prepareOperationalBackup(db,path,{production:true}),null);assert.equal(readdirSync(dirname(backup)).length,1);
  const restored=new DatabaseSync(backup,{readOnly:true});try{assert.equal(restored.prepare("SELECT 1 FROM sqlite_master WHERE name='operational_release_migrations'").get(),undefined);assert.equal(restored.prepare('SELECT text FROM messages WHERE id=?').get(message).text,before.text);}finally{restored.close();}
});
test('snapshot creation is limited to populated persistent production databases',t=>{
  const db=openDatabase(':memory:');t.after(()=>db.close());assert.equal(prepareOperationalBackup(db,':memory:',{production:true}),null);assert.equal(prepareOperationalBackup(db,':memory:'),null);
  const folder=mkdtempSync(join(tmpdir(),'crm-empty-backup-')),path=join(folder,'crm.sqlite'),empty=openDatabase(path);try{assert.equal(prepareOperationalBackup(empty,path,{production:true}),null);createUser(empty,{name:'Test',email:'nonproduction@operations.test',role:'admin',password:'Backup-test-fixture-password!'});assert.equal(prepareOperationalBackup(empty,path,{production:false}),null);}finally{empty.close();rmSync(folder,{recursive:true,force:true});}
});
