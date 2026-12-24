import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../pwa.js',import.meta.url),'utf8');
const OLD='a'.repeat(64),NEXT='b'.repeat(64);

function fixture({loaded=OLD,version=OLD,safe=true,online=true,mode='ok',workerMode='ok'}={}) {
  const nodes=new Map(),windowEvents=new Map(),documentEvents=new Map(),workerEvents=new Map(),timers=new Map();
  const requests=[],registrations=[],workerMessages=[],errors=[],storage=[];let clock=0,sequence=0,reloads=0,grants=0,prompts=0;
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
  const waiting={state:'installed',postMessage:value=>workerMessages.push(value)};
  const registration={waiting,addEventListener(){},update:async()=>{}};
  const serviceWorker={controller:{},addEventListener:(name,fn)=>add(workerEvents,name,fn),register(url,options){registrations.push({url,options});return workerMode==='hang'?new Promise(()=>{}):Promise.resolve(registration);}};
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
  vm.runInNewContext(source,{window,navigator,document,fetch,URL,Promise,Date,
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
  return{window,navigator,document,nodes,requests,registrations,workerMessages,storage,flush,advance,
    check:()=>window.CrmPwaCheckUpdate(),tryApply:()=>window.CrmPwaTryApplyUpdate(),
    emitDocument:name=>emit(documentEvents,name),emitWindow:name=>emit(windowEvents,name),emitWorker:name=>emit(workerEvents,name),
    async offerInstall(){for(const fn of windowEvents.get('beforeinstallprompt')||[])await fn({preventDefault(){},async prompt(){prompts++;},userChoice:Promise.resolve({outcome:'accepted'})});await flush();},
    setSafe:value=>{safe=value;},setVersion:value=>{version=value;},setMode:value=>{mode=value;},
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
