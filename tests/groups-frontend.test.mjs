import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const testSource=source.replace('if (adminInviteRequested) checkAdminInviteLink(); else if (setupRequested) checkSetupLink(); else checkSession();','window.groupTest={state,conversationName,messageSender,historyText,filteredConversations,renderConversationList,renderConversationHeader,renderMessage,renderDetails,renderDashboard,renderTeamDashboard,renderFunnel,reconcileMessages,mediaSignature,editContactModal};');

function fixture() {
  const nodes=new Map();
  const document={addEventListener(){},getElementById:id=>nodes.get(id) || null};
  const window={location:{hostname:'crm.example.test',pathname:'/',hash:'',search:''},addEventListener(){},matchMedia:()=>({matches:false})};
  vm.runInNewContext(testSource,{window,document,URLSearchParams,setInterval:()=>1,requestAnimationFrame:()=>1,Intl,Date},{filename:'app.js'});
  const api=window.groupTest,state=api.state;
  state.user={id:'admin-test',name:'Admin de teste',role:'admin',active:true};state.inboxResponsible='manager-test';
  state.users=[state.user,{id:'manager-test',name:'Responsável real',role:'manager',active:true}];
  state.channels=[{id:'channel-test',name:'Canal próprio',configured:true,status:'connected'}];
  const group={id:'group-contact',chatType:'group',name:'Equipe <Comercial>',externalId:'1200000000@g.us',phone:null,stage:'ativo',monthlyVolumeCents:99999999,createdAt:'2026-12-24T10:00:00Z'};
  const direct={id:'direct-contact',chatType:'direct',name:'Contato individual',phone:'+5511999999999',stage:'lead',monthlyVolumeCents:null};
  const conversation={id:'group-conversation',contactId:group.id,channelId:'channel-test',chatType:'group',assigneeId:'manager-test',unreadCount:1,lastMessageAt:'2026-12-24T11:00:00Z',lastMessage:{direction:'in',type:'text',text:'Olá',senderName:'Participante de teste'}};
  state.contacts=[group,direct];
  state.conversations=[conversation,{id:'direct-conversation',contactId:direct.id,channelId:'channel-test',assigneeId:'manager-test',chatType:'direct',lastMessage:{direction:'in',type:'text',text:'Olá'}}];
  const message={id:'message-test',conversationId:conversation.id,direction:'in',type:'text',text:'Mensagem real do contrato',createdAt:'2026-12-24T11:00:00Z',status:'received'};
  return {api,state,nodes,group,direct,conversation,message};
}

