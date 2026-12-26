import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const initializer='if (adminInviteRequested) checkAdminInviteLink(); else if (setupRequested) checkSetupLink(); else checkSession();';
assert.ok(source.includes(initializer));
const testSource=source.replace(initializer,'window.pairingTest={state,connectModal,selectConnectionMethod,requestPairingCode,pollQr,copyPairingCode,closeModal,endSession};');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function deferred(){let resolve;const promise=new Promise(r=>{resolve=r;});return{promise,resolve};}

function fixture({connected=false,clipboard=true}={}) {
  const nodes=new Map(),requests=[],timers=new Map(),windowEvents=new Map(),documentEvents=new Map(),copies=[],storage=[];
  let document,sequence=0,clock=Date.parse('2026-12-24T12:00:00Z'),getStatus=null,pairingReply=null,connectReply=null;
  class Element {
    constructor(tag='div'){this.tagName=tag.toUpperCase();this.children=[];this.dataset={};this.attributes={};this.style={setProperty(){}};this.hidden=false;this.disabled=false;this.isConnected=true;this.tabIndex=0;this.value='';this.scrollTop=0;this.classList={add(){},remove(){},toggle(){},contains(){return false;}};}
    set id(id){this._id=id;nodes.set(id,this);}get id(){return this._id;}
    set innerHTML(html){
      for(const child of this.children)if(child.id && nodes.get(child.id)===child)nodes.delete(child.id);
      this._html=html;this.children=[];
      for(const match of html.matchAll(/<([a-z][a-z0-9]*)\b([^>]*)>/gi)){
        const attrs=match[2],id=/\bid="([^"]+)"/.exec(attrs)?.[1],method=/\bdata-pairing-method="([^"]+)"/.exec(attrs)?.[1];
        if(!id && !method)continue;
        const element=new Element(match[1]);if(id)element.id=id;if(method)element.dataset.pairingMethod=method;
        element.hidden=/\bhidden\b/.test(attrs);element.disabled=/\bdisabled\b/.test(attrs);element.value=/\bvalue="([^"]*)"/.exec(attrs)?.[1] || '';
        this.children.push(element);
      }
    }
    get innerHTML(){return this._html || '';}
    setAttribute(name,value){this.attributes[name]=value;}
    querySelector(selector){if(selector==='[name="phone"]')return nodes.get('pairingPhone');if(selector==='span')return this.span ||= new Element('span');return null;}
    querySelectorAll(selector){if(this.id==='connectionMethods' && selector==='button')return nodes.get('sheet').children.filter(child=>child.dataset.pairingMethod);return this.children;}
    matches(selector){if(selector===':disabled')return this.disabled;return /input|select|textarea/.test(selector) && ['INPUT','SELECT','TEXTAREA'].includes(this.tagName);}
    closest(){return null;}focus(){document.activeElement=this;}getClientRects(){return[{}];}contains(other){return this===other || this.children.includes(other);}
  }
  const body=new Element('body');
  document={body,documentElement:new Element('html'),activeElement:body,hidden:false,getElementById:id=>nodes.get(id) || null,querySelector:()=>null,querySelectorAll:()=>[],addEventListener:(name,fn)=>{if(!documentEvents.has(name))documentEvents.set(name,[]);documentEvents.get(name).push(fn);}};
  for(const id of ['app','authRoot','view','nav','bn','nums','menu','meBtn','accountLabel','scrim','sheet','title','sub','connection','syncBanner','syncError','toast']){const element=new Element();element.id=id;}
  const location={hostname:'crm.example.test',origin:'https://crm.example.test',pathname:'/',hash:'',search:''};
  const window={location,history:{replaceState(){},back(){}},matchMedia:()=>({matches:true}),addEventListener:(name,fn)=>{if(!windowEvents.has(name))windowEvents.set(name,[]);windowEvents.get(name).push(fn);}};
  const user={id:'manager-fixture',name:'Gerente de teste',email:'fixture@example.test',role:'manager',active:true,approvalStatus:'approved'};
  const channel={id:'channel-fixture',name:'Canal de teste',managerId:user.id,status:connected?'connected':'disconnected',configured:connected};
  let snapshot=connected?{status:'connected'}:{status:'qr',qrDataUrl:'data:image/png;base64,RklYVFVSRQ=='};
  async function fetch(url,options={}){
    const request={url,method:options.method || 'GET',body:options.body?JSON.parse(options.body):null};requests.push(request);
    let reply;
    if(url.endsWith('/pairing-code'))reply=pairingReply?await pairingReply(request):{data:snapshot};
    else if(url.endsWith('/connect'))reply=connectReply?await connectReply(request):{data:{status:'connecting'}};
    else if(url.endsWith('/status'))reply=getStatus?await getStatus(request):{data:snapshot};
    else if(url==='/api/bootstrap')reply={data:{user,users:[user],channels:[channel],contacts:[],conversations:[],tasks:[],activity:[]}};
    else throw new Error('Unexpected fixture request '+url);
    const status=reply.status || 200;return{ok:status<400,status,headers:{get:()=> 'application/json'},async json(){return reply.data;}};
  }
  class FixtureDate extends Date {constructor(...args){super(...(args.length?args:[clock]));}static now(){return clock;}}
  const schedule=(fn,ms)=>{const id=++sequence;timers.set(id,{fn,at:clock+ms});return id;};
  vm.runInNewContext(testSource,{window,document,navigator:{clipboard:clipboard?{async writeText(code){copies.push(code);}}:undefined},fetch,HTMLElement:Element,HTMLFormElement:Element,URL,URLSearchParams,Intl,Date:FixtureDate,Object,setTimeout:schedule,clearTimeout:id=>timers.delete(id),setInterval:()=>1,requestAnimationFrame:()=>1,localStorage:{setItem(...args){storage.push(args);}},sessionStorage:{setItem(...args){storage.push(args);}},console:{log(){assert.fail('No pairing data may be logged');},error(){assert.fail('No pairing data may be logged');}}},{filename:'app.js'});
  const api=window.pairingTest;api.state.user=user;api.state.users=[user];api.state.channels=[channel];
  const flush=async()=>{for(let i=0;i<8;i++)await tick();};
  async function advance(ms){const end=clock+ms;let count=0;for(;;){const next=[...timers.entries()].filter(([,timer])=>timer.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!next)break;assert.ok(++count<100,'Bounded local timers');const[id,timer]=next;timers.delete(id);clock=timer.at;const result=timer.fn();if(result?.catch)result.catch(error=>assert.fail(error.message));await flush();}clock=end;await flush();}
  const pairing=(overrides={})=>({status:'pairing',pairingMethod:'number',pairingCode:'AB12CD34',pairingExpiresAt:new Date(clock+60000).toISOString(),...overrides});
  return{api,nodes,requests,copies,storage,channel,document,window,timers,pairing,flush,advance,
    status(value){snapshot=value;},statusHandler(fn){getStatus=fn;},pairHandler(fn){pairingReply=fn;},connectHandler(fn){connectReply=fn;},
    async open(){await api.connectModal(channel.id);},async number(){await api.selectConnectionMethod('number');},
    async submit(phone='+55 (11) 99999-9999'){nodes.get('pairingPhone').value=phone;await api.requestPairingCode(nodes.get('pairingForm'));},
    async emitWindow(name){for(const fn of windowEvents.get(name) || [])fn();await flush();},
    async emitDocument(name){for(const fn of documentEvents.get(name) || [])fn();await flush();}
  };
}

