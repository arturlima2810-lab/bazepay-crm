import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../app.js',import.meta.url),'utf8').replace('if (adminInviteRequested) checkAdminInviteLink(); else if (setupRequested) checkSetupLink(); else checkSession();','window.activityTest={state,renderActivity};');
function fixture(){
  const document={addEventListener(){},getElementById(){return null;}},window={location:{hostname:'crm.example.test',pathname:'/',hash:'',search:''},matchMedia:()=>({matches:false}),addEventListener(){}};
  vm.runInNewContext(source,{window,document,URLSearchParams,Date,Intl,setInterval:()=>1,requestAnimationFrame:()=>1},{filename:'app.js'});
  const api=window.activityTest,state=api.state;state.user={id:'master',role:'admin'};state.users=[state.user,{id:'actor',name:'Arthur'}];
  state.channels=[{id:'channel',name:'WhatsApp Arthur'}];state.contacts=[{id:'group-contact',name:'Grupo atual',chatType:'group'},{id:'direct-contact',name:'Contato atual',chatType:'direct'}];state.conversations=[{id:'group',channelId:'channel',contactId:'group-contact',assigneeId:'manager',chatType:'group',lastMessage:{senderName:'Último autor'}},{id:'direct',channelId:'channel',contactId:'direct-contact',assigneeId:'manager'}];
  const event={id:'event',actorId:'actor',conversationId:'group',kind:'message_received',description:'Mensagem recebida por Arthur',createdAt:'2026-12-24T12:00:00Z'};
  return{api,state,event};
}

test('message activity uses the exact sender snapshot and identifies group and channel without attributing it to the internal actor',()=>{
  const f=fixture(),html=f.api.renderActivity([{...f.event,context:{messageId:'exact-message',direction:'in',senderAvailable:true,senderName:'Camila <Seller>',senderId:'5511999999999@s.whatsapp.net',conversationName:'Equipe <Origem>',chatType:'group',channelName:'WhatsApp Arthur'}}]);
  assert.match(html,/Mensagem de Camila &lt;Seller&gt;/);assert.match(html,/Grupo: Equipe &lt;Origem&gt;/);assert.match(html,/Canal: WhatsApp Arthur/);assert.doesNotMatch(html,/Mensagem de Arthur|Por Arthur|WhatsApp WhatsApp|<Seller>|Último autor|Grupo atual/);assert.match(html,/data-open-conversation="group"/);
  assert.match(html,/<time class="activity-time" datetime="2026-12-24T12:00:00\.000Z">/);const context=/<div class="activity-context">([\s\S]*?)<\/div>/.exec(html)?.[1];assert.ok(context);assert.doesNotMatch(context,/<time/);
});

test('legacy events never guess the sender from actor, current contact, or most recent participant',()=>{
  const f=fixture(),html=f.api.renderActivity([{...f.event,context:{messageId:null,direction:'in',senderAvailable:false,senderName:null,senderId:null,conversationName:'Grupo atual',chatType:'group',channelName:'WhatsApp Arthur'}}]);
  assert.match(html,/Remetente não registrado/);assert.match(html,/Não disponível neste registro/);assert.match(html,/Grupo: Grupo atual/);assert.doesNotMatch(html,/Mensagem de Arthur|Por Arthur|Último autor/);
});

test('an exact phone identity is recognizable while an opaque LID is never presented as a person name',()=>{
  const f=fixture(),context={direction:'in',senderAvailable:true,senderName:null,conversationName:'Contato atual',chatType:'direct',channelName:'Canal comercial'};
  let html=f.api.renderActivity([{...f.event,conversationId:'direct',context:{...context,senderId:'5511988888888:2@s.whatsapp.net'}}]);assert.match(html,/Mensagem de \+5511988888888/);assert.match(html,/Conversa: Contato atual/);
  html=f.api.renderActivity([{...f.event,context:{...context,senderId:'123456789@lid'}}]);assert.match(html,/Remetente não registrado/);assert.doesNotMatch(html,/@lid|Mensagem de 123456789/);
});

test('internal actions include contact context and conversation links remain limited to currently authorized assignments',()=>{
  const f=fixture(),event={...f.event,conversationId:'direct',kind:'contact_updated',description:'Dados do contato atualizados.'};let html=f.api.renderActivity([event]);
  assert.match(html,/Dados do contato atualizados/);assert.match(html,/Por Arthur/);assert.match(html,/Conversa: Contato atual/);assert.match(html,/Canal: WhatsApp Arthur/);
  f.state.user={id:'different-manager',role:'manager'};html=f.api.renderActivity([event]);assert.doesNotMatch(html,/data-open-conversation=/);
});
