import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const initializer='if (adminInviteRequested) checkAdminInviteLink(); else if (setupRequested) checkSetupLink(); else checkSession();';
assert.ok(source.includes(initializer));
const testSource=source.replace(initializer,'window.dashboardTest={state,dashboardUsers,resolveDashboardUser,dashboardData,renderDashboard,renderManagerOverview,renderTeam,renderConnections,endSession};');
const ids=rows=>Array.from(rows,row=>row.id).sort();

function fixture() {
  const nodes=new Map();let document;
  class Element {
    constructor(){this.style={setProperty(){}};this.dataset={};this.isConnected=true;this.classList={add(){},remove(){},toggle(){},contains(){return false;}};}
    setAttribute(){} querySelector(){return null;} querySelectorAll(){return [];} focus(){document.activeElement=this;} getClientRects(){return[{}];}
  }
  document={body:new Element(),documentElement:new Element(),hidden:false,addEventListener(){},getElementById:id=>nodes.get(id)||null};
  document.activeElement=document.body;
  for(const id of ['app','authRoot','view','nav','bn','nums','menu','meBtn','accountLabel','scrim','sheet'])nodes.set(id,new Element());
  const window={location:{hostname:'crm.example.test',pathname:'/',hash:'',search:''},history:{replaceState(){},back(){}},addEventListener(){},matchMedia:()=>({matches:false})};
  vm.runInNewContext(testSource,{window,document,URLSearchParams,URL,Intl,Date,setInterval:()=>1,clearInterval(){},clearTimeout(){},requestAnimationFrame:()=>1},{filename:'app.js'});
  const api=window.dashboardTest,state=api.state;
  const master={id:'master',name:'Administrador atual',email:'master@example.test',role:'admin',active:true,approvalStatus:'approved'};
  const alice={id:'alice',name:'Alice <Equipe>',email:'alice@example.test',role:'manager',active:true,approvalStatus:'approved'};
  const bob={id:'bob',name:'Bob',email:'bob@example.test',role:'manager',active:true,approvalStatus:'approved'};
  state.user=master;state.users=[master,alice,bob,{id:'paused',name:'Pausado',role:'manager',active:false,approvalStatus:'approved'},{id:'pending',name:'Pendente',role:'manager',active:true,approvalStatus:'pending'}];
  state.channels=[{id:'alice-phone',name:'Número Alice',displayPhone:'5511111111111',managerId:alice.id,status:'connected'},{id:'bob-phone',name:'Número Bob',displayPhone:'5522222222222',managerId:bob.id,status:'disconnected'}];
  state.contacts=[{id:'c1',name:'Seller Alice',stage:'ativo',chatType:'direct'},{id:'c2',name:'Lead Alice',stage:'lead',chatType:'direct'},{id:'c3',name:'Seller Bob',stage:'ativo',chatType:'direct'},{id:'group',name:'Grupo',stage:'ativo',chatType:'group',monthlyVolumeCents:999999999},{id:'legacy-group',name:'Grupo legado',stage:'ativo',chatType:'direct',externalId:'1200000000@g.us'},{id:'orphan',name:'Sem conversa atribuída',stage:'ativo',chatType:'direct'}];
  const conversation=(id,contactId,channelId,assigneeId,direction,unreadCount=0)=>({id,contactId,channelId,assigneeId,lastMessage:{direction},unreadCount});
  state.conversations=[conversation('a1','c1','alice-phone','alice','in',2),conversation('a2','c1','bob-phone','alice','out',3),conversation('a3','c2','alice-phone','alice','out'),{...conversation('ag','group','alice-phone','alice','in',4),chatType:'group'},conversation('b1','c3','alice-phone','bob','in',1),{...conversation('bg','legacy-group','bob-phone','bob','in',2),chatType:'group'}];
  const task=(id,managerId,completedAt=null)=>({id,managerId,title:id,dueAt:'2030-01-01T12:00:00Z',completedAt});
  state.tasks=[task('alice-pending','alice'),task('alice-complete','alice','2026-12-24T12:00:00Z'),task('bob-pending','bob')];
  const activity=(id,conversationId,managerId)=>({id,conversationId,managerId,actorId:null,description:id,createdAt:'2026-12-24T12:00:00Z'});
  state.activity=[activity('alice-conversation','a1','bob'),activity('bob-conversation','b1','alice'),activity('alice-task',null,'alice'),activity('global-event',null,null)];
  return{api,state,master,alice,bob};
}

