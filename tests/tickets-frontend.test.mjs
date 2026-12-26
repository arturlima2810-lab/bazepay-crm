import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';

const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const entry='if (adminInviteRequested) checkAdminInviteLink(); else if (setupRequested) checkSetupLink(); else checkSession();';
assert.ok(source.includes(entry));
const testSource=source.replace(entry,'window.ticketTest={state,visibleTickets,filteredTickets,ticketSellerContacts,renderTicketList,renderTicketOverview,renderTicketEvents,renderTicketAdmin,renderTickets,renderShell,newTicketModal,submitTicketCreate,submitTicketComment,captureTicketAdminDraft,submitTicketAdmin,openTicket,loadTicket,applyTicketResult,setBootstrap,closeModal,endSession};');
const clone=value=>JSON.parse(JSON.stringify(value));
const ids=rows=>Array.from(rows,row=>row.id).sort();
function deferred(){let resolve;const promise=new Promise(r=>{resolve=r;});return{promise,resolve};}

function fixture(role='manager') {
  const nodes=new Map(),requests=[],events=new Map();let document,handler=null,sequence=10;
  class Element {
    constructor(tag='div'){this.tagName=tag.toUpperCase();this.dataset={};this.attributes={};this.children=[];this.fields=new Map();this.style={setProperty(name,value){this[name]=value;}};this.isConnected=true;this.scrollTop=0;this.value='';this.classList={add(){},remove(){},toggle(){},contains(){return false;}};}
    set id(value){this._id=value;nodes.set(value,this);}get id(){return this._id;}
    set innerHTML(value){this._html=value;this.children=[];for(const match of value.matchAll(/<([a-z][a-z0-9]*)\b([^>]*)>/gi)){const id=/\bid="([^"]+)"/.exec(match[2])?.[1];if(!id)continue;const child=new Element(match[1]);child.id=id;child.dataset.ticketId=/data-ticket-id="([^"]+)"/.exec(match[2])?.[1];child.value=/value="([^"]*)"/.exec(match[2])?.[1] || '';this.children.push(child);}}
    get innerHTML(){return this._html || '';}
    setAttribute(name,value){this.attributes[name]=value;}removeAttribute(name){delete this.attributes[name];}
    querySelector(selector){if(selector==='span')return this.span ||= new Element('span');if(selector==='fieldset')return this.fieldset ||= new Element('fieldset');const name=/^\[name="([^"]+)"\]$/.exec(selector)?.[1];return name?this.fields.get(name)||null:null;}
    querySelectorAll(){return [];}focus(){document.activeElement=this;}contains(){return false;}matches(){return false;}getClientRects(){return[{}];}closest(){return null;}
  }
  document={body:new Element(),documentElement:new Element(),hidden:false,getElementById:id=>nodes.get(id)||null,querySelector:()=>null,querySelectorAll:()=>[],addEventListener:(name,fn)=>{if(!events.has(name))events.set(name,[]);events.get(name).push(fn);}};document.activeElement=document.body;
  for(const id of ['app','authRoot','view','nav','bn','nums','menu','meBtn','accountLabel','scrim','sheet','title','sub','connection','syncBanner','syncError','toast']){const element=new Element();element.id=id;}
  const window={location:{hostname:'crm.example.test',pathname:'/',hash:'',search:''},history:{replaceState(){},back(){}},addEventListener(){},matchMedia:()=>({matches:false})};
  const user={id:role==='admin'?'master':'manager',name:role==='admin'?'Master':'Gerente',role,active:true,approvalStatus:'approved'};
  const users=[user,{id:'other-manager',name:'Outro gerente',role:'manager',active:true,approvalStatus:'approved'},{id:'second-master',name:'Master <Suporte>',role:'admin',active:true,approvalStatus:'approved'},{id:'paused-master',name:'Master inativo',role:'admin',active:false,approvalStatus:'approved'}];
  const base={priority:'normal',status:'open',department:'Triagem',assignedToId:null,assignedToName:null,contactId:'seller',sellerName:'Seller <Real>',sellerPhone:'5511111111111',description:'Problema <descrito>',createdAt:'2026-12-24T12:00:00Z',updatedAt:'2026-12-24T12:00:00Z',resolvedAt:null,resolution:null};
  const own={...base,id:'own-ticket',number:1,createdById:user.id,createdByName:user.name,title:'Dúvida <Seller>'};
  const other={...base,id:'other-ticket',number:2,createdById:'other-manager',createdByName:'Outro gerente',title:'Outro chamado',priority:'urgent',department:'Financeiro'};
  const serverTickets=[own,other],details=new Map(serverTickets.map(ticket=>[ticket.id,{ticket,events:[{id:'event-'+ticket.id,ticketId:ticket.id,actorId:ticket.createdById,actorName:ticket.createdByName,kind:'created',text:'Chamado criado.',createdAt:ticket.createdAt}]}])),creationRequests=new Map(),commentRequests=new Map();
  let state;
  const bootstrap=()=>({user:clone(state?.user || user),users:clone(users),channels:[],contacts:clone(state.contacts),conversations:clone(state.conversations),tasks:[],activity:[],tickets:clone(serverTickets)});
  async function normal(request){
    if(request.url==='/api/bootstrap')return{data:bootstrap()};
    if(request.url==='/api/tickets' && request.method==='POST'){
      if(creationRequests.has(request.body.clientRequestId))return{data:clone(creationRequests.get(request.body.clientRequestId))};
      const ticket={...base,...request.body,id:'created-'+(++sequence),number:sequence,createdById:user.id,createdByName:user.name};const result={ticket,events:[{id:'created-event',actorId:user.id,actorName:user.name,kind:'created',text:'Chamado criado.',createdAt:ticket.createdAt}]};serverTickets.push(ticket);details.set(ticket.id,result);creationRequests.set(request.body.clientRequestId,result);return{status:201,data:clone(result)};
    }
    const match=/^\/api\/tickets\/([^/]+)(\/comments)?$/.exec(request.url);if(!match)throw new Error('Unexpected local request '+request.url);
    const id=decodeURIComponent(match[1]),result=details.get(id);if(!result)return{status:404,data:{error:{message:'Não encontrado'}}};
    if(request.method==='POST'){
      const key=id+request.body.clientRequestId;if(commentRequests.has(key))return{data:clone(commentRequests.get(key))};
      result.events.push({id:'comment-'+(++sequence),actorId:user.id,actorName:user.name,kind:'comment',text:request.body.text,createdAt:'2026-12-24T13:00:00Z'});result.ticket.updatedAt='2026-12-24T13:00:00Z';commentRequests.set(key,result);return{status:201,data:clone(result)};
    }
    if(request.method==='PATCH'){Object.assign(result.ticket,request.body);if(result.ticket.status==='resolved')result.ticket.resolvedAt='2026-12-24T13:00:00Z';result.events.push({id:'update-'+(++sequence),actorId:user.id,actorName:user.name,kind:'status_changed',text:'Encaminhamento atualizado.',createdAt:'2026-12-24T13:00:00Z'});}
    return{data:clone(result)};
  }
  const fetch=async(url,options={})=>{const request={url,method:options.method || 'GET',body:options.body?JSON.parse(options.body):null};requests.push(request);const result=handler?await handler(request,normal):await normal(request);const status=result.status || 200;return{ok:status<400,status,headers:{get:()=> 'application/json'},async json(){return result.data;}};};
  vm.runInNewContext(testSource,{window,document,fetch,crypto:{randomUUID},HTMLElement:Element,HTMLFormElement:Element,URLSearchParams,URL,Intl,Date,setInterval:()=>1,setTimeout:()=>1,clearTimeout(){},requestAnimationFrame:()=>1},{filename:'app.js'});
  const api=window.ticketTest;state=api.state;Object.assign(state,{user,users:clone(users),tickets:clone(serverTickets),contacts:[{id:'seller',name:'Seller <Real>',phone:'5511111111111',chatType:'direct',stage:'lead'},{id:'group',name:'Grupo',chatType:'group'}],conversations:[{id:'seller-chat',contactId:'seller',assigneeId:user.id,channelId:'channel',lastMessage:{direction:'in'}},{id:'group-chat',contactId:'group',assigneeId:user.id,chatType:'group'}]});
  function form(id,ticketId='own-ticket',values={}){const element=new Element('form');element.id=id;element.dataset.ticketId=ticketId;for(const [name,value] of Object.entries(values)){const field=new Element();field.value=value;element.fields.set(name,field);}return element;}
  const createValues=overrides=>new Map(Object.entries({title:'Ajuda ao seller',description:'Detalhes necessários para resolver',priority:'normal',contactId:'seller',...overrides}));
  const adminValues=overrides=>new Map(Object.entries({status:'open',priority:'normal',department:'Triagem',assignedToId:'',resolution:'',...overrides}));
  return{api,state,nodes,requests,window,user,serverTickets,details,bootstrap,form,createValues,adminValues,handler(fn){handler=fn;},async detail(){await api.loadTicket('own-ticket');return api.state.ticketDetails.get('own-ticket').ticket;}};
}

