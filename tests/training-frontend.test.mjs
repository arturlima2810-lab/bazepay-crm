import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const app=readFileSync(new URL('../app.js',import.meta.url),'utf8'),html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const entry='if (adminInviteRequested) checkAdminInviteLink(); else if (setupRequested) checkSetupLink(); else checkSession();';assert.ok(app.includes(entry));
const source=app.replace(entry,'window.trainingTest={state,trainingLessons,trainingDuration,selectTrainingLesson,renderTraining,renderView,renderShell,refresh,setBootstrap,endSession};');
const lessonIds=['rotina','whatsapp','conversas','seller-ativo','agenda','resultados'];
const lessons=()=>lessonIds.map((id,index)=>({id,title:`Aula ${id}`,description:`Orientação ${id}`,durationSeconds:65+index,video:`/api/training/${id}-v1.mp4`,poster:`/api/training/${id}-v1.jpg`,captions:`/api/training/${id}-v1.vtt`,steps:[{title:'Primeiro passo',text:'Abra a área indicada.'}],transcript:'Transcrição da orientação.'}));

function fixture(role='manager'){
  const nodes=new Map(),events=new Map(),requests=[];let document,api,state;
  class Element {
    constructor(tag='div'){this.tagName=tag.toUpperCase();this.dataset={};this.attributes={};this.style={setProperty(name,value){this[name]=value;}};this.value='';this.isConnected=true;this.scrollTop=0;this.generated=[];this.currentTime=0;this.paused=true;this.ended=false;this.volume=1;this.pauseCalls=0;const classes=new Set();this.classList={add(...names){names.forEach(name=>classes.add(name));},remove(...names){names.forEach(name=>classes.delete(name));},toggle(name,force){if(force===undefined)force=!classes.has(name);if(force)classes.add(name);else classes.delete(name);return force;},contains:name=>classes.has(name)};}
    set innerHTML(value){for(const [id,node] of this.generated)if(nodes.get(id)===node){nodes.delete(id);node.isConnected=false;}this.generated=[];this._html=value;for(const [,tag,attrs,id] of value.matchAll(/<([a-z][a-z0-9]*)\b([^>]*\bid="([^"]+)"[^>]*)>/gi)){const node=new Element(tag);node.id=id;for(const [,key,text] of attrs.matchAll(/([\w-]+)="([^"]*)"/g))node.attributes[key]=text;nodes.set(id,node);this.generated.push([id,node]);}}get innerHTML(){return this._html || '';}
    pause(){this.pauseCalls++;this.paused=true;}setAttribute(name,value){this.attributes[name]=value;}removeAttribute(name){delete this.attributes[name];}getAttribute(name){return this.attributes[name]??null;}querySelector(){return null;}querySelectorAll(){return[];}focus(){document.activeElement=this;}getClientRects(){return[{}];}contains(element){return this.generated.some(([,node])=>node===element);}matches(){return false;}closest(selector){return selector==='button'?this:null;}
  }
  document={body:new Element(),documentElement:new Element(),hidden:false,fullscreenElement:null,querySelector(){return null;},querySelectorAll(selector){return selector==='audio,video'?[...nodes.values()].filter(node=>['AUDIO','VIDEO'].includes(node.tagName)):[];},getElementById:id=>nodes.get(id)||null,addEventListener:(name,fn)=>{if(!events.has(name))events.set(name,[]);events.get(name).push(fn);}};document.activeElement=document.body;
  for(const id of ['app','authRoot','view','nav','bn','nums','numbersLabel','menu','meBtn','accountLabel','scrim','sheet','title','sub','connection','syncBanner','syncError','sidebarToggle'])nodes.set(id,new Element());
  const window={CrmTrainingLessons:lessons(),location:{hostname:'crm.example.test',pathname:'/',hash:'',search:''},history:{replaceState(){},pushState(){},back(){}},matchMedia:()=>({matches:true}),addEventListener(){}};
  const bootstrap=(user=state.user)=>({user:{...user},users:[{...user}],channels:[],contacts:[],conversations:[],tasks:[],activity:[],tickets:[]});
  const fetch=async(url,options={})=>{requests.push({url,method:options.method || 'GET'});assert.equal(url,'/api/bootstrap');return{ok:true,status:200,headers:{get:()=> 'application/json'},async json(){return bootstrap();}};};
  vm.runInNewContext(source,{window,document,fetch,HTMLElement:Element,HTMLFormElement:Element,URLSearchParams,URL,Intl,Date,setInterval:()=>1,clearInterval(){},setTimeout:()=>1,clearTimeout(){},requestAnimationFrame:()=>1},{filename:'app.js'});
  api=window.trainingTest;state=api.state;const user={id:'alice',name:'Alice',email:'alice@example.test',role,active:true,approvalStatus:'approved'};state.user=user;state.users=[user];state.view='treinamento';
  return{api,state,nodes,window,document,requests,bootstrap,async click(dataset){const button=new Element('button');button.dataset=dataset;for(const fn of events.get('click') || [])await fn({target:button});}};
}

