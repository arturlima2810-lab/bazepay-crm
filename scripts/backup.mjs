import { DatabaseSync, backup } from 'node:sqlite';
import { chmodSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const source = resolve(process.env.CRM_DB_PATH || './var/crm.sqlite');
const target = process.argv[2] && resolve(process.argv[2]);
if (!target || target === source || existsSync(target)) {
  console.error('Uso: npm run backup -- /caminho-privado/novo-backup.sqlite (destino deve ser novo)');
  process.exit(1);
}
if (!existsSync(source)) {
  console.error('Banco não encontrado. Confira CRM_DB_PATH.');
  process.exit(1);
}
mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
const db = new DatabaseSync(source, { readOnly: true });
try {
  await backup(db, target);
  chmodSync(target, 0o600);
  console.log('Backup consistente concluído. Guarde o arquivo em armazenamento privado.');
} finally { db.close(); }
