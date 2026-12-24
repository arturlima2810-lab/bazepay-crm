import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { openDatabase, createUser } from '../server/db.mjs';

const args = process.argv.slice(2);
const arg = flag => { const i = args.indexOf(flag); return i < 0 ? undefined : args[i + 1]; };
const email = arg('--email');
const name = arg('--name');
if (!email || !name) {
  console.error('Uso: npm run admin -- --email seu-email@empresa.com --name "Seu nome"');
  process.exit(1);
}
if (!process.stdin.isTTY) {
  console.error('Abra um terminal interativo. A senha não pode ser enviada como argumento ou gravada no histórico.');
  process.exit(1);
}
const muted = new Writable({ write(_chunk, _encoding, done) { done(); } });
const rl = createInterface({ input: process.stdin, output: muted, terminal: true });
let db;
try {
  process.stdout.write('Senha do administrador (mínimo 12 caracteres, entrada oculta): ');
  const password = await rl.question('');
  process.stdout.write('\nConfirme a senha: ');
  const confirmation = await rl.question('');
  process.stdout.write('\n');
  if (password !== confirmation) throw new Error('As senhas não coincidem.');
  db = openDatabase(process.env.CRM_DB_PATH || './var/crm.sqlite');
  if (db.prepare("SELECT 1 FROM users WHERE role='admin'").get()) {
    throw new Error('Já existe administrador. Este comando serve somente para o primeiro acesso.');
  }
  createUser(db, { name, email, role: 'admin', password });
  console.log('Administrador criado. Abra o CRM e entre com o e-mail informado.');
} catch (error) {
  console.error(error.code === 'ERR_SQLITE_ERROR' ? 'Não foi possível criar o administrador. Verifique se esse e-mail já existe.' : error.message);
  process.exitCode = 1;
} finally {
  rl.close();
  db?.close();
}
