import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readdirSync,statSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {openDatabase,createUser,transaction} from '../server/db.mjs';
import {prepareOperationalBackup,markOperationalMigration} from '../server/operational-backup.mjs';

test('shared-support-v2 creates its own verified private snapshot even when the previous operational migration is already marked',t=>{
  const folder=mkdtempSync(join(tmpdir(),'crm-shared-backup-')),path=join(folder,'crm.sqlite'),db=openDatabase(path);t.after(()=>{db.close();rmSync(folder,{recursive:true,force:true});});
  const user=createUser(db,{name:'Manager preserved',email:'shared-backup@example.test',password:'Shared-backup-fixture-only!'}),channelId=randomUUID(),contactId=randomUUID(),conversationId=randomUUID(),messageId=randomUUID();
  db.prepare('INSERT INTO channels(id,name,display_phone,manager_id,created_at) VALUES(?,?,?,?,?)').run(channelId,'Connection retained','5511999990000',user.id,'2026-12-29T12:00:00Z');db.prepare('INSERT INTO contacts(id,name,phone,created_at) VALUES(?,?,?,?)').run(contactId,'Private retained','5511888880000','2026-12-29T12:00:00Z');db.prepare('INSERT INTO conversations(id,contact_id,channel_id,assignee_id) VALUES(?,?,?,?)').run(conversationId,contactId,channelId,user.id);
  const first=prepareOperationalBackup(db,path,{production:true});transaction(db,()=>markOperationalMigration(db,first));assert.equal(prepareOperationalBackup(db,path,{production:true}),null);
  db.prepare("INSERT INTO messages(id,conversation_id,channel_id,direction,type,text,status,provider_id,created_at) VALUES(?,?,?,'in','text',?,'received',?,?)").run(messageId,conversationId,channelId,'Committed after v1; still private','provider-after-v1','2026-12-29T12:01:00Z');
  const before=db.prepare('SELECT * FROM messages WHERE id=?').get(messageId),second=prepareOperationalBackup(db,path,{production:true,version:'shared-support-v2'});assert.ok(second);assert.notEqual(second,first);assert.match(second,/before-shared-support-v2-/);assert.equal(statSync(second).mode&0o777,0o600);
  const snapshot=new DatabaseSync(second,{readOnly:true});try{assert.deepEqual(snapshot.prepare('SELECT * FROM messages WHERE id=?').get(messageId),before);assert.equal(snapshot.prepare("SELECT COUNT(*) AS n FROM operational_release_migrations WHERE version='operations-v1'").get().n,1);assert.equal(snapshot.prepare("SELECT 1 FROM operational_release_migrations WHERE version='shared-support-v2'").get(),undefined);assert.equal(snapshot.prepare('SELECT manager_id FROM channels WHERE id=?').get(channelId).manager_id,user.id);}finally{snapshot.close();}
  transaction(db,()=>markOperationalMigration(db,second,{version:'shared-support-v2'}));assert.equal(prepareOperationalBackup(db,path,{production:true,version:'shared-support-v2'}),null);assert.equal(readdirSync(dirname(second)).length,2);assert.deepEqual(db.prepare('SELECT * FROM messages WHERE id=?').get(messageId),before);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM operational_release_migrations').get().n,2);
});

test('a failed shared migration cannot mark v2 complete or suppress the next consistent backup',t=>{
  const folder=mkdtempSync(join(tmpdir(),'crm-shared-backup-failure-')),path=join(folder,'crm.sqlite'),db=openDatabase(path);t.after(()=>{db.close();rmSync(folder,{recursive:true,force:true});});createUser(db,{name:'Master',email:'shared-backup-failure@example.test',role:'admin',password:'Shared-backup-fixture-only!'});markOperationalMigration(db,null);
  const before=prepareOperationalBackup(db,path,{production:true,version:'shared-support-v2'});assert.throws(()=>transaction(db,()=>{db.exec('CREATE TABLE shared_migration_probe(id INTEGER)');markOperationalMigration(db,before,{version:'shared-support-v2'});throw new Error('Simulated DDL failure');}),/DDL failure/);assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE name='shared_migration_probe'").get(),undefined);assert.equal(db.prepare("SELECT 1 FROM operational_release_migrations WHERE version='shared-support-v2'").get(),undefined);assert.ok(prepareOperationalBackup(db,path,{production:true,version:'shared-support-v2'}));
  assert.throws(()=>prepareOperationalBackup(db,path,{production:true,version:'../escape'}),/INVALID_MIGRATION_VERSION/);assert.throws(()=>markOperationalMigration(db,null,{version:'bad version'}),/INVALID_MIGRATION_VERSION/);assert.equal(db.prepare("SELECT COUNT(*) AS n FROM operational_release_migrations WHERE version='operations-v1'").get().n,1);
});