test('six navigation destinations include scoped tickets while managers never see another creator or master controls',()=>{
  const f=fixture();f.api.renderShell();assert.equal(f.nodes.get('bn').style['--n'],6);assert.match(f.nodes.get('nav').innerHTML,/data-view="tickets"/);assert.match(f.nodes.get('bn').innerHTML,/Chamados/);
  assert.deepEqual(ids(f.api.visibleTickets()),['own-ticket']);const list=f.api.renderTicketList();assert.match(list,/Dúvida &lt;Seller&gt;/);assert.doesNotMatch(list,/Outro chamado|<Seller>/);
  f.state.view='tickets';f.state.activeTicket='own-ticket';f.api.renderTickets(f.nodes.get('view'));assert.doesNotMatch(f.nodes.get('view').innerHTML,/ticketAdminForm|Encaminhamento e resolução/);
});

test('master filters combine status, department, priority and creator without changing any ticket',()=>{
  const f=fixture('admin');assert.deepEqual(ids(f.api.visibleTickets()),['other-ticket','own-ticket']);
  Object.assign(f.state.ticketFilters,{status:'open',department:'Financeiro',priority:'urgent',creator:'other-manager'});assert.deepEqual(ids(f.api.filteredTickets()),['other-ticket']);
  f.state.ticketFilters.priority='high';assert.deepEqual(ids(f.api.filteredTickets()),[]);assert.equal(f.requests.length,0);
});

