import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, chmodSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';

export const now = () => new Date().toISOString();
export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  return `scrypt:${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}
export function checkPassword(password, hash) {
  try {
    const [algorithm, salt, digest] = hash.split(':');
    if (algorithm !== 'scrypt' || !salt || !digest) return false;
    const expected = Buffer.from(digest, 'hex');
    const actual = scryptSync(password, salt, 64);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch { return false; }
}
export function publicUser(row) {
  return row ? { id: row.id, name: row.name, email: row.email, role: row.role, active: !!row.active, approvalStatus: row.approval_status || 'approved', archivedAt: row.archived_at || null } : null;
}
export function createUser(db, { name, email, role = 'manager', password, approvalStatus = 'approved' }) {
  if (!['admin', 'manager'].includes(role)) throw new Error('Perfil inválido.');
  if (!['pending', 'approved'].includes(approvalStatus) || (role === 'admin' && approvalStatus !== 'approved')) throw new Error('Aprovação inválida.');
  if (typeof password !== 'string' || password.length < 12 || password.length > 256) throw new Error('A senha precisa ter entre 12 e 256 caracteres.');
  if (typeof name !== 'string' || !name.trim() || name.length > 120) throw new Error('Nome inválido.');
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new Error('E-mail inválido.');
  const id = randomUUID();
  db.prepare('INSERT INTO users(id,name,email,role,password_hash,active,created_at,approval_status) VALUES(?,?,?,?,?,?,?,?)').run(id, name.trim(), email.trim().toLowerCase(), role, hashPassword(password), approvalStatus === 'approved' ? 1 : 0, now(), approvalStatus);
  return publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(id));
}

export function openDatabase(path) {
  if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  if (path !== ':memory:') for (const file of [path, `${path}-wal`, `${path}-shm`]) if (existsSync(file)) chmodSync(file, 0o600);
  db.exec(`PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      role TEXT NOT NULL CHECK(role IN ('admin','manager')), password_hash TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
    CREATE TABLE IF NOT EXISTS admin_provisioning_batches (
      batch_id TEXT PRIMARY KEY, manifest_hash TEXT NOT NULL, applied_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS admin_invitations (
      token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
      batch_id TEXT NOT NULL REFERENCES admin_provisioning_batches(batch_id),
      activation_required INTEGER NOT NULL CHECK(activation_required IN (0,1)),
      expires_at INTEGER NOT NULL, consumed_at TEXT, revoked_at TEXT, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS admin_invitation_user ON admin_invitations(user_id);
    CREATE TABLE IF NOT EXISTS registration_limits (
      bucket TEXT PRIMARY KEY, window_start INTEGER NOT NULL, attempts INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS channels (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, display_phone TEXT NOT NULL,
      manager_id TEXT NOT NULL REFERENCES users(id), phone_number_id TEXT UNIQUE,
      verified INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS contacts (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT, external_id TEXT,
      niche TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT 'WhatsApp',
      stage TEXT NOT NULL DEFAULT 'lead' CHECK(stage IN ('lead','conversa','onboarding','ativo','perdido')),
      monthly_volume_cents INTEGER, tags TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL,
      CHECK(phone IS NOT NULL OR external_id IS NOT NULL));
    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY, contact_id TEXT NOT NULL REFERENCES contacts(id), channel_id TEXT NOT NULL REFERENCES channels(id),
      assignee_id TEXT NOT NULL REFERENCES users(id), last_message_at TEXT, last_customer_message_at TEXT,
      unread_count INTEGER NOT NULL DEFAULT 0, UNIQUE(contact_id,channel_id));
    CREATE INDEX IF NOT EXISTS conversation_scope ON conversations(assignee_id,channel_id);
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id), channel_id TEXT NOT NULL REFERENCES channels(id), direction TEXT NOT NULL,
      type TEXT NOT NULL, text TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL,
      provider_id TEXT, client_request_id TEXT, error TEXT,
      UNIQUE(conversation_id, client_request_id));
    CREATE UNIQUE INDEX IF NOT EXISTS messages_provider ON messages(channel_id,provider_id) WHERE provider_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS messages_page ON messages(conversation_id,created_at,id);
    CREATE TABLE IF NOT EXISTS message_reaction_events (
      channel_id TEXT NOT NULL REFERENCES channels(id),provider_id TEXT NOT NULL,
      chat_id TEXT NOT NULL,chat_id_alt TEXT,target_provider_id TEXT NOT NULL,target_from_me INTEGER NOT NULL,
      sender_id TEXT,sender_id_alt TEXT,sender_name TEXT,from_me INTEGER NOT NULL,emoji TEXT NOT NULL,
      occurred_at TEXT,timestamp_source TEXT NOT NULL,received_at TEXT NOT NULL,
      PRIMARY KEY(channel_id,provider_id));
    CREATE INDEX IF NOT EXISTS reaction_event_target ON message_reaction_events(channel_id,target_provider_id);
    CREATE TABLE IF NOT EXISTS message_reactions (
      channel_id TEXT NOT NULL REFERENCES channels(id),chat_id TEXT NOT NULL,target_provider_id TEXT NOT NULL,actor_key TEXT NOT NULL,
      message_id TEXT REFERENCES messages(id) ON DELETE CASCADE,sender_id TEXT,sender_name TEXT,from_me INTEGER NOT NULL,
      emoji TEXT NOT NULL,occurred_at TEXT,event_id TEXT NOT NULL,
      PRIMARY KEY(channel_id,chat_id,target_provider_id,actor_key));
    CREATE INDEX IF NOT EXISTS reaction_message ON message_reactions(message_id);
    CREATE TABLE IF NOT EXISTS message_status_events (
      channel_id TEXT NOT NULL REFERENCES channels(id), provider_id TEXT NOT NULL,
      status TEXT NOT NULL, occurred_at TEXT NOT NULL, error TEXT,
      UNIQUE(channel_id,provider_id,status,occurred_at));
    CREATE TABLE IF NOT EXISTS webhook_events (
      digest TEXT PRIMARY KEY, payload TEXT NOT NULL, received_at TEXT NOT NULL, processed_at TEXT);
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY, manager_id TEXT NOT NULL REFERENCES users(id), title TEXT NOT NULL,
      due_at TEXT NOT NULL, completed_at TEXT, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS activity (
      id TEXT PRIMARY KEY, actor_id TEXT REFERENCES users(id), conversation_id TEXT REFERENCES conversations(id),
      manager_id TEXT REFERENCES users(id), kind TEXT NOT NULL, description TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS activity_time ON activity(created_at);
    CREATE TABLE IF NOT EXISTS activity_message_context (
      activity_id TEXT PRIMARY KEY REFERENCES activity(id) ON DELETE CASCADE,
      message_id TEXT NOT NULL UNIQUE REFERENCES messages(id), sender_name TEXT, sender_id TEXT,
      conversation_name TEXT NOT NULL, chat_type TEXT NOT NULL CHECK(chat_type IN ('direct','group')),
      channel_name TEXT NOT NULL);
    CREATE TRIGGER IF NOT EXISTS activity_message_context_no_update BEFORE UPDATE ON activity_message_context
      BEGIN SELECT RAISE(ABORT,'Message activity context is immutable'); END;
    CREATE TABLE IF NOT EXISTS tickets (
      number INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
      created_by_id TEXT NOT NULL REFERENCES users(id), created_by_name TEXT NOT NULL,
      title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 160),
      description TEXT NOT NULL CHECK(length(description) BETWEEN 1 AND 8000),
      priority TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN ('normal','high','urgent')),
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','in_progress','waiting','resolved')),
      department TEXT NOT NULL DEFAULT 'Triagem' CHECK(length(department) BETWEEN 1 AND 80),
      assigned_to_id TEXT REFERENCES users(id), contact_id TEXT REFERENCES contacts(id),
      seller_name TEXT, seller_phone TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      resolved_at TEXT, resolution TEXT,
      client_request_id TEXT NOT NULL, request_digest TEXT NOT NULL,
      UNIQUE(created_by_id,client_request_id));
    CREATE INDEX IF NOT EXISTS ticket_creator ON tickets(created_by_id,updated_at DESC,number DESC);
    CREATE TABLE IF NOT EXISTS ticket_events (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
      ticket_id TEXT NOT NULL REFERENCES tickets(id), actor_id TEXT NOT NULL REFERENCES users(id),
      actor_name TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, created_at TEXT NOT NULL,
      client_request_id TEXT, request_digest TEXT,
      UNIQUE(ticket_id,actor_id,client_request_id));
    CREATE INDEX IF NOT EXISTS ticket_event_order ON ticket_events(ticket_id,sequence);
    CREATE TRIGGER IF NOT EXISTS ticket_identity_immutable BEFORE UPDATE OF id,number,created_by_id,created_by_name,client_request_id ON tickets
      WHEN NEW.id<>OLD.id OR NEW.number<>OLD.number OR NEW.created_by_id<>OLD.created_by_id OR NEW.created_by_name<>OLD.created_by_name OR NEW.client_request_id<>OLD.client_request_id
      BEGIN SELECT RAISE(ABORT,'Ticket identity is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS ticket_no_delete BEFORE DELETE ON tickets BEGIN SELECT RAISE(ABORT,'Tickets cannot be deleted'); END;
    CREATE TRIGGER IF NOT EXISTS ticket_event_no_update BEFORE UPDATE ON ticket_events BEGIN SELECT RAISE(ABORT,'Ticket events are immutable'); END;
    CREATE TRIGGER IF NOT EXISTS ticket_event_no_delete BEFORE DELETE ON ticket_events BEGIN SELECT RAISE(ABORT,'Ticket events are immutable'); END;
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      device_id TEXT NOT NULL, endpoint TEXT NOT NULL UNIQUE, expiration_time INTEGER,
      p256dh TEXT NOT NULL, auth TEXT NOT NULL, session_hash TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(user_id,device_id));
    CREATE INDEX IF NOT EXISTS push_subscription_session ON push_subscriptions(session_hash);
    CREATE TABLE IF NOT EXISTS push_deliveries (
      id TEXT PRIMARY KEY, subscription_id TEXT NOT NULL REFERENCES push_subscriptions(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id), conversation_id TEXT REFERENCES conversations(id),
      event_key TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at INTEGER NOT NULL,
      created_at TEXT NOT NULL, finished_at TEXT, last_error TEXT,
      UNIQUE(subscription_id,event_key));
    CREATE INDEX IF NOT EXISTS push_delivery_due ON push_deliveries(status,next_attempt_at);
  `);
  transaction(db, () => {
    const userColumns = new Set(db.prepare('PRAGMA table_info(users)').all().map(row => row.name));
    if (!userColumns.has('approval_status')) {
      db.exec("ALTER TABLE users ADD COLUMN approval_status TEXT NOT NULL DEFAULT 'approved' CHECK(approval_status IN ('pending','approved'))");
    }
    if (!userColumns.has('admin_activation_required')) db.exec('ALTER TABLE users ADD COLUMN admin_activation_required INTEGER NOT NULL DEFAULT 0 CHECK(admin_activation_required IN (0,1))');
    if (!userColumns.has('archived_at')) db.exec('ALTER TABLE users ADD COLUMN archived_at TEXT');
  });
  // Additive migration: preserve every existing message and conversation.
  const columns = new Set(db.prepare('PRAGMA table_info(messages)').all().map(row => row.name));
  for (const [name, type] of Object.entries({ media_key: 'TEXT', media_mime: 'TEXT', media_name: 'TEXT', media_size: 'INTEGER', media_seconds: 'REAL', media_ptt: 'INTEGER', media_error: 'TEXT', media_pending: 'INTEGER NOT NULL DEFAULT 0', media_view_once: 'INTEGER NOT NULL DEFAULT 0', request_digest: 'TEXT', sender_id: 'TEXT', sender_name: 'TEXT' })) {
    if (!columns.has(name)) db.exec(`ALTER TABLE messages ADD COLUMN ${name} ${type}`);
  }
  if (!columns.has('is_historical')) transaction(db, () => {
    db.exec('ALTER TABLE messages ADD COLUMN is_historical INTEGER NOT NULL DEFAULT 0');
    // Pre-measurement messages cannot create new conversions through delayed receipts,
    // including imported messages whose device timestamps are ahead of the server.
    db.exec('UPDATE messages SET is_historical=1');
  });
  const contactColumns = new Set(db.prepare('PRAGMA table_info(contacts)').all().map(row => row.name));
  if (!contactColumns.has('chat_type')) db.exec("ALTER TABLE contacts ADD COLUMN chat_type TEXT NOT NULL DEFAULT 'direct' CHECK(chat_type IN ('direct','group'))");
  for (const contact of db.prepare("SELECT id,external_id FROM contacts WHERE chat_type='direct' AND external_id LIKE '%@g.us'").all()) {
    if (/^\d+(?:-\d+)?@g\.us$/.test(contact.external_id)) db.prepare("UPDATE contacts SET chat_type='group' WHERE id=?").run(contact.id);
  }
  return db;
}

export function transaction(db, operation) {
  db.exec('BEGIN IMMEDIATE');
  try { const value = operation(); db.exec('COMMIT'); return value; }
  catch (error) { db.exec('ROLLBACK'); throw error; }
}
