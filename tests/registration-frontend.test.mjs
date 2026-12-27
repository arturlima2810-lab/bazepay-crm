import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const testSource=source.replace('if (adminInviteRequested) checkAdminInviteLink(); else if (setupRequested) checkSetupLink(); else checkSession();','window.registrationTest={renderLogin,renderRegistration,submitRegistration,submitLogin,renderAccessRequests,renderTeam,approveUser,userOptions,managerOptions,runForm,checkSession,state};');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function until(check){for(let i=0;i<40;i++){if(check())return;await tick();}assert.fail('Form did not settle');}

function fixture({enabled=true,authenticated=false,registerError=null,loginPending=false,loginError=null,role='manager'}={}) {
  const nodes=new Map(),requests=[];
  let document;
  class Element {
    constructor(tag='div'){this.tagName=tag.toUpperCase();this.dataset={};this.style={setProperty(){}};this.hidden=false;this.disabled=false;this.scrollTop=0;this.isConnected=true;this.events=new Map();const classes=new Set();this.classList={add(...names){names.forEach(n=>classes.add(n));},remove(...names){names.forEach(n=>classes.delete(n));},contains:name=>classes.has(name),toggle(name,force){if(force===undefined)force=!classes.has(name);if(force)classes.add(name);else classes.delete(name);return force;}};}
    set id(value){this._id=value;nodes.set(value,this);}get id(){return this._id;}
    set innerHTML(value){this._html=value;for(const match of value.matchAll(/<([a-z][a-z0-9]*)\b([^>]*)>/gi)){const id=/\bid="([^"]+)"/.exec(match[2])?.[1];if(!id)continue;const element=new Element(match[1]);element.id=id;element.disabled=/\bdisabled\b/.test(match[2]);element.hidden=/\bhidden\b/.test(match[2]);}}
    get innerHTML(){return this._html || '';}
    setAttribute(name,value){if(name==='id')this.id=value;}
    querySelector(){return null;}
    querySelectorAll(){return [];}
    contains(other){return this===other;}
    focus(){document.activeElement=this;}
    append(...children){this.children=(this.children || []).concat(children);}
    reset(){this.resetCalled=true;}
    replaceChildren(){this.innerHTML='';}
    getClientRects(){return[{}];}
    addEventListener(name,fn){this.events.set(name,fn);}
  }
  const body=new Element('body');
  document={body,activeElement:body,hidden:false,documentElement:new Element('html'),getElementById:id=>nodes.get(id) || null,createElement:tag=>new Element(tag),addEventListener(){}};
  for(const id of ['app','authRoot','view','nav','bn','nums','menu','meBtn','accountLabel','scrim','sheet','title','sub','connection','syncBanner','syncError','toast']){const element=new Element();element.id=id;}
  const location={hostname:'crm.example.test',origin:'https://crm.example.test',pathname:'/cadastro',hash:'',search:''};
  const window={location,history:{replaceState(_state,_title,url){if(url)location.pathname=new URL(url,location.origin).pathname;},pushState(){},back(){}},matchMedia:()=>({matches:false}),addEventListener(){},innerHeight:844,innerWidth:390};
  const user={id:'manager-fixture',name:'Gerente de teste',email:'manager@example.test',role,active:true,approvalStatus:'approved'};
  const channel={id:'channel-fixture',name:'Canal do gerente',displayPhone:'',managerId:user.id,configured:false};
  const serverUsers=[user],serverChannels=[channel];
  async function fetch(url,options={}) {
    requests.push({url,method:options.method || 'GET',body:options.body?JSON.parse(options.body):null});
    let data,status=200;
    if(url==='/api/session')data={user:authenticated?user:null};
    else if(url==='/api/registration/status')data={enabled,approvalRequired:true};
    else if(url==='/api/auth/register'){if(registerError){status=registerError.status;data={error:{code:registerError.code,message:'Server error'}};}else{status=201;data={user:{...user,role:'manager',active:false,approvalStatus:'pending'},approvalRequired:true};}}
    else if(url==='/api/auth/login'){if(loginError){status=loginError.status;data={error:loginError};}else if(loginPending){status=403;data={error:{code:'ACCOUNT_PENDING',message:'Generic backend message'}};}else data={user};}
    else if(/^\/api\/users\/[^/]+\/approve$/.test(url)) {const target=serverUsers.find(u=>u.id===decodeURIComponent(url.split('/')[3]));if(!target)throw new Error('Unexpected approval target');Object.assign(target,{active:true,approvalStatus:'approved'});data={user:{...target}};}
    else if(url==='/api/bootstrap')data={user,users:serverUsers.map(u=>({...u})),channels:serverChannels,contacts:[],conversations:[],tasks:[],activity:[]};
    else throw new Error('Unexpected request '+url);
    return{ok:status<400,status,headers:{get:()=> 'application/json'},async json(){return data;}};
  }
  vm.runInNewContext(testSource,{window,document,HTMLElement:Element,HTMLFormElement:Element,navigator:{},fetch,URL,URLSearchParams,crypto:{randomUUID},setTimeout,clearTimeout,setInterval:()=>1,requestAnimationFrame:()=>1,Intl,Date},{filename:'app.js'});
  const api=window.registrationTest;
  const values=overrides=>new Map(Object.entries({name:'Novo gerente',email:'new@example.test',password:'fixture-password-only',confirmPassword:'fixture-password-only',displayPhone:'',...overrides}));
  return{api,nodes,requests,location,user,channel,serverUsers,serverChannels,values,async ready(){api.renderRegistration();await until(()=>enabled?nodes.get('registrationFields').disabled===false:nodes.get('registrationStatus').textContent?.includes('indisponível'));}};
}