test('both roles reach Training through the eight-view desktop menu and five-button mobile More menu',async()=>{
  for(const role of ['manager','admin']){
    const f=fixture(role);f.api.renderShell();assert.equal([...f.nodes.get('nav').innerHTML.matchAll(/data-view="/g)].length,8);assert.match(f.nodes.get('nav').innerHTML,/data-view="treinamento"/);assert.equal([...f.nodes.get('bn').innerHTML.matchAll(/<button\b/g)].length,5);assert.match(f.nodes.get('bn').innerHTML,/class="on" data-action="more-navigation"/);
    await f.click({action:'more-navigation'});assert.equal(f.state.modal.kind,'mobile-navigation');assert.match(f.nodes.get('sheet').innerHTML,/data-view="treinamento"/);await f.click({view:'treinamento'});assert.equal(f.state.view,'treinamento');assert.equal(f.state.modal,null);assert.equal(f.nodes.get('app').inert,false);assert.match(f.nodes.get('view').innerHTML,/id="trainingVideo"/);assert.equal(f.requests.length,0);
  }
});

test('the public catalog loads before the application and the native player has real duration, captions and no autoplay',()=>{
  assert.ok(html.indexOf('src="/training/lessons.js" defer')<html.indexOf('src="/app.js" defer'));const f=fixture();f.api.renderView();const markup=f.nodes.get('view').innerHTML;
  assert.equal(f.api.trainingLessons().length,6);assert.equal(f.state.trainingLesson,'rotina');assert.match(markup,/Aula 1 · 1:05/);assert.match(markup,/<video[^>]* controls playsinline preload="none"/);assert.match(markup,/src="\/api\/training\/rotina-v1\.mp4"/);assert.match(markup,/<track kind="captions"[^>]*srclang="pt-BR"/);assert.match(markup,/Ler a transcrição/);assert.match(markup,/Primeiro passo/);assert.doesNotMatch(markup,/\bautoplay\b|assistida|concluída|progresso/i);assert.equal(f.api.trainingDuration(125.2),'2:05');assert.equal(f.requests.length,0);
});

test('SSE-style bootstrap refresh keeps the exact playing node, position, volume and fullscreen for the same user and lesson',async()=>{
  const f=fixture();f.api.renderView();const player=f.nodes.get('trainingVideo'),page=f.nodes.get('trainingPage');player.currentTime=31.75;player.paused=false;player.volume=.4;f.document.fullscreenElement=player;
  assert.equal(f.window.CrmCanApplyUpdate(),false);await f.api.refresh({quiet:true});f.api.renderView();assert.equal(f.nodes.get('trainingVideo'),player);assert.equal(f.nodes.get('trainingPage'),page);assert.equal(player.currentTime,31.75);assert.equal(player.paused,false);assert.equal(player.volume,.4);assert.equal(player.pauseCalls,0);assert.equal(f.document.fullscreenElement,player);assert.equal(f.requests.length,1);
});

test('an intentional lesson switch pauses the previous video and Next selects only a real lesson without changing drafts',async()=>{
  const f=fixture();f.state.drafts.set('private-conversation','Rascunho preservado');f.api.renderView();const first=f.nodes.get('trainingVideo');first.currentTime=12;first.paused=false;
  await f.click({trainingLesson:'whatsapp'});const second=f.nodes.get('trainingVideo');assert.notEqual(second,first);assert.equal(first.paused,true);assert.equal(first.pauseCalls,1);assert.equal(second.currentTime,0);assert.equal(second.paused,true);assert.equal(f.state.trainingLesson,'whatsapp');assert.match(f.nodes.get('view').innerHTML,/data-training-lesson="conversas">Próxima aula/);
  await f.click({trainingLesson:'not-a-lesson'});assert.equal(f.nodes.get('trainingVideo'),second);f.api.selectTrainingLesson('resultados');assert.match(f.nodes.get('view').innerHTML,/<button class="btn pri" type="button" disabled>Última aula/);assert.equal(f.state.drafts.get('private-conversation'),'Rascunho preservado');assert.equal(f.requests.length,0);
});

test('Next and lesson-list selections scroll to the new heading while periodic updates preserve the reading position',async()=>{
  const f=fixture();f.api.renderView();const view=f.nodes.get('view'),player=f.nodes.get('trainingVideo');view.scrollTop=1472;player.currentTime=29;
  f.api.renderView();await f.api.refresh({quiet:true});assert.equal(view.scrollTop,1472);assert.equal(f.nodes.get('trainingVideo'),player);assert.equal(player.currentTime,29);
  const next=/<button\b[^>]*data-training-lesson="([^"]+)"[^>]*>Próxima aula<\/button>/.exec(view.innerHTML);assert.ok(next);await f.click({trainingLesson:next[1]});assert.equal(f.state.trainingLesson,'whatsapp');assert.equal(view.scrollTop,0);assert.notEqual(f.nodes.get('trainingVideo'),player);
  view.scrollTop=900;assert.match(view.innerHTML,/class="training-choice [^"]*" data-training-lesson="agenda"/);await f.click({trainingLesson:'agenda'});assert.equal(f.state.trainingLesson,'agenda');assert.equal(view.scrollTop,0);assert.equal(f.document.activeElement,f.nodes.get('trainingLessonTitle'));
});

test('leaving Training pauses playback and retains unrelated conversation and note drafts',async()=>{
  const f=fixture();f.api.renderView();const player=f.nodes.get('trainingVideo');player.paused=false;f.state.drafts.set('chat','Mensagem pendente');f.state.noteDrafts.set('chat','Nota pendente');await f.click({view:'funil'});
  assert.equal(player.paused,true);assert.equal(player.pauseCalls,1);assert.equal(f.state.view,'funil');assert.equal(f.nodes.has('trainingVideo'),false);assert.equal(f.state.drafts.get('chat'),'Mensagem pendente');assert.equal(f.state.noteDrafts.get('chat'),'Nota pendente');assert.equal(f.requests.length,0);
});

test('logout and account or role changes reset lesson choice and pause the previous player',()=>{
  for(const change of ['logout','account','role']){
    const f=fixture();f.api.selectTrainingLesson('agenda');const player=f.nodes.get('trainingVideo');player.paused=false;player.currentTime=23;
    if(change==='logout'){f.api.endSession();assert.equal(f.state.user,null);assert.equal(f.state.trainingLesson,'');assert.equal(f.nodes.has('trainingVideo'),false);}
    else{const user=change==='account'?{...f.state.user,id:'bob',name:'Bob'}:{...f.state.user,role:'admin'};f.api.setBootstrap(f.bootstrap(user));assert.equal(f.state.trainingLesson,'');f.api.renderView();assert.equal(f.state.trainingLesson,'rotina');assert.notEqual(f.nodes.get('trainingVideo'),player);assert.equal(f.nodes.get('trainingVideo').currentTime,0);}
    assert.equal(player.paused,true);assert.equal(f.requests.length,0);
  }
});

test('catalog text is escaped and invalid, duplicate or external media descriptors cannot create a player source',()=>{
  const f=fixture(),valid={...lessons()[0],title:'Aula <script>insegura</script>',description:'Descrição <img src=x>',steps:[{title:'Passo <b>1</b>',text:'Texto <iframe>'}],transcript:'Transcrição <script>nunca executar</script>'};
  f.window.CrmTrainingLessons=[valid,{...valid},{...lessons()[1],video:'https://external.example.test/video.mp4'},{...lessons()[2],captions:'javascript:alert(1)'},{...lessons()[3],poster:'/api/training/../private.jpg'},{...lessons()[4],durationSeconds:NaN},{...lessons()[5],id:123}];f.api.renderView();
  assert.equal(f.api.trainingLessons().length,1);const markup=f.nodes.get('view').innerHTML;assert.match(markup,/Aula &lt;script&gt;/);assert.match(markup,/Texto &lt;iframe&gt;/);assert.match(markup,/Transcrição &lt;script&gt;/);assert.doesNotMatch(markup,/<script>|<iframe>|<img src=x>|external\.example|javascript:|\.\.\/private/);assert.equal(f.requests.length,0);
});

test('an absent catalog shows an honest unavailable state without a fabricated video or progress',()=>{
  const f=fixture();delete f.window.CrmTrainingLessons;f.api.renderView();assert.equal(f.state.trainingLesson,'');assert.match(f.nodes.get('view').innerHTML,/aulas ainda não estão disponíveis/);assert.doesNotMatch(f.nodes.get('view').innerHTML,/<video|assistida|concluída|progresso/i);assert.equal(f.requests.length,0);
});
