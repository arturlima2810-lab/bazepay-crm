import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const entry='if (adminInviteRequested) checkAdminInviteLink(); else if (setupRequested) checkSetupLink(); else checkSession();';
const source=readFileSync(new URL('../app.js',import.meta.url),'utf8').replace(entry,'window.networkTest={api,state,refresh,checkSession,startSession,setBootstrap,endSession,logoutLocally,submitLogin,pending:()=>mutatingRequests};');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const user=id=>({id,name:`Fixture ${id}`,email:`${id}@network.test`,role:'manager',active:true,approvalStatus:'approved'});
const bootstrap=account=>({user:account,users:[account],channels:[],contacts:[],conversations:[],tasks:[],activity:[]});
function fixture({storage=new Map(),brokenStorage=false}={}){
  const nodes=new Map(),requests=[],events=new Map(),timers=new Map(),writes=[];let clock=0,sequence=0;
  class Element{
    constructor(){this.dataset={};this.style={setProperty(){}};this.classList={add(){},remove(){},toggle(){}};this.innerHTML='';this.textContent='';this.value='';this.hidden=false;this.scrollTop=0;this.isConnected=true;}
    setAttribute(){}removeAttribute(){}focus(){}matches(){return false;}closest(){return null;}querySelector(){return null;}querySelectorAll(){return [];}getClientRects(){return[{}];}replaceChildren(){this.innerHTML='';}reset(){this.resetCalled=true;}
  }
  const node=id=>{if(!nodes.has(id))nodes.set(id,new Element());return nodes.get(id);};
  const document={hidden:false,body:new Element(),documentElement:new Element(),activeElement:null,getElementById:node,querySelector:()=>null,querySelectorAll:()=>[],addEventListener(){}};
  const localStorage={getItem(key){if(brokenStorage)throw Error('storage unavailable');return storage.get(key)||null;},setItem(key,value){if(brokenStorage)throw Error('storage unavailable');writes.push([key,value]);storage.set(key,value);},removeItem(key){if(brokenStorage)throw Error('storage unavailable');storage.delete(key);}};
  const window={location:{hostname:'crm.example.test',origin:'https://crm.example.test',pathname:'/',hash:'',search:''},history:{replaceState(){},pushState(){},back(){}},localStorage,matchMedia:()=>({matches:true}),innerWidth:390,innerHeight:844,addEventListener(type,fn){if(!events.has(type))events.set(type,[]);events.get(type).push(fn);},CrmNotifications:{getDeviceId:()=> 'fixture-device',setSession(){}}};
  const fetch=(url,options={})=>new Promise((resolve,reject)=>requests.push({url,options,resolve,reject}));
  const setTimer=(fn,delay)=>{const id=++sequence;timers.set(id,{fn,at:clock+delay});return id;},clearTimer=id=>timers.delete(id);
  vm.runInNewContext(source,{window,document,fetch,AbortController,HTMLElement:Element,HTMLFormElement:Element,URL,URLSearchParams,navigator:{},Intl,Date,setTimeout:setTimer,clearTimeout:clearTimer,setInterval:()=>1,requestAnimationFrame:()=>1},{filename:'app.js'});
  return{api:window.networkTest,window,document,nodes,requests,storage,writes,timers,
    reply(index,data={},status=200,json){requests[index].resolve({ok:status<400,status,headers:{get:()=> 'application/json'},json:json||(()=>Promise.resolve(data))});},
    async advance(milliseconds){clock+=milliseconds;for(let count=0;count<50;count++){const due=[...timers].find(([,timer])=>timer.at<=clock);if(!due)break;timers.delete(due[0]);due[1].fn();await tick();}await tick();},
    async emit(type,event={}){for(const fn of events.get(type)||[])await fn(event);await tick();},
    form(){const form=new Element(),password=new Element();password.value='fixture-password-only';form.querySelector=selector=>selector==='[name="password"]'?password:null;return{form,password,values:new Map([['email','b@network.test'],['password','fixture-password-only']])};}
  };
}