test('the login includes the shareable manager signup route without exposing admin choices',()=>{
  const f=fixture();f.api.renderLogin();
  assert.match(f.nodes.get('authRoot').innerHTML,/href="\/cadastro"/);
  assert.match(f.nodes.get('authRoot').innerHTML,/Criar acesso de gerente/);
  assert.match(f.nodes.get('authRoot').innerHTML,/src="\/brand\/logo-dark\.svg"/);
  assert.match(f.nodes.get('authRoot').innerHTML,/<span class="auth-brand-caption">CRM<\/span>/);
  assert.doesNotMatch(f.nodes.get('authRoot').innerHTML,/baze-poster-720\.webp|auth-art|auth-story-content|Boas conversas|Rotina em dia/);
  assert.doesNotMatch(f.nodes.get('authRoot').innerHTML,/google/i);
  assert.doesNotMatch(f.nodes.get('authRoot').innerHTML,/name="role"/);
});

test('the signup form waits for public availability and uses the existing auth card',async()=>{
  const f=fixture();f.api.renderRegistration();
  assert.equal(f.nodes.get('registrationFields').disabled,true);
  await until(()=>f.nodes.get('registrationFields').disabled===false);
  assert.match(f.nodes.get('authRoot').innerHTML,/class="card auth-card(?: auth-entry-card)?"/);
  assert.doesNotMatch(f.nodes.get('authRoot').innerHTML,/name="displayPhone"|auth-kicker|auth-caption/);
  assert.equal([...f.nodes.get('authRoot').innerHTML.matchAll(/<input /g)].length,4);
  assert.match(f.nodes.get('authRoot').innerHTML,/<h1>Criar acesso<\/h1>/);
  assert.match(f.nodes.get('authRoot').innerHTML,/<span>Já tem conta\?<\/span> <a href="\/">Entrar<\/a>/);
  assert.equal(f.nodes.get('registrationStatus').hidden,true);
  assert.equal(f.nodes.get('registrationStatus').textContent,'');
  assert.match(f.nodes.get('authRoot').innerHTML,/novalidate/);
  assert.match(f.nodes.get('authRoot').innerHTML,/minlength="12"/);
  assert.match(f.nodes.get('authRoot').innerHTML,/href="\/"/);
});

test('disabled signup cannot post registration',async()=>{
  const f=fixture({enabled:false});await f.ready();
  await assert.rejects(f.api.submitRegistration(f.nodes.get('registerForm'),f.values()),/não está disponível/);
  assert.equal(f.nodes.get('registrationFields').disabled,true);
  assert.equal(f.requests.some(r=>r.url==='/api/auth/register'),false);
});

test('mismatched passwords do not leave the browser through a request',async()=>{
  const f=fixture();await f.ready();
  await assert.rejects(f.api.submitRegistration(f.nodes.get('registerForm'),f.values({confirmPassword:'different-fixture-password'})),/precisam ser iguais/);
  assert.equal(f.requests.some(r=>r.url==='/api/auth/register'),false);
});