test('ticket creation accepts only accessible direct sellers and retains a UUID through a lost response retry',async()=>{
  const f=fixture();assert.deepEqual(ids(f.api.ticketSellerContacts()),['seller']);f.api.newTicketModal();
  assert.doesNotMatch(f.nodes.get('sheet').innerHTML,/<option value="group"/);let first=true;
  f.handler(async(request,normal)=>{const result=await normal(request);if(request.url==='/api/tickets' && first){first=false;throw new Error('Lost local response');}return result;});
  const form=f.form('ticketCreateForm');await assert.rejects(f.api.submitTicketCreate(form,f.createValues()),/conectar ao servidor/);const requestId=f.state.ticketCreateDraft.requestId;assert.match(requestId,/^[0-9a-f-]{36}$/);assert.equal(f.window.CrmCanApplyUpdate(),false);
  await f.api.submitTicketCreate(form,f.createValues());const posts=f.requests.filter(request=>request.url==='/api/tickets');assert.equal(posts.length,2);assert.equal(posts[0].body.clientRequestId,posts[1].body.clientRequestId);assert.equal(f.serverTickets.length,3);assert.equal(f.state.ticketCreateDraft.title,'');assert.equal(f.state.activeTicket,'created-11');
});

test('validation keeps missing details, oversized comments and unauthorized seller references local',async()=>{
  const f=fixture(),form=f.form('ticketCreateForm');
  await assert.rejects(f.api.submitTicketCreate(form,f.createValues({title:''})),/assunto/);await assert.rejects(f.api.submitTicketCreate(form,f.createValues({description:'x'.repeat(8001)})),/detalhes/);await assert.rejects(f.api.submitTicketCreate(form,f.createValues({contactId:'group'})),/seller não está disponível/);
  await assert.rejects(f.api.submitTicketComment(f.form('ticketCommentForm'),new Map([['text','x'.repeat(4001)]])),/comentário/);assert.equal(f.requests.length,0);
});