test('a hanging GET has one deadline and releases refresh without losing the current workspace or retrying the request',async()=>{
  const f=fixture();f.api.state.user=user('a');const pending=f.api.refresh({quiet:true});
  assert.equal(f.api.state.refreshing,true);assert.equal(f.requests.length,1);assert.equal(f.requests[0].options.signal.aborted,false);
  await f.advance(15000);await pending;
  assert.equal(f.api.state.refreshing,false);assert.equal(f.api.state.user.id,'a');assert.match(f.api.state.syncError,/demorou/);assert.equal(f.requests[0].options.signal.aborted,true);assert.equal(f.requests.length,1);assert.equal(f.timers.size,0);
});

test('mutating and upload deadlines report an uncertain result, retain drafts and UUIDs, and never retry automatically',async()=>{
  for(const[url,limit]of [['/api/conversations/chat/messages',45000],['/api/conversations/chat/media',90000]]){
    const f=fixture(),draft='Not yet confirmed',requestId='fixture-request-id';f.api.state.drafts.set('chat',draft);f.api.state.requests.set('chat',{text:draft,id:requestId});
    const pending=f.api.api(url,{method:'POST',body:{text:draft,clientRequestId:requestId}}),rejected=assert.rejects(pending,error=>error.code==='NETWORK_TIMEOUT'&&/confirmar|Confira/.test(error.message));
    assert.equal(f.api.pending(),1);await f.advance(limit-1);assert.equal(f.api.pending(),1);await f.advance(1);await rejected;
    assert.equal(f.api.pending(),0);assert.equal(f.api.state.drafts.get('chat'),draft);assert.equal(f.api.state.requests.get('chat').id,requestId);assert.equal(f.requests.length,1);assert.equal(f.requests[0].options.signal.aborted,true);assert.equal(f.timers.size,0);
    f.api.state.drafts.clear();assert.equal(f.window.CrmCanApplyUpdate(),true);
  }
  const f=fixture(),pending=f.api.api('/api/tasks',{method:'POST',body:{}}),rejected=assert.rejects(pending,error=>error.code==='NETWORK'&&/confirmar/.test(error.message));f.requests[0].reject(new Error('offline'));await rejected;assert.equal(f.requests.length,1);assert.equal(f.api.pending(),0);assert.equal(f.timers.size,0);
});

test('the same deadline covers a response whose JSON body never resolves and ignores its eventual late value',async()=>{
  const f=fixture();let jsonReply,applied=false;const pending=f.api.api('/api/tasks',{method:'POST',body:{}}).then(()=>{applied=true;});const rejected=assert.rejects(pending,error=>error.code==='NETWORK_TIMEOUT');
  f.reply(0,{},200,()=>new Promise(resolve=>{jsonReply=resolve;}));await tick();assert.equal(f.api.pending(),1);await f.advance(45000);await rejected;
  jsonReply({task:{id:'late'}});await tick();assert.equal(applied,false);assert.equal(f.api.pending(),0);assert.equal(f.requests.length,1);assert.equal(f.timers.size,0);
});

test('offline logout clears private data immediately, cancels old requests and leaves only a boolean fence across reloads',async()=>{
  const f=fixture();f.api.state.user=user('a');f.api.state.contacts=[{id:'private'}];f.api.state.drafts.set('chat','private draft');f.nodes.set('view',{...f.document.body,innerHTML:'PRIVATE WORKSPACE'});
  const previous=f.api.api('/api/fixture',{method:'POST',body:{}}),cancelled=assert.rejects(previous,error=>error.code==='CANCELLED');f.api.logoutLocally();
  assert.equal(f.api.state.user,null);assert.equal(f.api.state.contacts.length,0);assert.equal(f.api.state.drafts.size,0);assert.equal(f.nodes.get('view').innerHTML,'');assert.equal(f.requests[0].options.signal.aborted,true);assert.equal(f.requests[1].url,'/api/auth/logout');assert.deepEqual(f.writes,[['crm_signed_out','true']]);
  await cancelled;await f.advance(5000);assert.equal(f.api.pending(),0);assert.equal(f.storage.get('crm_signed_out'),'true');
  const reloaded=fixture({storage:f.storage});await reloaded.api.checkSession();assert.equal(reloaded.api.state.user,null);assert.deepEqual(reloaded.requests.map(request=>request.url),['/api/auth/logout']);assert.doesNotMatch(reloaded.nodes.get('authRoot').innerHTML,/PRIVATE WORKSPACE/);
  reloaded.reply(0,{});await tick();assert.equal(reloaded.api.state.user,null);assert.equal(reloaded.storage.get('crm_signed_out'),'true');
});