test('inline validation identifies and focuses the invalid field without a native bubble or request',async()=>{
  const f=fixture();await f.ready();const form=f.nodes.get('registerForm'),attributes={},error={};let focused=false;
  const field={setAttribute(name,value){attributes[name]=value;},focus(){focused=true;}};
  form.querySelector=selector=>selector==='[name="email"]'?field:selector==='.form-error'?error:null;
  await assert.rejects(f.api.submitRegistration(form,f.values({email:'invalid-email'})),/e-mail válido/);
  assert.equal(attributes['aria-invalid'],'true');assert.equal(attributes['aria-describedby'],'registerFormError');
  assert.equal(focused,true);assert.match(error.textContent,/e-mail válido/);
  assert.equal(f.requests.some(r=>r.url==='/api/auth/register'),false);
});

test('successful signup clears passwords and stays anonymous while awaiting manual approval',async()=>{
  const f=fixture();await f.ready();const form=f.nodes.get('registerForm'),values=f.values({displayPhone:' +55 11 99999-9999 '});
  await f.api.submitRegistration(form,values);
  const sent=f.requests.find(r=>r.url==='/api/auth/register');
  assert.deepEqual(Object.keys(sent.body).sort(),['displayPhone','email','name','password']);
  assert.equal(sent.body.displayPhone,'+55 11 99999-9999');
  assert.equal('role' in sent.body,false);assert.equal('managerId' in sent.body,false);
  assert.equal(values.has('password'),false);assert.equal(values.has('confirmPassword'),false);
  assert.equal(form.resetCalled,true);assert.equal(f.location.pathname,'/');
  assert.equal(form.innerHTML,'');assert.equal(f.api.state.user,null);assert.equal(f.api.state.users.length,0);
  assert.equal(f.api.state.tasks.length,0);
  assert.match(f.nodes.get('authRoot').innerHTML,/Cadastro enviado/);
  assert.match(f.nodes.get('authRoot').innerHTML,/Aguarde a liberação do administrador para entrar/);
  assert.match(f.nodes.get('authRoot').innerHTML,/Novo gerente/);assert.match(f.nodes.get('authRoot').innerHTML,/new@example.test/);
  assert.doesNotMatch(f.nodes.get('authRoot').innerHTML,/type="password"|fixture-password-only|Conectar WhatsApp|acesso está pronto/);
  assert.equal(f.nodes.get('app').hidden,true);assert.equal(f.api.state.modal,null);
  assert.equal(f.requests.some(r=>r.url==='/api/bootstrap' || r.url.includes('/connect')),false);
});

test('signup confirmation escapes the supplied identity and exposes no account authority',async()=>{
  const f=fixture();await f.ready();
  await f.api.submitRegistration(f.nodes.get('registerForm'),f.values({name:'<img src=x onerror=alert(1)>'}));
  const html=f.nodes.get('authRoot').innerHTML;
  assert.match(html,/&lt;img src=x onerror=alert\(1\)&gt;/);assert.doesNotMatch(html,/<img src=x|manager-fixture|channel-fixture/);
});

test('pending login remains inline without starting a session or exposing a channel',async()=>{
  const f=fixture({loginPending:true});f.api.renderLogin();const form=f.nodes.get('loginForm'),error={},passwordInput={value:'fixture-password-only'};
  form.querySelector=selector=>selector==='.form-error'?error:selector==='[name="password"]'?passwordInput:null;
  const values=f.values();await f.api.runForm(form,()=>f.api.submitLogin(form,values));
  assert.match(error.textContent,/aguarda a liberação do administrador/);assert.equal(passwordInput.value,'');assert.equal(values.has('password'),false);
  assert.equal(f.api.state.user,null);assert.equal(f.requests.some(r=>r.url==='/api/bootstrap'),false);
  assert.equal(f.nodes.get('authRoot').innerHTML.includes('loginForm'),true);
});

test('anonymous invalid credentials stay inline and clear the submitted password without claiming session expiration',async()=>{
  const f=fixture({loginError:{status:401,code:'INVALID_CREDENTIALS',message:'E-mail ou senha inválidos'}});f.api.renderLogin();
  const form=f.nodes.get('loginForm'),error={},passwordInput={value:'fixture-password-only'},initialView=f.nodes.get('authRoot').innerHTML;
  form.querySelector=selector=>selector==='.form-error'?error:selector==='[name="password"]'?passwordInput:null;
  const values=f.values();await f.api.runForm(form,()=>f.api.submitLogin(form,values));
  assert.equal(error.textContent,'E-mail ou senha inválidos');assert.doesNotMatch(error.textContent,/sessão expirou/);
  assert.equal(passwordInput.value,'');assert.equal(values.has('password'),false);assert.equal(f.api.state.user,null);
  assert.equal(f.nodes.get('authRoot').innerHTML,initialView);assert.equal(f.requests.some(r=>r.url==='/api/bootstrap'),false);
});