test('detail history is escaped and seller conversation links disappear after reassignment',async()=>{
  const f=fixture(),ticket=await f.detail();const history=f.api.renderTicketEvents([{actorName:'<Admin>',kind:'comment',text:'<script>alert(1)</script>',createdAt:ticket.createdAt}]);
  assert.match(history,/&lt;Admin&gt;/);assert.match(history,/&lt;script&gt;/);assert.doesNotMatch(history,/<script>|<Admin>/);
  assert.match(f.api.renderTicketOverview(ticket),/data-open-conversation="seller-chat"/);f.state.conversations[0].assigneeId='other-manager';assert.doesNotMatch(f.api.renderTicketOverview(ticket),/data-open-conversation=/);assert.match(f.api.renderTicketOverview(ticket),/Seller &lt;Real&gt;/);
});

test('comments retain UUID on retry and preserve later typing while realtime refresh keeps the same composer',async()=>{
  const f=fixture();await f.detail();f.state.view='tickets';f.state.activeTicket='own-ticket';f.state.ticketComments.set('own-ticket','Comentário em edição');f.api.renderTickets(f.nodes.get('view'));
  const composer=f.nodes.get('ticketCommentText');f.state.ticketDetails.get('own-ticket').events.push({id:'new',actorName:'Master',text:'Resposta da equipe',createdAt:'2026-12-24T13:00:00Z'});f.api.renderTickets(f.nodes.get('view'));assert.equal(f.nodes.get('ticketCommentText'),composer);
  let first=true;f.handler(async(request,normal)=>{const result=await normal(request);if(request.url.endsWith('/comments') && first){first=false;throw new Error('Lost response');}return result;});
  const form=f.form('ticketCommentForm'),values=new Map([['text','Comentário em edição']]);await assert.rejects(f.api.submitTicketComment(form,values));await f.api.submitTicketComment(form,values);
  const posts=f.requests.filter(request=>request.url.endsWith('/comments'));assert.equal(posts[0].body.clientRequestId,posts[1].body.clientRequestId);assert.equal(f.details.get('own-ticket').events.filter(event=>event.kind==='comment').length,1);assert.equal(f.state.ticketComments.has('own-ticket'),false);
});

test('only master can triage and resolution is required before closing with an active approved internal assignee',async()=>{
  const manager=fixture();await manager.detail();await manager.api.submitTicketAdmin(manager.form('ticketAdminForm'),manager.adminValues({status:'resolved',resolution:'Tentativa'}));assert.equal(manager.requests.some(request=>request.method==='PATCH'),false);
  const f=fixture('admin');await f.detail();const html=f.api.renderTicketAdmin(f.state.ticketDetails.get('own-ticket').ticket);assert.match(html,/Master &lt;Suporte&gt;/);assert.doesNotMatch(html,/<option value="other-manager"|<option value="paused-master"/);assert.match(html,/list="ticketDepartments"/);
  const form=f.form('ticketAdminForm');await assert.rejects(f.api.submitTicketAdmin(form,f.adminValues({status:'resolved'})),/resolução/);assert.equal(f.requests.some(request=>request.method==='PATCH'),false);
  await f.api.submitTicketAdmin(form,f.adminValues({status:'resolved',resolution:'Problema resolvido com o seller.',department:'Tecnologia',assignedToId:'second-master'}));const patch=f.requests.find(request=>request.method==='PATCH');assert.equal(patch.body.status,'resolved');assert.equal(patch.body.resolution,'Problema resolvido com o seller.');assert.equal(patch.body.assignedToId,'second-master');assert.equal(f.state.ticketDetails.get('own-ticket').ticket.status,'resolved');
});