test('group subjects are searchable and escaped without becoming a phone or seller stage',()=>{
  const f=fixture(),html=f.api.renderConversationList(),header=f.api.renderConversationHeader(f.conversation);
  assert.match(html,/Equipe &lt;Comercial&gt;/);
  assert.match(html,/group-chip">Grupo/);
  assert.doesNotMatch(html,/<Comercial>|@g\.us/);
  assert.match(header,/Grupo · Canal próprio/);
  assert.doesNotMatch(header,/@g\.us/);
  f.state.query='comercial';assert.equal(f.api.filteredConversations().length,1);
  f.state.query='grupo';assert.equal(f.api.filteredConversations().length,1);
});

test('the first group message has a group fallback even before contact metadata arrives',()=>{
  const f=fixture();f.state.contacts=[];f.state.conversations=[f.conversation];
  const list=f.api.renderConversationList(),header=f.api.renderConversationHeader(f.conversation),details=f.api.renderDetails(f.conversation);
  assert.match(list,/Grupo WhatsApp/);assert.match(list,/group-chip">Grupo/);
  assert.match(header,/Grupo WhatsApp/);assert.match(details,/Informações do grupo/);
  assert.doesNotMatch(list+header+details,/undefined|null|Contato sem nome|Lead novo|@g\.us/);
  f.state.contacts=[{...f.group,name:f.group.externalId}];
  assert.equal(f.api.conversationName(f.conversation),'Grupo WhatsApp');
});

test('incoming group messages identify the sender with escaped name, phone or participant ID',()=>{
  const f=fixture(),m=f.message;
  assert.match(f.api.renderMessage({...m,senderName:'Ana <img src=x onerror=alert(1)>'}),/Ana &lt;img/);
  assert.doesNotMatch(f.api.renderMessage({...m,senderName:'Ana <img src=x>'}),/<img src=x>/);
  assert.equal(f.api.messageSender({...m,senderId:'5511999999999:4@s.whatsapp.net'}),'+5511999999999');
  assert.equal(f.api.messageSender({...m,senderId:'123456789:2@lid'}),'Participante 123456789');
  assert.equal(f.api.messageSender({...m,senderId:'opaque-id'}),'Participante opaque-id');
  assert.equal(f.api.messageSender({...m,senderName:'private@example.test',senderId:'private@example.test'}),'Remetente não identificado');
});

test('direct conversations, outgoing messages and notes do not acquire participant labels',()=>{
  const f=fixture(),m={...f.message,senderName:'Participante de teste'};
  assert.equal(f.api.messageSender({...m,conversationId:'direct-conversation'}),'');
  assert.equal(f.api.messageSender({...m,direction:'out'}),'');
  assert.equal(f.api.messageSender({...m,direction:'system'}),'');
});

test('commercial dashboard and funnel count only individual contacts',()=>{
  const f=fixture(),dashboard={},funnel={};f.state.funnelMode='commercial';f.state.teamDashboardUser='manager-test';f.api.renderTeamDashboard(dashboard);f.api.renderFunnel(funnel);
  const values=[...dashboard.innerHTML.matchAll(/class="num [^"]*">([^<]+)</g)].map(m=>m[1]);
  assert.deepEqual(values,['1','0','1','0']);
  assert.match(dashboard.innerHTML,/Tarefas pendentes/);
  assert.match(funnel.innerHTML,/Etapas comerciais <span>1<\/span>/);assert.match(funnel.innerHTML,/Contato individual/);
  assert.doesNotMatch(funnel.innerHTML,/Equipe|group-contact|999\.999,99/);
  f.group.chatType='direct';assert.equal(f.api.conversationName(f.conversation),'Equipe <Comercial>');
  f.api.renderFunnel(funnel);assert.doesNotMatch(funnel.innerHTML,/group-contact/);
});

test('group details retain internal notes and admin transfer without commercial editing',()=>{
  const f=fixture();f.state.noteDrafts.set(f.conversation.id,'Rascunho <interno>');
  const details=f.api.renderDetails(f.conversation);
  assert.match(details,/Canal próprio/);assert.match(details,/Responsável real/);
  assert.match(details,/data-transfer="group-conversation"/);assert.match(details,/Salvar anotação/);
  assert.match(details,/Rascunho &lt;interno&gt;/);
  assert.doesNotMatch(details,/Volume|Nicho|Origem|Editar contato|data-edit-contact|Seller|Negócio|@g\.us/);
  f.api.editContactModal(f.group.id);assert.equal(f.state.modal,null);
});

test('sender refresh updates only the label and keeps the existing media player node',()=>{
  const f=fixture(),m={...f.message,type:'audio',senderName:'Nome atualizado',media:{url:'/api/messages/message-test/media',mimeType:'audio/ogg',size:1234}};
  let mediaReplacements=0;
  const media={set innerHTML(_value){mediaReplacements+=1;}},sender={},text={},time={},status={classList:{toggle(){}}};
  const node={dataset:{messageId:m.id},_mediaSignature:f.api.mediaSignature({...m,senderName:'Nome anterior'}),nextElementSibling:null,querySelector:selector=>({'.message-media':media,'.message-sender':sender,'.message-text':text,'.mt':time,'.message-status':status})[selector]};
  const container={querySelectorAll:selector=>selector==='[data-message-id]'?[node]:[],querySelector:()=>node,insertBefore(){assert.fail('The same message must keep its position');}};
  f.nodes.set('msgs',container);f.state.messages.set(m.conversationId,{messages:[m],hasMore:false});
  f.api.reconcileMessages(m.conversationId);
  assert.equal(sender.textContent,'Nome atualizado');assert.equal(sender.hidden,false);assert.equal(mediaReplacements,0);
});

test('history progress uses safe real counters and never promises every message was imported',()=>{
  const f=fixture(),channel=f.state.channels[0];
  channel.history={status:'syncing',received:12};assert.equal(f.api.historyText(channel),'Recebendo histórico disponível · 12 mensagens processadas');
  for(const status of ['requested','partial','paused','complete','unavailable','error']) {
    channel.history={status,received:0,error:'<private-provider-detail>'};
    const label=f.api.historyText(channel);assert.ok(label);assert.doesNotMatch(label,/todo|histórico completo|private-provider-detail/i);
  }
  channel.history={status:'complete',received:-1};assert.doesNotMatch(f.api.historyText(channel),/processadas/);
  channel.history={status:'idle',received:0};assert.equal(f.api.historyText(channel),'');
  channel.history={status:'idle',groupDiscovery:'complete',groups:3,groupDiscoveryTotal:3};
  assert.equal(f.api.historyText(channel),'Inventário de grupos recebido · 3 grupos identificados');
  assert.doesNotMatch(f.api.historyText(channel),/mensagens|histórico completo/);
});
