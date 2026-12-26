import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../app.js',import.meta.url),'utf8').replace('if (adminInviteRequested) checkAdminInviteLink(); else if (setupRequested) checkSetupLink(); else checkSession();','window.operationsTest={state,renderOperationsMetrics,renderDashboard,dashboardData,dashboardUsers,inboxResponsibleUsers,renderAdminTeam,operationalConversations,renderFunnel,editContactModal,endSession};');
const ids=rows=>Array.from(rows,row=>row.id).sort();
function fixture(){
  const nodes=new Map(),events=new Map();let document;
  class Element {constructor(){this.style={setProperty(){}};this.dataset={};this.isConnected=true;this.classList={add(){},remove(){},toggle(){},contains(){return false;}};}setAttribute(){}querySelectorAll(){return [];}focus(){document.activeElement=this;}getClientRects(){return[{}];}matches(){return false;}closest(){return null;}}
  document={body:new Element(),documentElement:new Element(),hidden:false,getElementById:id=>nodes.get(id)||null,addEventListener:(name,fn)=>{if(!events.has(name))events.set(name,[]);events.get(name).push(fn);}};document.activeElement=document.body;
  for(const id of ['app','authRoot','view','nav','bn','nums','menu','meBtn','accountLabel','scrim','sheet'])nodes.set(id,new Element());
  const window={location:{hostname:'crm.example.test',pathname:'/',hash:'',search:''},history:{replaceState(){},back(){}},matchMedia:()=>({matches:false}),addEventListener(){}};
  vm.runInNewContext(source,{window,document,URLSearchParams,URL,Intl,Date,setInterval:()=>1,setTimeout:()=>1,clearTimeout(){},requestAnimationFrame:()=>1},{filename:'app.js'});
  const api=window.operationsTest,state=api.state,master={id:'master',name:'Master',role:'admin',active:true,approvalStatus:'approved'},alice={id:'alice',name:'Alice <Equipe>',role:'manager',active:true,approvalStatus:'approved'},bob={id:'bob',name:'Bob',role:'manager',active:true,approvalStatus:'approved'},removed={id:'removed',name:'Ex-gerente',role:'manager',active:false,approvalStatus:'approved',archivedAt:'2026-12-24T12:00:00Z'};
  Object.assign(state,{user:master,users:[master,alice,bob,removed],channels:[{id:'a-number',name:'Número A',managerId:'alice',managerName:alice.name,displayPhone:'5511111111111',status:'connected'},{id:'b-number',name:'Número B',managerId:'bob',managerName:'Bob',displayPhone:'5522222222222',status:'connected'}],contacts:[{id:'shared',name:'Seller compartilhado',chatType:'direct',stage:'lead',phone:'5533333333333',tags:[]},{id:'waiting',name:'Seller aguardando',chatType:'direct',stage:'conversa',tags:[]},{id:'group',name:'Grupo fora do funil',chatType:'group',stage:'ativo',monthlyVolumeCents:999999999}]});
  const origin=(conversationId,source,managerId='alice')=>({conversationId,managerId,managerName:managerId==='alice'?alice.name:'Ex-gerente',source,recordedAt:'2026-12-24T12:00:00Z'});
  state.conversations=[{id:'a',contactId:'shared',channelId:'a-number',assigneeId:'alice',operations:{operationalStatus:'novo',commercialStage:'lead',origin:origin('a','created')}},{id:'b',contactId:'shared',channelId:'a-number',assigneeId:'bob',operations:{operationalStatus:'em_conversa',commercialStage:'lead',origin:origin('b','baseline','removed')}},{id:'waiting',contactId:'waiting',channelId:'b-number',assigneeId:'alice',operations:{operationalStatus:'aguardando',commercialStage:'conversa',origin:origin('waiting','baseline')}},{id:'group',contactId:'group',channelId:'a-number',assigneeId:'alice',chatType:'group',operations:{operationalStatus:'novo'}}];
  const metric=(managerId,overrides={})=>({managerId,managerName:managerId,contacts:2,totalConversations:2,groupConversations:1,operationalCounts:{novo:1,em_conversa:0,aguardando:1,inativo:0},stageCounts:{lead:1,conversa:1,onboarding:0,ativo:0,perdido:0},receivedMessages:12,sentMessages:7,activationsRecorded:2,contactsOrigin:{created:3,baseline:4,total:7},openTickets:1,resolvedTickets:2,...overrides});
  state.operations={inactiveDays:7,metricsByManager:[metric('alice'),metric('bob'),metric('removed',{activationsRecorded:5})],origins:[origin('a','created'),origin('waiting','baseline'),origin('b','baseline','removed')],conversationOperations:[]};
  return{api,state,nodes,master,alice,bob,removed,async click(dataset){const button={dataset,closest:selector=>selector==='button'?button:null};for(const fn of events.get('click') || [])await fn({target:button});}};
}

