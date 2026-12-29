import { randomUUID } from 'node:crypto';

const STAGES = new Set(['lead', 'conversa', 'onboarding', 'ativo', 'perdido']);
const CONFIRMED = new Set(['accepted', 'sent', 'delivered', 'read']);
const CONTENT = new Set(['text', 'image', 'audio', 'video', 'document', 'sticker']);
const group = row => row.chat_type === 'group' || /@g\.us$/i.test(row.external_id || '');
const hasTable = (db, name) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
const atIso = value => {
  const date = value === undefined ? new Date() : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new TypeError('Invalid operations timestamp.');
  return date.toISOString();
};
const optionsFor = ({ inactiveDays = 7, now } = {}) => ({
  inactiveDays: Number.isFinite(Number(inactiveDays)) && Number(inactiveDays) > 0 ? Math.min(Number(inactiveDays), 3650) : 7,
  now: Date.parse(atIso(now)),
});
const conversationRow = (db, id) => db.prepare('SELECT c.*,p.stage,p.chat_type,p.external_id,p.created_at AS contact_created_at FROM conversations c JOIN contacts p ON p.id=c.contact_id WHERE c.id=?').get(id);
const originPublic = row => row ? { conversationId: row.conversation_id, managerId: row.manager_id, managerName: row.manager_name, recordedAt: row.recorded_at, source: row.source } : null;
const originFor = (db, id) => {
  const row = db.prepare('SELECT o.*,u.name AS manager_name FROM conversation_origins o JOIN users u ON u.id=o.manager_id WHERE o.conversation_id=?').get(id);
  return originPublic(row);
};
const eventPublic = row => row && ({ id: row.id, contactId: row.contact_id, conversationId: row.conversation_id, fromStage: row.from_stage, toStage: row.to_stage, creditedManagerId: row.credited_manager_id, actorId: row.actor_id, source: row.source, createdAt: row.created_at });

/** Call once after openDatabase(), before receiving events. Existing origins are
 * observations made at deployment time (baseline), never reconstructed history. */
