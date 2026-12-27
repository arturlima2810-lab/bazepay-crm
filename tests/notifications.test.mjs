import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';

const source=readFileSync(new URL('../notifications.js',import.meta.url),'utf8');
const publicKey=Buffer.concat([Buffer.from([4]),Buffer.alloc(64,1)]).toString('base64url');
const tick=()=>new Promise(resolve=>setTimeout(resolve,3));
async function until(check) {for(let i=0;i<80;i++){if(check())return;await tick();}assert.fail('UI state did not settle');}
function deferred(){let resolve;const promise=new Promise(r=>{resolve=r;});return{promise,resolve};}

function fixture({supported=true,ios=false,installed=false,permission='default',enabled=true,existing=false,bound=false,oldWorker=false,staleRegistration=false,controllerOnly=false,neverActivates=false,registerWithoutWaiting=false,autoEngine=false,engineWait=null,engineActivates=true,consent,browser={},missingApis=[]}={}) {
  const nodes=new Map(),storage=new Map(),calls=[],listeners=new Map();
  let nativePermission=permission,serverUser='A',serverOwner=bound?'A':null,serverEndpoint=null,subCount=0,reloads=0;
  const classList=()=>({add(){},remove(){},toggle(){}});
  class Element {
    constructor(tag='div'){this.tagName=tag.toUpperCase();this.dataset={};this.hidden=false;this.disabled=false;this.textContent='';this.open=false;this.events=new Map();this.classList=classList();}
    set id(value){this._id=value;nodes.set(value,this);}get id(){return this._id;}
    setAttribute(name,value){if(name==='id')this.id=value;}
    set innerHTML(value){this._html=value;for(const match of value.matchAll(/<([a-z]+)\b([^>]*)>/gi)){const id=/\bid="([^"]+)"/.exec(match[2])?.[1];if(!id)continue;const el=new Element(match[1]);el.id=id;el.hidden=/\bhidden\b/.test(match[2]);el.disabled=/\bdisabled\b/.test(match[2]);const action=/\bdata-push-action="([^"]+)"/.exec(match[2])?.[1];if(action)el.dataset.pushAction=action;}}
    get innerHTML(){return this._html || '';}
    append(...children){this.children=(this.children || []).concat(children);}
    addEventListener(name,fn){if(!this.events.has(name))this.events.set(name,[]);this.events.get(name).push(fn);}
    showModal(){this.open=true;}
    close(){this.open=false;for(const fn of this.events.get('close') || [])fn({target:this});}
    closest(selector){return selector==='[data-push-action]' && this.dataset.pushAction?this:null;}
  }
  const body=new Element('body');
  const document={body,hidden:false,createElement:tag=>new Element(tag),getElementById:id=>nodes.get(id),querySelector:selector=>selector==='#scrim.open'?null:nodes.get(selector.slice(1)),addEventListener(){}};
  for(const id of ['menu','meBtn']){const el=new Element();el.id=id;}
  const serviceEvents=new Map();
  const serviceWorker={
    controller:{},
    async getRegistration(){return currentRegistration;},
    async register(url,options){calls.push('register');assert.equal(url,'/sw.js');assert.equal(options.scope,'/');assert.equal(options.updateViaCache,'none');return registerWithoutWaiting?{...currentRegistration,waiting:null}:currentRegistration;},
    addEventListener(name,fn){if(!serviceEvents.has(name))serviceEvents.set(name,new Set());serviceEvents.get(name).add(fn);},
    removeEventListener(name,fn){serviceEvents.get(name)?.delete(fn);}
  };
  const emit=(name,data={})=>{for(const fn of serviceEvents.get(name) || [])fn({data});};
  const worker=capable=>({postMessage(message,ports){if(message.type==='GET_PUSH_CAPABILITIES' && capable)ports[0].postMessage({type:'PUSH_CAPABILITIES',push:true,version:2});}});
  function subscription(label){
    const sub={endpoint:`https://push.example.test/${label}`,expirationTime:null,unsubscribed:0,toJSON(){return{endpoint:this.endpoint,expirationTime:null,keys:{p256dh:'fixture-public-key',auth:'fixture-auth'}};},async unsubscribe(){calls.push('unsubscribe:'+label);this.unsubscribed++;if(reg.current===this)reg.current=null;return true;}};
    return sub;
  }
  const reg={active:worker(!oldWorker),waiting:null,installing:null,current:null,async update(){calls.push('update');},pushManager:{async getSubscription(){return reg.current;},async subscribe(options){calls.push('subscribe');assert.equal(options.userVisibleOnly,true);assert.equal(options.applicationServerKey.length,65);const sub=subscription('created-'+(++subCount));reg.current=sub;return sub;}}};
  let currentRegistration=reg;
  serviceWorker.controller=reg.active;
  if(existing){reg.current=subscription('existing');if(bound)serverEndpoint=reg.current.endpoint;}
  if(oldWorker) reg.waiting={postMessage(message){assert.equal(message.type,'APPLY_UPDATE');calls.push('apply-update');if(neverActivates)reg.waiting=null;else if(controllerOnly){serviceWorker.controller=worker(true);reg.waiting=null;}else if(staleRegistration)currentRegistration={...reg,active:worker(true),waiting:null};else{reg.active=worker(true);serviceWorker.controller=reg.active;reg.waiting=null;}emit('controllerchange');}};
  class MessageChannel {
    constructor(){this.port1={onmessage:null,close(){}};this.port2={close(){},postMessage:data=>queueMicrotask(()=>this.port1.onmessage?.({data}))};}
  }
  const Notification={get permission(){return nativePermission;},requestPermission(){calls.push('request-permission');return Promise.resolve(consent?.promise || 'granted').then(value=>{nativePermission=value;return value;});}};
  const window={isSecureContext:browser.secureContext??true,matchMedia:()=>({matches:browser.displayStandalone??installed}),Notification,PushManager:class{},MessageChannel,location:{reload(){calls.push('reload');reloads++;}},confirm(){calls.push('confirm-reopen');return false;},addEventListener(name,fn){listeners.set(name,fn);},unsentDraft:{text:'draft stays in memory'}};
  if(autoEngine){
    window.CrmPwaCheckUpdate=async()=>{calls.push('auto-check');if(engineWait)await engineWait;if(engineActivates){currentRegistration={...reg,active:worker(true),waiting:null};serviceWorker.controller=currentRegistration.active;emit('controllerchange');}return{version:'f'.repeat(64),pending:!engineActivates,checked:true};};
    window.CrmPwaTryApplyUpdate=()=>calls.push('auto-try-apply');
  }
  if(!supported){delete window.PushManager;delete window.Notification;}
  const navigator={userAgent:browser.userAgent??(ios?'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)':'Synthetic desktop browser'),platform:browser.platform??(ios?'iPhone':'Linux'),maxTouchPoints:browser.maxTouchPoints??(ios?5:0),standalone:browser.navigatorStandalone??installed,serviceWorker};
  for(const name of missingApis) {if(name==='serviceWorker')delete navigator.serviceWorker;else delete window[name];}
  const fetches=[];
  async function fetch(url,options){
    const body=options.body?JSON.parse(options.body):null;fetches.push({url,method:options.method,body});calls.push('fetch:'+url);
    let data;
    if(url==='/api/push/config')data={enabled,publicKey:enabled?publicKey:null};
    else if(url==='/api/push/status')data={subscribed:serverOwner===serverUser && body.subscription?.endpoint===serverEndpoint};
    else if(url==='/api/push/subscriptions'){serverOwner=serverUser;serverEndpoint=body.subscription.endpoint;data={subscribed:true,deviceId:body.deviceId};}
    else if(url==='/api/push/unsubscribe'){if(serverOwner===serverUser){serverOwner=null;serverEndpoint=null;}data={subscribed:false};}
    else if(url==='/api/push/test'){assert.equal(serverOwner,serverUser,'the simulated authenticated account must own this inscription');assert.equal(serverEndpoint,reg.current?.endpoint,'the simulated browser inscription must be bound before a test');data={queued:true};}
    else throw new Error('Unexpected URL '+url);
    return{ok:true,status:200,async json(){return data;}};
  }
  vm.runInNewContext(source,{window,document,navigator,Notification,PushManager:window.PushManager,MessageChannel,localStorage:{getItem:key=>storage.get(key) || null,setItem:(key,value)=>storage.set(key,String(value))},crypto:{randomUUID},fetch,atob,Uint8Array,Promise,setTimeout:(fn,ms)=>setTimeout(fn,Math.min(ms,8)),clearTimeout,queueMicrotask},{filename:'notifications.js'});
  const api=window.CrmNotifications;
  const click=id=>{const target=nodes.get(id);assert.ok(target,'button '+id);for(const fn of nodes.get('pushPanel').events.get('click') || [])fn({target,clientX:0,clientY:0});};
  return{api,nodes,storage,calls,fetches,reg,subscription,window,navigator,emit,click,addWaitingUpdate(){const fresh={...reg,waiting:null};fresh.waiting={postMessage(message){assert.equal(message.type,'APPLY_UPDATE');calls.push('apply-update');fresh.active=worker(true);fresh.waiting=null;serviceWorker.controller=fresh.active;calls.push('controllerchange');emit('controllerchange');}};currentRegistration=fresh;},bind(user,sub){serverOwner=user;serverEndpoint=sub.endpoint;},get binding(){return{userId:serverOwner,endpoint:serverEndpoint};},get reloads(){return reloads;},async login(user='A'){serverUser=user;await api.setSession(user);},async open(){await api.open();}};
}