test('QR remains the default and selecting number never requests a code or stores it',async()=>{
  const f=fixture();await f.open();
  assert.equal(f.requests.filter(r=>r.url.endsWith('/connect')).length,1);assert.match(f.nodes.get('qrContent').innerHTML,/connection-qr/);assert.equal(f.nodes.get('pairingForm').hidden,true);
  await f.number();assert.equal(f.nodes.get('pairingForm').hidden,false);assert.doesNotMatch(f.nodes.get('qrContent').innerHTML,/<img/);
  assert.equal(f.requests.some(r=>r.url.endsWith('/pairing-code')),false);assert.deepEqual(f.storage,[]);assert.deepEqual(f.copies,[]);
  assert.match(f.nodes.get('connectionInstructions').innerHTML,/não chega por SMS|Não chega por SMS/i);assert.match(f.nodes.get('connectionInstructions').innerHTML,/alternar entre o CRM e o WhatsApp/);
});

test('explicit generation shows an eight-character code, preserves the phone during polls, and copies only on request',async()=>{
  const f=fixture();await f.open();await f.number();const result=f.pairing();f.status(result);f.pairHandler(()=>({data:result}));
  await f.submit();assert.match(f.nodes.get('qrContent').innerHTML,/AB12-CD34/);assert.equal(f.api.state.modal.pairingCode,'AB12CD34');
  assert.deepEqual(f.requests.find(r=>r.url.endsWith('/pairing-code')).body,{phone:'+55 (11) 99999-9999'});assert.deepEqual(f.copies,[]);
  const input=f.nodes.get('pairingPhone'),codeNode=f.nodes.get('pairingCode');input.value='+55 11 98888-8888';await f.api.pollQr(f.channel.id);
  assert.equal(f.nodes.get('pairingPhone'),input);assert.equal(input.value,'+55 11 98888-8888');assert.equal(f.nodes.get('pairingCode'),codeNode);assert.match(f.nodes.get('qrContent').innerHTML,/Código disponível até/);
  await f.api.copyPairingCode();assert.deepEqual(f.copies,['AB12CD34']);assert.deepEqual(f.storage,[]);
  assert.equal(Object.hasOwn(f.channel,'pairingCode'),false);assert.equal(f.window.location.hash,'');assert.equal(f.requests.some(r=>r.url.includes('AB12')),false);
});