test('an unauthorized request from an authenticated account still ends the expired session',async()=>{
  const f=fixture();f.api.state.user=f.user;f.api.state.users=[f.user];f.api.state.channels=[f.channel];f.api.state.dashboardUser=f.user.id;
  await f.api.runForm(f.nodes.get('view'),async()=>{throw {status:401,message:'Unauthorized'};});
  assert.equal(f.api.state.user,null);assert.equal(f.api.state.users.length,0);assert.equal(f.api.state.channels.length,0);assert.equal(f.api.state.dashboardUser,'all');
  assert.match(f.nodes.get('authRoot').innerHTML,/Sua sessão expirou\. Entre novamente\./);
});

test('only administrators see the escaped approval queue and pending accounts have no normal activation or connection controls',()=>{
  const f=fixture({role:'admin'}),pending={id:'pending"<id>',name:'<img src=x>',email:'pending@example.test',role:'manager',active:true,approvalStatus:'pending'};
  f.api.state.user=f.user;f.api.state.users=[f.user,pending,{id:'paused-user',name:'Gerente pausado',email:'paused@example.test',role:'manager',active:false,approvalStatus:'approved'}];
  f.api.state.channels=[{id:'pending-channel',name:'Canal pendente',managerId:pending.id,configured:false}];
  const target={};f.api.renderTeam(target);
  assert.match(target.innerHTML,/Solicitações de acesso/);assert.match(target.innerHTML,/Liberar acesso/);
  assert.match(target.innerHTML,/&lt;img src=x&gt;/);assert.match(target.innerHTML,/data-approve-user="pending&quot;&lt;id&gt;"/);
  assert.doesNotMatch(target.innerHTML,/<img src=x|data-user="pending|data-connect="pending-channel"/);
  f.api.state.adminTeamSection='people';f.api.renderTeam(target);
  assert.match(target.innerHTML,/data-user="paused-user" data-active="true"/);
  assert.doesNotMatch(target.innerHTML,/data-user="pending|pending@example\.test/);
  f.api.state.adminTeamSection='channels';f.api.renderTeam(target);assert.doesNotMatch(target.innerHTML,/data-connect="pending-channel"/);
  assert.doesNotMatch(f.api.userOptions('')+f.api.managerOptions(''),/pending/);
  f.api.state.user={...f.user,role:'manager'};assert.equal(f.api.renderAccessRequests(),'');
});

test('approval requires a selected pending manager and sends only that ID in the path with an empty JSON body',async()=>{
  const f=fixture({role:'admin'}),pending={id:'pending/manager',name:'Gerente pendente',email:'pending@example.test',role:'manager',active:false,approvalStatus:'pending'};
  f.serverUsers.push(pending);f.api.state.user=f.user;f.api.state.users=f.serverUsers.map(u=>({...u}));
  assert.equal(f.requests.some(r=>r.url.includes('/approve')),false);
  assert.equal(await f.api.approveUser(pending.id),true);
  const request=f.requests.find(r=>r.url.includes('/approve'));
  assert.equal(request.url,'/api/users/pending%2Fmanager/approve');assert.equal(request.method,'POST');assert.deepEqual(request.body,{});
  assert.equal(f.api.state.users.find(u=>u.id===pending.id).approvalStatus,'approved');
  await assert.rejects(f.api.approveUser('unknown-user'),/não está disponível/);
  await assert.rejects(f.api.approveUser(pending.id),/não está disponível/);
  f.api.state.user={...f.user,role:'manager'};f.api.state.users.push({...pending,id:'other-pending',active:false,approvalStatus:'pending'});
  await assert.rejects(f.api.approveUser('other-pending'),/não está disponível/);
  assert.equal(f.requests.filter(r=>r.url.includes('/approve')).length,1);
});

test('duplicate email keeps the user at signup with an actionable login message',async()=>{
  const f=fixture({registerError:{status:409,code:'EMAIL_EXISTS'}});await f.ready();
  await assert.rejects(f.api.submitRegistration(f.nodes.get('registerForm'),f.values()),/Já tenho conta/);
  assert.equal(f.location.pathname,'/cadastro');assert.equal(f.api.state.user,null);
});

test('an already authenticated visitor enters the existing account instead of registering another',async()=>{
  const f=fixture({authenticated:true});await f.api.checkSession();
  assert.equal(f.api.state.user.id,f.user.id);assert.equal(f.location.pathname,'/');
  assert.equal(f.requests.some(r=>r.url==='/api/auth/register'),false);
});