test('each responsible dashboard deduplicates direct contacts and keeps group traffic outside commercial counts',()=>{
  const f=fixture(),a=f.api.dashboardData('alice'),b=f.api.dashboardData('bob');
  assert.deepEqual(ids(a.contacts),['c1','c2']);assert.equal(a.active,1);assert.equal(a.awaiting,1);assert.equal(a.groups,1);assert.equal(a.unread,9);
  assert.deepEqual(ids(b.contacts),['c3']);assert.equal(b.active,1);assert.equal(b.awaiting,1);assert.equal(b.groups,1);assert.equal(b.unread,3);
  assert.deepEqual(ids(a.tasks),['alice-complete','alice-pending']);assert.deepEqual(ids(b.tasks),['bob-pending']);
  const all=f.api.dashboardData('all');assert.deepEqual(ids(all.contacts),['c1','c2','c3']);assert.equal(all.active,2);assert.equal(all.groups,2);
});

test('transfers change assigned work and activity without transferring ownership of a WhatsApp number',()=>{
  const f=fixture();
  assert.deepEqual(ids(f.api.dashboardData('alice').channels),['alice-phone']);assert.deepEqual(ids(f.api.dashboardData('bob').channels),['bob-phone']);
  assert.deepEqual(ids(f.api.dashboardData('alice').activity),['alice-conversation','alice-task']);
  f.state.conversations.find(c=>c.id==='a1').assigneeId='bob';
  const a=f.api.dashboardData('alice'),b=f.api.dashboardData('bob');
  assert.deepEqual(ids(a.contacts),['c1','c2']);assert.equal(a.awaiting,0);
  assert.deepEqual(ids(b.contacts),['c1','c3']);assert.equal(b.awaiting,2);
  assert.deepEqual(ids(a.activity),['alice-task']);assert.deepEqual(ids(b.activity),['alice-conversation','bob-conversation']);
  assert.deepEqual(ids(a.channels),['alice-phone']);assert.deepEqual(ids(b.channels),['bob-phone']);
});

test('a manager remains scoped to self even with another dashboard selection and a full synthetic master payload',()=>{
  const f=fixture();f.state.user=f.alice;f.state.dashboardUser='bob';
  assert.equal(f.api.resolveDashboardUser(),'alice');assert.equal(f.api.dashboardData('bob').userId,'alice');
  assert.deepEqual(ids(f.api.dashboardData('all').contacts),['c1','c2']);assert.deepEqual(ids(f.api.dashboardUsers()),['alice']);
  assert.equal(f.api.renderManagerOverview(f.state.users),'');
  const view={};f.api.renderDashboard(view);
  assert.doesNotMatch(view.innerHTML,/dashboardResponsible|Resultados por responsável|bob@example\.test|Seller Bob|data-open-conversation="b1"|data-open-conversation="bg"/);
  const ownChannels=/<section class="card manager-channels-panel">([\s\S]*?)<\/section>/.exec(view.innerHTML)?.[1];assert.ok(ownChannels);assert.match(ownChannels,/5511111111111/);assert.doesNotMatch(ownChannels,/5522222222222|Número Bob/);
});

test('the master filter excludes pending users, preserves paused managers and resets invalid selection and logout state',()=>{
  const f=fixture();assert.deepEqual(ids(f.api.dashboardUsers()),['alice','bob','paused']);
  for(const invalid of ['pending','missing','master']){f.state.dashboardUser=invalid;assert.equal(f.api.resolveDashboardUser(),'all');}
  f.state.dashboardUser='bob';assert.equal(f.api.resolveDashboardUser(),'bob');
  f.api.endSession();assert.equal(f.state.user,null);assert.equal(f.state.dashboardUser,'all');
  assert.deepEqual(ids(f.state.conversations),[]);assert.deepEqual(ids(f.state.channels),[]);assert.deepEqual(ids(f.api.dashboardData('bob').contacts),[]);
});

