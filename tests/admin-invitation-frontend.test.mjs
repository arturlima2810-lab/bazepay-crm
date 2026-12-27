import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const initializer='if (adminInviteRequested) checkAdminInviteLink(); else if (setupRequested) checkSetupLink(); else checkSession();';
assert.ok(source.includes(initializer));
const testSource=source.replace(initializer,`window.inviteTest={submitAdminInvitation,runForm,renderTeam,state,tokenPresent:()=>adminInviteToken!==null};${initializer}`);
const fixtureToken='a'.repeat(64);
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function until(check){for(let i=0;i<40;i++){if(check())return;await tick();}assert.fail('Invitation view did not settle');}

function fixture({hash=`#admin-invite=${fixtureToken}`,statusError=null,activationRequired=true,activateError=null,identity={name:'Administrador convidado',email:'admin@example.test'}}={}) {
  const nodes=new Map(),requests=[],historyCalls=[];
  let document;
  class Element {
    constructor(tag='div'){this.tagName=tag.toUpperCase();this.fields=[];this.style={setProperty(){}};this.dataset={};this.attributes={};this.isConnected=true;this.hidden=false;this.disabled=false;const classes=new Set();this.classList={add(...names){names.forEach(n=>classes.add(n));},remove(...names){names.forEach(n=>classes.delete(n));},toggle(name,force){if(force===undefined)force=!classes.has(name);if(force)classes.add(name);else classes.delete(name);return force;}};}
    set id(value){this._id=value;nodes.set(value,this);}get id(){return this._id;}
    set innerHTML(value){
      this._html=value;
      for(const match of value.matchAll(/<([a-z][a-z0-9]*)\b([^>]*)>/gi)){
        const id=/\bid="([^"]+)"/.exec(match[2])?.[1];if(!id)continue;
        const element=new Element(match[1]);element.id=id;
      }
      for(const match of value.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)){
        const form=nodes.get(/\bid="([^"]+)"/.exec(match[1])?.[1]);if(!form)continue;
        for(const input of match[2].matchAll(/<input\b([^>]*)>/gi)){
          const field=new Element('input');field.name=/\bname="([^"]+)"/.exec(input[1])?.[1];field.type=/\btype="([^"]+)"/.exec(input[1])?.[1] || 'text';field.value=/\bvalue="([^"]*)"/.exec(input[1])?.[1] || '';form.fields.push(field);
        }
        form.error=new Element();
      }
    }
    get innerHTML(){return this._html || '';}
    setAttribute(name,value){this.attributes[name]=value;}
    removeAttribute(name){delete this.attributes[name];}
    querySelector(selector){if(selector==='.form-error')return this.error || null;const name=/^\[name="([^"]+)"\]$/.exec(selector)?.[1];return this.fields.find(field=>field.name===name) || null;}
    querySelectorAll(selector){if(selector==='input[type="password"]')return this.fields.filter(field=>field.type==='password');if(selector==='[aria-invalid="true"]')return this.fields.filter(field=>field.attributes['aria-invalid']==='true');return [];}
    focus(){document.activeElement=this;}
    reset(){this.resetCalled=true;this.fields.forEach(field=>field.value='');}
    replaceChildren(){this.innerHTML='';}
    contains(other){return other===this;}
  }
  const body=new Element('body');
  document={body,activeElement:body,documentElement:new Element('html'),getElementById:id=>nodes.get(id) || null,addEventListener(){}};
  for(const id of ['authRoot','app','view','sheet','scrim','menu','meBtn']){const element=new Element();element.id=id;}
  const location={hostname:'crm.example.test',origin:'https://crm.example.test',pathname:'/cadastro',search:'',hash};
  const window={location,history:{replaceState(_state,_title,url){historyCalls.push(url);const next=new URL(url,location.origin);location.pathname=next.pathname;location.search=next.search;location.hash=next.hash;}},matchMedia:()=>({matches:false}),addEventListener(){}};
  async function fetch(url,options={}) {
    assert.equal(location.hash,'','The private fragment must be removed before any request');
    const body=options.body?JSON.parse(options.body):null;requests.push({url,method:options.method || 'GET',body});
    let status=200,data;
    if(url==='/api/admin-invitations/status') {status=statusError?.status || 200;data=statusError?{error:statusError}:{...identity,activationRequired};}
    else if(url==='/api/admin-invitations/activate') {status=activateError?.status || 200;data=activateError?{error:activateError}:{activated:true};}
    else throw new Error('Unexpected invitation request');
    return {status,ok:status<400,headers:{get:()=> 'application/json'},async json(){return data;}};
  }
  const storage={getItem(){assert.fail('Invitation must not use storage');},setItem(){assert.fail('Invitation must not use storage');}};
  vm.runInNewContext(testSource,{window,document,fetch,URLSearchParams,URL,Intl,Date,setInterval:()=>1,requestAnimationFrame:()=>1,localStorage:storage,sessionStorage:storage},{filename:'app.js'});
  return {api:window.inviteTest,nodes,requests,historyCalls,location,async ready(){await until(()=>nodes.get('authRoot').innerHTML.includes('adminInviteForm') || nodes.get('authRoot').innerHTML.includes('Link não disponível') || nodes.get('authRoot').innerHTML.includes('Acesso já configurado'));},values(overrides={}){return new Map(Object.entries({name:'Nome definido pela pessoa',password:'fixture-password-only',confirmPassword:'fixture-password-only',...overrides}));}};
}

