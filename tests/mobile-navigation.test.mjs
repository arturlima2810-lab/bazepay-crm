import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const entry='if (adminInviteRequested) checkAdminInviteLink(); else if (setupRequested) checkSetupLink(); else checkSession();';
const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');assert.ok(app.includes(entry));
const source=app.replace(entry,'window.mobileTest={state,syncMobileClasses,pushChatHistory,leaveChat};');

function fixture(){
  const nodes=new Map(),events=new Map(),frames=[],pushes=[];let mobile=false,backCalls=0,document,viewWrites=0;
  class Element {
    constructor(){this.dataset={};this.attributes={};this.value='';this.generated=[];this.selectors=new Map();this.isConnected=true;this.scrollTop=0;this.scrollHeight=1000;this.clientHeight=300;this.style={setProperty(name,value){this[name]=value;}};const classes=new Set();this.classList={add(...names){names.forEach(name=>classes.add(name));},remove(...names){names.forEach(name=>classes.delete(name));},toggle(name,force){if(force===undefined)force=!classes.has(name);if(force)classes.add(name);else classes.delete(name);return force;},contains:name=>classes.has(name)};}
    set innerHTML(value){if(this===nodes.get('view'))viewWrites++;for(const [id,node] of this.generated)if(nodes.get(id)===node)nodes.delete(id);this.generated=[];this._html=value;for(const [,id] of value.matchAll(/id="([^"]+)"/g)){const node=new Element();nodes.set(id,node);this.generated.push([id,node]);}}get innerHTML(){return this._html || '';}
    querySelector(selector){if(!this.selectors.has(selector))this.selectors.set(selector,new Element());return this.selectors.get(selector);}querySelectorAll(){return[];}setAttribute(key,value){this.attributes[key]=value;}focus(){document.activeElement=this;}contains(){return false;}matches(){return false;}getClientRects(){return[{}];}scrollIntoView(){}
  }
  document={body:new Element(),documentElement:new Element(),activeElement:null,hidden:false,querySelector(){return null;},querySelectorAll(){return[];},getElementById:id=>nodes.get(id)||null,addEventListener(){}};document.activeElement=document.body;
  for(const id of ['app','authRoot','view','nav','bn','nums','numbersLabel','menu','meBtn','accountLabel','scrim','sheet','title','sub','connection','syncBanner','syncError','sidebarToggle','ib','cv','det','msgs','messageForm','messageText','inboxScope','conversationList','conversationSearch'])nodes.set(id,new Element());
  const window={location:{hostname:'crm.example.test',pathname:'/',hash:'',search:''},innerWidth:1200,innerHeight:800,visualViewport:{width:1200,height:800,scale:1,offsetTop:0,addEventListener(){}},history:{replaceState(){},pushState(state,title,url){pushes.push({state:{...state},title,url});},back(){backCalls++;}},matchMedia:()=>({matches:mobile}),addEventListener:(name,fn)=>{if(!events.has(name))events.set(name,[]);events.get(name).push(fn);}};
  vm.runInNewContext(source,{window,document,HTMLElement:Element,HTMLFormElement:Element,URLSearchParams,URL,Intl,Date,setInterval:()=>1,clearInterval(){},setTimeout:()=>1,clearTimeout(){},requestAnimationFrame:fn=>{frames.push(fn);return frames.length;},fetch:()=>assert.fail('Layout and Back must not perform an API request')},{filename:'app.js'});
  const api=window.mobileTest,state=api.state,user={id:'local-manager',name:'Gerente local',role:'manager',active:true,approvalStatus:'approved'};
  Object.assign(state,{user,users:[user],view:'inbox',inboxResponsible:user.id,activeConversation:'private-conversation',contacts:[{id:'contact',name:'Contato local',phone:'5511111111111',chatType:'direct',stage:'lead',tags:[]}],channels:[{id:'channel',managerId:user.id,name:'Canal local',status:'connected'}],conversations:[{id:'private-conversation',contactId:'contact',channelId:'channel',assigneeId:user.id,unreadCount:0,lastMessage:null}]});
  state.drafts.set('private-conversation','Mensagem ainda não enviada');state.noteDrafts.set('private-conversation','Nota ainda não salva');
  const player={currentTime:23.5,paused:false,volume:.35};nodes.set('local-player',player);nodes.get('msgs').scrollTop=145;nodes.get('ib').dataset.conversationId='private-conversation';nodes.get('view').generated=['ib','cv','det','msgs','messageForm','messageText','inboxScope','conversationList','conversationSearch','local-player'].map(id=>[id,nodes.get(id)]);
  const flush=()=>{while(frames.length)frames.shift()();};flush();
  return{api,state,window,document,nodes,player,pushes,get backCalls(){return backCalls;},get viewWrites(){return viewWrites;},resize(next,width=next?390:1200,height=next?844:800){mobile=next;Object.assign(window,{innerWidth:width,innerHeight:height});Object.assign(window.visualViewport,{width,height});for(const fn of events.get('resize') || [])fn();flush();},pop(){for(const fn of events.get('popstate') || [])fn();}};
}

test('a desktop chat gains one private-ID-free mobile Back marker on resize without remounting media or losing drafts',()=>{
  const f=fixture(),msgs=f.nodes.get('msgs');f.api.pushChatHistory();assert.equal(f.pushes.length,0);f.resize(true);
  assert.equal(f.document.body.classList.contains('crm-chat-open'),true);assert.equal(f.pushes.length,1);assert.deepEqual(f.pushes[0].state,{crmChat:true});assert.equal(f.pushes[0].url,undefined);assert.doesNotMatch(JSON.stringify(f.pushes),/private-conversation|local-manager/);
  for(let n=0;n<3;n++)f.api.syncMobileClasses();f.resize(false);f.resize(true);assert.equal(f.pushes.length,1);assert.equal(f.viewWrites,0);assert.equal(f.nodes.get('msgs'),msgs);assert.equal(f.nodes.get('local-player'),f.player);assert.equal(f.player.currentTime,23.5);assert.equal(f.player.paused,false);assert.equal(f.player.volume,.35);assert.equal(msgs.scrollTop,145);
  f.pop();assert.equal(f.state.activeConversation,null);assert.equal(f.state.user.id,'local-manager');assert.equal(f.state.view,'inbox');assert.equal(f.document.body.classList.contains('crm-chat-open'),false);assert.equal(f.backCalls,0);assert.equal(f.state.drafts.get('private-conversation'),'Mensagem ainda não enviada');assert.equal(f.state.noteDrafts.get('private-conversation'),'Nota ainda não salva');
});

test('a pending in-app Back followed by reopening creates only the replacement marker and the next native Back exits that chat',()=>{
  const f=fixture();f.resize(true);assert.equal(f.pushes.length,1);f.api.leaveChat();assert.equal(f.backCalls,1);assert.equal(f.state.activeConversation,null);
  f.state.activeConversation='private-conversation';f.api.pushChatHistory();f.api.syncMobileClasses();assert.equal(f.pushes.length,1);f.pop();assert.equal(f.pushes.length,2);assert.equal(f.state.activeConversation,'private-conversation');f.pop();assert.equal(f.state.activeConversation,null);assert.equal(f.backCalls,1);assert.equal(f.pushes.length,2);assert.equal(f.state.drafts.get('private-conversation'),'Mensagem ainda não enviada');
});

test('mobile synchronization does not create chat history for another view, a closed chat or an anonymous visitor',()=>{
  const f=fixture();f.state.view='dash';f.resize(true);assert.equal(f.pushes.length,0);f.state.view='inbox';f.state.activeConversation=null;f.api.syncMobileClasses();assert.equal(f.pushes.length,0);
  const user=f.state.user;f.state.user=null;f.state.activeConversation='private-conversation';f.api.syncMobileClasses();assert.equal(f.pushes.length,0);f.state.user=user;f.api.syncMobileClasses();assert.equal(f.pushes.length,1);f.api.syncMobileClasses();assert.equal(f.pushes.length,1);
});
