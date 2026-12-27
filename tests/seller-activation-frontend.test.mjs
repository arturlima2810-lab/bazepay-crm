import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const entry='if (adminInviteRequested) checkAdminInviteLink(); else if (setupRequested) checkSetupLink(); else checkSession();';
const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
assert.ok(source.includes(entry));
const testSource=source.replace(entry,'window.sellerTest={state,renderSellerAction,activateSeller,renderView,renderInbox,renderConversation,mediaSignature,refresh,setBootstrap,endSession};');
const clone=value=>JSON.parse(JSON.stringify(value));
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return{promise,resolve};};
async function until(check){for(let n=0;n<80;n++){if(check())return;await Promise.resolve();}assert.fail('The expected local async state was not reached');}

function fixture(){
  const nodes=new Map(),events=new Map(),requests=[];let document,api,state,handler=null,strictMount=false,mediaReplacements=0,protectedReplacements=0;
  class Element {
    constructor(){this.dataset={};this.style={setProperty(){}};this.value='';this.attributes={};this.isConnected=true;this.scrollTop=0;this.scrollHeight=2000;this.clientHeight=400;this.fields=new Map();const classes=new Set();this.classList={add(...names){names.forEach(name=>classes.add(name));},remove(...names){names.forEach(name=>classes.delete(name));},toggle(name,force){if(force===undefined)force=!classes.has(name);if(force)classes.add(name);else classes.delete(name);return force;},contains:name=>classes.has(name)};}
    set innerHTML(value){if(this.protected){protectedReplacements++;if(strictMount)assert.fail(`The ${this.protected} node must not be replaced`);}if(this.media)mediaReplacements++;this._html=value;for(const [,id] of value.matchAll(/id="([^"]+)"/g))nodes.set(id,new Element());}get innerHTML(){return this._html || '';}
    setAttribute(name,value){this.attributes[name]=value;}removeAttribute(name){delete this.attributes[name];}querySelector(selector){if(this.fields.has(selector))return this.fields.get(selector);if(selector==='span'){if(!this.span)this.span=new Element();return this.span;}return null;}querySelectorAll(){return[];}focus(){document.activeElement=this;}getClientRects(){return[{}];}contains(element){return this===nodes.get('view') && element===nodes.get('messageText');}matches(){return false;}closest(selector){return selector==='button'?this:null;}setSelectionRange(start,end){this.selectionStart=start;this.selectionEnd=end;}
  }
  document={body:new Element(),documentElement:new Element(),hidden:false,querySelector(){return null;},querySelectorAll(selector){return selector==='audio,video'?[player]:[];},getElementById:id=>nodes.get(id)||null,addEventListener:(name,fn)=>{if(!events.has(name))events.set(name,[]);events.get(name).push(fn);}};document.activeElement=document.body;
  for(const id of ['app','authRoot','view','nav','bn','nums','numbersLabel','menu','meBtn','accountLabel','scrim','sheet','title','sub','connection','syncBanner','syncError','sidebarToggle','toast'])nodes.set(id,new Element());
  const window={location:{hostname:'crm.example.test',pathname:'/',hash:'',search:''},history:{replaceState(){},pushState(){},back(){}},matchMedia:()=>({matches:false}),addEventListener(){}};
  const alice={id:'alice',name:'Alice <Equipe>',email:'alice@example.test',role:'manager',active:true,approvalStatus:'approved'},bob={id:'bob',name:'Bob',role:'manager',active:true,approvalStatus:'approved'},master={id:'master',name:'Master',role:'admin',active:true,approvalStatus:'approved'};
  const contact=(id,stage='lead',chatType='direct')=>({id,name:`Contato <${id}>`,phone:chatType==='group'?null:'5511111111111',stage,chatType,niche:'',source:'Manual',tags:[],createdAt:'2026-12-24T10:00:00Z'});
  const conversation=(id,contactId,assigneeId='alice',chatType='direct')=>({id,contactId,assigneeId,chatType,channelId:'a-channel',unreadCount:0,lastMessageAt:'2026-12-24T11:00:00Z',lastMessage:{direction:'in',type:'text',text:'Conversa local'},operations:{operationalStatus:'novo',lastActivityAt:'2026-12-24T11:00:00Z'}});
  const message={id:'audio',conversationId:'conversation',direction:'in',type:'audio',text:'',status:'received',createdAt:'2026-12-24T11:00:00Z',media:{url:'/api/messages/audio/media',mimeType:'audio/ogg',size:5000,fileName:'arquivo.ogg'}};
  let serverStage='lead';
  function bootstrap(user=state.user){const activated=serverStage==='ativo';return{user:clone(user),users:clone(state.users),channels:clone(state.channels),contacts:state.contacts.map(item=>({...clone(item),...(item.id==='seller'?{stage:serverStage}:{})})),conversations:clone(state.conversations),tasks:[],activity:[],tickets:[],operations:{inactiveDays:7,metricsByManager:[{managerId:'alice',activationsRecorded:activated?1:0,stageCounts:{lead:activated?0:1,conversa:0,onboarding:0,ativo:activated?1:0,perdido:0},operationalCounts:{novo:1,em_conversa:0,aguardando:0,inativo:0},receivedMessages:1,sentMessages:0}],origins:[],conversationOperations:[]}};}
  async function normal(request){
    if(request.method==='PATCH' && request.url==='/api/contacts/seller'){serverStage='ativo';return{data:{contact:{...clone(state.contacts.find(item=>item.id==='seller')),stage:'ativo'}}};}
    if(request.url==='/api/bootstrap')return{data:bootstrap()};
    if(/^\/api\/conversations\/[^/]+\/messages$/.test(request.url) && request.method==='GET')return{data:{messages:[clone(message)],hasMore:false}};
    if(request.url.endsWith('/read'))return{data:{}};
    throw new Error(`Unexpected local request ${request.method} ${request.url}`);
  }
  const fetch=async(url,options={})=>{const request={url,method:options.method || 'GET',body:options.body?JSON.parse(options.body):null};requests.push(request);const result=handler?await handler(request,normal):await normal(request),status=result.status || 200;return{ok:status<400,status,headers:{get:()=> 'application/json'},async json(){return result.data;}};};
  const player={currentTime:27.25,paused:true,ended:false};
  vm.runInNewContext(testSource,{window,document,fetch,HTMLElement:Element,HTMLFormElement:Element,URLSearchParams,URL,Intl,Date,setInterval:()=>1,clearInterval(){},setTimeout:()=>1,clearTimeout(){},requestAnimationFrame:()=>1},{filename:'app.js'});
  api=window.sellerTest;state=api.state;
  Object.assign(state,{user:alice,users:[master,alice,bob],view:'inbox',inboxResponsible:'alice',activeConversation:'conversation',channels:[{id:'a-channel',name:'Meu WhatsApp',managerId:'alice',managerName:alice.name,displayPhone:'5511111111111',status:'disconnected'}],contacts:[contact('seller'),contact('active','ativo'),contact('group','lead','group'),contact('foreign')],conversations:[conversation('conversation','seller'),conversation('same-contact','seller'),conversation('active-conversation','active'),conversation('group-conversation','group','alice','group'),conversation('foreign-conversation','foreign','bob')],operations:{inactiveDays:7,metricsByManager:[{managerId:'alice',activationsRecorded:0,stageCounts:{lead:1,ativo:0}}],origins:[],conversationOperations:[]}});
  state.messages.set('conversation',{messages:[clone(message)],hasMore:false});state.drafts.set('conversation','Mensagem ainda não enviada');state.noteDrafts.set('conversation','Anotação ainda não salva');
  const selectors=new Map();for(const name of ['.tabs','.ch','.conversation-history-bar','.seller-action-bar','.composer-notice'])selectors.set(name,new Element());
  nodes.set('sellerActionBar',selectors.get('.seller-action-bar'));
  const messageMedia=new Element();messageMedia.media=true;const messageNode=new Element();messageNode.dataset.messageId=message.id;messageNode._mediaSignature=api.mediaSignature(message);messageNode.nextElementSibling=null;for(const name of ['.message-sender','.message-text','.mt','.message-status'])messageNode.fields.set(name,new Element());messageNode.fields.set('.message-media',messageMedia);
  const msgs=new Element();msgs.protected='messages';msgs.scrollTop=120;msgs.querySelectorAll=selector=>selector==='[data-message-id]'?[messageNode]:[];msgs.querySelector=selector=>selector==='[data-message-id]'?messageNode:null;msgs.insertBefore=()=>assert.fail('An unchanged message must retain its position');
  const composer=new Element();composer.protected='composer';composer.value=state.drafts.get('conversation');composer.selectionStart=4;composer.selectionEnd=9;
  const form=new Element();form.protected='message form';form.querySelectorAll=()=>[composer];
  const inbox=new Element();inbox.dataset.conversationId='conversation';inbox.querySelector=selector=>selectors.get(selector)||null;
  for(const [id,node] of [['ib',inbox],['msgs',msgs],['messageText',composer],['messageForm',form]])nodes.set(id,node);
  for(const id of ['cv','det','inboxScope','conversationList','conversationSearch'])nodes.set(id,new Element());
  nodes.get('view').protected='view';nodes.get('cv').protected='conversation';document.activeElement=composer;
  return{api,state,nodes,requests,window,alice,bob,master,bootstrap,player,messageNode,selectors,composer,msgs,handler(fn){handler=fn;},strict(value){strictMount=value;},get mediaReplacements(){return mediaReplacements;},get protectedReplacements(){return protectedReplacements;},async click(dataset){const button=new Element();button.dataset=dataset;for(const fn of events.get('click') || [])await fn({target:button});}};
}

test('the activation CTA is limited to authorized direct contacts and active sellers show a status instead',()=>{
  const f=fixture(),conversation=f.state.conversations[0];assert.match(f.api.renderSellerAction(conversation),/data-activate-seller="conversation"/);assert.match(f.api.renderSellerAction(conversation),/Marcar seller como ativo/i);
  for(const stage of ['lead','conversa','onboarding','perdido']){f.state.contacts[0].stage=stage;assert.match(f.api.renderSellerAction(conversation),/data-activate-seller="conversation"/);}
  f.state.contacts[0].stage='ativo';assert.match(f.api.renderSellerAction(conversation),/Seller ativo/);assert.doesNotMatch(f.api.renderSellerAction(conversation),/data-activate-seller=/);
  f.state.contacts[0].stage='lead';
  f.state.activeConversation='group-conversation';assert.doesNotMatch(f.api.renderSellerAction(f.state.conversations.find(item=>item.id==='group-conversation')),/data-activate-seller=|Seller ativo/);
  f.state.activeConversation='foreign-conversation';assert.doesNotMatch(f.api.renderSellerAction(f.state.conversations.find(item=>item.id==='foreign-conversation')),/data-activate-seller=/);
  f.state.contacts=f.state.contacts.filter(contact=>contact.id!=='seller');assert.doesNotMatch(f.api.renderSellerAction(conversation),/data-activate-seller=/);assert.equal(f.requests.length,0);
});

test('an explicit click sends only the manual stage payload and waits for authoritative metrics even with WhatsApp disconnected',async()=>{
  const f=fixture(),snapshot=deferred();f.state.drafts.clear();f.state.noteDrafts.clear();f.handler(async(request,normal)=>request.url==='/api/bootstrap'?await snapshot.promise:normal(request));
  const operation=f.click({activateSeller:'conversation'});await until(()=>f.requests.some(request=>request.url==='/api/bootstrap'));
  const patches=f.requests.filter(request=>request.method==='PATCH');assert.equal(patches.length,1);assert.equal(patches[0].url,'/api/contacts/seller');assert.deepEqual(patches[0].body,{stage:'ativo',conversationId:'conversation'});
  assert.equal(f.state.contacts.find(item=>item.id==='seller').stage,'lead');assert.equal(f.state.operations.metricsByManager[0].activationsRecorded,0);assert.equal(f.state.sellerActivations.has('seller'),true);
  f.state.view='dash';assert.equal(f.window.CrmCanApplyUpdate(),false);f.state.view='inbox';snapshot.resolve({data:f.bootstrap()});await operation;
  assert.equal(f.state.contacts.find(item=>item.id==='seller').stage,'ativo');assert.equal(f.state.operations.metricsByManager[0].activationsRecorded,1);assert.equal(f.state.sellerActivations.size,0);assert.equal(f.state.sellerActivationErrors.has('conversation'),false);
  assert.equal(f.requests.some(request=>request.method==='POST' && /\/messages|\/media|\/connect|pairing/.test(request.url)),false);
});

test('duplicate clicks are locked by contact ID even when another conversation refers to the same seller',async()=>{
  const f=fixture(),patch=deferred();f.handler(async(request,normal)=>request.method==='PATCH'?await patch.promise.then(()=>normal(request)):normal(request));
  const operation=f.api.activateSeller('conversation');await until(()=>f.requests.some(request=>request.method==='PATCH'));await f.api.activateSeller('conversation');f.state.activeConversation='same-contact';await f.api.activateSeller('same-contact');
  assert.equal(f.requests.filter(request=>request.method==='PATCH').length,1);patch.resolve();await operation;assert.equal(f.state.sellerActivations.size,0);
});

test('groups, active sellers, stale links and out-of-scope manager calls do not issue a mutation',async()=>{
  for(const candidate of ['group-conversation','active-conversation','foreign-conversation','missing']){const f=fixture();f.state.activeConversation=candidate;await f.api.activateSeller(candidate);assert.equal(f.requests.length,0);}
  for(const context of ['another-active','another-view','no-contact','no-active']){const f=fixture();if(context==='another-active')f.state.activeConversation='same-contact';if(context==='another-view')f.state.view='dash';if(context==='no-contact')f.state.contacts=f.state.contacts.filter(contact=>contact.id!=='seller');if(context==='no-active')f.state.activeConversation=null;await f.api.activateSeller('conversation');assert.equal(f.requests.length,0);}
  const master=fixture();master.state.user=master.master;master.state.inboxResponsible='alice';await master.api.activateSeller('conversation');assert.equal(master.requests.filter(request=>request.method==='PATCH').length,1);assert.equal(master.state.user.id,'master');assert.equal(master.state.user.role,'admin');
});

test('network, rejected and invalid confirmations retain stages and metrics, display an inline error and require an explicit retry',async()=>{
  for(const failure of ['network','forbidden','wrong-id','wrong-stage']){
    const f=fixture();f.handler(async(request,normal)=>{if(request.method!=='PATCH')return normal(request);if(failure==='network')throw new Error('Local network interruption');if(failure==='forbidden')return{status:403,data:{error:{code:'FORBIDDEN',message:'Acesso recusado'}}};return{data:{contact:{id:failure==='wrong-id'?'other':'seller',stage:failure==='wrong-stage'?'lead':'ativo'}}};});
    await f.api.activateSeller('conversation');assert.equal(f.state.contacts.find(item=>item.id==='seller').stage,'lead');assert.equal(f.state.operations.metricsByManager[0].activationsRecorded,0);assert.equal(f.state.sellerActivations.size,0);assert.ok(f.state.sellerActivationErrors.get('conversation'));assert.equal(f.requests.filter(request=>request.method==='PATCH').length,1);
    assert.match(f.api.renderSellerAction(f.state.conversations[0]),/data-activate-seller="conversation"/);f.handler(null);await f.api.activateSeller('conversation');assert.equal(f.requests.filter(request=>request.method==='PATCH').length,2);assert.equal(f.state.contacts.find(item=>item.id==='seller').stage,'ativo');assert.equal(f.state.sellerActivationErrors.has('conversation'),false);
  }
});

test('an expired current session ends, but late 401 responses cannot terminate a new account or changed role',async()=>{
  for(const change of ['same','account','role']){
    const f=fixture(),patch=deferred();f.handler(async(request,normal)=>request.method==='PATCH'?await patch.promise:normal(request));const operation=f.api.activateSeller('conversation');await until(()=>f.requests.some(request=>request.method==='PATCH'));
    const oldSet=f.state.sellerActivations;
    if(change!=='same'){const user=change==='account'?f.bob:{...f.alice,role:'admin'},data=f.bootstrap(user);data.users=[user];f.api.setBootstrap(data);assert.notEqual(f.state.sellerActivations,oldSet);f.state.sellerActivations.add('new-request');f.state.sellerActivationErrors.set('new-conversation','New session error');}
    patch.resolve({status:401,data:{error:{code:'AUTH_REQUIRED',message:'Sessão expirada'}}});await operation;
    if(change==='same'){assert.equal(f.state.user,null);assert.match(f.nodes.get('authRoot').innerHTML,/Sua sessão expirou/);}
    else{assert.equal(f.state.user.id,change==='account'?'bob':'alice');assert.equal(f.state.user.role,change==='account'?'manager':'admin');assert.equal(f.state.sellerActivations.has('new-request'),true);assert.equal(f.state.sellerActivationErrors.get('new-conversation'),'New session error');assert.equal(f.state.sellerActivationErrors.has('conversation'),false);}
  }
});

test('a late failure cannot contaminate another conversation or an attendance transferred away from the manager',async()=>{
  for(const change of ['conversation','transfer']){
    const f=fixture(),patch=deferred();f.handler(async(request,normal)=>request.method==='PATCH'?await patch.promise:normal(request));const operation=f.api.activateSeller('conversation');await until(()=>f.requests.some(request=>request.method==='PATCH'));
    if(change==='conversation')f.state.activeConversation='active-conversation';
    else{const data=f.bootstrap();data.conversations.find(item=>item.id==='conversation').assigneeId='bob';f.api.setBootstrap(data);assert.equal(f.state.activeConversation,null);}
    patch.resolve({status:503,data:{error:{code:'UNAVAILABLE',message:'Falha antiga da conversa anterior'}}});await operation;
    assert.equal(f.state.sellerActivations.size,0);assert.equal(f.state.sellerActivationErrors.size,0);assert.equal(f.state.contacts.find(item=>item.id==='seller').stage,'lead');assert.equal(f.state.operations.metricsByManager[0].activationsRecorded,0);assert.equal(f.state.drafts.get('conversation'),'Mensagem ainda não enviada');assert.doesNotMatch(f.selectors.get('.seller-action-bar').innerHTML,/Falha antiga/);
    if(change==='conversation'){assert.equal(f.state.activeConversation,'active-conversation');assert.match(f.selectors.get('.seller-action-bar').innerHTML,/Seller ativo/);}
  }
});

test('a pre-existing bootstrap cannot replace the required authoritative refresh after successful activation',async()=>{
  const f=fixture(),olderSnapshot=deferred(),oldData=f.bootstrap();let count=0;
  f.handler(async(request,normal)=>request.url==='/api/bootstrap' && ++count===1?await olderSnapshot.promise:normal(request));
  const oldRefresh=f.api.refresh({quiet:true});await until(()=>f.state.refreshing);const operation=f.api.activateSeller('conversation');await until(()=>f.requests.some(request=>request.method==='PATCH'));
  assert.equal(f.state.contacts.find(item=>item.id==='seller').stage,'lead');olderSnapshot.resolve({data:oldData});await oldRefresh;await operation;
  assert.equal(f.requests.filter(request=>request.url==='/api/bootstrap').length,2);assert.equal(f.state.contacts.find(item=>item.id==='seller').stage,'ativo');assert.equal(f.state.operations.metricsByManager[0].activationsRecorded,1);assert.equal(f.state.sellerActivations.size,0);
});

test('busy and confirmed rendering preserves composer, media node, playback, drafts and message scroll',async()=>{
  const f=fixture(),patch=deferred();f.strict(true);f.player.paused=false;const view=f.nodes.get('view'),cv=f.nodes.get('cv'),composer=f.composer,msgs=f.msgs,node=f.messageNode;
  f.handler(async(request,normal)=>request.method==='PATCH'?await patch.promise.then(()=>normal(request)):normal(request));f.api.renderView();
  const operation=f.api.activateSeller('conversation');await until(()=>f.state.sellerActivations.has('seller'));f.api.renderView();assert.match(f.selectors.get('.seller-action-bar').innerHTML,/disabled|Aguarde|Marcando/i);
  patch.resolve();await operation;f.api.renderView();
  assert.equal(f.nodes.get('view'),view);assert.equal(f.nodes.get('cv'),cv);assert.equal(f.nodes.get('messageText'),composer);assert.equal(f.nodes.get('msgs'),msgs);assert.equal(f.messageNode,node);assert.equal(f.player.currentTime,27.25);assert.equal(f.player.paused,false);assert.equal(f.mediaReplacements,0);assert.equal(f.protectedReplacements,0);assert.equal(msgs.scrollTop,120);
  assert.equal(composer.value,'Mensagem ainda não enviada');assert.equal(f.state.drafts.get('conversation'),'Mensagem ainda não enviada');assert.equal(f.state.noteDrafts.get('conversation'),'Anotação ainda não salva');assert.match(f.selectors.get('.seller-action-bar').innerHTML,/Seller ativo/);assert.doesNotMatch(f.selectors.get('.seller-action-bar').innerHTML,/data-activate-seller=/);
});
