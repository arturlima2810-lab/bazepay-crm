import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source=readFileSync(new URL('../app.js',import.meta.url),'utf8').replace('if (adminInviteRequested) checkAdminInviteLink(); else if (setupRequested) checkSetupLink(); else checkSession();','window.guardTest={state,api,clearTokens:()=>{setupToken=null;adminInviteToken=null;}};');
function fixture(hash='') {
  const authFields=[],players=[],requests=[];let modal=false,busy=false,resolveRequest;
  const authRoot={querySelectorAll:()=>authFields};
  const document={body:{classList:{toggle(){}}},activeElement:{matches:()=>false},querySelector:()=>modal || busy ? {} : null,querySelectorAll:()=>players,getElementById:id=>id==='authRoot'?authRoot:null,addEventListener(){}};
  const window={location:{hostname:'crm.example.test',pathname:'/',search:'',hash},history:{replaceState(){window.location.hash='';}},matchMedia:()=>({matches:false}),addEventListener(){}};
  const fetch=(url,options={})=>{requests.push({url,options});return new Promise(resolve=>{resolveRequest=(status=200)=>resolve({ok:status<400,status,headers:{get:()=> 'application/json'},async json(){return status<400?{}:{error:{code:'FAILED',message:'Request failed'}};}});});};
  vm.runInNewContext(source,{window,document,fetch,URLSearchParams,setInterval:()=>1,requestAnimationFrame:()=>1},{filename:'app.js'});
  return {window,document,api:window.guardTest,authFields,players,requests,can:()=>window.CrmCanApplyUpdate(),modal(value){modal=value;},busy(value){busy=value;},reply(status){resolveRequest(status);}};
}

test('idle and empty draft containers permit updates while genuine unsent content blocks them',()=>{
  const f=fixture(),s=f.api.state;assert.equal(f.can(),true);
  s.drafts.set('chat','');s.noteDrafts.set('chat',' ');s.mediaDrafts.set('chat',{file:null,caption:'',status:'idle'});assert.equal(f.can(),true);
  for(const drafts of [s.drafts,s.noteDrafts]){drafts.set('chat','Ainda não enviado');assert.equal(f.can(),false);drafts.set('chat','');}
  for(const draft of [{file:{name:'pending.pdf'}},{caption:'Legenda pendente'},{status:'reading'},{status:'sending'}]){s.mediaDrafts.set('chat',draft);assert.equal(f.can(),false);}
  s.mediaDrafts.clear();s.sending.add('chat');assert.equal(f.can(),false);s.sending.clear();s.approvingUsers.add('user');assert.equal(f.can(),false);s.approvingUsers.clear();assert.equal(f.can(),true);
});

test('active chats, modals, forms and dirty or focused credential inputs defer reloading',()=>{
  const f=fixture(),s=f.api.state;
  s.view='inbox';s.activeConversation='chat';assert.equal(f.can(),false);s.view='dash';assert.equal(f.can(),true);
  s.modal={kind:'contact-new'};assert.equal(f.can(),false);s.modal=null;
  f.modal(true);assert.equal(f.can(),false);f.modal(false);f.busy(true);assert.equal(f.can(),false);f.busy(false);
  f.authFields.push({value:'private@example.test'});assert.equal(f.can(),false);f.authFields.length=0;
  f.document.activeElement={matches:()=>true};assert.equal(f.can(),false);f.document.activeElement={matches:()=>false};assert.equal(f.can(),true);
});

test('one-use setup and administrator invitation tokens block refresh before any password is typed',()=>{
  for(const hash of ['#setup='+'b'.repeat(64),'#admin-invite='+'a'.repeat(64)]){
    const f=fixture(hash);assert.equal(f.window.location.hash,'');assert.equal(f.can(),false);assert.equal(f.requests.length,0);
    f.api.clearTokens();assert.equal(f.can(),true);
  }
});

test('playing media is preserved and a paused or ended player permits the queued update',()=>{
  const f=fixture(),player={paused:false,ended:false};f.players.push(player);assert.equal(f.can(),false);
  player.paused=true;assert.equal(f.can(),true);player.paused=false;player.ended=true;assert.equal(f.can(),true);
});

test('mutating requests block reload through response processing while read-only polling does not',async()=>{
  const f=fixture();
  let request=f.api.api('/api/bootstrap');assert.equal(f.can(),true);f.reply();await request;
  for(const method of ['POST','PATCH','DELETE']){request=f.api.api('/api/task',{method,body:{}});assert.equal(f.can(),false);f.reply();await request;assert.equal(f.can(),true);}
  request=f.api.api('/api/task',{method:'PATCH',body:{}});assert.equal(f.can(),false);f.reply(500);await assert.rejects(request);assert.equal(f.can(),true);
});
