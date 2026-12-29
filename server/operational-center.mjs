import { randomUUID, createHash } from 'node:crypto';
import { transaction } from './db.mjs';

export class OperationalCenterError extends Error {
  constructor(status,code,message){super(message);this.status=status;this.code=code;}
}
const reject=(status,code,message)=>{throw new OperationalCenterError(status,code,message);};
const dateKey=(at,zone)=>new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(at));
const clockKey=(at,zone)=>new Intl.DateTimeFormat('en-GB',{timeZone:zone,hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(at));
const defaults={alertRecipients:[],quietStart:'22:00',quietEnd:'07:00',reportTime:'18:00',reportEnabled:true,overloadLimit:20};
const finished=row=>['resolved','closed'].includes(row.workflowStatus||row.status);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const mean=values=>values.length?values.reduce((a,b)=>a+b,0)/values.length:null;
const median=values=>{if(!values.length)return null;const a=[...values].sort((x,y)=>x-y),i=Math.floor(a.length/2);return a.length%2?a[i]:(a[i-1]+a[i])/2;};

export function createOperationalCenter({db,getGroups,channels,ticketProjection,clock=()=>new Date(),notify=()=>{}}){
  db.exec(`
    CREATE TABLE IF NOT EXISTS operational_center_policy(id INTEGER PRIMARY KEY CHECK(id=1),value TEXT NOT NULL,updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS operational_alerts(id TEXT PRIMARY KEY,alert_key TEXT NOT NULL UNIQUE,kind TEXT NOT NULL,entity_id TEXT NOT NULL,group_id TEXT,manager_id TEXT,title TEXT NOT NULL,severity TEXT NOT NULL,active INTEGER NOT NULL,cycle INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,last_seen_at TEXT NOT NULL,resolved_at TEXT);
    CREATE TABLE IF NOT EXISTS operational_alert_ack(alert_id TEXT NOT NULL REFERENCES operational_alerts(id),cycle INTEGER NOT NULL,user_id TEXT NOT NULL REFERENCES users(id),created_at TEXT NOT NULL,PRIMARY KEY(alert_id,cycle,user_id));
    CREATE TABLE IF NOT EXISTS operational_daily_reports(day TEXT PRIMARY KEY,generated_at TEXT NOT NULL,payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS operational_seller_notes(id TEXT PRIMARY KEY,contact_id TEXT NOT NULL REFERENCES contacts(id),actor_id TEXT NOT NULL REFERENCES users(id),actor_name TEXT NOT NULL,text TEXT NOT NULL,created_at TEXT NOT NULL,request_id TEXT NOT NULL,digest TEXT NOT NULL,UNIQUE(actor_id,request_id));
    CREATE TABLE IF NOT EXISTS operational_task_links(task_id TEXT PRIMARY KEY REFERENCES tasks(id),contact_id TEXT NOT NULL REFERENCES contacts(id));
    CREATE TRIGGER IF NOT EXISTS operational_note_no_update BEFORE UPDATE ON operational_seller_notes BEGIN SELECT RAISE(ABORT,'Seller notes are immutable'); END;
    CREATE TRIGGER IF NOT EXISTS operational_note_no_delete BEFORE DELETE ON operational_seller_notes BEGIN SELECT RAISE(ABORT,'Seller notes are immutable'); END;
  `);
  const at=()=>new Date(clock()).toISOString();
  const atomic=fn=>db.isTransaction?fn():transaction(db,fn);
  function actor(user){const account=user?.id&&db.prepare("SELECT * FROM users WHERE id=? AND active=1 AND approval_status='approved' AND admin_activation_required=0 AND archived_at IS NULL").get(user.id);if(!account)reject(403,'FORBIDDEN','Acesso indisponível.');if(account.role!=='admin'&&db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='user_capabilities'").get()&&db.prepare("SELECT 1 FROM user_capabilities WHERE user_id=? AND capability='developer'").get(account.id))reject(403,'FORBIDDEN','Este perfil tem acesso somente ao desenvolvimento.');return account;}
  function policy(){const row=db.prepare('SELECT value FROM operational_center_policy WHERE id=1').get();return {...defaults,...(row?JSON.parse(row.value):{})};}
  function setPolicy(user,body){
    user=actor(user);if(user.role!=='admin')reject(403,'FORBIDDEN','Apenas administradores podem configurar os avisos.');
    if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!Object.hasOwn(defaults,k)))reject(400,'INVALID_POLICY','Configuração de avisos inválida.');
    const next={...policy(),...body};
    for(const key of ['quietStart','quietEnd','reportTime'])if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(next[key]))reject(400,'INVALID_POLICY','Informe horários válidos.');
    if(typeof next.reportEnabled!=='boolean'||!Number.isInteger(next.overloadLimit)||next.overloadLimit<1||next.overloadLimit>1000||!Array.isArray(next.alertRecipients)||next.alertRecipients.length>100)reject(400,'INVALID_POLICY','Configuração de avisos inválida.');
    next.alertRecipients=[...new Set(next.alertRecipients)];
    for(const id of next.alertRecipients)if(typeof id!=='string'||!UUID.test(id)||!db.prepare("SELECT 1 FROM users WHERE id=? AND role='admin' AND active=1 AND approval_status='approved' AND admin_activation_required=0 AND archived_at IS NULL").get(id))reject(400,'INVALID_RECIPIENT','Selecione administradores ativos para receber os avisos.');
    atomic(()=>{db.prepare('INSERT INTO operational_center_policy VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at').run(JSON.stringify(next),at());db.prepare('INSERT INTO activity VALUES(?,?,NULL,NULL,?,?,?)').run(randomUUID(),user.id,'operation_policy_updated','Configuração dos avisos e relatórios internos atualizada.',at());});
    notify();return next;
  }
  function visibleChannels(user,snap){const visible=new Set((snap.groups||[]).flatMap(g=>g.channelIds||[]));return channels().filter(c=>user.role==='admin'||c.managerId===user.id||visible.has(c.id));}
  function current(user){const snap=getGroups(user,{at:at(),channelStates:channels()}),states=visibleChannels(user,snap),reasons=[...(snap.coverage?.reasons||[])];for(const state of states){if(state.status!=='connected')reasons.push('whatsapp_disconnected');if(state.history?.status!=='complete')reasons.push('history_incomplete');if(state.history?.groupDiscovery&&state.history.groupDiscovery!=='complete')reasons.push('group_discovery_incomplete');}return{...snap,coverage:{...snap.coverage,complete:snap.coverage?.complete===true&&reasons.length===0,reasons:[...new Set(reasons)]}};}
  function tickets(user){return db.prepare('SELECT * FROM tickets ORDER BY updated_at DESC').all().filter(t=>user.role==='admin'||t.created_by_id===user.id).map(t=>({...t,...ticketProjection(t,user)}));}
  function refreshAlerts(all){
    const when=at(),desired=new Map(),cfg=policy();
    const add=(kind,entity,title,severity='attention',groupId=null,managerId=null)=>desired.set(`${kind}:${entity}`,{kind,entity,title,severity,groupId,managerId});
    for(const g of all.groups){if(!g.managerId)add('unassigned_group',g.id,'Grupo sem responsável','attention',g.id);}
    for(const m of all.monitoring){const g=all.groups.find(g=>g.id===m.groupId||g.id===m.id),id=g?.id||m.groupId||m.id,status=m.slaStatus;
      if(['critical','admin','alert'].includes(status))add('seller_unanswered',id,'Seller aguardando atendimento',status==='critical'?'critical':'urgent',id,g?.managerId||m.managerId);
    }
    for(const c of channels()){
      if(c.status!=='connected')add('whatsapp_disconnected',c.id,'Número do WhatsApp desconectado','high',null,c.managerId);
      if(c.history?.status!=='complete'||c.history?.error||c.history?.groupDiscoveryError||c.history?.groupDiscovery&&c.history.groupDiscovery!=='complete')add('sync_failure',c.id,'Sincronização do WhatsApp incompleta','high',null,c.managerId);
    }
    for(const t of tickets({role:'admin'})){
      if(!finished(t)&&t.dueAt&&t.dueAt<when)add('ticket_overdue',t.id,`Chamado #${t.number} com prazo vencido`,'high',t.origin?.groupId||null,t.created_by_id);
      if(!finished(t)&&t.workflowPriority==='critical')add('critical_problem',t.id,`Chamado crítico #${t.number}`,'critical',t.origin?.groupId||null,t.created_by_id);
    }
    for(const m of all.metricsByManager||[])if(m.waiting>cfg.overloadLimit)add('manager_overload',m.managerId,'Responsável com excesso de atendimentos pendentes','high',null,m.managerId);
    if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='development_issues'").get()){
      // Issue projection is injected by the caller; no technical or customer content is copied into alerts.
      for(const issue of developmentIssues?.()||[])if(issue.affectedSellerCount>1&&issue.ticketCount>1&&!['done','finished'].includes(issue.stage))add('recurring_problem',issue.id,'Problema recorrente afeta vários sellers','high');
    }
    atomic(()=>{
      for(const [key,d]of desired)db.prepare(`INSERT INTO operational_alerts(id,alert_key,kind,entity_id,group_id,manager_id,title,severity,active,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?,?,1,?,?) ON CONFLICT(alert_key) DO UPDATE SET title=excluded.title,severity=excluded.severity,last_seen_at=excluded.last_seen_at,cycle=CASE WHEN operational_alerts.active=0 THEN operational_alerts.cycle+1 ELSE operational_alerts.cycle END,created_at=CASE WHEN operational_alerts.active=0 THEN excluded.created_at ELSE operational_alerts.created_at END,active=1,resolved_at=NULL,group_id=excluded.group_id,manager_id=excluded.manager_id`).run(randomUUID(),key,d.kind,d.entity,d.groupId,d.managerId,d.title,d.severity,when,when);
      for(const row of db.prepare('SELECT id,alert_key FROM operational_alerts WHERE active=1').all())if(!desired.has(row.alert_key))db.prepare('UPDATE operational_alerts SET active=0,resolved_at=? WHERE id=?').run(when,row.id);
    });
  }
  let developmentIssues=null;
  function alertList(user,groups){
    const ids=new Set(groups.map(g=>g.id)),cfg=policy(),local=clockKey(at(),current(user).policy.timeZone||'America/Sao_Paulo');
    const quiet=cfg.quietStart===cfg.quietEnd?false:cfg.quietStart<cfg.quietEnd?local>=cfg.quietStart&&local<cfg.quietEnd:local>=cfg.quietStart||local<cfg.quietEnd;
    return db.prepare('SELECT * FROM operational_alerts WHERE active=1 ORDER BY created_at DESC').all().filter(r=>user.role==='admin'||r.manager_id===user.id||!['ticket_overdue','critical_problem'].includes(r.kind)&&r.group_id&&ids.has(r.group_id)).map(r=>({id:r.id,kind:r.kind,entityId:r.entity_id,groupId:r.group_id,managerId:r.manager_id,title:r.title,severity:r.severity,createdAt:r.created_at,acknowledged:!!db.prepare('SELECT 1 FROM operational_alert_ack WHERE alert_id=? AND cycle=? AND user_id=?').get(r.id,r.cycle,user.id),notificationEligible:!quiet&&user.role==='admin'&&(!cfg.alertRecipients.length||cfg.alertRecipients.includes(user.id))}));
  }
  function managersFor(snapshot,user){return(snapshot.metricsByManager||[]).filter(m=>user.role==='admin'||m.managerId===user.id).map(m=>{
    const own=tickets(user).filter(t=>t.created_by_id===m.managerId),tasks=db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE manager_id=? AND completed_at IS NULL').get(m.managerId).n;
    const episodes=m.episodes||[],periods={};for(const [label,days]of [['day',1],['week',7],['month',30]]){const start=Date.parse(at())-days*86400000,rows=episodes.filter(e=>Date.parse(e.openedAt)>=start),response=rows.map(e=>e.firstResponseSeconds).filter(Number.isFinite);periods[label]={opened:rows.length,responded:response.length,resolved:rows.filter(e=>e.resolvedAt).length,firstResponseAverageSeconds:mean(response),firstResponseMedianSeconds:median(response)};}
    return {...m,ticketsOpened:own.length,ticketsResolved:own.filter(finished).length,ticketsReopened:own.reduce((n,t)=>n+(t.reopenedCount||0),0),pendingTasks:tasks,highComplexityTickets:own.filter(t=>!finished(t)&&['urgent','critical'].includes(t.workflowPriority||t.priority)).length,periods};
  });}
  function summary(snap,user){const gs=snap.groups,ms=snap.monitoring.filter(m=>m.kind==='seller'),ts=tickets(user),cs=visibleChannels(user,snap),sellers=new Set(gs.filter(g=>g.kind==='seller'&&g.sellerContactId).map(g=>g.sellerContactId));let active=0;
    for(const id of sellers)if(db.prepare("SELECT 1 FROM contacts WHERE id=? AND stage='ativo'").get(id))active++;
    const byDepartment={};for(const t of ts)if(!finished(t))byDepartment[t.department]=(byDepartment[t.department]||0)+1;
    return{recurringProblems:user.role==='admin'?(developmentIssues?.()||[]).filter(i=>i.affectedSellerCount>1&&i.ticketCount>1&&i.stage!=='done').length:null,linkedSellers:sellers.size,activeSellers:active,inactiveSellers:sellers.size-active,monitoredGroups:gs.filter(g=>g.kind==='seller').length,internalGroups:gs.filter(g=>g.kind==='internal').length,unassignedGroups:gs.filter(g=>!g.managerId).length,waiting:ms.filter(m=>m.pendingSince).length,critical:ms.filter(m=>['critical','admin','alert'].includes(m.slaStatus)).length,disconnectedNumbers:cs.filter(c=>c.status!=='connected').length,ticketsByDepartment:byDepartment,openTickets:ts.filter(t=>!finished(t)).length,coverage:snap.coverage};}
  function reportPayload(day,snap){const zone=snap.policy.timeZone||'America/Sao_Paulo',episodes=(snap.metricsByManager||[]).flatMap(m=>m.episodes||[]),onDay=value=>value&&dateKey(value,zone)===day,ts=tickets({role:'admin'}),issues=developmentIssues?.()||[];
    return{day,generatedAt:at(),coverage:snap.coverage,summary:summary(snap,{role:'admin'}),attendancesOpened:episodes.filter(e=>onDay(e.openedAt)).length,attendancesResolved:episodes.filter(e=>onDay(e.resolvedAt)).length,resolvedTickets:ts.filter(t=>onDay(t.resolved_at)).map(t=>({id:t.id,number:t.number,title:t.title})),pendingTickets:ts.filter(t=>!finished(t)).map(t=>({id:t.id,number:t.number,title:t.title,dueAt:t.dueAt,priority:t.workflowPriority||t.priority})),waiting:snap.monitoring.filter(m=>m.pendingSince),managers:managersFor(snap,{role:'admin'}),development:issues.filter(i=>!['done','finished'].includes(i.stage)).map(i=>({id:i.id,title:i.title,stage:i.stage,dueAt:i.dueAt})),nextDayPriorities:ts.filter(t=>!finished(t)&&['critical','urgent'].includes(t.workflowPriority||t.priority)).map(t=>({id:t.id,number:t.number,title:t.title})),externalDeliveryEnabled:false};}
  function tick(){const snap=current({id:'system',role:'admin'});refreshAlerts(snap);const cfg=policy(),zone=snap.policy.timeZone||'America/Sao_Paulo',day=dateKey(at(),zone),weekday=new Date(day+'T12:00:00Z').getUTCDay()||7,businessDay=(snap.policy.weekdays||[]).includes(weekday)&&!(snap.policy.holidays||[]).includes(day);
    if(cfg.reportEnabled&&snap.policy.configured&&businessDay&&clockKey(at(),zone)>=cfg.reportTime&&!db.prepare('SELECT 1 FROM operational_daily_reports WHERE day=?').get(day)){db.prepare('INSERT OR IGNORE INTO operational_daily_reports VALUES(?,?,?)').run(day,at(),JSON.stringify({...reportPayload(day,snap),finalized:true}));notify();}
  }
  function reports(user,day){user=actor(user);if(user.role!=='admin')reject(403,'FORBIDDEN','Relatórios executivos são exclusivos da administração.');if(day&&(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day+'T12:00:00Z'))||new Date(day+'T12:00:00Z').toISOString().slice(0,10)!==day))reject(400,'INVALID_DATE','Data inválida.');
    const rows=db.prepare('SELECT day,generated_at FROM operational_daily_reports ORDER BY day DESC LIMIT 90').all(),row=day?db.prepare('SELECT payload FROM operational_daily_reports WHERE day=?').get(day):db.prepare('SELECT payload FROM operational_daily_reports ORDER BY day DESC LIMIT 1').get();
    return{reports:rows.map(r=>({day:r.day,generatedAt:r.generated_at})),report:row?JSON.parse(row.payload):null,preview:day?null:{...reportPayload(dateKey(at(),current(user).policy.timeZone||'America/Sao_Paulo'),current(user)),finalized:false}};}
  function snapshot(user){user=actor(user);const all=current({id:'system',role:'admin'});refreshAlerts(all);const snap=current(user);return{...snap,summary:summary(snap,user),alerts:alertList(user,snap.groups),managers:managersFor(snap,user),centerPolicy:user.role==='admin'?policy():null,reports:user.role==='admin'?reports(user).reports:[]};}
  function acknowledge(user,id){user=actor(user);const snap=snapshot(user);if(!snap.alerts.some(a=>a.id===id))reject(404,'NOT_FOUND','Aviso não encontrado.');const row=db.prepare('SELECT cycle FROM operational_alerts WHERE id=? AND active=1').get(id);db.prepare('INSERT OR IGNORE INTO operational_alert_ack VALUES(?,?,?,?)').run(id,row.cycle,user.id,at());return{acknowledged:true};}
  function seller(user,id){user=actor(user);const contact=db.prepare("SELECT * FROM contacts WHERE id=? AND chat_type='direct'").get(id),snap=current(user),groups=snap.groups.filter(g=>g.sellerContactId===id),sourceIds=groups.flatMap(g=>g.conversationIds||[]),hasSource=sourceIds.some(sourceId=>!!db.prepare('SELECT 1 FROM conversations WHERE id=? AND assignee_id=?').get(sourceId,user.id));if(!contact||user.role!=='admin'&&!hasSource&&!db.prepare('SELECT 1 FROM conversations WHERE contact_id=? AND assignee_id=?').get(id,user.id))reject(404,'NOT_FOUND','Seller não encontrado.');
    const conv=db.prepare(`SELECT c.*,p.name,p.chat_type FROM conversations c JOIN contacts p ON p.id=c.contact_id WHERE c.contact_id=? ${user.role==='admin'?'':'AND c.assignee_id=?'}`).all(id,...(user.role==='admin'?[]:[user.id]));
    const tasks=db.prepare(`SELECT t.* FROM tasks t JOIN operational_task_links l ON l.task_id=t.id WHERE l.contact_id=? ${user.role==='admin'?'':'AND t.manager_id=?'} ORDER BY t.due_at`).all(id,...(user.role==='admin'?[]:[user.id]));
    const notes=db.prepare(`SELECT * FROM operational_seller_notes WHERE contact_id=? ${user.role==='admin'?'':'AND actor_id=?'} ORDER BY created_at DESC`).all(id,...(user.role==='admin'?[]:[user.id])),linked=tickets(user).filter(t=>t.contact_id===id||t.origin?.sellerContactId===id);
    const timeline=notes.map(n=>({kind:'note',id:n.id,text:n.text,actorName:n.actor_name,at:n.created_at}));for(const t of linked){timeline.push({kind:'ticket',id:t.id,text:`Chamado #${t.number}: ${t.title}`,at:t.created_at});for(const e of db.prepare('SELECT id,kind,text,actor_name,created_at FROM ticket_events WHERE ticket_id=? ORDER BY sequence').all(t.id))timeline.push({kind:'ticket_'+e.kind,id:e.id,text:e.text,actorName:e.actor_name,at:e.created_at});}for(const t of tasks)timeline.push({kind:'task',id:t.id,text:t.title,at:t.created_at});
    const ids=new Set([...conv.map(c=>c.id),...sourceIds.filter(sourceId=>user.role==='admin'||!!db.prepare('SELECT 1 FROM conversations WHERE id=? AND assignee_id=?').get(sourceId,user.id))]);for(const conversationId of ids){for(const a of db.prepare('SELECT id,kind,description,created_at FROM activity WHERE conversation_id=? ORDER BY created_at DESC LIMIT 100').all(conversationId))timeline.push({kind:a.kind,id:a.id,text:a.description,at:a.created_at});}
    return{seller:{id:contact.id,name:contact.name,phone:contact.phone,stage:contact.stage,niche:contact.niche,tags:JSON.parse(contact.tags)},groups,conversations:conv.map(c=>({id:c.id,channelId:c.channel_id,assigneeId:c.assignee_id,lastMessageAt:c.last_message_at})),tickets:linked.map(t=>({id:t.id,number:t.number,title:t.title,status:t.workflowStatus||t.status,priority:t.workflowPriority||t.priority,createdAt:t.created_at,resolvedAt:t.resolved_at})),notes:notes.map(n=>({id:n.id,text:n.text,actorName:n.actor_name,createdAt:n.created_at})),tasks:tasks.map(t=>({id:t.id,managerId:t.manager_id,title:t.title,dueAt:t.due_at,completedAt:t.completed_at})),timeline:timeline.sort((a,b)=>b.at.localeCompare(a.at)).slice(0,300),coverage:snap.coverage};
  }
  function note(user,id,body){user=actor(user);seller(user,id);if(!body||Object.keys(body).some(key=>!['text','clientRequestId'].includes(key))||typeof body.text!=='string'||!body.text.trim()||body.text.length>4000||body.text.includes('\0')||typeof body.clientRequestId!=='string'||!UUID.test(body.clientRequestId))reject(400,'INVALID_NOTE','Informe uma observação válida.');const text=body.text.trim(),requestId=body.clientRequestId.toLowerCase(),digest=createHash('sha256').update(JSON.stringify([id,text])).digest('hex'),old=db.prepare('SELECT * FROM operational_seller_notes WHERE actor_id=? AND request_id=?').get(user.id,requestId);if(old){if(old.digest!==digest)reject(409,'IDEMPOTENCY_CONFLICT','Identificador já utilizado.');return seller(user,id);}
    atomic(()=>{const when=at();db.prepare('INSERT INTO operational_seller_notes VALUES(?,?,?,?,?,?,?,?)').run(randomUUID(),id,user.id,user.name,text,when,requestId,digest);db.prepare('INSERT INTO activity VALUES(?,?,NULL,?,?,?,?)').run(randomUUID(),user.id,user.id,'seller_note_added','Observação interna de seller registrada.',when);});notify();return seller(user,id);}
  function linkTask(id,contactId,user){user=actor(user);const task=db.prepare('SELECT * FROM tasks WHERE id=?').get(id);if(!task||user.role!=='admin'&&task.manager_id!==user.id)reject(404,'NOT_FOUND','Tarefa não encontrada.');seller(user,contactId);return atomic(()=>{const previous=db.prepare('SELECT contact_id FROM operational_task_links WHERE task_id=?').get(id);if(previous&&previous.contact_id!==contactId)reject(409,'TASK_SELLER_CONFLICT','A tarefa já está vinculada a outro seller.');if(!previous)db.prepare('INSERT INTO operational_task_links VALUES(?,?)').run(id,contactId);return{linked:true};});}
  return{snapshot,policy,setPolicy,acknowledge,seller,note,reports,tick,setDevelopmentIssues:fn=>{developmentIssues=fn;},linkTask};
}
