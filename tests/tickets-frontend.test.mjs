import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';

const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const entry='if (adminInviteRequested) checkAdminInviteLink(); else if (setupRequested) checkSetupLink(); else checkSession();';
assert.ok(source.includes(entry));
const testSource=source.replace(entry,'window.ticketTest={state,visibleTickets,filteredTickets,ticketCounts,renderTicketSummary,ticketSellerContacts,renderTicketList,renderTicketHeading,renderTicketOverview,renderTicketEvents,renderTicketAdmin,renderTickets,renderView,renderShell,newTicketModal,submitTicketCreate,submitTicketComment,captureTicketAdminDraft,submitTicketAdmin,openTicket,loadTicket,applyTicketResult,setBootstrap,closeModal,endSession};');
const clone=value=>JSON.parse(JSON.stringify(value));
const ids=rows=>Array.from(rows,row=>row.id).sort();
function deferred(){let resolve;const promise=new Promise(r=>{resolve=r;});return{promise,resolve};}

function fixture(role='manager') {
  const nodes=new Map(),requests=[],events=new Map();let document,handler=null,sequence=10;
  class Element {
    constructor(tag='div'){this.tagName=tag.toUpperCase();this.dataset={};this.attributes={};this.children=[];this.fields=new Map();this.style={setProperty(name,value){this[name]=value;}};this.isConnected=true;this.scrollTop=0;this.value='';this.open=false;this.classList={add(){},remove(){},toggle(){},contains(){return false;}};}
    set id(value){this._id=value;nodes.set(value,this);}get id(){return this._id;}
    set innerHTML(value){
      for(const select of this.selects || []){select.isConnected=false;if(document.activeElement===select)document.activeElement=document.body;}
      for(const child of this.children)if(nodes.get(child.id)===child)nodes.delete(child.id);this._html=value;this.children=[];this.selects=[];
      for(const match of value.matchAll(/<([a-z][a-z0-9]*)\b([^>]*)>/gi)){const id=/\bid="([^"]+)"/.exec(match[2])?.[1];if(!id)continue;const child=new Element(match[1]);child.id=id;child.dataset.ticketId=/data-ticket-id="([^"]+)"/.exec(match[2])?.[1];child.value=/value="([^"]*)"/.exec(match[2])?.[1] || '';child.open=/(?:^|\s)open(?:\s|$)/.test(match[2]);this.children.push(child);}
      for(const [,key,options] of value.matchAll(/<select\b[^>]*data-ticket-filter="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)){const select=new Element('select');select.dataset.ticketFilter=key;select.innerHTML=options;this.selects.push(select);}
      if(this.tagName==='SELECT')this.value=/<option value="([^"]*)" selected/.exec(value)?.[1] ?? /<option value="([^"]*)"/.exec(value)?.[1] ?? '';
      if(this.id==='view'){const filters=/<div id="ticketFilters">([\s\S]*?)<\/div>/.exec(value);if(filters && nodes.has('ticketFilters'))nodes.get('ticketFilters').innerHTML=filters[1]+'</div>';}
    }
    get innerHTML(){return this._html || '';}
    setAttribute(name,value){this.attributes[name]=value;}removeAttribute(name){delete this.attributes[name];}
    querySelector(selector){if(selector==='span')return this.span ||= new Element('span');if(selector==='fieldset')return this.fieldset ||= new Element('fieldset');const key=/^select\[data-ticket-filter="([^"]+)"\]$/.exec(selector)?.[1];if(key)return this.selects?.find(select=>select.dataset.ticketFilter===key)||null;const name=/^\[name="([^"]+)"\]$/.exec(selector)?.[1];return name?this.fields.get(name)||null:null;}
    querySelectorAll(selector){return selector==='select[data-ticket-filter]'?this.selects || []:[];}focus(){document.activeElement=this;}blur(){document.activeElement=document.body;this.onblur?.();}contains(element){return this.selects?.includes(element) || this.children.some(child=>child===element || child.contains(element));}matches(){return false;}getClientRects(){return[{}];}closest(selector){return selector==='button' && this.tagName==='BUTTON'?this:null;}
  }
  document={body:new Element(),documentElement:new Element(),hidden:false,getElementById:id=>nodes.get(id)||null,querySelector:()=>null,querySelectorAll:()=>[],addEventListener:(name,fn)=>{if(!events.has(name))events.set(name,[]);events.get(name).push(fn);}};document.activeElement=document.body;
  for(const id of ['app','authRoot','view','nav','bn','nums','menu','meBtn','accountLabel','scrim','sheet','title','sub','connection','syncBanner','syncError','toast']){const element=new Element();element.id=id;}
  let mobile=false;const window={location:{hostname:'crm.example.test',pathname:'/',hash:'',search:''},history:{replaceState(){},back(){}},addEventListener(){},matchMedia:()=>({matches:mobile})};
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
  return{api,state,nodes,requests,window,document,user,serverTickets,details,bootstrap,form,createValues,adminValues,setMobile(value){mobile=value;},handler(fn){handler=fn;},async detail(){await api.loadTicket('own-ticket');return api.state.ticketDetails.get('own-ticket').ticket;},async click(dataset){const button=new Element('button');button.dataset=dataset;for(const fn of events.get('click') || [])await fn({target:button});},input(id,value){const input=nodes.get(id);input.value=value;for(const fn of events.get('input') || [])fn({target:input});}};
}

test('eight desktop destinations and the five-button mobile menu retain scoped tickets without master controls for managers',()=>{
  const f=fixture();f.api.renderShell();assert.equal(f.nodes.get('bn').style['--n'],5);assert.equal([...f.nodes.get('nav').innerHTML.matchAll(/data-view="/g)].length,8);assert.match(f.nodes.get('nav').innerHTML,/data-view="tickets"/);assert.match(f.nodes.get('bn').innerHTML,/data-action="more-navigation"/);assert.doesNotMatch(f.nodes.get('bn').innerHTML,/data-view="tickets"/);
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
  assert.match(f.api.renderTicketOverview(ticket),/data-open-conversation="seller-chat"/);f.state.conversations[0].assigneeId='other-manager';assert.doesNotMatch(f.api.renderTicketOverview(ticket),/data-open-conversation=/);assert.match(f.api.renderTicketHeading(ticket),/Seller &lt;Real&gt;/);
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

test('ticket summary separates all four actual statuses and never counts an unauthorized creator',()=>{
  const f=fixture('admin');f.state.tickets[1].status='in_progress';f.state.tickets.push({...f.state.tickets[0],id:'waiting',number:3,status:'waiting',createdById:'other-manager'},{...f.state.tickets[0],id:'resolved',number:4,status:'resolved',createdById:'other-manager'});
  assert.deepEqual({...f.api.ticketCounts()},{open:1,in_progress:1,waiting:1,resolved:1});f.api.renderTickets(f.nodes.get('view'));assert.match(f.nodes.get('view').innerHTML,/Central de chamados/);assert.match(f.nodes.get('view').innerHTML,/3 em aberto · 4 no total/);assert.match(f.api.renderTicketSummary(),/Em andamento/);
  f.state.user={...f.user,role:'manager'};assert.deepEqual({...f.api.ticketCounts()},{open:1,in_progress:0,waiting:0,resolved:0});
});

test('search covers protocol, subject, seller, creator, department and internal assignee only within authorized tickets',()=>{
  const f=fixture('admin');Object.assign(f.state.tickets[1],{title:'Análise de repasse',sellerName:'Seller Norte',createdByName:'Marina',assignedToId:'second-master',assignedToName:'Daniela',department:'Financeiro'});
  for(const query of ['#2','analise','Seller Norte','Marina','Financeiro','Daniela']){f.state.ticketQuery=query;assert.deepEqual(ids(f.api.filteredTickets()),['other-ticket']);}
  f.state.ticketFilters.priority='normal';assert.deepEqual(ids(f.api.filteredTickets()),[]);assert.match(f.api.renderTicketList(),/Nenhum chamado encontrado/);f.state.ticketFilters.priority='';f.state.user={...f.user,role:'manager'};assert.deepEqual(ids(f.api.filteredTickets()),[]);f.state.tickets=[];assert.match(f.api.renderTicketList(),/Nenhum chamado aberto ainda/);
});

test('ticket cards and detail identify people, priority, status and dated lifecycle before the initial message',async()=>{
  const f=fixture('admin');Object.assign(f.state.tickets[0],{assignedToId:'second-master',assignedToName:'Master <Suporte>',priority:'high'});const row=f.api.renderTicketList();
  assert.match(row,/Chamado #1/);assert.match(row,/priority-high/);assert.match(row,/Prioridade Alta/);for(const label of ['Aberto por','Departamento','Responsável','Aberto em','Atualizado em'])assert.match(row,new RegExp(`<dt>${label}</dt>`));assert.match(row,/Master &lt;Suporte&gt;/);
  const ticket=await f.detail();Object.assign(ticket,{status:'resolved',resolution:'Resolução <confirmada>',resolvedAt:'2026-12-25T12:00:00Z'});f.state.view='tickets';f.state.activeTicket='own-ticket';f.api.renderTickets(f.nodes.get('view'));const html=f.nodes.get('view').innerHTML;
  assert.ok(html.indexOf('ticket-metadata')<html.indexOf('Mensagem inicial'));assert.match(html,/<dt>Resolvido em<\/dt>/);assert.match(html,/Mensagem inicial/);assert.match(html,/Resolução registrada/);assert.match(html,/Resolução &lt;confirmada&gt;/);assert.match(html,/Histórico de acompanhamento/);
});

test('search and filters survive polling and Back without replacing the search node or erasing comment and creation drafts',async()=>{
  const f=fixture();f.state.view='tickets';f.api.renderTickets(f.nodes.get('view'));const search=f.nodes.get('ticketSearch');f.input('ticketSearch','Dúvida');
  f.state.ticketComments.set('own-ticket','Comentário não enviado');f.state.ticketCreateDraft.title='Novo rascunho';await f.click({ticketStatus:'open'});f.api.setBootstrap(f.bootstrap());f.api.renderTickets(f.nodes.get('view'));assert.equal(f.nodes.get('ticketSearch'),search);assert.equal(f.state.ticketQuery,'Dúvida');assert.equal(f.state.ticketFilters.status,'open');
  await f.api.openTicket('own-ticket');await f.click({action:'tickets-back'});assert.equal(f.state.ticketQuery,'Dúvida');assert.equal(f.nodes.get('ticketSearch').value,'Dúvida');assert.equal(f.state.ticketComments.get('own-ticket'),'Comentário não enviado');assert.equal(f.state.ticketCreateDraft.title,'Novo rascunho');
  await f.click({action:'ticket-reset-filters'});assert.equal(f.state.ticketQuery,'');assert.equal(f.state.ticketFilters.status,'all');assert.equal(f.state.ticketComments.get('own-ticket'),'Comentário não enviado');assert.equal(f.state.ticketCreateDraft.title,'Novo rascunho');
});

test('fresh mobile filters stay collapsed even with a status quick-filter while desktop starts expanded',()=>{
  const mobile=fixture('admin');mobile.setMobile(true);mobile.state.ticketFilters.status='open';mobile.api.renderTickets(mobile.nodes.get('view'));assert.equal(mobile.nodes.get('ticketFilterPanel').open,false);assert.match(mobile.nodes.get('view').innerHTML,/Filtros · 1 aplicado/);
  const desktop=fixture('admin');desktop.api.renderTickets(desktop.nodes.get('view'));assert.equal(desktop.nodes.get('ticketFilterPanel').open,true);
});

test('advanced filters reopen on mobile Back and polling only updates their label without replacing or reopening the native details',async()=>{
  const f=fixture('admin');f.setMobile(true);Object.assign(f.state.ticketFilters,{department:'Financeiro',priority:'urgent',creator:'other-manager'});f.state.ticketQuery='Outro';f.state.view='tickets';f.api.renderTickets(f.nodes.get('view'));assert.equal(f.nodes.get('ticketFilterPanel').open,true);
  f.state.ticketComments.set('other-ticket','Rascunho preservado');await f.api.openTicket('other-ticket');await f.click({action:'tickets-back'});assert.equal(f.nodes.get('ticketFilterPanel').open,true);assert.equal(f.state.ticketFilters.department,'Financeiro');assert.equal(f.state.ticketFilters.priority,'urgent');assert.equal(f.state.ticketFilters.creator,'other-manager');assert.equal(f.state.ticketQuery,'Outro');
  const panel=f.nodes.get('ticketFilterPanel');panel.open=false;f.state.ticketFilters.creator='';f.api.renderTickets(f.nodes.get('view'));assert.equal(f.nodes.get('ticketFilterPanel'),panel);assert.equal(panel.open,false);assert.equal(f.nodes.get('ticketFilterSummary').textContent,'Filtros · 2 aplicados');assert.equal(f.state.ticketComments.get('other-ticket'),'Rascunho preservado');
});

test('new SSE options retain every filter select and the focused native picker until blur',()=>{
  for(const focusedKey of ['status','department','priority','creator']){
    const f=fixture('admin');f.setMobile(true);f.state.view='tickets';f.api.renderTickets(f.nodes.get('view'));
    const container=f.nodes.get('ticketFilters'),selects=new Map(container.querySelectorAll('select[data-ticket-filter]').map(select=>[select.dataset.ticketFilter,select])),focused=selects.get(focusedKey),oldOptions=focused.innerHTML,search=f.nodes.get('ticketSearch'),panel=f.nodes.get('ticketFilterPanel');
    assert.equal(selects.size,4);focused.focus();f.state.ticketComments.set('own-ticket','Rascunho preservado');
    f.serverTickets.push({...f.serverTickets[0],id:'new-ticket',number:3,createdById:'new-person',createdByName:'Pessoa <Nova>',department:'Departamento novo'});f.api.setBootstrap(f.bootstrap());f.api.renderView();
    assert.equal(f.nodes.get('ticketFilters'),container);assert.equal(f.nodes.get('ticketSearch'),search);assert.equal(f.nodes.get('ticketFilterPanel'),panel);assert.equal(f.document.activeElement,focused);assert.equal(focused.innerHTML,oldOptions);
    for(const [key,select] of selects){assert.equal(container.querySelector(`select[data-ticket-filter="${key}"]`),select);assert.equal(select.isConnected,true);}
    if(focusedKey==='creator')focused.onblur();else focused.blur();assert.match(selects.get('department').innerHTML,/Departamento novo/);assert.match(selects.get('creator').innerHTML,/Pessoa &lt;Nova&gt;/);assert.doesNotMatch(selects.get('creator').innerHTML,/<Nova>/);assert.equal(f.state.ticketComments.get('own-ticket'),'Rascunho preservado');assert.equal(f.requests.length,0);
  }
});

test('clearing ticket filters updates values without replacing selects and a role loss removes master-only filters',async()=>{
  const f=fixture('admin');f.state.view='tickets';Object.assign(f.state.ticketFilters,{status:'open',department:'Financeiro',priority:'urgent',creator:'other-manager'});f.api.renderTickets(f.nodes.get('view'));
  const container=f.nodes.get('ticketFilters'),selects=container.querySelectorAll('select[data-ticket-filter]');selects.find(select=>select.dataset.ticketFilter==='department').focus();await f.click({action:'ticket-reset-filters'});
  assert.deepEqual(container.querySelectorAll('select[data-ticket-filter]'),selects);for(const select of selects)assert.equal(select.value,select.dataset.ticketFilter==='status'?'all':'');
  f.state.user={...f.state.user,role:'manager'};f.api.renderTickets(f.nodes.get('view'));const remaining=f.nodes.get('ticketFilters').querySelectorAll('select[data-ticket-filter]');assert.equal(remaining.length,1);assert.equal(remaining[0].dataset.ticketFilter,'status');assert.doesNotMatch(f.nodes.get('view').innerHTML,/data-ticket-filter="(?:department|priority|creator)"/);assert.equal(f.requests.length,0);
});