test('a stale session check cannot restore a logged-out account and an old refresh 401 cannot sign out a different bootstrap user',async()=>{
  const f=fixture();f.api.state.user=user('a');const checking=f.api.checkSession();f.api.logoutLocally();f.reply(0,{user:user('a')});await checking;await tick();assert.equal(f.api.state.user,null);assert.equal(f.requests.some(request=>request.url==='/api/bootstrap'),false);
  f.reply(1,{});await tick();
  const g=fixture();g.api.state.user=user('a');const refreshing=g.api.refresh({quiet:true});g.api.setBootstrap(bootstrap(user('b')));g.api.state.drafts.set('b-chat','keep B draft');g.reply(0,{error:{message:'stale unauthorized'}},401);await refreshing;
  assert.equal(g.api.state.user.id,'b');assert.equal(g.api.state.drafts.get('b-chat'),'keep B draft');
});

test('deliberate login waits for logout revocation before requesting a new cookie and prevents later automatic cleanup of the new session',async()=>{
  const f=fixture();f.api.state.user=user('a');f.api.logoutLocally();const{form,values}=f.form(),login=f.api.submitLogin(form,values);await tick();assert.deepEqual(f.requests.map(request=>request.url),['/api/auth/logout']);
  f.reply(0,{});await tick();assert.deepEqual(f.requests.map(request=>request.url),['/api/auth/logout','/api/auth/login']);assert.equal(f.storage.get('crm_signed_out'),'true');
  f.reply(1,{user:user('b')});await tick();assert.equal(f.requests[2].url,'/api/bootstrap');f.reply(2,bootstrap(user('b')));await login;
  assert.equal(f.api.state.user.id,'b');assert.equal(f.storage.has('crm_signed_out'),false);assert.equal(form.resetCalled,true);assert.equal(values.has('password'),false);await f.emit('online');await f.emit('focus');assert.equal(f.requests.length,3);assert.equal(f.timers.size,0);
});

test('failed revocation blocks a new login, retries only logout on reconnection, and storage failure never claims remote logout completion',async()=>{
  const f=fixture({brokenStorage:true});f.api.state.user=user('a');f.api.logoutLocally();assert.equal(f.api.state.user,null);assert.match(f.nodes.get('authRoot').innerHTML,/Reconecte para confirmar/);
  const{form,password,values}=f.form(),login=f.api.submitLogin(form,values),rejected=assert.rejects(login,error=>error.code==='LOGOUT_PENDING');await f.advance(5000);await rejected;assert.equal(password.value,'');assert.equal(f.requests.some(request=>request.url==='/api/auth/login'),false);
  await f.emit('online');assert.deepEqual(f.requests.map(request=>request.url),['/api/auth/logout','/api/auth/logout']);f.reply(1,{});await tick();assert.equal(f.api.state.user,null);await f.emit('focus');assert.equal(f.requests.length,2);
});

test('late cleanup cannot change a newer cross-tab session and a bootstrap deadline leaves no partial authenticated user',async()=>{
  const f=fixture();f.api.state.user=user('a');f.api.logoutLocally();await f.emit('storage',{key:'crm_signed_out',newValue:null});f.api.setBootstrap(bootstrap(user('b')));f.reply(0,{});await tick();assert.equal(f.api.state.user.id,'b');assert.equal(f.requests[0].options.signal.aborted,true);
  const g=fixture(),checking=g.api.checkSession();g.reply(0,{user:user('a')});await tick();assert.equal(g.requests[1].url,'/api/bootstrap');await g.advance(15000);await checking;assert.equal(g.api.state.user,null);assert.equal(g.nodes.get('app').hidden,true);assert.match(g.nodes.get('authRoot').innerHTML,/demorou/);assert.equal(g.api.pending(),0);assert.equal(g.timers.size,0);
});