test('master selected metrics use confirmed server counts and distinguish recorded origin from baseline ownership',()=>{
  const f=fixture(),html=f.api.renderOperationsMetrics('alice');
  const values=[...html.matchAll(/class="card operation-metric"><span>[^<]+<\/span><b>([^<]+)<\/b>/g)].map(match=>match[1]);assert.deepEqual(values,['12','7','2','3','4']);assert.match(html,/<span>Em aberto<\/span><b>1<\/b>/);assert.match(html,/<span>Resolvidos<\/span><b>2<\/b>/);
  assert.match(html,/Aceitas para envio; não confirma entrega/);assert.match(html,/Contatos observados no canal/);assert.match(html,/Novo contato/);assert.match(html,/Origem não confirmada/);assert.match(html,/Alice &lt;Equipe&gt;/);assert.doesNotMatch(html,/captad|TPV|R\$|999999999|<Equipe>/i);
  f.state.user=f.alice;assert.equal(f.api.renderOperationsMetrics('alice'),'');
});

test('manager operational board remains self-scoped and excludes every group without changing commercial stages',()=>{
  const f=fixture();f.state.user=f.alice;f.state.funnelMode='operational';f.state.funnelResponsible='bob';assert.deepEqual(ids(f.api.operationalConversations()),['a','waiting']);const view={};f.api.renderFunnel(view);
  assert.match(view.innerHTML,/Atendimento automático/);assert.match(view.innerHTML,/Seller compartilhado/);assert.match(view.innerHTML,/Seller aguardando/);assert.doesNotMatch(view.innerHTML,/Grupo fora do funil|data-open-conversation="b"|999999999|R\$/);
  assert.deepEqual([...view.innerHTML.matchAll(/class="n">(\d+)</g)].map(match=>Number(match[1])),[1,0,1,0]);assert.equal(f.state.contacts[0].stage,'lead');
});

test('master can select a responsible on the automatic board and unknown server classification is never guessed',()=>{
  const f=fixture();f.state.funnelMode='operational';f.state.funnelResponsible='bob';assert.deepEqual(ids(f.api.operationalConversations()),['b']);const view={};f.api.renderFunnel(view);assert.match(view.innerHTML,/Alice &lt;Equipe&gt; · 5511111111111/);assert.match(view.innerHTML,/Origem não confirmada · Ex-gerente/);
  delete f.state.conversations[1].operations;f.state.operations.conversationOperations=[];f.api.renderFunnel(view);assert.match(view.innerHTML,/1 atendimento aguarda classificação do servidor/);assert.deepEqual([...view.innerHTML.matchAll(/class="n">(\d+)</g)].map(match=>Number(match[1])),[0,0,0,0]);
});

test('archived results remain selectable for historical metrics but never become an active inbox owner',()=>{
  const f=fixture();assert.ok(ids(f.api.dashboardUsers()).includes('removed'));assert.ok(!ids(f.api.inboxResponsibleUsers()).includes('removed'));
  f.state.teamDashboardUser='removed';const view={};f.api.renderAdminTeam(view);assert.match(view.innerHTML,/Removido/);assert.match(view.innerHTML,/Ativações registradas/);assert.doesNotMatch(view.innerHTML,/data-inbox-responsible="removed"/);
  f.state.teamDashboardUser=null;f.state.adminTeamSection='people';f.state.adminPeopleFilter='archived';f.api.renderAdminTeam(view);assert.match(view.innerHTML,/data-dashboard-user="removed"/);assert.match(view.innerHTML,/Ver histórico/);assert.doesNotMatch(view.innerHTML,/data-inbox-responsible="removed"/);
});

test('commercial editing credits the matching selected conversation instead of a shared-contact first row',()=>{
  const f=fixture();f.state.view='inbox';f.state.inboxResponsible='bob';f.state.activeConversation='b';f.api.editContactModal('shared');assert.match(f.nodes.get('sheet').innerHTML,/name="conversationId" value="b"/);
  f.state.view='funil';f.state.dashboardUser='alice';f.state.teamDashboardUser='alice';f.state.funnelResponsible='bob';f.state.activeConversation='b';f.api.editContactModal('shared');assert.match(f.nodes.get('sheet').innerHTML,/name="conversationId" value="b"/);
  f.state.funnelMode='commercial';f.state.funnelResponsible='all';f.api.editContactModal('shared');assert.match(f.nodes.get('sheet').innerHTML,/<select name="conversationId" required>/);assert.doesNotMatch(f.nodes.get('sheet').innerHTML,/<input type="hidden" name="conversationId"/);
  f.state.user=f.bob;f.state.activeConversation='a';f.api.editContactModal('shared');assert.match(f.nodes.get('sheet').innerHTML,/name="conversationId" value="b"/);
});

