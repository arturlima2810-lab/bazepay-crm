import {randomUUID} from 'node:crypto';

const GROUP=/^\d{1,30}(?:-\d{1,30})?@g\.us$/;
const PERSON=/^\d{1,30}(?::\d+)?@(?:s\.whatsapp\.net|lid|hosted|hosted\.lid)$/;
const CONTENT=new Set(['text','image','audio','video','document','sticker']);
const CONFIRMED=new Set(['accepted','sent','delivered','read']);
const KINDS=new Set(['unclassified','seller','internal','partner','supplier']);
const PRIORITIES=new Set(['low','normal','high','urgent','critical']);
export class GroupOperationsError extends Error{constructor(status,code,message){super(message);this.status=status;this.code=code;}}
const fail=(status,code,message)=>{throw new GroupOperationsError(status,code,message);};
const stamp=value=>{const d=value===undefined?new Date():new Date(value);if(!Number.isFinite(d.getTime()))fail(400,'INVALID_GROUP_DATE','Data inválida.');return d.toISOString();};
const plain=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
const normalizedId=value=>typeof value==='string'&&PERSON.test(value)?value.replace(/:\d+(?=@)/,''):null;
const hasTable=(db,name)=>!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
const sharedProviders=new WeakMap();
export function registerSharedGroupAccess(db,provider){
  if(!provider||typeof provider.canAccessGroup!=='function'||typeof provider.canAccessConversation!=='function'||typeof provider.isSharedGroup!=='function')throw new TypeError('Invalid shared access provider.');
  sharedProviders.set(db,provider);return()=>{if(sharedProviders.get(db)===provider)sharedProviders.delete(db);};
}
function sharedGroup(db,id){return !!sharedProviders.get(db)&&db.prepare("SELECT 1 FROM managed_groups WHERE id=? AND kind='seller'").get(id)&&sharedProviders.get(db).isSharedGroup(id)===true;}
function sharedTeam(db,id){return sharedGroup(db,id)?sharedProviders.get(db).teamForGroup?.(id)||null:null;}
function conversationAccess(db,user,id){if(user.role==='admin')return true;const link=db.prepare('SELECT group_id FROM managed_group_links WHERE conversation_id=?').get(id);if(link&&sharedGroup(db,link.group_id))return sharedProviders.get(db).canAccessConversation(user,id)===true;return !!db.prepare('SELECT 1 FROM conversations WHERE id=? AND assignee_id=?').get(id,user.id);}

const defaults=()=>({configured:false,timeZone:'America/Sao_Paulo',weekdays:[1,2,3,4,5],startTime:'09:00',endTime:'18:00',holidays:[],teamIds:[],thresholdMinutes:{attention:5,late:10,critical:15,admin:30}});

