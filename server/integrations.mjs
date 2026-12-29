import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { transaction } from './db.mjs';
import { validateWebhookUrl, deliverWebhook } from './integration-webhooks.mjs';

export const INTEGRATION_SCOPES=Object.freeze(['contacts:read','conversations:read','tasks:read','tickets:read','tasks:write']);
export const INTEGRATION_EVENTS=Object.freeze(['message.received','contact.created','contact.updated','task.created','task.updated','ticket.created','ticket.updated']);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const iso=()=>new Date().toISOString(), hash=value=>createHash('sha256').update(value).digest('hex');
const available="active=1 AND approval_status='approved' AND admin_activation_required=0 AND archived_at IS NULL";
export class IntegrationError extends Error {constructor(status,code,message){super(message);this.status=status;this.code=code;}}
const fail=(status,code,message)=>{throw new IntegrationError(status,code,message);};
function fields(value,allowed){if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!allowed.includes(key)))fail(400,'INVALID_INTEGRATION_FIELD','Use apenas os campos disponíveis nesta operação.');}
function text(value,label,max){if(typeof value!=='string'||!value.trim()||value.length>max||/[\u0000-\u001f\u007f]/.test(value))fail(400,'INVALID_INTEGRATION_INPUT',`${label} inválido.`);return value.trim();}
function values(value,allowed,label,allowEmpty=false){if(!Array.isArray(value)||value.length>allowed.length||(!allowEmpty&&!value.length)||value.some(item=>!allowed.includes(item)))fail(400,'INVALID_INTEGRATION_INPUT',`${label} inválidos.`);return [...new Set(value)];}
function boolean(value){if(typeof value!=='boolean')fail(400,'INVALID_INTEGRATION_INPUT','Informe uma opção válida.');return value;}
const safeTask=row=>({id:row.id,managerId:row.manager_id,title:row.title,dueAt:row.due_at,completedAt:row.completed_at,createdAt:row.created_at});