test('invalid phone stays local; backend failures remain visible and allow explicit retry',async()=>{
  const f=fixture();await f.open();await f.number();
  for(const phone of ['11999','+00 123456789','not-a-number'])await f.submit(phone);
  assert.equal(f.requests.some(r=>r.url.endsWith('/pairing-code')),false);assert.match(f.nodes.get('qrError').textContent,/DDI e DDD/);
  f.pairHandler(()=>({status:429,data:{error:{code:'PAIRING_BUSY',message:'Aguarde antes de gerar outro código.'}}}));await f.submit();
  assert.match(f.nodes.get('qrError').textContent,/Aguarde/);assert.equal(f.nodes.get('pairingSubmit').disabled,false);assert.equal(f.nodes.get('pairingPhone').value,'+55 (11) 99999-9999');
  const result=f.pairing();f.status(result);f.pairHandler(()=>({data:result}));await f.submit();assert.match(f.nodes.get('qrContent').innerHTML,/AB12-CD34/);
});

test('expired or malformed codes are hidden and expiration clears a visible code even when status hangs',async()=>{
  const f=fixture();await f.open();await f.number();
  for(const result of [f.pairing({pairingCode:'<script>'}),f.pairing({pairingExpiresAt:'invalid'}),f.pairing({pairingExpiresAt:'2000-01-01T00:00:00Z'})]){
    f.pairHandler(()=>({data:result}));await f.submit();assert.equal(f.api.state.modal.pairingCode,null);assert.doesNotMatch(f.nodes.get('qrContent').innerHTML,/pairing-code|<script>/);assert.match(f.nodes.get('qrContent').innerHTML,/expirou ou não está disponível/);
  }
  const result=f.pairing({pairingExpiresAt:new Date(Date.parse('2026-12-24T12:00:00Z')+4000).toISOString()});
  f.pairHandler(()=>({data:result}));await f.submit();assert.match(f.nodes.get('qrContent').innerHTML,/AB12-CD34/);
  f.statusHandler(()=>new Promise(()=>{}));await f.advance(4001);assert.equal(f.api.state.modal.pairingCode,null);assert.match(f.nodes.get('qrContent').innerHTML,/O código expirou/);
  await f.api.copyPairingCode();assert.deepEqual(f.copies,[]);
});