export function initGroupOperations(db,{at}={}){
  const timestamp=stamp(at);
  db.exec(`CREATE TABLE IF NOT EXISTS managed_groups(
    id TEXT PRIMARY KEY,external_jid TEXT NOT NULL UNIQUE,name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'unclassified',seller_contact_id TEXT REFERENCES contacts(id),
    manager_id TEXT REFERENCES users(id),substitute_id TEXT REFERENCES users(id),priority TEXT NOT NULL DEFAULT 'normal',
    configured_at TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS managed_group_links(
    conversation_id TEXT PRIMARY KEY REFERENCES conversations(id),group_id TEXT NOT NULL REFERENCES managed_groups(id),linked_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS managed_group_link_group ON managed_group_links(group_id);
    CREATE TABLE IF NOT EXISTS group_operation_policy(id INTEGER PRIMARY KEY CHECK(id=1),value TEXT NOT NULL,updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS group_operation_migrations(name TEXT PRIMARY KEY,applied_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS group_operation_audit(
    sequence INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT NOT NULL UNIQUE,group_id TEXT REFERENCES managed_groups(id),
    actor_id TEXT REFERENCES users(id),actor_name TEXT,kind TEXT NOT NULL,before_json TEXT,after_json TEXT,reason TEXT,created_at TEXT NOT NULL);
    CREATE TRIGGER IF NOT EXISTS group_audit_no_update BEFORE UPDATE ON group_operation_audit BEGIN SELECT RAISE(ABORT,'Group audit is immutable');END;
    CREATE TRIGGER IF NOT EXISTS group_audit_no_delete BEFORE DELETE ON group_operation_audit BEGIN SELECT RAISE(ABORT,'Group audit is immutable');END;
    CREATE TABLE IF NOT EXISTS group_observed_messages(
    id TEXT PRIMARY KEY,group_id TEXT NOT NULL REFERENCES managed_groups(id),provider_id TEXT NOT NULL,
    sender_id TEXT,sender_name TEXT,type TEXT NOT NULL,text TEXT NOT NULL,created_at TEXT NOT NULL,
    first_observed_at TEXT NOT NULL,role TEXT NOT NULL,eligible INTEGER NOT NULL DEFAULT 0,
    historical INTEGER NOT NULL DEFAULT 0,UNIQUE(group_id,provider_id));
    CREATE INDEX IF NOT EXISTS group_observed_time ON group_observed_messages(group_id,created_at);
    CREATE TABLE IF NOT EXISTS group_message_sources(
    message_id TEXT PRIMARY KEY REFERENCES messages(id),observed_id TEXT NOT NULL REFERENCES group_observed_messages(id));
    CREATE INDEX IF NOT EXISTS group_message_observation ON group_message_sources(observed_id);
    CREATE TABLE IF NOT EXISTS group_message_decisions(
    id TEXT PRIMARY KEY,observed_id TEXT NOT NULL REFERENCES group_observed_messages(id),group_id TEXT NOT NULL REFERENCES managed_groups(id),
    actor_id TEXT NOT NULL REFERENCES users(id),actor_name TEXT NOT NULL,decision TEXT NOT NULL,reason TEXT NOT NULL,created_at TEXT NOT NULL,
    UNIQUE(observed_id,decision));
    CREATE INDEX IF NOT EXISTS group_decision_time ON group_message_decisions(group_id,created_at);
    CREATE TRIGGER IF NOT EXISTS group_decision_no_update BEFORE UPDATE ON group_message_decisions BEGIN SELECT RAISE(ABORT,'Group decisions are immutable');END;
    CREATE TRIGGER IF NOT EXISTS group_decision_no_delete BEFORE DELETE ON group_message_decisions BEGIN SELECT RAISE(ABORT,'Group decisions are immutable');END;
    CREATE TABLE IF NOT EXISTS group_service_episodes(
    id TEXT PRIMARY KEY,group_id TEXT NOT NULL REFERENCES managed_groups(id),opening_message_id TEXT NOT NULL UNIQUE REFERENCES group_observed_messages(id),
    last_message_id TEXT REFERENCES group_observed_messages(id),manager_id TEXT REFERENCES users(id),priority TEXT NOT NULL,
    opened_at TEXT NOT NULL,first_response_at TEXT,resolved_at TEXT,resolved_by_id TEXT REFERENCES users(id),
    first_response_seconds REAL,resolution_seconds REAL,within_sla INTEGER,pending INTEGER NOT NULL DEFAULT 1,
    superseded INTEGER NOT NULL DEFAULT 0,policy_json TEXT NOT NULL,created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS group_episode_pending ON group_service_episodes(group_id,pending,superseded);`);
  db.prepare('INSERT OR IGNORE INTO group_operation_policy(id,value,updated_at) VALUES(1,?,?)').run(JSON.stringify(defaults()),timestamp);
  // Preserve all source contacts, conversation IDs, messages and their access rules.
  for(const row of db.prepare("SELECT c.id FROM conversations c JOIN contacts p ON p.id=c.contact_id WHERE p.chat_type='group' OR p.external_id LIKE '%@g.us'").all())observeGroupConversation(db,row.id,{at:timestamp});
  if(!db.prepare("SELECT 1 FROM group_operation_migrations WHERE name='group_baseline_v1'").get()){
    for(const row of db.prepare('SELECT m.id FROM messages m JOIN managed_group_links l ON l.conversation_id=m.conversation_id ORDER BY m.created_at,m.rowid').all())observeGroupMessage(db,row.id,{historical:true,at:timestamp,rebuild:false});
    db.prepare("INSERT INTO group_operation_migrations(name,applied_at) VALUES('group_baseline_v1',?)").run(timestamp);
  }
}

