import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const entry='if (adminInviteRequested) checkAdminInviteLink(); else if (setupRequested) checkSetupLink(); else checkSession();';
const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
assert.ok(source.includes(entry),'the fixture must replace the actual application initializer');
const testSource=source.replace(entry,'window.connectionsTest={state,connectionChannels,openConnections,renderConnections,renderShell,renderTeam,showAdminTeamSection,resetConnections,setBootstrap,endSession,runForm,ApiError};');
const ids=rows=>Array.from(rows,row=>row.id).sort();

function fixture(role='admin') {
  const nodes=new Map(),events=new Map(),requests=[];let document,mobile=false;
  class Element {
    constructor(){this.style={setProperty(name,value){this[name]=value;}};this.dataset={};this.attributes={};this.value='';this.isConnected=true;this.scrollTop=0;const classes=new Set();this.classList={add(...names){names.forEach(name=>classes.add(name));},remove(...names){names.forEach(name=>classes.delete(name));},toggle(name,force){if(force===undefined)force=!classes.has(name);if(force)classes.add(name);else classes.delete(name);return force;},contains:name=>classes.has(name)};}
    set innerHTML(value){this._html=value;for(const [,id] of value.matchAll(/id="([^"]+)"/g))nodes.set(id,new Element());}get innerHTML(){return this._html || '';}
    setAttribute(name,value){this.attributes[name]=value;}removeAttribute(name){delete this.attributes[name];}querySelector(){return null;}querySelectorAll(){return [];}focus(){document.activeElement=this;}getClientRects(){return[{}];}contains(){return false;}matches(){return false;}closest(selector){return selector==='button'?this:null;}
  }
  document={body:new Element(),documentElement:new Element(),hidden:false,getElementById:id=>nodes.get(id)||null,querySelector:()=>null,querySelectorAll:()=>[],addEventListener:(name,fn)=>{if(!events.has(name))events.set(name,[]);events.get(name).push(fn);}};document.activeElement=document.body;
  for(const id of ['app','authRoot','view','nav','bn','nums','numbersLabel','menu','meBtn','accountLabel','scrim','sheet','title','sub','connection','syncBanner','syncError','sidebarToggle'])nodes.set(id,new Element());
  const window={location:{hostname:'crm.example.test',pathname:'/',hash:'',search:''},history:{replaceState(){},pushState(){},back(){}},matchMedia:()=>({matches:mobile}),addEventListener(){}};
  const fetch=async(url,options={})=>{requests.push({url,method:options.method || 'GET'});return{ok:true,status:200,headers:{get:()=> 'application/json'},async json(){return{enabled:false,items:[],integrations:[]};}};};
  vm.runInNewContext(testSource,{window,document,fetch,HTMLElement:Element,HTMLFormElement:Element,URLSearchParams,URL,Intl,Date,setInterval:()=>1,clearInterval(){},setTimeout:()=>1,clearTimeout(){},requestAnimationFrame:()=>1},{filename:'app.js'});
  const api=window.connectionsTest,state=api.state;
  const master={id:'master',name:'Master',email:'master@example.test',role:'admin',active:true,approvalStatus:'approved'},alice={id:'alice',name:'Alice <Equipe>',email:'alice@example.test',role:'manager',active:true,approvalStatus:'approved'},bob={id:'bob',name:'Bob',email:'bob@example.test',role:'manager',active:true,approvalStatus:'approved'},paused={id:'paused',name:'Pausado',role:'manager',active:false,approvalStatus:'approved'},pending={id:'pending',name:'Pendente',role:'manager',active:false,approvalStatus:'pending'},archived={id:'archived',name:'Removido',role:'manager',active:false,approvalStatus:'approved',archivedAt:'2026-12-24T12:00:00Z'};
  const channel=(id,owner,status='disconnected')=>({id,name:`Canal <${id}>`,displayPhone:{master:'5511111111111',alice:'5522222222222',bob:'5533333333333',paused:'5544444444444',pending:'5555555555555',archived:'5566666666666'}[owner.id],managerId:owner.id,managerName:owner.name,status,configured:status==='connected'});
  Object.assign(state,{user:role==='admin'?master:alice,users:[master,alice,bob,paused,pending,archived],channels:[channel('master-channel',master,'connected'),channel('alice-channel',alice),channel('bob-channel',bob,'connected'),channel('paused-channel',paused),channel('pending-channel',pending),channel('archived-channel',archived)],contacts:[{id:'seller',name:'Seller de fixture',phone:'5577777777777',chatType:'direct',stage:'lead',tags:[]}],conversations:[{id:'transferred',contactId:'seller',channelId:'bob-channel',assigneeId:'alice',unreadCount:0}],integrationItems:[],integrationLoaded:true,integrationError:'',integrationLoading:false});
  const bootstrap=(user=state.user)=>({user:{...user},users:state.users.map(row=>({...row})),channels:state.channels.map(row=>({...row})),contacts:state.contacts.map(row=>({...row})),conversations:state.conversations.map(row=>({...row})),tasks:[],activity:[],tickets:[],operations:state.operations});
  const seedIntegrations=()=>{state.connectionsSection='integrations';state.integrationItems=[{id:'private-integration',name:'Integração da primeira conta'}];state.integrationLoaded=true;state.integrationError='Erro da primeira conta';state.integrationLoading=true;state.integrationLoadedAt=12345;state.integrationDeliveries.set('private-integration',[{id:'private-delivery'}]);state.integrationMutations.add('private-operation');return state.integrationGeneration;};
  const assertReset=before=>{assert.equal(state.connectionsSection,'whatsapp');assert.equal(state.integrationItems.length,0);assert.equal(state.integrationLoaded,false);assert.equal(state.integrationError,'');assert.equal(state.integrationLoading,false);assert.equal(state.integrationLoadedAt,0);assert.equal(state.integrationDeliveries.size,0);assert.equal(state.integrationMutations.size,0);assert.ok(state.integrationGeneration>before);};
  return{api,state,nodes,requests,window,document,master,alice,bob,bootstrap,seedIntegrations,assertReset,setMobile(value){mobile=value;},async click(dataset){const button=new Element();button.dataset=dataset;for(const fn of events.get('click') || [])await fn({target:button});}};
}

test('connection ownership excludes pending and archived owners for master and never follows a transferred assignee for a manager',()=>{
  const f=fixture();assert.deepEqual(ids(f.api.connectionChannels()),['alice-channel','bob-channel','master-channel','paused-channel']);
  f.state.user=f.alice;assert.deepEqual(ids(f.api.connectionChannels()),['alice-channel']);
  assert.equal(f.state.conversations[0].channelId,'bob-channel');assert.equal(f.state.conversations[0].assigneeId,'alice');
  f.state.inboxResponsible='bob';assert.deepEqual(ids(f.api.connectionChannels()),['alice-channel']);
});

test('manager connection rendering is own-channel only and a forged integrations section never starts a request',async()=>{
  const f=fixture('manager');f.state.integrationLoaded=false;f.state.integrationItems=[{id:'private',name:'Private integration from another account'}];f.state.connectionsSection='integrations';
  f.api.openConnections('integrations');const view={};f.api.renderConnections(view);await Promise.resolve();await Promise.resolve();
  assert.equal(f.state.view,'conexoes');assert.equal(f.state.connectionsSection,'whatsapp');assert.equal(f.requests.length,0);
  assert.match(view.innerHTML,/data-connect="alice-channel"/);assert.doesNotMatch(view.innerHTML,/data-connect="(?:bob|master|paused|pending|archived)-channel"/);
  assert.doesNotMatch(view.innerHTML,/data-[\w-]+="integrations"|Private integration from another account|5533333333333|5555555555555|5566666666666|<alice-channel>/);
});

test('master can select the integrations section without fetching when data is already loaded, while WhatsApp retains valid channel controls',()=>{
  const f=fixture();f.api.openConnections('integrations');assert.equal(f.state.view,'conexoes');assert.equal(f.state.connectionsSection,'integrations');const view={};f.api.renderConnections(view);assert.equal(f.requests.length,0);
  f.api.openConnections('whatsapp');f.api.renderConnections(view);
  for(const id of ['alice-channel','bob-channel','master-channel','paused-channel'])assert.match(view.innerHTML,new RegExp(`data-connect="${id}"`));
  assert.doesNotMatch(view.innerHTML,/data-connect="(?:pending|archived)-channel"|<alice-channel>/);
});

test('manager Team is account information plus a Connections shortcut, with connection actions in their dedicated view',()=>{
  const f=fixture('manager'),view={};f.api.renderTeam(view);
  assert.match(view.innerHTML,/data-view="conexoes"/);assert.doesNotMatch(view.innerHTML,/data-connect="|data-disconnect="|data-history-channel="|data-approve-user="/);
  assert.match(view.innerHTML,/Alice &lt;Equipe&gt;/);assert.doesNotMatch(view.innerHTML,/bob@example\.test|5533333333333/);
});

test('the legacy channels shortcut opens Connections and retains the person profile for a later Team return',async()=>{
  const f=fixture();Object.assign(f.state,{view:'equipe',teamDashboardUser:'alice',adminTeamSection:'people'});
  f.api.showAdminTeamSection('channels');assert.equal(f.state.view,'conexoes');assert.equal(f.state.connectionsSection,'whatsapp');assert.equal(f.state.teamDashboardUser,'alice');
  await f.click({view:'equipe'});assert.equal(f.state.view,'equipe');assert.equal(f.state.teamDashboardUser,'alice');
  f.api.showAdminTeamSection('people');assert.equal(f.state.teamDashboardUser,null);assert.equal(f.state.view,'equipe');
});

test('sidebar numbers become one real navigation shortcut instead of a phone list or chat-scope action',async()=>{
  for(const role of ['admin','manager']){
    const f=fixture(role);f.state.inboxResponsible='alice';f.state.drafts.set('transferred','Rascunho preservado');f.api.renderShell();const html=f.nodes.get('nums').innerHTML,buttons=[...html.matchAll(/<button\b([^>]*)>/g)];
    assert.equal(buttons.length,1);assert.doesNotMatch(html,/data-channel="|5511111111111|5522222222222|5533333333333/);
    const dataset=Object.fromEntries([...buttons[0][1].matchAll(/\bdata-([\w-]+)="([^"]*)"/g)].map(([,key,value])=>[key.replace(/-([a-z])/g,(_,letter)=>letter.toUpperCase()),value]));
    assert.ok(Object.keys(dataset).length);await f.click(dataset);assert.equal(f.state.view,'conexoes');assert.equal(f.state.inboxResponsible,'alice');assert.equal(f.state.drafts.get('transferred'),'Rascunho preservado');
  }
});

test('desktop navigation exposes eight views while the mobile bar has four primary destinations and More',()=>{
  const f=fixture();f.api.renderShell();const desktop=[...f.nodes.get('nav').innerHTML.matchAll(/data-view="([^"]+)"/g)].map(match=>match[1]).sort();
  assert.deepEqual(desktop,['agenda','conexoes','dash','equipe','funil','inbox','tickets','treinamento']);
  f.setMobile(true);f.api.renderShell();const html=f.nodes.get('bn').innerHTML;
  assert.equal([...html.matchAll(/<button\b/g)].length,5);assert.deepEqual([...html.matchAll(/data-view="([^"]+)"/g)].map(match=>match[1]),['dash','inbox','funil','agenda']);assert.match(html,/data-action="more-navigation"/);
});

test('More opens an accessible modal and every secondary destination closes it before rendering the chosen view',async()=>{
  const f=fixture();f.setMobile(true);
  for(const target of ['equipe','conexoes','tickets','treinamento']){
    await f.click({action:'more-navigation'});assert.equal(f.state.modal?.kind,'mobile-navigation');assert.equal(f.nodes.get('app').inert,true);assert.equal(f.document.body.classList.contains('crm-modal-open'),true);assert.equal(f.window.CrmCanApplyUpdate(),false);
    const menu=f.nodes.get('sheet').innerHTML;for(const view of ['equipe','conexoes','tickets','treinamento'])assert.match(menu,new RegExp(`data-view="${view}"`));
    await f.click({view:target});assert.equal(f.state.view,target);assert.equal(f.state.modal,null);assert.equal(f.nodes.get('app').inert,false);assert.equal(f.nodes.get('authRoot').inert,false);assert.equal(f.document.body.classList.contains('crm-modal-open'),false);
  }
});

test('reset, logout and a new bootstrap account clear integration records, delivery state and pending-load generation',()=>{
  for(const action of ['reset','logout','account']){
    const f=fixture(),before=f.seedIntegrations();
    if(action==='reset')f.api.resetConnections();
    else if(action==='logout')f.api.endSession();
    else{const data=f.bootstrap(f.bob);data.users=[f.bob];f.api.setBootstrap(data);assert.equal(f.state.user.id,'bob');}
    f.assertReset(before);
  }
});

test('a late form 401 cannot terminate a replacement account or a changed role, while the current session still expires',async()=>{
  for(const change of ['account','role','same-session']){
    const f=fixture(),inlineError={textContent:''},form={dataset:{},querySelectorAll(){return[];},querySelector(){return inlineError;}};
    let reject;
    const response=new Promise((_,no)=>{reject=no;}),request=f.api.runForm(form,()=>response);
    assert.equal(form.dataset.busy,'true');
    if(change!=='same-session'){
      const user=change==='account'?f.alice:{...f.master,role:'manager'},data=f.bootstrap(user);data.users=[user];f.api.setBootstrap(data);
      assert.equal(f.state.user.id,user.id);assert.equal(f.state.user.role,'manager');
    }
    const expectedUser=f.state.user.id,expectedRole=f.state.user.role;
    reject(new f.api.ApiError('Sessão anterior expirada',401,'AUTH_REQUIRED'));
    await request;
    assert.equal(form.dataset.busy,'false');assert.equal(inlineError.textContent,'');
    if(change==='same-session'){
      assert.equal(f.state.user,null);assert.match(f.nodes.get('authRoot').innerHTML,/Sua sessão expirou/);
    }else{
      assert.equal(f.state.user.id,expectedUser);assert.equal(f.state.user.role,expectedRole);assert.equal(f.state.syncError,'');
      assert.doesNotMatch(f.nodes.get('authRoot').innerHTML,/Sessão anterior expirada|Sua sessão expirou/);
    }
  }
});
