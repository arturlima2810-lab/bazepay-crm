import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const entry='if (adminInviteRequested) checkAdminInviteLink(); else if (setupRequested) checkSetupLink(); else checkSession();';
assert.ok(source.includes(entry));
const testSource=source.replace(entry,'window.adminTest={state,renderDashboard,renderAdminDashboard,masterOperationsData,renderAdminControlPanel,renderTeam,renderAdminTeam,renderConnections,teamDashboardUsers,showAdminTeamSection,setBootstrap,renderShell,endSession};');

function fixture() {
  const nodes=new Map(),events=new Map();let document;
  class Element {
    constructor(){this.style={setProperty(){}};this.dataset={};this.attributes={};this.isConnected=true;this.scrollTop=0;this.value='';const classes=new Set();this.classList={add(...names){names.forEach(name=>classes.add(name));},remove(...names){names.forEach(name=>classes.delete(name));},toggle(name,force){if(force===undefined)force=!classes.has(name);if(force)classes.add(name);else classes.delete(name);return force;},contains:name=>classes.has(name)};}
    set innerHTML(value){this._html=value;for(const [,id] of value.matchAll(/id="([^"]+)"/g))nodes.set(id,new Element());}get innerHTML(){return this._html || '';}
    setAttribute(name,value){this.attributes[name]=value;}querySelector(){return null;}querySelectorAll(){return [];}focus(){document.activeElement=this;}getClientRects(){return[{}];}contains(){return false;}matches(){return false;}
    closest(selector){return selector==='button'?this:null;}
  }
  document={body:new Element(),documentElement:new Element(),hidden:false,getElementById:id=>nodes.get(id)||null,addEventListener:(name,fn)=>{if(!events.has(name))events.set(name,[]);events.get(name).push(fn);}};document.activeElement=document.body;
  for(const id of ['app','authRoot','view','nav','bn','nums','menu','meBtn','accountLabel','scrim','sheet','title','sub','connection','syncBanner','syncError','sidebarToggle'])nodes.set(id,new Element());
  let mobile=false;const window={location:{hostname:'crm.example.test',pathname:'/',hash:'',search:''},history:{replaceState(){},back(){}},addEventListener(){},matchMedia:()=>({matches:mobile})};
  vm.runInNewContext(testSource,{window,document,URLSearchParams,URL,Intl,Date,setInterval:()=>1,setTimeout:()=>1,clearTimeout(){},requestAnimationFrame:()=>1},{filename:'app.js'});
  const api=window.adminTest,state=api.state;
  const master={id:'master',name:'Master <Atual>',email:'master@example.test',role:'admin',active:true,approvalStatus:'approved'};
  const manager={id:'manager',name:'Gerente <Equipe>',email:'manager@example.test',role:'manager',active:true,approvalStatus:'approved'};
  const paused={id:'paused',name:'Gerente pausado',email:'paused@example.test',role:'manager',active:false,approvalStatus:'approved'};
  const pending={id:'pending',name:'Pedido <Novo>',email:'pending@example.test',role:'manager',active:false,approvalStatus:'pending'};
  state.user=master;state.users=[master,manager,paused,pending];
  state.channels=[{id:'manager-channel',name:'Número gerente',managerId:manager.id,managerName:manager.name,displayPhone:'5511111111111',status:'connected'},{id:'paused-channel',name:'Número pausado',managerId:paused.id,managerName:paused.name,displayPhone:'5522222222222',status:'error'}];
  state.contacts=[{id:'contact',name:'Contato real do contrato',chatType:'direct',phone:'5533333333333',stage:'ativo'},{id:'group',name:'Grupo',chatType:'group',stage:'ativo',monthlyVolumeCents:999999999}];
  state.conversations=[{id:'direct',contactId:'contact',channelId:'manager-channel',assigneeId:'manager',lastMessage:{direction:'in',type:'text',text:'Mensagem'},unreadCount:1},{id:'group-chat',contactId:'group',chatType:'group',channelId:'manager-channel',assigneeId:'manager',lastMessage:{direction:'in'},unreadCount:3}];
  state.tasks=[{id:'overdue',managerId:'manager',title:'Pendente atrasada',dueAt:'2000-01-01T12:00:00Z',completedAt:null},{id:'future',managerId:'manager',title:'Pendente futura',dueAt:'2099-01-01T12:00:00Z',completedAt:null},{id:'done',managerId:'manager',title:'Concluída',dueAt:'2000-01-01T12:00:00Z',completedAt:'2026-12-24T12:00:00Z'}];
  return{api,state,nodes,document,master,manager,paused,pending,setMobile(value){mobile=value;},async click(dataset){const button=new Element();button.dataset=dataset;for(const fn of events.get('click') || [])await fn({target:button});}};
}

test('master control panel derives requests, active people, connections and pending work from actual state',()=>{
  const f=fixture(),html=f.api.renderAdminControlPanel();
  for(const label of ['Solicitações','Pessoas ativas','WhatsApp','Tarefas pendentes'])assert.match(html,new RegExp(label));
  assert.deepEqual([...html.matchAll(/class="admin-count">([^<]+)</g)].map(match=>match[1]),['1','2','1 conectado de 2 números','2']);
  assert.match(html,/1 cadastro aguardando liberação/);assert.match(html,/1 tarefa vencida/);assert.match(html,/1 conexão precisa de atenção/);
  assert.doesNotMatch(html,/TPV|999999999|9\.999\.999,99|precisa ser conectado|Abrir minha conexão/);
  assert.equal(f.state.channels.some(channel=>channel.managerId===f.master.id),false);
  f.state.users=f.state.users.filter(user=>user.id!=='pending');f.state.tasks=f.state.tasks.filter(task=>task.id!=='overdue');f.state.channels.forEach(channel=>{channel.status='connected';});
  assert.doesNotMatch(f.api.renderAdminControlPanel(),/admin-attention|Precisa de atenção/);
  f.state.channels=[];const empty=f.api.renderAdminControlPanel();assert.match(empty,/class="admin-count">0 conectados de 0 números</);assert.doesNotMatch(empty,/admin-attention|precisa ser conectado|Abrir minha conexão/);
});

test('master dashboard keeps four selected-responsible KPIs and group traffic outside commercial metrics',()=>{
  const f=fixture();f.state.teamDashboardUser='manager';f.state.view='equipe';const view={};f.api.renderTeam(view);
  const values=[...view.innerHTML.matchAll(/class="num [^"]*">([^<]+)</g)].map(match=>match[1]);assert.deepEqual(values,['1','1','1','2']);
  assert.match(view.innerHTML,/Gerente &lt;Equipe&gt;/);assert.doesNotMatch(view.innerHTML,/<Equipe>|999999999|TPV/);assert.match(view.innerHTML,/1 conversa em grupo/);
  f.api.renderShell();assert.equal(f.nodes.get('title').textContent,'Equipe');assert.match(f.nodes.get('nav').innerHTML,/Painel master/);assert.match(f.nodes.get('bn').innerHTML,/>Admin</);
});

test('admin team initially opens the approval queue and explicit sections show only their selected content',()=>{
  const f=fixture(),view={};assert.equal(f.state.adminTeamSection,null);f.api.renderAdminTeam(view);
  assert.match(view.innerHTML,/Solicitações|Solicitações de acesso/);assert.match(view.innerHTML,/data-approve-user="pending"/);assert.doesNotMatch(view.innerHTML,/data-connect="|data-user="paused"/);
  assert.equal([...view.innerHTML.matchAll(/aria-selected="true"/g)].length,1);for(const section of ['access','people'])assert.match(view.innerHTML,new RegExp(`data-admin-team-section="${section}"`));assert.doesNotMatch(view.innerHTML,/data-admin-team-section="channels"/);
  f.api.showAdminTeamSection('people');assert.equal(f.state.adminTeamSection,'people');assert.equal(f.state.view,'equipe');
  f.api.renderAdminTeam(view);assert.match(view.innerHTML,/data-user="paused"/);assert.doesNotMatch(view.innerHTML,/data-approve-user="|data-connect="/);
  f.api.showAdminTeamSection('channels');assert.equal(f.state.view,'conexoes');f.api.renderConnections(view);assert.match(view.innerHTML,/data-connect="manager-channel"/);assert.doesNotMatch(view.innerHTML,/data-approve-user="|data-user="paused"/);
  f.api.showAdminTeamSection('access');f.api.renderAdminTeam(view);assert.match(view.innerHTML,/data-approve-user="pending"/);
  assert.match(view.innerHTML,/Pedido &lt;Novo&gt;/);assert.doesNotMatch(view.innerHTML,/<Novo>/);
});

test('connections remain separate from Team sections and dashboard scope, while invalid sections are ignored and logout resets both',()=>{
  const f=fixture();f.state.users=f.state.users.filter(user=>user.id!=='pending');const view={};f.api.renderAdminTeam(view);
  assert.match(view.innerHTML,/data-user="paused"/);assert.doesNotMatch(view.innerHTML,/data-connect="/);
  f.api.showAdminTeamSection('channels');assert.equal(f.state.view,'conexoes');assert.equal(f.state.connectionsSection,'whatsapp');f.state.dashboardUser='manager';f.state.view='dash';f.api.renderDashboard(view);f.api.renderConnections(view);
  assert.equal(f.state.adminTeamSection,'people');assert.match(view.innerHTML,/data-connect="manager-channel"/);
  f.api.showAdminTeamSection('invalid-section');assert.equal(f.state.adminTeamSection,'people');assert.equal(f.state.connectionsSection,'whatsapp');f.api.endSession();assert.equal(f.state.adminTeamSection,null);assert.equal(f.state.connectionsSection,'whatsapp');
});

test('manager keeps the operational dashboard and own WhatsApp guidance without master controls or section permissions',()=>{
  const f=fixture();f.state.user=f.manager;f.state.channels[0].status='disconnected';const view={};
  assert.equal(f.api.renderAdminControlPanel(),'');f.api.renderDashboard(view);assert.match(view.innerHTML,/Seu número de atendimento ainda precisa ser conectado/);assert.match(view.innerHTML,/Abrir minha conexão/);assert.doesNotMatch(view.innerHTML,/Painel master|Pessoas ativas|Solicitações de acesso/);
  f.api.renderTeam(view);assert.match(view.innerHTML,/Minha conta/);assert.match(view.innerHTML,/data-view="conexoes"/);assert.doesNotMatch(view.innerHTML,/data-connect="|data-approve-user="|data-user="paused"|5522222222222/);
  f.api.renderConnections(view);assert.match(view.innerHTML,/data-connect="manager-channel"/);assert.doesNotMatch(view.innerHTML,/data-connections-section="integrations"|data-connect="paused-channel"|data-approve-user="|data-user="paused"|5522222222222/);
  f.api.showAdminTeamSection('access');assert.equal(f.state.adminTeamSection,null);
});

test('the master conversation shortcut explicitly chooses one responsible and never opens the mixed inbox',async()=>{
  const f=fixture();assert.equal(f.state.inboxResponsible,'');await f.click({inboxResponsible:'manager'});
  assert.equal(f.state.inboxResponsible,'manager');assert.equal(f.state.view,'inbox');assert.equal(f.state.activeConversation,null);
  assert.match(f.nodes.get('view').innerHTML,/Contato real do contrato/);assert.doesNotMatch(f.nodes.get('view').innerHTML,/Todos os responsáveis/);
});

test('clicking a manager name or the primary profile action opens that responsible dashboard',async()=>{
  const f=fixture();f.state.adminTeamSection='people';const view={};f.api.renderAdminTeam(view);
  assert.match(view.innerHTML,/<button class="person-name" type="button" data-dashboard-user="manager">Gerente &lt;Equipe&gt;<\/button>/);
  assert.match(view.innerHTML,/<button class="btn pri" type="button" data-manager-workspace="manager">Abrir painel<\/button>/);
  assert.match(view.innerHTML,/<button class="btn" type="button" data-dashboard-user="manager">Ver dashboard<\/button>/);
  assert.match(view.innerHTML,/<button class="btn" type="button" data-inbox-responsible="manager">Ver conversas<\/button>/);
  assert.match(view.innerHTML,/<button class="person-name" type="button" data-dashboard-user="master"/);
  await f.click({dashboardUser:'manager'});assert.equal(f.state.teamDashboardUser,'manager');assert.equal(f.state.dashboardUser,'all');assert.equal(f.state.view,'equipe');assert.match(f.nodes.get('view').innerHTML,/Gerente &lt;Equipe&gt;/);assert.match(f.nodes.get('view').innerHTML,/team-dashboard/);
});

test('master individual overview complements the shared queue and preserves aggregate team navigation without a responsible selector',()=>{
  const f=fixture(),view={};f.api.renderDashboard(view);const html=view.innerHTML;
  const order=['overview-heading','overview-summary','overview-grid','overview-team','overview-lower-grid'].map(name=>html.indexOf(name));assert.ok(order.every(index=>index>=0));assert.deepEqual(order.slice().sort((a,b)=>a-b),order);
  assert.match(html,/<h2>Conversas individuais<\/h2>/);assert.match(html,/separados da fila compartilhada dos grupos de sellers/);assert.match(html,/<dt>Pessoas ativas<\/dt><dd>2<\/dd>/);assert.match(html,/<dt>WhatsApp conectados<\/dt><dd>1<\/dd><small>de 2 números cadastrados<\/small>/);
  for(const section of ['access','people','channels'])assert.match(html,new RegExp(`data-admin-team-section="${section}"`));assert.match(html,/data-view="agenda"/);assert.match(html,/data-overview-action="responses"/);assert.match(html,/data-task="overdue"/);
  assert.doesNotMatch(html,/Seu acesso master funciona sem um WhatsApp próprio|dashboard-connection-note|dashboardResponsible|master-team-table|overview-tools|admin-shortcuts|data-dashboard-user=|data-inbox-responsible=/);
});

test('master aggregate sums available operation snapshots and selected metrics retain their own scope',()=>{
  const f=fixture();f.state.operations={inactiveDays:7,origins:[],metricsByManager:[{managerId:'manager',receivedMessages:12,sentMessages:7,activationsRecorded:2,operationalCounts:{novo:1,em_conversa:0,aguardando:1,inativo:0},stageCounts:{lead:0,conversa:0,onboarding:0,ativo:1,perdido:0},contactsOrigin:{created:1,baseline:0},openTickets:1,resolvedTickets:0},{managerId:'paused',receivedMessages:3,sentMessages:4,activationsRecorded:1,operationalCounts:{novo:0,em_conversa:2,aguardando:2,inativo:1}}]};
  const aggregate=f.api.masterOperationsData('all');assert.equal(aggregate.receivedMessages,15);assert.equal(aggregate.sentMessages,11);assert.deepEqual({...aggregate.operationalCounts},{novo:1,em_conversa:2,aguardando:3,inativo:1});
  const view={};f.state.dashboardUser='manager';f.state.teamDashboardUser='manager';f.api.renderDashboard(view);assert.match(view.innerHTML,/overview-summary/);assert.match(view.innerHTML,/<dt>Mensagens recebidas<\/dt><dd>15<\/dd>/);assert.doesNotMatch(view.innerHTML,/team-dashboard|dashboardResponsible/);
  const segments=[...view.innerHTML.matchAll(/width:([\d.]+)%;--c:/g)].map(match=>Number(match[1]));assert.equal(segments.length,4);assert.ok(Math.abs(segments.reduce((sum,value)=>sum+value,0)-100)<0.00001);
  f.api.renderTeam(view);assert.match(view.innerHTML,/<dt>Mensagens recebidas<\/dt><dd>12<\/dd>/);assert.doesNotMatch(view.innerHTML,/<dt>Mensagens recebidas<\/dt><dd>15<\/dd>|master-team-table/);
  assert.ok(view.innerHTML.indexOf('master-person-metrics')<view.innerHTML.indexOf('master-secondary-grid'));assert.match(view.innerHTML,/master-channels/);assert.match(view.innerHTML,/5511111111111/);assert.doesNotMatch(view.innerHTML,/master-commercial|master-admin-tools/);
  assert.match(view.innerHTML,/<details class="card master-origins">/);assert.doesNotMatch(view.innerHTML,/<details class="card master-origins" open/);assert.ok(view.innerHTML.indexOf('master-origins')>view.innerHTML.indexOf('master-secondary-grid'));
  f.state.user=f.manager;assert.equal(f.api.masterOperationsData('all'),null);f.api.renderDashboard(view);assert.doesNotMatch(view.innerHTML,/master-dashboard|master-primary-grid/);
});

test('team profiles include an approved master without a number and return to People while Admin navigation stays global',async()=>{
  const f=fixture();assert.ok(f.api.teamDashboardUsers().some(user=>user.id==='master'));await f.click({dashboardUser:'master'});assert.equal(f.state.view,'equipe');assert.equal(f.state.teamDashboardUser,'master');
  const values=[...f.nodes.get('view').innerHTML.matchAll(/class="num [^"]*">([^<]+)</g)].map(match=>match[1]);assert.deepEqual(values,['0','0','0','0']);assert.match(f.nodes.get('view').innerHTML,/Métricas de atividade ainda não disponíveis/);
  await f.click({view:'dash'});assert.match(f.nodes.get('view').innerHTML,/overview-dashboard/);assert.doesNotMatch(f.nodes.get('view').innerHTML,/team-dashboard|dashboardResponsible/);
  await f.click({dashboardUser:'manager'});await f.click({action:'team-profile-back'});assert.equal(f.state.view,'equipe');assert.equal(f.state.teamDashboardUser,null);assert.equal(f.state.adminTeamSection,'people');assert.match(f.nodes.get('view').innerHTML,/Pessoas da operação/);
  await f.click({dashboardUser:'manager'});f.api.endSession();assert.equal(f.state.teamDashboardUser,null);
});

test('a different bootstrap user or unavailable profile cannot retain a master team profile',()=>{
  const f=fixture();f.state.teamDashboardUser='manager';f.api.setBootstrap({user:f.manager,users:[f.manager],channels:[],contacts:[],conversations:[],tasks:[],activity:[],tickets:[]});assert.equal(f.state.teamDashboardUser,null);
});

test('desktop team profiles collapse the sidebar automatically and a manual expansion survives same-profile refresh',async()=>{
  const f=fixture();await f.click({dashboardUser:'manager'});const toggle=f.nodes.get('sidebarToggle');
  assert.equal(f.document.body.classList.contains('sidebar-compact'),true);assert.equal(toggle.hidden,false);assert.equal(toggle.attributes['aria-expanded'],'false');assert.match(toggle.innerHTML,/<svg/);assert.match(f.nodes.get('nav').innerHTML,/aria-label="Painel master" title="Painel master"/);
  await f.click({action:'toggle-team-sidebar'});assert.equal(f.state.teamSidebarExpanded,true);assert.equal(f.document.body.classList.contains('sidebar-compact'),false);assert.equal(toggle.attributes['aria-expanded'],'true');assert.equal(toggle.attributes.title,'Recolher navegação');
  f.api.setBootstrap({user:f.master,users:f.state.users,channels:f.state.channels,contacts:f.state.contacts,conversations:f.state.conversations,tasks:f.state.tasks,activity:[],tickets:[]});f.api.renderShell();assert.equal(f.state.teamSidebarExpanded,true);assert.equal(f.document.body.classList.contains('sidebar-compact'),false);
  await f.click({view:'dash'});assert.equal(toggle.hidden,true);assert.equal(f.state.teamSidebarExpanded,false);await f.click({view:'equipe'});assert.equal(f.document.body.classList.contains('sidebar-compact'),true);
});

test('sidebar rail is absent on mobile, outside team profiles, and after logout',async()=>{
  const f=fixture();f.setMobile(true);await f.click({dashboardUser:'manager'});assert.equal(f.document.body.classList.contains('sidebar-compact'),false);assert.equal(f.nodes.get('sidebarToggle').hidden,true);
  await f.click({action:'toggle-team-sidebar'});assert.equal(f.state.teamSidebarExpanded,false);f.setMobile(false);f.api.renderShell();assert.equal(f.document.body.classList.contains('sidebar-compact'),true);
  await f.click({action:'team-profile-back'});assert.equal(f.document.body.classList.contains('sidebar-compact'),false);assert.equal(f.nodes.get('sidebarToggle').hidden,true);f.api.endSession();assert.equal(f.state.teamSidebarExpanded,false);
});

test('master ticket follow-up opens the selected creator without changing ticket permissions or unrelated filters',async()=>{
  const f=fixture();f.state.tickets=[{id:'manager-ticket',number:1,createdById:'manager',createdByName:'Gerente',title:'Chamado do gerente',status:'open',priority:'normal',department:'Triagem'},{id:'paused-ticket',number:2,createdById:'paused',createdByName:'Pausado',title:'Outro chamado',status:'resolved',priority:'normal',department:'Triagem'}];
  await f.click({masterTickets:'manager'});assert.equal(f.state.view,'tickets');assert.equal(f.state.ticketFilters.creator,'manager');assert.equal(f.state.activeTicket,null);assert.match(f.nodes.get('view').innerHTML,/Chamado do gerente/);assert.doesNotMatch(f.nodes.get('view').innerHTML,/Outro chamado/);
  await f.click({masterTickets:'all'});assert.equal(f.state.ticketFilters.creator,'');assert.match(f.nodes.get('ticketList').innerHTML,/Outro chamado/);
});