test('method switches erase previous credentials and ignore an in-flight status from the previous method',async()=>{
  const f=fixture();await f.open();await f.number();const result=f.pairing();f.status(result);f.pairHandler(()=>({data:result}));await f.submit();
  const late=deferred();f.statusHandler(()=>late.promise);const polling=f.api.pollQr(f.channel.id);await tick();
  f.statusHandler(()=>({data:{status:'qr',qrDataUrl:'data:image/png;base64,RklYVFVSRQ=='}}));await f.api.selectConnectionMethod('qr');
  late.resolve({data:result});await polling;
  assert.equal(f.api.state.modal.method,'qr');assert.equal(f.api.state.modal.pairingCode,null);assert.match(f.nodes.get('qrContent').innerHTML,/connection-qr/);assert.doesNotMatch(f.nodes.get('qrContent').innerHTML,/AB12-CD34/);
});

test('connected sessions never reconnect and a pairing result can transition to connected without showing tokens',async()=>{
  const existing=fixture({connected:true});await existing.open();await existing.api.selectConnectionMethod('number');
  assert.equal(existing.requests.some(r=>r.method==='POST'),false);assert.equal(existing.nodes.get('connectionMethods').hidden,true);assert.match(existing.nodes.get('qrContent').innerHTML,/WhatsApp conectado/);
  const f=fixture();await f.open();await f.number();f.pairHandler(()=>({data:{status:'connected',pairingMethod:'number',pairingCode:'AB12CD34'}}));await f.submit();
  assert.match(f.nodes.get('qrContent').innerHTML,/WhatsApp conectado/);assert.doesNotMatch(f.nodes.get('qrContent').innerHTML,/AB12/);assert.equal(f.nodes.get('pairingForm').hidden,true);assert.equal(f.api.state.modal.pairingCode,null);
});

test('closing or logging out clears codes and late private responses cannot recreate the modal',async()=>{
  const f=fixture();await f.open();await f.number();const late=deferred();f.pairHandler(()=>late.promise);
  const pending=f.submit(),modal=f.api.state.modal;await tick();assert.equal(modal.requesting,true);
  f.api.closeModal();late.resolve({data:f.pairing()});await pending;
  assert.equal(f.api.state.modal,null);assert.equal(modal.pairingCode,null);assert.equal(f.nodes.get('sheet').innerHTML,'');assert.equal(f.timers.size,0);
  await f.open();await f.number();f.pairHandler(()=>({data:f.pairing()}));await f.submit();const current=f.api.state.modal;
  f.api.endSession();assert.equal(current.pairingCode,null);assert.equal(f.api.state.user,null);assert.equal(f.nodes.get('sheet').innerHTML,'');
});

test('returning from WhatsApp resumes status without requesting a new code and an expired session returns to login',async()=>{
  const f=fixture();await f.open();await f.number();const input=f.nodes.get('pairingPhone');input.value='+55 11 97777-7777';
  const count=f.requests.length;f.status({status:'connecting',pairingMethod:'number'});await f.emitWindow('focus');
  assert.ok(f.requests.length>count);assert.equal(f.requests.some(r=>r.url.endsWith('/pairing-code')),false);assert.equal(f.nodes.get('pairingPhone'),input);assert.equal(input.value,'+55 11 97777-7777');
  f.statusHandler(()=>({status:401,data:{error:{code:'UNAUTHORIZED',message:'Sessão expirada'}}}));await f.api.pollQr(f.channel.id);
  assert.equal(f.api.state.user,null);assert.equal(f.api.state.modal,null);assert.match(f.nodes.get('authRoot').innerHTML,/Entrar/);
});