export function initOperations(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS conversation_origins (
      conversation_id TEXT PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
      manager_id TEXT NOT NULL REFERENCES users(id), recorded_at TEXT NOT NULL,
      source TEXT NOT NULL CHECK(source IN ('created','baseline')));
    CREATE INDEX IF NOT EXISTS conversation_origin_manager ON conversation_origins(manager_id);
    CREATE TRIGGER IF NOT EXISTS conversation_origin_no_update BEFORE UPDATE ON conversation_origins
      BEGIN SELECT RAISE(ABORT,'Conversation origins are immutable'); END;
    CREATE TABLE IF NOT EXISTS contact_stage_events (
      id TEXT PRIMARY KEY, contact_id TEXT NOT NULL REFERENCES contacts(id),
      conversation_id TEXT NOT NULL REFERENCES conversations(id),
      from_stage TEXT NOT NULL CHECK(from_stage IN ('lead','conversa','onboarding','ativo','perdido')),
      to_stage TEXT NOT NULL CHECK(to_stage IN ('lead','conversa','onboarding','ativo','perdido')),
      credited_manager_id TEXT NOT NULL REFERENCES users(id), actor_id TEXT REFERENCES users(id),
      source TEXT NOT NULL CHECK(source IN ('automatic','manual')), created_at TEXT NOT NULL,
      CHECK(from_stage<>to_stage));
    CREATE INDEX IF NOT EXISTS contact_stage_credit ON contact_stage_events(credited_manager_id,to_stage,contact_id);
    CREATE INDEX IF NOT EXISTS contact_stage_conversation ON contact_stage_events(conversation_id,created_at);
    CREATE TRIGGER IF NOT EXISTS contact_stage_event_no_delete BEFORE DELETE ON contact_stage_events
      BEGIN SELECT RAISE(ABORT,'Stage events cannot be deleted'); END;
    CREATE TRIGGER IF NOT EXISTS contact_stage_event_credit_immutable BEFORE UPDATE ON contact_stage_events
      WHEN NEW.id<>OLD.id OR NEW.from_stage<>OLD.from_stage OR NEW.to_stage<>OLD.to_stage
        OR NEW.credited_manager_id<>OLD.credited_manager_id OR NEW.actor_id IS NOT OLD.actor_id
        OR NEW.source<>OLD.source OR NEW.created_at<>OLD.created_at
      BEGIN SELECT RAISE(ABORT,'Stage event evidence is immutable'); END;
  `);
  db.prepare("INSERT OR IGNORE INTO conversation_origins(conversation_id,manager_id,recorded_at,source) SELECT c.id,h.manager_id,?,'baseline' FROM conversations c JOIN channels h ON h.id=c.channel_id").run(atIso());
}

/** Call inside conversation creation's transaction. Repeated calls never replace
 * the initial owner, even after assignment or channel ownership changes. */
export function recordConversationOrigin(db, conversationId, { source = 'created', at } = {}) {
  if (!['created', 'baseline'].includes(source)) throw new TypeError('Invalid origin source.');
  db.prepare('INSERT OR IGNORE INTO conversation_origins(conversation_id,manager_id,recorded_at,source) SELECT c.id,h.manager_id,?,? FROM conversations c JOIN channels h ON h.id=c.channel_id WHERE c.id=?').run(atIso(at), source, conversationId);
  return originFor(db, conversationId);
}

/** Record a validated contact edit in its transaction (before/after UPDATE is
 * supported). Credit belongs to the assignee NOW; actor is the actual editor. */
export function recordStageChange(db, { contactId, conversationId, fromStage, toStage, actorId = null, source = 'manual', at } = {}) {
  if (!STAGES.has(fromStage) || !STAGES.has(toStage) || !['manual', 'automatic'].includes(source)) throw new TypeError('Invalid stage event.');
  if (fromStage === toStage) return null;
  if (source === 'automatic' && (fromStage !== 'lead' || toStage !== 'conversa')) throw new TypeError('Automatic changes only acknowledge a first reply.');
  const conversation = conversationRow(db, conversationId);
  if (!conversation || conversation.contact_id !== contactId) throw new TypeError('Stage event conversation does not match contact.');
  if (group(conversation)) return null;
  const id = randomUUID();
  db.prepare('INSERT INTO contact_stage_events(id,contact_id,conversation_id,from_stage,to_stage,credited_manager_id,actor_id,source,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(id, contactId, conversationId, fromStage, toStage, conversation.assignee_id, actorId, source, atIso(at));
  return eventPublic(db.prepare('SELECT * FROM contact_stage_events WHERE id=?').get(id));
}

/** Call ONLY for a newly stored live outgoing message or its first confirmed
 * acknowledgement/echo; never during bootstrap, backfill or duplicate replay.
 * Pass at=message.created_at for acknowledgements (not the acknowledgement time).
 * newMessage:true is reserved for a freshly INSERTed live message, to tolerate
 * provider second-resolution timestamps preceding a metadata baseline by milliseconds.
 * Does not create messages or financial/commercial evidence beyond lead→conversa. */
export function recordConversationActivity(db, { conversationId, direction, type, status, historical = false, newMessage = false, at } = {}) {
  if (historical || direction !== 'out' || !CONTENT.has(type) || !CONFIRMED.has(status)) return null;
  const conversation = conversationRow(db, conversationId);
  if (!conversation || group(conversation) || conversation.stage !== 'lead') return null;
  const createdAt = atIso(at);
  const origin = originFor(db, conversationId);
  if (origin?.source === 'baseline' && createdAt < origin.recordedAt && newMessage !== true) return null;
  // A delayed acknowledgement cannot undo a later explicit human decision.
  if (db.prepare("SELECT 1 FROM contact_stage_events WHERE contact_id=? AND source='manual' AND created_at>=? LIMIT 1").get(conversation.contact_id, createdAt)) return null;
  // An echo can create the evidence on a temporary LID contact before send
  // reconciliation moves it here. Apply that same evidence, retaining its credit
  // and timestamp, instead of leaving the canonical contact at lead or duplicating it.
  const existing = db.prepare("SELECT * FROM contact_stage_events WHERE contact_id=? AND conversation_id=? AND source='automatic' AND from_stage='lead' AND to_stage='conversa' AND created_at>=? ORDER BY created_at DESC,id DESC LIMIT 1").get(conversation.contact_id, conversationId, createdAt);
  db.exec('SAVEPOINT operations_activity');
  try {
    const result = db.prepare("UPDATE contacts SET stage='conversa' WHERE id=? AND stage='lead'").run(conversation.contact_id);
    const event = result.changes ? existing ? eventPublic(existing) : recordStageChange(db, { contactId: conversation.contact_id, conversationId, fromStage: 'lead', toStage: 'conversa', source: 'automatic', at: createdAt }) : null;
    db.exec('RELEASE operations_activity');
    return event;
  } catch (error) { db.exec('ROLLBACK TO operations_activity'); db.exec('RELEASE operations_activity'); throw error; }
}

const usableActivityMessages = messages => messages.filter(message => message.direction === 'in' || message.direction === 'out' && CONTENT.has(message.type) && CONFIRMED.has(message.status));
const lastActivityAt = messages => {
  const at = usableActivityMessages(messages)[0]?.created_at;
  return Number.isFinite(Date.parse(at)) ? new Date(at).toISOString() : null;
};
function operationalStatus(conversation, messages, { inactiveDays, now }) {
  if (group(conversation)) return null;
  const usable = usableActivityMessages(messages);
  const latest = usable[0]; // Arrival order breaks ties in provider timestamps.
  const lastActivityAt = latest?.created_at || conversation.contact_created_at;
  if (Number.isFinite(Date.parse(lastActivityAt)) && now - Date.parse(lastActivityAt) >= inactiveDays * 86400000) return 'inativo';
  if (!usable.some(message => message.direction === 'out')) return 'novo';
  return latest?.direction === 'in' ? 'aguardando' : 'em_conversa';
}

/** Projection for publicConversation(), after that API authorizes the row. Only
 * origin name/ID is disclosed, never an extra users/email/credentials collection. */
export function getConversationOperations(db, conversationId, options = {}) {
  const conversation = conversationRow(db, conversationId);
  if (!conversation) return null;
  const messages = db.prepare("SELECT direction,type,status,created_at,id FROM messages WHERE conversation_id=? AND direction IN ('in','out') ORDER BY created_at DESC,rowid DESC").all(conversationId);
  return { operationalStatus: operationalStatus(conversation, messages, optionsFor(options)), lastActivityAt: lastActivityAt(messages), commercialStage: group(conversation) ? null : conversation.stage, origin: originFor(db, conversationId) };
}

/** Echo/LID reconciliation only: both rows must already represent the same
 * channel. Move references, retaining every credit, actor, stage and timestamp.
 * Destination origin wins. Caller can then remove the empty source entities. */
export function remapConversationOperations(db, sourceConversationId, destinationConversationId) {
  if (sourceConversationId === destinationConversationId) return { eventsMoved: 0, originMoved: false };
  const source = conversationRow(db, sourceConversationId), destination = conversationRow(db, destinationConversationId);
  if (!source || !destination || source.channel_id !== destination.channel_id || group(source) !== group(destination)) throw new TypeError('Operations merge requires matching channel and chat type.');
  db.exec('SAVEPOINT operations_remap');
  try {
    const existing = originFor(db, destinationConversationId), origin = originFor(db, sourceConversationId);
    if (!existing && origin) db.prepare('INSERT INTO conversation_origins(conversation_id,manager_id,recorded_at,source) VALUES(?,?,?,?)').run(destinationConversationId, origin.managerId, origin.recordedAt, origin.source);
    const result = db.prepare('UPDATE contact_stage_events SET contact_id=?,conversation_id=? WHERE conversation_id=?').run(destination.contact_id, destinationConversationId, sourceConversationId);
    db.prepare('DELETE FROM conversation_origins WHERE conversation_id=?').run(sourceConversationId);
    db.exec('RELEASE operations_remap');
    return { eventsMoved: Number(result.changes), originMoved: !existing && !!origin };
  } catch (error) { db.exec('ROLLBACK TO operations_remap'); db.exec('RELEASE operations_remap'); throw error; }
}

/** Counts are lifetime evidence available in SQLite, without an invented time
 * window. Message counts follow CURRENT assignee; activation/origin credits and
 * ticket creation follow their recorded owner even after transfer/archive. */
export function getOperationsSnapshot(db, user, options = {}) {
  const settings = optionsFor(options);
  const viewer = user?.id && db.prepare("SELECT * FROM users WHERE id=? AND active=1 AND approval_status='approved'").get(user.id);
  const empty = { inactiveDays: settings.inactiveDays, metricsByManager: [], origins: [], conversationOperations: [] };
  if (!viewer || viewer.archived_at) return empty;
  const all = viewer.role === 'admin';
  const people = all ? db.prepare("SELECT id,name FROM users WHERE approval_status='approved' ORDER BY name,id").all() : [viewer];
  const conversations = db.prepare(`SELECT c.*,p.stage,p.chat_type,p.external_id,p.created_at AS contact_created_at FROM conversations c JOIN contacts p ON p.id=c.contact_id ${all ? '' : 'WHERE c.assignee_id=?'}`).all(...(all ? [] : [viewer.id])).filter(row=>!options.conversationAllowed||options.conversationAllowed(viewer,row));
  const messages = db.prepare(`SELECT m.id,m.conversation_id,m.direction,m.type,m.status,m.created_at FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE m.direction IN ('in','out') ${all ? '' : 'AND c.assignee_id=?'} ORDER BY m.created_at DESC,m.rowid DESC`).all(...(all ? [] : [viewer.id]));
  const byConversation = new Map();
  for (const message of messages) { if (!byConversation.has(message.conversation_id)) byConversation.set(message.conversation_id, []); byConversation.get(message.conversation_id).push(message); }
  const originRows = db.prepare(`SELECT o.*,u.name AS manager_name,c.contact_id,c.assignee_id,p.chat_type,p.external_id FROM conversation_origins o JOIN users u ON u.id=o.manager_id JOIN conversations c ON c.id=o.conversation_id JOIN contacts p ON p.id=c.contact_id ${all ? '' : 'WHERE o.manager_id=? OR c.assignee_id=?'}`).all(...(all ? [] : [viewer.id, viewer.id]));
  const originsByConversation = new Map(originRows.map(row => [row.conversation_id, originPublic(row)]));
  const metricsByManager = people.map(person => {
    const assigned = conversations.filter(conversation => conversation.assignee_id === person.id), direct = assigned.filter(conversation => !group(conversation));
    const contacts = new Map(direct.map(conversation => [conversation.contact_id, conversation]));
    const operationalCounts = { novo: 0, em_conversa: 0, aguardando: 0, inativo: 0 }, stageCounts = { lead: 0, conversa: 0, onboarding: 0, ativo: 0, perdido: 0 };
    let receivedMessages = 0, sentMessages = 0;
    for (const conversation of direct) {
      const rows = byConversation.get(conversation.id) || [];
      operationalCounts[operationalStatus(conversation, rows, settings)]++;
      receivedMessages += rows.filter(row => row.direction === 'in').length;
      sentMessages += rows.filter(row => row.direction === 'out' && CONTENT.has(row.type) && CONFIRMED.has(row.status)).length;
    }
    for (const contact of contacts.values()) if (Object.hasOwn(stageCounts, contact.stage)) stageCounts[contact.stage]++;
    const creditedOrigins = originRows.filter(row => row.manager_id === person.id && !group(row));
    const originCount = source => new Set(creditedOrigins.filter(row => !source || row.source === source).map(row => row.contact_id)).size;
    const activationsRecorded = Number(db.prepare("SELECT COUNT(DISTINCT contact_id) AS n FROM contact_stage_events WHERE credited_manager_id=? AND to_stage='ativo'").get(person.id).n);
    const ticketRows = hasTable(db, 'tickets') ? db.prepare('SELECT status FROM tickets WHERE created_by_id=?').all(person.id) : [];
    return { managerId: person.id, managerName: person.name, contacts: contacts.size, totalConversations: direct.length, groupConversations: assigned.length - direct.length, operationalCounts, stageCounts, receivedMessages, sentMessages, activationsRecorded, contactsOrigin: { created: originCount('created'), baseline: originCount('baseline'), total: originCount() }, openTickets: ticketRows.filter(ticket => ticket.status !== 'resolved').length, resolvedTickets: ticketRows.filter(ticket => ticket.status === 'resolved').length };
  });
  const conversationOperations = conversations.map(conversation => ({ conversationId: conversation.id, operationalStatus: operationalStatus(conversation, byConversation.get(conversation.id) || [], settings), lastActivityAt: lastActivityAt(byConversation.get(conversation.id) || []), commercialStage: group(conversation) ? null : conversation.stage, origin: originsByConversation.get(conversation.id) || null }));
  return { inactiveDays: settings.inactiveDays, metricsByManager, origins: conversationOperations.map(conversation => conversation.origin).filter(Boolean), conversationOperations };
}