test('realtime triage changes cannot silently overwrite an existing admin draft',async()=>{
  const f=fixture('admin');await f.detail();const form=f.form('ticketAdminForm'),values=f.adminValues({department:'Operações'});f.api.captureTicketAdminDraft(form,values);
  f.state.ticketDetails.get('own-ticket').ticket.status='waiting';await assert.rejects(f.api.submitTicketAdmin(form,values),/mudou enquanto você editava/);assert.equal(f.requests.some(request=>request.method==='PATCH'),false);assert.equal(f.window.CrmCanApplyUpdate(),false);
});

test('drafts survive closing and navigation, block automatic updates, and are cleared on logout or lost access',async()=>{
  const f=fixture();assert.equal(f.window.CrmCanApplyUpdate(),true);f.state.ticketCreateDraft.title='Rascunho';assert.equal(f.window.CrmCanApplyUpdate(),false);f.api.newTicketModal();f.api.closeModal();assert.equal(f.state.ticketCreateDraft.title,'Rascunho');assert.equal(f.window.CrmCanApplyUpdate(),false);
  f.state.ticketCreateDraft.title='';f.state.ticketComments.set('own-ticket','Rascunho de comentário');assert.equal(f.window.CrmCanApplyUpdate(),false);const payload=f.bootstrap();payload.tickets=payload.tickets.filter(ticket=>ticket.id!=='own-ticket');f.api.setBootstrap(payload);assert.equal(f.state.ticketComments.has('own-ticket'),false);
  f.api.endSession();assert.equal(f.state.tickets.length,0);assert.equal(f.state.ticketCreateDraft.title,'');assert.equal(f.state.ticketDetails.size,0);
});

test('late detail responses and mutations cannot populate a different session or reopen a closed composer',async()=>{
  const f=fixture(),late=deferred();f.handler(request=>request.url==='/api/tickets/own-ticket'?late.promise:{data:{}});const loading=f.api.loadTicket('own-ticket');f.api.endSession();late.resolve({data:{ticket:clone(f.serverTickets[0]),events:[]}});await loading;assert.equal(f.state.ticketDetails.size,0);assert.equal(f.state.user,null);
  const g=fixture(),response=deferred();g.api.newTicketModal();g.handler(async(request,normal)=>{const result=await normal(request);if(request.url==='/api/tickets')await response.promise;return result;});const pending=g.api.submitTicketCreate(g.form('ticketCreateForm'),g.createValues());g.api.closeModal();g.state.view='agenda';response.resolve();await pending;assert.equal(g.state.modal,null);assert.equal(g.state.view,'agenda');
});

test('a late unauthorized response from an earlier user cannot log out a new bootstrap session or erase its drafts',async()=>{
  const f=fixture(),late=deferred();f.handler(()=>late.promise);const loading=f.api.loadTicket('own-ticket'),epoch=f.state.epoch;
  const nextUser={id:'new-manager',name:'Novo gerente',role:'manager',active:true,approvalStatus:'approved'},nextTicket={...f.serverTickets[0],id:'new-ticket',createdById:nextUser.id,createdByName:nextUser.name};
  f.api.setBootstrap({...f.bootstrap(),user:nextUser,users:[nextUser],tickets:[nextTicket]});assert.equal(f.state.epoch,epoch);
  f.state.ticketCreateDraft.title='Rascunho da nova sessão';f.state.ticketComments.set(nextTicket.id,'Comentário da nova sessão');
  late.resolve({status:401,data:{error:{code:'UNAUTHORIZED',message:'Sessão antiga expirada'}}});await loading;
  assert.equal(f.state.user.id,nextUser.id);assert.equal(f.state.ticketCreateDraft.title,'Rascunho da nova sessão');assert.equal(f.state.ticketComments.get(nextTicket.id),'Comentário da nova sessão');assert.deepEqual(ids(f.api.visibleTickets()),['new-ticket']);assert.equal(f.state.ticketErrors.size,0);
});
