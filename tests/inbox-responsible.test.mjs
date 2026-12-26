import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const entry='if (adminInviteRequested) checkAdminInviteLink(); else if (setupRequested) checkSetupLink(); else checkSession();';
assert.ok(source.includes(entry));
const testSource=source.replace(entry,'window.inboxTest={state,inboxResponsibleUsers,resolveInboxResponsible,setInboxResponsible,inboxChannels,syncInboxSelection,openInboxChannel,renderInboxResponsible,filteredConversations,renderConversationList,renderChannelTabs,renderConversationHeader,renderInbox,renderShell,setBootstrap,selectConversation,loadMessages,markRead,endSession};');
const ids=rows=>Array.from(rows,row=>row.id).sort();
function deferred(){let resolve;const promise=new Promise(r=>{resolve=r;});return{promise,resolve};}

function fixture() {
  const nodes=new Map(),requests=[];let document,reply=null;
  class Element {
    constructor(){this.style={setProperty(){}};this.dataset={};this.isConnected=true;this.value='';this.classList={add(){},remove(){},toggle(){},contains(){return false;}};this.scrollTop=0;}
    set innerHTML(value){this._html=value;for(const [,id] of value.matchAll(/id="([^"]+)"/g))nodes.set(id,new Element());}get innerHTML(){return this._html || '';}
    setAttribute(){} querySelector(){return null;}querySelectorAll(){return [];}focus(){document.activeElement=this;}getClientRects(){return[{}];}contains(){return false;}matches(){return false;}
  }
  document={body:new Element(),documentElement:new Element(),hidden:false,addEventListener(){},getElementById:id=>nodes.get(id)||null};document.activeElement=document.body;
  for(const id of ['app','authRoot','view','nav','bn','nums','menu','meBtn','accountLabel','scrim','sheet','title','sub','connection','syncBanner','syncError'])nodes.set(id,new Element());
  const window={location:{hostname:'crm.example.test',pathname:'/',hash:'',search:''},history:{replaceState(){},back(){}},addEventListener(){},matchMedia:()=>({matches:false})};
  const fetch=async(url,options={})=>{requests.push({url,method:options.method || 'GET'});const data=reply?await reply(url):url.endsWith('/read')?{}:{messages:[],hasMore:false};return{ok:true,status:200,headers:{get:()=> 'application/json'},async json(){return data;}};};
  vm.runInNewContext(testSource,{window,document,fetch,URLSearchParams,URL,Intl,Date,setInterval:()=>1,setTimeout:()=>1,clearTimeout(){},requestAnimationFrame:()=>1},{filename:'app.js'});
  const api=window.inboxTest,state=api.state;
  const master={id:'master',name:'Master',role:'admin',active:true,approvalStatus:'approved'};
  const alice={id:'alice',name:'Alice <Equipe>',role:'manager',active:true,approvalStatus:'approved'};
  const bob={id:'bob',name:'Bob',role:'manager',active:true,approvalStatus:'approved'};
  state.user=master;state.users=[master,alice,bob,{id:'paused',name:'Pausado',role:'manager',active:false,approvalStatus:'approved'},{id:'pending',name:'Pendente',role:'manager',active:false,approvalStatus:'pending'}];
  state.channels=[{id:'alice-number',name:'Atendimento A',managerId:'alice',managerName:alice.name,displayPhone:'5511111111111',status:'connected'},{id:'bob-number',name:'Atendimento B',managerId:'bob',managerName:bob.name,displayPhone:'5522222222222',status:'connected'},{id:'master-number',name:'Atendimento Master',managerId:'master',managerName:'Master',displayPhone:'5533333333333',status:'connected'}];
  state.contacts=[{id:'a-contact',name:'Contato Alice',phone:'5544444444444',stage:'lead'},{id:'b-contact',name:'Contato Bob',phone:'5555555555555',stage:'lead'},{id:'transfer-contact',name:'Grupo transferido',chatType:'group'}];
  const conversation=(id,contactId,channelId,assigneeId)=>({id,contactId,channelId,assigneeId,unreadCount:2,lastMessageAt:'2026-12-24T12:00:00Z',lastMessage:{direction:'in',type:'text',text:id}});
  state.conversations=[conversation('a','a-contact','alice-number','alice'),conversation('b','b-contact','alice-number','bob'),conversation('transfer','transfer-contact','bob-number','alice')];
  const bootstrap=()=>({user:{...state.user},users:state.users.map(u=>({...u})),channels:state.channels.map(c=>({...c})),contacts:state.contacts.map(c=>({...c})),conversations:state.conversations.map(c=>({...c})),tasks:[],activity:[]});
  return{api,state,nodes,requests,master,alice,bob,bootstrap,reply(fn){reply=fn;}};
}

test('master starts with an explicit person choice and never opens a combined conversation list',()=>{
  const f=fixture();assert.equal(f.api.resolveInboxResponsible(),'');assert.deepEqual(ids(f.api.filteredConversations()),[]);assert.equal(f.api.renderChannelTabs(),'');
  const view=f.nodes.get('view');f.api.renderInbox(view);
  assert.match(view.innerHTML,/id="inboxResponsible"/);assert.match(view.innerHTML,/Escolha um responsável/);assert.doesNotMatch(view.innerHTML,/data-conversation="|Todos os responsáveis/);
  assert.equal(f.state.activeConversation,null);assert.match(f.api.renderConversationList(),/Selecione a pessoa acima/);
});

test('selection scopes direct and group conversations by assignee while channel labels retain the real owner',()=>{
  const f=fixture();f.api.setInboxResponsible('alice');assert.deepEqual(ids(f.api.filteredConversations()),['a','transfer']);assert.deepEqual(ids(f.api.inboxChannels()),['alice-number','bob-number']);
  const aliceList=f.api.renderConversationList();assert.match(aliceList,/Contato Alice|Grupo transferido/);assert.doesNotMatch(aliceList,/Contato Bob/);assert.match(aliceList,/Bob · 5522222222222/);
  f.api.setInboxResponsible('bob');assert.deepEqual(ids(f.api.filteredConversations()),['b']);
  const b=f.state.conversations.find(c=>c.id==='b'),header=f.api.renderConversationHeader(b),tabs=f.api.renderChannelTabs();
  assert.match(header,/Número: Alice &lt;Equipe&gt; · 5511111111111/);assert.match(tabs,/Alice &lt;Equipe&gt; · 5511111111111/);assert.doesNotMatch(tabs,/5533333333333/);
});

test('manager is forced to self even with a full synthetic master payload and another selected person',()=>{
  const f=fixture();f.state.user=f.alice;f.state.inboxResponsible='bob';assert.equal(f.api.resolveInboxResponsible(),'alice');assert.equal(f.api.setInboxResponsible('bob'),'alice');assert.deepEqual(ids(f.api.filteredConversations()),['a','transfer']);
  assert.deepEqual(ids(f.api.inboxResponsibleUsers()),['alice']);assert.doesNotMatch(f.api.renderInboxResponsible(),/<select/);
});

test('changing responsible clears the opened conversation and filters without displaying or destroying its drafts',()=>{
  const f=fixture();f.api.setInboxResponsible('alice');Object.assign(f.state,{view:'inbox',activeConversation:'a',showInfo:true,channelFilter:'alice-number',filter:'unread',query:'Alice'});
  f.state.messages.set('a',{messages:[{id:'private-a'}]});f.state.drafts.set('a','Ainda não enviado');f.api.setInboxResponsible('bob');
  assert.equal(f.state.activeConversation,null);assert.equal(f.state.showInfo,false);assert.equal(f.state.channelFilter,'all');assert.equal(f.state.filter,'all');assert.equal(f.state.query,'');
  assert.equal(f.state.drafts.get('a'),'Ainda não enviado');assert.equal(f.state.messages.has('a'),true);assert.doesNotMatch(f.api.renderConversationList(),/Contato Alice|private-a/);
});

test('bootstrap keeps selection across views, closes a transferred conversation, and preserves approved paused people',()=>{
  const f=fixture();f.api.setInboxResponsible('alice');f.state.view='dash';f.api.setBootstrap(f.bootstrap());assert.equal(f.state.inboxResponsible,'alice');
  f.state.view='inbox';f.state.activeConversation='a';const payload=f.bootstrap();payload.conversations.find(c=>c.id==='a').assigneeId='bob';f.api.setBootstrap(payload);
  assert.equal(f.state.activeConversation,null);assert.equal(f.state.inboxResponsible,'alice');assert.deepEqual(ids(f.api.filteredConversations()),['transfer']);
  f.api.setInboxResponsible('paused');assert.match(f.api.renderInboxResponsible(),/Pausado · Pausado/);f.api.setBootstrap(f.bootstrap());assert.equal(f.state.inboxResponsible,'paused');
  f.api.setInboxResponsible('pending');assert.equal(f.state.inboxResponsible,'');f.api.setInboxResponsible('alice');const removed=f.bootstrap();removed.users=removed.users.filter(u=>u.id!=='alice');f.api.setBootstrap(removed);assert.equal(f.state.inboxResponsible,'');assert.deepEqual(ids(f.api.filteredConversations()),[]);
});

test('channel filters preserve owner and assignee semantics while the sidebar only offers the Connections shortcut',()=>{
  const f=fixture();assert.equal(f.api.openInboxChannel('bob-number'),true);assert.equal(f.state.inboxResponsible,'bob');assert.equal(f.state.channelFilter,'bob-number');
  assert.equal(f.api.openInboxChannel('alice-number'),true);assert.equal(f.state.inboxResponsible,'bob');assert.equal(f.state.channelFilter,'alice-number');
  assert.equal(f.api.openInboxChannel('master-number'),false);f.api.renderShell();const sidebar=f.nodes.get('nums').innerHTML;assert.equal([...sidebar.matchAll(/data-view="conexoes"/g)].length,1);assert.doesNotMatch(sidebar,/data-channel=|Alice &lt;Equipe&gt;|5511111111111|5522222222222|5533333333333/);assert.equal(f.state.inboxResponsible,'bob');assert.equal(f.state.channelFilter,'alice-number');
});

test('message loading, read actions and stale conversation links cannot cross the chosen responsible',async()=>{
  const f=fixture();await f.api.loadMessages('a');await f.api.markRead('a');await f.api.selectConversation('a');assert.equal(f.requests.length,0);
  f.api.setInboxResponsible('alice');await f.api.loadMessages('b');await f.api.markRead('b');await f.api.selectConversation('b');assert.equal(f.requests.length,0);assert.equal(f.state.activeConversation,null);
  const late=deferred();f.reply(()=>late.promise);const pending=f.api.loadMessages('a');f.api.setInboxResponsible('bob');late.resolve({messages:[{id:'private-a',createdAt:'2026-12-24T12:00:00Z'}],hasMore:false});await pending;
  assert.equal(f.state.messages.has('a'),false);assert.equal(f.state.inboxResponsible,'bob');
});

test('scope changes preserve an independent pairing modal, and missing owner identity uses managerName without exposing users',()=>{
  const f=fixture();f.api.setInboxResponsible('alice');f.state.view='inbox';f.state.activeConversation='a';const modal={kind:'qr',channelId:'alice-number',pairingCode:'AB12CD34',generation:1};f.state.modal=modal;
  const data=f.bootstrap();data.conversations.find(c=>c.id==='a').assigneeId='bob';f.api.setBootstrap(data);assert.equal(f.state.activeConversation,null);assert.equal(f.state.modal,modal);assert.equal(modal.pairingCode,'AB12CD34');
  f.state.user=f.bob;f.state.users=[f.bob];f.state.modal=null;f.api.resolveInboxResponsible();const header=f.api.renderConversationHeader(f.state.conversations.find(c=>c.id==='b'));
  assert.match(header,/Alice &lt;Equipe&gt; · 5511111111111/);assert.doesNotMatch(header,/<Equipe>|undefined/);
  f.api.endSession();assert.equal(f.state.inboxResponsible,'');assert.equal(f.state.channelFilter,'all');
});