test('selected identity is escaped and dashboard metrics reflect pending tasks rather than inventing financial volume',()=>{
  const f=fixture();f.state.teamDashboardUser='alice';const view={};f.api.renderTeam(view);
  assert.match(view.innerHTML,/Alice &lt;Equipe&gt;/);assert.doesNotMatch(view.innerHTML,/<Equipe>|5522222222222/);
  const values=[...view.innerHTML.matchAll(/class="num [^"]*">([^<]+)</g)].map(m=>m[1]);assert.deepEqual(values,['2','1','1','1']);
  assert.match(view.innerHTML,/Tarefas pendentes/);assert.match(view.innerHTML,/1 conversa em grupo/);assert.doesNotMatch(view.innerHTML,/TPV|999999999|9\.999\.999,99/);
});

test('a master with no own WhatsApp keeps the complete management dashboard without a connection requirement',()=>{
  const f=fixture(),view={};assert.equal(f.state.channels.some(c=>c.managerId===f.master.id),false);
  f.api.renderDashboard(view);
  assert.match(view.innerHTML,/overview-dashboard/);assert.match(view.innerHTML,/data-admin-team-section="channels"/);assert.match(view.innerHTML,/Equipe e números/);
  assert.match(view.innerHTML,/<dt>WhatsApp conectados<\/dt><dd>1<\/dd><small>de 2 números cadastrados<\/small>/);assert.doesNotMatch(view.innerHTML,/dashboardResponsible|master-team-table/);
  assert.doesNotMatch(view.innerHTML,/notice warn dashboard-connection-note|Abrir minha conexão|precisa ser conectado|Seu acesso master funciona sem um WhatsApp próprio/);
  assert.equal(f.api.dashboardData('all').contacts.length,3);
  assert.equal(f.api.dashboardData('all').channels.length,2);
});

test('master Connections keeps a personal number optional and identifies the real channel owners',()=>{
  const f=fixture(),view={};f.api.renderConnections(view);
  assert.match(view.innerHTML,/O master administra os canais sem precisar conectar um número próprio/);
  assert.match(view.innerHTML,/Responsável pelo número/);assert.match(view.innerHTML,/<h3>Alice &lt;Equipe&gt;<\/h3>/);assert.match(view.innerHTML,/<h3>Bob<\/h3>/);assert.match(view.innerHTML,/5511111111111/);assert.match(view.innerHTML,/5522222222222/);assert.doesNotMatch(view.innerHTML,/<span>Gerente<\/span>|Conecte seu WhatsApp de atendimento/);
  f.state.teamDashboardUser='bob';f.api.renderTeam(view);
  assert.match(view.innerHTML,/5522222222222/);assert.doesNotMatch(view.innerHTML,/notice warn dashboard-connection-note|Abrir minha conexão/);
  f.state.channels=[];f.state.teamDashboardUser=null;f.api.renderConnections(view);
  assert.match(view.innerHTML,/Nenhum WhatsApp neste filtro/);assert.doesNotMatch(view.innerHTML,/precisa conectar|data-connect="/);
});

test('manager connection guidance refers only to owned numbers even when transferred channels are present',()=>{
  const f=fixture(),view={};f.state.user=f.alice;
  f.state.channels.find(c=>c.id==='alice-phone').status='disconnected';
  f.api.renderDashboard(view);
  assert.match(view.innerHTML,/Seu número de atendimento ainda precisa ser conectado/);assert.match(view.innerHTML,/Abrir minha conexão/);
  assert.match(view.innerHTML,/5511111111111/);assert.doesNotMatch(view.innerHTML,/Seu acesso master|bob@example\.test|Seller Bob|data-open-conversation="b1"/);
  const ownChannels=/<section class="card manager-channels-panel">([\s\S]*?)<\/section>/.exec(view.innerHTML)?.[1];assert.ok(ownChannels);assert.doesNotMatch(ownChannels,/5522222222222|Número Bob/);
  f.api.renderTeam(view);assert.match(view.innerHTML,/Minha conta/);assert.match(view.innerHTML,/data-view="conexoes"/);assert.doesNotMatch(view.innerHTML,/data-connect="|5511111111111|5522222222222|Número Bob/);
  f.api.renderConnections(view);assert.match(view.innerHTML,/Conecte seu número para receber e responder pelo CRM/);
  assert.match(view.innerHTML,/data-connect="alice-phone"/);assert.match(view.innerHTML,/5511111111111/);assert.doesNotMatch(view.innerHTML,/data-connect="bob-phone"|data-connections-section="integrations"|5522222222222|Número Bob|Seu WhatsApp próprio é opcional/);
  f.state.channels.find(c=>c.id==='alice-phone').status='connected';f.api.renderDashboard(view);
  assert.doesNotMatch(view.innerHTML,/notice warn dashboard-connection-note|Abrir minha conexão/);
});
