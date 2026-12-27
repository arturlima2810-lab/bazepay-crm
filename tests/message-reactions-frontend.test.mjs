import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const entry='if (adminInviteRequested) checkAdminInviteLink(); else if (setupRequested) checkSetupLink(); else checkSession();';
const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
assert.ok(source.includes(entry));
const testSource=source.replace(entry,'window.messageReactionsTest={state,renderMessage,renderMedia,renderMessageReactions,showMessageReactions,canFetchMedia,fetchPendingMedia,reconcileMessages,mediaSignature,renderView,setBootstrap,endSession};');
const clone=value=>JSON.parse(JSON.stringify(value));
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return{promise,resolve};};
async function until(check){for(let n=0;n<80;n++){if(check())return;await Promise.resolve();}assert.fail('The expected local async state was not reached');}

function fixture(){
  const nodes=new Map(),events=new Map(),requests=[];let document,api,state,handler=null,strictMount=false,mediaReplacements=0,protectedReplacements=0;
  class Element {
    constructor(){this.dataset={};this.style={setProperty(){}};this.value='';this.attributes={};this.isConnected=true;this.scrollTop=0;this.scrollHeight=2000;this.clientHeight=400;this.fields=new Map();const classes=new Set();this.classList={add(...names){names.forEach(name=>classes.add(name));},remove(...names){names.forEach(name=>classes.delete(name));},toggle(name,force){if(force===undefined)force=!classes.has(name);if(force)classes.add(name);else classes.delete(name);return force;},contains:name=>classes.has(name)};}
    set innerHTML(value){if(this.protected){protectedReplacements++;if(strictMount)assert.fail(`The ${this.protected} node must not be replaced`);}if(this.media)mediaReplacements++;this._html=value;for(const [,id] of value.matchAll(/id="([^"]+)"/g))nodes.set(id,new Element());}get innerHTML(){return this._html || '';}
    setAttribute(name,value){this.attributes[name]=value;}removeAttribute(name){delete this.attributes[name];}querySelector(selector){if(this.fields.has(selector))return this.fields.get(selector);if(selector==='span'){if(!this.span)this.span=new Element();return this.span;}return null;}querySelectorAll(){return[];}focus(){document.activeElement=this;}getClientRects(){return[{}];}contains(element){return this===nodes.get('view') && element===nodes.get('messageText');}matches(){return false;}closest(selector){return selector==='button'?this:null;}setSelectionRange(start,end){this.selectionStart=start;this.selectionEnd=end;}
  }
  document={body:new Element(),documentElement:new Element(),hidden:false,querySelector(){return null;},querySelectorAll(selector){return selector==='audio,video'?[player]:[];},getElementById:id=>nodes.get(id)||null,addEventListener:(name,fn)=>{if(!events.has(name))events.set(name,[]);events.get(name).push(fn);}};document.activeElement=document.body;
  for(const id of ['app','authRoot','view','nav','bn','nums','numbersLabel','menu','meBtn','accountLabel','scrim','sheet','title','sub','connection','syncBanner','syncError','sidebarToggle','toast'])nodes.set(id,new Element());
  const window={location:{hostname:'crm.example.test',pathname:'/',hash:'',search:''},history:{replaceState(){},pushState(){},back(){}},matchMedia:()=>({matches:false}),addEventListener(){}};
  const alice={id:'alice',name:'Alice <Equipe>',email:'alice@example.test',role:'manager',active:true,approvalStatus:'approved'},bob={id:'bob',name:'Bob',role:'manager',active:true,approvalStatus:'approved'},master={id:'master',name:'Master',role:'admin',active:true,approvalStatus:'approved'};
  const contact=(id,stage='lead',chatType='direct')=>({id,name:`Contato <${id}>`,phone:chatType==='group'?null:'5511111111111',stage,chatType,niche:'',source:'Manual',tags:[],createdAt:'2026-12-24T10:00:00Z'});
  const conversation=(id,contactId,assigneeId='alice',chatType='direct')=>({id,contactId,assigneeId,chatType,channelId:'a-channel',unreadCount:0,lastMessageAt:'2026-12-24T11:00:00Z',lastMessage:{direction:'in',type:'text',text:'Conversa local'},operations:{operationalStatus:'novo',lastActivityAt:'2026-12-24T11:00:00Z'}});
  const message={id:'audio',conversationId:'conversation',direction:'in',type:'audio',text:'',status:'received',createdAt:'2026-12-24T11:00:00Z',media:{url:'/api/messages/audio/media',mimeType:'audio/ogg',size:5000,fileName:'arquivo.ogg'}};
  let serverStage='lead';
  function bootstrap(user=state.user){const activated=serverStage==='ativo';return{user:clone(user),users:clone(state.users),channels:clone(state.channels),contacts:state.contacts.map(item=>({...clone(item),...(item.id==='seller'?{stage:serverStage}:{})})),conversations:clone(state.conversations),tasks:[],activity:[],tickets:[],operations:{inactiveDays:7,metricsByManager:[{managerId:'alice',activationsRecorded:activated?1:0,stageCounts:{lead:activated?0:1,conversa:0,onboarding:0,ativo:activated?1:0,perdido:0},operationalCounts:{novo:1,em_conversa:0,aguardando:0,inativo:0},receivedMessages:1,sentMessages:0}],origins:[],conversationOperations:[]}};}
  async function normal(request){
    if(request.method==='POST' && request.url==='/api/messages/audio/media/fetch'){const old=state.messages.get('conversation').messages.find(item=>item.id==='audio');return{data:{message:{...clone(old),mediaPending:false,mediaError:null,mediaRetryable:false,media:{url:'/api/messages/audio/media',mimeType:old.type==='sticker'?'image/webp':'audio/ogg',fileName:old.type==='sticker'?'figurinha.webp':'arquivo.ogg',size:5000}}}};}
    if(request.method==='PATCH' && request.url==='/api/contacts/seller'){serverStage='ativo';return{data:{contact:{...clone(state.contacts.find(item=>item.id==='seller')),stage:'ativo'}}};}
    if(request.url==='/api/bootstrap')return{data:bootstrap()};
    if(/^\/api\/conversations\/[^/]+\/messages$/.test(request.url) && request.method==='GET')return{data:{messages:[clone(message)],hasMore:false}};
    if(request.url.endsWith('/read'))return{data:{}};
    throw new Error(`Unexpected local request ${request.method} ${request.url}`);
  }
  const fetch=async(url,options={})=>{const request={url,method:options.method || 'GET',body:options.body?JSON.parse(options.body):null};requests.push(request);const result=handler?await handler(request,normal):await normal(request),status=result.status || 200;return{ok:status<400,status,headers:{get:()=> 'application/json'},async json(){return result.data;}};};
  const player={currentTime:27.25,paused:true,ended:false};
  vm.runInNewContext(testSource,{window,document,fetch,HTMLElement:Element,HTMLFormElement:Element,URLSearchParams,URL,Intl,Date,setInterval:()=>1,clearInterval(){},setTimeout:()=>1,clearTimeout(){},requestAnimationFrame:()=>1},{filename:'app.js'});
  api=window.messageReactionsTest;state=api.state;
  Object.assign(state,{user:alice,users:[master,alice,bob],view:'inbox',inboxResponsible:'alice',activeConversation:'conversation',channels:[{id:'a-channel',name:'Meu WhatsApp',managerId:'alice',managerName:alice.name,displayPhone:'5511111111111',status:'disconnected'}],contacts:[contact('seller'),contact('active','ativo'),contact('group','lead','group'),contact('foreign')],conversations:[conversation('conversation','seller'),conversation('same-contact','seller'),conversation('active-conversation','active'),conversation('group-conversation','group','alice','group'),conversation('foreign-conversation','foreign','bob')],operations:{inactiveDays:7,metricsByManager:[{managerId:'alice',activationsRecorded:0,stageCounts:{lead:1,ativo:0}}],origins:[],conversationOperations:[]}});
  state.messages.set('conversation',{messages:[clone(message)],hasMore:false});state.drafts.set('conversation','Mensagem ainda não enviada');state.noteDrafts.set('conversation','Anotação ainda não salva');
  const selectors=new Map();for(const name of ['.tabs','.ch','.conversation-history-bar','.seller-action-bar','.composer-notice'])selectors.set(name,new Element());
  nodes.set('sellerActionBar',selectors.get('.seller-action-bar'));
  const messageMedia=new Element();messageMedia.media=true;const messageNode=new Element();messageNode.dataset.messageId=message.id;messageNode._mediaSignature=api.mediaSignature(message);messageNode.nextElementSibling=null;for(const name of ['.message-sender','.message-text','.mt','.message-status'])messageNode.fields.set(name,new Element());messageNode.fields.set('.message-media',messageMedia);const reactionHost=new Element();messageNode.fields.set('.message-reactions',reactionHost);
  const msgs=new Element();msgs.protected='messages';msgs.scrollTop=120;msgs.querySelectorAll=selector=>selector==='[data-message-id]'?[messageNode]:[];msgs.querySelector=selector=>selector==='[data-message-id]'?messageNode:null;msgs.insertBefore=()=>assert.fail('An unchanged message must retain its position');
  const composer=new Element();composer.protected='composer';composer.value=state.drafts.get('conversation');composer.selectionStart=4;composer.selectionEnd=9;
  const form=new Element();form.protected='message form';form.querySelectorAll=()=>[composer];
  const inbox=new Element();inbox.dataset.conversationId='conversation';inbox.querySelector=selector=>selectors.get(selector)||null;
  for(const [id,node] of [['ib',inbox],['msgs',msgs],['messageText',composer],['messageForm',form]])nodes.set(id,node);
  for(const id of ['cv','det','inboxScope','conversationList','conversationSearch'])nodes.set(id,new Element());
  nodes.get('view').protected='view';nodes.get('cv').protected='conversation';document.activeElement=composer;
  return{api,state,nodes,requests,window,alice,bob,master,bootstrap,player,messageNode,reactionHost,selectors,composer,msgs,handler(fn){handler=fn;},strict(value){strictMount=value;},get mediaReplacements(){return mediaReplacements;},get protectedReplacements(){return protectedReplacements;},async click(dataset){const button=new Element();button.dataset=dataset;for(const fn of events.get('click') || [])await fn({target:button});}};
}

test('reactions group by exact emoji with accessible counts and escaped real authors, without leaking fallback JIDs',()=>{
  const f=fixture(),message=f.state.messages.get('conversation').messages[0];message.reactions=[{emoji:'👍',senderId:'5511999999999@s.whatsapp.net',senderName:'Ana <img src=x>'},{emoji:'👍',senderId:'private-own@lid',fromMe:true},{emoji:'❤️',senderId:'private-other@lid',senderName:''},{emoji:'🔥',senderName:'Nome real',fromMe:true},{emoji:'',senderName:'Removida'}];
  const html=f.api.renderMessage(message);assert.equal([...html.matchAll(/class="reaction-chip"/g)].length,3);assert.match(html,/aria-label="👍: 2 reações/);assert.match(html,/Ana &lt;img src=x&gt;/);assert.match(html,/Número conectado/);assert.match(html,/Sem nome/);assert.match(html,/Nome real/);assert.doesNotMatch(html,/<img src=x>|private-own|private-other|5511999999999|@s\.whatsapp|\bVocê\b|bloquead/i);assert.equal(message.status,'received');assert.equal(f.state.messages.get('conversation').messages.length,1);assert.equal(f.requests.length,0);
});

test('touching a group reaction opens only the authorized author list and never sends a reaction or message',async()=>{
  const f=fixture(),message=f.state.messages.get('conversation').messages[0];f.state.user=f.master;f.state.conversations[0].chatType='group';message.reactions=[{emoji:'👏',senderName:'Participante <real>',senderId:'never-show@lid'},{emoji:'👏',senderName:'',senderId:'own-account@lid',fromMe:true},{emoji:'❤️',senderName:'Outro participante'}];
  await f.click({messageReactions:'audio',reactionEmoji:'👏'});assert.equal(f.state.modal.kind,'message-reactions');assert.match(f.nodes.get('sheet').innerHTML,/Participante &lt;real&gt;/);assert.match(f.nodes.get('sheet').innerHTML,/Número conectado/);assert.doesNotMatch(f.nodes.get('sheet').innerHTML,/never-show|own-account|Outro participante|data-send|name="text"|Você/);assert.equal(f.requests.length,0);
  await f.click({action:'close-modal'});f.state.conversations[0].assigneeId='bob';f.state.user=f.alice;await f.click({messageReactions:'audio',reactionEmoji:'👏'});assert.equal(f.state.modal,null);assert.equal(f.requests.length,0);
});

test('adding, changing and removing reactions updates only the reaction host and preserves media, playback, drafts and scroll',()=>{
  const f=fixture(),message=f.state.messages.get('conversation').messages[0],originalSignature=f.api.mediaSignature(message),node=f.messageNode,composer=f.composer,msgs=f.msgs;f.player.paused=false;f.player.currentTime=42.25;f.player.volume=.6;f.strict(true);
  for(const reactions of [[{emoji:'👍',senderName:'Ana'}],[{emoji:'❤️',senderName:'Ana'},{emoji:'❤️',senderName:'Bruno'}],[]]){
    message.reactions=reactions;f.api.reconcileMessages('conversation');assert.equal(f.api.mediaSignature(message),originalSignature);assert.equal(f.messageNode,node);assert.equal(f.nodes.get('messageText'),composer);assert.equal(f.nodes.get('msgs'),msgs);assert.equal(f.mediaReplacements,0);assert.equal(f.protectedReplacements,0);assert.equal(f.player.currentTime,42.25);assert.equal(f.player.paused,false);assert.equal(f.player.volume,.6);assert.equal(msgs.scrollTop,120);assert.equal(f.state.messages.get('conversation').messages.length,1);assert.equal(message.status,'received');
    if(reactions.length)assert.match(f.reactionHost.innerHTML,new RegExp(reactions[0].emoji));else assert.equal(f.reactionHost.innerHTML,'');
  }
  assert.equal(f.state.drafts.get('conversation'),'Mensagem ainda não enviada');assert.equal(f.state.noteDrafts.get('conversation'),'Anotação ainda não salva');assert.equal(f.requests.length,0);
});

test('static and animated WebP stickers use the image renderer with a safe open/download fallback',()=>{
  const f=fixture();for(const fileName of ['static.webp','animated.webp']){const message={id:'sticker',conversationId:'conversation',type:'sticker',mediaRetryable:false,media:{url:'/api/messages/sticker/media',mimeType:'image/webp',fileName,size:1234}},html=f.api.renderMedia(message);assert.match(html,/<img class="message-image sticker-image"/);assert.match(html,/href="\/api\/messages\/sticker\/media" download=/);assert.match(html,/target="_blank" rel="noopener noreferrer"/);assert.doesNotMatch(html,/unsupported|bloquead|data-fetch-media=/i);}
  const hostile=f.api.renderMedia({id:'sticker',type:'sticker',media:{url:'https://outside.example.test/sticker.webp',fileName:'<img>'}});assert.doesNotMatch(hostile,/<img|outside\.example/);
});

test('unsupported sticker packages preserve the adapter notice as safe text on initial and incremental render',()=>{
  const f=fixture(),message=f.state.messages.get('conversation').messages[0],notice='Pacote de figurinhas <exemplo>: abra o WhatsApp para visualizar.';
  Object.assign(message,{type:'unsupported',text:notice,media:null});
  const html=f.api.renderMessage(message);assert.match(html,/Pacote de figurinhas &lt;exemplo&gt;: abra o WhatsApp para visualizar\./);assert.doesNotMatch(html,/<exemplo>|Mensagem recebida em formato ainda não suportado/);
  f.messageNode._mediaSignature=f.api.mediaSignature(message);f.strict(true);f.api.reconcileMessages('conversation');assert.equal(f.messageNode.fields.get('.message-text').textContent,notice);assert.equal(f.protectedReplacements,0);assert.equal(f.mediaReplacements,0);
  for(const empty of ['', '   ', undefined]){message.text=empty;assert.match(f.api.renderMessage(message),/Mensagem recebida em formato ainda não suportado\./);f.api.reconcileMessages('conversation');assert.equal(f.messageNode.fields.get('.message-text').textContent,'Mensagem recebida em formato ainda não suportado.');}
  assert.equal(f.state.drafts.get('conversation'),'Mensagem ainda não enviada');assert.equal(f.requests.length,0);
});

test('retry capability is authoritative, with legacy pending support and no action for a definitive unavailable format',async()=>{
  const f=fixture(),message=f.state.messages.get('conversation').messages[0];Object.assign(message,{type:'sticker',media:null,mediaPending:true,mediaRetryable:false,mediaError:'Formato da figurinha indisponível.'});assert.doesNotMatch(f.api.renderMedia(message),/data-fetch-media=/);await f.api.fetchPendingMedia('audio');assert.equal(f.requests.length,0);
  delete message.mediaRetryable;assert.match(f.api.renderMedia(message),/data-fetch-media="audio"/);message.mediaPending=false;message.mediaRetryable=true;assert.match(f.api.renderMedia(message),/data-fetch-media="audio"/);message.mediaRetryable=false;assert.match(f.api.renderMedia(message),/Formato da figurinha indisponível/);assert.doesNotMatch(f.api.renderMedia(message),/data-fetch-media=/);
});

test('media loading failures remain inline on that message, validate returned IDs and retry only on an explicit click',async()=>{
  for(const failure of ['network','forbidden','wrong-id','wrong-conversation']){
    const f=fixture(),message=f.state.messages.get('conversation').messages[0];Object.assign(message,{type:'sticker',media:null,mediaPending:false,mediaRetryable:true});f.handler(async(request,normal)=>{if(!request.url.endsWith('/media/fetch'))return normal(request);if(failure==='network')throw new Error('Local network interruption');if(failure==='forbidden')return{status:403,data:{error:{code:'FORBIDDEN',message:'Arquivo <não disponível>'}}};return{data:{message:{...message,id:failure==='wrong-id'?'other':'audio',conversationId:failure==='wrong-conversation'?'foreign-conversation':'conversation'}}};});
    await f.api.fetchPendingMedia('audio');assert.equal(f.requests.filter(request=>request.url.endsWith('/media/fetch')).length,1);assert.ok(f.state.mediaFetchErrors.get('audio'));assert.equal(f.state.syncError,'');assert.equal(f.state.fetchingMedia.size,0);assert.equal(f.state.messages.get('conversation').messages[0].media,null);assert.match(f.api.renderMedia(message),/role="alert"/);assert.match(f.api.renderMedia(message),/Tentar carregar novamente/);assert.doesNotMatch(f.api.renderMedia(message),/<não disponível>/);
    f.handler(null);await f.api.fetchPendingMedia('audio');assert.equal(f.requests.filter(request=>request.url.endsWith('/media/fetch')).length,2);assert.equal(f.state.mediaFetchErrors.has('audio'),false);assert.equal(f.state.messages.get('conversation').messages[0].media.url,'/api/messages/audio/media');assert.equal(f.requests.some(request=>request.method==='POST' && /\/conversations\/.*\/(messages|media)$/.test(request.url)),false);
  }
});

test('late media failures cannot affect a new user, role or an attendance transferred out of scope',async()=>{
  for(const change of ['account','role','transfer']){
    const f=fixture(),message=f.state.messages.get('conversation').messages[0],response=deferred();Object.assign(message,{type:'sticker',media:null,mediaPending:true,mediaRetryable:true});f.handler(async(request,normal)=>request.url.endsWith('/media/fetch')?await response.promise:normal(request));const operation=f.api.fetchPendingMedia('audio');await until(()=>f.requests.length===1);const oldPending=f.state.fetchingMedia;
    const data=f.bootstrap(change==='account'?f.bob:change==='role'?{...f.alice,role:'admin'}:f.alice);if(change==='transfer')data.conversations.find(item=>item.id==='conversation').assigneeId='bob';f.api.setBootstrap(data);if(change!=='transfer'){assert.notEqual(f.state.fetchingMedia,oldPending);f.state.fetchingMedia.add('new-request');f.state.mediaFetchErrors.set('new-message','New session error');}
    response.resolve({status:401,data:{error:{code:'AUTH_REQUIRED',message:'Expired old request'}}});await operation;assert.ok(f.state.user);assert.equal(f.state.mediaFetchErrors.has('audio'),false);if(change!=='transfer'){assert.equal(f.state.fetchingMedia.has('new-request'),true);assert.equal(f.state.mediaFetchErrors.get('new-message'),'New session error');}assert.equal(f.state.syncError,'');
  }
});

test('repeated media clicks share one request and non-current or unauthorized messages are not fetched',async()=>{
  const f=fixture(),message=f.state.messages.get('conversation').messages[0],response=deferred();Object.assign(message,{media:null,mediaPending:true,mediaRetryable:true});f.handler(async(request,normal)=>request.url.endsWith('/media/fetch')?await response.promise.then(()=>normal(request)):normal(request));const pending=f.api.fetchPendingMedia('audio');await until(()=>f.requests.length===1);await f.api.fetchPendingMedia('audio');await f.api.fetchPendingMedia('unknown');assert.equal(f.requests.length,1);response.resolve();await pending;
  f.state.conversations[0].assigneeId='bob';await f.api.fetchPendingMedia('audio');assert.equal(f.requests.length,1);
});