test('the real initializer removes the invitation fragment before POST and prioritizes it over setup, signup and session',async()=>{
  const f=fixture({hash:`#setup=unrelated-setup-value&admin-invite=${fixtureToken}`});
  assert.equal(f.location.hash,'');assert.deepEqual(f.historyCalls,['/cadastro']);await f.ready();
  assert.equal(f.requests.length,1);assert.equal(f.requests[0].url,'/api/admin-invitations/status');assert.equal(f.requests[0].method,'POST');assert.deepEqual(f.requests[0].body,{token:fixtureToken});
  const html=f.nodes.get('authRoot').innerHTML;
  assert.match(html,/Ativar acesso de administrador/);assert.match(html,/Administrador master/);
  assert.match(html,/admin@example.test/);assert.doesNotMatch(html,/name="email"|name="token"/);
  assert.match(html,/src="\/brand\/logo-dark\.svg"/);assert.match(html,/<span class="auth-brand-caption">CRM<\/span>/);
  assert.doesNotMatch(html,/baze-poster-720\.webp|auth-art|auth-story-content|Boas conversas|Rotina em dia/);
  assert.doesNotMatch(html,new RegExp(fixtureToken));assert.equal(f.api.state.user,null);
});

test('malformed and expired invitations show the same generic unavailable view without exposing server details',async()=>{
  const malformed=fixture({hash:'#admin-invite=invalid'});await malformed.ready();assert.equal(malformed.requests.length,0);assert.equal(malformed.api.tokenPresent(),false);
  const expired=fixture({statusError:{status:403,code:'INVITATION_UNAVAILABLE',message:'unsafe-detail '+fixtureToken}});await expired.ready();
  for(const f of [malformed,expired]) {assert.match(f.nodes.get('authRoot').innerHTML,/Link não disponível/);assert.doesNotMatch(f.nodes.get('authRoot').innerHTML,/unsafe-detail|adminInviteForm/);assert.equal(f.api.tokenPresent(),false);}
});

test('an already configured administrator uses the existing password without receiving a password reset form',async()=>{
  const f=fixture({activationRequired:false});await f.ready();
  assert.match(f.nodes.get('authRoot').innerHTML,/Acesso já configurado/);assert.match(f.nodes.get('authRoot').innerHTML,/senha que você já utiliza/);assert.match(f.nodes.get('authRoot').innerHTML,/admin@example\.test/);
  assert.doesNotMatch(f.nodes.get('authRoot').innerHTML,/type="password"|adminInviteForm/);assert.equal(f.api.tokenPresent(),false);assert.equal(f.requests.length,1);
});

test('invitation identity is escaped and the fixed email is never included in an editable field',async()=>{
  const f=fixture({identity:{name:'<img src=x>',email:'admin"><script>unsafe</script>@example.test'}});await f.ready();
  const html=f.nodes.get('authRoot').innerHTML;assert.match(html,/&lt;script&gt;unsafe&lt;\/script&gt;/);assert.match(html,/value="&lt;img src=x&gt;"/);
  assert.doesNotMatch(html,/<script>|<img src=x>|name="email"/);
});

