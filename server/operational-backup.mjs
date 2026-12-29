import { mkdirSync, chmodSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

// A private, consistent snapshot precedes the first operational extension.
// VACUUM INTO reads the live SQLite database, including committed WAL content.
export function prepareOperationalBackup(db,dbPath,{production=false}={}){
  if(!production||dbPath===':memory:'||!existsSync(dbPath)||db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='operational_release_migrations'").get()||!db.prepare('SELECT 1 FROM users LIMIT 1').get())return null;
  const directory=join(dirname(resolve(dbPath)),'backups');mkdirSync(directory,{recursive:true,mode:0o700});chmodSync(directory,0o700);
  const path=join(directory,`before-operations-v1-${randomUUID()}.sqlite`);
  db.prepare('VACUUM INTO ?').run(path);chmodSync(path,0o600);
  const snapshot=new DatabaseSync(path,{readOnly:true});
  try{for(const table of ['users','contacts','conversations','messages','tickets'])if(snapshot.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n!==db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n)throw new Error('OPERATIONAL_BACKUP_VERIFICATION_FAILED');}
  finally{snapshot.close();}
  return path;
}

export function markOperationalMigration(db,backupPath){
  db.exec('CREATE TABLE IF NOT EXISTS operational_release_migrations(version TEXT PRIMARY KEY,created_at TEXT NOT NULL,backup_path TEXT)');
  db.prepare("INSERT OR IGNORE INTO operational_release_migrations VALUES('operations-v1',?,?)").run(new Date().toISOString(),backupPath);
}