function viewer(db,user,{system=false}={}){
  if(system&&user?.id==='system'&&user?.role==='admin')return user;
  const account=user?.id&&db.prepare("SELECT * FROM users WHERE id=? AND active=1 AND approval_status='approved' AND admin_activation_required=0 AND archived_at IS NULL").get(user.id);
  if(!account||account.role!=='admin'&&developer(db,account.id))fail(403,'GROUP_ACCESS_DENIED','Acesso indisponível.');return account;
}
function admin(db,user){const actor=viewer(db,user);if(actor.role!=='admin')fail(403,'GROUP_ADMIN_REQUIRED','Apenas administradores podem alterar a gestão dos grupos.');return actor;}
const developer=(db,id)=>hasTable(db,'user_capabilities')&&!!db.prepare("SELECT 1 FROM user_capabilities WHERE user_id=? AND capability='developer'").get(id);
function audit(db,actor,groupId,kind,before,after,reason,at){db.prepare('INSERT INTO group_operation_audit(id,group_id,actor_id,actor_name,kind,before_json,after_json,reason,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(randomUUID(),groupId,actor?.id||null,actor?.name||null,kind,before===null?null:JSON.stringify(before),after===null?null:JSON.stringify(after),reason||null,at);}
function groupRow(db,id){const row=db.prepare('SELECT * FROM managed_groups WHERE id=?').get(id);if(!row)fail(404,'GROUP_NOT_FOUND','Grupo não encontrado.');return row;}
function linksFor(db,id,user){return db.prepare('SELECT c.*,h.manager_id AS channel_manager_id FROM managed_group_links l JOIN conversations c ON c.id=l.conversation_id JOIN channels h ON h.id=c.channel_id WHERE l.group_id=?').all(id).filter(row=>conversationAccess(db,user,row.id));}
function accessible(db,row,user){if(user.role==='admin')return true;if(sharedGroup(db,row.id))return sharedProviders.get(db).canAccessGroup(user,row.id)===true;return row.manager_id===user.id||row.substitute_id===user.id||!!db.prepare('SELECT 1 FROM managed_group_links l JOIN conversations c ON c.id=l.conversation_id WHERE l.group_id=? AND c.assignee_id=?').get(row.id,user.id);}
function publicGroup(db,row,user){
  const shared=!!sharedGroup(db,row.id),team=sharedTeam(db,row.id),links=linksFor(db,row.id,user),seller=row.seller_contact_id&&db.prepare('SELECT id,name,stage FROM contacts WHERE id=?').get(row.seller_contact_id);
  const name=id=>id?db.prepare('SELECT name FROM users WHERE id=?').get(id)?.name||null:null;
  const allChannels=db.prepare('SELECT COUNT(DISTINCT c.channel_id) AS n FROM managed_group_links l JOIN conversations c ON c.id=l.conversation_id WHERE l.group_id=?').get(row.id).n;
  return{id:row.id,name:row.name,externalId:row.external_jid,kind:row.kind,sellerContactId:row.seller_contact_id,sellerName:seller?.name||null,sellerStage:seller?.stage||null,managerId:shared?null:row.manager_id,managerName:shared?null:name(row.manager_id),substituteId:shared?null:row.substitute_id,substituteName:shared?null:name(row.substitute_id),shared,attendanceMode:shared?'shared':'individual',teamId:team?.id||null,teamName:team?.name||null,priority:row.priority,configuredAt:row.configured_at,createdAt:row.created_at,updatedAt:row.updated_at,conversationIds:links.map(link=>link.id),channelIds:[...new Set(links.map(link=>link.channel_id))],channelCount:user.role==='admin'?allChannels:new Set(links.map(link=>link.channel_id)).size,limitedAccess:user.role!=='admin'&&!links.length};
}
export function observeGroupConversation(db,conversationId,{at}={}){
  const source=db.prepare('SELECT c.*,p.external_id,p.name,p.chat_type FROM conversations c JOIN contacts p ON p.id=c.contact_id WHERE c.id=?').get(conversationId);
  if(!source||!GROUP.test(source.external_id||''))return null;
  const timestamp=stamp(at);let row=db.prepare('SELECT * FROM managed_groups WHERE external_jid=?').get(source.external_id);
  if(!row){const id=randomUUID();db.prepare('INSERT INTO managed_groups(id,external_jid,name,created_at,updated_at) VALUES(?,?,?,?,?)').run(id,source.external_id,source.name||'Grupo WhatsApp',timestamp,timestamp);row=groupRow(db,id);}
  else if(source.name&&source.name!=='Grupo WhatsApp'&&source.name!==source.external_id&&source.name!==row.name){db.prepare('UPDATE managed_groups SET name=?,updated_at=? WHERE id=?').run(source.name,timestamp,row.id);row=groupRow(db,row.id);}
  const linked=db.prepare('INSERT OR IGNORE INTO managed_group_links(conversation_id,group_id,linked_at) VALUES(?,?,?)').run(source.id,row.id,timestamp);
  if(linked.changes&&!sharedGroup(db,row.id)&&row.manager_id&&db.prepare("SELECT 1 FROM users WHERE id=? AND active=1 AND approval_status='approved' AND admin_activation_required=0 AND archived_at IS NULL").get(row.manager_id)&&!developer(db,row.manager_id)){
    db.prepare('UPDATE conversations SET assignee_id=? WHERE id=?').run(row.manager_id,source.id);
    audit(db,null,row.id,'source_linked',{assigneeId:source.assignee_id},{conversationId:source.id,managerId:row.manager_id},'Novo número vinculado ao grupo sob responsabilidade existente.',timestamp);
  }
  return row.id;
}
export function getGroupPolicy(db,user){const policy=JSON.parse(db.prepare('SELECT value FROM group_operation_policy WHERE id=1').get().value);if(user&&viewer(db,user).role!=='admin')return{...policy,teamIds:[]};return policy;}
const hour=value=>typeof value==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(value);
export function setGroupPolicy(db,user,input,{at}={}){
  const actor=admin(db,user);if(!plain(input)||Object.keys(input).some(key=>!['configured','timeZone','weekdays','startTime','endTime','holidays','teamIds','thresholdMinutes'].includes(key)))fail(400,'INVALID_GROUP_POLICY','Configuração de atendimento inválida.');
  const previous=getGroupPolicy(db),next={...previous,...input,thresholdMinutes:{...previous.thresholdMinutes,...input.thresholdMinutes}};
  if(typeof next.configured!=='boolean')fail(400,'INVALID_GROUP_POLICY','Informe se a medição está configurada.');
  try{if(typeof next.timeZone!=='string'||next.timeZone.length>80)throw 0;new Intl.DateTimeFormat('en',{timeZone:next.timeZone}).format();}catch{fail(400,'INVALID_GROUP_POLICY','Selecione uma região de horário válida.');}
  if(!Array.isArray(next.weekdays)||!next.weekdays.length||next.weekdays.length>7||next.weekdays.some(day=>!Number.isInteger(day)||day<1||day>7)||!hour(next.startTime)||!hour(next.endTime)||next.startTime>=next.endTime)fail(400,'INVALID_GROUP_POLICY','Defina dias e horário de expediente válidos, com início antes do fim.');
  next.weekdays=[...new Set(next.weekdays)].sort();
  if(!Array.isArray(next.holidays)||next.holidays.length>730||next.holidays.some(date=>typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date+'T00:00:00Z'))||new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date))fail(400,'INVALID_GROUP_POLICY','Use datas válidas para os feriados.');
  next.holidays=[...new Set(next.holidays)].sort();
  if(!Array.isArray(next.teamIds)||next.teamIds.length>500||next.teamIds.some(id=>!normalizedId(id)))fail(400,'INVALID_GROUP_POLICY','Informe identificadores válidos da equipe.');next.teamIds=[...new Set(next.teamIds.map(normalizedId))];
  const levels=['attention','late','critical','admin'];if(!plain(next.thresholdMinutes)||Object.keys(next.thresholdMinutes).some(key=>!levels.includes(key))||levels.some(key=>!Number.isFinite(next.thresholdMinutes[key])||next.thresholdMinutes[key]<=0||next.thresholdMinutes[key]>10080)||!levels.slice(1).every((key,i)=>next.thresholdMinutes[key]>next.thresholdMinutes[levels[i]]))fail(400,'INVALID_GROUP_POLICY','Os limites de SLA precisam ser positivos e crescentes.');
  const timestamp=stamp(at);if(JSON.stringify(previous)===JSON.stringify(next))return next;
  db.prepare('UPDATE group_operation_policy SET value=?,updated_at=? WHERE id=1').run(JSON.stringify(next),timestamp);audit(db,actor,null,'policy_changed',previous,next,null,timestamp);return next;
}
export function updateManagedGroup(db,user,id,input,{at}={}){
  const actor=admin(db,user),previous=groupRow(db,id),next={...previous};
  if(sharedGroup(db,id)&&plain(input)&&['managerId','substituteId'].some(key=>Object.hasOwn(input,key)))fail(409,'SHARED_GROUP_ASSIGNMENT','Transfira o atendimento na fila compartilhada. A responsabilidade do grupo é da equipe.');
  if(!plain(input)||!Object.keys(input).length||Object.keys(input).some(key=>!['kind','sellerContactId','managerId','substituteId','priority'].includes(key)))fail(400,'INVALID_GROUP_FIELD','Informe apenas os campos de gestão do grupo.');
  if(Object.hasOwn(input,'kind')){if(!KINDS.has(input.kind))fail(400,'INVALID_GROUP_KIND','Classificação do grupo inválida.');next.kind=input.kind;}
  if(Object.hasOwn(input,'priority')){if(!PRIORITIES.has(input.priority))fail(400,'INVALID_GROUP_PRIORITY','Prioridade inválida.');next.priority=input.priority;}
  if(Object.hasOwn(input,'sellerContactId')){next.seller_contact_id=input.sellerContactId||null;if(next.seller_contact_id){const seller=db.prepare("SELECT * FROM contacts WHERE id=? AND chat_type='direct'").get(next.seller_contact_id);if(!seller||GROUP.test(seller.external_id||''))fail(400,'INVALID_GROUP_SELLER','Selecione um seller individual existente.');}}
  for(const[key,field]of [['managerId','manager_id'],['substituteId','substitute_id']])if(Object.hasOwn(input,key)){next[field]=input[key]||null;if(next[field]&&(!db.prepare("SELECT 1 FROM users WHERE id=? AND active=1 AND approval_status='approved' AND admin_activation_required=0 AND archived_at IS NULL").get(next[field])||developer(db,next[field])))fail(400,'INVALID_GROUP_MANAGER','Selecione uma pessoa ativa e aprovada para a operação.');}
  if(next.manager_id&&next.manager_id===next.substitute_id)fail(400,'INVALID_GROUP_SUBSTITUTE','O substituto precisa ser outra pessoa.');
  if(next.kind!=='seller'&&next.seller_contact_id)fail(400,'INVALID_GROUP_SELLER','Somente grupos de seller podem ter esse vínculo.');
  const timestamp=stamp(at),fields=['kind','seller_contact_id','manager_id','substitute_id','priority'];
  if(fields.every(field=>previous[field]===next[field]))return publicGroup(db,previous,actor);
  db.prepare('UPDATE managed_groups SET kind=?,seller_contact_id=?,manager_id=?,substitute_id=?,priority=?,configured_at=COALESCE(configured_at,?),updated_at=? WHERE id=?').run(next.kind,next.seller_contact_id,next.manager_id,next.substitute_id,next.priority,timestamp,timestamp,id);
  // An explicit group responsibility transfer authorizes the same named manager
  // on every source conversation; no conversation/message ID or channel owner changes.
  if(Object.hasOwn(input,'managerId')&&next.manager_id)db.prepare('UPDATE conversations SET assignee_id=? WHERE id IN(SELECT conversation_id FROM managed_group_links WHERE group_id=?)').run(next.manager_id,id);
  audit(db,actor,id,'group_updated',Object.fromEntries(fields.map(field=>[field,previous[field]])),Object.fromEntries(fields.map(field=>[field,next[field]])),null,timestamp);
  return publicGroup(db,groupRow(db,id),actor);
}