test('explicit activation sends only token, chosen name and password, clears secrets and never starts a session',async()=>{
  const f=fixture();await f.ready();const form=f.nodes.get('adminInviteForm'),passwordFields=form.fields.filter(field=>field.type==='password');passwordFields.forEach(field=>field.value='fixture-password-only');
  assert.equal(f.requests.length,1);
  const values=f.values({email:'different@example.test',role:'admin'});await f.api.submitAdminInvitation(form,values);
  const activation=f.requests.find(request=>request.url==='/api/admin-invitations/activate');assert.deepEqual(Object.keys(activation.body).sort(),['name','password','token']);assert.equal(activation.body.name,'Nome definido pela pessoa');
  assert.equal(values.has('password'),false);assert.equal(values.has('confirmPassword'),false);assert.ok(passwordFields.every(field=>field.value===''));assert.equal(form.resetCalled,true);assert.equal(form.innerHTML,'');
  assert.equal(f.api.tokenPresent(),false);assert.equal(f.api.state.user,null);assert.equal(f.api.state.users.length,0);assert.equal(f.api.state.modal,null);
  assert.match(f.nodes.get('authRoot').innerHTML,/Acesso ativado/);assert.match(f.nodes.get('authRoot').innerHTML,/Ir para login/);
  assert.doesNotMatch(f.nodes.get('authRoot').innerHTML,/type="password"|fixture-password-only|adminInviteForm/);assert.equal(f.requests.length,2);
});

test('invalid names, short or oversized passwords and confirmation mismatch never call activation',async()=>{
  const f=fixture();await f.ready();const form=f.nodes.get('adminInviteForm');
  for(const overrides of [{name:''},{password:'short',confirmPassword:'short'},{password:'x'.repeat(257),confirmPassword:'x'.repeat(257)},{confirmPassword:'different-password'}])await assert.rejects(f.api.submitAdminInvitation(form,f.values(overrides)));
  assert.equal(f.requests.length,1);assert.equal(f.api.tokenPresent(),true);assert.equal(f.api.state.user,null);
});

test('one-use activation rejection clears password fields and the token with a generic unavailable message',async()=>{
  const f=fixture({activateError:{status:403,code:'INVITATION_UNAVAILABLE',message:'unsafe-token-detail'}});await f.ready();const form=f.nodes.get('adminInviteForm'),fields=form.fields.filter(field=>field.type==='password');fields.forEach(field=>field.value='fixture-password-only');const values=f.values();
  await f.api.submitAdminInvitation(form,values);
  assert.equal(f.api.tokenPresent(),false);assert.ok(fields.every(field=>field.value===''));assert.equal(values.has('password'),false);assert.equal(values.has('confirmPassword'),false);
  assert.match(f.nodes.get('authRoot').innerHTML,/Link não disponível/);assert.doesNotMatch(f.nodes.get('authRoot').innerHTML,/unsafe-token-detail|fixture-password-only/);assert.equal(f.api.state.user,null);
});

test('rate limiting clears typed passwords and requires another deliberate attempt without an automatic retry',async()=>{
  const f=fixture({activateError:{status:429,code:'INVITATION_RATE_LIMIT',message:'unsafe-internal-detail'}});await f.ready();const form=f.nodes.get('adminInviteForm'),fields=form.fields.filter(field=>field.type==='password');fields.forEach(field=>field.value='fixture-password-only');const values=f.values();
  await f.api.runForm(form,()=>f.api.submitAdminInvitation(form,values));await tick();
  assert.match(form.error.textContent,/Aguarde um pouco/);assert.doesNotMatch(form.error.textContent,/unsafe-internal-detail/);assert.ok(fields.every(field=>field.value===''));assert.equal(values.has('password'),false);assert.equal(f.api.tokenPresent(),true);assert.equal(f.requests.length,2);
});

test('general administrators have no manager pause or activation buttons, including inactive invited accounts',async()=>{
  const f=fixture({activationRequired:false});await f.ready();
  f.api.state.user={id:'current-admin',role:'admin',name:'Administrador atual',active:true};
  f.api.state.users=[f.api.state.user,{id:'invited-admin',role:'admin',name:'Administrador convidado',email:'invited@example.test',active:false},{id:'paused-manager',role:'manager',name:'Gerente pausado',active:false,approvalStatus:'approved'}];
  const target={};f.api.renderTeam(target);
  assert.match(target.innerHTML,/Administrador master/);assert.match(target.innerHTML,/Acesso inativo/);assert.doesNotMatch(target.innerHTML,/data-user="invited-admin"/);assert.match(target.innerHTML,/data-user="paused-manager" data-active="true"/);
});
