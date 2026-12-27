import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const entry='if (adminInviteRequested) checkAdminInviteLink(); else if (setupRequested) checkSetupLink(); else checkSession();';
assert.ok(source.includes(entry));
const testSource=source.replace(entry,'window.masterWorkspaceTest={state,managerDashboardModel,renderManagerDashboard,renderDashboard,renderTeam,renderTeamDashboard,renderTickets,ticketSummaryScope,ticketCounts,openTeamDashboard,openManagerInbox,openManagerTasks,openManagerArea,openManagerCommercial,filteredConversations,agendaModel,agendaState,agendaDateKey,setBootstrap,endSession};');
const ids=items=>Array.from(items,item=>item.id).sort();
const local=(day,hour=0,minute=0,second=0,millisecond=0)=>new Date(2026,11,day,hour,minute,second,millisecond).toISOString();
const now=new Date(2026,11,24,12);
class FixedDate extends Date {
  constructor(...args){super(...(args.length?args:[now.getTime()]));}
  static now(){return now.getTime();}
}

function fixture(){
  const nodes=new Map(),events=new Map(),requests=[];let document;
  class Element {
    constructor(){this.style={setProperty(){}};this.dataset={};this.attributes={};this.value='';this.isConnected=true;this.scrollTop=0;const classes=new Set();this.classList={add(...names){names.forEach(name=>classes.add(name));},remove(...names){names.forEach(name=>classes.delete(name));},toggle(name,force){if(force===undefined)force=!classes.has(name);if(force)classes.add(name);else classes.delete(name);return force;},contains:name=>classes.has(name)};}
    set innerHTML(value){this._html=value;for(const [,id] of value.matchAll(/id="([^"]+)"/g))nodes.set(id,new Element());}get innerHTML(){return this._html || '';}
    setAttribute(name,value){this.attributes[name]=value;}querySelector(selector){if(selector==='span')return this.inlineSpan ||= new Element();return null;}querySelectorAll(){return[];}matches(){return false;}contains(){return false;}focus(){document.activeElement=this;}getClientRects(){return[{}];}closest(selector){return selector==='button'?this:null;}
  }
  document={body:new Element(),documentElement:new Element(),hidden:false,querySelector(){return null;},querySelectorAll(){return[];},getElementById:id=>nodes.get(id)||null,addEventListener:(name,fn)=>{if(!events.has(name))events.set(name,[]);events.get(name).push(fn);}};document.activeElement=document.body;
  for(const id of ['app','authRoot','view','nav','bn','nums','numbersLabel','menu','meBtn','accountLabel','scrim','sheet','title','sub','connection','syncBanner','syncError','sidebarToggle','toast'])nodes.set(id,new Element());
  const window={location:{hostname:'crm.example.test',pathname:'/',hash:'',search:''},history:{replaceState(){},pushState(){},back(){}},matchMedia:()=>({matches:false}),addEventListener(){}};
  const fetch=async(url,options={})=>{requests.push({url,method:options.method || 'GET'});return{ok:true,status:200,headers:{get:()=> 'application/json'},async json(){return{messages:[],hasMore:false};}};};
  vm.runInNewContext(testSource,{window,document,fetch,HTMLElement:Element,HTMLFormElement:Element,URLSearchParams,URL,Intl,Date:FixedDate,setInterval:()=>1,clearInterval(){},setTimeout:()=>1,clearTimeout(){},requestAnimationFrame:()=>1},{filename:'app.js'});
  const api=window.masterWorkspaceTest,state=api.state;
  const alice={id:'alice',name:'Alice <Equipe>',email:'alice@example.test',role:'manager',active:true,approvalStatus:'approved'},bob={id:'bob',name:'Bob',email:'PRIVATE_B_EMAIL@example.test',role:'manager',active:true,approvalStatus:'approved'},master={id:'master',name:'Master',role:'admin',active:true,approvalStatus:'approved'};
  const conversation=(id,contactId,channelId,assigneeId,lastActivityAt,status,unreadCount=0)=>({id,contactId,channelId,assigneeId,unreadCount,lastMessageAt:lastActivityAt,lastMessage:lastActivityAt?{direction:'in',type:'text',text:id}:null,operations:{operationalStatus:status,lastActivityAt}});
  Object.assign(state,{user:alice,users:[master,alice,bob],dashboardUser:'bob',funnelResponsible:'bob',inboxResponsible:'bob',view:'dash',channels:[{id:'a-channel',managerId:'alice',managerName:alice.name,name:'Meu canal',displayPhone:'5511111111111',status:'connected'},{id:'b-channel',managerId:'bob',managerName:bob.name,name:'Canal transferido',displayPhone:'5522222222222',status:'disconnected'}],contacts:[{id:'lead',name:'Lead <próprio>',chatType:'direct',phone:'5533333333333',stage:'lead',tags:[]},{id:'active',name:'Seller ativo próprio',chatType:'direct',phone:'5544444444444',stage:'ativo',tags:[]},{id:'group',name:'Grupo <próprio>',chatType:'group',stage:'ativo',tags:[]},{id:'private-b',name:'PRIVATE_B_CONTACT',chatType:'direct',stage:'ativo',tags:[]}],conversations:[conversation('a-new','lead','a-channel','alice',local(24,11),'novo'),conversation('a-wait','active','a-channel','alice',local(24,11,30),'aguardando',2),conversation('a-duplicate','active','b-channel','alice',local(23,10),'em_conversa'),{...conversation('a-group','group','a-channel','alice',local(24,11,50),null,3),chatType:'group'},conversation('a-unknown','lead','a-channel','alice',null,null),conversation('b-private','private-b','b-channel','bob',local(24,12),'aguardando',100)],tickets:[{id:'a-ticket1',createdById:'alice',title:'Pedido próprio',status:'open'},{id:'a-ticket2',createdById:'alice',title:'Outro pedido próprio',status:'waiting'},{id:'a-resolved',createdById:'alice',title:'Pedido encerrado',status:'resolved'},{id:'b-ticket',createdById:'bob',title:'PRIVATE_B_TICKET',status:'open'}]});
  const task=(id,dueAt,completedAt=null,managerId='alice')=>({id,managerId,title:id,dueAt,completedAt});
  state.tasks=[task('yesterday',local(23,23,59,59,999)),task('today-start',local(24)),task('today-before-now',local(24,11)),task('today-exact-now',local(24,12)),task('today-end',local(24,23,59,59,999)),task('tomorrow',local(25)),task('done-today',local(24,10),local(24,11)),task('done-yesterday',local(23,10),local(23,11)),task('invalid-date','not-a-date'),task('PRIVATE_B_TASK',local(23),null,'bob')];
  state.activity=[...Array.from({length:5},(_,index)=>({id:`a-activity-${index}`,managerId:'alice',conversationId:index%2?'a-new':null,description:`Ação própria ${index}`,createdAt:local(24,11,index)})),{id:'b-activity',managerId:'bob',conversationId:'b-private',description:'PRIVATE_B_ACTIVITY',createdAt:local(24,12)}];
  state.conversations.find(item=>item.id==='a-unknown').lastMessageAt=local(25,12);
  const metric={managerId:'alice',receivedMessages:7,sentMessages:4,activationsRecorded:2,openTickets:2,resolvedTickets:1,operationalCounts:{novo:1,em_conversa:1,aguardando:1,inativo:0},stageCounts:{lead:1,conversa:0,onboarding:0,ativo:1,perdido:0}};
  state.operations={inactiveDays:7,metricsByManager:[{...metric,managerId:'bob',receivedMessages:99991,sentMessages:99992,activationsRecorded:99993,openTickets:99994},metric],origins:[],conversationOperations:[]};
  return{api,state,nodes,requests,alice,bob,metric,async click(dataset){const button=new Element();button.dataset=dataset;for(const fn of events.get('click') || [])await fn({target:button});},change(id,value,dataset={}){const element=nodes.get(id) || new Element();element.id=id;element.value=value;element.dataset=dataset;for(const fn of events.get('change') || [])fn({target:element});},input(id,value){const element=nodes.get(id);assert.ok(element);element.id=id;element.value=value;for(const fn of events.get('input') || [])fn({target:element});}};
}


function masterFixture(){
  const f=fixture();f.master=f.state.users.find(user=>user.role==='admin');f.state.user=f.master;
  f.pending={id:'pending',name:'Pendente',role:'manager',active:false,approvalStatus:'pending'};
  f.removed={id:'removed',name:'Removido',role:'manager',active:false,approvalStatus:'approved',archivedAt:local(23)};
  f.state.users.push(f.pending,f.removed);
  f.bootstrap=(user=f.state.user)=>({user:{...user},users:f.state.users.map(item=>({...item})),channels:f.state.channels.map(item=>({...item})),contacts:f.state.contacts.map(item=>({...item})),conversations:f.state.conversations.map(item=>({...item})),tasks:f.state.tasks.map(item=>({...item})),activity:f.state.activity.map(item=>({...item})),tickets:f.state.tickets.map(item=>({...item})),operations:f.state.operations});
  return f;
}

test('a master explicitly opens the manager operational panel without changing the authenticated identity or losing the analytical profile',async()=>{
  const f=masterFixture(),authenticated=f.state.user;assert.equal(f.state.teamDashboardMode,'metrics');
  await f.click({managerWorkspace:'alice'});assert.equal(f.state.view,'equipe');assert.equal(f.state.teamDashboardUser,'alice');assert.equal(f.state.teamDashboardMode,'workspace');assert.equal(f.state.user,authenticated);assert.equal(f.state.user.role,'admin');
  const html=f.nodes.get('view').innerHTML;assert.match(html,/manager-dashboard/);assert.match(html,/Alice &lt;Equipe&gt;/);assert.doesNotMatch(html,/PRIVATE_B_CONTACT|PRIVATE_B_TASK|PRIVATE_B_ACTIVITY|PRIVATE_B_EMAIL|PRIVATE_B_TICKET|99991|99992|99993|99994/);assert.equal(f.requests.length,0);
  await f.click({dashboardUser:'alice'});assert.equal(f.state.teamDashboardMode,'metrics');assert.equal(f.state.teamDashboardUser,'alice');assert.match(f.nodes.get('view').innerHTML,/team-dashboard/);assert.doesNotMatch(f.nodes.get('view').innerHTML,/class="manager-dashboard"/);assert.equal(f.state.user,authenticated);
});

test('master workspace models switch A to B using each real scope and never fall back to the master or another metric',async()=>{
  const f=masterFixture();await f.click({managerWorkspace:'alice'});const a=f.api.managerDashboardModel(now,'alice');
  assert.deepEqual(ids(a.data.contacts),['active','lead']);assert.deepEqual(ids(a.data.channels),['a-channel']);assert.equal(a.receivedMessages,7);assert.equal(a.data.active,1);assert.equal(a.data.groups,1);
  await f.click({managerWorkspace:'bob'});const b=f.api.managerDashboardModel(now,'bob');assert.deepEqual(ids(b.data.contacts),['private-b']);assert.deepEqual(ids(b.data.channels),['b-channel']);assert.deepEqual(ids(b.conversations),['b-private']);assert.equal(b.receivedMessages,99991);assert.equal(f.state.user.id,'master');assert.match(f.nodes.get('view').innerHTML,/PRIVATE_B_CONTACT/);assert.doesNotMatch(f.nodes.get('view').innerHTML,/Seller ativo próprio|Ação própria/);
  f.state.operations.metricsByManager=f.state.operations.metricsByManager.filter(metric=>metric.managerId!=='bob');const missing=f.api.managerDashboardModel(now,'bob');assert.equal(missing.metric,null);assert.equal(missing.receivedMessages,null);assert.equal(missing.sentMessages,null);assert.equal(missing.activationsRecorded,null);assert.equal(f.requests.length,0);
});

test('a manager cannot use an explicit model target or forged workspace state to inspect or route to another person',async()=>{
  const f=fixture();assert.equal(f.api.managerDashboardModel(now,'bob').data.userId,'alice');
  Object.assign(f.state,{view:'equipe',teamDashboardUser:'bob',teamDashboardMode:'workspace'});await f.click({managerWorkspace:'bob'});assert.equal(f.state.user.id,'alice');assert.equal(f.state.user.role,'manager');
  f.api.openManagerInbox('unread');assert.equal(f.state.inboxResponsible,'alice');assert.deepEqual(ids(f.api.filteredConversations()),['a-group','a-wait']);
  f.api.openManagerTasks('today');assert.equal(f.state.agenda.responsibleId,'alice');f.api.openManagerArea('funil');assert.equal(f.state.funnelResponsible,'alice');assert.equal(f.requests.length,0);
});

test('workspace inbox shortcuts select the person and correct real filters without reading a message',async()=>{
  const f=masterFixture();
  for(const [action,expected] of [['all',['a-duplicate','a-group','a-new','a-unknown','a-wait']],['unread',['a-group','a-wait']],['waiting',['a-wait']]]){
    await f.click({managerWorkspace:'alice'});f.state.inboxResponsible='bob';f.state.query='old';f.state.channelFilter='b-channel';await f.click({managerInbox:action});
    assert.equal(f.state.view,'inbox');assert.equal(f.state.inboxResponsible,'alice');assert.equal(f.state.query,'');assert.equal(f.state.channelFilter,'all');assert.deepEqual(ids(f.api.filteredConversations()),expected);assert.equal(f.state.user.id,'master');
  }
  assert.equal(f.state.conversations.find(conversation=>conversation.id==='a-wait').unreadCount,2);assert.equal(f.state.conversations.find(conversation=>conversation.id==='a-group').unreadCount,3);assert.equal(f.requests.length,0);
});

test('workspace area shortcuts replace stale filters with the selected manager across funnel, connections and tickets',async()=>{
  const f=masterFixture();await f.click({managerWorkspace:'alice'});Object.assign(f.state,{funnelResponsible:'bob',funnelMode:'commercial',funnelCommercialStage:'ativo',funnelFrom:'2020-01-01',funnelTo:'2020-01-02'});
  await f.click({managerArea:'funil'});assert.equal(f.state.view,'funil');assert.equal(f.state.funnelResponsible,'alice');assert.equal(f.state.funnelMode,'operational');assert.equal(f.state.funnelCommercialStage,'all');assert.equal(f.state.funnelFrom,'');assert.equal(f.state.funnelTo,'');
  await f.click({managerWorkspace:'alice'});f.state.connectionFilter='bob';f.state.connectionsSection='integrations';await f.click({managerArea:'conexoes'});assert.equal(f.state.view,'conexoes');assert.equal(f.state.connectionFilter,'alice');assert.equal(f.state.connectionsSection,'whatsapp');assert.doesNotMatch(f.nodes.get('view').innerHTML,/data-connect="b-channel"/);
  await f.click({managerWorkspace:'alice'});f.state.ticketQuery='old';f.state.ticketFilters={status:'resolved',department:'old',priority:'urgent',creator:'bob'};f.state.activeTicket='b-ticket';await f.click({managerArea:'tickets'});assert.equal(f.state.view,'tickets');assert.equal(f.state.ticketQuery,'');assert.equal(f.state.ticketFilters.creator,'alice');assert.equal(f.state.ticketFilters.status,'all');assert.equal(f.state.ticketFilters.department,'');assert.equal(f.state.ticketFilters.priority,'');assert.equal(f.state.activeTicket,null);assert.doesNotMatch(f.nodes.get('ticketList')?.innerHTML || f.nodes.get('view').innerHTML,/PRIVATE_B_TICKET/);assert.equal(f.requests.length,0);
});

test('workspace agenda, commercial stage and task creation select the manager without silently falling back when paused',async()=>{
  const f=masterFixture();await f.click({managerWorkspace:'alice'});await f.click({managerTasks:'today'});assert.equal(f.state.view,'agenda');assert.equal(f.state.agenda.responsibleId,'alice');assert.equal(f.state.agenda.selectedDay,f.api.agendaDateKey(now));assert.equal(f.state.agenda.mode,'day');
  await f.click({managerWorkspace:'alice'});await f.click({managerTasks:'pending'});assert.equal(f.state.agenda.responsibleId,'alice');assert.equal(f.state.agenda.mode,'pending');
  await f.click({managerWorkspace:'alice'});await f.click({managerCommercial:'ativo'});assert.equal(f.state.view,'funil');assert.equal(f.state.funnelResponsible,'alice');assert.equal(f.state.funnelMode,'commercial');assert.equal(f.state.funnelCommercialStage,'ativo');
  await f.click({managerWorkspace:'alice'});await f.click({managerArea:'new-task'});assert.equal(f.state.modal?.kind,'task');assert.match(f.nodes.get('sheet').innerHTML,/<option value="alice" selected/);assert.doesNotMatch(f.nodes.get('sheet').innerHTML,/<option value="master" selected/);
  await f.click({action:'close-modal'});f.alice.active=false;await f.click({managerWorkspace:'alice'});await f.click({managerArea:'new-task'});assert.notEqual(f.state.modal?.kind,'task');assert.doesNotMatch(f.nodes.get('sheet').innerHTML,/<option value="master" selected/);assert.equal(f.state.user.id,'master');assert.equal(f.requests.length,0);
});

test('pending, archived and nonexistent targets cannot open operational workspaces or supply a model',async()=>{
  const f=masterFixture();await f.click({managerWorkspace:'alice'});
  for(const target of ['pending','removed','missing']){
    await f.click({managerWorkspace:target});assert.notEqual(f.state.teamDashboardUser,target);assert.equal(f.api.managerDashboardModel(now,target),null);
  }
  f.api.openTeamDashboard('removed');assert.equal(f.state.teamDashboardUser,'removed');assert.equal(f.state.teamDashboardMode,'metrics');assert.match(f.nodes.get('view').innerHTML,/Removido/);assert.doesNotMatch(f.nodes.get('view').innerHTML,/class="manager-dashboard"/);assert.equal(f.requests.length,0);
});

test('same-account refresh retains the workspace, while logout, role loss, removed target and identity change reset its mode',async()=>{
  for(const action of ['refresh','logout','role','removed','account']){
    const f=masterFixture();await f.click({managerWorkspace:'alice'});
    if(action==='logout')f.api.endSession();
    else{
      const user=action==='role'?{...f.master,role:'manager'}:action==='account'?f.bob:f.master,data=f.bootstrap(user);
      if(action==='removed')data.users=data.users.map(item=>item.id==='alice'?{...item,archivedAt:local(24),active:false}:item);
      f.api.setBootstrap(data);
    }
    if(action==='refresh'){assert.equal(f.state.teamDashboardMode,'workspace');assert.equal(f.state.teamDashboardUser,'alice');}
    else{assert.equal(f.state.teamDashboardMode,'metrics');if(action!=='removed')assert.equal(f.state.teamDashboardUser,null);}
  }
});

test('Admin remains global and master-only workspace actions require an actual workspace context',async()=>{
  const f=masterFixture();await f.click({managerWorkspace:'alice'});await f.click({view:'dash'});assert.equal(f.state.view,'dash');const html=f.nodes.get('view').innerHTML;assert.match(html,/overview-dashboard/);assert.doesNotMatch(html,/class="manager-dashboard"/);assert.match(html,/<dt>Contatos<\/dt><dd>3<\/dd>/);
  const before={view:f.state.view,inbox:f.state.inboxResponsible,agenda:f.state.agenda,funnel:f.state.funnelResponsible};
  f.api.openManagerInbox('unread');f.api.openManagerTasks('today');f.api.openManagerArea('tickets');f.api.openManagerCommercial('ativo');assert.equal(f.state.view,before.view);assert.equal(f.state.inboxResponsible,before.inbox);assert.equal(f.state.agenda,before.agenda);assert.equal(f.state.funnelResponsible,before.funnel);assert.equal(f.state.user.id,'master');assert.equal(f.state.user.role,'admin');assert.equal(f.requests.length,0);
});

test('the workspace responsible selector changes the operational target without changing the master session',async()=>{
  const f=masterFixture(),authenticated=f.state.user;await f.click({managerWorkspace:'alice'});
  assert.match(f.nodes.get('view').innerHTML,/id="managerWorkspaceResponsible"/);f.change('managerWorkspaceResponsible','bob');
  assert.equal(f.state.view,'equipe');assert.equal(f.state.teamDashboardMode,'workspace');assert.equal(f.state.teamDashboardUser,'bob');assert.equal(f.state.user,authenticated);assert.equal(f.state.user.role,'admin');assert.match(f.nodes.get('view').innerHTML,/PRIVATE_B_CONTACT/);assert.doesNotMatch(f.nodes.get('view').innerHTML,/Seller ativo próprio|Ação própria/);
  f.change('managerWorkspaceResponsible','removed');assert.equal(f.state.teamDashboardUser,'bob');
  f.state.user=f.alice;f.change('managerWorkspaceResponsible','bob');assert.equal(f.state.user.id,'alice');assert.equal(f.api.managerDashboardModel(now,'bob').data.userId,'alice');assert.equal(f.requests.length,0);
});

test('ticket summaries, totals, search and polling titles keep the selected creator scope',async()=>{
  const f=masterFixture();await f.click({managerWorkspace:'alice'});await f.click({managerArea:'tickets'});
  assert.deepEqual(ids(f.api.ticketSummaryScope()),['a-resolved','a-ticket1','a-ticket2']);assert.deepEqual({...f.api.ticketCounts()},{open:1,in_progress:0,waiting:1,resolved:1});assert.match(f.nodes.get('view').innerHTML,/2 em aberto · 3 no total|Exibindo 3 de 3 chamados/);
  f.input('ticketSearch','Outro');assert.equal(f.nodes.get('ticketResultCount').textContent,'Exibindo 1 de 3 chamados');assert.deepEqual({...f.api.ticketCounts()},{open:1,in_progress:0,waiting:1,resolved:1});
  f.state.ticketQuery='';f.change('ticketCreator','bob',{ticketFilter:'creator'});assert.deepEqual(ids(f.api.ticketSummaryScope()),['b-ticket']);assert.equal(f.nodes.get('ticketScopeTitle').textContent,'Chamados de Bob');assert.equal(f.nodes.get('ticketPendingCount').textContent,'1 em aberto · 1 no total');assert.equal(f.nodes.get('ticketResultCount').textContent,'Exibindo 1 de 1 chamados');assert.deepEqual({...f.api.ticketCounts()},{open:1,in_progress:0,waiting:0,resolved:0});
  f.bob.name='Bob atualizado';f.api.renderTickets(f.nodes.get('view'));assert.equal(f.nodes.get('ticketScopeTitle').textContent,'Chamados de Bob atualizado');assert.equal(f.state.user.id,'master');assert.equal(f.requests.length,0);
});

test('a responsible without tickets remains selected and displays zero creator-scoped totals',async()=>{
  const f=masterFixture();await f.click({managerWorkspace:'master'});await f.click({managerArea:'tickets'});
  assert.equal(f.state.ticketFilters.creator,'master');assert.deepEqual(ids(f.api.ticketSummaryScope()),[]);assert.deepEqual({...f.api.ticketCounts()},{open:0,in_progress:0,waiting:0,resolved:0});
  const html=f.nodes.get('view').innerHTML;assert.match(html,/Chamados de Master/);assert.match(html,/0 em aberto · 0 no total/);assert.match(html,/Exibindo 0 de 0 chamados/);assert.match(html,/<option value="master" selected>Master<\/option>/);assert.doesNotMatch(html,/PRIVATE_B_TICKET|Pedido próprio|Outro pedido próprio|data-ticket="/);assert.equal(f.requests.length,0);
});

