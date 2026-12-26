import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const entry='if (adminInviteRequested) checkAdminInviteLink(); else if (setupRequested) checkSetupLink(); else checkSession();';
assert.ok(source.includes(entry));
const testSource=source.replace(entry,'window.managerDashboardTest={state,managerDashboardModel,renderManagerDashboard,renderDashboard,filteredConversations,agendaModel,agendaState,agendaDateKey,newContactModal};');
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
    setAttribute(name,value){this.attributes[name]=value;}querySelector(){return null;}querySelectorAll(){return[];}matches(){return false;}contains(){return false;}focus(){document.activeElement=this;}getClientRects(){return[{}];}closest(selector){return selector==='button'?this:null;}
  }
  document={body:new Element(),documentElement:new Element(),hidden:false,querySelector(){return null;},querySelectorAll(){return[];},getElementById:id=>nodes.get(id)||null,addEventListener:(name,fn)=>{if(!events.has(name))events.set(name,[]);events.get(name).push(fn);}};document.activeElement=document.body;
  for(const id of ['app','authRoot','view','nav','bn','nums','numbersLabel','menu','meBtn','accountLabel','scrim','sheet','title','sub','connection','syncBanner','syncError','sidebarToggle'])nodes.set(id,new Element());
  const window={location:{hostname:'crm.example.test',pathname:'/',hash:'',search:''},history:{replaceState(){},pushState(){},back(){}},matchMedia:()=>({matches:false}),addEventListener(){}};
  const fetch=async(url,options={})=>{requests.push({url,method:options.method || 'GET'});return{ok:true,status:200,headers:{get:()=> 'application/json'},async json(){return{messages:[],hasMore:false};}};};
  vm.runInNewContext(testSource,{window,document,fetch,HTMLElement:Element,HTMLFormElement:Element,URLSearchParams,URL,Intl,Date:FixedDate,setInterval:()=>1,clearInterval(){},setTimeout:()=>1,clearTimeout(){},requestAnimationFrame:()=>1},{filename:'app.js'});
  const api=window.managerDashboardTest,state=api.state;
  const alice={id:'alice',name:'Alice <Equipe>',email:'alice@example.test',role:'manager',active:true,approvalStatus:'approved'},bob={id:'bob',name:'Bob',email:'PRIVATE_B_EMAIL@example.test',role:'manager',active:true,approvalStatus:'approved'},master={id:'master',name:'Master',role:'admin',active:true,approvalStatus:'approved'};
  const conversation=(id,contactId,channelId,assigneeId,lastActivityAt,status,unreadCount=0)=>({id,contactId,channelId,assigneeId,unreadCount,lastMessageAt:lastActivityAt,lastMessage:lastActivityAt?{direction:'in',type:'text',text:id}:null,operations:{operationalStatus:status,lastActivityAt}});
  Object.assign(state,{user:alice,users:[master,alice,bob],dashboardUser:'bob',funnelResponsible:'bob',inboxResponsible:'bob',view:'dash',channels:[{id:'a-channel',managerId:'alice',managerName:alice.name,name:'Meu canal',displayPhone:'5511111111111',status:'connected'},{id:'b-channel',managerId:'bob',managerName:bob.name,name:'Canal transferido',displayPhone:'5522222222222',status:'disconnected'}],contacts:[{id:'lead',name:'Lead <próprio>',chatType:'direct',phone:'5533333333333',stage:'lead',tags:[]},{id:'active',name:'Seller ativo próprio',chatType:'direct',phone:'5544444444444',stage:'ativo',tags:[]},{id:'group',name:'Grupo <próprio>',chatType:'group',stage:'ativo',tags:[]},{id:'private-b',name:'PRIVATE_B_CONTACT',chatType:'direct',stage:'ativo',tags:[]}],conversations:[conversation('a-new','lead','a-channel','alice',local(24,11),'novo'),conversation('a-wait','active','a-channel','alice',local(24,11,30),'aguardando',2),conversation('a-duplicate','active','b-channel','alice',local(23,10),'em_conversa'),{...conversation('a-group','group','a-channel','alice',local(24,11,50),null,3),chatType:'group'},conversation('a-unknown','lead','a-channel','alice',null,null),conversation('b-private','private-b','b-channel','bob',local(24,12),'aguardando',100)],tickets:[{id:'a-ticket1',createdById:'alice',title:'Pedido próprio',status:'open'},{id:'a-ticket2',createdById:'alice',title:'Outro pedido próprio',status:'waiting'},{id:'a-resolved',createdById:'alice',title:'Pedido encerrado',status:'resolved'},{id:'b-ticket',createdById:'bob',title:'PRIVATE_B_TICKET',status:'open'}]});
  const task=(id,dueAt,completedAt=null,managerId='alice')=>({id,managerId,title:id,dueAt,completedAt});
  state.tasks=[task('yesterday',local(23,23,59,59,999)),task('today-start',local(24)),task('today-before-now',local(24,11)),task('today-exact-now',local(24,12)),task('today-end',local(24,23,59,59,999)),task('tomorrow',local(25)),task('done-today',local(24,10),local(24,11)),task('done-yesterday',local(23,10),local(23,11)),task('invalid-date','not-a-date'),task('PRIVATE_B_TASK',local(23),null,'bob')];
  state.activity=[...Array.from({length:5},(_,index)=>({id:`a-activity-${index}`,managerId:'alice',conversationId:index%2?'a-new':null,description:`Ação própria ${index}`,createdAt:local(24,11,index)})),{id:'b-activity',managerId:'bob',conversationId:'b-private',description:'PRIVATE_B_ACTIVITY',createdAt:local(24,12)}];
  state.conversations.find(item=>item.id==='a-unknown').lastMessageAt=local(25,12);
  const metric={managerId:'alice',receivedMessages:7,sentMessages:4,activationsRecorded:2,openTickets:2,resolvedTickets:1,operationalCounts:{novo:1,em_conversa:1,aguardando:1,inativo:0},stageCounts:{lead:1,conversa:0,onboarding:0,ativo:1,perdido:0}};
  state.operations={inactiveDays:7,metricsByManager:[{...metric,managerId:'bob',receivedMessages:99991,sentMessages:99992,activationsRecorded:99993,openTickets:99994},metric],origins:[],conversationOperations:[]};
  return{api,state,nodes,requests,alice,bob,metric,async click(dataset){const button=new Element();button.dataset=dataset;for(const fn of events.get('click') || [])await fn({target:button});}};
}

