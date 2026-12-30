import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const entry='if (adminInviteRequested) checkAdminInviteLink(); else if (setupRequested) checkSetupLink(); else checkSession();';
const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
assert.ok(source.includes(entry),'the fixture must replace the actual application initializer');
const testSource=source.replace(entry,'window.funnelTest={state,operationalStages,funnelDateRange,filteredFunnelConversations,operationalConversations,funnelContacts,renderFunnel,setBootstrap,endSession};');
const ids=rows=>Array.from(rows,row=>row.id).sort();
const localIso=(day,hour=12)=>new Date(2026,11,day,hour,0,0,0).toISOString();

function fixture(role='admin') {
  const nodes=new Map(),events=new Map();let document;
  class Element {
    constructor(){this.style={setProperty(){}};this.dataset={};this.value='';this.isConnected=true;this.scrollTop=0;this.classList={add(){},remove(){},toggle(){},contains(){return false;}};}
    set innerHTML(value){this._html=value;for(const [,id] of value.matchAll(/id="([^"]+)"/g))nodes.set(id,new Element());}get innerHTML(){return this._html || '';}
    setAttribute(){}querySelector(){return null;}querySelectorAll(){return [];}focus(){document.activeElement=this;}getClientRects(){return[{}];}contains(){return false;}matches(){return false;}closest(){return null;}
  }
  document={body:new Element(),documentElement:new Element(),hidden:false,getElementById:id=>nodes.get(id)||null,querySelector:()=>null,querySelectorAll:()=>[],addEventListener:(name,fn)=>{if(!events.has(name))events.set(name,[]);events.get(name).push(fn);}};document.activeElement=document.body;
  for(const id of ['app','authRoot','view','nav','bn','nums','menu','meBtn','accountLabel','scrim','sheet','title','sub','connection','syncBanner','syncError'])nodes.set(id,new Element());
  const window={location:{hostname:'crm.example.test',pathname:'/',hash:'',search:''},history:{replaceState(){},pushState(){},back(){}},matchMedia:()=>({matches:false}),addEventListener(){}};
  vm.runInNewContext(testSource,{window,document,HTMLElement:Element,HTMLFormElement:Element,URLSearchParams,URL,Intl,Date,setInterval:()=>1,setTimeout:()=>1,clearTimeout(){},requestAnimationFrame:()=>1},{filename:'app.js'});
  const api=window.funnelTest,state=api.state;
  const master={id:'master',name:'Master',role:'admin',active:true,approvalStatus:'approved'},alice={id:'alice',name:'Alice <Equipe>',role:'manager',active:true,approvalStatus:'approved'},bob={id:'bob',name:'Bob responsável',role:'manager',active:true,approvalStatus:'approved'};
  const contact=(id,name,stage='lead')=>({id,name,stage,chatType:'direct',phone:'5511999990000',tags:[],createdAt:localIso(24),monthlyVolumeCents:null});
  Object.assign(state,{user:role==='admin'?master:bob,users:[master,alice,bob],view:'funil',channels:[{id:'alice-channel',name:'Canal Alice',managerId:'alice',managerName:alice.name,displayPhone:'5511111111111',status:'connected'},{id:'bob-channel',name:'Canal Bob',managerId:'bob',managerName:bob.name,displayPhone:'5522222222222',status:'connected'},{id:'bob-second',name:'Segundo Bob',managerId:'bob',managerName:bob.name,displayPhone:'5533333333333',status:'connected'}],contacts:[contact('shared','Seller compartilhado <Nome>','ativo'),contact('alice-new','Novo de Alice'),contact('bob-new','Novo de Bob'),contact('active','Seller sem atividade','ativo'),contact('orphan','Cadastro sem conversa'),{...contact('group','Grupo excluído','ativo'),chatType:'group',externalId:'1200000000@g.us',phone:null}]});
  const conversation=(id,contactId,assigneeId,channelId,status,day)=>({id,contactId,assigneeId,channelId,lastMessageAt:localIso(day),operations:{operationalStatus:status,commercialStage:state.contacts.find(c=>c.id===contactId)?.stage,lastActivityAt:localIso(day)}});
  state.conversations=[conversation('alice-shared','shared','alice','alice-channel','novo',24),conversation('bob-shared-later','shared','bob','bob-channel','em_conversa',25),conversation('bob-shared','shared','bob','bob-second','aguardando',24),conversation('alice-new','alice-new','alice','alice-channel','novo',24),conversation('bob-new','bob-new','bob','bob-channel','novo',24),conversation('active','active','bob','bob-channel','inativo',24),{...conversation('group','group','alice','alice-channel','novo',24),chatType:'group'}];
  const bootstrap=(user=state.user)=>({user:{...user},users:state.users.map(row=>({...row})),channels:state.channels.map(row=>({...row})),contacts:state.contacts.map(row=>({...row})),conversations:state.conversations.map(row=>({...row,operations:{...row.operations}})),tasks:[],activity:[],tickets:[],operations:state.operations});
  return{api,state,nodes,master,alice,bob,contact,bootstrap,render(){const view={};api.renderFunnel(view);return view.innerHTML;},async click(dataset){const button={dataset,disabled:false,closest:selector=>selector==='button'?button:null};for(const fn of events.get('click') || [])await fn({target:button});},async change(id,value){const target=new Element();target.id=id;target.value=value;for(const fn of events.get('change') || [])await fn({target});}};
}

test('period bounds use local calendar days, include the selected last day and exclude the following midnight',()=>{
  const f=fixture();assert.equal(f.state.funnelFrom,'');assert.equal(f.state.funnelTo,'');assert.equal(f.state.funnelCommercialStage,'all');
  const empty=f.api.funnelDateRange();assert.equal(empty.from,null);assert.equal(empty.to,null);assert.equal(empty.active,false);assert.ok(!empty.error);
  f.state.funnelFrom='2026-12-24';f.state.funnelTo='2026-12-24';
  const range=f.api.funnelDateRange(),start=new Date(2026,11,24).getTime(),end=new Date(2026,11,25).getTime();
  assert.ok(!range.error);assert.equal(range.active,true);assert.equal(range.from,start);assert.equal(range.to,end);
  const boundaries=[['before',start-1],['first',start],['last',end-1],['next',end]];
  f.state.contacts=boundaries.map(([id])=>f.contact(id,id));f.state.conversations=boundaries.map(([id,time])=>({id,contactId:id,assigneeId:'alice',channelId:'alice-channel',operations:{operationalStatus:'novo',lastActivityAt:new Date(time).toISOString()}}));
  assert.deepEqual(ids(f.api.filteredFunnelConversations()),['first','last']);
  f.state.funnelTo='';assert.equal(f.api.funnelDateRange().to,null);assert.deepEqual(ids(f.api.filteredFunnelConversations()),['first','last','next']);
  f.state.funnelFrom='';f.state.funnelTo='2026-12-24';assert.equal(f.api.funnelDateRange().from,null);assert.deepEqual(ids(f.api.filteredFunnelConversations()),['before','first','last']);
});

test('strict calendar validation rejects impossible, malformed and reversed dates without showing conversation cards',()=>{
  const f=fixture();
  for(const invalid of ['2026-02-30','2026-13-01','2026-00-01','2026-1-01','2026-01-1','0000-01-01','10000-01-01','not-a-date',' 2026-12-24','2026-12-24x']){
    f.state.funnelFrom=invalid;f.state.funnelTo='';assert.ok(f.api.funnelDateRange().error,invalid);assert.deepEqual(ids(f.api.filteredFunnelConversations()),[]);assert.doesNotMatch(f.render(),/data-(?:open-conversation|edit-contact)="/);
  }
  f.state.funnelFrom='2026-12-25';f.state.funnelTo='2026-12-24';assert.ok(f.api.funnelDateRange().error);assert.deepEqual(ids(f.api.funnelContacts()),[]);
  f.state.funnelFrom='0001-01-01';f.state.funnelTo='0001-01-02';let range=f.api.funnelDateRange();assert.ok(!range.error);assert.equal(new Date(range.from).getFullYear(),1);
  f.state.funnelFrom='9999-12-31';f.state.funnelTo='9999-12-31';range=f.api.funnelDateRange();assert.ok(!range.error);assert.equal(new Date(range.from).getFullYear(),9999);assert.equal(new Date(range.to).getFullYear(),10000);
});

test('canonical activity date controls the period, and null or invalid dates never become cadastro or now',()=>{
  const f=fixture();f.state.funnelFrom='2026-12-24';f.state.funnelTo='2026-12-24';
  f.state.contacts=['canonical','legacy','undated','invalid'].map(id=>f.contact(id,id));
  f.state.conversations=[{id:'canonical',contactId:'canonical',assigneeId:'alice',operations:{operationalStatus:'novo',lastActivityAt:localIso(25)},lastMessageAt:localIso(24)},{id:'legacy',contactId:'legacy',assigneeId:'alice',operations:{operationalStatus:'novo'},lastMessageAt:localIso(24)},{id:'undated',contactId:'undated',assigneeId:'alice',operations:{operationalStatus:'novo',lastActivityAt:null},lastMessageAt:localIso(24)},{id:'invalid',contactId:'invalid',assigneeId:'alice',operations:{operationalStatus:'novo',lastActivityAt:'invalid'},lastMessageAt:localIso(24)}];
  assert.deepEqual(ids(f.api.filteredFunnelConversations()),['legacy']);const html=f.render();assert.match(html,/sem (?:data|atividade)|atividade (?:não|sem)|data.*(?:ausente|registrada)/i);assert.doesNotMatch(html,/data-open-conversation="(?:undated|invalid|canonical)"/);
  f.state.funnelFrom='';f.state.funnelTo='';assert.deepEqual(ids(f.api.filteredFunnelConversations()),['canonical','invalid','legacy','undated']);
});

test('responsible and period scope precede shared-contact deduplication, labels and manager isolation',()=>{
  const f=fixture();f.state.funnelFrom='2026-12-24';f.state.funnelTo='2026-12-24';f.state.funnelResponsible='bob';f.state.funnelMode='commercial';
  assert.deepEqual(ids(f.api.filteredFunnelConversations()),['active','bob-new','bob-shared']);assert.deepEqual(ids(f.api.funnelContacts()),['active','bob-new','shared']);
  const html=f.render(),card=/<button\b[^>]*data-edit-contact="shared"[^>]*>([\s\S]*?)<\/button>/.exec(html)?.[1];assert.ok(card);assert.match(card,/Bob responsável/);assert.match(card,/5533333333333|Segundo Bob/);assert.doesNotMatch(card,/Alice|5511111111111|<Nome>/);assert.match(card,/&lt;Nome&gt;/);assert.doesNotMatch(html,/Grupo excluído|Cadastro sem conversa|Novo de Alice/);
  f.state.user=f.bob;f.state.funnelResponsible='alice';assert.deepEqual(ids(f.api.filteredFunnelConversations()),['active','bob-new','bob-shared']);assert.deepEqual(ids(f.api.funnelContacts()),['active','bob-new','shared']);
  f.state.funnelFrom='';f.state.funnelTo='';assert.equal(f.api.funnelContacts().some(contact=>contact.id==='orphan'),false);
});

test('unfiltered master contacts include real orphans once and shared contacts identify every scoped responsible',()=>{
  const f=fixture();f.state.funnelMode='commercial';f.state.funnelResponsible='all';
  assert.deepEqual(ids(f.api.funnelContacts()),['active','alice-new','bob-new','orphan','shared']);
  const card=/<button\b[^>]*data-edit-contact="shared"[^>]*>([\s\S]*?)<\/button>/.exec(f.render())?.[1];assert.ok(card);assert.match(card,/Alice &lt;Equipe&gt;/);assert.match(card,/Bob responsável/);
  f.state.funnelResponsible='alice';assert.deepEqual(ids(f.api.funnelContacts()),['alice-new','shared']);
});

test('active sellers are a distinct commercial subset and never replace server Novo or create a fifth automatic situation',async()=>{
  const f=fixture();f.state.funnelFrom='2026-12-24';f.state.funnelTo='2026-12-24';f.state.funnelResponsible='bob';
  assert.deepEqual(ids(f.api.operationalConversations()),['active','bob-new','bob-shared']);let html=f.render();assert.match(html,/data-open-conversation="bob-new"/);assert.match(html,/data-open-conversation="active"/);assert.deepEqual(Array.from(f.api.operationalStages,row=>row[0]),['novo','em_conversa','aguardando','inativo']);for(const id of ['active','bob-new','bob-shared'])assert.equal([...html.matchAll(new RegExp(`data-open-conversation="${id}"`,'g'))].length,1);
  await f.click({funnelActiveSellers:'true'});assert.equal(f.state.funnelMode,'commercial');assert.equal(f.state.funnelCommercialStage,'ativo');html=f.render();assert.match(html,/data-edit-contact="shared"/);assert.match(html,/data-edit-contact="active"/);assert.doesNotMatch(html,/data-edit-contact="(?:bob-new|alice-new|group)"/);assert.equal([...html.matchAll(/data-edit-contact="shared"/g)].length,1);
  assert.equal(f.state.funnelFrom,'2026-12-24');assert.equal(f.state.funnelResponsible,'bob');
  await f.click({funnelMode:'operational'});assert.deepEqual(ids(f.api.operationalConversations()),['active','bob-new','bob-shared']);assert.equal(f.state.conversations.find(row=>row.id==='bob-new').operations.operationalStatus,'novo');assert.equal(f.api.operationalStages.length,4);for(const id of ['active','bob-new','bob-shared'])assert.equal([...f.render().matchAll(new RegExp(`data-open-conversation="${id}"`,'g'))].length,1);
});

test('mode changes and same-user polling retain period and person while reset-period clears only dates',async()=>{
  const f=fixture();await f.change('funnelFrom','2026-12-24');await f.change('funnelTo','2026-12-25');await f.change('funnelResponsible','bob');
  f.state.drafts.set('bob-new','Mensagem ainda não enviada');await f.click({funnelMode:'commercial'});assert.equal(f.state.funnelFrom,'2026-12-24');assert.equal(f.state.funnelTo,'2026-12-25');assert.equal(f.state.funnelResponsible,'bob');
  f.api.setBootstrap(f.bootstrap());assert.equal(f.state.funnelFrom,'2026-12-24');assert.equal(f.state.funnelResponsible,'bob');
  f.state.funnelCommercialStage='ativo';await f.click({funnelResetPeriod:'true'});assert.equal(f.state.funnelFrom,'');assert.equal(f.state.funnelTo,'');assert.equal(f.state.funnelResponsible,'bob');assert.equal(f.state.funnelMode,'commercial');assert.equal(f.state.funnelCommercialStage,'ativo');assert.equal(f.state.drafts.get('bob-new'),'Mensagem ainda não enviada');
});

test('logout and a different bootstrap account clear date and commercial filters without carrying another manager selection',()=>{
  const f=fixture();Object.assign(f.state,{funnelFrom:'2026-12-24',funnelTo:'2026-12-25',funnelResponsible:'alice',funnelCommercialStage:'ativo'});
  f.api.setBootstrap(f.bootstrap(f.bob));assert.equal(f.state.funnelFrom,'');assert.equal(f.state.funnelTo,'');assert.equal(f.state.funnelCommercialStage,'all');assert.equal(f.state.funnelResponsible,'all');assert.ok(f.api.filteredFunnelConversations().every(row=>row.assigneeId==='bob'));
  Object.assign(f.state,{funnelFrom:'2026-12-24',funnelTo:'2026-12-25',funnelCommercialStage:'ativo'});f.api.endSession();assert.equal(f.state.funnelFrom,'');assert.equal(f.state.funnelTo,'');assert.equal(f.state.funnelCommercialStage,'all');assert.equal(f.state.funnelResponsible,'all');
});

test('focused calendar controls survive same-account polling but rebuild when bootstrap changes user or role',()=>{
  for(const role of ['manager','admin']){
    const f=fixture(),view=f.nodes.get('view');f.api.renderFunnel(view);
    const controls=f.nodes.get('funnelControls'),from=f.nodes.get('funnelFrom');
    from.value=f.state.funnelFrom;f.nodes.get('funnelTo').value=f.state.funnelTo;f.nodes.get('funnelResponsible').value=f.state.funnelResponsible;
    controls.contains=element=>element===from;from.focus();
    f.api.setBootstrap(f.bootstrap());f.api.renderFunnel(view);assert.equal(f.nodes.get('funnelControls'),controls,'a normal poll must preserve the focused native calendar');
    const user=role==='manager'?f.bob:{...f.master,id:'second-master',name:'Outro master'};
    const payload=f.bootstrap(user);payload.users=role==='manager'?[user]:[...payload.users,user];
    if(role==='manager'){payload.conversations=payload.conversations.filter(row=>row.assigneeId===user.id);const allowed=new Set(payload.conversations.map(row=>row.contactId));payload.contacts=payload.contacts.filter(row=>allowed.has(row.id));}
    f.api.setBootstrap(payload);f.api.renderFunnel(view);
    assert.notEqual(f.nodes.get('funnelControls'),controls,'old account controls must not retain names, dates or role-specific choices');
    assert.equal(view.dataset.funnelUser,user.id);assert.equal(view.dataset.funnelRole,role);
    if(role==='manager'){assert.doesNotMatch(view.innerHTML,/id="funnelResponsible"|Alice &lt;Equipe&gt;/);assert.match(view.innerHTML,/Meus atendimentos/);}
  }
});

test('clearing a period while its calendar is focused replaces stale input values and preserves the other filters',async()=>{
  const f=fixture();Object.assign(f.state,{funnelFrom:'2026-12-24',funnelTo:'2026-12-25',funnelResponsible:'bob',funnelMode:'commercial',funnelCommercialStage:'ativo'});
  const view=f.nodes.get('view');f.api.renderFunnel(view);const controls=f.nodes.get('funnelControls'),from=f.nodes.get('funnelFrom');
  from.value=f.state.funnelFrom;f.nodes.get('funnelTo').value=f.state.funnelTo;f.nodes.get('funnelResponsible').value=f.state.funnelResponsible;controls.contains=element=>element===from;from.focus();
  f.api.renderFunnel(view);assert.equal(f.nodes.get('funnelControls'),controls);
  await f.click({funnelResetPeriod:'true'});
  assert.notEqual(f.nodes.get('funnelControls'),controls);assert.equal(f.nodes.get('funnelFrom').value,'');assert.equal(f.nodes.get('funnelTo').value,'');
  assert.equal(f.state.funnelFrom,'');assert.equal(f.state.funnelTo,'');assert.equal(f.state.funnelResponsible,'bob');assert.equal(f.state.funnelMode,'commercial');assert.equal(f.state.funnelCommercialStage,'ativo');assert.match(view.innerHTML,/Todo o período/);
});

test('stage navigation starts on populated work and preserves each mode selection through polling without changing the scoped data',async()=>{
  const f=fixture();for(const row of f.state.conversations)if(row.operations.operationalStatus==='novo')row.operations.operationalStatus='aguardando';
  const before=ids(f.api.operationalConversations());let html=f.render();assert.equal(f.state.funnelMobileStage.operational,'em_conversa');assert.match(html,/id="funnelColumn-em_conversa" class="kc funnel-column-selected"/);assert.match(html,/id="funnelStep-em_conversa"[^>]*aria-pressed="true"/);
  await f.click({funnelColumn:'inativo'});assert.equal(f.state.funnelMobileStage.operational,'inativo');f.api.setBootstrap(f.bootstrap());html=f.render();assert.match(html,/id="funnelColumn-inativo" class="kc funnel-column-selected"/);assert.deepEqual(ids(f.api.operationalConversations()),before);
  await f.click({funnelMode:'commercial'});const contactIds=ids(f.api.funnelContacts());await f.click({funnelColumn:'ativo'});assert.equal(f.state.funnelMobileStage.commercial,'ativo');assert.equal(f.state.funnelCommercialStage,'all');assert.deepEqual(ids(f.api.funnelContacts()),contactIds);await f.click({funnelMode:'operational'});assert.equal(f.state.funnelMobileStage.operational,'inativo');await f.click({funnelMode:'commercial'});assert.equal(f.state.funnelMobileStage.commercial,'ativo');
  await f.click({funnelColumn:'unknown'});assert.equal(f.state.funnelMobileStage.commercial,'ativo');assert.equal(f.state.funnelMode,'commercial');
});

test('visual stage preferences cannot carry across account or role changes and never grant a manager another scope',async()=>{
  const f=fixture();f.render();await f.click({funnelColumn:'aguardando'});await f.click({funnelMode:'commercial'});await f.click({funnelColumn:'ativo'});f.api.setBootstrap(f.bootstrap(f.bob));assert.deepEqual({...f.state.funnelMobileStage},{operational:'',commercial:''});assert.ok(f.api.filteredFunnelConversations().every(row=>row.assigneeId==='bob'));
  f.render();await f.click({funnelColumn:'inativo'});f.api.setBootstrap(f.bootstrap({...f.bob,role:'admin'}));assert.deepEqual({...f.state.funnelMobileStage},{operational:'',commercial:''});f.render();f.api.endSession();assert.deepEqual({...f.state.funnelMobileStage},{operational:'',commercial:''});
});