export function createIntegrationManager({db,env={},transport=deliverWebhook,contactProjection,conversationIdsForIntegration,conversationAllowed}={}){
  db.exec(`CREATE TABLE IF NOT EXISTS integrations (
    id TEXT PRIMARY KEY,name TEXT NOT NULL,owner_id TEXT NOT NULL REFERENCES users(id),manager_id TEXT REFERENCES users(id),
    scopes TEXT NOT NULL,enabled INTEGER NOT NULL,token_hash TEXT NOT NULL UNIQUE,token_prefix TEXT NOT NULL,token_expires_at TEXT NOT NULL,
    webhook_url TEXT NOT NULL DEFAULT '',webhook_enabled INTEGER NOT NULL DEFAULT 0,webhook_events TEXT NOT NULL DEFAULT '[]',webhook_secret TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS integration_deliveries (
    id TEXT PRIMARY KEY,integration_id TEXT NOT NULL REFERENCES integrations(id),event_id TEXT NOT NULL,event_type TEXT NOT NULL,
    payload TEXT NOT NULL,revision INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'pending',attempts INTEGER NOT NULL DEFAULT 0,status_code INTEGER,
    next_attempt_at INTEGER NOT NULL,lease_until INTEGER,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,
    UNIQUE(integration_id,event_id));
    CREATE INDEX IF NOT EXISTS integration_delivery_due ON integration_deliveries(status,next_attempt_at,lease_until);
    CREATE TABLE IF NOT EXISTS integration_limits(bucket TEXT PRIMARY KEY,window_start INTEGER NOT NULL,attempts INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS integration_task_requests(integration_id TEXT NOT NULL REFERENCES integrations(id),request_id TEXT NOT NULL,digest TEXT NOT NULL,task_id TEXT NOT NULL REFERENCES tasks(id),PRIMARY KEY(integration_id,request_id));`);
  let closed=false,active=null,controller=null,activeIntegrationId=null;
  const autoStart=env.CRM_WEBHOOK_AUTOSTART!=='false';
  function ownerActive(row){return !!db.prepare(`SELECT 1 FROM users WHERE id=? AND role='admin' AND ${available}`).get(row.owner_id);}
  function scopeActive(row){return !row.manager_id||!!db.prepare(`SELECT 1 FROM users WHERE id=? AND ${available}`).get(row.manager_id);}
  function valid(row){return row&&row.enabled&&row.token_expires_at>iso()&&ownerActive(row)&&scopeActive(row);}
  function accessStatus(row){return !row.enabled?'disabled':row.token_expires_at<=iso()?'expired':!ownerActive(row)?'owner_unavailable':!scopeActive(row)?'scope_unavailable':'active';}
  function admin(user){if(!user||user.role!=='admin'||!db.prepare(`SELECT 1 FROM users WHERE id=? AND role='admin' AND ${available}`).get(user.id))fail(403,'FORBIDDEN','Apenas administradores podem gerenciar integrações.');}
  function row(id){const result=db.prepare('SELECT * FROM integrations WHERE id=?').get(id);if(!result)fail(404,'NOT_FOUND','Integração não encontrada.');return result;}
  function publicRow(item){return{id:item.id,name:item.name,managerId:item.manager_id,managerName:item.manager_id?db.prepare('SELECT name FROM users WHERE id=?').get(item.manager_id)?.name||null:null,scopes:JSON.parse(item.scopes),enabled:!!item.enabled,accessStatus:accessStatus(item),tokenPrefix:item.token_prefix,tokenExpiresAt:item.token_expires_at,createdAt:item.created_at,updatedAt:item.updated_at,webhook:{url:item.webhook_url,enabled:!!item.webhook_enabled,events:JSON.parse(item.webhook_events),configured:!!item.webhook_url}};}
  function config(body,previous){
    fields(body,['name','managerId','scopes','enabled','webhook']);
    const result={name:previous?.name,managerId:previous?.manager_id??null,scopes:previous?JSON.parse(previous.scopes):null,enabled:previous?!!previous.enabled:true,url:previous?.webhook_url||'',webhookEnabled:previous?!!previous.webhook_enabled:false,events:previous?JSON.parse(previous.webhook_events):[]};
    if(Object.hasOwn(body,'name'))result.name=text(body.name,'Nome',120);
    if(!result.name)fail(400,'INVALID_INTEGRATION_INPUT','Informe o nome da integração.');
    if(Object.hasOwn(body,'managerId')){
      if(body.managerId!==null&&(typeof body.managerId!=='string'||!UUID.test(body.managerId)||!db.prepare(`SELECT 1 FROM users WHERE id=? AND ${available}`).get(body.managerId)))fail(400,'INVALID_MANAGER','Selecione um responsável ativo.');
      result.managerId=body.managerId;
    }
    if(Object.hasOwn(body,'scopes'))result.scopes=values(body.scopes,INTEGRATION_SCOPES,'Permissões');
    if(!result.scopes)fail(400,'INVALID_INTEGRATION_INPUT','Selecione as permissões da integração.');
    if(Object.hasOwn(body,'enabled'))result.enabled=boolean(body.enabled);
    if(Object.hasOwn(body,'webhook')){
      fields(body.webhook,['url','enabled','events']);
      if(Object.hasOwn(body.webhook,'url')){
        if(typeof body.webhook.url!=='string')fail(400,'INVALID_WEBHOOK_URL','Destino do webhook inválido.');
        try{result.url=body.webhook.url?validateWebhookUrl(body.webhook.url):'';}catch{fail(400,'INVALID_WEBHOOK_URL','Use um destino HTTPS público válido.');}
      }
      if(Object.hasOwn(body.webhook,'enabled'))result.webhookEnabled=boolean(body.webhook.enabled);
      if(Object.hasOwn(body.webhook,'events'))result.events=values(body.webhook.events,INTEGRATION_EVENTS,'Eventos',true);
    }
    if(result.webhookEnabled&&(!result.url||!result.events.length))fail(400,'WEBHOOK_CONFIGURATION_REQUIRED','Informe um destino HTTPS e os eventos antes de ativar o webhook.');
    return result;
  }
  const credentials=()=>{const apiKey=`baze_${randomBytes(32).toString('base64url')}`;return{apiKey,tokenHash:hash(apiKey),prefix:apiKey.slice(0,13),expires:new Date(Date.now()+90*86400000).toISOString()};};
  function prune(id){db.prepare("DELETE FROM integration_deliveries WHERE integration_id=? AND status IN ('delivered','failed','cancelled') AND id NOT IN (SELECT id FROM integration_deliveries WHERE integration_id=? AND status IN ('delivered','failed','cancelled') ORDER BY updated_at DESC,rowid DESC LIMIT 50)").run(id,id);}
  function cancel(id){db.prepare("UPDATE integration_deliveries SET status='cancelled',lease_until=NULL,updated_at=? WHERE integration_id=? AND status IN ('pending','sending')").run(iso(),id);if(activeIntegrationId===id)controller?.abort();prune(id);}
  function manage(method,path,body,user,params){
    admin(user);let match;
    if(path==='/api/integrations'&&method==='GET')return{status:200,body:{integrations:db.prepare('SELECT * FROM integrations ORDER BY created_at,id').all().map(publicRow),scopes:INTEGRATION_SCOPES,events:INTEGRATION_EVENTS,limits:{maxIntegrations:20,tokenDays:90}}};
    if(path==='/api/integrations'&&method==='POST'){
      const input=config(body),key=credentials(),webhookSecret=`whsec_${randomBytes(32).toString('base64url')}`,id=randomUUID(),at=iso();
      transaction(db,()=>{if(db.prepare('SELECT COUNT(*) AS n FROM integrations').get().n>=20)fail(409,'INTEGRATION_LIMIT','O limite é de 20 integrações.');db.prepare('INSERT INTO integrations(id,name,owner_id,manager_id,scopes,enabled,token_hash,token_prefix,token_expires_at,webhook_url,webhook_enabled,webhook_events,webhook_secret,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,input.name,user.id,input.managerId,JSON.stringify(input.scopes),Number(input.enabled),key.tokenHash,key.prefix,key.expires,input.url,Number(input.webhookEnabled),JSON.stringify(input.events),webhookSecret,at,at);});
      return{status:201,body:{integration:publicRow(row(id)),apiKey:key.apiKey,webhookSecret}};
    }
    if(!(match=/^\/api\/integrations\/([^/]+)(?:\/(rotate|rotate-webhook-secret|deliveries))?$/.exec(path)))fail(404,'NOT_FOUND','Operação de integração não encontrada.');
    const current=row(match[1]);
    if(method==='GET'&&match[2]==='deliveries'){
      const limit=page(params,50,50).limit;
      const deliveries=db.prepare('SELECT id,event_id,event_type,status,attempts,status_code,next_attempt_at,created_at,updated_at FROM integration_deliveries WHERE integration_id=? ORDER BY created_at DESC,rowid DESC LIMIT ?').all(current.id,limit).map(item=>({id:item.id,eventId:item.event_id,eventType:item.event_type,status:item.status,attempts:item.attempts,statusCode:item.status_code,nextAttemptAt:item.status==='pending'?new Date(item.next_attempt_at).toISOString():null,createdAt:item.created_at,updatedAt:item.updated_at}));
      return{status:200,body:{deliveries}};
    }
    if(method==='PATCH'&&!match[2]){
      const input=config(body,current),scopes=JSON.stringify(input.scopes),events=JSON.stringify(input.events),changed=input.managerId!==current.manager_id||scopes!==current.scopes||Number(input.enabled)!==current.enabled||input.url!==current.webhook_url||Number(input.webhookEnabled)!==current.webhook_enabled||events!==current.webhook_events;
      if(changed||input.name!==current.name)transaction(db,()=>{db.prepare('UPDATE integrations SET name=?,manager_id=?,scopes=?,enabled=?,webhook_url=?,webhook_enabled=?,webhook_events=?,revision=revision+?,updated_at=? WHERE id=?').run(input.name,input.managerId,scopes,Number(input.enabled),input.url,Number(input.webhookEnabled),events,Number(changed),iso(),current.id);if(changed)cancel(current.id);});return{status:200,body:{integration:publicRow(row(current.id))}};
    }
    if(method==='POST'&&['rotate','rotate-webhook-secret'].includes(match[2])){
      fields(body,[]);const key=credentials(),secret=`whsec_${randomBytes(32).toString('base64url')}`;
      transaction(db,()=>{if(match[2]==='rotate')db.prepare('UPDATE integrations SET token_hash=?,token_prefix=?,token_expires_at=?,updated_at=? WHERE id=?').run(key.tokenHash,key.prefix,key.expires,iso(),current.id);else{db.prepare('UPDATE integrations SET webhook_secret=?,revision=revision+1,updated_at=? WHERE id=?').run(secret,iso(),current.id);cancel(current.id);}});
      return{status:200,body:{integration:publicRow(row(current.id)),...(match[2]==='rotate'?{apiKey:key.apiKey}:{webhookSecret:secret})}};
    }
    fail(404,'NOT_FOUND','Operação de integração não encontrada.');
  }
  function rate(bucket,maximum){const window=Math.floor(Date.now()/60000)*60000;transaction(db,()=>{db.prepare('DELETE FROM integration_limits WHERE window_start<?').run(window);const count=db.prepare('SELECT attempts FROM integration_limits WHERE bucket=? AND window_start=?').get(bucket,window)?.attempts||0;if(count>=maximum)fail(429,'INTEGRATION_RATE_LIMIT','Muitas requisições. Aguarde um minuto.');db.prepare('INSERT INTO integration_limits VALUES(?,?,1) ON CONFLICT(bucket) DO UPDATE SET window_start=excluded.window_start,attempts=integration_limits.attempts+1').run(bucket,window);});}
  function authenticate(headers,peer){rate(`peer:${hash(String(peer||'unknown'))}`,600);const token=/^Bearer (baze_[A-Za-z0-9_-]{43})$/.exec(headers.authorization||'')?.[1];const integration=token?db.prepare('SELECT * FROM integrations WHERE token_hash=?').get(hash(token)):null;if(!valid(integration))fail(401,'INVALID_API_KEY','Chave de API inválida ou indisponível.');rate(`key:${integration.id}`,120);return integration;}
  function page(params,normal=50,max=100){const raw=params.get('limit'),limit=raw===null?normal:Number(raw),cursor=params.get('cursor')||'';if(!Number.isInteger(limit)||limit<1||limit>max||cursor&&!UUID.test(cursor))fail(400,'INVALID_PAGE','Paginação inválida.');return{limit,cursor};}
  function external(method,path,body,headers,params,peer){
    const current=authenticate(headers,peer),resource=/^\/api\/integrations\/v1\/(contacts|conversations|tasks|tickets|managers)$/.exec(path)?.[1];
    if(!resource)fail(404,'NOT_FOUND','Recurso de API não encontrado.');
    const scopes=JSON.parse(current.scopes),required=resource==='managers'?null:`${resource}:${method==='POST'?'write':'read'}`;
    if(required&&!scopes.includes(required)||resource==='managers'&&!scopes.length)fail(403,'INSUFFICIENT_SCOPE','Esta chave não permite essa operação.');
    if(method==='POST'&&resource==='tasks'){
      fields(body,['managerId','title','dueAt','clientRequestId']);const owner=body.managerId||current.manager_id;
      if(typeof owner!=='string'||current.manager_id&&owner!==current.manager_id||!db.prepare(`SELECT 1 FROM users WHERE id=? AND ${available}`).get(owner))fail(400,'INVALID_MANAGER','Responsável fora do escopo da integração.');
      const title=text(body.title,'Título',250);if(typeof body.dueAt!=='string'||!Number.isFinite(Date.parse(body.dueAt)))fail(400,'INVALID_INTEGRATION_INPUT','Prazo inválido.');
      if(typeof body.clientRequestId!=='string'||!UUID.test(body.clientRequestId))fail(400,'INVALID_REQUEST_ID','Informe um identificador de requisição UUID.');
      const dueAt=new Date(body.dueAt).toISOString(),requestId=body.clientRequestId.toLowerCase(),digest=hash(JSON.stringify([owner,title,dueAt]));let created=false,result;
      transaction(db,()=>{if(!valid(row(current.id)))fail(401,'INVALID_API_KEY','Chave de API inválida ou indisponível.');if(!db.prepare(`SELECT 1 FROM users WHERE id=? AND ${available}`).get(owner))fail(400,'INVALID_MANAGER','Responsável indisponível.');const previous=db.prepare('SELECT * FROM integration_task_requests WHERE integration_id=? AND request_id=?').get(current.id,requestId);if(previous){if(previous.digest!==digest)fail(409,'IDEMPOTENCY_CONFLICT','Identificador já usado em outra tarefa.');result=db.prepare('SELECT * FROM tasks WHERE id=?').get(previous.task_id);if(!result||current.manager_id&&result.manager_id!==current.manager_id)fail(404,'NOT_FOUND','Tarefa não encontrada neste escopo.');return;}const id=randomUUID(),at=iso();db.prepare('INSERT INTO tasks VALUES(?,?,?,?,NULL,?)').run(id,owner,title,dueAt,at);db.prepare('INSERT INTO integration_task_requests VALUES(?,?,?,?)').run(current.id,requestId,digest,id);db.prepare('INSERT INTO activity VALUES(?,?,NULL,?,?,?,?)').run(randomUUID(),current.owner_id,owner,'task_created','Tarefa criada por integração.',at);enqueue('task.created',{taskId:id,managerId:owner,dueAt,completedAt:null},at);result=db.prepare('SELECT * FROM tasks WHERE id=?').get(id);created=true;});
      return{status:created?201:200,body:{task:safeTask(result)},managerIds:[owner]};
    }
    if(method!=='GET')fail(405,'METHOD_NOT_ALLOWED','Método não disponível nesta API.');
    const{limit,cursor}=page(params),args=[],conditions=[];let select,from;
    if(resource==='contacts'){select='DISTINCT p.*';from='contacts p JOIN conversations c ON c.contact_id=p.id';if(current.manager_id){conditions.push('c.assignee_id=?');args.push(current.manager_id);}}
    if(resource==='conversations'){select='c.id,c.contact_id,c.channel_id,c.assignee_id,c.unread_count,c.last_message_at,c.last_customer_message_at';from='conversations c';if(current.manager_id){conditions.push('c.assignee_id=?');args.push(current.manager_id);}}
    if(resource==='tasks'){select='p.*';from='tasks p';if(current.manager_id){conditions.push('p.manager_id=?');args.push(current.manager_id);}}
    if(resource==='tickets'){select='p.id,p.number,p.created_by_id,p.assigned_to_id,p.contact_id,p.status,p.priority,p.department,p.created_at,p.updated_at,p.resolved_at';from='tickets p';if(current.manager_id){conditions.push('p.created_by_id=?');args.push(current.manager_id);}}
    if(resource==='managers'){select='p.id,p.name';from='users p';conditions.push("p.approval_status='approved' AND p.archived_at IS NULL");if(current.manager_id){conditions.push('p.id=?');args.push(current.manager_id);}}
    if(current.manager_id&&['contacts','conversations'].includes(resource)&&conversationIdsForIntegration){conditions.push('c.id IN (SELECT value FROM json_each(?))');args.push(JSON.stringify(conversationIdsForIntegration(current)));}
    const alias=resource==='conversations'?'c':'p';if(cursor){conditions.push(`${alias}.id>?`);args.push(cursor);}
    const rows=db.prepare(`SELECT ${select} FROM ${from}${conditions.length?' WHERE '+conditions.join(' AND '):''} ORDER BY ${alias}.id LIMIT ?`).all(...args,limit+1),nextCursor=rows.length>limit?rows[limit-1].id:null;
    const items=rows.slice(0,limit).map(item=>resource==='contacts'?{id:item.id,name:contactProjection?.(item,current)?.name||item.name,phone:item.chat_type==='group'?null:item.phone,chatType:item.chat_type,stage:item.stage,createdAt:item.created_at}:resource==='conversations'?{id:item.id,contactId:item.contact_id,channelId:item.channel_id,assigneeId:item.assignee_id,unreadCount:item.unread_count,lastMessageAt:item.last_message_at,lastCustomerMessageAt:item.last_customer_message_at}:resource==='tasks'?safeTask(item):resource==='tickets'?{id:item.id,number:item.number,createdById:item.created_by_id,assignedToId:item.assigned_to_id,contactId:item.contact_id,status:item.status,priority:item.priority,department:item.department,createdAt:item.created_at,updatedAt:item.updated_at,resolvedAt:item.resolved_at}:item);
    return{status:200,body:{items,nextCursor}};
  }
  function enqueue(type,data,at=iso()){
    if(closed||!INTEGRATION_EVENTS.includes(type))return;
    const allowed=['managerId','messageId','conversationId','channelId','contactId','taskId','ticketId','status','stage','priority','dueAt','completedAt','createdAt','updatedAt','resolvedAt'];
    const safe=Object.fromEntries(Object.entries(data).filter(([key,value])=>allowed.includes(key)&&(value===null||typeof value==='string'||typeof value==='number'))),id=randomUUID();
    const payload=JSON.stringify({id,type,createdAt:at,data:safe});
    for(const integration of db.prepare('SELECT * FROM integrations WHERE enabled=1 AND webhook_enabled=1').all()){
      if(!valid(integration)||!integration.webhook_url||!JSON.parse(integration.webhook_events).includes(type)||integration.manager_id&&safe.managerId!==integration.manager_id||integration.manager_id&&safe.conversationId&&conversationAllowed&&!conversationAllowed(integration,safe.conversationId))continue;
      const backlog=db.prepare("SELECT COUNT(*) AS n FROM integration_deliveries WHERE integration_id=? AND status IN ('pending','sending')").get(integration.id).n;
      db.prepare('INSERT INTO integration_deliveries(id,integration_id,event_id,event_type,payload,revision,status,next_attempt_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)').run(randomUUID(),integration.id,id,type,payload,integration.revision,backlog>=1000?'failed':'pending',Date.now(),at,at);prune(integration.id);
    }
    if(autoStart)queueMicrotask(()=>drain().catch(()=>{}));
  }
  function scopeStillValid(integration,data){if(!integration.manager_id)return true;if(data.conversationId&&conversationAllowed&&!conversationAllowed(integration,data.conversationId))return false;let owner;if(data.conversationId)owner=db.prepare('SELECT assignee_id AS id FROM conversations WHERE id=?').get(data.conversationId)?.id;else if(data.taskId)owner=db.prepare('SELECT manager_id AS id FROM tasks WHERE id=?').get(data.taskId)?.id;else if(data.ticketId)owner=db.prepare('SELECT created_by_id AS id FROM tickets WHERE id=?').get(data.ticketId)?.id;else owner=data.managerId;return owner===integration.manager_id;}
  async function work(){
    for(let count=0;count<50&&!closed;count++){
      const at=Date.now();let delivery;
      transaction(db,()=>{db.prepare("UPDATE integration_deliveries SET status=CASE WHEN attempts>=5 THEN 'failed' ELSE 'pending' END,lease_until=NULL WHERE status='sending' AND lease_until<=?").run(at);delivery=db.prepare("SELECT * FROM integration_deliveries WHERE status='pending' AND next_attempt_at<=? ORDER BY next_attempt_at,rowid LIMIT 1").get(at);if(delivery)db.prepare("UPDATE integration_deliveries SET status='sending',attempts=attempts+1,lease_until=?,updated_at=? WHERE id=? AND status='pending'").run(at+30000,iso(),delivery.id);});
      if(!delivery)break;const integration=db.prepare('SELECT * FROM integrations WHERE id=?').get(delivery.integration_id),payload=JSON.parse(delivery.payload);
      if(!valid(integration)||!integration.webhook_enabled||integration.revision!==delivery.revision||!JSON.parse(integration.webhook_events).includes(delivery.event_type)||!scopeStillValid(integration,payload.data)){db.prepare("UPDATE integration_deliveries SET status='cancelled',lease_until=NULL,updated_at=? WHERE id=?").run(iso(),delivery.id);continue;}
      let statusCode=null,success=false;controller=new AbortController();activeIntegrationId=integration.id;let timer;
      try{const result=await Promise.race([Promise.resolve().then(()=>{const latest=row(integration.id);if(closed||controller.signal.aborted||!valid(latest)||latest.revision!==delivery.revision||!scopeStillValid(latest,payload.data))throw new Error('WEBHOOK_CANCELLED');return transport({url:integration.webhook_url,body:delivery.payload,secret:integration.webhook_secret,eventId:delivery.event_id,signal:controller.signal});}),new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(new Error('WEBHOOK_TIMEOUT'));},10000);timer.unref?.();})]);statusCode=Number.isInteger(result?.statusCode)?result.statusCode:null;success=statusCode>=200&&statusCode<300;}catch{}finally{clearTimeout(timer);controller=null;activeIntegrationId=null;}
      if(closed)break;const attempts=delivery.attempts+1,terminal=attempts>=5||statusCode>=400&&statusCode<500&&![408,425,429].includes(statusCode),next=Date.now()+[5000,30000,120000,600000,3600000][Math.min(attempts-1,4)];
      db.prepare("UPDATE integration_deliveries SET status=?,status_code=?,next_attempt_at=?,lease_until=NULL,updated_at=? WHERE id=? AND status='sending'").run(success?'delivered':terminal?'failed':'pending',statusCode,next,iso(),delivery.id);
      prune(integration.id);
    }
  }
  function drain(){if(closed)return Promise.resolve();if(active)return active;active=work().finally(()=>{active=null;});return active;}
  const timer=autoStart?setInterval(()=>drain().catch(()=>{}),1000):null;timer?.unref?.();
  return{manage,external,enqueue,drain,async close(){closed=true;clearInterval(timer);controller?.abort();await active?.catch(()=>{});}};
}