test('manager model ignores other dashboard filters and a wider payload before projecting contacts, channels, activity and metrics',()=>{
  const f=fixture();f.metric.operationalCounts={novo:90,em_conversa:91,aguardando:92,inativo:93};const model=f.api.managerDashboardModel(now);
  assert.equal(model.data.userId,'alice');assert.equal(model.metric.managerId,'alice');assert.deepEqual(ids(model.data.contacts),['active','lead']);assert.equal(model.data.active,1);assert.equal(model.data.groups,1);
  assert.deepEqual(ids(model.data.channels),['a-channel']);assert.equal(model.data.conversations.find(item=>item.id==='a-duplicate').channelId,'b-channel');
  assert.ok(model.data.activity.every(item=>item.id.startsWith('a-activity-')));assert.equal(model.receivedMessages,7);assert.equal(model.sentMessages,4);assert.equal(model.activationsRecorded,2);assert.deepEqual(ids(model.openTickets),['a-ticket1','a-ticket2']);
  assert.deepEqual({...model.operationalCounts},{novo:1,em_conversa:1,aguardando:1,inativo:0});assert.equal(model.unclassified,1);assert.equal(f.requests.length,0);
});

test('manager task dates include local day boundaries and completed today without treating completed or invalid dates as overdue',()=>{
  const model=fixture().api.managerDashboardModel(now);
  assert.deepEqual(ids(model.pendingTasks),['invalid-date','today-before-now','today-end','today-exact-now','today-start','tomorrow','yesterday']);
  assert.deepEqual(ids(model.overdueTasks),['today-before-now','today-start','yesterday']);
  assert.deepEqual(ids(model.todayTasks),['done-today','today-before-now','today-end','today-exact-now','today-start']);
  assert.deepEqual(ids(model.completedTasks),['done-today','done-yesterday']);
});