test('the commercial board stays available while manager results remain own-scoped without master origins or controls',()=>{
  const f=fixture();f.state.user=f.alice;f.state.funnelMode='commercial';const view={};f.api.renderFunnel(view);assert.match(view.innerHTML,/Etapa comercial/);assert.match(view.innerHTML,/volume mensal declarado/);assert.doesNotMatch(view.innerHTML,/operational-board/);
  f.state.operations.metricsByManager.find(metric=>metric.managerId==='bob').receivedMessages=900;
  f.api.renderDashboard(view);assert.match(view.innerHTML,/manager-dashboard/);assert.match(view.innerHTML,/<dt>Mensagens recebidas<\/dt><dd>12<\/dd>/);assert.match(view.innerHTML,/<dt>Mensagens enviadas<\/dt><dd>7<\/dd>/);assert.match(view.innerHTML,/<dt>Ativações registradas<\/dt><dd>2<\/dd>/);assert.doesNotMatch(view.innerHTML,/operation-metrics|Origem dos contatos|data-open-conversation="b"|data-admin-team-section=|data-dashboard-user=|<dd>900<\/dd>/);
});

test('automatic attendance is the initial and post-logout default and its mode controller keeps commercial available',async()=>{
  const f=fixture();assert.equal(f.state.funnelMode,'operational');f.state.view='funil';const view={};f.api.renderFunnel(view);assert.match(view.innerHTML,/operational-board/);
  await f.click({funnelMode:'commercial'});assert.equal(f.state.funnelMode,'commercial');assert.match(f.nodes.get('view').innerHTML,/volume mensal declarado/);
  await f.click({funnelMode:'operational'});assert.equal(f.state.funnelMode,'operational');assert.match(f.nodes.get('view').innerHTML,/operational-board/);
  f.api.endSession();assert.equal(f.state.funnelMode,'operational');
});

test('waiting-response KPI follows operational classification for the selected person and aggregate instead of counting unanswered new chats',()=>{
  const f=fixture();for(const conversation of f.state.conversations)conversation.lastMessage={direction:'in'};
  assert.equal(f.api.dashboardData('alice').awaiting,1);assert.equal(f.api.dashboardData('bob').awaiting,0);assert.equal(f.api.dashboardData('all').awaiting,1);
  f.state.conversations=f.state.conversations.filter(conversation=>conversation.id==='a');f.state.teamDashboardUser='alice';f.state.operations.metricsByManager[0].operationalCounts={novo:1,em_conversa:0,aguardando:0,inativo:0};
  assert.equal(f.api.dashboardData('alice').awaiting,0);const view={};f.api.renderAdminTeam(view);
  const values=[...view.innerHTML.matchAll(/class="num [^"]*">([^<]+)</g)].map(match=>match[1]);assert.equal(values[2],'0');assert.match(view.innerHTML,/Classificação do atendimento/);
});

test('legacy waiting-response fallback is used only when operations metadata is absent',()=>{
  const f=fixture();for(const conversation of f.state.conversations){conversation.lastMessage={direction:'in'};delete conversation.operations;}f.state.operations=null;
  assert.equal(f.api.dashboardData('alice').awaiting,2);assert.equal(f.api.dashboardData('bob').awaiting,1);assert.equal(f.api.dashboardData('all').awaiting,3);
  f.state.operations={metricsByManager:[],conversationOperations:[]};assert.equal(f.api.dashboardData('all').awaiting,0);
});

test('contact-origin list includes individual conversations only, matching the scope of contact-origin counters',()=>{
  const f=fixture();f.state.operations.origins.push({conversationId:'group',managerId:'alice',managerName:'Alice',source:'baseline',recordedAt:'2026-12-24T12:00:00Z'});
  const html=f.api.renderOperationsMetrics('alice'),list=/<ul class="origin-list">([\s\S]*?)<\/ul>/.exec(html)?.[1];assert.ok(list);assert.equal([...list.matchAll(/<li>/g)].length,2);assert.match(list,/Seller compartilhado/);assert.match(list,/Seller aguardando/);assert.doesNotMatch(list,/Grupo fora do funil|data-open-conversation="group"/);
});
