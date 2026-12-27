import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../pwa.js',import.meta.url),'utf8');
const OLD='a'.repeat(64),NEXT='b'.repeat(64);

function fixture({loaded=OLD,version=OLD,safe=true,online=true,mode='ok',workerMode='ok',workerState='waiting',updateMode='ok'}={}) {
  const nodes=new Map(),windowEvents=new Map(),documentEvents=new Map(),workerEvents=new Map(),timers=new Map();
  const requests=[],registrations=[],workerMessages=[],errors=[],storage=[];let clock=0,sequence=0,reloads=0,grants=0,prompts=0,updates=0,onUpdate=null;
  const add=(map,name,fn)=>{if(!map.has(name))map.set(name,[]);map.get(name).push(fn);};
  class Element {
    constructor(tag='div'){this.tagName=tag.toUpperCase();this.hidden=false;this.children=[];this.classList={contains:()=>false,toggle(){}};}
    set id(value){this._id=value;nodes.set(value,this);}get id(){return this._id;}
    set innerHTML(value){this._html=value;for(const [,id] of value.matchAll(/id="([^"]+)"/g)){const element=new Element();element.id=id;}}
    get innerHTML(){return this._html||'';}
    setAttribute(){} querySelector(){return null;} append(...children){for(const child of children){child.parentNode=this;this.children.push(child);}}
    addEventListener(name,fn){if(!this.events)this.events=new Map();add(this.events,name,fn);}
  }
  const document={head:new Element(),body:new Element(),readyState:'loading',hidden:false,
    querySelector:selector=>selector==='meta[name="crm-app-version"]'?{content:loaded}:null,
    getElementById:id=>nodes.get(id)||null,createElement:tag=>new Element(tag),addEventListener:(name,fn)=>add(documentEvents,name,fn)};
  function worker(state){const events=new Map();return{state,events,postMessage:value=>workerMessages.push(value),addEventListener:(name,fn)=>add(events,name,fn),removeEventListener(name,fn){events.set(name,(events.get(name)||[]).filter(item=>item!==fn));},change(next){this.state=next;for(const fn of [...events.get('statechange')||[]])fn();}};}
  const registrationEvents=new Map(),waiting=worker('installed');
  const registration={active:workerState==='active'?worker('activated'):null,waiting:workerState==='waiting'?waiting:null,installing:workerState==='installing'?worker('installing'):null,
    addEventListener:(name,fn)=>add(registrationEvents,name,fn),removeEventListener(name,fn){registrationEvents.set(name,(registrationEvents.get(name)||[]).filter(item=>item!==fn));},
    async update(){updates++;if(updateMode==='reject')throw new Error('OFFLINE_FIXTURE');if(updateMode==='hang')return new Promise(()=>{});if(onUpdate)await onUpdate();}};
  let existingRegistration=registration;
  const serviceWorker={controller:{},addEventListener:(name,fn)=>add(workerEvents,name,fn),getRegistration:async()=>existingRegistration,
    register(url,options){registrations.push({url,options});existingRegistration=registration;return workerMode==='hang'?new Promise(()=>{}):Promise.resolve(registration);}};
  const navigator={serviceWorker,onLine:online,userAgent:'Fixture browser',platform:'Fixture',maxTouchPoints:0};
  const window={isSecureContext:true,location:{reload(){reloads++;}},matchMedia:()=>({matches:false,addEventListener(){}}),addEventListener:(name,fn)=>add(windowEvents,name,fn),
    confirm(){assert.fail('Automatic updates must not request manual confirmation');},alert(){assert.fail('No automatic dialog is expected');},CrmCanApplyUpdate:()=>safe};
  const schedule=(fn,ms,interval=false)=>{const id=++sequence;timers.set(id,{fn,at:clock+ms,ms,interval});return id;};
  const fetch=async(url,options)=>{
    requests.push({url,options});
    if(mode==='error')throw new TypeError('OFFLINE_FIXTURE');
    if(mode==='hang')return new Promise(()=>{});
    return{ok:mode!=='http',status:mode==='http'?503:200,headers:{get:()=> 'application/json'},json:()=>mode==='json-hang'?new Promise(()=>{}):Promise.resolve({version:mode==='invalid'?'invalid':version})};
  };
  class ClockDate extends Date {static now(){return clock;}}
  vm.runInNewContext(source,{window,navigator,document,fetch,URL,Promise,Date:ClockDate,
    Notification:{requestPermission(){grants++;assert.fail('Push permission requires a user gesture');}},
    localStorage:{setItem(...args){storage.push(args);}},sessionStorage:{setItem(...args){storage.push(args);}},
    setTimeout:(fn,ms)=>schedule(fn,ms),clearTimeout:id=>timers.delete(id),setInterval:(fn,ms)=>schedule(fn,ms,true),clearInterval:id=>timers.delete(id)},{filename:'pwa.js'});
  assert.equal(typeof window.CrmPwaCheckUpdate,'function');assert.equal(typeof window.CrmPwaTryApplyUpdate,'function');
  const flush=async()=>{for(let i=0;i<30;i++)await Promise.resolve();};
  async function emit(map,name){for(const fn of map.get(name)||[])await fn({preventDefault(){},target:{closest:()=>null}});await flush();}
  async function advance(ms){
    const end=clock+ms;let steps=0;
    for(;;){const next=[...timers.entries()].filter(([,v])=>v.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!next)break;
      assert.ok(++steps<1000,'Timer loop must remain bounded');const[id,entry]=next;clock=entry.at;
      if(entry.interval)entry.at+=entry.ms;else timers.delete(id);
      const result=entry.fn();if(result?.catch)result.catch(error=>errors.push(error));await flush();
    }
    clock=end;await flush();assert.equal(errors.length,0);
  }
  return{window,navigator,document,nodes,requests,registrations,registration,registrationEvents,workerMessages,storage,flush,advance,worker,
    check:()=>window.CrmPwaCheckUpdate(),tryApply:()=>window.CrmPwaTryApplyUpdate(),
    emitDocument:name=>emit(documentEvents,name),emitWindow:name=>emit(windowEvents,name),emitWorker:name=>emit(workerEvents,name),
    async offerInstall(){for(const fn of windowEvents.get('beforeinstallprompt')||[])await fn({preventDefault(){},async prompt(){prompts++;},userChoice:Promise.resolve({outcome:'accepted'})});await flush();},
    setSafe:value=>{safe=value;},setVersion:value=>{version=value;},setMode:value=>{mode=value;},
    setUpdateMode:value=>{updateMode=value;},setUpdate:fn=>{onUpdate=fn;},clearRegistration(){existingRegistration=null;},
    updateFound(){for(const fn of [...registrationEvents.get('updatefound')||[]])fn();},get updates(){return updates;},
    get reloads(){return reloads;},get grants(){return grants;},get prompts(){return prompts;}};
}

test('a matching release has no update button, confirmation, forced installation or controller-change reload',async()=>{
  const f=fixture();await f.emitWindow('load');await f.offerInstall();await f.emitWorker('controllerchange');await f.advance(31000);
  assert.equal(f.reloads,0);assert.equal(f.nodes.has('pwa-update'),false);assert.equal(f.nodes.has('pwa-update-dialog'),false);
  assert.equal(f.grants,0);assert.equal(f.prompts,0);assert.deepEqual(f.storage,[]);
  for(const call of f.requests){assert.equal(call.url,'/api/version');assert.equal(call.options.cache,'no-store');}
  for(const call of f.registrations){assert.equal(call.url,'/sw.js');assert.equal(call.options.scope,'/');assert.equal(call.options.updateViaCache,'none');}
});

test('a changed release automatically reloads idle work once and a fresh matching page never loops',async()=>{
  const f=fixture();await f.check();f.setVersion(NEXT);const result=await f.check();
  assert.equal(result.pending,true);assert.equal(result.checked,true);assert.equal(f.reloads,1);
  f.tryApply();await f.emitWorker('controllerchange');await f.advance(61000);assert.equal(f.reloads,1);
  const fresh=fixture({loaded:NEXT,version:NEXT});await fresh.check();await fresh.emitWorker('controllerchange');await fresh.advance(31000);assert.equal(fresh.reloads,0);
});

test('a pending release waits for work, visibility and connectivity, then resumes from a normal input event',async()=>{
  const f=fixture({version:NEXT,safe:false});assert.equal((await f.check()).pending,true);assert.equal(f.reloads,0);
  f.setSafe(true);f.document.hidden=true;f.tryApply();assert.equal(f.reloads,0);
  f.document.hidden=false;f.navigator.onLine=false;f.tryApply();assert.equal(f.reloads,0);
  f.navigator.onLine=true;await f.emitDocument('input');await f.advance(201);assert.equal(f.reloads,1);
});

test('an absent or throwing application guard cannot discard unknown work',async()=>{
  const f=fixture({version:NEXT});delete f.window.CrmCanApplyUpdate;await f.check();assert.equal(f.reloads,0);
  f.window.CrmCanApplyUpdate=()=>{throw new Error('Guard not ready');};f.tryApply();assert.equal(f.reloads,0);
  f.window.CrmCanApplyUpdate=()=>true;await f.emitDocument('pause');await f.advance(201);assert.equal(f.reloads,1);
});

test('offline, failed and invalid version checks preserve the page and recover without a request storm',async()=>{
  const f=fixture({online:false,version:NEXT});assert.equal((await f.check()).checked,false);assert.equal(f.requests.length,0);
  f.navigator.onLine=true;
  for(const mode of ['error','http','invalid']){f.setMode(mode);assert.equal((await f.check()).checked,false);assert.equal(f.reloads,0);}
  await f.advance(10000);assert.equal(f.requests.length,3);
  f.setMode('ok');await f.check();assert.equal(f.reloads,1);assert.equal(f.grants,0);
});

test('hung network, response body and worker preparation are bounded and do not permanently block updates',async()=>{
  for(const mode of ['hang','json-hang']){
    const f=fixture({mode,version:NEXT}),pending=f.check();await f.flush();await f.advance(5001);
    assert.equal((await pending).checked,false);assert.equal(f.reloads,0);
    f.setMode('ok');await f.check();assert.equal(f.reloads,1);
  }
  const f=fixture({workerMode:'hang',version:NEXT}),pending=f.check();await f.flush();await f.advance(4001);
  assert.equal((await pending).checked,true);assert.equal(f.reloads,1);f.tryApply();assert.equal(f.reloads,1);
});

test('a transient same-version worker update failure retries after cooldown and reuses the registration',async()=>{
  const f=fixture({workerState:'none',updateMode:'reject'});
  assert.equal((await f.check()).checked,true);assert.equal(f.updates,1);assert.equal(f.registrations.length,1);
  for(let index=0;index<5;index++)await f.check();
  assert.equal(f.updates,1,'focus or explicit checks cannot create a retry storm');
  f.setUpdateMode('ok');f.registration.active=f.worker('activated');
  await f.advance(5001);assert.equal((await f.check()).checked,true);
  assert.equal(f.updates,2);assert.equal(f.registrations.length,1);
  await f.check();await f.advance(61000);
  assert.equal(f.updates,2);assert.equal(f.registrations.length,1);assert.equal(f.reloads,0);assert.equal(f.grants,0);
  assert.equal(f.registrationEvents.get('updatefound').length,1,'the registration has one permanent lifecycle observer');
});

test('a late redundant installation invalidates preparation even while the previous worker remains active',async()=>{
  const f=fixture({workerState:'active',safe:false,version:NEXT});
  const installer=f.worker('installing');
  f.setUpdate(()=>{f.registration.installing=installer;f.updateFound();});
  assert.equal((await f.check()).pending,true);assert.equal(f.updates,1);assert.equal(f.reloads,0);
  installer.change('redundant');f.registration.installing=null;
  await f.check();assert.equal(f.updates,1);
  const recovered=f.worker('activated');
  f.setUpdate(()=>{f.registration.active=recovered;});
  await f.advance(5001);await f.check();assert.equal(f.updates,2);assert.equal(f.registrations.length,1);
  assert.equal(f.reloads,0,'worker recovery cannot bypass dirty-work protection');
  f.setSafe(true);await f.emitDocument('input');await f.advance(201);assert.equal(f.reloads,1);
  await f.check();await f.emitWorker('controllerchange');await f.advance(201);assert.equal(f.reloads,1);
});

test('initial installation waits for a worker and a stalled installation recovers without a manual reload',async()=>{
  const f=fixture({workerState:'installing'}),installer=f.registration.installing;
  const pending=f.check();await f.flush();await f.advance(2501);
  assert.equal((await pending).checked,true);assert.equal(f.updates,1);assert.equal(f.reloads,0);
  await f.check();assert.equal(f.updates,1);
  f.registration.active=f.worker('activated');f.registration.installing=null;installer.change('activated');
  await f.advance(5001);await f.check();
  assert.equal(f.updates,2);assert.equal(f.registrations.length,1);assert.equal(f.reloads,0);
  assert.equal((installer.events.get('statechange')||[]).length,1,'bounded wait listeners are removed after timeout');
});

test('a first worker installed after update resolution becomes ready within the bounded wait',async()=>{
  const f=fixture({workerState:'none'}),installer=f.worker('installing');
  f.setUpdate(()=>{f.registration.installing=installer;f.updateFound();});
  const pending=f.check();await f.flush();await f.advance(1000);
  f.registration.active=f.worker('activated');f.registration.installing=null;installer.change('activated');
  assert.equal((await pending).checked,true);await f.check();
  assert.equal(f.updates,1);assert.equal(f.registrations.length,1);assert.equal(f.reloads,0);
  assert.equal((installer.events.get('statechange')||[]).length,1,'only the permanent state listener remains');
});

test('persistent update errors use bounded backoff and re-register only when the browser removed the registration',async()=>{
  const f=fixture({workerState:'none',updateMode:'reject'});
  await f.check();
  for(let seconds=0;seconds<80;seconds++){await f.advance(1000);await f.check();}
  assert.ok(f.updates<=6,`unexpected update attempts: ${f.updates}`);assert.equal(f.registrations.length,1);assert.equal(f.reloads,0);
  f.setUpdateMode('ok');f.clearRegistration();f.registration.active=f.worker('activated');
  await f.advance(61000);await f.check();
  assert.equal(f.registrations.length,2);assert.equal(f.reloads,0);assert.equal(f.grants,0);assert.equal(f.prompts,0);
});