test('recent and unread conversations retain authorized groups, sort actual activity and never borrow a foreign conversation',()=>{
  const f=fixture(),model=f.api.managerDashboardModel(now);
  assert.deepEqual(ids(model.conversations),['a-duplicate','a-group','a-new','a-unknown','a-wait']);assert.equal(model.conversations[0].id,'a-group');assert.equal(model.conversations.at(-1).id,'a-unknown');
  assert.deepEqual(ids(model.unreadConversations),['a-group','a-wait']);assert.equal(model.data.contacts.length,2);assert.equal(model.data.awaiting,1);assert.equal(f.requests.length,0);
});

test('missing own metrics never reuse another responsible and unclassified conversations are not guessed from incoming messages',()=>{
  const f=fixture();f.state.operations.metricsByManager=f.state.operations.metricsByManager.filter(item=>item.managerId==='bob');
  for(const conversation of f.state.conversations.filter(item=>item.assigneeId==='alice')){conversation.operations={operationalStatus:null,lastActivityAt:null};conversation.lastMessage={direction:'in',type:'text',text:'Sem classificação do servidor'};}
  const model=f.api.managerDashboardModel(now);assert.equal(model.metric,null);assert.equal(model.receivedMessages,null);assert.equal(model.sentMessages,null);assert.equal(model.activationsRecorded,null);assert.deepEqual({...model.operationalCounts},{novo:0,em_conversa:0,aguardando:0,inativo:0});assert.equal(model.unclassified,4);assert.equal(model.data.awaiting,0);
  const view={};f.api.renderDashboard(view);for(const label of ['Mensagens recebidas','Mensagens enviadas','Ativações registradas'])assert.match(view.innerHTML,new RegExp(`<dt>${label}</dt><dd>—</dd>`));assert.match(view.innerHTML,/métricas de mensagens e ativações ainda não estão disponíveis/);
});

test('manager rendering escapes own context and excludes private records or administrative integration actions without issuing requests',()=>{
  const f=fixture(),view={};f.api.renderDashboard(view);const html=view.innerHTML;
  assert.match(html,/Alice &lt;Equipe&gt;/);assert.doesNotMatch(html,/<Equipe>|PRIVATE_B_CONTACT|PRIVATE_B_TASK|PRIVATE_B_ACTIVITY|PRIVATE_B_EMAIL|PRIVATE_B_TICKET|99991|99992|99993|99994/);
  assert.doesNotMatch(html,/data-approve-user=|data-integration-|dashboardResponsible|master-dashboard|TPV|R\$/);assert.match(html,/data-manager-inbox="unread"/);assert.match(html,/data-manager-tasks="today"/);
  assert.match(html,/<dt>Mensagens recebidas<\/dt><dd>7<\/dd>/);assert.match(html,/<dt>Mensagens enviadas<\/dt><dd>4<\/dd>/);assert.match(html,/<dt>Ativações registradas<\/dt><dd>2<\/dd>/);
  for(const index of [1,2,3,4])assert.match(html,new RegExp(`Ação própria ${index}`));assert.doesNotMatch(html,/Ação própria 0/);
  for(const [,id] of html.matchAll(/data-open-conversation="([^"]+)"/g))assert.ok(f.state.conversations.some(item=>item.id===id && item.assigneeId==='alice'));
  assert.equal(f.requests.length,0);
});

test('manager inbox shortcuts force self and change only the intended unread or waiting filter without fetching or marking read',async()=>{
  const f=fixture();f.state.query='PRIVATE_OLD_QUERY';f.state.channelFilter='b-channel';
  for(const [action,filter] of [['all','all'],['unread','unread'],['waiting','waiting']]){
    f.state.view='dash';f.state.inboxResponsible='bob';await f.click({managerInbox:action});assert.equal(f.state.view,'inbox');assert.equal(f.state.inboxResponsible,'alice');assert.equal(f.state.filter,filter);assert.equal(f.state.query,'');assert.equal(f.state.channelFilter,'all');
    assert.ok(f.api.filteredConversations().every(item=>item.assigneeId==='alice'));assert.equal(f.requests.length,0);
    if(action==='unread')assert.deepEqual(ids(f.api.filteredConversations()),['a-group','a-wait']);
    if(action==='waiting'){assert.deepEqual(ids(f.api.filteredConversations()),['a-wait']);assert.equal(f.api.filteredConversations().length,f.api.managerDashboardModel(now).data.awaiting);}
  }
  assert.equal(f.state.conversations.find(item=>item.id==='a-wait').unreadCount,2);assert.equal(f.state.conversations.find(item=>item.id==='a-group').unreadCount,3);
});