const formatterCache=new Map();
function localParts(ms,zone){let formatter=formatterCache.get(zone);if(!formatter){formatter=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});formatterCache.set(zone,formatter);}return Object.fromEntries(formatter.formatToParts(new Date(ms)).filter(part=>part.type!=='literal').map(part=>[part.type,part.value]));}
function localInstant(date,time,zone){const desired=Date.parse(`${date}T${time}:00Z`);let result=desired;for(let i=0;i<4;i++){const p=localParts(result,zone),display=Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`),delta=desired-display;if(!delta)break;result+=delta;}return result;}
export function businessSeconds(start,end,policy){
  const from=Date.parse(start),until=Date.parse(end);if(!policy?.configured||!Number.isFinite(from)||!Number.isFinite(until))return null;if(until<=from)return 0;
  const first=localParts(from,policy.timeZone),last=localParts(until,policy.timeZone),startDate=`${first.year}-${first.month}-${first.day}`,endDate=`${last.year}-${last.month}-${last.day}`,holidays=new Set(policy.holidays);
  let total=0,day=Date.parse(startDate+'T00:00:00Z'),limit=Date.parse(endDate+'T00:00:00Z');
  // Bound hostile or corrupted spans without fabricating an answer.
  if(limit-day>36600*86400000)return null;
  for(;day<=limit;day+=86400000){const date=new Date(day).toISOString().slice(0,10),weekday=new Date(day).getUTCDay()||7;if(!policy.weekdays.includes(weekday)||holidays.has(date))continue;const open=localInstant(date,policy.startTime,policy.timeZone),close=localInstant(date,policy.endTime,policy.timeZone);total+=Math.max(0,Math.min(until,close)-Math.max(from,open));}
  return total/1000;
}
function teamIds(db,policy,channelStates){const ids=new Set(policy.teamIds);for(const channel of db.prepare('SELECT * FROM channels').all()){const state=stateFor(channelStates,channel.id),phone=String(state?.displayPhone||channel.display_phone||'').replace(/\D/g,'');if(/^\d{8,15}$/.test(phone))ids.add(phone+'@s.whatsapp.net');}return ids;}
export function observeGroupMessage(db,messageId,{historical=false,at,channelStates,rebuild=true}={}){
  const message=db.prepare('SELECT m.*,p.external_id FROM messages m JOIN conversations c ON c.id=m.conversation_id JOIN contacts p ON p.id=c.contact_id WHERE m.id=?').get(messageId);
  if(!message||!GROUP.test(message.external_id||'')||!message.provider_id||!CONTENT.has(message.type)||!['in','out'].includes(message.direction)||message.direction==='out'&&!CONFIRMED.has(message.status))return null;
  const timestamp=stamp(at),id=observeGroupConversation(db,message.conversation_id,{at:timestamp}),group=groupRow(db,id),policy=getGroupPolicy(db),sender=normalizedId(message.sender_id),team=teamIds(db,policy,channelStates),role=message.direction==='out'||sender&&team.has(sender)?'team':sender&&team.size?'seller':'unknown';
  const eligible=policy.configured&&group.kind==='seller'&&team.size>0&&!historical&&!message.is_historical&&Date.parse(message.created_at)<=Date.parse(timestamp)+300000;
  let observed=db.prepare('SELECT * FROM group_observed_messages WHERE group_id=? AND provider_id=?').get(id,message.provider_id);
  if(!observed){const observedId=randomUUID();db.prepare('INSERT INTO group_observed_messages(id,group_id,provider_id,sender_id,sender_name,type,text,created_at,first_observed_at,role,eligible,historical) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(observedId,id,message.provider_id,sender,message.sender_name,message.type,message.text,message.created_at,timestamp,role,Number(eligible),Number(!!historical||!!message.is_historical));observed=db.prepare('SELECT * FROM group_observed_messages WHERE id=?').get(observedId);}
  else if(role==='team'&&observed.role!=='team')db.prepare("UPDATE group_observed_messages SET role='team' WHERE id=?").run(observed.id);
  db.prepare('INSERT OR IGNORE INTO group_message_sources(message_id,observed_id) VALUES(?,?)').run(message.id,observed.id);
  if(rebuild&&!sharedGroup(db,id))rebuildEpisodes(db,id,policy,timestamp);return observed.id;
}
function rebuildEpisodes(db,groupId,policy,at){
  const group=groupRow(db,groupId),messages=db.prepare('SELECT rowid AS sequence,* FROM group_observed_messages WHERE group_id=? AND eligible=1 AND historical=0 ORDER BY created_at,rowid').all(groupId),decisions=db.prepare("SELECT d.* FROM group_message_decisions d JOIN group_observed_messages o ON o.id=d.observed_id WHERE d.group_id=? AND o.eligible=1 AND o.historical=0 AND o.role='seller' ORDER BY d.created_at,d.rowid").all(groupId),ignored=new Set(decisions.filter(row=>row.decision==='no_response').map(row=>row.observed_id));
  const timeline=[...messages.map(message=>({kind:'message',at:message.created_at,sequence:message.sequence,message})),...decisions.filter(row=>row.decision==='resolved').map((decision,i)=>({kind:'resolve',at:decision.created_at,sequence:Number.MAX_SAFE_INTEGER-10000+i,decision}))].sort((a,b)=>a.at.localeCompare(b.at)||a.sequence-b.sequence);
  const episodes=[];let pending=null;
  for(const item of timeline){
    if(item.kind==='resolve'){const episode=episodes.find(row=>row.messageIds.includes(item.decision.observed_id));if(episode&&!episode.resolvedAt){episode.resolvedAt=item.at;episode.resolvedById=item.decision.actor_id;episode.pending=false;if(pending===episode)pending=null;}continue;}
    const message=item.message;if(message.role==='unknown'||ignored.has(message.id))continue;
    if(message.role==='seller'){if(!pending){pending={opening:message,last:message,messageIds:[message.id],firstResponseAt:null,resolvedAt:null,resolvedById:null,pending:true};episodes.push(pending);}else{pending.last=message;pending.messageIds.push(message.id);}}
    else if(pending){pending.firstResponseAt=message.created_at;pending.pending=false;pending=null;}
  }
  db.prepare('UPDATE group_service_episodes SET superseded=1,pending=0 WHERE group_id=?').run(groupId);
  for(const episode of episodes){const old=db.prepare('SELECT * FROM group_service_episodes WHERE opening_message_id=?').get(episode.opening.id),measurement=old?JSON.parse(old.policy_json):policy,response=episode.firstResponseAt?businessSeconds(episode.opening.created_at,episode.firstResponseAt,measurement):null,resolution=episode.resolvedAt?businessSeconds(episode.opening.created_at,episode.resolvedAt,measurement):null;
    if(old)db.prepare('UPDATE group_service_episodes SET last_message_id=?,first_response_at=?,resolved_at=?,resolved_by_id=?,first_response_seconds=?,resolution_seconds=?,within_sla=?,pending=?,superseded=0 WHERE id=?').run(episode.last.id,episode.firstResponseAt,episode.resolvedAt,episode.resolvedById,response,resolution,response===null?null:Number(response<=measurement.thresholdMinutes.attention*60),Number(episode.pending),old.id);
    else db.prepare('INSERT INTO group_service_episodes(id,group_id,opening_message_id,last_message_id,manager_id,priority,opened_at,first_response_at,resolved_at,resolved_by_id,first_response_seconds,resolution_seconds,within_sla,pending,policy_json,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(randomUUID(),groupId,episode.opening.id,episode.last.id,group.manager_id,group.priority,episode.opening.created_at,episode.firstResponseAt,episode.resolvedAt,episode.resolvedById,response,resolution,response===null?null:Number(response<=policy.thresholdMinutes.attention*60),Number(episode.pending),JSON.stringify(policy),at);
  }
}
export function decideGroupMessage(db,user,messageId,input,{at}={}){
  const actor=viewer(db,user),message=db.prepare('SELECT m.*,s.observed_id,o.group_id,o.eligible AS measurement_eligible,o.historical AS observed_historical,o.role AS observed_role FROM messages m JOIN group_message_sources s ON s.message_id=m.id JOIN group_observed_messages o ON o.id=s.observed_id WHERE m.id=?').get(messageId);
  if(!message||!conversationAccess(db,actor,message.conversation_id))fail(404,'GROUP_MESSAGE_NOT_FOUND','Mensagem não encontrada.');
  if(sharedGroup(db,message.group_id))fail(409,'SHARED_ATTENDANCE_REQUIRED','Use o atendimento da fila compartilhada para registrar esta decisão.');
  if(!message.measurement_eligible||message.observed_historical||message.observed_role!=='seller')fail(409,'GROUP_MESSAGE_NOT_MEASURED','Esta mensagem não pertence a um atendimento de seller em medição.');
  if(!plain(input)||Object.keys(input).some(key=>!['decision','reason'].includes(key))||!['resolved','no_response'].includes(input.decision)||typeof input.reason!=='string'||!input.reason.trim()||input.reason.length>2000)fail(400,'INVALID_GROUP_DECISION','Informe a decisão e o motivo.');
  const previous=db.prepare('SELECT * FROM group_message_decisions WHERE observed_id=? AND decision=?').get(message.observed_id,input.decision);if(previous)return{id:previous.id,created:false};
  const timestamp=stamp(at),id=randomUUID();db.prepare('INSERT INTO group_message_decisions(id,observed_id,group_id,actor_id,actor_name,decision,reason,created_at) VALUES(?,?,?,?,?,?,?,?)').run(id,message.observed_id,message.group_id,actor.id,actor.name,input.decision,input.reason.trim(),timestamp);audit(db,actor,message.group_id,'message_'+input.decision,null,{messageId,decision:input.decision},input.reason.trim(),timestamp);rebuildEpisodes(db,message.group_id,getGroupPolicy(db),timestamp);return{id,created:true};
}
function stateFor(states,id){return states instanceof Map?states.get(id):Array.isArray(states)?states.find(state=>state.id===id):states?.[id];}
function groupCoverage(db,row,states,policy){const reasons=[];if(!policy.configured)reasons.push('policy_unconfigured');if(!teamIds(db,policy,states).size)reasons.push('team_unconfigured');if(row.kind==='unclassified')reasons.push('group_unclassified');if(row.kind==='seller'&&!row.seller_contact_id)reasons.push('seller_unlinked');if(sharedGroup(db,row.id)){if(!sharedTeam(db,row.id))reasons.push('support_team_unassigned');}else if(!row.manager_id)reasons.push('manager_unassigned');const channels=db.prepare('SELECT DISTINCT c.channel_id FROM managed_group_links l JOIN conversations c ON c.id=l.conversation_id WHERE l.group_id=?').all(row.id);for(const{channel_id:id}of channels){const state=stateFor(states,id);if(state?.status!=='connected')reasons.push('whatsapp_disconnected');if(!state?.history||state.history.status!=='complete')reasons.push('history_incomplete');if(state?.history?.groupDiscovery&&state.history.groupDiscovery!=='complete')reasons.push('group_discovery_incomplete');}if(db.prepare("SELECT 1 FROM group_observed_messages WHERE group_id=? AND historical=0 AND role='unknown' LIMIT 1").get(row.id))reasons.push('unknown_sender');if(db.prepare("SELECT 1 FROM group_observed_messages WHERE group_id=? AND historical=0 AND eligible=0 AND julianday(created_at)>julianday(first_observed_at)+5.0/1440 LIMIT 1").get(row.id))reasons.push('clock_untrusted');return{complete:reasons.length===0,reasons:[...new Set(reasons)]};}
function sourceMessage(db,observedId,user){const row=db.prepare("SELECT m.* FROM group_message_sources s JOIN messages m ON m.id=s.message_id WHERE s.observed_id=? ORDER BY CASE m.direction WHEN 'out' THEN 0 ELSE 1 END,m.rowid").all(observedId).find(row=>conversationAccess(db,user,row.conversation_id));return row?{id:row.id,conversationId:row.conversation_id,type:row.type,text:row.text,senderName:row.sender_name,createdAt:row.created_at,direction:row.direction}:null;}
function episodePublic(row,policy,at){const measured=JSON.parse(row.policy_json),elapsed=row.pending?businessSeconds(row.opened_at,at,measured):row.first_response_seconds,status=row.resolved_at?'resolved':row.pending?'waiting':'in_conversation';return{id:row.id,groupId:row.group_id,managerId:row.manager_id,priority:row.priority,openedAt:row.opened_at,firstResponseAt:row.first_response_at,resolvedAt:row.resolved_at,firstResponseSeconds:row.first_response_seconds,resolutionSeconds:row.resolution_seconds,withinSla:row.within_sla===null?null:!!row.within_sla,status,elapsedBusinessSeconds:elapsed,slaStatus:row.pending?slaStatus(elapsed,measured):'normal'};}
function slaStatus(seconds,policy){if(seconds===null)return'unavailable';const minutes=seconds/60,levels=policy.thresholdMinutes;return minutes>levels.admin?'alert':minutes>=levels.critical?'critical':minutes>=levels.late?'late':minutes>levels.attention?'attention':'normal';}
function groupTickets(db,row,user){if(!hasTable(db,'ticket_workflow'))return[];const shared=sharedGroup(db,row.id)&&accessible(db,row,user);try{return db.prepare(`SELECT t.id,t.number,t.status,t.title,t.priority,d.workflow_status AS workflowStatus,d.workflow_priority AS workflowPriority FROM ticket_workflow d JOIN tickets t ON t.id=d.ticket_id WHERE d.origin_group_id=? ${user.role==='admin'||shared?'':'AND t.created_by_id=?'} ORDER BY t.updated_at DESC`).all(row.id,...(user.role==='admin'||shared?[]:[user.id]));}catch{return[];}}
export function getGroupOperationsSnapshot(db,user,{at,channelStates}={}){
  const account=viewer(db,user,{system:true}),timestamp=stamp(at),policy=getGroupPolicy(db),rows=db.prepare('SELECT * FROM managed_groups ORDER BY name,id').all().filter(row=>accessible(db,row,account)),groups=rows.map(row=>publicGroup(db,row,account)),monitoring=[];
  const episodes=[];for(const row of rows){const group=groups.find(group=>group.id===row.id),coverage=groupCoverage(db,row,channelStates,policy),last=db.prepare('SELECT id FROM group_observed_messages WHERE group_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1').get(row.id),all=db.prepare('SELECT * FROM group_service_episodes WHERE group_id=? AND superseded=0 ORDER BY opened_at,id').all(row.id),publicEpisodes=all.map(episode=>episodePublic(episode,policy,timestamp));if(!group.shared)episodes.push(...publicEpisodes);const pending=row.kind==='seller'&&!group.shared?all.findLast(episode=>episode.pending):null,latest=publicEpisodes.at(-1),elapsed=pending?businessSeconds(pending.opened_at,timestamp,JSON.parse(pending.policy_json)):null;monitoring.push({...group,pendingSince:pending?.opened_at||null,elapsedBusinessSeconds:elapsed,slaStatus:group.shared?'unavailable':pending?slaStatus(elapsed,JSON.parse(pending.policy_json)):policy.configured?'normal':'unavailable',status:group.shared?'shared_queue':row.kind==='seller'?latest?.status||'no_measurement':'not_monitored',lastRelevantMessage:last?sourceMessage(db,last.id,account):null,lastInteractionAt:db.prepare('SELECT MAX(created_at) AS at FROM group_observed_messages WHERE group_id=?').get(row.id).at,tickets:groupTickets(db,row,account),coverage});}
  const managerIds=new Set(groups.filter(group=>!group.shared).map(group=>group.managerId).filter(Boolean));for(const episode of episodes)if(episode.managerId)managerIds.add(episode.managerId);
  const average=values=>values.length?values.reduce((sum,n)=>sum+n,0)/values.length:null,median=values=>{if(!values.length)return null;const sorted=[...values].sort((a,b)=>a-b),i=Math.floor(sorted.length/2);return sorted.length%2?sorted[i]:(sorted[i-1]+sorted[i])/2;};
  const metricsByManager=[...managerIds].filter(id=>account.role==='admin'||id===account.id).map(id=>{const assigned=groups.filter(group=>group.managerId===id),measured=episodes.filter(episode=>episode.managerId===id),responses=measured.filter(episode=>episode.firstResponseSeconds!==null),resolved=measured.filter(episode=>episode.resolutionSeconds!==null),daily=new Map();for(const episode of measured){const parts=localParts(Date.parse(episode.openedAt),policy.timeZone),date=`${parts.year}-${parts.month}-${parts.day}`;if(!daily.has(date))daily.set(date,{date,opened:0,responded:0,resolved:0,late:0});const point=daily.get(date);point.opened++;if(episode.firstResponseAt)point.responded++;if(episode.resolvedAt)point.resolved++;if(episode.slaStatus==='late'||episode.slaStatus==='critical'||episode.slaStatus==='alert')point.late++;}const withinSlaCount=responses.filter(episode=>episode.withinSla===true).length;return{managerId:id,managerName:db.prepare('SELECT name FROM users WHERE id=?').get(id)?.name||null,sellers:new Set(assigned.filter(group=>group.kind==='seller').map(group=>group.sellerContactId).filter(Boolean)).size,groups:assigned.length,handled:responses.length,waiting:measured.filter(episode=>episode.status==='waiting').length,late:measured.filter(episode=>['late','critical','alert'].includes(episode.slaStatus)).length,firstResponseAverageSeconds:average(responses.map(episode=>episode.firstResponseSeconds)),firstResponseMedianSeconds:median(responses.map(episode=>episode.firstResponseSeconds)),resolutionAverageSeconds:average(resolved.map(episode=>episode.resolutionSeconds)),withinSlaCount,measuredResponses:responses.length,withinSlaPercent:responses.length?withinSlaCount/responses.length*100:null,episodes:measured,daily:[...daily.values()].sort((a,b)=>a.date.localeCompare(b.date))};});
  return{groups,monitoring,policy:account.role==='admin'?policy:{...policy,teamIds:[]},coverage:{complete:monitoring.length>0&&monitoring.every(row=>row.coverage.complete),reasons:[...new Set(monitoring.flatMap(row=>row.coverage.reasons))],measuredSince:episodes.length?episodes.map(episode=>episode.openedAt).sort()[0]:null},metricsByManager};
}
export function getManagedGroupDetail(db,user,id,{at,channelStates}={}){const account=viewer(db,user),row=groupRow(db,id);if(!accessible(db,row,account))fail(404,'GROUP_NOT_FOUND','Grupo não encontrado.');const snapshot=getGroupOperationsSnapshot(db,account,{at,channelStates}),group=snapshot.monitoring.find(group=>group.id===id),auditRows=db.prepare('SELECT * FROM group_operation_audit WHERE group_id=? ORDER BY sequence').all(id),messages=db.prepare('SELECT id FROM group_observed_messages WHERE group_id=? ORDER BY created_at DESC,rowid DESC LIMIT 100').all(id).map(message=>sourceMessage(db,message.id,account)).filter(Boolean);return{group,audit:auditRows.filter(event=>{if(account.role==='admin')return true;const value=JSON.parse(event.after_json||'null');if(event.kind.startsWith('message_'))return !!value?.messageId&&!!db.prepare('SELECT conversation_id FROM messages WHERE id=?').get(value.messageId)&&conversationAccess(db,account,db.prepare('SELECT conversation_id FROM messages WHERE id=?').get(value.messageId).conversation_id);if(event.kind==='source_linked')return !!value?.conversationId&&conversationAccess(db,account,value.conversationId);return true;}).map(event=>({id:event.id,actorId:event.actor_id,actorName:event.actor_name,kind:event.kind,before:JSON.parse(event.before_json||'null'),after:JSON.parse(event.after_json||'null'),reason:event.reason,createdAt:event.created_at})),episodes:sharedGroup(db,id)?[]:db.prepare('SELECT * FROM group_service_episodes WHERE group_id=? AND superseded=0 ORDER BY opened_at DESC').all(id).map(episode=>episodePublic(episode,getGroupPolicy(db),stamp(at))),...(sharedGroup(db,id)?{legacyEpisodes:db.prepare('SELECT * FROM group_service_episodes WHERE group_id=? AND superseded=0 ORDER BY opened_at DESC').all(id).map(episode=>episodePublic(episode,getGroupPolicy(db),stamp(at)))}:{}),messages};}
export function transferManagedGroupsOnArchive(db,user,targetId,replacementId=null,{at}={}){const actor=admin(db,user),timestamp=stamp(at);if(replacementId&&(replacementId===targetId||developer(db,replacementId)||!db.prepare("SELECT 1 FROM users WHERE id=? AND active=1 AND approval_status='approved' AND admin_activation_required=0 AND archived_at IS NULL").get(replacementId)))fail(400,'INVALID_GROUP_MANAGER','Selecione outra pessoa ativa e aprovada da operação.');const rows=db.prepare('SELECT * FROM managed_groups WHERE manager_id=? OR substitute_id=?').all(targetId,targetId);for(const row of rows){const nextManager=row.manager_id===targetId?replacementId:row.manager_id,nextSubstitute=row.substitute_id===targetId||row.substitute_id===nextManager?null:row.substitute_id;db.prepare('UPDATE managed_groups SET manager_id=?,substitute_id=?,updated_at=? WHERE id=?').run(nextManager,nextSubstitute,timestamp,row.id);audit(db,actor,row.id,'archived_owner_replaced',{managerId:row.manager_id,substituteId:row.substitute_id},{managerId:nextManager,substituteId:nextSubstitute},'Acesso anterior removido da equipe.',timestamp);}return rows.map(row=>row.id);}