// These profiles drive the real UI module in Node VM, not Chrome/WebKit or OS APIs.
const androidBrowser={userAgent:'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',platform:'Linux armv8l',maxTouchPoints:5,navigatorStandalone:false,displayStandalone:false};
const iphoneSafari={userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1',platform:'iPhone',maxTouchPoints:5,navigatorStandalone:false,displayStandalone:false};
const ipadDesktop={userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15',platform:'MacIntel',maxTouchPoints:5,navigatorStandalone:false,displayStandalone:false};

test('simulated browser matrix: supported Android and installed Apple profiles complete gesture, binding and fake test without OS delivery claims',async t=>{
  const cases=[['Android browser',androidBrowser],['Android standalone',{...androidBrowser,displayStandalone:true}],['iPhone navigator.standalone',{...iphoneSafari,navigatorStandalone:true}],['iPhone display-mode standalone',{...iphoneSafari,displayStandalone:true}],['iPad desktop UA with touch and navigator.standalone',{...ipadDesktop,navigatorStandalone:true}],['iPad desktop UA with touch and display-mode standalone',{...ipadDesktop,displayStandalone:true}]];
  for(const [name,browser]of cases)await t.test(`simulated browser: ${name}`,async()=>{
    const consent=deferred(),f=fixture({browser,consent}),account='manager-'+name;
    await f.login(account);await f.open();
    assert.equal(f.nodes.get('pushEnable').hidden,false);assert.equal(f.nodes.get('pushTest').hidden,true);
    assert.equal(f.calls.includes('request-permission'),false);assert.equal(f.calls.includes('subscribe'),false);assert.equal(f.binding.userId,null);
    const offset=f.calls.length;f.click('pushEnable');
    assert.equal(f.calls[offset],'request-permission','the permission request starts inside the explicit click');
    assert.equal(f.calls.includes('subscribe'),false,'consent must resolve before subscription');
    consent.resolve('granted');await until(()=>f.nodes.get('pushDeviceStatus').textContent==='Ativadas nesta conta');
    assert.equal(f.calls.filter(call=>call==='request-permission').length,1);assert.equal(f.calls.filter(call=>call==='subscribe').length,1);
    const bind=f.fetches.filter(request=>request.url==='/api/push/subscriptions');
    assert.equal(bind.length,1);assert.equal(bind[0].body.deviceId,f.api.getDeviceId());assert.equal(bind[0].body.subscription.endpoint,f.reg.current.endpoint);
    assert.equal(f.binding.userId,account);assert.equal(f.binding.endpoint,f.reg.current.endpoint);assert.equal(f.fetches.some(request=>request.url==='/api/push/test'),false);
    f.click('pushTest');await until(()=>f.nodes.get('pushNotice').textContent.startsWith('Teste aceito'));
    const tests=f.fetches.filter(request=>request.url==='/api/push/test');assert.equal(tests.length,1);assert.equal(tests[0].body.deviceId,f.api.getDeviceId());
    assert.match(f.nodes.get('pushNotice').textContent,/Confira no sistema se a notificação apareceu/);assert.doesNotMatch(f.nodes.get('pushNotice').textContent,/entregue|recebida|exibida com sucesso/i);
    await f.api.setSession(null);
  });
});

test('simulated browser matrix: uninstalled Apple, missing APIs, denied permission and insecure contexts cannot activate or send a fake test',async t=>{
  const cases=[['iPhone Safari uninstalled',{browser:iphoneSafari}],['iPad desktop UA uninstalled',{browser:ipadDesktop}],['Android without Notification',{browser:androidBrowser,missingApis:['Notification']}],['Android without PushManager',{browser:androidBrowser,missingApis:['PushManager']}],['Android without serviceWorker',{browser:androidBrowser,missingApis:['serviceWorker']}],['Android insecure context',{browser:{...androidBrowser,secureContext:false}}],['Android permission denied',{browser:androidBrowser,permission:'denied'}],['iPhone installed permission denied',{browser:{...iphoneSafari,navigatorStandalone:true},permission:'denied'}]];
  for(const [name,options]of cases)await t.test(`simulated browser: ${name}`,async()=>{
    const f=fixture(options);await f.login('manager-blocked');await f.open();f.click('pushEnable');f.click('pushTest');
    assert.equal(f.nodes.get('pushEnable').hidden,true);assert.equal(f.nodes.get('pushTest').hidden,true);
    assert.equal(f.calls.includes('request-permission'),false);assert.equal(f.calls.includes('subscribe'),false);assert.equal(f.binding.userId,null);
    assert.equal(f.fetches.some(request=>['/api/push/subscriptions','/api/push/test'].includes(request.url)),false);
    if(name.includes('uninstalled'))assert.match(f.nodes.get('pushEnvironment').textContent,/Tela de Início/);
  });
});

test('permission is requested synchronously only after the explicit enable click',async()=>{
  const consent=deferred(),f=fixture({consent});await f.login();await f.open();
  assert.equal(f.calls.includes('request-permission'),false);
  assert.equal(f.nodes.get('pushEnable').hidden,false);
  const offset=f.calls.length;f.click('pushEnable');
  assert.equal(f.calls[offset],'request-permission');
  assert.equal(f.calls.includes('subscribe'),false);
  consent.resolve('granted');
  await until(()=>f.nodes.get('pushDeviceStatus').textContent==='Ativadas nesta conta');
  assert.equal(f.fetches.filter(r=>r.url==='/api/push/subscriptions').length,1);
  assert.equal(f.fetches.filter(r=>r.url==='/api/push/test').length,0);
  assert.deepEqual([...f.storage.keys()],['bzcrm.pushDeviceId']);
  assert.match([...f.storage.values()][0],/^[0-9a-f-]{36}$/);
});

test('unsupported, uninstalled iOS, and denied permission never open a permission popup',async t=>{
  for(const options of [{supported:false},{ios:true,installed:false},{permission:'denied'}]) await t.test(JSON.stringify(options),async()=>{
    const f=fixture(options);await f.login();await f.open();f.click('pushEnable');
    assert.equal(f.calls.includes('request-permission'),false);
    assert.equal(f.calls.includes('subscribe'),false);
    assert.equal(f.nodes.get('pushEnable').hidden,true);
    if(options.ios)assert.match(f.nodes.get('pushEnvironment').textContent,/Tela de Início/);
    if(options.permission==='denied')assert.match(f.nodes.get('pushEnvironment').textContent,/configurações/);
  });
});

test('configuration and granted permission alone do not mean notifications are active',async()=>{
  const f=fixture({permission:'granted'});await f.login();await f.open();
  assert.equal(f.nodes.get('pushDeviceStatus').textContent,'Desativadas nesta conta');
  assert.equal(f.nodes.get('pushTest').hidden,true);f.click('pushTest');
  assert.equal(f.fetches.filter(r=>r.url==='/api/push/test').length,0);
});

test('an inscription belonging to another account is removed before any new activation',async()=>{
  const f=fixture({permission:'granted',existing:true,bound:false}),old=f.reg.current;
  await f.login();await f.open();
  assert.equal(old.unsubscribed,1);assert.equal(f.reg.current,null);
  assert.equal(f.calls.includes('subscribe'),false);
  assert.equal(f.nodes.get('pushTest').hidden,true);
});

test('the test action targets only this registered device and reports acceptance honestly',async()=>{
  const f=fixture({permission:'granted',existing:true,bound:true});await f.login();await f.open();
  assert.equal(f.nodes.get('pushTest').hidden,false);f.click('pushTest');
  await until(()=>f.nodes.get('pushNotice').textContent.startsWith('Teste aceito'));
  const requests=f.fetches.filter(r=>r.url==='/api/push/test');assert.equal(requests.length,1);
  assert.deepEqual(Object.keys(requests[0].body),['deviceId']);
  assert.equal(requests[0].body.deviceId,f.api.getDeviceId());
  assert.match(f.nodes.get('pushNotice').textContent,/Confira no sistema/);
});

test('late logout cleanup cannot unsubscribe a new session inscription',async()=>{
  const f=fixture({permission:'granted',existing:true,bound:true});await f.login();
  const pause=deferred(),normal=f.reg.pushManager.getSubscription;
  let first=true;
  f.reg.pushManager.getSubscription=async()=>{if(first){first=false;return pause.promise;}return normal();};
  const cleanup=f.api.setSession(null);
  const newer=f.subscription('new-session');f.reg.current=newer;
  f.bind('B',newer);
  const next=f.login('B');
  pause.resolve(newer);await cleanup;await next;
  assert.equal(f.calls.filter(c=>c==='unsubscribe:new-session').length,0);
  assert.equal(newer.unsubscribed,0);
  assert.equal(f.calls.includes('subscribe'),false);
});

test('disable removes this browser and server binding without pretending permission was revoked',async()=>{
  const f=fixture({permission:'granted',existing:true,bound:true}),sub=f.reg.current;
  await f.login();await f.open();f.click('pushDisable');
  await until(()=>f.nodes.get('pushNotice').textContent.startsWith('Notificações desativadas'));
  assert.equal(sub.unsubscribed,1);
  assert.equal(f.fetches.filter(r=>r.url==='/api/push/unsubscribe').length,1);
  assert.equal(f.nodes.get('pushPermission').textContent,'Permitida pelo navegador');
  assert.equal(f.nodes.get('pushTest').hidden,true);
});

test('preparing a waiting push worker preserves the page and never requests permission',async()=>{
  const f=fixture({oldWorker:true});await f.login();await f.open();
  assert.equal(f.nodes.get('pushPrepare').hidden,false);
  const draft=f.window.unsentDraft;f.click('pushPrepare');
  await until(()=>f.nodes.get('pushWorkerStatus').textContent==='Pronto para notificações');
  assert.ok(f.calls.includes('apply-update'));assert.equal(f.calls.includes('request-permission'),false);
  assert.equal(f.reloads,0);assert.equal(f.window.unsentDraft,draft);
  assert.equal(f.nodes.get('pushEnable').hidden,false);
});

test('a browser subscription change only checks status and never renews permission or subscribes',async()=>{
  const f=fixture({permission:'granted',existing:true,bound:true});await f.login();await f.open();
  f.reg.current=null;f.emit('message',{type:'PUSH_SUBSCRIPTION_CHANGED'});
  await until(()=>f.nodes.get('pushDeviceStatus').textContent==='Desativadas nesta conta');
  assert.equal(f.calls.includes('request-permission'),false);
  assert.equal(f.calls.includes('subscribe'),false);
  assert.equal(f.nodes.get('pushTest').hidden,true);
});

test('prepare re-queries registration after activation when the old wrapper still exposes worker v1',async()=>{
  const f=fixture({oldWorker:true,staleRegistration:true});await f.login();await f.open();
  const oldActive=f.reg.active,draft=f.window.unsentDraft;
  f.click('pushPrepare');
  await until(()=>f.nodes.get('pushWorkerStatus').textContent==='Pronto para notificações');
  assert.equal(f.reg.active,oldActive,'the fixture keeps the original registration wrapper stale');
  assert.equal(f.nodes.get('pushEnable').hidden,false);
  assert.equal(f.calls.filter(c=>c==='apply-update').length,1);
  assert.equal(f.calls.includes('request-permission'),false);
  assert.equal(f.calls.includes('subscribe'),false);
  assert.equal(f.reloads,0);assert.equal(f.window.unsentDraft,draft);
});

test('prepare accepts the new page controller when the registration active wrapper remains stale',async()=>{
  const f=fixture({oldWorker:true,controllerOnly:true});await f.login();await f.open();
  const old=f.reg.active;f.click('pushPrepare');
  await until(()=>f.nodes.get('pushWorkerStatus').textContent==='Pronto para notificações');
  assert.equal(f.reg.active,old);assert.equal(f.nodes.get('pushEnable').hidden,false);
  assert.equal(f.calls.includes('request-permission'),false);assert.equal(f.reloads,0);
});

test('unconfirmed preparation waits automatically without reload buttons, confirmation or lost drafts',async()=>{
  const f=fixture({oldWorker:true,neverActivates:true});await f.login();await f.open();
  const draft=f.window.unsentDraft;f.click('pushPrepare');
  await until(()=>f.nodes.get('pushWorkerStatus').textContent==='Aguardando atualização automática');
  assert.equal(f.nodes.get('pushPrepare').hidden,true);assert.equal(f.nodes.get('pushEnable').hidden,true);
  assert.equal(f.nodes.has('pushReopen'),false);assert.equal(f.nodes.has('pushReopenConfirm'),false);
  assert.equal(f.reloads,0);assert.equal(f.calls.includes('confirm-reopen'),false);assert.equal(f.window.unsentDraft,draft);
  assert.equal(f.calls.includes('request-permission'),false);assert.equal(f.calls.includes('subscribe'),false);
  assert.match(f.nodes.get('pushNotice').textContent,/automática/);assert.doesNotMatch(source,/location\.reload|reopenConfirmed|data-push-action="reopen/);
});

test('an existing waiting V2 is applied before register can hide it in another wrapper',async()=>{
  const f=fixture({oldWorker:true,registerWithoutWaiting:true});await f.login();await f.open();
  f.click('pushPrepare');
  await until(()=>f.nodes.get('pushWorkerStatus').textContent==='Pronto para notificações');
  assert.equal(f.calls.filter(c=>c==='apply-update').length,1);
  assert.equal(f.calls.includes('register'),false);
  assert.equal(f.calls.includes('request-permission'),false);
  assert.equal(f.reloads,0);
});

test('without waiting, prepare awaits update and observes an installation that starts after the promise resolves',async()=>{
  const f=fixture({oldWorker:true});await f.login();await f.open();f.reg.waiting=null;
  const updates=new Set();
  f.reg.addEventListener=(name,fn)=>{if(name==='updatefound')updates.add(fn);};
  f.reg.removeEventListener=(name,fn)=>{if(name==='updatefound')updates.delete(fn);};
  f.reg.update=async()=>{
    f.calls.push('update');
    setTimeout(()=>{
      const states=new Set();
      const next={state:'installing',addEventListener(name,fn){if(name==='statechange')states.add(fn);},removeEventListener(name,fn){if(name==='statechange')states.delete(fn);},postMessage(message,ports){if(message.type==='GET_PUSH_CAPABILITIES')ports[0].postMessage({type:'PUSH_CAPABILITIES',push:true,version:2});else if(message.type==='APPLY_UPDATE'){f.calls.push('apply-update');next.state='activated';f.reg.active=next;f.reg.waiting=null;f.emit('controllerchange');}}};
      f.reg.installing=next;for(const listener of updates)listener();
      setTimeout(()=>{next.state='installed';f.reg.waiting=next;f.reg.installing=null;for(const listener of states)listener();},1);
    },1);
  };
  f.click('pushPrepare');
  await until(()=>f.nodes.get('pushWorkerStatus').textContent==='Pronto para notificações');
  assert.ok(f.calls.indexOf('register')>=0);
  assert.ok(f.calls.indexOf('update')>f.calls.indexOf('register'));
  assert.ok(f.calls.indexOf('apply-update')>f.calls.indexOf('update'));
  assert.equal(f.calls.includes('request-permission'),false);
  assert.equal(f.reloads,0);
});


test('the automatic PWA engine prepares a fresh versioned registration without a competing base registration or permission',async()=>{
  const f=fixture({oldWorker:true,autoEngine:true});await f.login();await f.open();
  await until(()=>f.nodes.get('pushWorkerStatus').textContent==='Pronto para notificações');
  assert.equal(f.nodes.get('pushPrepare').hidden,true);assert.equal(f.nodes.get('pushEnable').hidden,false);
  assert.ok(f.calls.includes('auto-check'));assert.ok(f.calls.includes('auto-try-apply'));
  assert.equal(f.calls.includes('register'),false);assert.equal(f.calls.includes('update'),false);assert.equal(f.calls.includes('apply-update'),false);
  assert.equal(f.calls.includes('request-permission'),false);assert.equal(f.calls.includes('subscribe'),false);assert.equal(f.reloads,0);
  f.click('pushEnable');await until(()=>f.nodes.get('pushDeviceStatus').textContent==='Ativadas nesta conta');
  assert.equal(f.calls.filter(value=>value==='request-permission').length,1);
});

test('a controller change during automatic preparation queues a fresh inspection and keeps reloading under the PWA guard',async()=>{
  const pending=deferred(),f=fixture({oldWorker:true,autoEngine:true,engineWait:pending.promise});
  await f.login();await f.open();await until(()=>f.calls.includes('auto-check'));
  const inspections=f.fetches.filter(value=>value.url==='/api/push/config').length;
  pending.resolve();await until(()=>f.nodes.get('pushWorkerStatus').textContent==='Pronto para notificações');
  await until(()=>f.fetches.filter(value=>value.url==='/api/push/config').length>inspections);
  assert.equal(f.calls.includes('register'),false);assert.equal(f.calls.includes('request-permission'),false);assert.equal(f.reloads,0);
  const applyChecks=f.calls.filter(value=>value==='auto-try-apply').length;
  f.nodes.get('pushPanel').close();assert.equal(f.calls.filter(value=>value==='auto-try-apply').length,applyChecks+1);
});

test('an automatic update that is not ready remains an honest waiting state without permission or a manual update prompt',async()=>{
  const f=fixture({oldWorker:true,autoEngine:true,engineActivates:false});await f.login();await f.open();
  await until(()=>f.nodes.get('pushNotice').textContent.includes('A atualização do aplicativo é automática.'));
  assert.equal(f.nodes.get('pushWorkerStatus').textContent,'Aguardando atualização automática');
  assert.equal(f.nodes.get('pushPrepare').hidden,true);assert.equal(f.nodes.has('pushReopenNow'),false);
  assert.equal(f.calls.includes('register'),false);assert.equal(f.calls.includes('subscribe'),false);assert.equal(f.calls.includes('request-permission'),false);assert.equal(f.reloads,0);
});