test('waiting uses the legacy last-in fallback only without own operations metadata and always excludes groups',async()=>{
  const f=fixture();f.state.operations=null;
  for(const conversation of f.state.conversations.filter(item=>item.assigneeId==='alice'))delete conversation.operations;
  await f.click({managerInbox:'waiting'});assert.deepEqual(ids(f.api.filteredConversations()),['a-duplicate','a-new','a-wait']);
  assert.equal(f.api.filteredConversations().length,f.api.managerDashboardModel(now).data.awaiting);
  f.state.conversations.find(item=>item.id==='a-new').operations={operationalStatus:null,lastActivityAt:null};
  assert.deepEqual(ids(f.api.filteredConversations()),[]);assert.equal(f.api.managerDashboardModel(now).data.awaiting,0);assert.equal(f.requests.length,0);
});

test('manager agenda shortcuts choose the actual local today or pending tasks and override another responsible',async()=>{
  const f=fixture();f.state.agenda={ownerUserId:'alice',ownerRole:'manager',year:2020,month:0,selectedDay:'2020-01-01',mode:'pending',responsibleId:'bob'};
  await f.click({managerTasks:'today'});assert.equal(f.state.view,'agenda');assert.equal(f.state.agenda.responsibleId,'alice');assert.equal(f.state.agenda.mode,'day');assert.equal(f.state.agenda.selectedDay,f.api.agendaDateKey(now));
  assert.deepEqual(ids(f.api.agendaModel(now).dayTasks),['done-today','today-before-now','today-end','today-exact-now','today-start']);
  await f.click({managerTasks:'pending'});assert.equal(f.state.view,'agenda');assert.equal(f.state.agenda.responsibleId,'alice');assert.equal(f.state.agenda.mode,'pending');assert.ok(f.api.agendaModel(now).pending.every(item=>item.managerId==='alice'));assert.equal(f.requests.length,0);
});

test('new contacts offer only owned manager channels, disable creation without one and retain master channel choices',()=>{
  const f=fixture(),allChannels=f.state.channels.slice();f.state.channels[0].name='Meu canal <seguro>';
  const options=()=>{const select=/<select name="channelId"[^>]*>([\s\S]*?)<\/select>/.exec(f.nodes.get('sheet').innerHTML);assert.ok(select);return [...select[1].matchAll(/<option value="([^"]+)"/g)].map(match=>match[1]).sort();};
  f.api.newContactModal();assert.deepEqual(options(),['a-channel']);assert.match(f.nodes.get('sheet').innerHTML,/Meu canal &lt;seguro&gt;/);assert.doesNotMatch(f.nodes.get('sheet').innerHTML,/<seguro>|<option value="b-channel"|type="submit" disabled/);
  assert.equal(f.state.conversations.find(item=>item.id==='a-duplicate').channelId,'b-channel');
  f.state.channels=allChannels.filter(channel=>channel.managerId==='bob');f.api.newContactModal();assert.deepEqual(options(),[]);assert.match(f.nodes.get('sheet').innerHTML,/<button[^>]*type="submit"[^>]* disabled> Criar contato<\/button>|<button[^>]*type="submit"[^>]* disabled>Criar contato<\/button>/);assert.match(f.nodes.get('sheet').innerHTML,/Nenhum número próprio disponível/);
  f.state.user=f.state.users.find(user=>user.role==='admin');f.state.channels=allChannels;f.api.newContactModal();assert.deepEqual(options(),['a-channel','b-channel']);assert.doesNotMatch(f.nodes.get('sheet').innerHTML,/<button[^>]*type="submit"[^>]* disabled/);assert.equal(f.requests.length,0);
});
