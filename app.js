(() => {
  'use strict';

  if (window.location.hostname === 'arturlima2810-lab.github.io') {
    window.location.replace('https://bazepay-crm-gerentes-ohpd.onrender.com/' + window.location.hash);
    return;
  }

  let setupToken = null;
  let setupRequested = false;
  let adminInviteToken = null;
  let adminInviteRequested = false;
  let adminInviteReady = false;
  let adminInviteSubmitting = false;
  let authRenderId = 0;
  let registrationAvailable = false;
  const isRegistrationPath = () => window.location.pathname.replace(/\/+$/, '') === '/cadastro';
  {
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    adminInviteRequested = fragment.has('admin-invite');
    if(adminInviteRequested) {
      adminInviteToken=fragment.get('admin-invite') || '';
      window.history.replaceState(null,'',window.location.pathname+window.location.search);
    }
    setupRequested = !adminInviteRequested && fragment.has('setup');
    if (setupRequested) {
      setupToken = fragment.get('setup') || '';
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
      fragment.delete('setup');
    }
  }

  const $ = id => document.getElementById(id);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const path = value => encodeURIComponent(String(value));
  const stages = [
    ['lead', 'Lead novo', '#7d9690'], ['conversa', 'Em conversa', '#b3cbc2'],
    ['onboarding', 'Onboarding', '#40FFBC'], ['ativo', 'Seller ativo', '#23C48E'], ['perdido', 'Perdido', '#ff7a85']
  ];
  const views = [['dash','Painel'],['inbox','Conversas'],['funil','Funil'],['agenda','Agenda'],['equipe','Equipe'],['conexoes','Conexões'],['tickets','Chamados'],['treinamento','Treinamento']];
  const icons = {
    treinamento:'<rect x="3" y="4" width="18" height="16" rx="3"/><path d="m10 8 6 4-6 4z"/>',
    conexoes:'<path d="m9 15 6-6M8 10l-3 3a4 4 0 0 0 6 6l3-3M10 8l3-3a4 4 0 0 1 6 6l-3 3"/>',
    more:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
    sidebar:'<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16M13 9h4M13 13h4"/>',
    dash:'<path d="M4 13h6V4H4zM14 20h6v-9h-6zM4 20h6v-3H4zM14 4v3h6V4z"/>',
    inbox:'<path d="M20 11.5a8 8 0 0 1-11.6 7.1L4 20l1.4-4.2A8 8 0 1 1 20 11.5z"/>',
    funil:'<path d="M4 5h16M7 10h10M10 15h4M11.5 20h1"/>',
    agenda:'<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M4 10h16M9 3v4M15 3v4"/>',
    equipe:'<circle cx="9" cy="8" r="3"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0M16 5.5a3 3 0 0 1 0 5.6M18 14.2a5.5 5.5 0 0 1 2.5 4.8"/>',
    tickets:'<path d="M8 4h8a2 2 0 0 1 2 2v14l-6-3-6 3V6a2 2 0 0 1 2-2z"/><path d="M9 8h6M9 12h4"/>',
    search:'<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    send:'<path d="M4 12 20 4l-6 16-3-7z"/>', back:'<path d="M15 5l-7 7 7 7"/>',
    info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    check:'<path d="M5 12.5 9.5 17 19 7.5"/>', money:'<rect x="3" y="6" width="18" height="12" rx="3"/><circle cx="12" cy="12" r="2.5"/>',
    users:'<circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/>',
    target:'<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/>',
    clock:'<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    clip:'<path d="m20 11-8.5 8.5a5 5 0 0 1-7-7L13 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L14 7"/>'
  };
  const svg = key => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[key] || icons.info}</svg>`;
  const initials = name => String(name || '?').trim().split(/\s+/).slice(0,2).map(s => s[0]).join('').toUpperCase();
  const avatar = (name, size = '') => `<span class="av ${size}">${esc(initials(name))}</span>`;
  const stage = key => stages.find(s => s[0] === key) || stages[0];
  const money = cents => Number.isSafeInteger(cents) ? new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(cents / 100) : 'Não informado';
  const date = value => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleDateString('pt-BR') : 'Sem data';
  const dateTime = value => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'}) : 'Sem data';
  const time = value => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'}) : '';
  const statusLabels = {sending:'Enviando',accepted:'Aceita pelo servidor',sent:'Enviada',delivered:'Entregue',read:'Lida',failed:'Falha no envio',unknown:'Status não informado',received:'Recebida'};
  const mediaLabels = {image:'Foto',audio:'Áudio',video:'Vídeo',document:'Documento',sticker:'Figurinha'};
  const mediaTypes = new Set(Object.keys(mediaLabels));
  const fileSize = bytes => bytes!==null && bytes!==undefined && Number.isFinite(Number(bytes)) && Number(bytes)>=0 ? Number(bytes)>=1048576 ? `${(Number(bytes)/1048576).toLocaleString('pt-BR',{maximumFractionDigits:1})} MiB` : Number(bytes)>=1024 ? `${Math.ceil(Number(bytes)/1024)} KiB` : `${Number(bytes)} B` : 'Tamanho não informado';
  const errorText = error => typeof error==='string' ? error : error?.message || '';
  const mediaUrl = message => message?.media?.url === `/api/messages/${path(message.id)}/media` ? message.media.url : null;
  const connectionLabels = {disconnected:'Desconectado',connecting:'Conectando',qr:'Aguardando QR',pairing:'Aguardando código',connected:'Conectado',error:'Erro na conexão'};
  const state = {
    user:null, users:[], channels:[], contacts:[], conversations:[], tasks:[], activity:[],
    view:'dash', dashboardUser:'all', inboxResponsible:'', adminTeamSection:null, activeConversation:null, channelFilter:'all', filter:'all', query:'',
    messages:new Map(), drafts:new Map(), noteDrafts:new Map(), requests:new Map(), mediaDrafts:new Map(),
    refreshing:false, syncError:'', lastSync:null, backendUnavailable:false, showInfo:false,
    modal:null, modalReturnFocus:null, qrTimer:null, qrBusy:null, sending:new Set(), reading:new Set(), epoch:0, forceMessageBottom:false,
    eventSource:null, refreshTimer:null, pendingRefresh:false, fetchingMedia:new Set(), mediaFetchErrors:new Map(), historyRequests:new Set(), historyNotices:new Map(), approvingUsers:new Set()
  };
  Object.assign(state,{tickets:[],activeTicket:null,ticketDetails:new Map(),ticketLoads:new Map(),ticketErrors:new Map(),ticketComments:new Map(),ticketCommentRequests:new Map(),ticketAdminDrafts:new Map(),ticketMutations:new Set(),ticketCreateDraft:{title:'',description:'',priority:'normal',contactId:'',requestId:null,signature:null},ticketFilters:{status:'all',department:'',priority:'',creator:''}});
  const ticketStatuses={open:'Aberto',in_progress:'Em andamento',waiting:'Aguardando',resolved:'Resolvido'};
  const ticketPriorities={normal:'Normal',high:'Alta',urgent:'Urgente'};
  const workflowStatuses={open:'Aberto',triage:'Em triagem',assigned:'Encaminhado ao responsável',development:'Em desenvolvimento',waiting_third_party:'Aguardando terceiro',waiting_seller:'Aguardando seller',validation:'Em validação',resolved:'Resolvido',closed:'Encerrado'};
  const workflowPriorities={low:'Baixa',normal:'Normal',high:'Alta',urgent:'Urgente',critical:'Crítica'};
  const ticketCategories={technical:'Problemas técnicos',payments:'Pagamentos',withdrawals:'Saques',integrations:'Integrações',api_webhooks:'API e webhooks',registration:'Cadastro e aprovação',financial:'Financeiro',compliance:'Compliance',other:'Outros'};
  state.ticketEvidence=new Map();
  const ticketClosed=t=>['resolved','closed'].includes(t?.workflowStatus||t?.status);
  const adminTicketStatuses=t=>t?.workflowStatus?workflowStatuses:ticketStatuses;
  const adminTicketPriorities=t=>t?.workflowPriority?workflowPriorities:ticketPriorities;
  const ticketDepartments=['Triagem','Suporte ao seller','Operações','Financeiro','Tecnologia'];
  state.operations=null;state.funnelMode='operational';state.funnelResponsible='all';
  function resetFunnelFilters(){state.funnelFrom='';state.funnelTo='';state.funnelCommercialStage='all';state.funnelPeriodExpanded=null;state.funnelMobileStage={operational:'',commercial:''};}
  resetFunnelFilters();
  function resetConnections(){state.connectionsSection='whatsapp';state.connectionFilter='all';state.integrationItems=[];state.integrationLoaded=false;state.integrationLoading=false;state.integrationLoadedAt=0;state.integrationError='';state.integrationDeliveries=new Map();state.integrationMutations=new Set();state.integrationGeneration=(state.integrationGeneration || 0)+1;}
  resetConnections();
  const operationalStages=[['novo','Novo','#7d9690'],['em_conversa','Em conversa','#40FFBC'],['aguardando','Aguardando resposta','#ffd166'],['inativo','Inativo','#8aa39b']];
  const isAdmin = () => state.user?.role === 'admin';
  const operationalUI=typeof window.CrmOperationalUI==='function'?window.CrmOperationalUI({state,api,esc,path,dateTime,openModal,closeModal,refresh,renderShell,renderView,toast,openTicket,openConversation:id=>selectConversation(id,{selectResponsible:true}),messageTicket:openMessageTicket,conversationChannel:id=>channelFor(state.conversations.find(c=>c.id===id))?.name}):null;
  const availableViews=()=>state.user?.developerOnly?[["desenvolvimento","Desenvolvimento"],["equipe","Minha conta"]]:[...views,...(operationalUI?.navigation() || [])];
  function normalizeAuthorizedView(){if(state.user && !availableViews().some(([id])=>id===state.view))state.view=state.user.developerOnly?'desenvolvimento':'dash';}
  const viewLabel=(key,label)=>!isAdmin()?({equipe:'Minha conta',conexoes:'Meu WhatsApp',tickets:'Meus chamados'}[key] || label):label;
  const isPendingUser = user => user?.approvalStatus === 'pending';
  const isArchivedUser = user => Boolean(user?.archivedAt);
  const accountStatusLabel=user=>isArchivedUser(user)?'Removido':user?.active?'Acesso ativo':isPendingUser(user)?'Aguardando liberação':user?.role==='admin'?'Acesso inativo':'Acesso pausado';
  state.adminPeopleFilter='active';state.userAdminMutations=new Set();
  state.teamDashboardUser=null;state.teamDashboardMode='metrics';
  state.sellerActivations=new Set();state.sellerActivationErrors=new Map();
  state.trainingLesson='';
  state.teamSidebarExpanded=false;state.ticketQuery='';
  const contactFor = c => state.contacts.find(x => x.id === c?.contactId);
  const channelFor = c => state.channels.find(x => x.id === c?.channelId);
  const userFor = id => state.users.find(x => x.id === id) || (state.user?.id === id ? state.user : null);
  const channelOwnerName = channel => channel?.managerName || userFor(channel?.managerId)?.name || channel?.name || 'Responsável não informado';
  const channelLabel = channel => channel ? `${channelOwnerName(channel)} · ${channel.displayPhone || channel.name || 'Número não informado'}` : 'Sem canal';
  const conversationForContact = id => state.conversations.find(c => c.contactId === id);
  const activeConversation = () => state.conversations.find(c => c.id === state.activeConversation);
  const isGroupContact = contact => contact?.chatType === 'group' || /@g\.us$/i.test(String(contact?.externalId || ''));
  const isGroupConversation = conversation => conversation?.chatType === 'group' || isGroupContact(contactFor(conversation));
  const directContacts = () => state.contacts.filter(contact => !isGroupContact(contact) && !isGroupConversation(conversationForContact(contact.id)));
  function conversationName(conversation) {
    const contact=contactFor(conversation),name=String(contact?.name || '').trim();
    if(isGroupConversation(conversation)) return name && !/@g\.us$/i.test(name) && name!==contact?.externalId ? name : 'Grupo WhatsApp';
    return name && !/^(contato whatsapp|contato sem nome|atendimento whatsapp)$/i.test(name) && !/@(lid|s\.whatsapp\.net|c\.us|hosted|hosted\.lid)$/i.test(name) ? name : contact?.phone || 'Contato sem nome';
  }
  function messageSender(message) {
    if(message.direction!=='in' || !isGroupConversation(state.conversations.find(c=>c.id===message.conversationId))) return '';
    const name=String(message.senderName || '').trim();
    if(name && !name.includes('@')) return name.slice(0,120);
    const id=String(message.senderId || '').trim();
    const phone=/^(\d{6,20})(?::\d+)?@(s\.whatsapp\.net|c\.us|hosted)$/i.exec(id);
    if(phone) return `+${phone[1]}`;
    const lid=/^(\d{1,30})(?::\d+)?@(lid|hosted\.lid)$/i.exec(id);
    if(lid) return `Participante ${lid[1]}`;
    if(/^\+?\d{6,20}$/.test(id)) return `+${id.replace(/^\+/,'')}`;
    if(/^[a-z\d._:-]{1,80}$/i.test(id)) return `Participante ${id}`;
    return 'Remetente não identificado';
  }
  function historyText(channel) {
    const history=channel?.history;
    if(!history || typeof history!=='object') return '';
    const labels={requested:'Solicitação de histórico enviada ao celular',syncing:'Recebendo histórico disponível',partial:'Lote recebido; podem existir mensagens anteriores',paused:'Sincronização pausada no WhatsApp',complete:'Lote concluído pelo WhatsApp; podem existir mensagens não disponibilizadas',unavailable:'Histórico indisponível nesta solicitação',error:'Falha ao sincronizar o histórico; tente novamente depois'};
    const parts=[];
    if(typeof history.status==='string' && history.status!=='idle') {
      const count=Number.isSafeInteger(history.received) && history.received>=0 ? ` · ${history.received.toLocaleString('pt-BR')} ${history.received===1?'mensagem processada':'mensagens processadas'}` : '';
      parts.push((labels[history.status] || 'Estado do histórico não informado')+count);
    }
    const discoveryLabels={requested:'Buscando grupos deste número',complete:'Inventário de grupos recebido',partial:'Inventário de grupos parcialmente recebido',unavailable:'Inventário de grupos indisponível',error:'Não foi possível atualizar o inventário de grupos'};
    if(discoveryLabels[history.groupDiscovery]) {
      const count=Number.isSafeInteger(history.groups) && history.groups>=0 ? ` · ${history.groups.toLocaleString('pt-BR')} ${history.groups===1?'grupo identificado':'grupos identificados'}` : '';
      parts.push(discoveryLabels[history.groupDiscovery]+count);
    }
    return parts.join(' · ');
  }
  const historyNotice = (channel,key) => historyText(channel) || state.historyNotices.get(key) || '';
  const connected = channel => channel?.status === 'connected' || (channel?.configured === true && !channel?.status);
  const whatsappSummary=channels=>{const count=channels.filter(connected).length;return `${count} ${count===1?'conectado':'conectados'} de ${channels.length} ${channels.length===1?'número':'números'}`;};
  const channelStatus = channel => channel?.status || (channel?.configured ? 'connected' : 'disconnected');
  const waiting = conversation => conversation.lastMessage?.direction === 'in';
  const unread = () => state.conversations.reduce((n,c) => n + (Number(c.unreadCount) || 0), 0);
  const empty = text => `<div class="empty-block">${esc(text)}</div>`;
  const mobileQuery = '(max-width:850px), (max-width:1024px) and (max-height:500px)';
  const isMobileLayout = () => window.matchMedia(mobileQuery).matches;
  let viewportFrame = null, viewportBaseHeight = 0, viewportLastWidth = 0;
  let chatHistoryPushed = false, chatHistoryBackPending = false;
  function syncMobileClasses() {
    document.body.classList.toggle('crm-authenticated',Boolean(state.user));
    const mobileChat=Boolean(state.user && isMobileLayout() && state.view==='inbox' && state.activeConversation);
    document.body.classList.toggle('crm-chat-open',mobileChat);
    if(mobileChat)pushChatHistory();
    const profileContext=Boolean(isAdmin() && state.view==='equipe' && state.teamDashboardUser);if(!profileContext)state.teamSidebarExpanded=false;
    const profile=profileContext && !isMobileLayout();
    document.body.classList.toggle('sidebar-compact',profile && !state.teamSidebarExpanded);
    const toggle=$('sidebarToggle');if(toggle){const label=state.teamSidebarExpanded?'Recolher navegação':'Expandir navegação';toggle.hidden=!profile;toggle.setAttribute('aria-expanded',String(Boolean(state.teamSidebarExpanded)));toggle.setAttribute('aria-label',label);toggle.setAttribute('title',label);if(!toggle.innerHTML)toggle.innerHTML=svg('sidebar');}
  }
  function updateViewport() {
    viewportFrame=null;
    const viewport=window.visualViewport;
    if(viewport && viewport.scale>1.05) return;
    const height=Math.round(viewport?.height || window.innerHeight),width=Math.round(viewport?.width || window.innerWidth);
    if(Math.abs(width-viewportLastWidth)>50) viewportBaseHeight=height;
    viewportLastWidth=width;viewportBaseHeight=Math.max(viewportBaseHeight,height);
    const focused=document.activeElement;
    const editable=focused instanceof HTMLElement && focused.matches('textarea,input:not([type=file]):not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit])') && !focused.readOnly;
    document.documentElement.style.setProperty('--app-height',`${height}px`);
    document.documentElement.style.setProperty('--viewport-top',`${Math.max(0,Math.round(viewport?.offsetTop || 0))}px`);
    document.body.classList.toggle('crm-keyboard-open',Boolean(isMobileLayout() && editable && viewportBaseHeight-height>120));
    syncMobileClasses();
    if(editable && (state.modal || $('authRoot').contains(focused))) focused.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  function queueViewportUpdate() {if(viewportFrame===null) viewportFrame=requestAnimationFrame(updateViewport);}
  function pushChatHistory() {
    if(!isMobileLayout() || chatHistoryPushed || chatHistoryBackPending) return;
    try {window.history.pushState({crmChat:true},'');chatHistoryPushed=true;} catch (_) { /* The in-app back button remains available. */ }
  }
  function retireChatHistory() {
    if(!chatHistoryPushed) return;
    chatHistoryPushed=false;chatHistoryBackPending=true;
    try {window.history.back();} catch (_) {chatHistoryBackPending=false;}
  }
  function leaveChat({navigateBack=true}={}) {
    if(navigateBack) retireChatHistory(); else chatHistoryPushed=false;
    state.activeConversation=null;state.showInfo=false;
    if(state.modal) closeModal();
    if(state.user) {renderShell();renderView();}
    syncMobileClasses();
  }
  function modalFocusable() {
    return [...$('sheet').querySelectorAll('a[href],button,input,select,textarea,[tabindex]')].filter(el=>!el.matches(':disabled') && el.tabIndex>=0 && el.getClientRects().length>0 && !el.closest('[hidden]'));
  }

  class ApiError extends Error {
    constructor(message, status = 0, code = '') { super(message); this.status = status; this.code = code; }
  }
  const signedOutKey='crm_signed_out';
  function readSignedOut(){try{return window.localStorage?.getItem(signedOutKey)==='true';}catch(_){return false;}}
  let locallySignedOut=readSignedOut(),logoutNeedsRevocation=locallySignedOut,logoutRequest=null,logoutDeviceId=null;
  const pendingApiRequests=new Set();
  function persistSignedOut(value){try{if(value)window.localStorage?.setItem(signedOutKey,'true');else window.localStorage?.removeItem(signedOutKey);return readSignedOut()===value;}catch(_){return false;}}
  function cancelApiRequests(predicate=()=>true){for(const request of pendingApiRequests)if(predicate(request))request.cancel();}
  function clearSignedOut(){locallySignedOut=false;logoutNeedsRevocation=false;persistSignedOut(false);}
  async function revokeLogout(){
    if(!logoutNeedsRevocation)return;
    if(logoutRequest)return logoutRequest;
    const epoch=state.epoch,deviceId=logoutDeviceId||window.CrmNotifications?.getDeviceId?.();
    logoutRequest=(async()=>{await api('/api/auth/logout',{method:'POST',body:deviceId?{deviceId}:{},timeoutMs:5000,logoutCleanup:true});if(epoch===state.epoch&&locallySignedOut)logoutNeedsRevocation=false;})();
    try{await logoutRequest;}finally{logoutRequest=null;}
  }
  function logoutLocally(){
    logoutDeviceId=window.CrmNotifications?.getDeviceId?.()||null;
    locallySignedOut=true;logoutNeedsRevocation=true;
    const persisted=persistSignedOut(true);
    endSession(persisted?'Você saiu da conta neste aplicativo.':'Você saiu neste aplicativo. Reconecte para confirmar a saída no servidor.');
    revokeLogout().catch(()=>{});
  }
  function resumeLogout(){
    if(readSignedOut()&&!locallySignedOut){locallySignedOut=true;logoutNeedsRevocation=true;endSession('Você saiu da conta neste aplicativo.');}
    if(locallySignedOut&&logoutNeedsRevocation&&!state.user)revokeLogout().catch(()=>{});
  }
  let mutatingRequests=0;
  window.CrmCanApplyUpdate=()=>{
    if(operationalUI?.hasPendingWork() || mutatingRequests || setupToken || adminInviteToken || adminInviteSubmitting || state.modal || state.sending.size || state.approvingUsers.size || state.userAdminMutations.size || state.sellerActivations.size)return false;
    if(state.ticketEvidence.size || state.ticketCreateDraft.messageId || state.ticketMutations.size || state.ticketAdminDrafts.size || state.ticketCreateDraft.title.trim() || state.ticketCreateDraft.description.trim() || state.ticketCreateDraft.contactId || state.ticketCreateDraft.priority!=='normal' || [...state.ticketComments.values()].some(text=>String(text || '').trim()))return false;
    if(state.view==='inbox' && state.activeConversation)return false;
    if([...state.drafts.values(),...state.noteDrafts.values()].some(value=>String(value || '').trim()))return false;
    if([...state.mediaDrafts.values()].some(draft=>draft.file || String(draft.caption || '').trim() || ['reading','sending'].includes(draft.status)))return false;
    if(document.querySelector?.('dialog[open], form[data-busy="true"]'))return false;
    if([...($('authRoot')?.querySelectorAll?.('input,textarea') || [])].some(input=>String(input.value || '').trim()))return false;
    if(document.activeElement?.matches?.('input,textarea,[contenteditable="true"]'))return false;
    if([...(document.querySelectorAll?.('audio,video') || [])].some(player=>player.paused===false && !player.ended))return false;
    return true;
  };
  async function api(url, options = {}) {
    const mutating=['POST','PATCH','PUT','DELETE'].includes(String(options.method || 'GET').toUpperCase());
    if(mutating)mutatingRequests+=1;
    const controller=typeof AbortController==='function'?new AbortController():null;
    const defaultTimeout=mutating?(/\/api\/conversations\/[^/]+\/media$/.test(url)?90000:45000):15000;
    const timeout=Number.isFinite(options.timeoutMs)&&options.timeoutMs>0?Math.min(options.timeoutMs,90000):defaultTimeout;
    let timer,rejectRequest;
    const interrupted=new Promise((_,reject)=>{rejectRequest=reject;});
    const request={logoutCleanup:options.logoutCleanup===true,cancel(){rejectRequest(new ApiError('A operação foi interrompida.',0,'CANCELLED'));controller?.abort();}};
    pendingApiRequests.add(request);
    try {
    if(typeof setTimeout==='function')timer=setTimeout(()=>{rejectRequest(new ApiError(mutating?'Não foi possível confirmar a operação. Confira o resultado antes de tentar novamente.':'O servidor demorou a responder. Verifique a conexão e tente atualizar novamente.',0,'NETWORK_TIMEOUT'));controller?.abort();},timeout);
    return await Promise.race([(async()=>{
    let response;
    try {
      response = await fetch(url, {
        method:options.method || 'GET', credentials:'same-origin', cache:'no-store',
        headers:{Accept:'application/json', ...(options.body !== undefined ? {'Content-Type':'application/json'} : {})},
        ...(options.body !== undefined ? {body:JSON.stringify(options.body)} : {}),...(controller?{signal:controller.signal}:{})
      });
    } catch (_) { throw new ApiError(mutating?'Não foi possível confirmar a operação. Ao conectar ao servidor, confira o resultado antes de tentar novamente.':'Não foi possível conectar ao servidor. Verifique sua conexão e tente novamente.', 0, 'NETWORK'); }
    let data;
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      throw new ApiError('Este endereço não disponibiliza o servidor do CRM. Abra a URL do servidor da aplicação; o GitHub Pages hospeda somente os arquivos da interface.', response.status, 'NO_BACKEND');
    }
    try { data = await response.json(); }
    catch (_) { throw new ApiError('O servidor respondeu em um formato inválido.', response.status, 'INVALID_RESPONSE'); }
    if (!response.ok) throw new ApiError(data?.error?.message || 'A operação não foi concluída. Tente novamente.', response.status, data?.error?.code || '');
    return data;
    })(),interrupted]);
    } finally {if(typeof clearTimeout==='function')clearTimeout(timer);pendingApiRequests.delete(request);if(mutating){mutatingRequests-=1;window.CrmPwaTryApplyUpdate?.();}}
  }

  let toastTimer;
  function toast(message) {
    $('toast').querySelector('span').textContent = message;
    $('toast').classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $('toast').classList.remove('show'), 4000);
  }
  function showError(error, form) {
    if (error.status === 401 && state.user) { endSession('Sua sessão expirou. Entre novamente.'); return; }
    const target = form?.querySelector('.form-error');
    if (target) target.textContent = error.message;
    else { state.syncError = error.message; renderShell(); }
  }
  function endSession(message = '') {
    cancelApiRequests();
    resetTraining();
    window.CrmNotificationUser=null;
    window.CrmNotifications?.setSession(null);
    stopRealtime();
    retireChatHistory();
    state.epoch += 1;
    closeModal();
    state.user = null;operationalUI?.reset();
    for (const key of ['users','channels','contacts','conversations','tasks','activity']) state[key] = [];
    state.messages.clear(); state.drafts.clear(); state.noteDrafts.clear(); state.requests.clear();
    for (const draft of state.mediaDrafts.values()) if (draft.previewUrl) URL.revokeObjectURL(draft.previewUrl);
    state.mediaDrafts.clear();
    state.sending.clear(); state.reading.clear();
    state.sellerActivations=new Set();state.sellerActivationErrors=new Map();
    state.fetchingMedia=new Set();state.mediaFetchErrors=new Map(); state.historyRequests.clear(); state.historyNotices.clear(); state.approvingUsers.clear();
    state.userAdminMutations.clear();state.adminPeopleFilter='active';state.teamDashboardUser=null;state.teamDashboardMode='metrics';state.teamSidebarExpanded=false;
    resetTickets();
    state.operations=null;state.funnelMode='operational';state.funnelResponsible='all';resetFunnelFilters();agendaReset();resetConnections();
    state.activeConversation = null; state.dashboardUser='all'; state.inboxResponsible='';state.adminTeamSection=null;state.channelFilter='all';state.filter='all';state.query=''; state.syncError = ''; state.lastSync = null;
    $('app').hidden = true; $('authRoot').hidden = false;
    for (const id of ['view','nav','bn','nums','menu','meBtn']) $(id).innerHTML='';
    $('accountLabel').textContent='';
    if(isRegistrationPath() && !setupRequested) renderRegistration(message); else renderLogin(message);
    syncMobileClasses();queueViewportUpdate();
  }
  function renderLogin(message = '', unavailable = state.backendUnavailable) {
    authRenderId+=1;registrationAvailable=false;
    $('authRoot').innerHTML = authFrame(`<div class="card auth-card auth-entry-card"><h1>Entrar</h1><p>Acesse suas conversas e tarefas.</p>
      ${unavailable ? `<div class="notice warn login-status">Este endereço precisa do servidor do CRM. O GitHub Pages não executa login, banco de dados nem a conexão com o WhatsApp. Abra a URL do servidor publicada para sua operação.</div>` : ''}
      <form id="loginForm" class="form-grid" novalidate><label class="field">E-mail<input name="email" type="email" autocomplete="username" required maxlength="254"></label><label class="field">Senha<input name="password" type="password" autocomplete="current-password" required></label><div class="form-error" id="loginFormError" role="alert">${esc(message)}</div><button class="btn pri" type="submit">Entrar</button></form>
      <div class="auth-links"><a href="/cadastro">Criar acesso de gerente</a>${unavailable?'<button class="auth-text-button" data-action="check-server">Verificar servidor</button>':''}</div></div>`,'login');
  }
  function authFrame(card,mode) {
    return `<div class="auth-shell"><section class="auth-story" aria-label="BazePay CRM"><div class="brand auth-brand"><img class="auth-official-logo" src="/brand/logo-dark.svg" width="176" height="46" alt="BazePay"><span class="auth-brand-caption">CRM</span></div></section><section class="auth-form-column" aria-label="${mode==='admin-invite'?'Ativação de administrador':mode==='registration'?'Cadastro de gerente':'Acesso ao CRM'}">${card}</section></div>`;
  }
  function clearAdminInvitation() {
    adminInviteToken=null;adminInviteReady=false;
  }
  function renderAdminInviteMessage(title,message) {
    authRenderId+=1;registrationAvailable=false;clearAdminInvitation();
    $('app').hidden=true;$('authRoot').hidden=false;
    $('authRoot').innerHTML=authFrame(`<div class="card auth-card auth-entry-card"><h1 id="adminInviteTitle" tabindex="-1">${esc(title)}</h1><p>${esc(message)}</p><a class="btn pri" href="/">Ir para login</a></div>`,'admin-invite');
    $('adminInviteTitle').focus({preventScroll:true});syncMobileClasses();queueViewportUpdate();
  }
  function renderAdminInviteUnavailable() {
    renderAdminInviteMessage('Link não disponível','Este convite não está disponível. Solicite um novo link ao administrador master.');
  }
  async function checkAdminInviteLink() {
    if(!/^[a-f0-9]{64}$/i.test(adminInviteToken || '')) {renderAdminInviteUnavailable();return;}
    const renderId=++authRenderId;adminInviteReady=false;registrationAvailable=false;
    $('app').hidden=true;$('authRoot').hidden=false;
    $('authRoot').innerHTML=authFrame('<div class="card auth-card auth-entry-card"><h1>Verificando convite</h1><p role="status">Aguarde um instante…</p></div>','admin-invite');
    queueViewportUpdate();
    try {
      const result=await api('/api/admin-invitations/status',{method:'POST',body:{token:adminInviteToken}});
      if(renderId!==authRenderId)return;
      if(!result || typeof result.email!=='string' || !result.email || typeof result.name!=='string' || typeof result.activationRequired!=='boolean') {renderAdminInviteUnavailable();return;}
      if(!result.activationRequired) {renderAdminInviteMessage('Acesso já configurado',`Administrador master: ${result.email}. Entre com esse e-mail e a senha que você já utiliza.`);return;}
      adminInviteReady=true;
      $('authRoot').innerHTML=authFrame(`<div class="card auth-card auth-entry-card"><h1>Ativar acesso de administrador</h1><p>Administrador master</p><div class="registration-summary"><span>E-mail do convite</span><b>${esc(result.email)}</b></div><form id="adminInviteForm" class="form-grid" novalidate><label class="field">Nome<input name="name" required maxlength="120" autocomplete="name" value="${esc(result.name)}"></label><label class="field">Senha<input name="password" type="password" required minlength="12" maxlength="256" autocomplete="new-password" placeholder="Pelo menos 12 caracteres"></label><label class="field">Confirmar senha<input name="confirmPassword" type="password" required minlength="12" maxlength="256" autocomplete="new-password"></label><div class="form-error" id="adminInviteFormError" role="alert"></div><button class="btn pri" type="submit">Ativar acesso</button></form><div class="auth-links"><a href="/">Voltar para login</a></div></div>`,'admin-invite');
      queueViewportUpdate();
    } catch(_) {if(renderId===authRenderId)renderAdminInviteUnavailable();}
  }
  async function submitAdminInvitation(form,values) {
    if(!adminInviteToken || !adminInviteReady) {renderAdminInviteUnavailable();return;}
    if(adminInviteSubmitting)return;
    clearAuthValidation(form);
    const name=String(values.get('name') || '').trim();
    if(!name || name.length>120)authInvalid(form,'name','Informe seu nome com até 120 caracteres.');
    let password=String(values.get('password') || '');
    if(password.length<12 || password.length>256)authInvalid(form,'password','Use uma senha entre 12 e 256 caracteres.');
    if(password!==String(values.get('confirmPassword') || ''))authInvalid(form,'confirmPassword','As senhas precisam ser iguais.');
    const renderId=authRenderId;adminInviteSubmitting=true;
    let result;
    try {
      result=await api('/api/admin-invitations/activate',{method:'POST',body:{token:adminInviteToken,name,password}});
    } catch(error) {
      if(renderId!==authRenderId)return;
      if(error.code==='INVITATION_UNAVAILABLE' || [403,409].includes(error.status)) {renderAdminInviteUnavailable();return;}
      if(error.status===429)throw new ApiError('Houve muitas tentativas. Aguarde um pouco antes de tentar novamente.');
      throw new ApiError('Não foi possível confirmar a ativação. Confira a conexão e tente novamente.');
    } finally {
      password='';values.delete('password');values.delete('confirmPassword');
      form.querySelectorAll('input[type="password"]').forEach(input=>{input.value='';});
      adminInviteSubmitting=false;
    }
    if(renderId!==authRenderId)return;
    form.reset();form.replaceChildren();
    if(result?.activated!==true) {renderAdminInviteUnavailable();return;}
    renderAdminInviteMessage('Acesso ativado','Seu acesso de administrador master foi ativado. Entre com o e-mail do convite e a senha que você definiu.');
  }
  function renderRegistration(message='') {
    const renderId=++authRenderId;registrationAvailable=false;
    $('authRoot').innerHTML=authFrame(`<div class="card auth-card auth-entry-card"><h1>Criar acesso</h1><p>Envie seu cadastro para aprovação.</p><div class="panel-sub" id="registrationStatus" role="status">Verificando cadastro…</div><form id="registerForm" class="form-grid" novalidate><fieldset class="registration-fields" id="registrationFields" disabled><label class="field">Nome<input name="name" required maxlength="120" autocomplete="name"></label><label class="field">E-mail<input name="email" type="email" required maxlength="254" autocomplete="email"></label><label class="field">Senha<input name="password" type="password" required minlength="12" maxlength="256" autocomplete="new-password" placeholder="Pelo menos 12 caracteres"></label><label class="field">Confirmar senha<input name="confirmPassword" type="password" required minlength="12" maxlength="256" autocomplete="new-password"></label><button class="btn pri" type="submit">Criar acesso</button></fieldset><div class="form-error" id="registerFormError" role="alert">${esc(message)}</div></form><div class="auth-links"><span>Já tem conta?</span> <a href="/">Entrar</a></div></div>`,'registration');
    api('/api/registration/status').then(result=>{
      if(renderId!==authRenderId || state.user || !isRegistrationPath())return;
      registrationAvailable=result?.enabled===true;
      $('registrationFields').disabled=!registrationAvailable;
      $('registrationStatus').hidden=registrationAvailable;
      $('registrationStatus').textContent=registrationAvailable?'':'O cadastro está indisponível. Entre com uma conta existente.';
    }).catch(()=>{
      if(renderId!==authRenderId || state.user || !isRegistrationPath())return;
      $('registrationStatus').textContent='Não foi possível verificar o cadastro. Confira sua conexão e tente novamente.';
      const button=document.createElement('button');button.type='button';button.className='btn';button.dataset.action='retry-registration';button.textContent='Tentar novamente';$('registrationStatus').append(button);
    });
    queueViewportUpdate();
  }
  async function submitRegistration(form,values) {
    if(!registrationAvailable)throw new ApiError('O cadastro ainda não está disponível. Atualize a página e tente novamente.');
    clearAuthValidation(form);
    const name=String(values.get('name') || '').trim(),email=String(values.get('email') || '').trim();
    if(!name)authInvalid(form,'name','Preencha seu nome.');
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))authInvalid(form,'email','Informe um e-mail válido.');
    let password=String(values.get('password') || '');
    if(password.length<12 || password.length>256)authInvalid(form,'password','Use uma senha com pelo menos 12 caracteres.');
    if(password!==String(values.get('confirmPassword') || ''))authInvalid(form,'confirmPassword','As senhas precisam ser iguais.');
    const displayPhone=String(values.get('displayPhone') || '').trim();
    let result;
    try {
      result=await api('/api/auth/register',{method:'POST',body:{name,email,password,...(displayPhone?{displayPhone}:{})}});
    } catch(error) {
      const messages={EMAIL_EXISTS:'Este e-mail já possui uma conta. Use Já tenho conta. Entrar para acessar.',ALREADY_AUTHENTICATED:'Já existe uma conta conectada neste navegador. Abra Entrar para acessá-la ou saia dessa conta antes de criar outra.',REGISTRATION_RATE_LIMIT:'Houve muitas tentativas de cadastro. Aguarde um pouco e tente novamente.',REGISTRATION_UNAVAILABLE:'O cadastro de gerentes está indisponível neste momento.'};
      if(messages[error.code])throw new ApiError(messages[error.code],error.status,error.code);
      throw error;
    } finally {password='';values.delete('password');values.delete('confirmPassword');}
    if(!result?.user || result.user.role!=='manager' || result.approvalRequired!==true || result.user.active!==false || !isPendingUser(result.user))throw new ApiError('O servidor não confirmou a solicitação de acesso. Atualize a página antes de tentar entrar.');
    form.reset();form.replaceChildren();registrationAvailable=false;
    window.history.replaceState(null,'','/');
    renderRegistrationPending({name,email});
  }
  function renderRegistrationPending({name,email}) {
    authRenderId+=1;registrationAvailable=false;
    $('app').hidden=true;$('authRoot').hidden=false;
    $('authRoot').innerHTML=authFrame(`<div class="card auth-card auth-entry-card"><h1 id="registrationSentTitle" tabindex="-1">Cadastro enviado</h1><p>Aguarde a liberação do administrador para entrar.</p><div class="registration-summary"><b>${esc(name)}</b><span>${esc(email)}</span></div><a class="btn pri" href="/">Ir para login</a></div>`,'registration');
    $('registrationSentTitle').focus({preventScroll:true});syncMobileClasses();queueViewportUpdate();
  }
  async function submitLogin(form,values) {
    clearAuthValidation(form);
    const email=String(values.get('email') || '').trim();
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))authInvalid(form,'email','Informe seu e-mail para entrar.');
    let password=String(values.get('password') || '');
    if(!password)authInvalid(form,'password','Preencha sua senha.');
    let result;const epoch=state.epoch;
    try {if(locallySignedOut){try{await revokeLogout();}catch(_){throw new ApiError('Não foi possível confirmar a saída anterior. Reconecte e tente entrar novamente.',0,'LOGOUT_PENDING');}}if(epoch!==state.epoch)return;result=await api('/api/auth/login',{method:'POST',body:{email,password}});}
    catch(error) {
      const input=form.querySelector('[name="password"]');if(input)input.value='';
      if(error.code==='ACCOUNT_PENDING') {
        throw new ApiError('Seu cadastro aguarda a liberação do administrador. Você poderá entrar após a aprovação.',error.status,error.code);
      }
      throw error;
    } finally {password='';values.delete('password');}
    if(epoch!==state.epoch)return;
    if(!result?.user || isPendingUser(result.user) || result.user.active===false)throw new ApiError('O servidor não confirmou sua sessão.');
    clearSignedOut();
    form.reset();await startSession(result.user);
  }
  function clearAuthValidation(form) {
    form.querySelectorAll('[aria-invalid="true"]').forEach(input=>{input.removeAttribute('aria-invalid');input.removeAttribute('aria-describedby');});
  }
  function authInvalid(form,name,message) {
    const input=form.querySelector(`[name="${name}"]`),error=form.querySelector('.form-error');
    if(error)error.textContent=message;
    if(input) {input.setAttribute('aria-invalid','true');input.setAttribute('aria-describedby',form.id+'Error');input.focus({preventScroll:false});}
    throw new ApiError(message);
  }
  function renderSetupUnavailable() {
    setupToken = null;
    $('app').hidden = true;
    $('authRoot').hidden = false;
    $('authRoot').innerHTML = '<div class="card auth-card"><div class="brand"><span><b>baze</b>pay</span></div><h1>Link não disponível</h1><p>Este link de primeiro acesso não está disponível.</p><button class="btn pri" data-action="setup-login">Ir para login</button></div>';
  }
  function renderSetupForm() {
    $('app').hidden = true;
    $('authRoot').hidden = false;
    $('authRoot').innerHTML = `<div class="card auth-card"><div class="brand"><span><b>baze</b>pay</span></div><h1>Criar primeiro acesso</h1><p>Defina seus dados e sua senha para administrar o CRM.</p><form id="setupForm" class="form-grid" autocomplete="off"><label class="field">Nome<input name="name" required maxlength="150" autocomplete="name"></label><label class="field">E-mail<input name="email" type="email" required maxlength="254" autocomplete="email"></label><label class="field">Senha<input name="password" type="password" required minlength="12" autocomplete="new-password"><small>Use pelo menos 12 caracteres.</small></label><label class="field">Confirmar senha<input name="confirmPassword" type="password" required minlength="12" autocomplete="new-password"></label><div class="form-error" role="alert"></div><button class="btn pri" type="submit">Criar meu acesso</button></form></div>`;
  }
  async function checkSetupLink() {
    if (!setupToken || setupToken.length < 32) { renderSetupUnavailable(); return; }
    try {
      const result = await api('/api/setup/status', {method:'POST', body:{token:setupToken}});
      if (result?.available === true) renderSetupForm(); else renderSetupUnavailable();
    } catch (_) { renderSetupUnavailable(); }
  }
  async function submitSetup(form, values) {
    if (!setupToken) { renderSetupUnavailable(); return; }
    let password = String(values.get('password') || '');
    const confirmation = String(values.get('confirmPassword') || '');
    if (password.length < 12) throw new ApiError('Use uma senha com pelo menos 12 caracteres.');
    if (password !== confirmation) throw new ApiError('As senhas precisam ser iguais.');
    try {
      const result = await api('/api/setup', {method:'POST', body:{token:setupToken, name:String(values.get('name') || '').trim(), email:String(values.get('email') || '').trim(), password}});
      setupToken = null;
      values.delete('password'); values.delete('confirmPassword');
      form.reset(); form.replaceChildren();
      if (result?.user) {
        try { await startSession(result.user); }
        catch (_) { endSession('Seu acesso foi criado. Entre com o e-mail e a senha que você definiu.'); }
      } else { endSession('Seu acesso foi criado. Entre com o e-mail e a senha que você definiu.'); }
    } catch (error) {
      if (error.code === 'SETUP_UNAVAILABLE' || error.code === 'NO_BACKEND' || [403,409].includes(error.status)) renderSetupUnavailable();
      else {
        const target = form.querySelector('.form-error');
        if (target) target.textContent = 'Não foi possível criar o acesso. Verifique os dados e tente novamente.';
      }
    } finally {
      password = '';
      values.delete('password'); values.delete('confirmPassword');
    }
  }
  function setBootstrap(data) {
    if(locallySignedOut)throw new ApiError('A conta foi desconectada neste aplicativo.',0,'CANCELLED');
    if (!data?.user || !['users','channels','contacts','conversations','tasks','activity'].every(key => Array.isArray(data[key]))) {
      throw new ApiError('O servidor não retornou os dados esperados do CRM.', 0, 'INVALID_RESPONSE');
    }
    if (data.user.active === false) throw new ApiError('Seu acesso está pausado. Fale com o administrador.', 401, 'INACTIVE');
    if(state.user?.id!==data.user.id){state.dashboardUser='all';state.inboxResponsible='';state.teamDashboardUser=null;state.teamDashboardMode='metrics';state.teamSidebarExpanded=false;state.ticketQuery='';state.ticketFilters={status:'all',department:'',priority:'',creator:''};state.funnelMode='operational';state.funnelResponsible='all';resetFunnelFilters();agendaReset();resetConnections();}
    if(state.user && (state.user.id!==data.user.id || state.user.role!==data.user.role)){state.funnelMobileStage={operational:'',commercial:''};resetTraining();state.fetchingMedia=new Set();state.mediaFetchErrors=new Map();state.sellerActivations=new Set();state.sellerActivationErrors=new Map();resetConnections();if(state.modal?.kind?.startsWith('integration'))closeModal();}
    state.user = data.user;
    if(window.CrmNotificationUser!==data.user.id) {
      window.CrmNotificationUser=data.user.id;
      window.CrmNotifications?.setSession(data.user.id);
    }
    const previousShared=new Set(state.conversations.filter(isGroupConversation).map(c=>c.id));
    for (const key of ['users','channels','contacts','conversations','tasks','activity']) state[key] = data[key];
    for(const id of previousShared){const conversation=state.conversations.find(c=>c.id===id);if(!canReadConversation(conversation)){state.messages.delete(id);state.drafts.delete(id);state.noteDrafts.delete(id);state.requests.delete(id);discardAttachment(id);state.mediaFetchErrors.delete(id);if(state.modal?.conversationId===id)closeModal();}}

    state.tickets=Array.isArray(data.tickets)?data.tickets:[];syncTicketScope();
    state.operations=data.operations && Array.isArray(data.operations.metricsByManager)?data.operations:null;
    for(const id of state.sellerActivationErrors.keys()){const c=state.conversations.find(item=>item.id===id);if(!c || !isAdmin() && c.assigneeId!==state.user.id || contactFor(c)?.stage==='ativo')state.sellerActivationErrors.delete(id);}
    if(!isAdmin() || state.teamDashboardUser && (!teamDashboardUsers().some(user=>user.id===state.teamDashboardUser) || state.teamDashboardMode==='workspace' && !managerWorkspacePeople().some(user=>user.id===state.teamDashboardUser))){state.teamDashboardUser=null;state.teamDashboardMode='metrics';state.teamSidebarExpanded=false;}
    resolveDashboardUser();
    syncInboxSelection();
    state.lastSync = new Date(); state.syncError = '';normalizeAuthorizedView();operationalUI?.onBootstrap();
  }
  let refreshCompletion=Promise.resolve();
  async function refresh({quiet = false} = {}) {
    if (!state.user || state.refreshing) return;
    state.refreshing = true;
    let completeRefresh;refreshCompletion=new Promise(resolve=>{completeRefresh=resolve;});
    const epoch=state.epoch,userId=state.user.id;
    try {
      const result=await api('/api/bootstrap');
      if(epoch!==state.epoch || state.user?.id!==userId) return;
      setBootstrap(result);
      if (state.view === 'inbox' && state.activeConversation) await loadMessages(state.activeConversation, {quiet:true});
      if(state.view==='tickets' && state.activeTicket)await loadTicket(state.activeTicket,{quiet:true});
      renderShell();
      if (!state.modal) renderView();
    } catch (error) {
      if(epoch!==state.epoch || state.user?.id!==userId) return;
      if (error.status === 401) endSession('Sua sessão expirou. Entre novamente.');
      else { state.syncError = error.message; renderShell(); if (!quiet && !state.modal) renderView(); }
    } finally {
      state.refreshing = false;
      completeRefresh();
      if(state.pendingRefresh && state.user) {state.pendingRefresh=false;scheduleRefresh();}
    }
  }
  function stopRealtime() {
    state.eventSource?.close();state.eventSource=null;
    clearTimeout(state.refreshTimer);state.refreshTimer=null;state.pendingRefresh=false;
  }
  function scheduleRefresh() {
    if(!state.user) return;
    if(state.refreshing) {state.pendingRefresh=true;return;}
    if(state.refreshTimer) return;
    state.refreshTimer=setTimeout(()=>{state.refreshTimer=null;if(state.refreshing) state.pendingRefresh=true;else if(state.user) refresh({quiet:true});},150);
  }
  function startRealtime() {
    stopRealtime();
    if(typeof EventSource!=='function' || !state.user) return;
    const epoch=state.epoch,source=new EventSource('/api/events');
    state.eventSource=source;
    source.addEventListener('change',()=>{if(epoch===state.epoch) scheduleRefresh();});
    source.addEventListener('open',()=>{if(epoch===state.epoch){scheduleRefresh();window.CrmPwaCheckUpdate?.();}});
    // EventSource reconnects automatically. Polling remains available during network failures.
    source.addEventListener('error',()=>{});
  }
  async function startSession(user) {
    if(locallySignedOut)throw new ApiError('Entre novamente para abrir a conta.',0,'CANCELLED');
    stopRealtime();
    state.epoch += 1;
    const epoch=state.epoch;
    state.user = user;
    let data;
    try{data=await api('/api/bootstrap');}catch(error){if(epoch===state.epoch&&!locallySignedOut)endSession(error.message);throw error;}
    if(epoch!==state.epoch) return;
    setBootstrap(data);
    if(isRegistrationPath())window.history.replaceState(null,'','/');
    $('authRoot').hidden = true; $('app').hidden = false;
    renderShell(); renderView();
    startRealtime();
    window.CrmNotificationUser=user.id;
    window.CrmNotifications?.setSession(user.id);
  }
  async function checkSession() {
    if(locallySignedOut){endSession('Você saiu da conta neste aplicativo.');revokeLogout().catch(()=>{});return;}
    let epoch=state.epoch;const originalUserId=state.user?.id||null;
    try {
      const result = await api('/api/session');
      if(epoch!==state.epoch||locallySignedOut||(state.user?.id||null)!==originalUserId)return;
      if (!result || !Object.prototype.hasOwnProperty.call(result,'user')) throw new ApiError('Servidor do CRM indisponível neste endereço.',0,'NO_BACKEND');
      state.backendUnavailable = false;
      if (result.user){epoch=state.epoch+1;await startSession(result.user);} else endSession();
    } catch (error) {
      if(epoch!==state.epoch||locallySignedOut)return;
      state.backendUnavailable = error.code === 'NO_BACKEND';
      endSession(error.message);
    }
  }

  function renderShell() {
    if (!state.user) return;
    normalizeAuthorizedView();
    syncMobileClasses();
    const u = unread();
    const pendingTickets=visibleTickets().filter(ticket=>ticket.status!=='resolved').length;
    const nav = (cls,items=availableViews()) => items.map(([key,label])=>{const text=isAdmin() && key==='dash'?(cls?'Painel master':'Admin'):viewLabel(key,label);return `<button class="${cls} ${state.view===key?'on':''}" data-view="${key}" aria-label="${esc(text)}" title="${esc(text)}">${svg(key)}<span>${esc(text)}</span>${key==='inbox' && u?`<span class="ct">${u}</span>`:key==='tickets' && pendingTickets?`<span class="ct" aria-label="${pendingTickets} chamados em aberto">${pendingTickets}</span>`:''}</button>`;}).join('');
    $('nav').innerHTML = nav('nv'); $('bn').innerHTML = nav('',availableViews().slice(0,state.user.developerOnly?2:4))+`<button type="button" class="${['equipe','conexoes','tickets','treinamento','operacao','desenvolvimento'].includes(state.view)?'on':''}" data-action="more-navigation" aria-label="Mais opções">${svg('more')}<span>Mais</span>${pendingTickets?`<span class="ct" aria-label="${pendingTickets} chamados em aberto">${pendingTickets}</span>`:''}</button>`; $('bn').style.setProperty('--n',5);
    const sidebarChannels=connectionChannels();
    if($('numbersLabel'))$('numbersLabel').textContent='WhatsApp';
    $('nums').innerHTML=state.user.developerOnly?'':`<button type="button" class="connections-shortcut" data-view="conexoes">${svg('conexoes')}<span><b>Gerenciar conexões</b><small>${sidebarChannels.filter(connected).length} ${sidebarChannels.filter(connected).length===1?'conectado':'conectados'} de ${sidebarChannels.length}</small></span></button>`;
    $('meBtn').innerHTML = `${avatar(state.user.name,'s')}<span class="t"><b>${esc(state.user.name)}</b><span>${isAdmin() ? 'Administrador master' : state.user.developerOnly?'Desenvolvedor':'Gerente'}</span></span>`;
    $('menu').innerHTML = `<div class="hd">${esc(state.user.email)}</div><button type="button" data-pwa-install>Instalar aplicativo</button><button type="button" data-action="notifications">Notificações no celular</button><button data-action="password">Alterar senha</button><button data-action="logout">Sair da conta</button>`;
    $('accountLabel').textContent = state.user.name;
    const title = viewLabel(state.view,availableViews().find(v => v[0] === state.view)?.[1] || 'Painel');
    $('title').textContent = isAdmin() && state.view==='dash'?'Painel master':title;
    $('sub').textContent = {dash:'Dados reais da sua operação',inbox:'Atendimento e histórico de conversas',funil:'Acompanhe a etapa de cada contato',agenda:'Tarefas e compromissos da equipe',equipe:isAdmin()?'Pessoas e acessos da operação':'Seu acesso e seus atendimentos',conexoes:isAdmin()?'WhatsApp e integrações da operação':'Seu WhatsApp de atendimento',operacao:'Grupos, sellers e acompanhamento de atendimento',desenvolvimento:'Problemas técnicos encaminhados',tickets:isAdmin()?'Triagem e acompanhamento da operação':'Dúvidas e problemas dos seus sellers',treinamento:'Aulas curtas para usar o CRM no celular'}[state.view];
    const indicator = $('connection');
    indicator.className = `connection ${state.syncError ? 'error' : 'ok'}`;
    indicator.textContent = state.syncError ? 'Sem atualização' : state.lastSync ? `Atualizado às ${time(state.lastSync.toISOString())}` : 'Carregando';
    $('syncBanner').hidden = !state.syncError; $('syncError').textContent = state.syncError;
  }
  function renderView() {
    if (!state.user) return;
    normalizeAuthorizedView();
    if(state.view!=='treinamento')pauseTraining();
    const focused = document.activeElement;
    const focusId = focused?.id && $('view').contains(focused) ? focused.id : null;
    const selection = focusId && typeof focused.selectionStart === 'number' ? [focused.selectionStart,focused.selectionEnd] : null;
    const oldScroll = $('view').scrollTop;
    const oldMessages = $('msgs');
    const messageScroll = oldMessages ? {top:oldMessages.scrollTop, atBottom:oldMessages.scrollHeight-oldMessages.scrollTop-oldMessages.clientHeight < 70} : null;
    const v = $('view');
    v.className = 'view' + (['inbox','funil'].includes(state.view) ? ' flush' : '') + (state.view==='funil'?' funnel-view':'');
    if(operationalUI?.isView(state.view))operationalUI.render(v);else ({dash:renderDashboard,inbox:renderInbox,funil:renderFunnel,agenda:renderAgenda,equipe:renderTeam,conexoes:renderConnections,tickets:renderTickets,treinamento:renderTraining})[state.view](v);
    if(state.view==='dash' && isAdmin() && operationalUI){const html=operationalUI.summaryHtml();if(html)v.insertAdjacentHTML('afterbegin',html);else operationalUI.load();}
    if(operationalUI && (state.view==='dash'&&!isAdmin() || state.view==='equipe'&&state.teamDashboardUser)){const html=operationalUI.personMetricsHtml(isAdmin()?state.teamDashboardUser:state.user.id);if(html)v.insertAdjacentHTML('beforeend',html);}
    v.scrollTop = oldScroll;
    const msgs = $('msgs');
    if (msgs) msgs.scrollTop = !state.forceMessageBottom && messageScroll && !messageScroll.atBottom ? messageScroll.top : msgs.scrollHeight;
    state.forceMessageBottom=false;
    if (focusId && $(focusId)) {
      $(focusId).focus({preventScroll:true});
      if (selection && typeof $(focusId).setSelectionRange === 'function') $(focusId).setSelectionRange(...selection);
    }
    syncMobileClasses();
  }
  function dashboardUsers() {
    if(!isAdmin())return state.user?[state.user]:[];
    return state.users.filter(user=>!isPendingUser(user) && (isArchivedUser(user)?state.operations?.metricsByManager?.some(metric=>metric.managerId===user.id):(user.role==='manager' || user.role==='admin' && (state.channels.some(c=>c.managerId===user.id) || state.conversations.some(c=>c.assigneeId===user.id) || state.tasks.some(t=>t.managerId===user.id))))).slice().sort((a,b)=>String(a.name).localeCompare(String(b.name),'pt-BR'));
  }
  function resolveDashboardUser() {
    if(!isAdmin()) {state.dashboardUser=state.user?.id || 'all';return state.dashboardUser;}
    if(state.dashboardUser!=='all' && !dashboardUsers().some(user=>user.id===state.dashboardUser))state.dashboardUser='all';
    return state.dashboardUser;
  }
  function dashboardData(userId='all') {
    if(!isAdmin())userId=state.user?.id;
    const all=isAdmin() && userId==='all';
    const conversations=state.conversations.filter(c=>all || c.assigneeId===userId&&!sharedModeConversation(c));
    const conversationIds=new Set(conversations.map(c=>c.id));
    const directIds=new Set(conversations.filter(c=>!isGroupConversation(c)).map(c=>c.contactId));
    const contacts=[...new Map(state.contacts.filter(c=>directIds.has(c.id) && !isGroupContact(c)).map(c=>[c.id,c])).values()];
    const channels=state.channels.filter(c=>(all || c.managerId===userId) && !isPendingUser(userFor(c.managerId)));
    const tasks=state.tasks.filter(t=>all || t.managerId===userId);
    const activity=state.activity.filter(a=>all || (a.conversationId ? conversationIds.has(a.conversationId) : a.managerId===userId));
    const operationsAvailable=Boolean(state.operations || conversations.some(conversation=>conversation.operations));
    const awaiting=conversations.filter(conversation=>!isGroupConversation(conversation) && (operationsAvailable?conversationOperations(conversation)?.operationalStatus==='aguardando':waiting(conversation))).length;
    return {userId:all?'all':userId,conversations,contacts,channels,tasks,activity,operationsAvailable,active:contacts.filter(c=>c.stage==='ativo').length,awaiting,groups:conversations.filter(isGroupConversation).length,unread:conversations.reduce((n,c)=>n+(Number(c.unreadCount)||0),0)};
  }
  function renderDashboardNumbers(channels) {
    return channels.length?`<div class="dashboard-numbers">${channels.map(channel=>`<div class="dashboard-number"><div><b>${esc(channel.name)}</b><span>${esc(channel.displayPhone || 'Número não informado')}</span></div><span class="pill ${connected(channel)?'good':'warn'}">${esc(connectionLabels[channelStatus(channel)] || 'Status não informado')}</span></div>`).join('')}</div>`:empty('Nenhum número próprio vinculado.');
  }
  const operationsCount=value=>Number.isSafeInteger(value) && value>=0?value:0;
  const receivedMessagesHelp='Conversas individuais atualmente atribuídas';
  const sentMessagesHelp='Aceitas para envio; não confirma entrega';
  function renderTicketMetricPair(open,resolved) {return `<div class="metric-pair"><div><span>Em aberto</span><b>${operationsCount(open)}</b></div><div><span>Resolvidos</span><b>${operationsCount(resolved)}</b></div></div>`;}
  function conversationOperations(conversation) {return conversation?.operations || state.operations?.conversationOperations?.find(item=>item.conversationId===conversation?.id) || null;}
  function originDescription(origin) {return origin?.source==='created'?'Novo contato':origin?.source==='baseline'?'Origem não confirmada':'Origem não registrada';}
  const originRecordDate=origin=>`${origin?.source==='baseline'?'Observado em':'Registrado em'} ${dateTime(origin?.recordedAt)}`;
  function renderOperationsMetrics(id) {
    if(!isAdmin())return '';
    const metric=state.operations?.metricsByManager?.find(item=>item.managerId===id);if(!metric)return '';
    const count=operationsCount,card=(label,value,note)=>`<article class="card operation-metric"><span>${label}</span><b>${value}</b><small>${note}</small></article>`;
    const directConversationIds=new Set(state.conversations.filter(conversation=>!isGroupConversation(conversation)).map(conversation=>conversation.id));
    const origins=(state.operations.origins || []).filter(origin=>origin.managerId===id && directConversationIds.has(origin.conversationId)).slice().sort((a,b)=>(Date.parse(b.recordedAt)||0)-(Date.parse(a.recordedAt)||0));
    return `<section class="operations-summary"><div class="section-actions"><div><h2>Atendimento e registros</h2><p>Mensagens das conversas atribuídas e registros de origem e ativação deste responsável.</p></div></div><div class="operation-metrics">${card('Mensagens recebidas',count(metric.receivedMessages),receivedMessagesHelp)}${card('Mensagens enviadas',count(metric.sentMessages),sentMessagesHelp)}${card('Ativações registradas',count(metric.activationsRecorded),'Contatos com mudança registrada para Seller ativo')}${card('Novos contatos',count(metric.contactsOrigin?.created),'Registrados no acompanhamento')}${card('Origem não confirmada',count(metric.contactsOrigin?.baseline),'Contatos observados no canal')}<article class="card operation-metric"><span>Chamados criados</span>${renderTicketMetricPair(metric.openTickets,metric.resolvedTickets)}</article></div><div class="operation-statuses">${operationalStages.map(([status,label,color])=>`<span class="chip" style="--c:${color}"><i></i>${label}: <b>${count(metric.operationalCounts?.[status])}</b></span>`).join('')}</div><p class="panel-sub">O atendimento automático considera a atividade real; inativo após ${count(state.operations.inactiveDays) || 7} dias sem atividade. Etapas comerciais e ativações dependem de registros confirmados. Grupos ficam fora dessas contagens comerciais.</p><section class="card origins-panel"><h3>Origem dos contatos</h3>${origins.length?`<ul class="origin-list">${origins.map(origin=>{const conversation=state.conversations.find(c=>c.id===origin.conversationId),name=conversation?conversationName(conversation):'Atendimento não disponível';return `<li><div><b>${esc(name)}</b><span>${esc(originDescription(origin))} · ${esc(origin.managerName || metric.managerName)} · ${esc(originRecordDate(origin))}</span></div>${conversation?`<button class="btn" type="button" data-open-conversation="${esc(conversation.id)}">Ver conversa</button>`:''}</li>`;}).join('')}</ul>`:empty('Nenhuma origem registrada para este responsável.')}</section></section>`;
  }
  function renderManagerOverview(users) {
    if(!isAdmin())return '';
    return `<section class="dashboard-results"><div class="section-actions"><div><h2>Resultados por responsável</h2><p>Contatos individuais e tarefas de cada pessoa.</p></div></div><div class="manager-results">${users.map(user=>{
      const data=dashboardData(user.id),pending=data.tasks.filter(t=>!t.completedAt).length;
      return `<article class="card manager-result"><div class="manager-result-head">${avatar(user.name)}<div><h3>${renderPersonName(user)}</h3><p>${esc(user.email)}</p><span class="manager-role">${user.role==='admin'?'Administrador master':'Gerente'}</span></div><span class="pill ${user.active?'good':'warn'}">${accountStatusLabel(user)}</span></div><dl class="result-metrics"><div><dt>Contatos</dt><dd>${data.contacts.length}</dd></div><div><dt>Sellers ativos</dt><dd>${data.active}</dd></div><div><dt>Aguardando</dt><dd>${data.awaiting}</dd></div><div><dt>Tarefas pendentes</dt><dd>${pending}</dd></div></dl><p class="dashboard-group-count">${data.groups} ${data.groups===1?'conversa em grupo':'conversas em grupo'} · fora do funil comercial</p>${renderDashboardNumbers(data.channels)}<div class="actions manager-result-actions"><button class="btn pri" type="button" data-dashboard-user="${esc(user.id)}">Ver dashboard</button>${isArchivedUser(user)?'':`<button class="btn" type="button" data-inbox-responsible="${esc(user.id)}">Ver conversas</button>`}</div></article>`;
    }).join('') || empty('Nenhum responsável com acesso aprovado.')}</div></section>`;
  }
  function adminSummary() {
    const approved=state.users.filter(user=>!isPendingUser(user) && !isArchivedUser(user));
    const pending=state.users.filter(user=>user.role==='manager' && isPendingUser(user) && !isArchivedUser(user));
    const channels=state.channels.filter(channel=>!isPendingUser(userFor(channel.managerId)) && !isArchivedUser(userFor(channel.managerId)));
    const tasks=state.tasks.filter(task=>!task.completedAt);
    const overdue=tasks.filter(task=>Date.parse(task.dueAt)<Date.now());
    const attentionChannels=channels.filter(channel=>channelStatus(channel)==='error' || (!connected(channel) && channel.displayPhone && state.conversations.some(conversation=>conversation.channelId===channel.id && !isGroupConversation(conversation) && waiting(conversation))));
    return {approved,pending,channels,tasks,overdue,attentionChannels};
  }
  function renderAdminControlPanel() {
    if(!isAdmin())return '';
    const data=adminSummary(),active=data.approved.filter(user=>user.active),masters=active.filter(user=>user.role==='admin'),managers=active.filter(user=>user.role==='manager');
    const shortcut=(label,value,note,attributes,icon)=>`<button class="card admin-shortcut" type="button" ${attributes}><span class="admin-shortcut-label">${svg(icon)}${label}</span><b class="admin-count">${value}</b><span>${note}</span></button>`;
    const attention=[
      ...(data.pending.length?[`<button class="btn" type="button" data-admin-team-section="access">${data.pending.length} ${data.pending.length===1?'cadastro aguardando liberação':'cadastros aguardando liberação'}</button>`]:[]),
      ...(data.overdue.length?[`<button class="btn" type="button" data-view="agenda">${data.overdue.length} ${data.overdue.length===1?'tarefa vencida':'tarefas vencidas'}</button>`]:[]),
      ...(data.attentionChannels.length?[`<button class="btn" type="button" data-admin-team-section="channels">${data.attentionChannels.length} ${data.attentionChannels.length===1?'conexão precisa de atenção':'conexões precisam de atenção'}</button>`]:[]),
    ];
    return `<section class="admin-control" aria-label="Administração da operação"><div class="master-tools-heading"><h2>Administração</h2></div><div class="admin-shortcuts">${shortcut('Solicitações',data.pending.length,'Cadastros para você liberar','data-admin-team-section="access"','users')}${shortcut('Pessoas ativas',active.length,`${managers.length} ${managers.length===1?'gerente':'gerentes'} · ${masters.length} ${masters.length===1?'administrador':'administradores'}`,'data-admin-team-section="people"','users')}${shortcut('WhatsApp',whatsappSummary(data.channels),'Números de atendimento','data-admin-team-section="channels"','inbox')}${shortcut('Tarefas pendentes',data.tasks.length,'Rotina da equipe','data-view="agenda"','agenda')}</div>${attention.length?`<div class="admin-attention"><strong>Precisa de atenção</strong><div class="actions">${attention.join('')}</div></div>`:''}</section>`;
  }
  function renderDashboard(v) {
    if(isAdmin())return renderAdminDashboard(v);
    return renderManagerDashboard(v);
  }
  function managerWorkspacePeople(){return teamDashboardUsers().filter(person=>!isArchivedUser(person));}
  function managerDashboardPerson(responsibleId=''){
    if(!state.user)return null;
    if(!isAdmin())return state.user;
    const id=responsibleId || (state.view==='equipe' && state.teamDashboardMode==='workspace'?state.teamDashboardUser:'');
    return managerWorkspacePeople().find(person=>person.id===id) || null;
  }
  function managerDashboardModel(current=new Date(),responsibleId=''){
    const person=managerDashboardPerson(responsibleId);if(!person)return null;
    const data=dashboardData(person.id),metric=state.operations?.metricsByManager?.find(item=>item.managerId===person.id) || null,now=current instanceof Date?current:new Date(current),today=agendaDateKey(now);
    const validTask=task=>Number.isFinite(Date.parse(task.dueAt)),taskSort=(a,b)=>(validTask(a)?Date.parse(a.dueAt):Infinity)-(validTask(b)?Date.parse(b.dueAt):Infinity) || String(a.id).localeCompare(String(b.id));
    const metricCount=key=>metric && Number.isSafeInteger(metric[key]) && metric[key]>=0?metric[key]:null;
    const pendingTasks=data.tasks.filter(task=>!task.completedAt).slice().sort(taskSort),completedTasks=data.tasks.filter(task=>Boolean(task.completedAt)),todayTasks=data.tasks.filter(task=>validTask(task) && agendaTaskDay(task)===today).slice().sort(taskSort),overdueTasks=pendingTasks.filter(task=>validTask(task) && Date.parse(task.dueAt)<now.getTime());
    const conversations=data.conversations.slice().sort((a,b)=>(Date.parse(funnelActivityAt(b)) || 0)-(Date.parse(funnelActivityAt(a)) || 0) || String(a.id).localeCompare(String(b.id))),unreadConversations=conversations.filter(conversation=>conversation.unreadCount>0);
    const operationalCounts=Object.fromEntries(operationalStages.map(([status])=>[status,0]));let unclassified=0;
    for(const conversation of conversations){if(isGroupConversation(conversation))continue;const status=conversationOperations(conversation)?.operationalStatus;if(Object.hasOwn(operationalCounts,status))operationalCounts[status]++;else unclassified++;}
    return {person,data,metric,pendingTasks,completedTasks,todayTasks,overdueTasks,conversations,unreadConversations,operationalCounts,unclassified,receivedMessages:metricCount('receivedMessages'),sentMessages:metricCount('sentMessages'),activationsRecorded:metricCount('activationsRecorded'),openTickets:visibleTickets().filter(ticket=>ticket.createdById===person.id && ticket.status!=='resolved')};
  }
  function openManagerInbox(filter='all'){
    const person=managerDashboardPerson();if(!person || !['all','unread','waiting'].includes(filter))return;
    setInboxResponsible(person.id);resetInboxSelection();state.filter=filter;state.view='inbox';state.showInfo=false;
    renderShell();renderView();$('view').scrollTop=0;
  }
  function openManagerTasks(mode='pending'){
    const person=managerDashboardPerson();if(!person || !['today','pending'].includes(mode))return;
    const agenda=agendaState(),now=new Date();agenda.responsibleId=person.id;
    if(mode==='today'){agenda.year=now.getFullYear();agenda.month=now.getMonth();agenda.selectedDay=agendaDateKey(now);agenda.mode='day';}else agenda.mode='pending';
    state.view='agenda';renderShell();renderView();$('view').scrollTop=0;
  }
  function openManagerCommercial(stage){
    const person=managerDashboardPerson();if(!person || !stages.some(([id])=>id===stage))return;
    state.funnelMode='commercial';state.funnelCommercialStage=stage;state.funnelResponsible=person.id;state.funnelFrom='';state.funnelTo='';state.view='funil';state.showInfo=false;renderShell();renderView();$('view').scrollTop=0;
  }
  function openManagerArea(area){
    const person=managerDashboardPerson();if(!person || !['funil','conexoes','tickets','new-task'].includes(area))return;
    if(area==='new-task'){if(person.active && !isArchivedUser(person))newTaskModal({managerId:person.id});return;}
    if(area==='conexoes'){state.connectionFilter=person.id;openConnections('whatsapp');return;}
    if(area==='funil'){state.funnelResponsible=person.id;state.funnelMode='operational';resetFunnelFilters();}
    if(area==='tickets'){state.ticketQuery='';state.ticketFilters={status:'all',department:'',priority:'',creator:isAdmin()?person.id:''};state.activeTicket=null;}
    state.view=area;state.showInfo=false;renderShell();renderView();$('view').scrollTop=0;
  }
  function managerConversationRow(conversation){
    const name=conversationName(conversation),group=isGroupConversation(conversation),operations=conversationOperations(conversation),status=operationalStages.find(([key])=>key===operations?.operationalStatus),at=funnelActivityAt(conversation),channel=channelFor(conversation),last=conversation.lastMessage;
    const message=last?mediaLabels[last.type] || (last.type==='unsupported'?'Formato não suportado':last.text || 'Mensagem sem texto'):'Nenhuma mensagem registrada';
    return `<button class="manager-conversation" type="button" data-open-conversation="${esc(conversation.id)}">${avatar(name,'s')}<span class="manager-conversation-body"><span class="manager-conversation-heading"><b>${esc(name)}</b>${conversation.unreadCount>0?`<span class="manager-unread">${operationsCount(conversation.unreadCount)} <span>não lidas</span></span>`:''}</span><span class="manager-message-preview">${esc(last?.direction==='out'?'Você: ':'')}${esc(message)}</span><span class="manager-conversation-context"><span>${group?'Grupo':status?.[1] || 'Situação não disponível'}</span><span>${at?dateTime(at):'Sem atividade registrada'}</span></span><span class="manager-conversation-channel">${esc(channelLabel(channel))}</span></span>${svg('back')}</button>`;
  }
  function managerTaskRow(task){
    const overdue=Number.isFinite(Date.parse(task.dueAt)) && Date.parse(task.dueAt)<Date.now();
    return `<article class="manager-task ${overdue?'overdue':''}"><div><h3>${esc(task.title)}</h3><p>${dateTime(task.dueAt)}${overdue?'<span>Atrasada</span>':''}</p></div><button class="btn" type="button" data-task="${esc(task.id)}" data-completed="true">Concluir</button></article>`;
  }
  function renderManagerDashboard(v,responsibleId=''){
    const model=managerDashboardModel(new Date(),responsibleId);if(!model){v.innerHTML='';return;}
    const {person,data,pendingTasks,overdueTasks,todayTasks,unreadConversations,operationalCounts}=model,master=isAdmin(),canCreateTask=person.active && !isArchivedUser(person),todayPending=todayTasks.filter(task=>!task.completedAt),pendingChannels=data.channels.filter(channel=>!connected(channel)),display=value=>value===null?'—':value;
    const kpi=(label,value,action,icon,note)=>`<button class="manager-kpi" type="button" ${action}><span class="manager-kpi-label">${label}<span class="manager-kpi-icon" aria-hidden="true">${svg(icon)}</span></span><b>${value}</b><small>${note}</small></button>`;
    const context=master?`<section class="manager-workspace-context" aria-label="Painel do responsável"><div class="manager-workspace-actions"><span class="pill">Visualização master</span><button class="btn" type="button" data-dashboard-user="${esc(person.id)}">Dashboard analítico</button><button class="btn" type="button" data-action="team-profile-back">Voltar à equipe</button></div><label class="field">Responsável<select id="managerWorkspaceResponsible">${managerWorkspacePeople().map(user=>`<option value="${esc(user.id)}" ${user.id===person.id?'selected':''}>${esc(user.name)}${!user.active?' · Acesso pausado':''}</option>`).join('')}</select></label><p>Dados de <strong>${esc(person.name)}</strong>. Você continua como administrador master.</p></section>`:'';
    const summary=operationalStages.map(([status,label,color])=>`<div style="--c:${color}"><dt><i></i>${label}</dt><dd>${operationalCounts[status]}</dd></div>`).join('');
    const sharedSummary=operationalUI?.managerSummaryHtml?.(master?person.id:'')||'';
    v.innerHTML=`<section class="manager-dashboard ${master?'team-dashboard manager-workspace':''}">${context}${sharedSummary}
      <header class="manager-heading"><div><span class="dashboard-eyebrow">${master?'Operação individual do responsável':'Minha operação individual'}</span><h2>${esc(person.name)}</h2><p>${esc(new Date().toLocaleDateString('pt-BR',{weekday:'long',day:'numeric',month:'long'}))}</p></div><button class="btn" type="button" data-manager-inbox="all">Abrir conversas</button></header>
      <div class="manager-kpis">${kpi('Contatos',data.contacts.length,'data-manager-inbox="all"','users','Individuais únicos')}${kpi('Sellers ativos',data.active,'data-manager-commercial="ativo"','target','Marcados como ativos')}${kpi('Aguardando resposta',data.operationsAvailable?operationalCounts.aguardando:data.awaiting,'data-manager-inbox="waiting"','inbox','Conversas individuais')}${kpi('Tarefas pendentes',pendingTasks.length,'data-manager-tasks="pending"','agenda','Na agenda do responsável')}</div>
      <div class="manager-priorities"><button type="button" class="${data.unread?'has-items':''}" data-manager-inbox="unread"><span class="manager-priority-icon" aria-hidden="true">${svg('inbox')}</span><span>Mensagens não lidas</span><b>${data.unread}</b><small>${unreadConversations.length} ${unreadConversations.length===1?'conversa':'conversas'}</small></button><button type="button" class="${overdueTasks.length?'has-items':''}" data-manager-tasks="pending"><span class="manager-priority-icon" aria-hidden="true">${svg('clock')}</span><span>Tarefas atrasadas</span><b>${overdueTasks.length}</b><small>Ver pendências da agenda</small></button></div>
      <div class="manager-primary-grid"><section class="card manager-conversations-panel"><div class="hd"><div><h2>${master?'Conversas do responsável':'Minhas conversas'}</h2><p>${master?'Atendimentos atribuídos a esta pessoa':'Atendimentos atribuídos a você'}</p></div><button class="btn" type="button" data-manager-inbox="all">Ver todas</button></div><div class="manager-conversations-list">${model.conversations.slice(0,5).map(managerConversationRow).join('') || `<div class="manager-empty"><span class="manager-empty-icon" aria-hidden="true">${svg('inbox')}</span><h3>Nenhuma conversa atribuída</h3><p>${master?'Os atendimentos desta pessoa aparecerão aqui quando chegarem ou forem atribuídos.':'Seus atendimentos aparecerão aqui quando chegarem pelo WhatsApp ou forem atribuídos a você.'}</p><button class="btn" type="button" data-manager-area="conexoes">${master?'Ver WhatsApp':'Ver meu WhatsApp'}</button></div>`}</div></section>
      <section class="card manager-routine-panel"><div class="hd"><div><h2>${master?'Rotina do responsável':'Minha rotina'}</h2><p>${todayPending.length} ${todayPending.length===1?'tarefa pendente hoje':'tarefas pendentes hoje'}</p></div><button class="btn pri" type="button" data-manager-area="new-task" ${canCreateTask?'':'disabled title="Responsável com acesso pausado"'}>Nova tarefa</button></div><div class="manager-routine-actions"><button class="btn" type="button" data-manager-tasks="today">Agenda de hoje <b>${todayTasks.length}</b></button><button class="btn" type="button" data-manager-tasks="pending">Todas as pendências</button></div><div class="manager-task-list">${pendingTasks.slice(0,4).map(managerTaskRow).join('') || '<div class="manager-empty"><h3>Nenhuma tarefa pendente</h3><p>Crie uma tarefa para organizar o próximo retorno.</p></div>'}</div>${pendingTasks.length?`<p class="manager-list-meta">${Math.min(pendingTasks.length,4)} de ${pendingTasks.length} ${pendingTasks.length===1?'tarefa pendente':'tarefas pendentes'}</p>`:''}</section></div>
      <section class="card manager-results-panel"><div class="hd"><div><h2>${master?'Resultados do responsável':'Meus resultados'}</h2><p>Mensagens e registros dos atendimentos individuais</p></div><button class="btn" type="button" data-manager-area="funil">${master?'Ver funil':'Ver meu funil'}</button></div><dl class="manager-message-metrics"><div><dt>Mensagens recebidas</dt><dd>${display(model.receivedMessages)}</dd><small>Conversas individuais atribuídas</small></div><div><dt>Mensagens enviadas</dt><dd>${display(model.sentMessages)}</dd><small>Aceitas para envio; não confirma entrega</small></div><div><dt>Ativações registradas</dt><dd>${display(model.activationsRecorded)}</dd><small>Mudanças registradas para Seller ativo</small></div><div><dt>Tarefas concluídas</dt><dd>${model.completedTasks.length}</dd><small>${master?'Tarefas atribuídas ao responsável':'Tarefas atribuídas a você'}</small></div></dl>${!model.metric?'<p class="manager-scope-note">As métricas de mensagens e ativações ainda não estão disponíveis.</p>':''}<div class="manager-result-breakdown"><section><h3>Situação dos atendimentos</h3><dl class="manager-status-grid">${summary}</dl>${model.unclassified?`<p class="manager-scope-note">${model.unclassified} ${model.unclassified===1?'atendimento sem classificação disponível':'atendimentos sem classificação disponível'}.</p>`:''}</section><section><h3>Etapas comerciais</h3><dl class="manager-stages">${stages.map(([id,label])=>`<div><dt>${esc(label)}</dt><dd>${data.contacts.filter(contact=>contact.stage===id).length}</dd></div>`).join('')}</dl></section></div><p class="manager-scope-note">${data.groups} ${data.groups===1?'conversa em grupo, separada':'conversas em grupo, separadas'} das métricas comerciais. Os totais usam os dados registrados no CRM.</p></section>
      <div class="manager-secondary-grid"><section class="card manager-channels-panel"><div class="hd"><div><h2>${master?'WhatsApp do responsável':'Meu WhatsApp'}</h2><p>${master?'Números próprios desta pessoa':'Seus números de atendimento'}</p></div><button class="btn" type="button" data-manager-area="conexoes">Gerenciar</button></div>${pendingChannels.length?`<div class="manager-connection-warning">${master?'Há um número desta pessoa que precisa de conexão.':'Seu número de atendimento ainda precisa ser conectado.'}<button type="button" data-manager-area="conexoes">${master?'Ver conexão':'Abrir minha conexão'}</button></div>`:''}${renderDashboardNumbers(data.channels)}<div class="manager-support"><div><span class="manager-support-label">Chamados</span><span><b>${model.openTickets.length}</b> em aberto</span></div><button class="btn" type="button" data-manager-area="tickets">${master?'Chamados do responsável':'Meus chamados'}</button></div></section><section class="card manager-activity-panel"><div class="hd"><div><h2>${master?'Atividade do responsável':'Minha atividade recente'}</h2><p>Últimos registros desta operação</p></div><span class="manager-panel-icon" aria-hidden="true">${svg('clock')}</span></div><div class="feed">${renderActivity(data.activity.slice().sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt)).slice(0,4))}</div></section></div>
    </section>`;
  }
  function renderAdminDashboard(v) {
    if(!isAdmin())return renderManagerDashboard(v);
    const data=dashboardData('all'),metric=masterOperationsData('all'),summary=adminSummary(),active=summary.approved.filter(user=>user.active),pendingTasks=data.tasks.filter(task=>!task.completedAt),tickets=visibleTickets().filter(ticket=>ticket.status!=='resolved');
    const counts=Object.fromEntries(operationalStages.map(([status])=>[status,metric?operationsCount(metric.operationalCounts?.[status]):null])),total=metric?Object.values(counts).reduce((sum,count)=>sum+count,0):null;
    const attention=[['Aguardando resposta',data.awaiting,'inbox','data-overview-action="responses"'],['Tarefas atrasadas',summary.overdue.length,'agenda','data-view="agenda"'],['Acessos pendentes',summary.pending.length,'users','data-admin-team-section="access"'],['Chamados em aberto',tickets.length,'tickets','data-master-tickets="all"'],['Conexões com atenção',summary.attentionChannels.length,'inbox','data-admin-team-section="channels"']];
    const nextTasks=pendingTasks.slice().sort((a,b)=>Date.parse(a.dueAt)-Date.parse(b.dueAt)).slice(0,4),recentActivity=data.activity.slice().sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt)).slice(0,4);
    v.innerHTML=`<section class="master-dashboard overview-dashboard" aria-label="Conversas individuais">
      <header class="overview-heading"><div><span class="dashboard-eyebrow">Acompanhamento complementar</span><h2>Conversas individuais</h2><p>Atendimentos diretos, separados da fila compartilhada dos grupos de sellers.</p></div><button class="btn" type="button" data-overview-action="responses">Abrir funil</button></header>
      <dl class="card overview-summary"><div><dt>Contatos</dt><dd>${data.contacts.length}</dd><small>Conversas individuais</small></div><div><dt>Sellers ativos</dt><dd>${data.active}</dd><small>Contatos marcados como ativos</small></div><div><dt>Mensagens recebidas</dt><dd>${metric?metric.receivedMessages:'—'}</dd><small>${receivedMessagesHelp}</small></div><div><dt>Mensagens enviadas</dt><dd>${metric?metric.sentMessages:'—'}</dd><small>${sentMessagesHelp}</small></div></dl>
      <div class="overview-grid"><section class="card overview-flow"><div class="hd"><div><h2>Situação dos atendimentos</h2><p>Distribuição das conversas individuais</p></div><span class="overview-panel-icon" aria-hidden="true">${svg('funil')}</span></div><p class="overview-flow-total"><b>${total===null?'—':total}</b><span>conversas individuais classificadas</span></p>${metric?`<div class="overview-flow-bar ${total?'':'is-empty'}" role="img" aria-label="${operationalStages.map(([status,label])=>`${label}: ${counts[status]}`).join('; ')}">${operationalStages.filter(([status])=>counts[status]>0).map(([status,,color])=>`<span style="width:${counts[status]/total*100}%;--c:${color}" data-operation-status="${status}"></span>`).join('')}</div><dl class="overview-flow-legend">${operationalStages.map(([status,label,color])=>`<div><dt><i style="--c:${color}"></i>${label}</dt><dd>${counts[status]}</dd></div>`).join('')}</dl>`:empty('Classificação automática ainda não disponível.')}</section>
      <section class="card overview-attention"><div class="hd"><div><h2>Pendências da plataforma</h2><p>Atalhos para o que precisa de acompanhamento</p></div><span class="overview-panel-icon" aria-hidden="true">${svg('clock')}</span></div><div class="overview-attention-list">${attention.map(([label,count,icon,attributes])=>`<button type="button" class="${count?'has-issues':'is-clear'}" ${attributes}><span class="overview-attention-icon" aria-hidden="true">${svg(icon)}</span><span class="overview-attention-label">${label}</span><b>${count}</b><span class="overview-row-arrow" aria-hidden="true">${svg('back')}</span></button>`).join('')}</div></section></div>
      <section class="card overview-team"><div class="hd"><div><h2>Equipe e números</h2><p>Acessos e conexões da plataforma</p></div><div class="overview-team-actions"><button class="btn" type="button" data-admin-team-section="people">Ver equipe</button><button class="btn" type="button" data-admin-team-section="channels">Conexões</button></div></div><dl class="overview-team-grid"><div><dt>Pessoas ativas</dt><dd>${active.length}</dd></div><div><dt>Gerentes ativos</dt><dd>${active.filter(user=>user.role==='manager').length}</dd></div><div><dt>Administradores ativos</dt><dd>${active.filter(user=>user.role==='admin').length}</dd></div><div><dt>WhatsApp conectados</dt><dd>${summary.channels.filter(connected).length}</dd><small>de ${summary.channels.length} ${summary.channels.length===1?'número cadastrado':'números cadastrados'}</small></div></dl></section>
      <div class="master-secondary-grid overview-lower-grid"><section class="card master-tasks"><div class="hd"><div><h2>Próximas tarefas</h2><p>Retornos e compromissos da equipe</p></div><button class="btn" type="button" data-view="agenda">Abrir agenda</button></div>${pendingTasks.length?`<div class="task-list">${nextTasks.map(renderTask).join('')}</div><p class="overview-list-meta">${nextTasks.length} de ${pendingTasks.length} ${pendingTasks.length===1?'tarefa pendente':'tarefas pendentes'}</p>`:empty('Nenhuma tarefa pendente.')}</section><section class="card master-activity"><div class="hd"><div><h2>Atividade recente</h2><p>Últimos registros da plataforma</p></div><span class="overview-panel-icon" aria-hidden="true">${svg('clock')}</span></div><div class="feed">${renderActivity(recentActivity)}</div></section></div>
    </section>`;
  }
  function teamDashboardUsers() {return isAdmin()?state.users.filter(user=>!isPendingUser(user) && ['admin','manager'].includes(user.role)).slice().sort((a,b)=>String(a.name).localeCompare(String(b.name),'pt-BR')):[];}
  function openTeamDashboard(id,mode='metrics') {
    if(!isAdmin() || !['metrics','workspace'].includes(mode) || !(mode==='workspace'?managerWorkspacePeople():teamDashboardUsers()).some(user=>user.id===id))return;
    if(state.teamDashboardUser!==id || state.view!=='equipe')state.teamSidebarExpanded=false;
    state.teamDashboardUser=id;state.teamDashboardMode=mode;state.adminTeamSection='people';state.view='equipe';state.showInfo=false;renderShell();renderView();$('view').scrollTop=0;
  }
  function renderTeamDashboard(v) {
    if(!isAdmin())return renderManagerDashboard(v);
    const userId=state.teamDashboardUser,person=teamDashboardUsers().find(user=>user.id===userId);if(!person){state.teamDashboardUser=null;state.teamDashboardMode='metrics';return renderAdminTeam(v);}
    if(state.teamDashboardMode==='workspace'){if(!isArchivedUser(person))return renderManagerDashboard(v,person.id);state.teamDashboardMode='metrics';}
    const data=dashboardData(userId),pendingTasks=data.tasks.filter(task=>!task.completedAt);
    const kpi=(label,value,icon,note)=>`<div class="card kpi"><div class="lb">${label}${svg(icon)}</div><div class="num ">${value}</div><div class="metric-foot">${note}</div></div>`;
    const status=person?accountStatusLabel(person):'';
    v.innerHTML=`<div class="master-dashboard team-dashboard"><header class="master-heading"><div class="master-heading-title"><span class="dashboard-eyebrow">${person?'Dashboard do responsável':'Central da operação'}</span><h2>${esc(person?.name || 'Visão geral')}</h2>${person?`<p>${esc(person.email || '')}<span class="pill">${status}</span></p>`:''}</div><div class="master-heading-actions"><button class="btn team-profile-back" type="button" data-action="team-profile-back">Voltar à equipe</button>${isArchivedUser(person)?'':`<button class="btn pri" type="button" data-manager-workspace="${esc(person.id)}">Abrir painel do gerente</button><button class="btn" type="button" data-inbox-responsible="${esc(person.id)}">Ver conversas</button>`}</div></header><div class="kpis master-kpis">${kpi('Contatos',data.contacts.length,'users','Conversas individuais')}${kpi('Sellers ativos',data.active,'target','Contatos marcados como ativos')}${kpi('Aguardando resposta',data.awaiting,'inbox',data.operationsAvailable?'Classificação do atendimento':'Última mensagem recebida')}${kpi('Tarefas pendentes',pendingTasks.length,'agenda','Ainda não concluídas')}</div><div class="master-primary-grid">${renderMasterPersonMetrics(person,data)}${renderMasterOperationPanel(userId,data)}</div><div class="master-secondary-grid">${person?`<section class="card master-channels"><div class="hd"><h2>Números de ${esc(person.name)}</h2><button class="btn" type="button" data-admin-team-section="channels">Gerenciar conexões</button></div>${renderDashboardNumbers(data.channels)}</section>`:`<section class="card master-commercial"><div class="hd"><h2>Etapas comerciais</h2><button class="btn" type="button" data-view="funil">Abrir funil</button></div><div class="fun">${stages.map(([id,label])=>`<div class="sw"><span>${esc(label)}</span><b>${data.contacts.filter(contact=>contact.stage===id).length}</b></div>`).join('')}</div></section>`}<section class="card master-tasks"><div class="hd"><h2>Próximas tarefas</h2><button class="btn" type="button" data-view="agenda">Abrir agenda</button></div>${pendingTasks.length?`<div class="task-list">${pendingTasks.slice().sort((a,b)=>Date.parse(a.dueAt)-Date.parse(b.dueAt)).slice(0,5).map(renderTask).join('')}</div>`:empty('Nenhuma tarefa pendente.')}</section><section class="card master-activity"><div class="hd"><h2>Atividade recente</h2></div><div class="feed">${renderActivity(data.activity)}</div></section></div>${person?renderMasterOrigins(person.id):''}</div>`;
  }
  function masterOperationsData(id) {
    if(!isAdmin() || !state.operations?.metricsByManager)return null;
    if(id!=='all')return state.operations.metricsByManager.find(metric=>metric.managerId===id) || null;
    const metrics=[...new Map(state.operations.metricsByManager.map(metric=>[metric.managerId,metric])).values()],total={receivedMessages:0,sentMessages:0,operationalCounts:{novo:0,em_conversa:0,aguardando:0,inativo:0}};
    for(const metric of metrics){total.receivedMessages+=operationsCount(metric.receivedMessages);total.sentMessages+=operationsCount(metric.sentMessages);for(const [status] of operationalStages)total.operationalCounts[status]+=operationsCount(metric.operationalCounts?.[status]);}
    return total;
  }
  function renderMasterTeam(users) {
    return `<section class="card master-team-panel"><div class="hd"><h2>Equipe por responsável</h2><button class="btn" type="button" data-admin-team-section="people">Gerenciar equipe</button></div><div class="master-team-table-wrap"><table class="master-team-table"><thead><tr><th>Pessoa</th><th>Contatos</th><th>Sellers ativos</th><th>Aguardando</th><th>Ativações</th><th>Tarefas</th><th>Ações</th></tr></thead><tbody>${users.map(user=>{const data=dashboardData(user.id),metric=masterOperationsData(user.id),pending=data.tasks.filter(task=>!task.completedAt).length;return `<tr class="master-team-row"><td data-label="Pessoa"><div class="master-person">${avatar(user.name,'s')}<div>${renderPersonName(user)}<p class="master-person-email">${esc(user.email || '')}</p>${data.channels.length?`<small class="master-person-channels">${data.channels.map(channel=>esc(channel.displayPhone || channel.name)).join(' · ')}</small>`:''}<small class="master-person-status">${accountStatusLabel(user)}${data.channels.length?` · ${whatsappSummary(data.channels)}`:' · Sem número próprio'}</small></div></div></td><td data-label="Contatos">${data.contacts.length}</td><td data-label="Sellers ativos">${data.active}</td><td data-label="Aguardando">${data.awaiting}</td><td data-label="Ativações registradas">${metric?operationsCount(metric.activationsRecorded):'—'}</td><td data-label="Tarefas pendentes">${pending}</td><td class="master-team-actions" data-label="Ações"><button class="btn pri" type="button" data-dashboard-user="${esc(user.id)}">Ver dashboard</button>${isArchivedUser(user)?'':`<button class="btn" type="button" data-inbox-responsible="${esc(user.id)}">Ver conversas</button>`}</td></tr>`;}).join('')}</tbody></table>${users.length?'':empty('Nenhum responsável aprovado.')}</div></section>`;
  }
  function renderMasterPersonMetrics(person,data) {
    const metric=masterOperationsData(person.id),item=(label,value,note)=>`<div class="operation-metric"><dt>${label}</dt><dd>${value}</dd>${note?`<small>${note}</small>`:''}</div>`;
    return `<section class="card master-person-metrics"><div class="hd"><h2>Resultados do responsável</h2></div>${metric?`<dl class="master-metric-list operation-metrics">${item('Mensagens recebidas',operationsCount(metric.receivedMessages),receivedMessagesHelp)}${item('Mensagens enviadas',operationsCount(metric.sentMessages),sentMessagesHelp)}${item('Ativações registradas',operationsCount(metric.activationsRecorded),'Mudança confirmada para Seller ativo')}${item('Novos contatos',operationsCount(metric.contactsOrigin?.created),'Registrados no acompanhamento')}${item('Origem não confirmada',operationsCount(metric.contactsOrigin?.baseline),'Contatos observados no canal')}${item('Chamados criados',renderTicketMetricPair(metric.openTickets,metric.resolvedTickets),'')}</dl>`:empty('Métricas de atividade ainda não disponíveis.')}<div class="master-stage-summary"><h3>Etapas comerciais</h3><dl>${stages.map(([id,label])=>`<div><dt>${esc(label)}</dt><dd>${metric?.stageCounts?operationsCount(metric.stageCounts[id]):data.contacts.filter(contact=>contact.stage===id).length}</dd></div>`).join('')}</dl></div><p class="master-scope-note">${data.groups} ${data.groups===1?'conversa em grupo':'conversas em grupo'} fora das contagens comerciais.</p></section>`;
  }
  function renderMasterOperationPanel(id,data) {
    const metric=masterOperationsData(id),tickets=visibleTickets().filter(ticket=>id==='all' || ticket.createdById===id),open=tickets.filter(ticket=>ticket.status!=='resolved').length,resolved=tickets.length-open;
    return `<section class="card master-operation-panel"><div class="hd"><h2>Atendimento</h2><button class="btn" type="button" data-view="funil">Abrir funil</button></div>${metric?`<div class="master-status-list">${operationalStages.map(([status,label,color])=>`<div class="master-status-row" style="--c:${color}"><span><i></i>${label}</span><b>${operationsCount(metric.operationalCounts?.[status])}</b></div>`).join('')}</div>${id==='all'?`<dl class="master-message-stats"><div><dt>Mensagens recebidas</dt><dd>${operationsCount(metric.receivedMessages)}</dd></div><div><dt>Mensagens enviadas</dt><dd>${operationsCount(metric.sentMessages)}</dd></div></dl>`:''}`:empty('Classificação automática ainda não disponível.')}<div class="master-ticket-summary"><div><h3>Chamados</h3>${renderTicketMetricPair(open,resolved)}</div><button class="btn" type="button" data-master-tickets="${esc(id)}">Ver chamados</button></div><p class="master-scope-note">${data.conversations.filter(conversation=>!isGroupConversation(conversation)).length} ${data.conversations.filter(conversation=>!isGroupConversation(conversation)).length===1?'atendimento individual':'atendimentos individuais'}${metric?` · Inativo após ${operationsCount(state.operations?.inactiveDays) || 7} dias sem atividade`:''}</p></section>`;
  }
  function renderMasterOrigins(id) {
    const direct=new Map(state.conversations.filter(conversation=>!isGroupConversation(conversation)).map(conversation=>[conversation.id,conversation])),origins=(state.operations?.origins || []).filter(origin=>origin.managerId===id && direct.has(origin.conversationId)).slice().sort((a,b)=>(Date.parse(b.recordedAt)||0)-(Date.parse(a.recordedAt)||0));
    return `<details class="card master-origins"><summary>Origem dos contatos <span>${origins.length} ${origins.length===1?'registro':'registros'}</span></summary>${origins.length?`<ul class="origin-list">${origins.map(origin=>`<li><div><b>${esc(conversationName(direct.get(origin.conversationId)))}</b><span>${esc(originDescription(origin))} · ${esc(origin.managerName || '')} · ${esc(originRecordDate(origin))}</span></div><button class="btn" type="button" data-open-conversation="${esc(origin.conversationId)}">Ver conversa</button></li>`).join('')}</ul>`:empty('Nenhuma origem registrada para este responsável.')}<p class="master-scope-note">Origem não confirmada indica um contato anterior observado no canal. O registro não confirma quando ou por quem ele chegou. A data exibida é a da observação. Novos contatos são registrados durante o acompanhamento.</p></details>`;
  }
  function renderDashboardContent(v,admin=false) {
    const userId=resolveDashboardUser(),data=dashboardData(userId),users=dashboardUsers();
    const person=userId==='all'?null:userFor(userId) || state.user;
    const {contacts,active,awaiting}=data;
    const pendingTasks = data.tasks.filter(t => !t.completedAt);
    const pendingChannels = data.channels.filter(c => !connected(c));
    const kpi = (label,value,icon,foot,hero=false) => `<div class="card kpi ${hero ? 'hero' : ''}"><div class="lb">${label}${svg(icon)}</div><div class="num ${typeof value === 'string' ? 'metric-text' : ''}">${value}</div><div class="metric-foot">${foot}</div></div>`;
    v.innerHTML = `${admin?renderAdminControlPanel():''}<div class="hello dashboard-heading"><div><span class="dashboard-eyebrow">${person?'Painel do responsável':admin?'Administração':'Visão geral da operação'}</span><h2>${esc(person?.name || (admin?'Visão geral da operação':'Painel da equipe'))}</h2><p class="dashboard-email">${esc(person?.email || state.user.email)}</p><p>${person?`${person.role==='admin'?'Administrador master':'Gerente'} · ${accountStatusLabel(person)} · `:''}${data.unread} mensagens não lidas · ${data.groups} ${data.groups===1?'conversa em grupo':'conversas em grupo'}</p></div><div class="dashboard-controls">${isAdmin()?`<label class="field">Responsável<select id="dashboardResponsible"><option value="all">Visão geral</option>${users.map(user=>`<option value="${esc(user.id)}" ${user.id===userId?'selected':''}>${esc(user.name)}${isArchivedUser(user)?' · Removido':''} · ${esc(user.email)}</option>`).join('')}</select></label>`:''}${admin?person?`${isArchivedUser(person)?'':`<button class="btn pri" type="button" data-inbox-responsible="${esc(person.id)}">Ver conversas</button>`}<button class="btn" type="button" data-dashboard-user="all">Visão geral</button>`:'<button class="btn pri" type="button" data-admin-team-section="people">Gerenciar equipe</button>':'<button class="btn pri" data-action="new-contact">Novo contato</button>'}</div></div>
      ${isAdmin()?'<div class="notice dashboard-connection-note"><span>Seu acesso master funciona sem um WhatsApp próprio. Acompanhe os números por responsável.</span><button class="btn" type="button" data-admin-team-section="channels">Ver conexões da equipe</button></div>':pendingChannels.length?`<div class="notice warn dashboard-connection-note"><span>${pendingChannels.length===1?'Seu número de atendimento ainda precisa ser conectado ao WhatsApp.':'Seus números de atendimento ainda precisam ser conectados ao WhatsApp.'} A conexão é usada para receber e enviar mensagens.</span><button class="btn" type="button" data-view="conexoes">Abrir minha conexão</button></div>`:''}
      <div class="kpis">${kpi('Contatos',contacts.length,'users','Contatos individuais únicos nas conversas atribuídas',true)}${kpi('Sellers ativos',active,'target','Contatos individuais na etapa Seller ativo')}${kpi('Aguardando resposta',awaiting,'inbox',data.operationsAvailable?'Atendimentos individuais classificados como Aguardando resposta':'Conversas individuais com última mensagem recebida')}${kpi('Tarefas pendentes',pendingTasks.length,'agenda','Tarefas ainda não concluídas')}</div>${admin && person?renderOperationsMetrics(person.id):''}
      ${person?`<section class="card dashboard-owned"><div class="hd"><div><h2>${isAdmin()?`Números de ${esc(person.name)}`:'Meus números de atendimento'}</h2><p>${isAdmin()?'Números vinculados a este responsável.':'Conexões usadas para conversar com seus contatos.'}</p></div></div>${renderDashboardNumbers(data.channels)}</section>`:renderManagerOverview(users)}
      <div class="g2"><div class="card"><div class="hd"><h2>Funil de contatos</h2><button class="btn" data-view="funil">Abrir funil</button></div><div class="fun">${stages.map(s => {const count=contacts.filter(c => c.stage===s[0]).length;return `<div class="sw"><span>${esc(s[1])}</span><b>${count}</b></div>`;}).join('')}</div></div>
      <div class="card"><div class="hd"><h2>Atividade recente</h2></div><div class="feed">${renderActivity(data.activity)}</div></div></div>
      <div class="card"><div class="hd"><div><h2>Próximas tarefas</h2><p>Retornos e tarefas agendadas</p></div><button class="btn" data-view="agenda">Abrir agenda</button></div>${pendingTasks.length ? `<div class="task-list">${pendingTasks.slice().sort((a,b)=>Date.parse(a.dueAt)-Date.parse(b.dueAt)).slice(0,5).map(renderTask).join('')}</div>` : empty('Nenhuma tarefa pendente.')}</div>`;
  }
  function renderActivity(activity=state.activity) {
    return activity.slice().sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt)).slice(0,10).map(event=>{
      const context=event.context || {},incoming=event.kind==='message_received' || context.direction==='in',conversation=state.conversations.find(item=>item.id===event.conversationId && canReadConversation(item));
      const group=context.chatType==='group' || !context.chatType && conversation && isGroupConversation(conversation),name=context.conversationName || (conversation?conversationName(conversation):''),channel=context.channelName || (conversation?channelFor(conversation)?.name:'');
      let sender='';if(incoming && context.senderAvailable===true){sender=String(context.senderName || '').trim();if(/@(lid|s\.whatsapp\.net|c\.us|hosted|hosted\.lid)$/i.test(sender))sender='';if(!sender){const id=String(context.senderId || '').trim(),phone=/^(\d{8,15})(?::\d+)?@(s\.whatsapp\.net|c\.us|hosted)$/i.exec(id);sender=phone?`+${phone[1]}`:/^\+?\d{8,15}$/.test(id)?`+${id.replace(/^\+/,'')}`:'';}}
      const actor=userFor(event.actorId)?.name || 'Operação',title=incoming?sender?`Mensagem de ${sender}`:'Remetente não registrado':event.description || 'Atividade registrada.';
      const reference=name?`${group?'Grupo':'Conversa'}: ${name}`:null;
      const details=[...(incoming?[reference || (group?'Grupo não registrado':'Conversa não registrada')]:[`Por ${actor}`,...(reference?[reference]:[])]),...(channel?[`Canal: ${channel}`]:incoming?['Canal não registrado']:[])];
      return `<article class="fe activity-card">${avatar(incoming?sender || '?':actor,'s')}<div class="activity-body"><p class="activity-heading">${esc(title)}</p><div class="activity-context">${details.map(detail=>`<span>${esc(detail)}</span>`).join('')}</div>${incoming && !sender?'<small class="activity-unavailable">Não disponível neste registro.</small>':''}<time class="activity-time" ${Number.isFinite(Date.parse(event.createdAt))?`datetime="${new Date(event.createdAt).toISOString()}"`:''}>${dateTime(event.createdAt)}</time>${conversation?`<div class="activity-actions"><button class="btn" type="button" data-open-conversation="${esc(conversation.id)}">Ver conversa</button></div>`:''}</div></article>`;
    }).join('') || empty('Nenhuma atividade registrada.');
  }
  const sharedModeConversation=c=>Boolean(c?.sharedGroupId && isGroupConversation(c));
  const sharedConversation=c=>Boolean(sharedModeConversation(c)&&c.sharedAccess===true);
  const canReadConversation=c=>Boolean(state.user&&c&&(isAdmin()||(sharedModeConversation(c)?c.sharedAccess===true:c.assigneeId===state.user.id)));
  const inInboxScope=(c,responsible)=>Boolean(c&&responsible&&(sharedModeConversation(c)?sharedConversation(c):c.assigneeId===responsible));
  const canReplyConversation=c=>canReadConversation(c)&&(!sharedConversation(c)||operationalUI?.canReplyShared(c)===true);
  function inboxResponsibleUsers() {
    if(!isAdmin())return state.user?[state.user]:[];
    return state.users.filter(user=>!isPendingUser(user) && !isArchivedUser(user) && ['admin','manager'].includes(user.role)).slice().sort((a,b)=>String(a.name).localeCompare(String(b.name),'pt-BR'));
  }
  function resetInboxSelection() {
    const hadConversation=Boolean(state.activeConversation);
    state.activeConversation=null;state.showInfo=false;state.channelFilter='all';state.filter='all';state.query='';
    if(hadConversation)retireChatHistory();
    if(hadConversation && state.view==='inbox' && state.modal && ['details','attachment','transfer','contact-edit','message-reactions'].includes(state.modal.kind))closeModal();
  }
  function resolveInboxResponsible() {
    const previous=state.inboxResponsible;
    const next=!state.user?'':!isAdmin()?state.user.id:inboxResponsibleUsers().some(user=>user.id===previous)?previous:'';
    if(next!==previous){state.inboxResponsible=next;resetInboxSelection();}
    return next;
  }
  function setInboxResponsible(id) {
    const next=!isAdmin()?state.user?.id || '':inboxResponsibleUsers().some(user=>user.id===id)?id:'';
    if(next!==state.inboxResponsible){state.inboxResponsible=next;resetInboxSelection();}
    return next;
  }
  function inboxChannels() {
    const responsible=resolveInboxResponsible();if(!responsible)return [];
    const ids=new Set(state.conversations.filter(c=>inInboxScope(c,responsible)).map(c=>c.channelId));
    return state.channels.filter(channel=>channel.managerId===responsible || ids.has(channel.id));
  }
  function syncInboxSelection() {
    const responsible=resolveInboxResponsible(),selected=activeConversation();
    if(state.activeConversation && (!selected || !inInboxScope(selected,responsible)))resetInboxSelection();
    if(state.channelFilter!=='all' && !inboxChannels().some(channel=>channel.id===state.channelFilter))state.channelFilter='all';
    return responsible;
  }
  function inboxConversation(id) {const responsible=resolveInboxResponsible();return responsible?state.conversations.find(c=>c.id===id && inInboxScope(c,responsible)):null;}
  function openInboxChannel(id) {
    const channel=state.channels.find(c=>c.id===id);if(!channel)return false;
    if(!resolveInboxResponsible())setInboxResponsible(channel.managerId);
    if(!inboxChannels().some(c=>c.id===id))return false;
    resetInboxSelection();state.channelFilter=id;state.view='inbox';return true;
  }
  function renderInboxResponsible() {
    const responsible=resolveInboxResponsible();
    if(!isAdmin())return `<div class="inbox-owner"><span>Atendimentos de</span><b>${esc(state.user?.name || 'Minha conta')}</b></div>`;
    return `<label class="field inbox-responsible">Responsável pelos atendimentos<select id="inboxResponsible" aria-label="Escolher responsável pelas conversas"><option value="">Escolha um responsável</option>${inboxResponsibleUsers().map(user=>`<option value="${esc(user.id)}" ${user.id===responsible?'selected':''}>${esc(user.name)}${!user.active?' · Pausado':''}</option>`).join('')}</select></label>`;
  }
  function filteredConversations() {
    const responsible=resolveInboxResponsible();
    let result = responsible?state.conversations.filter(c=>inInboxScope(c,responsible)):[];
    const operationsAvailable=Boolean(state.operations || result.some(conversation=>conversation.operations));
    if (state.channelFilter !== 'all') result = result.filter(c => c.channelId === state.channelFilter);
    if (state.filter === 'unread') result = result.filter(c => c.unreadCount > 0);
    if (state.filter === 'waiting') result = result.filter(conversation=>!isGroupConversation(conversation) && (operationsAvailable?conversationOperations(conversation)?.operationalStatus==='aguardando':waiting(conversation)));
    if (state.query.trim()) {
      const q = state.query.trim().toLocaleLowerCase('pt-BR');
      result = result.filter(c => {const contact=contactFor(c);return [conversationName(c),isGroupConversation(c)?'Grupo':contact?.phone,contact?.niche].join(' ').toLocaleLowerCase('pt-BR').includes(q);});
    }
    return result.slice().sort((a,b)=>(Date.parse(b.lastMessageAt)||0)-(Date.parse(a.lastMessageAt)||0));
  }
  function renderInbox(v) {
    const responsible=syncInboxSelection(),selected = activeConversation();
    const existing = $('ib');
    if (existing && existing.dataset.conversationId === (selected?.id || '')) {
      existing.className = `ib ${selected?'open':''} ${state.showInfo?'info':'noinfo'}`;
      const scope=renderInboxResponsible();if($('inboxScope').innerHTML!==scope)$('inboxScope').innerHTML=scope;
      $('conversationList').innerHTML = renderConversationList();
      existing.querySelector('.tabs').innerHTML = renderChannelTabs();
      existing.querySelectorAll('[data-filter]').forEach(b=>{b.classList.toggle('on',b.dataset.filter===state.filter);b.disabled=!responsible;});
      if ($('conversationSearch').value !== state.query) $('conversationSearch').value=state.query;
      $('conversationSearch').disabled=!responsible;
      if (selected) {
        existing.querySelector('.ch').innerHTML=renderConversationHeader(selected);
        updateSellerAction();
        const historyBar=existing.querySelector('.conversation-history-bar'),historyHtml=renderConversationHistory(selected);
        if(historyBar._historyHtml!==historyHtml){const historyOpen=historyBar.querySelector('details')?.open,historyFocus=historyBar.contains(document.activeElement)?document.activeElement?.dataset?.historyConversation?'[data-history-conversation]':'summary':null;historyBar.innerHTML=historyHtml;historyBar._historyHtml=historyHtml;if(historyOpen&&historyBar.querySelector('details'))historyBar.querySelector('details').open=true;if(historyFocus){const target=historyBar.querySelector(historyFocus);(target?.disabled?historyBar.querySelector('summary'):target)?.focus({preventScroll:true});}}
        const sharedBar=existing.querySelector('.shared-conversation-bar');if(sharedBar)sharedBar.innerHTML=operationalUI?.sharedConversationHtml(selected)||'';
        reconcileMessages(selected.id);
        const disabled=!connected(channelFor(selected)) || state.sending.has(selected.id) || !canReplyConversation(selected);
        $('messageForm').querySelectorAll('textarea,button').forEach(el=>el.disabled=disabled);
        if ($('messageText').value !== (state.drafts.get(selected.id)||'')) $('messageText').value=state.drafts.get(selected.id)||'';
        existing.querySelector('.composer-notice').hidden=connected(channelFor(selected));
        $('det').innerHTML=renderDetails(selected);
      } else {$('cv').innerHTML=renderConversation(null);$('det').innerHTML='';}
      return;
    }
    v.innerHTML = `<div class="ib ${selected ? 'open' : ''} ${state.showInfo ? 'info' : 'noinfo'}" id="ib"><div class="lst"><div class="lh"><div class="actions inbox-list-heading"><div><span class="inbox-eyebrow">Central de atendimento</span><h2>Conversas</h2></div><button class="btn" type="button" data-action="new-contact">Novo contato</button></div><div id="inboxScope">${renderInboxResponsible()}</div><label class="srch">${svg('search')}<input id="conversationSearch" placeholder="Buscar nome, nicho ou telefone" value="${esc(state.query)}" aria-label="Buscar conversas" autocomplete="off" ${!responsible?'disabled':''}></label><div class="tabs" aria-label="Filtrar número do responsável">${renderChannelTabs()}</div><div class="flt" aria-label="Filtrar conversas">${[['all','Todas'],['unread','Não lidas'],['waiting','Aguardando']].map(([id,label])=>`<button class="${state.filter===id?'on':''}" data-filter="${id}" ${!responsible?'disabled':''}>${label}</button>`).join('')}</div></div><div class="cl" id="conversationList">${renderConversationList()}</div></div><div class="cv" id="cv">${renderConversation(selected)}</div><aside class="det" id="det">${selected ? renderDetails(selected) : ''}</aside></div>`;
    $('ib').dataset.conversationId=selected?.id || '';
    $('msgs')?.querySelectorAll('[data-message-id]').forEach(node=>{
      const m=state.messages.get(selected?.id)?.messages.find(m=>String(m.id)===node.dataset.messageId);
      if(m) node._mediaSignature=mediaSignature(m);
    });
  }
  function renderChannelTabs() {
    if(!resolveInboxResponsible())return '';
    return `<button class="tab all ${state.channelFilter==='all'?'on':''}" data-channel-filter="all">Todos os números</button>${inboxChannels().map(c=>`<button class="tab all ${state.channelFilter===c.id?'on':''}" data-channel-filter="${esc(c.id)}" title="${esc(channelLabel(c))}">${esc(channelLabel(c))}</button>`).join('')}`;
  }
  function renderConversationList() {
    if(!resolveInboxResponsible())return '<div class="list-empty inbox-choice"><strong>Escolha um responsável</strong><span>Selecione a pessoa acima para ver somente os atendimentos atribuídos a ela.</span></div>';
    const result = filteredConversations();
    return result.length ? result.map(c => {
      const contact=contactFor(c),group=isGroupConversation(c),name=conversationName(c),st=stage(contact?.stage),m=c.lastMessage,channel=channelFor(c);
      const sender=m?messageSender({...m,conversationId:c.id}):'';
      const preview = m ? (m.direction==='out'?'Você: ':sender?sender+': ':'') + (mediaLabels[m.type] ? `${mediaLabels[m.type]}${m.text?' · '+m.text:''}` : m.type==='unsupported' ? 'Tipo de mensagem não suportado' : m.text || 'Mensagem sem texto') : 'Nenhuma mensagem';
      return `<button class="ci ${state.activeConversation===c.id?'on':''}" type="button" data-conversation="${esc(c.id)}" aria-pressed="${state.activeConversation===c.id}">${avatar(name)}<span class="t"><span class="r1"><b>${esc(name)}</b><small class="${c.unreadCount>0?'u':''}">${time(c.lastMessageAt)}</small></span><span class="r2"><span class="conversation-preview">${esc(preview)}</span>${c.unreadCount>0?`<em>${c.unreadCount}</em>`:''}</span><span class="r3">${group?'<span class="chip group-chip">Grupo</span>':`<span class="chip" style="--c:${st[2]}"><i></i>${st[1]}</span>`}<span class="via" title="${esc(channelLabel(channel))}">Número: ${esc(channelLabel(channel))}</span></span></span></button>`;
    }).join('') : '<div class="list-empty"><span>Nenhuma conversa neste filtro.</span><button class="btn" data-action="new-contact">Cadastrar contato</button></div>';
  }
  function renderMessage(m) {
    const system=m.direction==='system',sender=messageSender(m);
    const actions=operationalUI && !system?`<details class="message-action-menu"><summary aria-label="Ações da mensagem" title="Ações da mensagem">${svg('more')}</summary><div class="operation-message-actions"><button class="btn" type="button" data-message-ticket="${esc(m.id)}">Abrir chamado</button>${sharedModeConversation(state.conversations.find(c=>c.id===m.conversationId))?'<button class="btn" type="button" data-support-filter="all">Ver fila compartilhada</button>':''}${m.direction==='in' && isGroupConversation(state.conversations.find(c=>c.id===m.conversationId)) && !sharedModeConversation(state.conversations.find(c=>c.id===m.conversationId))?`<button class="btn" type="button" data-operation-decision="${esc(m.id)}" data-decision="resolved">Resolver</button><button class="btn" type="button" data-operation-decision="${esc(m.id)}" data-decision="no_response">Não exige resposta</button>`:''}</div></details>`:'';
    return `<div class="${messageClass(m)}" data-message-id="${esc(m.id)}">${system?'<small>Anotação / histórico interno</small>':''}<div class="message-sender" ${sender?'':'hidden'}>${esc(sender)}</div><div class="message-media">${renderMedia(m)}</div><div class="message-text">${esc(messageText(m))}</div><div class="message-footer"><div class="mt">${dateTime(m.createdAt)}</div><div class="message-status ${m.status==='failed'?'failed':''}" ${m.direction!=='out'?'hidden':''}>${renderMessageStatus(m)}</div>${actions}</div><div class="message-reactions" aria-label="Reações">${renderMessageReactions(m)}</div></div>`;
  }
  function messageReactions(message){return (Array.isArray(message?.reactions)?message.reactions:[]).filter(reaction=>reaction && typeof reaction.emoji==='string' && reaction.emoji.trim()).map(reaction=>({emoji:reaction.emoji,author:typeof reaction.senderName==='string' && reaction.senderName.trim()?reaction.senderName.trim():reaction.fromMe===true?'Número conectado':'Sem nome'}));}
  function renderMessageReactions(message){
    const groups=new Map();for(const reaction of messageReactions(message)){if(!groups.has(reaction.emoji))groups.set(reaction.emoji,[]);groups.get(reaction.emoji).push(reaction.author);}
    return [...groups].map(([emoji,authors])=>`<button class="reaction-chip" type="button" data-message-reactions="${esc(message.id)}" data-reaction-emoji="${esc(emoji)}" title="${esc(authors.join(', '))}" aria-label="${esc(`${emoji}: ${authors.length} ${authors.length===1?'reação':'reações'}. ${authors.join(', ')}`)}"><span aria-hidden="true">${esc(emoji)}</span><b>${authors.length}</b></button>`).join('');
  }
  function activeCachedMessage(id){
    if(!state.user || state.view!=='inbox' || !inboxConversation(state.activeConversation))return null;
    return state.messages.get(state.activeConversation)?.messages.find(message=>String(message.id)===String(id)) || null;
  }
  function showMessageReactions(id,emoji){
    const message=activeCachedMessage(id);if(!message)return;
    const reactions=messageReactions(message).filter(reaction=>reaction.emoji===emoji);if(!reactions.length)return;
    openModal('message-reactions','Reações',`<p>${reactions.length} ${reactions.length===1?'reação nesta mensagem':'reações nesta mensagem'}</p><ul class="reaction-authors">${reactions.map(reaction=>`<li><span aria-hidden="true">${esc(reaction.emoji)}</span><b>${esc(reaction.author)}</b></li>`).join('')}</ul><button class="btn pri" type="button" data-action="close-modal">Fechar</button>`);
  }
  const messageClass = m => `m ${m.direction==='out'?'o':''} ${m.direction==='system'?'system-note':''} ${m.type==='sticker'?'media-sticker':''}`;
  const messageText = m => m.type==='unsupported'?(typeof m.text==='string' && m.text.trim()?m.text:'Mensagem recebida em formato ainda não suportado.'):m.text || '';
  const renderMessageStatus = m => `${esc(statusLabels[m.status] || 'Status não informado')}${m.error?` · ${esc(errorText(m.error) || 'Falha no provedor')}`:''}`;
  const mediaSignature = m => JSON.stringify([m.type,m.media || null,m.mediaError || null,Boolean(m.mediaPending),m.mediaRetryable ?? null,state.fetchingMedia.has(m.id),state.mediaFetchErrors.get(m.id) || '']);
  const canFetchMedia = message => mediaTypes.has(message?.type) && (message.mediaRetryable===true || message.mediaRetryable!==false && Boolean(message.mediaPending));
  function mediaFetchButton(message){return canFetchMedia(message)?`<button class="btn media-fetch" type="button" data-fetch-media="${esc(message.id)}" ${state.fetchingMedia.has(message.id)?'disabled':''}>${state.fetchingMedia.has(message.id)?'Carregando arquivo…':message.mediaError || state.mediaFetchErrors.has(message.id)?'Tentar carregar novamente':'Carregar arquivo'}</button>`:'';}
  function renderMedia(m) {
    if (!mediaTypes.has(m.type)) return '';
    const url=mediaUrl(m), media=m.media || {}, label=mediaLabels[m.type];
    const error=state.mediaFetchErrors.get(m.id) || errorText(m.mediaError);
    if(m.mediaPending || !url) return `<div class="media-unavailable" ${error?'role="alert"':''}>${label}${m.mediaPending?': arquivo ainda não baixado.':' indisponível.'}${error?` ${esc(error)}`:!m.mediaPending?' O arquivo ainda não está disponível no servidor.':''}</div>${mediaFetchButton(m)}`;
    const filename=media.fileName || label;
    const download=`<a class="media-download" href="${esc(url)}" download="${esc(filename)}">Baixar arquivo</a>`;
    let content='';
    if (m.type==='image' || m.type==='sticker') content=`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" aria-label="Abrir ${label.toLowerCase()}"><img class="message-image ${m.type==='sticker'?'sticker-image':''}" src="${esc(url)}" alt="${esc(filename)}" loading="lazy"></a>${download}`;
    if (m.type==='audio') content=`<audio class="message-player" controls preload="metadata" src="${esc(url)}" aria-label="${esc(filename)}"></audio>${download}`;
    if (m.type==='video') content=`<video class="message-player" controls playsinline preload="metadata" src="${esc(url)}" aria-label="${esc(filename)}"></video>${download}`;
    if (m.type==='document') content=`<div class="media-document"><b>${esc(filename)}</b><small>${esc(media.mimeType || 'Tipo não informado')} · ${fileSize(media.size)}</small>${download}</div>`;
    return `${content}${m.type!=='document'?`<small class="media-meta">${esc(media.mimeType || label)} · ${fileSize(media.size)}</small>`:''}${error?`<div class="media-unavailable" role="alert">${esc(error)}</div>`:''}<div class="media-playback-error" hidden>Não foi possível exibir ou reproduzir este arquivo no navegador. Tente abrir ou baixar o arquivo.${mediaFetchButton(m)}</div>`;
  }
  function reconcileMessages(id) {
    const container=$('msgs'), cache=state.messages.get(id); if(!container) return;
    const messages=cache?.messages || [], wanted=new Set(messages.map(m=>String(m.id)));
    const nodes=new Map([...container.querySelectorAll('[data-message-id]')].map(n=>[n.dataset.messageId,n]));
    nodes.forEach((node,key)=>{if(!wanted.has(key)) node.remove();});
    let cursor=container.querySelector('[data-message-id]');
    for(const m of messages) {
      let node=nodes.get(String(m.id));
      if(!node) { const template=document.createElement('template'); template.innerHTML=renderMessage(m); node=template.content.firstElementChild; }
      else {
        node.className=messageClass(m);
        if(node._mediaSignature!==mediaSignature(m)) node.querySelector('.message-media').innerHTML=renderMedia(m);
        const sender=node.querySelector('.message-sender'),senderText=messageSender(m);sender.textContent=senderText;sender.hidden=!senderText;
        node.querySelector('.message-text').textContent=messageText(m);
        node.querySelector('.mt').textContent=dateTime(m.createdAt);
        const status=node.querySelector('.message-status'); status.innerHTML=renderMessageStatus(m); status.hidden=m.direction!=='out'; status.classList.toggle('failed',m.status==='failed');
        const reactions=node.querySelector('.message-reactions'),reactionHtml=renderMessageReactions(m);if(reactions && reactions.innerHTML!==reactionHtml)reactions.innerHTML=reactionHtml;
      }
      node._mediaSignature=mediaSignature(m);
      if(node!==cursor) container.insertBefore(node,cursor || null);
      else { cursor=cursor.nextElementSibling; while(cursor && !cursor.dataset.messageId) cursor=cursor.nextElementSibling; }
    }
    container.querySelectorAll('.messages-placeholder,.conversation-error,.messages-more').forEach(n=>n.remove());
    if(cache?.hasMore) {const b=document.createElement('button');b.type='button';b.className='btn messages-more';b.dataset.action='older';b.textContent='Carregar mensagens anteriores';container.prepend(b);}
    if(!messages.length) {const p=document.createElement('div');p.className='empty-block messages-placeholder';p.textContent=cache?'Nenhuma mensagem nesta conversa.':'Carregando mensagens…';container.append(p);}
    if(cache?.error) {const e=document.createElement('div');e.className='notice error conversation-error';e.append(document.createTextNode(cache.error+' '));const b=document.createElement('button');b.className='btn';b.dataset.action='reload-messages';b.textContent='Tentar novamente';e.append(b);container.append(e);}
  }
  function renderConversationHeader(c) {
    const contact=contactFor(c),channel=channelFor(c),name=conversationName(c);
    return `<button class="ibtn back" id="chatBackButton" type="button" data-action="back" aria-label="Voltar para conversas">${svg('back')}</button>${avatar(name)}<div class="t"><b>${esc(name)}</b><span class="conversation-header-context"><span class="conversation-channel-label">${esc(isGroupConversation(c)?'Grupo':contact?.phone || 'Contato individual')} · ${esc(channel?.name || 'Sem canal')}</span><span class="conversation-number-label">Número: ${esc(channelLabel(channel))}</span></span></div><div class="chat-tools"><button class="ibtn" type="button" data-action="details" aria-label="Informações e ações da conversa" title="Informações e anotações">${svg('info')}</button></div>`;
  }
  function renderSellerAction(c){
    const contact=contactFor(c);
    if(!state.user || !c || !inboxConversation(c.id) || !contact || isGroupConversation(c))return '';
    if(contact.stage==='ativo')return `<div class="seller-active-status" role="status">${svg('target')}<span>Seller ativo</span></div>`;
    const busy=state.sellerActivations.has(contact.id),error=state.sellerActivationErrors.get(c.id);
    return `<button class="btn seller-activate-button" type="button" data-activate-seller="${esc(c.id)}" ${busy?'disabled aria-busy="true"':''}>${svg('target')}${busy?'Salvando ativação…':'Marcar seller como ativo'}</button>${error?`<p class="seller-activation-error" role="alert">${esc(error)}</p>`:''}`;
  }
  function updateSellerAction(){
    const bar=$('sellerActionBar'),c=activeConversation();if(!bar || state.view!=='inbox')return;
    const html=c?renderSellerAction(c):'';if(bar.innerHTML!==html)bar.innerHTML=html;
  }
  async function activateSeller(conversationId){
    const c=inboxConversation(conversationId),contact=contactFor(c);
    if(!state.user || state.view!=='inbox' || state.activeConversation!==conversationId || !c || !contact || isGroupConversation(c) || contact.stage==='ativo' || state.sellerActivations.has(contact.id))return;
    const epoch=state.epoch,userId=state.user.id,role=state.user.role,pending=state.sellerActivations;
    const current=()=>state.epoch===epoch && state.user?.id===userId && state.user?.role===role && state.sellerActivations===pending;
    const sameConversation=()=>current() && state.view==='inbox' && state.activeConversation===conversationId && inboxConversation(conversationId)?.contactId===contact.id;
    pending.add(contact.id);state.sellerActivationErrors.delete(conversationId);updateSellerAction();
    try{
      const result=await api(`/api/contacts/${path(contact.id)}`,{method:'PATCH',body:{stage:'ativo',conversationId}});
      if(!current())return;
      if(result?.contact?.id!==contact.id || result.contact.stage!=='ativo')throw new ApiError('O servidor não confirmou a ativação. Confira os dados antes de tentar novamente.',0,'INVALID_RESPONSE');
      // A bootstrap already in flight may predate the PATCH. Finish it first,
      // then request a fresh authoritative snapshot without changing local totals.
      while(current()){
        await refreshCompletion;if(!current())return;
        if(state.refreshing)continue;
        await refresh({quiet:true});break;
      }
      if(sameConversation())toast('Seller marcado como ativo.');
    }catch(error){
      if(!current())return;
      if(error.status===401)showError(error);
      else if(sameConversation())state.sellerActivationErrors.set(conversationId,error.message);
    }finally{
      if(current()){pending.delete(contact.id);updateSellerAction();window.CrmPwaTryApplyUpdate?.();}
    }
  }
  function renderConversationHistory(c) {
    const key=`conversation:${c.id}`,busy=state.historyRequests.has(key),notice=historyNotice(channelFor(c),key);
    return `<details class="conversation-history-options"><summary>${svg('clock')}<span>Histórico da conversa</span>${busy?'<b>Solicitando…</b>':notice?'<i aria-label="Há uma atualização do histórico"></i>':''}</summary><div class="conversation-history-content"><p>As mensagens já salvas aparecem nesta conversa. Para tentar recuperar outras mensagens disponíveis no celular, consulte o WhatsApp.</p><button class="btn" type="button" data-history-conversation="${esc(c.id)}" ${busy || !connected(channelFor(c))?'disabled':''}>${busy?'Solicitando…':'Buscar anteriores no WhatsApp'}</button>${notice?`<p class="conversation-history-status" role="status">${esc(notice)}</p>`:'<small>A recuperação depende do histórico que o WhatsApp disponibilizar.</small>'}</div></details>`;
  }
  function renderConversation(c) {
    if (!c) return `<div class="empty conversation-empty"><div><span class="conversation-empty-icon" aria-hidden="true">${svg('inbox')}</span><h2>${resolveInboxResponsible()?'Seu atendimento começa aqui':'Escolha um responsável'}</h2><p>${resolveInboxResponsible()?'Escolha uma conversa para começar.':'Escolha um responsável para ver as conversas.'}</p><small>Conversas, histórico e informações em um só lugar.</small></div></div>`;
    const channel=channelFor(c); const cache=state.messages.get(c.id);
    const disabled=!connected(channel) || state.sending.has(c.id) || !canReplyConversation(c);
    return `<div class="ch">${renderConversationHeader(c)}</div><div class="seller-action-bar" id="sellerActionBar">${renderSellerAction(c)}</div><div class="conversation-history-bar">${renderConversationHistory(c)}</div><div class="shared-conversation-bar">${operationalUI?.sharedConversationHtml(c)||''}</div>
      <div class="msgs" id="msgs">${cache?.hasMore?'<button class="btn messages-more" data-action="older">Carregar mensagens anteriores</button>':''}${cache ? cache.messages.map(renderMessage).join('') || '<div class="empty-block messages-placeholder">Nenhuma mensagem nesta conversa.</div>' : '<div class="loading messages-placeholder">Carregando mensagens…</div>'}${cache?.error?`<div class="notice error conversation-error">${esc(cache.error)} <button class="btn" data-action="reload-messages">Tentar novamente</button></div>`:''}</div>
      <div class="composer-notice" ${connected(channel)?'hidden':''}>${channel && !isAdmin() && channel.managerId!==state.user.id?`Este número pertence a ${esc(channelOwnerName(channel))}. Peça ao responsável ou a um administrador master para reconectar.`:'WhatsApp desconectado. Abra Equipe para conectar por QR Code ou pelo número.'}</div>
      <form class="cmp" id="messageForm" data-conversation-id="${esc(c.id)}"><button class="ibtn attach-button" type="button" data-action="attach" aria-label="Anexar arquivo" title="Anexar foto, áudio, vídeo, documento ou figurinha" ${disabled?'disabled':''}>${svg('clip')}</button><div class="box"><textarea id="messageText" rows="1" name="text" placeholder="Escreva uma mensagem" aria-label="Mensagem" maxlength="10000" ${disabled?'disabled':''}>${esc(state.drafts.get(c.id) || '')}</textarea></div><button class="send" type="submit" aria-label="Enviar mensagem" ${disabled?'disabled':''}>${svg('send')}</button></form>`;
  }
  function renderDetails(c) {
    if(isGroupConversation(c)) return renderGroupDetails(c);
    const contact=contactFor(c); if (!contact) return empty('Contato indisponível.');
    const st=stage(contact.stage); const assignee=userFor(c.assigneeId);
    return `<div class="conversation-details"><div class="dh">${avatar(contact.name,'l')}<b>${esc(contact.name)}</b><span>${esc(contact.phone)}</span><span class="chip" style="--c:${st[2]}"><i></i>${st[1]}</span></div><div class="blk"><h3>Dados do contato</h3><dl class="kv"><dt>Volume mensal declarado</dt><dd>${money(contact.monthlyVolumeCents)}</dd><dt>Nicho</dt><dd>${esc(contact.niche || 'Não informado')}</dd><dt>Origem</dt><dd>${esc(contact.source || 'Não informada')}</dd><dt>Responsável</dt><dd>${esc(assignee?.name || 'Não atribuído')}</dd><dt>Cadastro</dt><dd>${date(contact.createdAt)}</dd></dl><div class="tags">${(contact.tags || []).map(t=>`<span class="chip">${esc(t)}</span>`).join('')}</div><div class="info-actions"><button class="btn" data-edit-contact="${esc(contact.id)}">Editar contato e etapa</button>${isAdmin()?`<button class="btn" data-transfer="${esc(c.id)}">Transferir atendimento</button>`:''}</div></div><div class="blk"><h3>Anotação interna</h3><form class="form-grid" id="noteForm" data-conversation-id="${esc(c.id)}"><label class="field"><span>Visível somente à equipe autorizada</span><textarea id="noteText" name="text" maxlength="10000" required placeholder="Escreva uma anotação">${esc(state.noteDrafts.get(c.id) || '')}</textarea></label><div class="form-error" role="alert"></div><button class="btn" type="submit">Salvar anotação</button></form></div></div>`;
  }
  function renderGroupDetails(c) {
    const contact=contactFor(c),channel=channelFor(c),name=conversationName(c),assignee=userFor(c.assigneeId);
    return `<div class="conversation-details"><div class="dh">${avatar(name,'l')}<b>${esc(name)}</b><span class="chip group-chip">Grupo</span></div><div class="blk"><h3>Informações do grupo</h3><dl class="kv"><dt>Canal</dt><dd>${esc(channel?.name || 'Sem canal')}</dd>${sharedModeConversation(c)?'<dt>Equipe de atendimento</dt><dd>Suporte BazePay</dd>':`<dt>Responsável</dt><dd>${esc(assignee?.name || 'Não atribuído')}</dd>`}<dt>Cadastro no CRM</dt><dd>${date(contact?.createdAt)}</dd></dl>${isAdmin()&&!sharedModeConversation(c)?`<div class="info-actions"><button class="btn" data-transfer="${esc(c.id)}">Transferir atendimento</button></div>`:''}</div><div class="blk"><h3>Anotação interna</h3><form class="form-grid" id="noteForm" data-conversation-id="${esc(c.id)}"><label class="field"><span>Visível somente à equipe autorizada</span><textarea id="noteText" name="text" maxlength="10000" required placeholder="Escreva uma anotação">${esc(state.noteDrafts.get(c.id) || '')}</textarea></label><div class="form-error" role="alert"></div><button class="btn" type="submit">Salvar anotação</button></form></div></div>`;
  }
  async function loadMessages(id, {quiet=false, older=false} = {}) {
    if(!inboxConversation(id))return;
    const epoch=state.epoch;
    const responsible=resolveInboxResponsible();
    const cache=state.messages.get(id);
    const query=older && cache?.nextBefore ? `?before=${encodeURIComponent(cache.nextBefore)}` : '';
    try {
      const result=await api(`/api/conversations/${path(id)}/messages${query}`);
      if (!Array.isArray(result.messages)) throw new ApiError('Não foi possível interpretar o histórico da conversa.');
      if (!state.user || epoch!==state.epoch || resolveInboxResponsible()!==responsible || !inboxConversation(id)) return;
      const current=state.messages.get(id);
      const merged=new Map((current?.messages || []).map(m=>[m.id,m]));
      result.messages.forEach(m=>merged.set(m.id,m));
      state.messages.set(id, {messages:[...merged.values()].sort((a,b)=>Date.parse(a.createdAt)-Date.parse(b.createdAt)),hasMore:older || !current?.loadedOlder ? Boolean(result.hasMore) : current.hasMore,nextBefore:older || !current?.loadedOlder ? result.nextBefore : current.nextBefore,loadedOlder:older || current?.loadedOlder || false,error:''});
      if (!quiet && state.view==='inbox' && state.activeConversation===id) renderView();
      if (state.view==='inbox' && state.activeConversation===id && !document.hidden) await markRead(id);
    } catch (error) {
      if(epoch!==state.epoch) return;
      if (error.status===401) { endSession('Sua sessão expirou. Entre novamente.'); return; }
      if(resolveInboxResponsible()!==responsible || !inboxConversation(id))return;
      const old=state.messages.get(id) || {messages:[],hasMore:false};
      state.messages.set(id,{...old,error:error.message});
      if (!quiet && state.view==='inbox' && state.activeConversation===id) renderView();
      if (quiet) throw error;
    }
  }
  async function markRead(id) {
    const c=inboxConversation(id),epoch=state.epoch,responsible=resolveInboxResponsible();
    if (!c?.unreadCount || state.reading.has(id)) return;
    state.reading.add(id);
    try {await api(`/api/conversations/${path(id)}/read`,{method:'POST',body:{}});const current=inboxConversation(id);if(epoch!==state.epoch || resolveInboxResponsible()!==responsible || !current)return;current.unreadCount=0;renderShell();if($('conversationList'))$('conversationList').innerHTML=renderConversationList();}
    finally {if(epoch===state.epoch)state.reading.delete(id);}
  }
  async function selectConversation(id,{selectResponsible=false}={}) {
    const conversation=state.conversations.find(c=>c.id===id);
    if(!canReadConversation(conversation))return;
    if(selectResponsible && isAdmin())setInboxResponsible(inboxResponsibleUsers().some(u=>u.id===conversation.assigneeId)?conversation.assigneeId:sharedConversation(conversation)?state.user.id:conversation.assigneeId);
    if(!inInboxScope(conversation,resolveInboxResponsible()))return;
    pushChatHistory();
    state.activeConversation=id; state.view='inbox'; state.showInfo=false;
    state.forceMessageBottom=true;
    renderShell(); renderView();
    if(isMobileLayout()) $('chatBackButton')?.focus({preventScroll:true});
    await loadMessages(id);
  }
  async function requestHistory(kind,id) {
    const key=`${kind}:${id}`,epoch=state.epoch;
    if(state.historyRequests.has(key)) return;
    state.historyRequests.add(key);
    if(!state.modal) renderView();
    try {
      const route=kind==='channel'?'channels':'conversations';
      const result=await api(`/api/${route}/${path(id)}/history`,{method:'POST',body:{}});
      if(epoch!==state.epoch) return;
      if(!result?.requested) throw new ApiError(typeof result?.message==='string'?result.message:'O servidor não confirmou a solicitação de histórico.');
      const message='Solicitação enviada ao celular. Mantenha-o conectado; o WhatsApp pode disponibilizar apenas parte do histórico.';
      state.historyNotices.set(key,message);toast(message);scheduleRefresh();
    } finally {state.historyRequests.delete(key);if(epoch===state.epoch && state.user && !state.modal) renderView();}
  }
  async function fetchPendingMedia(id) {
    const source=activeCachedMessage(id);if(!source || !canFetchMedia(source) || state.fetchingMedia.has(id))return;
    const epoch=state.epoch,userId=state.user.id,role=state.user.role,conversationId=source.conversationId,pending=state.fetchingMedia,errors=state.mediaFetchErrors;
    const current=()=>epoch===state.epoch && state.user?.id===userId && state.user?.role===role && state.fetchingMedia===pending && state.mediaFetchErrors===errors;
    const authorized=()=>current() && Boolean(inboxConversation(conversationId));
    pending.add(id);errors.delete(id);if(!state.modal)renderView();
    try {
      const result=await api(`/api/messages/${path(id)}/media/fetch`,{method:'POST',body:{}});
      if(!authorized())return;
      if(result?.message?.id!==id || result.message.conversationId!==conversationId)throw new ApiError('O servidor não confirmou o carregamento deste arquivo.');
      const m=result.message,cache=state.messages.get(conversationId);
      if(cache)state.messages.set(conversationId,{...cache,messages:cache.messages.map(old=>old.id===id?m:old)});
      scheduleRefresh();
    }catch(error){
      if(!authorized())return;
      if(error.status===401)showError(error);else errors.set(id,error.message || 'Não foi possível carregar o arquivo. Tente novamente.');
    }finally{if(current()){pending.delete(id);if(state.view==='inbox' && state.activeConversation===conversationId && !state.modal)renderView();}}
  }
  function funnelLocalDate(value){
    const parts=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));if(!parts)return null;
    const [year,month,day]=parts.slice(1).map(Number);if(year<1 || year>9999 || month<1 || month>12 || day<1 || day>31)return null;
    const result=new Date(0);result.setFullYear(year,month-1,day);result.setHours(0,0,0,0);
    return result.getFullYear()===year && result.getMonth()===month-1 && result.getDate()===day?result:null;
  }
  function funnelDateRange(){
    const start=state.funnelFrom?funnelLocalDate(state.funnelFrom):null,end=state.funnelTo?funnelLocalDate(state.funnelTo):null,active=Boolean(state.funnelFrom || state.funnelTo);
    if(state.funnelFrom && !start || state.funnelTo && !end)return {from:null,to:null,active,error:'Informe datas válidas para o período.'};
    if(start && end && start>end)return {from:null,to:null,active,error:'A data inicial deve ser anterior ou igual à data final.'};
    if(end)end.setDate(end.getDate()+1);
    return {from:start?.getTime() ?? null,to:end?.getTime() ?? null,active,error:''};
  }
  function funnelActivityAt(conversation){
    const operations=conversationOperations(conversation),value=operations && Object.hasOwn(operations,'lastActivityAt')?operations.lastActivityAt:conversation.lastMessageAt;
    return typeof value==='string' && Number.isFinite(Date.parse(value))?value:null;
  }
  function scopedFunnelConversations(){
    const responsible=!isAdmin()?state.user?.id:inboxResponsibleUsers().some(user=>user.id===state.funnelResponsible)?state.funnelResponsible:'all';
    return state.conversations.filter(conversation=>!isGroupConversation(conversation) && (isAdmin() && responsible==='all' || conversation.assigneeId===responsible));
  }
  function filteredFunnelConversations(){
    const range=funnelDateRange();if(range.error)return [];
    return scopedFunnelConversations().filter(conversation=>{if(!range.active)return true;const at=Date.parse(funnelActivityAt(conversation));return Number.isFinite(at) && (range.from===null || at>=range.from) && (range.to===null || at<range.to);}).sort((a,b)=>(Date.parse(funnelActivityAt(b)) || 0)-(Date.parse(funnelActivityAt(a)) || 0));
  }
  function operationalConversations(){return filteredFunnelConversations();}
  function funnelContacts(){
    const ids=new Set(filteredFunnelConversations().map(conversation=>conversation.contactId)),range=funnelDateRange();if(range.error)return [];
    const includeOrphans=isAdmin() && !range.active && !inboxResponsibleUsers().some(user=>user.id===state.funnelResponsible);
    return directContacts().filter(contact=>ids.has(contact.id) || includeOrphans && !state.conversations.some(conversation=>conversation.contactId===contact.id)).slice().sort((a,b)=>String(a.name || a.phone || '').localeCompare(String(b.name || b.phone || ''),'pt-BR'));
  }
  function funnelPeriodLabel(){
    const format=value=>{const parsed=funnelLocalDate(value);return parsed?parsed.toLocaleDateString('pt-BR'):value;};
    return state.funnelFrom && state.funnelTo?`${format(state.funnelFrom)} a ${format(state.funnelTo)}`:state.funnelFrom?`Desde ${format(state.funnelFrom)}`:state.funnelTo?`Até ${format(state.funnelTo)}`:'Todo o período';
  }
  function renderFunnelControls(){
    const open=state.funnelPeriodExpanded ?? (Boolean(state.funnelFrom || state.funnelTo) || !isMobileLayout());
    return `<div id="funnelControls" class="funnel-controls"><div class="funnel-control-heading"><div class="actions funnel-mode-switch" role="group" aria-label="Visão do funil"><button class="btn ${state.funnelMode==='operational'?'pri':''}" type="button" data-funnel-mode="operational" aria-pressed="${state.funnelMode==='operational'}">Atendimento automático</button><button class="btn ${state.funnelMode==='commercial'?'pri':''}" type="button" data-funnel-mode="commercial" aria-pressed="${state.funnelMode==='commercial'}">Etapa comercial</button></div>${isAdmin()?`<label class="field funnel-responsible-field"><span>Responsável</span><select id="funnelResponsible" aria-label="Gerente responsável"><option value="all">Visão geral</option>${inboxResponsibleUsers().map(user=>`<option value="${esc(user.id)}" ${state.funnelResponsible===user.id?'selected':''}>${esc(user.name)}</option>`).join('')}</select></label>`:`<p class="funnel-owner">${esc(state.user?.name)} · Meus atendimentos</p>`}</div><details id="funnelPeriodPanel" class="funnel-period" ${open?'open':''}><summary>${svg('agenda')}<span>Período</span><b id="funnelPeriodLabel">${esc(funnelPeriodLabel())}</b></summary><div class="funnel-period-fields"><label class="field">De<input id="funnelFrom" type="date" min="0001-01-01" max="9999-12-31" value="${esc(state.funnelFrom)}" aria-describedby="funnelPeriodHelp"></label><label class="field">Até<input id="funnelTo" type="date" min="0001-01-01" max="9999-12-31" value="${esc(state.funnelTo)}" aria-describedby="funnelPeriodHelp"></label><button class="btn" type="button" data-funnel-reset-period>Limpar período</button><p id="funnelPeriodHelp">Última atividade da conversa. O dia final é incluído. Este período não representa a data de ativação do seller.</p></div></details></div>`;
  }
  function renderFunnelFrame(v,body){
    const controls=$('funnelControls'),panel=$('funnelPeriodPanel');if(panel)state.funnelPeriodExpanded=panel.open;
    const currentBody=$('funnelBody'),sameAccount=v.dataset?.funnelUser===state.user?.id && v.dataset?.funnelRole===state.user?.role,matchingValues=$('funnelFrom')?.value===state.funnelFrom && $('funnelTo')?.value===state.funnelTo && (!isAdmin() || $('funnelResponsible')?.value===state.funnelResponsible),keepControls=sameAccount && matchingValues && controls?.contains?.(document.activeElement) && currentBody && v.dataset?.funnelMode===state.funnelMode;
    const previousBoard=currentBody?.querySelector?.('.kb'),retainBoard=sameAccount&&v.dataset?.funnelMode===state.funnelMode,boardPosition=retainBoard?{left:previousBoard?.scrollLeft||0,columns:[...(currentBody?.querySelectorAll?.('.kc[id]')||[])].map(column=>[column.id,column.querySelector('.kl')?.scrollTop||0])}:null;
    if(keepControls){currentBody.innerHTML=body;if($('funnelPeriodLabel'))$('funnelPeriodLabel').textContent=funnelPeriodLabel();}
    else v.innerHTML=`${renderFunnelControls()}<div id="funnelBody" class="funnel-body">${body}</div>`;
    if(boardPosition){const board=$('funnelBody')?.querySelector?.('.kb');if(board)board.scrollLeft=boardPosition.left;for(const [id,top]of boardPosition.columns){const list=$(id)?.querySelector('.kl');if(list)list.scrollTop=top;}}
    if(v.dataset){v.dataset.funnelMode=state.funnelMode;v.dataset.funnelUser=state.user?.id || '';v.dataset.funnelRole=state.user?.role || '';}
  }
  function renderFunnelSummary(conversations,contacts,commercial=false){
    const range=funnelDateRange(),active=contacts.filter(contact=>contact.stage==='ativo').length,noDate=range.active?scopedFunnelConversations().filter(conversation=>!funnelActivityAt(conversation)).length:0;
    return `<header class="funnel-summary"><div><h2>${commercial?'Etapas comerciais':'Atendimentos'} <span>${commercial?contacts.length:conversations.length}</span></h2><p>${commercial?'Contatos individuais':'Conversas individuais'} · ${esc(funnelPeriodLabel())}.</p>${!commercial?`<p class="funnel-rules">Novo até a primeira resposta. Inativo após ${operationsCount(state.operations?.inactiveDays) || 7} dias.</p>`:''}</div><button class="funnel-active-sellers ${state.funnelMode==='commercial' && state.funnelCommercialStage==='ativo'?'selected':''}" type="button" data-funnel-active-sellers><span>Sellers ativos</span><b>${active}</b><small>Ver ativos</small></button></header>${range.error?`<div class="notice warn funnel-date-error" role="alert">${esc(range.error)}</div>`:''}${noDate?`<p class="funnel-undated">${noDate} ${noDate===1?'atendimento sem data de atividade ficou':'atendimentos sem data de atividade ficaram'} fora do período.</p>`:''}`;
  }
  function funnelStageNavigation(columns,counts){
    const mode=state.funnelMode,previous=state.funnelMobileStage[mode],selected=columns.some(([id])=>id===previous)?previous:columns.find(([id])=>counts[id]>0)?.[0] || columns[0]?.[0] || '';
    state.funnelMobileStage[mode]=selected;
    return {selected,html:`<nav class="funnel-stage-nav" aria-label="${mode==='operational'?'Situações do atendimento':'Etapas comerciais'}">${columns.map(([id,label,color])=>`<button id="funnelStep-${id}" type="button" class="${id===selected?'selected':''}" data-funnel-column="${id}" aria-pressed="${id===selected}" aria-controls="funnelColumn-${id}" style="--c:${color}"><span><i></i>${esc(label)}</span><b>${counts[id]}</b></button>`).join('')}</nav>`};
  }
  function renderFunnelConversation(conversation){
    const contact=contactFor(conversation),operations=conversationOperations(conversation),commercial=stage(operations?.commercialStage || contact?.stage),channel=channelFor(conversation),name=conversationName(conversation);
    return `<button class="kd funnel-contact" type="button" data-open-conversation="${esc(conversation.id)}"><span class="r">${avatar(name,'s')}<span class="t"><b>${esc(name)}</b><span>${esc(contact?.phone || 'Telefone não disponível')}</span></span><span class="funnel-card-arrow" aria-hidden="true">${svg('back')}</span></span><dl class="funnel-card-facts"><div><dt>Gerente responsável</dt><dd>${esc(userFor(conversation.assigneeId)?.name || 'Não atribuído')}</dd></div><div><dt>WhatsApp de atendimento</dt><dd>${esc(channelLabel(channel))}</dd></div><div><dt>Última atividade</dt><dd>${funnelActivityAt(conversation)?dateTime(funnelActivityAt(conversation)):'Sem atividade registrada'}</dd></div></dl><span class="funnel-commercial-badge">${esc(commercial[1])}</span><p class="operation-origin">${esc(originDescription(operations?.origin))}${operations?.origin?.managerName?` · ${esc(operations.origin.managerName)}`:''}</p></button>`;
  }
  function renderOperationalFunnel(v){
    const conversations=operationalConversations(),contacts=funnelContacts(),unclassified=conversations.filter(conversation=>!operationalStages.some(([status])=>status===conversationOperations(conversation)?.operationalStatus)),descriptions={novo:'Ainda sem resposta enviada',em_conversa:'Última atividade enviada',aguardando:'Mensagem recebida após atendimento',inativo:'Sem atividade no prazo definido'};
    const navigation=funnelStageNavigation(operationalStages,Object.fromEntries(operationalStages.map(([status])=>[status,conversations.filter(conversation=>conversationOperations(conversation)?.operationalStatus===status).length])));
    const body=renderFunnelSummary(conversations,contacts)+(unclassified.length?`<div class="notice">${unclassified.length} ${unclassified.length===1?'atendimento aguarda':'atendimentos aguardam'} classificação do servidor. <button class="btn" type="button" data-action="retry">Consultar atualização</button></div>`:'')+navigation.html+`<div class="kb operational-board">${operationalStages.map(([status,label,color])=>{const rows=conversations.filter(conversation=>conversationOperations(conversation)?.operationalStatus===status);return `<section id="funnelColumn-${status}" class="kc ${status===navigation.selected?'funnel-column-selected':''}" style="--c:${color}"><div class="kch"><div class="r"><h3><i></i>${label}</h3><span class="n">${rows.length}</span></div><p class="funnel-column-help">${descriptions[status]}</p></div><div class="kl">${rows.map(renderFunnelConversation).join('') || empty('Nenhum atendimento nesta situação.')}</div></section>`;}).join('')}</div>`;
    renderFunnelFrame(v,body);
  }
  function renderFunnel(v){
    if(state.funnelMode==='operational')return renderOperationalFunnel(v);
    const conversations=filteredFunnelConversations(),contacts=funnelContacts(),selected=stages.some(([id])=>id===state.funnelCommercialStage)?state.funnelCommercialStage:'all',columns=selected==='all'?stages:stages.filter(([id])=>id===selected);
    const navigation=funnelStageNavigation(columns,Object.fromEntries(columns.map(([id])=>[id,contacts.filter(contact=>contact.stage===id).length])));
    const body=renderFunnelSummary(conversations,contacts,true)+`<div class="funnel-commercial-controls"><label class="field">Etapa comercial<select id="funnelCommercialStage"><option value="all">Todas as etapas</option>${stages.map(([id,label])=>`<option value="${id}" ${selected===id?'selected':''}>${label}</option>`).join('')}</select></label><button class="btn pri" type="button" data-action="new-contact">Novo contato</button></div>${navigation.html}<div class="kb commercial-board ${selected!=='all'?'single-stage':''}">${columns.map(s=>{const rows=contacts.filter(contact=>contact.stage===s[0]);return `<section id="funnelColumn-${s[0]}" class="kc ${s[0]===navigation.selected?'funnel-column-selected':''}" style="--c:${s[2]}"><div class="kch"><div class="r"><h3><i></i>${s[1]}</h3><span class="n">${rows.length}</span></div></div><div class="kl">${rows.map(contact=>{const own=conversations.filter(conversation=>conversation.contactId===contact.id),name=own.length?conversationName(own[0]):contact.name || contact.phone || 'Contato sem nome',managers=[...new Set(own.map(conversation=>userFor(conversation.assigneeId)?.name || 'Não atribuído'))];return `<button class="kd funnel-contact" type="button" data-edit-contact="${esc(contact.id)}"><span class="r">${avatar(name,'s')}<span class="t"><b>${esc(name)}</b><span>${esc(contact.phone || 'Telefone não disponível')}</span></span></span><dl class="funnel-card-facts"><div><dt>${managers.length>1?'Gerentes responsáveis':'Gerente responsável'}</dt><dd>${esc(managers.join(', ') || 'Sem atendimento atribuído')}</dd></div><div><dt>WhatsApp de atendimento</dt><dd>${esc([...new Set(own.map(conversation=>channelLabel(channelFor(conversation))))].join('; ') || 'Sem canal vinculado')}</dd></div><div><dt>Última atividade</dt><dd>${own[0] && funnelActivityAt(own[0])?dateTime(funnelActivityAt(own[0])):'Sem atividade registrada'}</dd></div></dl><div class="val">${money(contact.monthlyVolumeCents)}<small>volume mensal declarado</small></div></button>`;}).join('') || empty(s[0]==='ativo'?'Nenhum seller ativo neste recorte.':'Nenhum contato nesta etapa.')}</div></section>`;}).join('')}</div>`;
    renderFunnelFrame(v,body);
  }
  function renderTask(t) {
    const overdue=!t.completedAt && Date.parse(t.dueAt)<Date.now();
    return `<div class="card task-row ${t.completedAt?'done':''} ${overdue?'overdue':''}"><div class="task-body"><b>${esc(t.title)}</b><small>${dateTime(t.dueAt)} · ${esc(userFor(t.managerId)?.name || 'Responsável indisponível')}${overdue?' · Atrasada':''}</small></div><button class="btn ${t.completedAt?'':'pri'}" data-task="${esc(t.id)}" data-completed="${t.completedAt?'false':'true'}">${t.completedAt?'Reabrir':'Concluir'}</button></div>`;
  }
  function agendaDateKey(date) {
    return Number.isFinite(date?.getTime())?`${String(date.getFullYear()).padStart(4,'0')}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`:null;
  }
  function agendaLocalDate(year,month,day=1) {const date=new Date(0);date.setHours(12,0,0,0);date.setFullYear(year,month,day);return date;}
  function agendaParseDay(value) {
    if(typeof value!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
    const [year,month,day]=value.split('-').map(Number),date=agendaLocalDate(year,month-1,day);
    return year>=1 && year<=9999 && agendaDateKey(date)===value?date:null;
  }
  function agendaReset() {state.agenda=null;}
  function agendaPeople() {
    return isAdmin()?state.users.filter(person=>person && typeof person.id==='string' && ['admin','manager'].includes(person.role) && !isPendingUser(person)).slice().sort((a,b)=>String(a.name).localeCompare(String(b.name),'pt-BR')):state.user?[state.user]:[];
  }
  function agendaState(now=new Date()) {
    if(!state.user){agendaReset();return null;}
    if(!state.agenda || state.agenda.ownerUserId!==state.user.id || state.agenda.ownerRole!==state.user.role)state.agenda={ownerUserId:state.user.id,ownerRole:state.user.role,year:now.getFullYear(),month:now.getMonth(),selectedDay:agendaDateKey(now),mode:'day',responsibleId:isAdmin()?'all':state.user.id};
    const agenda=state.agenda;
    if(!Number.isInteger(agenda.year) || agenda.year<1 || agenda.year>9999 || !Number.isInteger(agenda.month) || agenda.month<0 || agenda.month>11){agenda.year=now.getFullYear();agenda.month=now.getMonth();}
    const selected=agendaParseDay(agenda.selectedDay);
    if(!selected || selected.getFullYear()!==agenda.year || selected.getMonth()!==agenda.month)agenda.selectedDay=agendaDateKey(agendaLocalDate(agenda.year,agenda.month,1));
    if(!['day','pending'].includes(agenda.mode))agenda.mode='day';
    if(!isAdmin())agenda.responsibleId=state.user.id;
    else if(agenda.responsibleId!=='all' && !agendaPeople().some(person=>person.id===agenda.responsibleId))agenda.responsibleId='all';
    return agenda;
  }
  function agendaTaskDay(task) {return agendaDateKey(new Date(task.dueAt));}
  function agendaModel(now=new Date()) {
    const agenda=agendaState(now);if(!agenda)return null;
    const tasks=state.tasks.filter(task=>task && (isAdmin()?agenda.responsibleId==='all' || task.managerId===agenda.responsibleId:task.managerId===state.user.id)).slice().sort((a,b)=>Boolean(a.completedAt)-Boolean(b.completedAt) || Date.parse(a.dueAt)-Date.parse(b.dueAt) || String(a.id).localeCompare(String(b.id)));
    const pending=tasks.filter(task=>!task.completedAt),overdue=pending.filter(task=>Date.parse(task.dueAt)<now.getTime()),completed=tasks.filter(task=>Boolean(task.completedAt)),days=new Map();
    for(const task of tasks){const key=agendaTaskDay(task);if(key){if(!days.has(key))days.set(key,[]);days.get(key).push(task);}}
    const first=agendaLocalDate(agenda.year,agenda.month,1),offset=(first.getDay()+6)%7,cells=[];
    for(let index=0;index<42;index++){const date=agendaLocalDate(agenda.year,agenda.month,index-offset+1),key=agendaDateKey(date),items=days.get(key)||[];cells.push({date,key,inMonth:date.getMonth()===agenda.month && date.getFullYear()===agenda.year,today:key===agendaDateKey(now),selected:key===agenda.selectedDay,total:items.length,pending:items.filter(task=>!task.completedAt).length,overdue:items.filter(task=>!task.completedAt && Date.parse(task.dueAt)<now.getTime()).length});}
    return {agenda,tasks,pending,overdue,completed,cells,dayTasks:days.get(agenda.selectedDay)||[]};
  }
  // Root event delegation calls these only; unrelated controls return false.
  // data-agenda-action: prev|next|today|day|mode|new-task.
  // day requires data-agenda-day=YYYY-MM-DD; mode requires day|pending.
  function handleAgendaClick(dataset={}) {
    if(!state.user || state.view!=='agenda')return false;
    const action=dataset.agendaAction;if(!['prev','next','today','day','mode','new-task'].includes(action))return false;
    const agenda=agendaState();
    if(action==='day'){const date=agendaParseDay(dataset.agendaDay);if(!date)return false;agenda.year=date.getFullYear();agenda.month=date.getMonth();agenda.selectedDay=dataset.agendaDay;agenda.mode='day';}
    else if(action==='mode'){if(!['day','pending'].includes(dataset.agendaMode))return false;agenda.mode=dataset.agendaMode;}
    else if(action==='today'){const date=new Date();agenda.year=date.getFullYear();agenda.month=date.getMonth();agenda.selectedDay=agendaDateKey(date);agenda.mode='day';}
    else if(action==='prev' || action==='next'){
      const first=agendaLocalDate(agenda.year,agenda.month+(action==='prev'?-1:1),1);if(first.getFullYear()<1 || first.getFullYear()>9999)return false;
      const last=agendaLocalDate(first.getFullYear(),first.getMonth()+1,0).getDate(),day=Math.min(agendaParseDay(agenda.selectedDay).getDate(),last);
      agenda.year=first.getFullYear();agenda.month=first.getMonth();agenda.selectedDay=agendaDateKey(agendaLocalDate(agenda.year,agenda.month,day));agenda.mode='day';
    } else if(action==='new-task'){
      const day=dataset.agendaDay || agenda.selectedDay;if(!agendaParseDay(day))return false;
      newTaskModal({date:day,managerId:agenda.responsibleId==='all'?null:agenda.responsibleId});return true;
    }
    renderView();return true;
  }
  function handleAgendaChange(element) {
    if(!state.user || state.view!=='agenda' || element?.id!=='agendaResponsible')return false;
    const agenda=agendaState();
    if(isAdmin())agenda.responsibleId=element.value==='all' || agendaPeople().some(person=>person.id===element.value)?element.value:'all';
    else agenda.responsibleId=state.user.id;
    renderView();return true;
  }
  function renderAgenda(v) {
    const model=agendaModel();if(!model){v.innerHTML='';return;}
    const {agenda,pending,overdue,completed,cells,dayTasks}=model,month=agendaLocalDate(agenda.year,agenda.month,1).toLocaleDateString('pt-BR',{month:'long',year:'numeric'}),selected=agendaParseDay(agenda.selectedDay).toLocaleDateString('pt-BR',{weekday:'long',day:'numeric',month:'long'});
    const rows=agenda.mode==='pending'?pending:dayTasks,weekdays=[['Seg','Segunda-feira'],['Ter','Terça-feira'],['Qua','Quarta-feira'],['Qui','Quinta-feira'],['Sex','Sexta-feira'],['Sáb','Sábado'],['Dom','Domingo']];
    const calendar=Array.from({length:6},(_,week)=>`<tr>${cells.slice(week*7,week*7+7).map(day=>{const label=day.date.toLocaleDateString('pt-BR',{weekday:'long',day:'numeric',month:'long',year:'numeric'}),valid=Boolean(agendaParseDay(day.key));return `<td><button type="button" class="agenda-day ${day.inMonth?'':'outside'} ${day.today?'today':''} ${day.selected?'selected':''}" data-agenda-action="day" data-agenda-day="${esc(day.key)}" aria-pressed="${day.selected}" ${day.today?'aria-current="date"':''} ${valid?'':'disabled'} aria-label="${esc(`${label}; ${day.total} ${day.total===1?'tarefa':'tarefas'}, ${day.pending} pendentes, ${day.overdue} atrasadas${day.today?'; hoje':''}${day.selected?'; dia selecionado':''}`)}"><span class="agenda-day-number">${day.date.getDate()}</span>${day.total?`<span class="agenda-day-count">${day.total}<span class="agenda-day-dot ${day.overdue?'late':day.pending?'pending':'done'}" aria-hidden="true"></span></span>`:''}</button></td>`;}).join('')}</tr>`).join('');
    v.innerHTML=`<section class="agenda-page"><header class="section-actions agenda-heading"><div><h2>${isAdmin()?'Agenda':'Minha agenda'}</h2><p>${isAdmin()?'Organize retornos e tarefas da equipe.':'Seus retornos e tarefas, organizados por data.'}</p></div><button class="btn pri" type="button" data-agenda-action="new-task" data-agenda-day="${esc(agenda.selectedDay)}">Nova tarefa</button></header><div class="agenda-toolbar">${isAdmin()?`<label class="field">Responsável<select id="agendaResponsible"><option value="all">Toda a equipe</option>${agendaPeople().map(person=>`<option value="${esc(person.id)}" ${agenda.responsibleId===person.id?'selected':''}>${esc(person.name)}${person.archivedAt?' · Removido':!person.active?' · Inativo':''}</option>`).join('')}</select></label>`:`<p class="agenda-owner">Compromissos de <strong>${esc(state.user.name)}</strong></p>`}<dl class="agenda-counters" aria-label="Resumo de todas as tarefas neste filtro"><div><dt>Pendentes</dt><dd>${pending.length}</dd></div><div><dt>Atrasadas</dt><dd>${overdue.length}</dd></div><div><dt>Concluídas</dt><dd>${completed.length}</dd></div></dl></div><div class="agenda-layout ${!isAdmin() || agenda.responsibleId!=='all'?'personal-agenda':''} ${agenda.mode==='pending'?'pending-mode':''}"><section class="card agenda-calendar" aria-label="Calendário mensal"><div class="agenda-month-controls"><button class="btn" type="button" data-agenda-action="prev" aria-label="Mês anterior">‹</button><h3 id="agendaMonthTitle">${esc(month)}</h3><button class="btn" type="button" data-agenda-action="next" aria-label="Próximo mês">›</button><button class="btn" type="button" data-agenda-action="today">Hoje</button></div><table class="agenda-month" aria-labelledby="agendaMonthTitle"><thead><tr>${weekdays.map(([short,full])=>`<th scope="col" aria-label="${full}">${short}</th>`).join('')}</tr></thead><tbody>${calendar}</tbody></table><p class="agenda-legend"><span><i class="pending"></i>Pendente</span><span><i class="late"></i>Atrasada</span><span><i class="done"></i>Concluída</span></p></section><section class="card agenda-tasks" aria-label="Tarefas da agenda"><div class="agenda-list-heading"><div class="agenda-list-tabs" role="group" aria-label="Visão das tarefas"><button class="btn ${agenda.mode==='day'?'pri':''}" type="button" data-agenda-action="mode" data-agenda-mode="day" aria-pressed="${agenda.mode==='day'}">Dia selecionado <span>${dayTasks.length}</span></button><button class="btn ${agenda.mode==='pending'?'pri':''}" type="button" data-agenda-action="mode" data-agenda-mode="pending" aria-pressed="${agenda.mode==='pending'}">Pendentes <span>${pending.length}</span></button></div><h3>${agenda.mode==='pending'?'Todas as pendências':esc(selected)}</h3><p>${agenda.mode==='pending'?'Inclui tarefas atrasadas e de outras datas.':'Tarefas previstas para o dia selecionado, incluindo as concluídas.'}</p>${agenda.mode==='day'?`<button class="btn" type="button" data-agenda-action="new-task" data-agenda-day="${esc(agenda.selectedDay)}">Nova tarefa neste dia</button>`:''}</div><div class="task-list">${rows.length?rows.map(renderTask).join(''):empty(agenda.mode==='pending'?'Nenhuma tarefa pendente neste filtro.':'Nenhuma tarefa neste dia.')}</div></section></div></section>`;
  }
  function resetTickets() {
    state.tickets=[];state.activeTicket=null;state.ticketEvidence.clear();
    for(const key of ['ticketDetails','ticketLoads','ticketErrors','ticketComments','ticketCommentRequests','ticketAdminDrafts','ticketMutations'])state[key].clear();
    state.ticketCreateDraft={title:'',description:'',priority:'normal',contactId:'',requestId:null,signature:null};
    state.ticketFilters={status:'all',department:'',priority:'',creator:''};
    state.ticketQuery='';
  }
  const canSeeTicket=ticket=>Boolean(state.user && ticket && (isAdmin() || ticket.createdById===state.user.id || ticket.sharedVisible===true));
  const visibleTickets=()=>state.tickets.filter(canSeeTicket);
  const ticketFor=id=>visibleTickets().find(ticket=>ticket.id===id);
  const ticketSellerContacts=()=>directContacts().filter(contact=>state.conversations.some(conversation=>conversation.contactId===contact.id && (isAdmin() || conversation.assigneeId===state.user?.id)));
  function syncTicketScope() {
    const allowed=new Set(visibleTickets().map(ticket=>ticket.id));
    if(state.activeTicket && !allowed.has(state.activeTicket))state.activeTicket=null;
    for(const key of ['ticketDetails','ticketErrors','ticketComments','ticketCommentRequests','ticketAdminDrafts','ticketEvidence'])for(const id of state[key].keys())if(!allowed.has(id))state[key].delete(id);
    if(!isAdmin())state.ticketAdminDrafts.clear();
    if(state.ticketCreateDraft.contactId && !ticketSellerContacts().some(contact=>contact.id===state.ticketCreateDraft.contactId))state.ticketCreateDraft.contactId='';
  }
  function filteredTickets() {
    const filters=state.ticketFilters,query=ticketSearchText(state.ticketQuery);
    return visibleTickets().filter(ticket=>(!filters.openOnly||!ticketClosed(ticket)) && (filters.status==='all' || (operationalUI?ticket.workflowStatus||ticket.status:ticket.status)===filters.status) && (!query || ticketSearchText([ticket.number,'#'+ticket.number,ticket.title,ticket.sellerName,ticket.sellerPhone,ticket.createdByName,ticket.assignedToName,ticket.department].join(' ')).includes(query)) && (!isAdmin() || (!filters.department || ticket.department===filters.department) && (!filters.priority || ticket.priority===filters.priority) && (!filters.creator || ticket.createdById===filters.creator))).slice().sort((a,b)=>(Date.parse(b.updatedAt)||0)-(Date.parse(a.updatedAt)||0) || Number(b.number)-Number(a.number));
  }
  const ticketSearchText=value=>String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('pt-BR').trim();
  function ticketSummaryScope(){return visibleTickets().filter(ticket=>!isAdmin() || !state.ticketFilters.creator || ticket.createdById===state.ticketFilters.creator);}
  function ticketCounts() {const counts=operationalUI?Object.fromEntries(Object.keys(workflowStatuses).map(key=>[key,0])):{open:0,in_progress:0,waiting:0,resolved:0};for(const ticket of ticketSummaryScope()){const status=operationalUI?ticket.workflowStatus||ticket.status:ticket.status;if(Object.hasOwn(counts,status))counts[status]+=1;}return counts;}
  function renderTicketSummary() {const counts=ticketCounts(),labels=operationalUI?workflowStatuses:{open:'Abertos',in_progress:'Em andamento',waiting:'Aguardando',resolved:'Resolvidos'};return Object.entries(labels).map(([status,label])=>`<button class="ticket-summary-item status-${status} ${state.ticketFilters.status===status?'on':''}" type="button" data-ticket-status="${status}" aria-pressed="${state.ticketFilters.status===status}"><span>${label}</span><b>${counts[status]}</b></button>`).join('');}
  function renderTicketBadges(ticket) {const status=Object.hasOwn(ticketStatuses,ticket.status)?ticket.status:'unknown',priority=Object.hasOwn(ticketPriorities,ticket.priority)?ticket.priority:'normal';return `<span class="ticket-status status-${status}">${esc(ticketStatus(ticket))}</span><span class="ticket-priority priority-${priority}">Prioridade ${esc(ticketPriority(ticket))}</span>`;}
  const ticketAssignee=ticket=>ticket.assignedToId?ticket.assignedToName || 'Responsável não identificado':'Não atribuído';
  const ticketStatus=ticket=>workflowStatuses[ticket?.workflowStatus] || ticketStatuses[ticket?.status] || 'Status não informado';
  const ticketPriority=ticket=>workflowPriorities[ticket?.workflowPriority] || ticketPriorities[ticket?.priority] || 'Normal';
  function ticketFilterChoices() {
    const tickets=visibleTickets(),filters=state.ticketFilters;
    const departments=[...new Set([...ticketDepartments,...tickets.map(ticket=>ticket.department || 'Triagem')])].sort((a,b)=>a.localeCompare(b,'pt-BR'));
    const creators=[...new Map(tickets.map(ticket=>[ticket.createdById,ticket.createdByName || 'Pessoa não disponível'])).entries()].sort((a,b)=>a[1].localeCompare(b[1],'pt-BR'));
    const selectedCreator=isAdmin()?userFor(filters.creator):null;if(selectedCreator && !creators.some(([id])=>id===selectedCreator.id))creators.push([selectedCreator.id,selectedCreator.name]);
    return {status:[['all','Todos os status'],...Object.entries(operationalUI?workflowStatuses:ticketStatuses)],department:[['','Todos os departamentos'],...departments.map(name=>[name,name])],priority:[['','Todas as prioridades'],...Object.entries(ticketPriorities)],creator:[['','Todas as pessoas'],...creators]};
  }
  function ticketFilterOptions(key,choices){return choices.map(([id,label])=>`<option value="${esc(id)}" ${state.ticketFilters[key]===id?'selected':''}>${esc(label)}</option>`).join('');}
  function ticketFiltersHtml() {
    const choices=ticketFilterChoices(),field=(key,label)=>`<label class="field">${label}<select data-ticket-filter="${key}">${ticketFilterOptions(key,choices[key])}</select></label>`;
    return `<div class="ticket-filters">${field('status','Status')}${isAdmin()?field('department','Departamento')+field('priority','Prioridade')+field('creator','Aberto por'):''}${operationalUI?`<label class="operation-check"><input type="checkbox" data-ticket-open-only ${state.ticketFilters.openOnly?'checked':''}> Somente chamados em aberto</label>`:''}</div>`;
  }
  function syncTicketFilters(blurred=null){
    const container=$('ticketFilters'),selects=[...(container?.querySelectorAll('select[data-ticket-filter]') || [])];if(!selects.length)return false;
    const choices=ticketFilterChoices();
    for(const select of selects){
      const key=select.dataset.ticketFilter;if(!Object.hasOwn(choices,key))continue;
      const html=ticketFilterOptions(key,choices[key]);
      // Keep an open native picker and its options intact; apply new choices on blur.
      if((document.activeElement!==select || select===blurred) && select.innerHTML!==html)select.innerHTML=html;
      if(select.value!==state.ticketFilters[key])select.value=state.ticketFilters[key];
      select.onblur=()=>{if(state.user && state.view==='tickets' && $('ticketFilters')?.querySelector(`select[data-ticket-filter="${key}"]`)===select)syncTicketFilters(select);};
    }
    return true;
  }
  function renderTicketList() {
    const tickets=filteredTickets();
    return tickets.length?`<div class="ticket-list">${tickets.map(ticket=>`<button class="card ticket-row" type="button" data-ticket="${esc(ticket.id)}"><div class="ticket-row-heading"><span class="ticket-number ticket-protocol">Chamado #${esc(ticket.number)}</span>${renderTicketBadges(ticket)}</div><div class="ticket-row-main"><span class="ticket-subject-label">Assunto</span><h3>${esc(ticket.title)}</h3><p class="ticket-seller"><span>Seller</span> ${esc(ticket.sellerName || 'Não vinculado')}${ticket.sellerPhone?` · ${esc(ticket.sellerPhone)}`:''}</p></div><dl class="ticket-row-meta"><div><dt>Aberto por</dt><dd>${esc(ticket.createdByName || 'Não identificado')}</dd></div><div><dt>Departamento</dt><dd>${esc(ticket.department || 'Triagem')}</dd></div><div><dt>Responsável</dt><dd>${esc(ticketAssignee(ticket))}</dd></div><div><dt>Aberto em</dt><dd>${dateTime(ticket.createdAt)}</dd></div><div><dt>Atualizado em</dt><dd>${dateTime(ticket.updatedAt)}</dd></div>${ticket.resolvedAt?`<div><dt>Resolvido em</dt><dd>${dateTime(ticket.resolvedAt)}</dd></div>`:''}</dl>${state.ticketComments.get(ticket.id)?.trim() || state.ticketAdminDrafts.has(ticket.id)?'<small class="ticket-draft">Rascunho em aberto</small>':''}</button>`).join('')}</div>`:renderTicketEmpty();
  }
  function renderTicketEmpty() {return ticketSummaryScope().length?'<div class="empty-block ticket-empty"><h3>Nenhum chamado encontrado</h3><p>Ajuste a busca ou os filtros.</p></div>':'<div class="empty-block ticket-empty"><h3>Nenhum chamado aberto ainda</h3><p>Crie um chamado para registrar uma dúvida ou problema.</p></div>';}
  function renderTicketHeading(ticket) {
    return `<header class="ticket-detail-heading"><div class="section-actions"><span class="ticket-protocol">Chamado #${esc(ticket.number)}</span><button class="btn" type="button" data-action="tickets-back">Voltar à lista</button></div><span class="ticket-subject-label">Assunto</span><h2 id="ticketTitle" tabindex="-1">${esc(ticket.title)}</h2><div class="ticket-badges">${renderTicketBadges(ticket)}</div><dl class="ticket-metadata"><div><dt>Seller</dt><dd>${esc(ticket.sellerName || 'Não vinculado')}${ticket.sellerPhone?` · ${esc(ticket.sellerPhone)}`:''}</dd></div><div><dt>Aberto por</dt><dd>${esc(ticket.createdByName || 'Não identificado')}</dd></div><div><dt>Departamento</dt><dd>${esc(ticket.department || 'Triagem')}</dd></div><div><dt>Responsável</dt><dd>${esc(ticketAssignee(ticket))}</dd></div><div><dt>Aberto em</dt><dd>${dateTime(ticket.createdAt)}</dd></div><div><dt>Atualizado em</dt><dd>${dateTime(ticket.updatedAt)}</dd></div>${ticket.resolvedAt?`<div><dt>Resolvido em</dt><dd>${dateTime(ticket.resolvedAt)}</dd></div>`:''}</dl></header>`;
  }
  function renderTicketOverview(ticket) {
    const conversation=ticket.contactId?state.conversations.find(c=>c.contactId===ticket.contactId && canReadConversation(c)):null;
    return `${operationalUI?.ticketSupportHtml?.(ticket)||''}${ticket.origin?`<section class="ticket-origin-summary"><h3>Origem do WhatsApp</h3><p>${esc(ticket.origin.groupName||'Conversa individual')} · ${dateTime(ticket.origin.messageAt)}</p><p>${esc(ticket.attendanceId?'Suporte BazePay · Responsabilidade por atendimento':userFor(ticket.origin.managerId)?.name||'Responsável registrado na origem')}</p>${ticket.origin.excerpt?`<p class="ticket-text">${esc(ticket.origin.excerpt)}</p>`:''}</section>`:''}<section class="card ticket-overview ticket-initial-message"><h3>Mensagem inicial</h3><p class="ticket-text">${esc(ticket.description || 'Carregando os detalhes…')}</p>${conversation?`<button class="btn" type="button" data-open-conversation="${esc(conversation.id)}">Ver conversa</button>`:''}</section>${ticketClosed(ticket) && ticket.resolution?`<section class="card ticket-resolution"><h3>Resolução registrada</h3><p class="ticket-text">${esc(ticket.resolution)}</p>${ticket.resolvedAt?`<small>Resolvido em ${dateTime(ticket.resolvedAt)}</small>`:''}</section>`:''}`;
  }
  function renderTicketEvents(events=[]) {
    const labels={created:'Abertura',comment:'Comentário',status_changed:'Status',priority_changed:'Prioridade',department_changed:'Departamento',assignment_changed:'Responsável',resolved:'Resolução',reopened:'Reabertura'};
    return `<section class="card ticket-history"><h3>Histórico de acompanhamento</h3>${events.length?`<ol class="ticket-events ticket-timeline">${events.map(event=>`<li><span class="ticket-event-type">${esc(labels[event.kind] || 'Atualização')}</span><div><b>${esc(event.actorName || 'Operação')}</b><time>${dateTime(event.createdAt)}</time></div><p class="ticket-text">${esc(event.text || ({created:'Chamado criado.',updated:'Chamado atualizado.',resolved:'Chamado resolvido.',reopened:'Chamado reaberto.'}[event.kind] || 'Atualização registrada.'))}</p></li>`).join('')}</ol>`:empty('Nenhuma atualização carregada.')}</section>`;
  }
  const ticketCommentHint=ticket=>!isAdmin() && ticketClosed(ticket)?'Enviar uma nova mensagem reabrirá este chamado.':'O comentário ficará no histórico deste chamado, visível à equipe autorizada.';
  function ticketAdminValues(ticket) {return {status:ticket.workflowStatus||ticket.status,priority:ticket.workflowPriority||ticket.priority || 'normal',department:ticket.department || 'Triagem',assignedToId:ticket.assignedToId || '',resolution:ticket.resolution || '',...(ticket.workflowStatus?{category:ticket.category||'other',dueAt:operationalUI?.localDateInput(ticket.dueAt)||''}:{})};}
  function renderTicketAdmin(ticket) {
    if(!isAdmin())return '';
    const draft=state.ticketAdminDrafts.get(ticket.id)?.values || ticketAdminValues(ticket),admins=state.users.filter(user=>user.role==='admin' && user.active && !isPendingUser(user) && !isArchivedUser(user)),busy=state.ticketMutations.has('admin:'+ticket.id);
    return `<section class="card ticket-triage"><h3>Encaminhamento e resolução</h3><form class="form-grid" id="ticketAdminForm" data-ticket-id="${esc(ticket.id)}"><fieldset class="ticket-fields" ${busy?'disabled':''}><div class="field-row"><label class="field">Status<select name="status">${Object.entries(adminTicketStatuses(ticket)).map(([id,label])=>`<option value="${id}" ${draft.status===id?'selected':''}>${label}</option>`).join('')}</select></label>${operationalUI?`<label class="field">Categoria<select name="category">${Object.entries(ticketCategories).map(([id,title])=>`<option value="${id}" ${(draft.category||'other')===id?'selected':''}>${title}</option>`).join('')}</select></label><label class="field">Prazo (opcional)<input name="dueAt" type="datetime-local" value="${esc(draft.dueAt||'')}"></label>`:''}<label class="field">Prioridade<select name="priority">${Object.entries(operationalUI?workflowPriorities:ticketPriorities).map(([id,label])=>`<option value="${id}" ${draft.priority===id?'selected':''}>${label}</option>`).join('')}</select></label></div><label class="field">Departamento<input name="department" required maxlength="80" value="${esc(draft.department)}" placeholder="Triagem" list="ticketDepartments"><datalist id="ticketDepartments">${ticketDepartments.map(name=>`<option value="${esc(name)}"></option>`).join('')}</datalist><small>Escolha uma opção ou informe outro departamento.</small></label><label class="field">Responsável<select name="assignedToId"><option value="">Sem responsável</option>${draft.assignedToId && !admins.some(user=>user.id===draft.assignedToId)?`<option value="${esc(draft.assignedToId)}" selected>${esc(ticket.assignedToName || 'Responsável atual')} · Indisponível</option>`:''}${admins.map(user=>`<option value="${esc(user.id)}" ${draft.assignedToId===user.id?'selected':''}>${esc(user.name)}</option>`).join('')}</select></label>${ticket.workflowStatus?`<label class="field">Categoria<select name="category">${Object.entries(ticketCategories).map(([id,title])=>`<option value="${id}" ${draft.category===id?'selected':''}>${title}</option>`).join('')}</select></label><label class="field">Prazo<input name="dueAt" type="datetime-local" value="${esc(draft.dueAt)}"></label>`:''}<label class="field" id="ticketResolutionField" ${['resolved','closed'].includes(draft.status)?'':'hidden'}>Resolução<textarea name="resolution" maxlength="8000" ${['resolved','closed'].includes(draft.status)?'required':''} rows="4" placeholder="Explique como o problema foi resolvido">${esc(draft.resolution)}</textarea></label></fieldset><div class="form-error" role="alert"></div><div class="actions"><button class="btn pri" type="submit" ${busy?'disabled':''}>Salvar alterações</button><button class="btn" type="button" data-action="ticket-discard-admin" ${busy?'disabled':''}>Descartar alterações</button></div></form></section>`;
  }
  function renderTickets(v) {
    syncTicketScope();const id=state.activeTicket,ticket=id?(state.ticketDetails.get(id)?.ticket || ticketFor(id)):null;
    if(!ticket) {
      const scope=ticketSummaryScope(),title=isAdmin()?(state.ticketFilters.creator?`Chamados de ${userFor(state.ticketFilters.creator)?.name || 'responsável indisponível'}`:'Central de chamados'):'Meus chamados',total=scope.length,pending=scope.filter(item=>item.status!=='resolved').length,counts=`${pending} em aberto · ${total} no total`,summary=renderTicketSummary(),filters=ticketFiltersHtml(),list=renderTicketList(),result=`Exibindo ${filteredTickets().length} de ${total} chamados`;
      const advancedFilters=(isAdmin()?['department','priority','creator'].filter(key=>Boolean(state.ticketFilters[key])).length:0)+(state.ticketFilters.openOnly?1:0),appliedFilters=advancedFilters+(state.ticketFilters.status!=='all'?1:0),filterLabel=`Filtros · ${appliedFilters} ${appliedFilters===1?'aplicado':'aplicados'}`;
      if($('ticketsPage')?.dataset.role===state.user?.role) {if($('ticketScopeTitle'))$('ticketScopeTitle').textContent=title;if($('ticketSummary').innerHTML!==summary)$('ticketSummary').innerHTML=summary;if(!syncTicketFilters() && $('ticketFilters').innerHTML!==filters)$('ticketFilters').innerHTML=filters;if($('ticketList').innerHTML!==list)$('ticketList').innerHTML=list;$('ticketFilterSummary').textContent=filterLabel;$('ticketPendingCount').textContent=counts;$('ticketResultCount').textContent=result;if($('ticketSearch').value!==state.ticketQuery)$('ticketSearch').value=state.ticketQuery;return;}
      v.innerHTML=`<section class="tickets-page" id="ticketsPage"><header class="section-actions tickets-heading"><div><h2 id="ticketScopeTitle">${esc(title)}</h2><p id="ticketPendingCount">${counts}</p></div><button class="btn pri" type="button" data-action="new-ticket">Novo chamado</button></header><div class="ticket-summary" id="ticketSummary" role="group" aria-label="Chamados por status">${summary}</div><div class="ticket-toolbar"><label class="ticket-search srch">${svg('search')}<input type="search" id="ticketSearch" value="${esc(state.ticketQuery)}" placeholder="Buscar protocolo, assunto, seller ou pessoa" aria-label="Buscar chamados" autocomplete="off" maxlength="200"></label><button class="btn" type="button" data-action="ticket-reset-filters">Limpar filtros</button></div><details class="ticket-filter-panel" id="ticketFilterPanel" ${!isMobileLayout() || advancedFilters?'open':''}><summary id="ticketFilterSummary">${filterLabel}</summary><div id="ticketFilters">${filters}</div></details><div class="ticket-results-heading"><span id="ticketResultCount">${result}</span></div><div id="ticketList">${list}</div></section>`;$('ticketsPage').dataset.role=state.user?.role;return;
    }
    const detail=state.ticketDetails.get(id),error=state.ticketErrors.get(id),existing=$('ticketDetail');
    const heading=renderTicketHeading(ticket),overview=renderTicketOverview(ticket),events=renderTicketEvents(detail?.events),notice=error?`<div class="notice error">${esc(error)} <button class="btn" type="button" data-action="ticket-retry">Tentar novamente</button></div>`:!detail?'<div class="loading">Carregando chamado…</div>':'';
    if(existing?.dataset.ticketId===id) {
      for(const [node,html] of [['ticketHeading',heading],['ticketOverview',overview],['ticketEvents',events],['ticketNotice',notice],['ticketCommentHint',ticketCommentHint(ticket)],['ticketEvidenceLinks',ticketEvidenceLinks(ticket)]])if($(node) && $(node).innerHTML!==html)$(node).innerHTML=html;
      if(isAdmin() && !state.ticketAdminDrafts.has(id) && !state.ticketMutations.has('admin:'+id)) {const html=renderTicketAdmin(ticket);if($('ticketAdmin').innerHTML!==html)$('ticketAdmin').innerHTML=html;}
      else if(!isAdmin())$('ticketAdmin').innerHTML='';
      return;
    }
    v.innerHTML=`<div class="ticket-detail" id="ticketDetail" data-ticket-id="${esc(id)}"><div id="ticketHeading">${heading}</div><div id="ticketNotice">${notice}</div><div class="ticket-detail-grid"><div class="ticket-main"><div id="ticketOverview">${overview}</div><div id="ticketEvents">${events}</div>${operationalUI?renderTicketEvidence(ticket):''}<section class="card"><h3>Adicionar comentário</h3><p class="panel-sub" id="ticketCommentHint">${ticketCommentHint(ticket)}</p><form class="form-grid" id="ticketCommentForm" data-ticket-id="${esc(id)}"><label class="field">Mensagem para a equipe<textarea name="text" id="ticketCommentText" rows="4" maxlength="4000" required>${esc(state.ticketComments.get(id) || '')}</textarea></label><div class="form-error" role="alert"></div><button class="btn pri" type="submit" ${state.ticketMutations.has('comment:'+id)?'disabled':''}>Enviar comentário</button></form></section></div><aside id="ticketAdmin">${detail?renderTicketAdmin(ticket):''}</aside></div></div>`;
    $('ticketDetail').dataset.ticketId=id;
  }
  async function loadTicket(id,{quiet=false}={}) {
    if(!ticketFor(id))return;
    if(state.ticketLoads.has(id))return state.ticketLoads.get(id);
    const epoch=state.epoch,userId=state.user?.id;
    const request=(async()=>{try {const result=await api(`/api/tickets/${path(id)}`);if(epoch!==state.epoch || state.user?.id!==userId || !ticketFor(id))return;applyTicketResult(result,id);state.ticketErrors.delete(id);}
      catch(error){if(epoch!==state.epoch || state.user?.id!==userId)return;if(error.status===401){endSession('Sua sessão expirou. Entre novamente.');return;}if(ticketFor(id))state.ticketErrors.set(id,error.message);}
      finally{if(state.ticketLoads.get(id)===request)state.ticketLoads.delete(id);if(!quiet && epoch===state.epoch && state.user && state.view==='tickets' && state.activeTicket===id && !state.modal)renderView();}})();
    state.ticketLoads.set(id,request);return request;
  }
  function applyTicketResult(result,id) {
    if(typeof id!=='string' || !id || !result?.ticket || result.ticket.id!==id || !canSeeTicket(result.ticket) || !Array.isArray(result.events))throw new ApiError('O servidor não confirmou os dados do chamado.');
    const index=state.tickets.findIndex(ticket=>ticket.id===id);if(index<0)state.tickets.push(result.ticket);else state.tickets[index]=result.ticket;
    state.ticketDetails.set(id,{ticket:result.ticket,events:result.events});return result.ticket;
  }
  async function openTicket(id) {if(!ticketFor(id))return;state.activeTicket=id;state.view='tickets';renderShell();renderView();$('view').scrollTop=0;await loadTicket(id);if(state.activeTicket===id && state.view==='tickets')$('ticketTitle')?.focus({preventScroll:true});}
  function openMessageTicket(id){
    if(!state.user || state.user.developerOnly || typeof id!=='string' || !id)return;
    const message=activeCachedMessage(id),conversation=message?state.conversations.find(c=>c.id===message.conversationId):null;
    if(message && !canReadConversation(conversation))return;
    const draft=state.ticketCreateDraft;
    if(draft.title.trim() || draft.description.trim())throw new ApiError('Há um chamado em rascunho. Envie ou descarte esse rascunho antes de abrir outro.');
    draft.messageId=id;draft.contactId=conversation&&!isGroupConversation(conversation)?conversation.contactId:'';
    draft.description=message?.text || '';draft.title='';newTicketModal();
  }
  function newTicketModal() {
    const draft=state.ticketCreateDraft,contacts=ticketSellerContacts();
    openModal('ticket-new','Novo chamado',`${draft.messageId?'<div class="notice">Origem vinculada à mensagem selecionada. Seller, grupo, responsável e horário serão conferidos pelo servidor.</div>':''}<p>Descreva a dúvida ou o problema. Os administradores master receberão o chamado na plataforma.</p><form class="form-grid" id="ticketCreateForm"><fieldset class="ticket-fields" id="ticketCreateFields" ${state.ticketMutations.has('create')?'disabled':''}><label class="field">Assunto<input name="title" required maxlength="160" value="${esc(draft.title)}" placeholder="O que precisa ser resolvido?"></label><label class="field">Detalhes<textarea name="description" required maxlength="8000" rows="5" placeholder="Conte o que aconteceu e o que você precisa">${esc(draft.description)}</textarea></label><label class="field">Seller relacionado (opcional)<select name="contactId"><option value="">Sem seller vinculado</option>${contacts.map(contact=>`<option value="${esc(contact.id)}" ${draft.contactId===contact.id?'selected':''}>${esc(contact.name)} · ${esc(contact.phone || '')}</option>`).join('')}</select></label><label class="field">Prioridade<select name="priority">${Object.entries(ticketPriorities).map(([id,label])=>`<option value="${id}" ${draft.priority===id?'selected':''}>${label}</option>`).join('')}</select></label></fieldset><div class="form-error" role="alert"></div><div class="actions"><button class="btn pri" type="submit" ${state.ticketMutations.has('create')?'disabled':''}>Enviar chamado</button><button class="btn" type="button" data-action="ticket-discard-create" ${state.ticketMutations.has('create')?'disabled':''}>Descartar rascunho</button></div></form>`);
  }
  function ticketText(value,label,max) {const text=String(value || '').trim();if(!text || text.length>max)throw new ApiError(`Preencha ${label} com até ${max.toLocaleString('pt-BR')} caracteres.`);return text;}
  async function submitTicketCreate(form,values) {
    if(state.ticketMutations.has('create') || !state.user)return;
    const draft=state.ticketCreateDraft;for(const name of ['title','description','priority','contactId'])draft[name]=String(values.get(name) || (name==='priority'?'normal':''));
    const body={title:ticketText(draft.title,'o assunto',160),description:ticketText(draft.description,'os detalhes',8000),priority:draft.priority,...(draft.contactId?{contactId:draft.contactId}:{})};
    if(!Object.hasOwn(operationalUI?workflowPriorities:ticketPriorities,body.priority))throw new ApiError('Escolha uma prioridade válida.');
    if(operationalUI){draft.category=String(values.get('category')||'other');draft.dueAt=String(values.get('dueAt')||'');if(!Object.hasOwn(ticketCategories,draft.category))throw new ApiError('Escolha uma categoria válida.');body.category=draft.category;body.workflowPriority=body.priority;body.priority=body.priority==='low'?'normal':body.priority==='critical'?'urgent':body.priority;if(draft.messageId)body.messageId=draft.messageId;if(draft.dueAt){const due=new Date(draft.dueAt);if(!Number.isFinite(due.getTime()))throw new ApiError('Informe um prazo válido.');body.dueAt=due.toISOString();}}
    if(draft.contactId && !ticketSellerContacts().some(contact=>contact.id===draft.contactId))throw new ApiError('Este seller não está disponível. Escolha um contato dos seus atendimentos.');
    const signature=JSON.stringify(body);if(!draft.requestId || draft.signature!==signature){draft.requestId=crypto.randomUUID();draft.signature=signature;}
    const epoch=state.epoch,userId=state.user.id,modal=state.modal;state.ticketMutations.add('create');if($('ticketCreateFields'))$('ticketCreateFields').disabled=true;
    try {const result=await api('/api/tickets',{method:'POST',body:{...body,clientRequestId:draft.requestId}});if(epoch!==state.epoch || state.user?.id!==userId)return;const ticket=applyTicketResult(result,result?.ticket?.id);state.ticketCreateDraft={title:'',description:'',priority:'normal',contactId:'',requestId:null,signature:null};if(state.modal===modal && modal?.kind==='ticket-new'){closeModal();state.activeTicket=ticket.id;state.view='tickets';}await refresh({quiet:true});if(epoch===state.epoch && state.user){renderShell();if(!state.modal)renderView();toast('Chamado enviado para a equipe.');}}
    catch(error){if(epoch===state.epoch && state.user?.id===userId)throw error;}
    finally{if(epoch===state.epoch){state.ticketMutations.delete('create');if($('ticketCreateFields'))$('ticketCreateFields').disabled=false;}}
  }
  async function submitTicketComment(form,values) {
    const id=form.dataset.ticketId,key='comment:'+id,text=String(values.get('text') || '');if(!ticketFor(id) || state.ticketMutations.has(key))return;
    state.ticketComments.set(id,text);const trimmed=ticketText(text,'o comentário',4000),previous=state.ticketCommentRequests.get(id),clientRequestId=previous?.text===trimmed?previous.id:crypto.randomUUID();state.ticketCommentRequests.set(id,{text:trimmed,id:clientRequestId});
    const epoch=state.epoch,userId=state.user.id;state.ticketMutations.add(key);
    try {const result=await api(`/api/tickets/${path(id)}/comments`,{method:'POST',body:{text:trimmed,clientRequestId}});if(epoch!==state.epoch || state.user?.id!==userId || !ticketFor(id))return;applyTicketResult(result,id);if((state.ticketComments.get(id) || '').trim()===trimmed){state.ticketComments.delete(id);if(state.activeTicket===id && $('ticketCommentText'))$('ticketCommentText').value='';}state.ticketCommentRequests.delete(id);state.ticketErrors.delete(id);if(state.view==='tickets' && !state.modal)renderView();renderShell();}
    catch(error){if(epoch===state.epoch && state.user?.id===userId && ticketFor(id))throw error;}
    finally{if(epoch===state.epoch)state.ticketMutations.delete(key);}
  }
  function ticketEvidenceLinks(ticket){return (ticket.attachments||[]).filter(a=>a.ticketId===ticket.id && a.url===`/api/tickets/${path(ticket.id)}/attachments/${path(a.id)}`).map(a=>`<a href="${esc(a.url)}" download="${esc(a.fileName)}">${esc(a.fileName)} · ${fileSize(a.size)}</a>${a.caption?`<p>${esc(a.caption)}</p>`:''}`).join('') || '<p>Nenhuma evidência anexada.</p>';}
  function renderTicketEvidence(ticket){return `<section class="card"><h3>Evidências e anexos</h3><div class="ticket-attachment-list" id="ticketEvidenceLinks">${ticketEvidenceLinks(ticket)}</div><form id="ticketEvidenceForm" data-ticket-id="${esc(ticket.id)}" class="form-grid"><label class="field">Arquivo de evidência<input type="file" name="file" required><small>Até 25 MiB; somente formatos aceitos pelo servidor. Não envie senhas ou tokens.</small></label><label class="field">Descrição (opcional)<input name="caption" maxlength="1000"></label><div class="form-error" role="alert"></div><button class="btn" type="submit">Anexar evidência</button></form></section>`;}
  async function submitTicketEvidence(form,values){
    const id=form.dataset.ticketId;if(!ticketFor(id)||state.user?.developerOnly||state.ticketMutations.has('evidence:'+id))return;
    const file=state.ticketEvidence.get(id)?.file;if(!file)throw new ApiError('Escolha um arquivo para anexar.');if(file.size>25*1024*1024)throw new ApiError('Escolha um arquivo de até 25 MiB.');
    const epoch=state.epoch,userId=state.user.id,draft=state.ticketEvidence.get(id),key='evidence:'+id,caption=String(values.get('caption')||'');if(caption.length>1000)throw new ApiError('Use até 1.000 caracteres na descrição da evidência.');const signature=JSON.stringify([file.name,file.size,file.type,caption]);if(draft.signature&&draft.signature!==signature)draft.requestId=crypto.randomUUID();draft.signature=signature;state.ticketMutations.add(key);
    try{const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result||'').split(',')[1]||'');reader.onerror=()=>reject(new ApiError('Não foi possível ler o arquivo.'));reader.readAsDataURL(file);});if(epoch!==state.epoch||state.user?.id!==userId||!ticketFor(id))return;
      const mimeType=file.type||'application/octet-stream',type=mimeType.startsWith('image/')?'image':mimeType.startsWith('audio/')?'audio':mimeType.startsWith('video/')?'video':'document';
      await api(`/api/tickets/${path(id)}/attachments`,{method:'POST',body:{type,mimeType,fileName:file.name,data,caption,clientRequestId:draft.requestId},timeoutMs:90000});if(epoch!==state.epoch||state.user?.id!==userId||!ticketFor(id))return;if(state.ticketEvidence.get(id)===draft){state.ticketEvidence.delete(id);form.reset();}await loadTicket(id);toast('Evidência anexada ao chamado.');
    }finally{if(epoch===state.epoch)state.ticketMutations.delete(key);}
  }
  function captureTicketAdminDraft(form,values=null) {
    const id=form.dataset.ticketId,ticket=state.ticketDetails.get(id)?.ticket;if(!isAdmin() || !ticketFor(id) || !ticket)return;
    const current=ticketAdminValues(ticket),draft={};for(const name of Object.keys(current))draft[name]=String(values?values.get(name) || '':form.querySelector(`[name="${name}"]`)?.value || '');
    if(JSON.stringify(draft)===JSON.stringify(current))state.ticketAdminDrafts.delete(id);else state.ticketAdminDrafts.set(id,{values:draft,baseValues:state.ticketAdminDrafts.get(id)?.baseValues || current});
    if($('ticketResolutionField'))$('ticketResolutionField').hidden=!['resolved','closed'].includes(draft.status);const field=form.querySelector('[name="resolution"]');if(field)field.required=['resolved','closed'].includes(draft.status);
  }
  async function submitTicketAdmin(form,values) {
    const id=form.dataset.ticketId,key='admin:'+id,ticket=state.ticketDetails.get(id)?.ticket;if(!isAdmin() || !ticketFor(id) || !ticket || state.ticketMutations.has(key))return;
    captureTicketAdminDraft(form,values);const stored=state.ticketAdminDrafts.get(id);if(!stored)return;
    if(JSON.stringify(stored.baseValues)!==JSON.stringify(ticketAdminValues(ticket)))throw new ApiError('O encaminhamento mudou enquanto você editava. Descarte as alterações para revisar os dados atuais antes de salvar.');
    const draft=stored.values;if(!Object.hasOwn(adminTicketStatuses(ticket),draft.status) || !Object.hasOwn(adminTicketPriorities(ticket),draft.priority))throw new ApiError('Escolha um status e uma prioridade válidos.');
    const department=ticketText(draft.department,'o departamento',80),body={};for(const name of ['status','priority','assignedToId'])if(draft[name]!==stored.baseValues[name])body[name]=name==='assignedToId'?draft[name] || null:draft[name];if(department!==stored.baseValues.department)body.department=department;
    if(['resolved','closed'].includes(draft.status) && (body.status || draft.resolution!==stored.baseValues.resolution)){body.status=draft.status;body.resolution=ticketText(draft.resolution,'a resolução',8000);}
    if(ticket.workflowStatus){if(Object.hasOwn(body,'status')){body.workflowStatus=body.status;delete body.status;}if(Object.hasOwn(body,'priority')){body.workflowPriority=body.priority;delete body.priority;}if(draft.category!==stored.baseValues.category)body.category=draft.category;if(draft.dueAt!==stored.baseValues.dueAt){const due=draft.dueAt?new Date(draft.dueAt):null;if(due&&!Number.isFinite(due.getTime()))throw new ApiError('Informe um prazo válido.');body.dueAt=due?due.toISOString():null;}}
    if(body.assignedToId && !state.users.some(user=>user.id===body.assignedToId && user.role==='admin' && user.active && !isPendingUser(user) && !isArchivedUser(user)))throw new ApiError('Escolha um administrador ativo para acompanhar este chamado.');
    if(!Object.keys(body).length){state.ticketAdminDrafts.delete(id);return;}
    const epoch=state.epoch,userId=state.user.id;state.ticketMutations.add(key);form.querySelector('fieldset')?.setAttribute('disabled','');
    try {const result=await api(`/api/tickets/${path(id)}`,{method:'PATCH',body});if(epoch!==state.epoch || state.user?.id!==userId || !isAdmin() || !ticketFor(id))return;applyTicketResult(result,id);state.ticketAdminDrafts.delete(id);if(state.view==='tickets' && !state.modal)renderView();renderShell();toast('Encaminhamento atualizado.');}
    catch(error){if(epoch===state.epoch && state.user?.id===userId && isAdmin() && ticketFor(id))throw error;}
    finally{if(epoch===state.epoch){state.ticketMutations.delete(key);form.querySelector('fieldset')?.removeAttribute('disabled');}}
  }
  function canArchiveUser(user) {
    if(!isAdmin() || !user || isArchivedUser(user) || user.id===state.user.id)return false;
    return !(user.role==='admin' && user.active && !isPendingUser(user) && state.users.filter(person=>person.role==='admin' && person.active && !isPendingUser(person) && !isArchivedUser(person)).length<=1);
  }
  function userWorkCounts(id) {return {conversations:state.conversations.filter(c=>c.assigneeId===id).length,tasks:state.tasks.filter(task=>task.managerId===id && !task.completedAt).length,channels:state.channels.filter(channel=>channel.managerId===id).length,tickets:state.tickets.filter(ticket=>ticket.assignedToId===id).length};}
  function archiveReplacements(id) {return state.users.filter(user=>user.id!==id && user.active && !isPendingUser(user) && !isArchivedUser(user));}
  function archiveUserModal(id) {
    const user=state.users.find(person=>person.id===id);if(!canArchiveUser(user))return;
    const counts=userWorkCounts(id),required=Boolean(counts.conversations || counts.tasks || counts.channels),replacements=archiveReplacements(id);
    openModal('user-archive','Remover da equipe',`<p>O acesso de <strong>${esc(user.name)}</strong> será encerrado. O histórico e os dados serão preservados, e o cadastro poderá ser restaurado depois.</p><dl class="archive-counts"><div><dt>Conversas atribuídas</dt><dd>${counts.conversations}</dd></div><div><dt>Tarefas pendentes</dt><dd>${counts.tasks}</dd></div><div><dt>Números WhatsApp</dt><dd>${counts.channels}</dd></div><div><dt>Chamados sob responsabilidade</dt><dd>${counts.tickets}</dd></div></dl><form class="form-grid" id="archiveUserForm" data-user-id="${esc(id)}"><label class="field">${required?'Responsável substituto':'Responsável substituto (opcional)'}<select name="replacementId" ${required?'required':''}><option value="">${required?'Escolha quem receberá os atendimentos':'Sem substituto'}</option>${replacements.map(person=>`<option value="${esc(person.id)}">${esc(person.name)} · ${person.role==='admin'?'Administrador master':'Gerente'}</option>`).join('')}</select><small>Conversas, tarefas pendentes e números passam ao substituto. Os números permanecem conectados. Chamados só podem ser atribuídos a um administrador; sem administrador substituto, ficam sem responsável.</small></label>${required && !replacements.length?'<div class="notice warn">É preciso ter outra pessoa ativa e aprovada para receber os atendimentos antes de remover este acesso.</div>':''}<div class="form-error" role="alert"></div><div class="actions"><button class="btn danger" type="submit" ${required && !replacements.length?'disabled':''}>Remover da equipe</button><button class="btn" type="button" data-action="close-modal">Cancelar</button></div></form>`);
  }
  async function submitArchiveUser(form,values) {
    const id=form.dataset.userId,user=state.users.find(person=>person.id===id);if(!canArchiveUser(user))throw new ApiError('Este acesso não pode ser removido da equipe.');
    const replacementId=String(values.get('replacementId') || ''),counts=userWorkCounts(id);if((counts.conversations || counts.tasks || counts.channels) && !replacementId)throw new ApiError('Escolha um responsável para preservar os atendimentos, tarefas e números.');
    if(replacementId && !archiveReplacements(id).some(person=>person.id===replacementId))throw new ApiError('Escolha outra pessoa ativa e aprovada da equipe.');
    const key='archive:'+id;if(state.userAdminMutations.has(key))return;state.userAdminMutations.add(key);
    const epoch=state.epoch,actor=state.user.id,modal=state.modal;
    try {const result=await api(`/api/users/${path(id)}/archive`,{method:'POST',body:replacementId?{replacementId}:{}});if(epoch!==state.epoch || state.user?.id!==actor || !isAdmin())return;if(result?.user?.id!==id || !result.user.archivedAt)throw new ApiError('O servidor não confirmou a remoção. Atualize a equipe antes de tentar novamente.');if(state.modal===modal)closeModal();state.adminTeamSection='people';state.adminPeopleFilter='archived';await refresh({quiet:true});if(epoch===state.epoch && isAdmin()){renderShell();if(!state.modal)renderView();toast('Pessoa removida da equipe. O histórico foi preservado.');}}
    catch(error){if(epoch===state.epoch && state.user?.id===actor && isAdmin())throw error;}
    finally{if(epoch===state.epoch)state.userAdminMutations.delete(key);}
  }
  async function restoreUser(id) {
    const target=state.users.find(user=>user.id===id);if(!isAdmin() || !isArchivedUser(target))return;
    const key='restore:'+id;if(state.userAdminMutations.has(key))return;state.userAdminMutations.add(key);const epoch=state.epoch,actor=state.user.id;
    try {const result=await api(`/api/users/${path(id)}/restore`,{method:'POST',body:{}});if(epoch!==state.epoch || state.user?.id!==actor || !isAdmin())return;if(result?.user?.id!==id || result.user.archivedAt)throw new ApiError('O servidor não confirmou a restauração. Atualize a equipe antes de tentar novamente.');state.adminTeamSection=isPendingUser(result.user)?'access':'people';state.adminPeopleFilter='active';await refresh({quiet:true});if(epoch===state.epoch && isAdmin()){renderShell();if(!state.modal)renderView();toast(isPendingUser(result.user)?'Cadastro restaurado. O acesso ainda precisa ser liberado.':'Cadastro restaurado.');}}
    catch(error){if(epoch===state.epoch && state.user?.id===actor && isAdmin())throw error;}
    finally{if(epoch===state.epoch)state.userAdminMutations.delete(key);}
  }
  function renderPersonName(user) {
    return teamDashboardUsers().some(person=>person.id===user.id)?`<button class="person-name" type="button" data-dashboard-user="${esc(user.id)}">${esc(user.name)}</button>`:`<b>${esc(user.name)}</b>`;
  }
  function renderAdminPeople(data) {
    const archived=state.users.filter(isArchivedUser),removed=state.adminPeopleFilter==='archived',people=removed?archived:data.approved;
    return `<div class="section-actions"><div><h2>Pessoas da operação</h2><p>Acessos, atendimentos e rotina por pessoa.</p></div><button class="btn pri" type="button" data-action="new-user">Criar gerente</button></div><div class="admin-people-filters" role="group" aria-label="Pessoas da equipe"><button class="btn ${removed?'':'pri'}" type="button" data-admin-people-filter="active" aria-pressed="${!removed}">Na equipe <span>${data.approved.length}</span></button><button class="btn ${removed?'pri':''}" type="button" data-admin-people-filter="archived" aria-pressed="${removed}">Removidas <span>${archived.length}</span></button></div><div class="tm">${people.slice().sort((a,b)=>String(a.name).localeCompare(String(b.name),'pt-BR')).map(user=>{
      const counts=userWorkCounts(user.id);
      return `<article class="card tc admin-person"><div class="top">${avatar(user.name)}<div class="t">${renderPersonName(user)}<span>${esc(user.email)}</span></div><span class="pill ${isArchivedUser(user)?'':user.active?'good':'warn'}">${accountStatusLabel(user)}</span></div><div class="sw"><span>Papel</span><b>${user.role==='admin'?'Administrador master':user.developerOnly?'Desenvolvedor':'Gerente'}</b></div>${isArchivedUser(user)?`<p class="panel-sub">Removido em ${dateTime(user.archivedAt)}. Histórico preservado.</p>`:`<div class="sw"><span>Conversas atribuídas</span><b>${counts.conversations}</b></div><div class="sw"><span>Números próprios</span><b>${counts.channels}</b></div><div class="sw"><span>Tarefas pendentes</span><b>${counts.tasks}</b></div>`}<div class="acts">${isArchivedUser(user)?`${teamDashboardUsers().some(person=>person.id===user.id)?`<button class="btn" type="button" data-dashboard-user="${esc(user.id)}">Ver histórico</button>`:''}<button class="btn pri" type="button" data-restore-user="${esc(user.id)}" ${state.userAdminMutations.has('restore:'+user.id)?'disabled':''}>Restaurar cadastro</button>`:`${teamDashboardUsers().some(person=>person.id===user.id)?`<button class="btn pri" type="button" data-manager-workspace="${esc(user.id)}">Abrir painel</button><button class="btn" type="button" data-dashboard-user="${esc(user.id)}">Ver dashboard</button>`:''}<button class="btn" type="button" data-inbox-responsible="${esc(user.id)}">Ver conversas</button>${user.role==='manager' && user.id!==state.user.id?`<button class="btn" type="button" data-user="${esc(user.id)}" data-active="${user.active?'false':'true'}">${user.active?'Pausar acesso':'Ativar acesso'}</button>`:''}${operationalUI && user.role==='manager'?`<button class="btn" type="button" data-operation-developer="${esc(user.id)}">${user.developer?'Gerenciar desenvolvedor':'Acesso de desenvolvedor'}</button>`:''}${canArchiveUser(user)?`<button class="btn danger" type="button" data-archive-user="${esc(user.id)}">Remover da equipe</button>`:''}`}</div></article>`;
    }).join('') || empty(removed?'Nenhuma pessoa removida da equipe.':'Nenhuma pessoa com cadastro aprovado.')}</div>`;
  }
  function renderAccessRequests() {
    if(!isAdmin())return '';
    const pending=state.users.filter(user=>user.role==='manager' && isPendingUser(user) && !isArchivedUser(user));
    return `<section class="approval-section"><div class="section-actions"><div><h2>Solicitações de acesso <span class="pill">${pending.length}</span></h2><p>Libere o acesso dos gerentes autorizados.</p></div></div>${pending.length?`<div class="tm">${pending.map(user=>`<div class="card tc"><div class="top">${avatar(user.name)}<div class="t"><b>${esc(user.name)}</b><span>${esc(user.email)}</span></div><span class="pill warn">Pendente</span></div><div class="acts"><button class="btn pri" type="button" data-approve-user="${esc(user.id)}" ${state.approvingUsers.has(user.id)?'disabled':''}>${state.approvingUsers.has(user.id)?'Liberando…':'Liberar acesso'}</button>${canArchiveUser(user)?`<button class="btn danger" type="button" data-archive-user="${esc(user.id)}">Remover solicitação</button>`:''}</div></div>`).join('')}</div>`:'<p class="panel-sub">Nenhuma solicitação aguardando liberação.</p>'}</section>`;
  }
  async function approveUser(id) {
    const target=state.users.find(user=>user.id===id);
    if(!isAdmin() || !target || target.role!=='manager' || !isPendingUser(target) || isArchivedUser(target))throw new ApiError('Esta solicitação não está disponível para aprovação.');
    if(state.approvingUsers.has(id))return false;
    const epoch=state.epoch;state.approvingUsers.add(id);
    try {
      const result=await api(`/api/users/${path(id)}/approve`,{method:'POST',body:{}});
      if(result?.user?.id!==id || result.user.approvalStatus!=='approved' || result.user.active!==true)throw new ApiError('O servidor não confirmou a liberação do acesso. Atualize a lista.');
      if(epoch!==state.epoch || !isAdmin())return false;
      await refresh({quiet:true});
      return epoch===state.epoch && isAdmin();
    } finally {if(epoch===state.epoch)state.approvingUsers.delete(id);}
  }
  function resolveAdminTeamSection() {
    if(!['access','people'].includes(state.adminTeamSection))state.adminTeamSection=state.users.some(user=>user.role==='manager' && isPendingUser(user) && !isArchivedUser(user))?'access':'people';
    return state.adminTeamSection;
  }
  function showAdminTeamSection(section) {
    if(!isAdmin() || !['access','people','channels'].includes(section))return;
    if(section==='channels'){openConnections('whatsapp');return;}
    if(isMobileLayout() && state.view==='inbox' && state.activeConversation)leaveChat();
    state.teamDashboardUser=null;state.teamDashboardMode='metrics';state.teamSidebarExpanded=false;state.adminTeamSection=section;state.view='equipe';state.showInfo=false;
    renderShell();renderView();$('view').scrollTop=0;
  }
  function renderAdminTeam(v) {
    if(!isAdmin())return;
    if(state.teamDashboardUser)return renderTeamDashboard(v);
    const section=resolveAdminTeamSection(),data=adminSummary();
    const tabs=[['access','Solicitações',data.pending.length],['people','Pessoas',data.approved.length]];
    const navigation=`<div class="section-actions"><div><span class="dashboard-eyebrow">Administração da equipe</span><h2>Equipe e acessos</h2><p>Cadastros, permissões e acompanhamento de cada pessoa.</p></div></div><div class="admin-team-tabs" role="tablist" aria-label="Administração da equipe">${tabs.map(([id,label,count])=>`<button class="btn ${section===id?'pri':''}" id="teamTab-${id}" type="button" role="tab" aria-selected="${section===id}" aria-controls="adminTeamContent" data-admin-team-section="${id}">${label} <span>${count}</span></button>`).join('')}</div>`;
    let content='';
    if(section==='access')content=renderAccessRequests();
    if(section==='people')content=renderAdminPeople(data);
    v.innerHTML=`${navigation}<section class="admin-team-content" id="adminTeamContent" role="tabpanel" aria-labelledby="teamTab-${section}">${content}</section>`;
  }
  function renderTeam(v) {
    if(isAdmin())return renderAdminTeam(v);
    const user=state.user,assigned=state.conversations.filter(conversation=>conversation.assigneeId===user.id);
    if(user.developerOnly){v.innerHTML=`<section class="card"><h2>Minha conta</h2><p>${esc(user.name)} · ${esc(user.email)}</p><p>Desenvolvedor · Acesso aos problemas técnicos atribuídos.</p><button class="btn" data-view="desenvolvimento">Abrir desenvolvimento</button></section>`;return;}
    v.innerHTML=`<div class="section-actions"><div><h2>Minha conta</h2><p>Seu acesso e seus atendimentos.</p></div><button class="btn" type="button" data-view="conexoes">Abrir conexões</button></div><article class="card tc"><div class="top">${avatar(user.name)}<div class="t"><b>${esc(user.name)}</b><span>${esc(user.email)}</span></div><span class="pill good">${accountStatusLabel(user)}</span></div><div class="sw"><span>Papel</span><b>Gerente</b></div><div class="sw"><span>Conversas atribuídas</span><b>${assigned.length}</b></div></article>`;
  }

  function openMoreNavigation(){
    openModal('mobile-navigation','Mais opções',`<nav class="mobile-navigation-options" aria-label="Outras áreas do CRM">${availableViews().filter(([key])=>['equipe','conexoes','tickets','treinamento','operacao','desenvolvimento'].includes(key)).map(([key,label])=>`<button class="btn ${state.view===key?'pri':''}" type="button" data-view="${key}">${svg(key)}<span>${esc(viewLabel(key,label))}</span>${key==='tickets'?`<small>${visibleTickets().filter(ticket=>ticket.status!=='resolved').length} em aberto</small>`:''}</button>`).join('')}</nav>`);
  }
  function trainingLessons(){
    const seen=new Set();
    return (Array.isArray(window.CrmTrainingLessons)?window.CrmTrainingLessons:[]).slice(0,50).filter(lesson=>{
      if(!lesson || typeof lesson.id!=='string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(lesson.id) || seen.has(lesson.id) || typeof lesson.title!=='string' || !lesson.title.trim() || !Number.isFinite(lesson.durationSeconds) || lesson.durationSeconds<=0)return false;
      const asset=(value,extension)=>typeof value==='string' && new RegExp(`^/api/training/${lesson.id}-v[1-9][0-9]*\\.${extension}$`).test(value);
      if(!asset(lesson.video,'mp4') || !asset(lesson.poster,'jpg') || !asset(lesson.captions,'vtt'))return false;
      seen.add(lesson.id);return true;
    });
  }
  function trainingDuration(seconds){const value=Math.round(seconds);return `${Math.floor(value/60)}:${String(value%60).padStart(2,'0')}`;}
  function pauseTraining(){const player=$('trainingVideo');if(typeof player?.pause==='function')player.pause();}
  function resetTraining(){pauseTraining();state.trainingLesson='';}
  function selectTrainingLesson(id){
    if(!state.user || !trainingLessons().some(lesson=>lesson.id===id))return;
    state.trainingLesson=id;renderView();$('view').scrollTop=0;$('trainingLessonTitle')?.focus({preventScroll:true});
  }
  function renderTraining(v){
    if(!state.user)return;
    const lessons=trainingLessons(),lesson=lessons.find(item=>item.id===state.trainingLesson) || lessons[0];
    if(!lesson){pauseTraining();state.trainingLesson='';v.innerHTML='<section class="card training-empty"><h2>Treinamento</h2><p>As aulas ainda não estão disponíveis. Tente abrir esta área novamente em instantes.</p></section>';return;}
    state.trainingLesson=lesson.id;
    const signature=JSON.stringify([state.user.id,state.user.role,lesson.id,lesson.video,lesson.poster,lesson.captions]),existing=$('trainingPage');
    if(existing?.dataset.signature===signature)return;
    pauseTraining();
    const index=lessons.findIndex(item=>item.id===lesson.id),next=lessons[index+1],steps=Array.isArray(lesson.steps)?lesson.steps:[];
    v.innerHTML=`<section class="training-page" id="trainingPage"><header class="training-intro"><div><h2>Aprenda no seu ritmo</h2><p>Aulas curtas para a rotina no celular. Escolha um tema e dê o play.</p></div><span class="pill">${lessons.length} ${lessons.length===1?'aula':'aulas'}</span></header><div class="training-layout"><article class="card training-lesson"><header class="training-lesson-heading"><span>Aula ${index+1} · ${trainingDuration(lesson.durationSeconds)}</span><h2 id="trainingLessonTitle" tabindex="-1">${esc(lesson.title)}</h2><p>${esc(lesson.description || '')}</p></header><div class="training-screen"><video id="trainingVideo" class="training-video" controls playsinline preload="none" src="${esc(lesson.video)}" poster="${esc(lesson.poster)}" aria-label="${esc(lesson.title)}"><track kind="captions" src="${esc(lesson.captions)}" srclang="pt-BR" label="Português" default>Seu navegador não conseguiu abrir o vídeo. Consulte os passos e a transcrição abaixo.</video></div><p class="training-video-help">Use os controles do vídeo para pausar, ativar legendas ou abrir em tela cheia.</p><div class="training-next"><span>${next?`A seguir: ${esc(next.title)}`:'Você está na última aula da lista.'}</span><button class="btn pri" type="button" ${next?`data-training-lesson="${esc(next.id)}"`:'disabled'}>${next?'Próxima aula':'Última aula'}</button></div>${steps.length?`<section class="training-steps"><h3>Passo a passo</h3><ol>${steps.filter(step=>step && typeof step.title==='string' && typeof step.text==='string').map(step=>`<li><h4>${esc(step.title)}</h4><p>${esc(step.text)}</p></li>`).join('')}</ol></section>`:''}<details class="training-transcript"><summary>Ler a transcrição</summary><p>${esc(lesson.transcript || 'Transcrição ainda não disponível.')}</p></details></article><aside class="card training-catalog"><h2>Escolha uma aula</h2><ol>${lessons.map((item,number)=>`<li><button type="button" class="training-choice ${item.id===lesson.id?'on':''}" data-training-lesson="${esc(item.id)}" aria-pressed="${item.id===lesson.id}"><span class="training-choice-number">${String(number+1).padStart(2,'0')}</span><span class="training-choice-title">${esc(item.title)}<small>${trainingDuration(item.durationSeconds)}</small></span>${svg('treinamento')}</button></li>`).join('')}</ol></aside></div></section>`;
    $('trainingPage').dataset.signature=signature;
  }
  function connectionChannels(){return state.channels.filter(channel=>!isPendingUser(userFor(channel.managerId)) && !isArchivedUser(userFor(channel.managerId)) && (isAdmin() || channel.managerId===state.user?.id));}
  function openConnections(section='whatsapp'){
    if(!state.user)return;
    if(isMobileLayout() && state.view==='inbox' && state.activeConversation)leaveChat();
    state.connectionsSection=isAdmin() && section==='integrations'?'integrations':'whatsapp';state.view='conexoes';state.showInfo=false;
    renderShell();renderView();$('view').scrollTop=0;
  }
  function renderWhatsAppConnections(){
    const all=connectionChannels(),people=state.users.filter(user=>!isPendingUser(user) && !isArchivedUser(user)),owner=isAdmin() && people.some(user=>user.id===state.connectionFilter)?state.connectionFilter:'all',channels=all.filter(channel=>owner==='all' || channel.managerId===owner);
    return `<div class="connections-heading"><div><h2>WhatsApp conectados</h2><p>Números e conexões de atendimento, organizados por responsável.</p></div>${isAdmin()?'<button class="btn pri" type="button" data-action="new-channel">Adicionar WhatsApp</button>':''}</div><div class="connections-toolbar">${isAdmin()?`<label class="field">Responsável<select id="connectionsResponsible"><option value="all">Toda a equipe</option>${people.map(person=>`<option value="${esc(person.id)}" ${owner===person.id?'selected':''}>${esc(person.name)}</option>`).join('')}</select></label>`:`<p class="panel-sub">${esc(state.user.name)} · Seus números de atendimento</p>`}<dl class="connections-counts"><div><dt>Cadastrados</dt><dd>${channels.length}</dd></div><div><dt>Conectados</dt><dd>${channels.filter(connected).length}</dd></div><div><dt>Não conectados</dt><dd>${channels.filter(channel=>!connected(channel)).length}</dd></div></dl></div><div class="notice connection-guide">${isAdmin()?'O master administra os canais sem precisar conectar um número próprio.':'Conecte seu número para receber e responder pelo CRM.'} Escolha <strong>QR Code</strong> ou <strong>Pelo número</strong> e confirme no WhatsApp do titular.</div><div class="tm connection-cards">${channels.slice().sort((a,b)=>channelOwnerName(a).localeCompare(channelOwnerName(b),'pt-BR')).map(channel=>`<article class="card tc connection-card"><div class="top">${avatar(channelOwnerName(channel))}<div class="t"><h3>${esc(channelOwnerName(channel))}</h3><span>${esc(channel.displayPhone || 'Número não informado')}</span></div><span class="pill ${connected(channel)?'good':'warn'}">${esc(connectionLabels[channelStatus(channel)] || 'Pendente')}</span></div><dl class="connection-facts"><div><dt>Canal</dt><dd>${esc(channel.name)}</dd></div><div><dt>Responsável pelo número</dt><dd>${esc(channelOwnerName(channel))}</dd></div></dl><div class="acts"><button class="btn ${connected(channel)?'':'pri'}" type="button" data-connect="${esc(channel.id)}">${connected(channel)?'Ver conexão':'Conectar WhatsApp'}</button>${connected(channel)?`<button class="btn" type="button" data-disconnect="${esc(channel.id)}">Desconectar</button>`:''}<button class="btn" type="button" data-history-channel="${esc(channel.id)}" ${!connected(channel) || state.historyRequests.has('channel:'+channel.id)?'disabled':''}>${state.historyRequests.has('channel:'+channel.id)?'Solicitando…':'Sincronizar histórico'}</button></div>${historyNotice(channel,'channel:'+channel.id)?`<p class="history-notice" role="status">${esc(historyNotice(channel,'channel:'+channel.id))}</p>`:''}</article>`).join('') || empty(isAdmin()?'Nenhum WhatsApp neste filtro.':'Nenhum número próprio atribuído. Peça ao administrador para conferir sua conexão.')}</div>`;
  }
  function renderConnections(v){
    if(!isAdmin())state.connectionsSection='whatsapp';
    const integrations=isAdmin() && state.connectionsSection==='integrations';
    v.innerHTML=`<section class="connections-page"><div class="connections-tabs" role="group" aria-label="Área de conexões"><button class="btn ${!integrations?'pri':''}" type="button" data-connections-section="whatsapp" aria-pressed="${!integrations}">${svg('inbox')}WhatsApp</button>${isAdmin()?`<button class="btn ${integrations?'pri':''}" type="button" data-connections-section="integrations" aria-pressed="${integrations}">${svg('conexoes')}Integrações</button>`:''}</div>${integrations?renderIntegrations():renderWhatsAppConnections()}</section>`;
    if(integrations && !state.integrationLoading && (!state.integrationLoaded || state.integrationLoadedAt>0 && Date.now()-state.integrationLoadedAt>15000))loadIntegrations().catch(error=>handleError(error));
  }
  const integrationScopes=[['contacts:read','Consultar contatos','Nomes, telefones e etapas comerciais.'],['conversations:read','Consultar atendimentos','Responsáveis, canais e datas; sem conteúdo das mensagens.'],['tasks:read','Consultar tarefas','Títulos, prazos e situação das tarefas.'],['tickets:read','Consultar chamados','Protocolo, departamento e situação; sem comentários.'],['tasks:write','Criar tarefas','Permite agendar tarefas para os responsáveis autorizados.']];
  const integrationEvents=[['message.received','Mensagem recebida'],['contact.created','Contato criado'],['contact.updated','Contato atualizado'],['task.created','Tarefa criada'],['task.updated','Tarefa atualizada'],['ticket.created','Chamado criado'],['ticket.updated','Chamado atualizado']];
  const integrationFor=id=>isAdmin()?state.integrationItems.find(item=>item.id===id):null;
  const integrationAccessLabel=item=>({active:'Ativada',disabled:'Desativada',expired:'Chave expirada',owner_unavailable:'Administrador indisponível',scope_unavailable:'Responsável indisponível'})[item.accessStatus] || (!item.enabled?'Desativada':Date.parse(item.tokenExpiresAt)<=Date.now()?'Chave expirada':'Ativada');
  function integrationContext(epoch,user,generation){return state.epoch===epoch && state.user?.id===user && isAdmin() && state.integrationGeneration===generation;}
  async function loadIntegrations(){
    if(!isAdmin() || state.integrationLoading)return;
    const epoch=state.epoch,user=state.user.id,generation=state.integrationGeneration;state.integrationLoading=true;
    try{const result=await api('/api/integrations');if(!integrationContext(epoch,user,generation))return;if(!Array.isArray(result?.integrations))throw new ApiError('O servidor não confirmou a lista de integrações.');state.integrationItems=result.integrations;state.integrationError='';}
    catch(error){if(!integrationContext(epoch,user,generation))return;state.integrationError=error.message;state.integrationLoadedAt=Date.now();state.integrationLoaded=true;if(error.status===401)handleError(error);}
    finally{if(integrationContext(epoch,user,generation)){state.integrationLoading=false;state.integrationLoaded=true;state.integrationLoadedAt=Date.now();if(state.view==='conexoes' && state.connectionsSection==='integrations' && !state.modal)renderView();}}
  }
  function integrationBaseUrl(){return `${window.location.origin || ''}/api/integrations/v1`;}
  function renderIntegrations(){
    if(!isAdmin())return '';
    const list=state.integrationItems;
    return `<div class="connections-heading"><div><h2>Integrações</h2><p>Conecte outros sistemas ao CRM com uma chave por aplicação e eventos por webhook.</p></div><button class="btn pri" type="button" data-action="new-integration">Nova integração</button></div><div class="integration-overview"><article class="card"><div class="integration-overview-icon">${svg('conexoes')}</div><h3>API central</h3><p>Consulte os dados autorizados ou crie tarefas com uma chave de acesso.</p><label class="field">Endereço base<input readonly value="${esc(integrationBaseUrl())}" aria-label="Endereço base da API"></label></article><article class="card"><div class="integration-overview-icon">${svg('send')}</div><h3>Webhooks</h3><p>Receba avisos de mudanças no endereço HTTPS do seu sistema.</p><div class="integration-privacy">Eventos assinados, com identificadores e situação. Sem texto de conversas ou anexos.</div></article></div>${state.integrationError?`<div class="notice error" role="alert">${esc(state.integrationError)} <button class="btn" type="button" data-action="reload-integrations">Tentar novamente</button></div>`:''}<section class="integration-list" aria-label="Integrações cadastradas">${!state.integrationLoaded?'<div class="loading">Carregando integrações…</div>':list.length?list.map(item=>`<article class="card integration-card"><header><div><h3>${esc(item.name)}</h3><p>${esc(item.managerName || 'Toda a equipe')}</p></div><span class="pill ${(item.accessStatus?item.accessStatus==='active':item.enabled && Date.parse(item.tokenExpiresAt)>Date.now())?'good':item.enabled?'warn':''}">${esc(integrationAccessLabel(item))}</span></header><dl class="integration-facts"><div><dt>Chave da API</dt><dd>${esc(item.tokenPrefix || 'Não informada')}…</dd></div><div><dt>Válida até</dt><dd>${dateTime(item.tokenExpiresAt)}</dd></div><div><dt>Webhook</dt><dd>${item.webhook?.enabled?'Ativado':item.webhook?.configured?'Configurado · desativado':'Não configurado'}</dd></div><div><dt>Permissões</dt><dd>${(item.scopes || []).map(scope=>esc(integrationScopes.find(([id])=>id===scope)?.[1] || scope)).join(' · ')}</dd></div></dl>${item.webhook?.url?`<p class="integration-destination">${esc(item.webhook.url)}</p>`:''}<div class="actions"><button class="btn" type="button" data-edit-integration="${esc(item.id)}">Configurar</button><button class="btn" type="button" data-integration-deliveries="${esc(item.id)}">Entregas do webhook</button><button class="btn" type="button" data-integration-rotate="${esc(item.id)}">Renovar chave</button><button class="btn ${item.enabled?'danger':''}" type="button" data-integration-toggle="${esc(item.id)}">${item.enabled?'Desativar':'Ativar'}</button></div></article>`).join(''):'<div class="card integration-empty"><h3>Conecte sua primeira aplicação</h3><p>Crie uma integração, escolha o responsável e as permissões. O webhook só envia eventos depois de você informar um destino e ativá-lo.</p></div>'}</section><details class="card integration-guide"><summary>Como integrar outro sistema</summary><div class="integration-guide-content"><p>Envie a chave no cabeçalho <code>Authorization: Bearer SUA_CHAVE</code>. Cada chave tem validade de 90 dias e pode ser renovada ou desativada nesta área.</p><table><thead><tr><th>Recurso</th><th>Endereço</th><th>Permissão</th></tr></thead><tbody>${[['Contatos','GET /contacts','contacts:read'],['Atendimentos','GET /conversations','conversations:read'],['Tarefas','GET /tasks','tasks:read'],['Chamados','GET /tickets','tickets:read'],['Responsáveis','GET /managers','Escopo autorizado'],['Criar tarefa','POST /tasks','tasks:write']].map(([label,endpoint,scope])=>`<tr><td>${label}</td><td><code>${endpoint}</code></td><td><code>${scope}</code></td></tr>`).join('')}</tbody></table><p>As consultas retornam <code>items</code> e <code>nextCursor</code>. Use <code>?limit=50&amp;cursor=ID</code> para paginar, com até 100 registros por página.</p><p>Para criar uma tarefa, envie <code>managerId</code>, <code>title</code>, <code>dueAt</code> em formato ISO e <code>clientRequestId</code> como UUID único. Reutilizar esse identificador com os mesmos dados evita duplicatas.</p><h3>Receber eventos</h3><p>Configure seu endereço HTTPS e os eventos desejados. O corpo contém <code>id</code>, <code>type</code>, <code>createdAt</code> e <code>data</code>. Use o ID do evento para evitar processamento repetido.</p><p>A assinatura está em <code>X-BazePay-Signature</code>: HMAC-SHA256 de <code>timestamp.corpo_original</code> com o segredo do webhook. O timestamp está em <code>X-BazePay-Timestamp</code> e o ID em <code>X-BazePay-Event-Id</code>. Valide a assinatura, o horário e a duplicidade antes de processar.</p><p>Entregas com falha temporária têm até cinco tentativas. Configure o destino antes de ativar; alterações no destino, eventos, acesso ou segredo cancelam as entregas pendentes da versão anterior.</p></div></details>`;
  }
  function integrationForm(id=null){
    if(!isAdmin())return;
    const item=id?integrationFor(id):null;if(id && !item)return;
    const scopes=item?.scopes || ['contacts:read','conversations:read','tasks:read'],events=item?.webhook?.events || ['message.received'],people=state.users.filter(user=>user.id===item?.managerId || user.active && !isPendingUser(user) && !isArchivedUser(user));
    openModal('integration-form',item?'Configurar integração':'Nova integração',`<form class="form-grid integration-form" id="integrationForm" ${item?`data-integration-id="${esc(item.id)}"`:''}><label class="field">Nome da aplicação<input name="name" required maxlength="120" value="${esc(item?.name || '')}" placeholder="Ex.: automação de atendimento"></label><label class="field">Acesso aos dados<select name="managerId"><option value="">Toda a equipe</option>${people.map(user=>`<option value="${esc(user.id)}" ${item?.managerId===user.id?'selected':''}>${esc(user.name)}</option>`).join('')}</select></label><fieldset class="integration-options"><legend>Permissões da API</legend>${integrationScopes.map(([scope,label,help])=>`<label><input type="checkbox" name="scopes" value="${scope}" ${scopes.includes(scope)?'checked':''}><span><b>${label}</b><small>${help}</small></span></label>`).join('')}</fieldset><fieldset class="integration-webhook"><legend>Webhook de saída</legend><label class="field">Destino HTTPS<input name="webhookUrl" type="url" maxlength="2048" value="${esc(item?.webhook?.url || '')}" placeholder="https://seu-sistema.com/webhook"><small>Opcional. Os eventos só serão enviados quando o webhook estiver ativado.</small></label><label class="integration-check"><input type="checkbox" name="webhookEnabled" ${item?.webhook?.enabled?'checked':''}>Ativar webhook</label><div class="integration-options">${integrationEvents.map(([event,label])=>`<label><input type="checkbox" name="events" value="${event}" ${events.includes(event)?'checked':''}><span>${label}</span></label>`).join('')}</div></fieldset>${formError}<div class="actions"><button class="btn pri" type="submit">${item?'Salvar configuração':'Criar integração'}</button><button class="btn" type="button" data-action="close-modal">Cancelar</button></div>${item?`<button class="btn" type="button" data-integration-rotate-webhook="${esc(item.id)}">Renovar segredo do webhook</button>`:''}</form>`);
  }
  function showIntegrationCredentials(result){
    const credentials=[['apiKey','Chave da API','integrationApiKey'],['webhookSecret','Segredo de assinatura do webhook','integrationWebhookSecret']].filter(([key])=>typeof result[key]==='string');
    openModal('integration-credentials','Guarde as credenciais',`<p>Copie agora para o sistema que vai integrar. Estas credenciais não serão exibidas novamente.</p><div class="integration-credentials">${credentials.map(([key,label,id])=>`<label class="field">${label}<input id="${id}" type="password" readonly autocomplete="off" value="${esc(result[key])}"><span class="actions"><button class="btn" type="button" data-copy-integration-credential="${id}">Copiar</button><button class="btn" type="button" data-show-integration-credential="${id}">Mostrar</button></span></label>`).join('')}</div><button class="btn pri" type="button" data-action="close-modal">Concluir</button>`);
  }
  async function saveIntegration(form,values){
    if(!isAdmin())throw new ApiError('Apenas administradores master configuram integrações.');
    state.integrationGeneration+=1;state.integrationLoading=false;
    const id=form.dataset.integrationId,body={name:String(values.get('name') || '').trim(),managerId:values.get('managerId') || null,scopes:values.getAll('scopes'),webhook:{url:String(values.get('webhookUrl') || '').trim(),enabled:values.has('webhookEnabled'),events:values.getAll('events')}},epoch=state.epoch,user=state.user.id,generation=state.integrationGeneration;
    if(id && integrationFor(id)?.managerId===body.managerId)delete body.managerId;
    if(!body.scopes.length)throw new ApiError('Escolha ao menos uma permissão para a API.');
    if(body.webhook.enabled && (!body.webhook.url || !body.webhook.events.length))throw new ApiError('Informe o destino HTTPS e escolha os eventos do webhook.');
    const result=await api(`/api/integrations${id?'/'+path(id):''}`,{method:id?'PATCH':'POST',body});
    if(!integrationContext(epoch,user,generation))return;
    if(!result?.integration?.id)throw new ApiError('O servidor não confirmou a integração.');
    state.integrationItems=[...state.integrationItems.filter(item=>item.id!==result.integration.id),result.integration];state.integrationLoaded=true;state.integrationLoadedAt=Date.now();
    closeModal();if(!id)showIntegrationCredentials(result);else toast('Configuração salva.');if(!state.modal)renderView();
  }
  function confirmIntegrationAction(id,action){
    const item=integrationFor(id);if(!item)return;
    const text=action==='rotate'?'A chave atual deixará de funcionar. Copie a nova chave e atualize o sistema conectado.':action==='rotate-webhook-secret'?'O segredo atual deixará de validar as próximas entregas. Atualize o segredo no sistema que recebe os eventos.':item.enabled?'A API e o webhook desta integração serão desativados. As entregas pendentes serão canceladas.':'A API será reativada. O webhook seguirá a configuração salva.';
    openModal('integration-action',action==='rotate'?'Renovar chave da API':action==='rotate-webhook-secret'?'Renovar segredo do webhook':item.enabled?'Desativar integração':'Ativar integração',`<p><strong>${esc(item.name)}</strong></p><p>${text}</p><form id="integrationActionForm" class="form-grid" data-integration-id="${esc(id)}" data-integration-action="${action}">${formError}<div class="actions"><button class="btn pri" type="submit">Confirmar</button><button class="btn" type="button" data-action="close-modal">Cancelar</button></div></form>`);
  }
  async function runIntegrationAction(form){
    const id=form.dataset.integrationId,item=integrationFor(id),action=form.dataset.integrationAction;if(!item || !['rotate','rotate-webhook-secret','toggle'].includes(action))return;
    state.integrationGeneration+=1;state.integrationLoading=false;
    const epoch=state.epoch,user=state.user.id,generation=state.integrationGeneration,result=await api(`/api/integrations/${path(id)}${action==='toggle'?'':'/'+action}`,{method:action==='toggle'?'PATCH':'POST',body:action==='toggle'?{enabled:!item.enabled}:{}});
    if(!integrationContext(epoch,user,generation))return;
    if(!result?.integration?.id)throw new ApiError('O servidor não confirmou a alteração.');
    state.integrationItems=state.integrationItems.map(current=>current.id===id?result.integration:current);state.integrationDeliveries.delete(id);closeModal();
    if(action!=='toggle')showIntegrationCredentials(result);else{renderView();toast(result.integration.enabled?'Integração ativada.':'Integração desativada.');}
  }
  async function showIntegrationDeliveries(id){
    const item=integrationFor(id);if(!item)return;const epoch=state.epoch,user=state.user.id,generation=state.integrationGeneration;
    const result=await api(`/api/integrations/${path(id)}/deliveries?limit=50`);if(!integrationContext(epoch,user,generation) || !integrationFor(id))return;
    const rows=Array.isArray(result?.deliveries)?result.deliveries:[];state.integrationDeliveries.set(id,rows);
    const labels={pending:'Aguardando envio',sending:'Enviando',delivered:'Entregue',failed:'Falhou',cancelled:'Cancelada'};
    openModal('integration-deliveries','Entregas do webhook',`<p>${esc(item.name)} · Últimas 50 entregas</p><div class="integration-deliveries">${rows.length?rows.map(row=>`<article><div><b>${esc(integrationEvents.find(([key])=>key===row.eventType)?.[1] || row.eventType)}</b><span class="pill ${row.status==='delivered'?'good':row.status==='failed'?'warn':''}">${esc(labels[row.status] || row.status)}</span></div><p>${dateTime(row.createdAt)} · ${Number(row.attempts) || 0} ${(Number(row.attempts)||0)===1?'tentativa':'tentativas'}${row.statusCode?` · HTTP ${Number(row.statusCode)}`:''}</p>${row.nextAttemptAt?`<small>Próxima tentativa: ${dateTime(row.nextAttemptAt)}</small>`:''}<code>${esc(row.eventId)}</code></article>`).join(''):empty('Nenhuma entrega registrada para esta integração.')}</div><div class="actions"><button class="btn" type="button" data-integration-deliveries="${esc(id)}">Atualizar entregas</button><button class="btn pri" type="button" data-action="close-modal">Fechar</button></div>`);
  }
  function closeModal() {
    if(state.modal?.kind==='qr') {clearPairingCode(state.modal);state.modal.generation+=1;}
    clearTimeout(state.qrTimer); state.qrTimer=null; state.modal=null;
    $('scrim').classList.remove('open'); $('sheet').innerHTML='';
    document.body.classList.remove('crm-dialog-open','crm-modal-open');
    $('app').inert=false;$('authRoot').inert=false;
    if($('pwa-tools')) $('pwa-tools').inert=false;
    const target=state.modalReturnFocus?.isConnected?state.modalReturnFocus:$('chatBackButton') || $('meBtn');
    target?.focus?.({preventScroll:true});state.modalReturnFocus=null;queueViewportUpdate();
    window.CrmPwaTryApplyUpdate?.();
  }
  function openModal(kind,title,html) {
    if(state.modal?.kind==='qr') {clearPairingCode(state.modal);state.modal.generation+=1;}
    clearTimeout(state.qrTimer); state.qrTimer=null;
    if(!state.modal) state.modalReturnFocus=document.activeElement;
    state.modal={kind};
    $('sheet').innerHTML=`<div class="sheet-header"><h2 id="sheetTitle">${esc(title)}</h2><button class="ibtn" data-action="close-modal" aria-label="Fechar">✕</button></div>${html}`;
    $('sheet').setAttribute('aria-labelledby','sheetTitle');$('sheet').setAttribute('tabindex','-1');$('sheet').scrollTop=0;
    $('scrim').classList.add('open');
    document.body.classList.add('crm-dialog-open','crm-modal-open');
    $('app').inert=true;$('authRoot').inert=true;
    if($('pwa-tools')) $('pwa-tools').inert=true;
    (modalFocusable().find(el=>el.matches('input,select,textarea')) || modalFocusable()[0] || $('sheet')).focus({preventScroll:true});queueViewportUpdate();
  }
  function getMediaDraft(id) {
    if(!state.mediaDrafts.has(id)) state.mediaDrafts.set(id,{file:null,type:'document',mimeType:'application/octet-stream',caption:'',previewUrl:null,status:'idle',error:'',definitive:false,requestId:null,requestSignature:null,readPercent:null});
    return state.mediaDrafts.get(id);
  }
  function detectFile(file) {
    const ext=file.name.split('.').pop().toLowerCase();
    const extensions={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',gif:'image/gif',svg:'image/svg+xml',mp3:'audio/mpeg',m4a:'audio/mp4',ogg:'audio/ogg',oga:'audio/ogg',opus:'audio/ogg',aac:'audio/aac',wav:'audio/wav',amr:'audio/amr',mp4:'video/mp4',webm:'video/webm',mov:'video/quicktime',pdf:'application/pdf'};
    let mime=(file.type || '').split(';')[0].trim().toLowerCase();
    if(!mime || mime==='application/octet-stream') mime=extensions[ext] || 'application/octet-stream';
    mime=({'audio/x-m4a':'audio/mp4','application/ogg':'audio/ogg','audio/x-wav':'audio/wav','image/jpg':'image/jpeg'})[mime] || mime;
    const type=['image/jpeg','image/png','image/webp'].includes(mime)?'image':mime.startsWith('audio/')?'audio':mime.startsWith('video/')?'video':'document';
    return {mimeType:mime,type};
  }
  function mediaDraftError(draft) {
    if(!draft.file) return 'Selecione um arquivo antes de enviar.';
    if(draft.file.size===0) return 'O arquivo selecionado está vazio.';
    const limit=draft.type==='audio'?16:draft.type==='sticker'?1:25;
    if(draft.file.size>limit*1048576) return `${mediaLabels[draft.type]} excede o limite de ${limit} MiB. Escolha um arquivo menor.`;
    if(draft.type==='sticker' && draft.mimeType!=='image/webp') return 'Figurinhas precisam ser arquivos WebP. Não há conversão automática.';
    return '';
  }
  function attachmentModal(id=state.activeConversation) {
    const c=state.conversations.find(c=>c.id===id); if(!canReplyConversation(c)) return;
    const contact=contactFor(c);
    openModal('attachment','Enviar anexo',`<p style="margin-top:12px">Para ${esc(contact?.name || 'este contato')}. O arquivo só será enviado quando você confirmar abaixo.</p><form id="attachmentForm" class="form-grid" data-conversation-id="${esc(id)}"><fieldset class="attachment-fields" id="attachmentFields"><label class="field">Selecionar ou trocar arquivo<input type="file" id="attachmentFile" name="file"><small>Até 25 MiB por arquivo; áudio até 16 MiB; figurinha WebP até 1 MiB.</small></label><div id="attachmentFileInfo" class="attachment-file-info"></div><label class="field" id="attachmentTypeField" hidden>Enviar como<select id="attachmentType" name="type"></select></label><div id="attachmentPreview" class="attachment-preview"></div><label class="field" id="attachmentCaptionField" hidden>Legenda<textarea id="attachmentCaption" name="caption" maxlength="1024" rows="3" placeholder="Legenda opcional"></textarea></label></fieldset><div class="attachment-progress" id="attachmentProgress" role="status" aria-live="polite"></div><div class="form-error" id="attachmentError" role="alert"></div><div class="actions"><button class="btn pri" id="attachmentSend" type="submit">Enviar anexo</button><button class="btn" id="attachmentDiscard" type="button" data-action="discard-attachment">Descartar rascunho</button></div><small class="panel-sub">Fotos JPEG, PNG ou WebP; áudio MP3, M4A, Ogg e outros formatos aceitos; vídeo e documentos. GIF e SVG são enviados como documentos. O CRM não converte codecs nem grava pelo microfone nesta etapa.</small></form>`);
    state.modal.conversationId=id;
    updateAttachmentView(id);
  }
  function updateAttachmentView(id) {
    if(state.modal?.kind!=='attachment' || state.modal.conversationId!==id || !$('attachmentForm')) return;
    const draft=getMediaDraft(id),busy=['reading','sending'].includes(draft.status),validation=draft.file?mediaDraftError(draft):'';
    $('attachmentFields').disabled=busy;
    $('attachmentFileInfo').textContent=draft.file?`${draft.file.name} · ${fileSize(draft.file.size)} · ${draft.mimeType}`:'Nenhum arquivo selecionado.';
    const typeField=$('attachmentTypeField'),typeSelect=$('attachmentType');
    typeField.hidden=!draft.file;
    const options=draft.mimeType==='image/webp'?[['image','Foto WebP'],['sticker','Figurinha WebP']]:[[draft.type,mediaLabels[draft.type]]];
    typeSelect.innerHTML=options.map(([key,label])=>`<option value="${key}" ${draft.type===key?'selected':''}>${label}</option>`).join('');
    const captionAllowed=['image','video','document'].includes(draft.type);
    $('attachmentCaptionField').hidden=!draft.file || !captionAllowed;
    if($('attachmentCaption').value!==draft.caption) $('attachmentCaption').value=draft.caption;
    const preview=$('attachmentPreview'),signature=`${draft.previewUrl || ''}|${draft.type}`;
    if(preview.dataset.signature!==signature) {
      preview.dataset.signature=signature;
      const src=esc(draft.previewUrl || '');
      if(!draft.file || !draft.previewUrl || validation) preview.innerHTML='';
      else if(draft.type==='image' || draft.type==='sticker') preview.innerHTML=`<img class="${draft.type==='sticker'?'sticker-image':''}" src="${src}" alt="Prévia do arquivo selecionado">`;
      else if(draft.type==='audio') preview.innerHTML=`<audio controls preload="metadata" src="${src}" aria-label="Prévia do áudio"></audio>`;
      else if(draft.type==='video') preview.innerHTML=`<video controls playsinline preload="metadata" src="${src}" aria-label="Prévia do vídeo"></video>`;
      else preview.innerHTML='';
    }
    $('attachmentProgress').textContent=draft.status==='reading'?`Preparando arquivo${draft.readPercent===null?'':` · ${draft.readPercent}%`}`:draft.status==='sending'?'Enviando arquivo ao servidor. Aguarde a confirmação.':'';
    $('attachmentError').textContent=validation || draft.error || '';
    const c=state.conversations.find(c=>c.id===id);
    $('attachmentSend').disabled=busy || !draft.file || Boolean(validation) || draft.definitive || !connected(channelFor(c)) || !canReplyConversation(c);
    $('attachmentSend').textContent=busy?'Aguarde…':draft.requestId?'Tentar enviar anexo novamente':'Enviar anexo';
    $('attachmentDiscard').disabled=busy || !draft.file;
  }
  function selectAttachment(file,id) {
    const draft=getMediaDraft(id); if(['reading','sending'].includes(draft.status)) return;
    if(draft.previewUrl) URL.revokeObjectURL(draft.previewUrl);
    Object.assign(draft,{file,...detectFile(file),previewUrl:null,status:'idle',error:'',definitive:false,requestId:null,requestSignature:null,readPercent:null});
    if(file.size>0 && file.size<=25*1048576 && draft.type!=='document') draft.previewUrl=URL.createObjectURL(file);
    updateAttachmentView(id);
  }
  function discardAttachment(id) {
    const draft=state.mediaDrafts.get(id); if(draft?.previewUrl) URL.revokeObjectURL(draft.previewUrl);
    state.mediaDrafts.delete(id);
  }
  function fileBase64(file,draft,id) {
    return new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onprogress=e=>{draft.readPercent=e.lengthComputable?Math.round(e.loaded/e.total*100):null;updateAttachmentView(id);};
      reader.onerror=()=>reject(new ApiError('Não foi possível ler o arquivo. Selecione-o novamente.'));
      reader.onabort=()=>reject(new ApiError('A leitura do arquivo foi interrompida.'));
      reader.onload=()=>{const result=String(reader.result || '');const comma=result.indexOf(',');if(comma<0) reject(new ApiError('O arquivo não pôde ser preparado.'));else resolve(result.slice(comma+1));};
      reader.readAsDataURL(file);
    });
  }
  async function sendAttachment(form) {
    const id=form.dataset.conversationId,draft=getMediaDraft(id),epoch=state.epoch;
    if(['reading','sending'].includes(draft.status) || state.sending.has(id)) return;
    const c=state.conversations.find(c=>c.id===id),validation=mediaDraftError(draft);
    if(validation || draft.definitive || !connected(channelFor(c)) || !canReplyConversation(c)) {draft.error=validation || (draft.definitive?'Selecione outro arquivo para corrigir o formato.':'Conecte o WhatsApp antes de enviar o anexo.');updateAttachmentView(id);return;}
    const caption=['image','video','document'].includes(draft.type)?draft.caption.trim():'';
    const signature=JSON.stringify([draft.type,draft.mimeType,draft.file.name,draft.file.size,draft.file.lastModified,caption]);
    if(!draft.requestId || draft.requestSignature!==signature) {draft.requestId=crypto.randomUUID();draft.requestSignature=signature;}
    draft.status='reading';draft.error='';draft.readPercent=null;state.sending.add(id);updateAttachmentView(id);
    try {
      const data=await fileBase64(draft.file,draft,id);
      if(epoch!==state.epoch || !canReplyConversation(state.conversations.find(c=>c.id===id))) return;
      draft.status='sending';updateAttachmentView(id);
      const result=await api(`/api/conversations/${path(id)}/media`,{method:'POST',body:{type:draft.type,data,mimeType:draft.mimeType,fileName:draft.file.name,...(caption?{caption}:{}),...(draft.type==='audio'?{ptt:false}:{}),clientRequestId:draft.requestId}});
      if(epoch!==state.epoch || !canReadConversation(state.conversations.find(c=>c.id===id))) return;
      if(!result.message) throw new ApiError('O servidor não confirmou o registro do anexo. O rascunho foi preservado.');
      const cache=state.messages.get(id) || {messages:[],hasMore:false};
      state.messages.set(id,{...cache,messages:[...cache.messages.filter(m=>m.id!==result.message.id),result.message]});
      if(['failed','unknown'].includes(result.message.status)) {
        draft.status='error';draft.error=errorText(result.message.error) || (result.message.status==='unknown'?'O resultado do envio ainda não foi confirmado. Confira o status na conversa antes de tentar novamente.':'O envio do anexo falhou. Confira a conexão e o arquivo antes de tentar novamente.');
        await refresh({quiet:true});
      } else {
        discardAttachment(id);
        if(state.modal?.kind==='attachment' && state.modal.conversationId===id) closeModal();
        await refresh({quiet:true});toast('Anexo registrado. Acompanhe a confirmação na conversa.');
      }
    } catch(error) {
      if(epoch!==state.epoch) return;
      if(error.status===401) {endSession('Sua sessão expirou. Entre novamente.');return;}
      draft.status='error';draft.definitive=error.code==='WHATSAPP_INVALID_MEDIA';
      draft.error=draft.definitive?'O WhatsApp recusou o formato deste arquivo. Escolha outro arquivo compatível.':`${error.message} O arquivo foi mantido como rascunho; não haverá reenvio automático.`;
    } finally {
      state.sending.delete(id);
      if(epoch===state.epoch) {updateAttachmentView(id);if(state.user && state.view==='inbox' && !state.modal) renderView();}
    }
  }
  const formError = '<div class="form-error" role="alert"></div>';
  const userOptions = selected => state.users.filter(u=>u.active && !isPendingUser(u) && !isArchivedUser(u)).map(u=>`<option value="${esc(u.id)}" ${u.id===selected?'selected':''}>${esc(u.name)}${u.role==='admin'?' · Administrador master':''}</option>`).join('');
  const activeManagers = () => state.users.filter(u=>u.active && !isPendingUser(u) && !isArchivedUser(u) && u.role==='manager');
  const managerOptions = selected => `<option value="">Selecione um gerente</option>${activeManagers().map(u=>`<option value="${esc(u.id)}" ${u.id===selected?'selected':''}>${esc(u.name)}</option>`).join('')}`;
  function newContactModal() {
    const channels=state.channels.filter(channel=>isAdmin() || channel.managerId===state.user?.id);
    openModal('contact-new','Novo contato',`<form id="contactNewForm" class="form-grid"><label class="field">Nome<input name="name" required maxlength="150" autocomplete="name"></label><label class="field">Telefone com DDI<input name="phone" type="tel" placeholder="+55 11 99999-9999" autocomplete="tel" required maxlength="40"></label><label class="field">Número de atendimento<select name="channelId" required><option value="">Selecione</option>${channels.map(c=>`<option value="${esc(c.id)}">${esc(c.name)} · ${esc(c.displayPhone || 'Sem número informado')}</option>`).join('')}</select></label><label class="field">Nicho<input name="niche" maxlength="150"></label><label class="field">Origem<input name="source" maxlength="150" placeholder="Ex.: indicação"></label>${!channels.length?'<div class="notice warn">Nenhum número próprio disponível. Confira sua conexão na área de WhatsApp.</div>':''}${formError}<button class="btn pri" type="submit" ${!channels.length?'disabled':''}>Criar contato</button></form>`);
  }
  function editContactModal(id) {
    const c=state.contacts.find(x=>x.id===id); if (!c || isGroupContact(c) || isGroupConversation(conversationForContact(id))) return;
    const candidates=(state.view==='funil'?filteredFunnelConversations():state.conversations).filter(conversation=>conversation.contactId===id && (isAdmin() || conversation.assigneeId===state.user?.id)),responsible=state.view==='inbox'?resolveInboxResponsible():!isAdmin()?state.user?.id:state.view==='funil' && state.funnelResponsible!=='all'?state.funnelResponsible:null;
    const conv=(state.view==='inbox'?candidates.find(conversation=>conversation.id===state.activeConversation):null) || candidates.find(conversation=>conversation.assigneeId===responsible) || (candidates.length===1?candidates[0]:null);
    openModal('contact-edit','Editar contato',`<form id="contactEditForm" class="form-grid" data-id="${esc(id)}">${conv?`<input type="hidden" name="conversationId" value="${esc(conv.id)}">`:candidates.length>1?`<label class="field">Atendimento relacionado<select name="conversationId" required><option value="">Escolha o atendimento</option>${candidates.map(conversation=>`<option value="${esc(conversation.id)}">${esc(userFor(conversation.assigneeId)?.name || 'Responsável')} · ${esc(channelLabel(channelFor(conversation)))}</option>`).join('')}</select></label>`:''}<label class="field">Nome<input name="name" required maxlength="150" value="${esc(c.name)}"></label><label class="field">Etapa<select name="stage">${stages.map(s=>`<option value="${s[0]}" ${s[0]===c.stage?'selected':''}>${s[1]}</option>`).join('')}</select></label><label class="field">Nicho<input name="niche" maxlength="150" value="${esc(c.niche)}"></label><label class="field">Origem<input name="source" maxlength="150" value="${esc(c.source)}"></label><label class="field">Volume mensal declarado (R$)<input name="monthlyVolume" type="number" step="0.01" min="0" value="${Number.isSafeInteger(c.monthlyVolumeCents)?c.monthlyVolumeCents/100:''}" placeholder="Não informado"><small>Valor declarado pelo contato; não representa TPV processado.</small></label><label class="field">Etiquetas<input name="tags" value="${esc((c.tags || []).join(', '))}" maxlength="1000"><small>Separe por vírgulas.</small></label>${formError}<button class="btn pri" type="submit">Salvar alterações</button>${conv?`<button class="btn" type="button" data-open-conversation="${esc(conv.id)}">Abrir conversa</button>`:''}</form>`);
  }
  function transferModal(id) {
    const c=state.conversations.find(x=>x.id===id); if (!c || !isAdmin()) return;
    if(!activeManagers().length) {
      openModal('transfer','Transferir atendimento','<div class="notice warn">Crie ou ative um gerente antes de transferir o atendimento.</div><button class="btn pri" style="margin-top:16px" data-action="new-user">Criar gerente</button>');
      return;
    }
    openModal('transfer','Transferir atendimento',`<p style="margin-top:12px">O novo responsável terá acesso a esta conversa conforme as permissões do servidor.</p><form class="form-grid" id="transferForm" data-id="${esc(id)}"><label class="field">Responsável<select name="assigneeId" required>${managerOptions(c.assigneeId)}</select></label>${formError}<button class="btn pri" type="submit">Transferir</button></form>`);
  }
  function newTaskModal(options={}) {
    const day=agendaParseDay(options.date),due=day?`${agendaDateKey(day)}T09:00`:'',owner=isAdmin() && agendaPeople().some(person=>person.id===options.managerId && person.active && !person.archivedAt)?options.managerId:state.user.id;
    openModal('task','Nova tarefa',`<form class="form-grid" id="taskForm"><label class="field">Título<input name="title" required maxlength="250"></label><label class="field">Responsável${isAdmin()?`<select name="managerId" required>${userOptions(owner)}</select>`:`<input value="${esc(state.user.name)}" readonly>`}</label><label class="field">Data e horário<input name="dueAt" type="datetime-local" required ${due?`value="${due}"`:''}></label>${formError}<button class="btn pri" type="submit">Criar tarefa</button></form>`);
  }
  function newUserModal() {
    if (!isAdmin()) return;
    openModal('user','Criar gerente',`<form class="form-grid" id="userForm"><label class="field">Nome<input name="name" required maxlength="150" autocomplete="off"></label><label class="field">E-mail<input name="email" type="email" required maxlength="254" autocomplete="off"></label><label class="field">Senha inicial<input name="password" type="password" required minlength="12" autocomplete="new-password"><small>Use pelo menos 12 caracteres. O gerente pode alterar a senha após entrar.</small></label>${formError}<button class="btn pri" type="submit">Criar acesso</button></form>`);
  }
  function newChannelModal() {
    if (!isAdmin()) return;
    openModal('channel','Adicionar número WhatsApp',`<form class="form-grid" id="channelForm"><label class="field">Nome do canal<input name="name" required maxlength="150" placeholder="Ex.: Atendimento comercial"></label><label class="field">Telefone para identificação (opcional)<input name="displayPhone" type="tel" maxlength="40" placeholder="+55 11 99999-9999"></label><label class="field">Responsável pelo número<select name="managerId" required><option value="">Selecione o responsável</option>${userOptions('')}</select></label><div class="notice">O responsável pode ser um gerente ou administrador. Depois de cadastrar, abra Conectar WhatsApp e escolha QR Code ou Pelo número.</div>${formError}<button class="btn pri" type="submit">Cadastrar número</button></form>`);
  }
  function passwordModal() {
    openModal('password','Alterar senha',`<form class="form-grid" id="passwordForm"><label class="field">Senha atual<input name="currentPassword" type="password" autocomplete="current-password" required></label><label class="field">Nova senha<input name="newPassword" type="password" autocomplete="new-password" required minlength="12"><small>Pelo menos 12 caracteres.</small></label>${formError}<button class="btn pri" type="submit">Alterar senha</button></form>`);
  }
  async function connectModal(id) {
    const channel=state.channels.find(c=>c.id===id); if (!channel) return;
    openModal('qr',`WhatsApp · ${channel.name}`,`<div class="connection-methods" id="connectionMethods" role="group" aria-label="Forma de conectar o WhatsApp"><button class="btn pri" type="button" data-pairing-method="qr" aria-pressed="true">QR Code</button><button class="btn" type="button" data-pairing-method="number" aria-pressed="false">Pelo número</button></div><form id="pairingForm" class="form-grid" hidden><label class="field">Número do WhatsApp com DDI e DDD<input id="pairingPhone" name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="+55 11 99999-9999" required maxlength="40"><small>Informe o número que será conectado a este canal.</small></label><button class="btn pri" id="pairingSubmit" type="submit">Gerar código</button></form><div id="qrContent" class="connection-result" role="status" aria-live="polite">Consultando conexão…</div><div class="notice connection-instructions" id="connectionInstructions">No celular: <strong>WhatsApp → Dispositivos conectados → Conectar dispositivo</strong>. Escaneie o QR exibido aqui. Mantenha esta janela aberta até a confirmação.</div><div class="form-error" id="qrError" role="alert"></div>`);
    const modal=state.modal;
    Object.assign(modal,{channelId:id,method:'qr',generation:0,pairingCode:null,pairingExpiresAt:null,requesting:false,polling:null,numberRequested:false});
    if(connected(channel)) await pollQr(id); else await selectConnectionMethod('qr',{restart:true});
  }
  const currentConnection = (modal,generation=modal?.generation) => Boolean(state.user && state.modal===modal && modal?.kind==='qr' && modal.generation===generation);
  function clearPairingCode(modal) {clearTimeout(modal.pairingExpiryTimer);modal.pairingExpiryTimer=null;modal.pairingCode=null;modal.pairingExpiresAt=null;}
  function connectionControls(modal,isConnected=false) {
    $('connectionMethods').hidden=isConnected;
    $('pairingForm').hidden=isConnected || modal.method!=='number';
    $('connectionInstructions').hidden=isConnected;
    $('pairingPhone').disabled=modal.requesting;
    $('pairingSubmit').disabled=modal.requesting;
    $('pairingSubmit').textContent=modal.requesting?'Gerando código…':modal.numberRequested?'Gerar novo código':'Gerar código';
    $('connectionMethods').querySelectorAll('button').forEach(button=>{button.disabled=modal.requesting;button.classList.toggle('pri',button.dataset.pairingMethod===modal.method);button.setAttribute('aria-pressed',String(button.dataset.pairingMethod===modal.method));});
    $('connectionInstructions').innerHTML=modal.method==='number'?'No WhatsApp do celular: <strong>Dispositivos conectados → Conectar dispositivo → Conectar com número de telefone</strong>. Digite o código exibido aqui. Ele não chega por SMS. No mesmo celular, você pode alternar entre o CRM e o WhatsApp e voltar para conferir a conexão.':'No celular: <strong>WhatsApp → Dispositivos conectados → Conectar dispositivo</strong>. Escaneie o QR exibido aqui. Mantenha esta janela aberta até a confirmação.';
  }
  function connectionSnapshot(result,modal) {
    if(!result || !Object.hasOwn(connectionLabels,result.status))throw new ApiError('O servidor não confirmou o estado da conexão.');
    clearPairingCode(modal);
    const isConnected=result.status==='connected',c=state.channels.find(x=>x.id===modal.channelId);
    if(c) {c.status=result.status;c.configured=isConnected;if(result.displayPhone)c.displayPhone=result.displayPhone;if(result.history)c.history=result.history;}
    renderShell();connectionControls(modal,isConnected);
    $('qrError').textContent=result.error || '';
    if(isConnected) {$('qrContent').innerHTML='<div class="notice connection-success">WhatsApp conectado. As novas mensagens deste número aparecerão no CRM.</div>';return;}
    if(modal.method==='number') {
      const expires=Date.parse(result.pairingExpiresAt),code=typeof result.pairingCode==='string'?result.pairingCode.toUpperCase():'';
      if(result.pairingMethod==='number' && result.status==='pairing' && /^[A-Z0-9]{8}$/.test(code) && Number.isFinite(expires) && expires>Date.now()) {
        modal.pairingCode=code;modal.pairingExpiresAt=expires;modal.numberRequested=true;connectionControls(modal);
        const html=`<p class="panel-sub">Digite este código no WhatsApp</p><output class="pairing-code" id="pairingCode" tabindex="0" aria-label="Código de conexão">${code.slice(0,4)}-${code.slice(4)}</output><p class="panel-sub">Código disponível até ${esc(time(new Date(expires).toISOString()))}. Não compartilhe este código.</p>${navigator.clipboard?.writeText?'<button class="btn" type="button" data-action="copy-pairing-code">Copiar código</button>':''}`;
        if($('qrContent').innerHTML!==html)$('qrContent').innerHTML=html;
        const generation=modal.generation;
        modal.pairingExpiryTimer=setTimeout(()=>{if(currentConnection(modal,generation) && modal.pairingExpiresAt<=Date.now()){clearPairingCode(modal);$('qrContent').innerHTML='<div class="notice warn">O código expirou. Toque em Gerar novo código para tentar novamente.</div>';}},Math.max(0,expires-Date.now()));
      } else if(result.pairingMethod==='number' && result.status==='pairing') {
        $('qrContent').innerHTML='<div class="notice warn">O código expirou ou não está disponível. Toque em Gerar novo código para tentar novamente.</div>';
      } else if(result.pairingMethod==='number' && result.status==='connecting') {$('qrContent').innerHTML='<div class="loading">Preparando código de conexão…</div>';}
      else if(['error','disconnected'].includes(result.status) && modal.numberRequested) {$('qrContent').innerHTML='<div class="notice warn">Não foi possível concluir a conexão. Confira o número e gere um novo código.</div>';}
      else {$('qrContent').innerHTML='<p class="panel-sub">Informe seu número e toque em Gerar código. O WhatsApp solicitará esse código para conectar o CRM.</p>';}
    } else if(result.status==='qr' && result.pairingMethod!=='number' && typeof result.qrDataUrl==='string' && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(result.qrDataUrl)) {$('qrContent').innerHTML=`<img class="connection-qr" src="${result.qrDataUrl}" alt="QR Code para conectar seu WhatsApp">`;}
    else if(['error','disconnected'].includes(result.status) || result.pairingMethod==='number') {$('qrContent').innerHTML='<div class="notice warn">O QR Code não está disponível.</div><button class="btn pri" type="button" data-action="qr-retry">Gerar novo QR Code</button>';}
    else {$('qrContent').innerHTML='<div class="loading">Preparando conexão e QR Code…</div>';}
  }
  function connectionFailure(error,modal,generation) {
    if(!currentConnection(modal,generation))return;
    if(error.status===401) {endSession('Sua sessão expirou. Entre novamente.');return;}
    clearPairingCode(modal);
    $('qrError').textContent=error.message;
    $('qrContent').innerHTML=modal.method==='number'?'<div class="notice warn">Confira o número e tente gerar um novo código.</div>':'<button class="btn pri" type="button" data-action="qr-retry">Tentar conectar novamente</button>';
  }
  async function selectConnectionMethod(method,{restart=false}={}) {
    const modal=state.modal;if(!currentConnection(modal) || !['qr','number'].includes(method) || modal.requesting)return;
    if(connected(state.channels.find(c=>c.id===modal.channelId))) {await pollQr(modal.channelId);return;}
    if(modal.method===method && !restart)return;
    clearTimeout(state.qrTimer);state.qrTimer=null;
    modal.method=method;modal.generation+=1;clearPairingCode(modal);
    const generation=modal.generation;
    $('qrError').textContent='';$('qrContent').innerHTML=method==='qr'?'<div class="loading">Preparando conexão e QR Code…</div>':'';
    connectionControls(modal);
    if(method==='number') {await pollQr(modal.channelId);$('pairingPhone')?.focus({preventScroll:true});return;}
    modal.requesting=true;connectionControls(modal);
    try {const result=await api(`/api/channels/${path(modal.channelId)}/connect`,{method:'POST',body:{}});if(currentConnection(modal,generation) && result?.status)connectionSnapshot(result,modal);}
    catch(error) {connectionFailure(error,modal,generation);}
    finally {if(currentConnection(modal,generation)){modal.requesting=false;connectionControls(modal,connected(state.channels.find(c=>c.id===modal.channelId)));}}
    if(currentConnection(modal,generation))await pollQr(modal.channelId);
  }
  async function requestPairingCode(form) {
    const modal=state.modal;if(!currentConnection(modal) || modal.method!=='number' || modal.requesting)return;
    const phone=String(form.querySelector('[name="phone"]')?.value || '').trim();
    if(!/^[+\d\s().-]+$/.test(phone) || !/^[1-9]\d{7,14}$/.test(phone.replace(/\D/g,''))) {$('qrError').textContent='Informe um número válido com DDI e DDD.';$('pairingPhone').focus();return;}
    clearTimeout(state.qrTimer);state.qrTimer=null;
    const generation=++modal.generation;modal.requesting=true;modal.numberRequested=true;clearPairingCode(modal);
    $('qrError').textContent='';$('qrContent').innerHTML='<div class="loading">Preparando código de conexão…</div>';connectionControls(modal);
    try {const result=await api(`/api/channels/${path(modal.channelId)}/pairing-code`,{method:'POST',body:{phone}});if(currentConnection(modal,generation))connectionSnapshot(result,modal);}
    catch(error) {connectionFailure(error,modal,generation);}
    finally {if(currentConnection(modal,generation)){modal.requesting=false;connectionControls(modal,connected(state.channels.find(c=>c.id===modal.channelId)));}}
    if(currentConnection(modal,generation))state.qrTimer=setTimeout(()=>pollQr(modal.channelId),2000);
  }
  async function copyPairingCode() {
    const modal=state.modal;if(!currentConnection(modal) || !modal.pairingCode || modal.pairingExpiresAt<=Date.now())return;
    try {await navigator.clipboard?.writeText(modal.pairingCode);if(currentConnection(modal))toast('Código copiado. Cole no WhatsApp.');}
    catch(_) {if(currentConnection(modal)){$('qrError').textContent='Não foi possível copiar. Selecione o código e copie manualmente.';$('pairingCode')?.focus();}}
  }
  async function pollQr(id) {
    const modal=state.modal,generation=modal?.generation;
    if(!currentConnection(modal,generation) || modal.channelId!==id || modal.requesting || modal.polling===generation)return;
    clearTimeout(state.qrTimer);state.qrTimer=null;modal.polling=generation;
    try {
      const result=await api(`/api/channels/${path(id)}/status`);
      if(!currentConnection(modal,generation))return;
      connectionSnapshot(result,modal);
      if(result.status!=='connected')state.qrTimer=setTimeout(()=>pollQr(id),2000);
      if (result.status==='connected') await refresh({quiet:true});
    } catch (error) {
      connectionFailure(error,modal,generation);
      if(currentConnection(modal,generation))state.qrTimer=setTimeout(()=>pollQr(id),2000);
    } finally {if(modal?.polling===generation)modal.polling=null;}
  }

  async function runForm(form, operation) {
    if (form.dataset.busy==='true') return;
    const epoch=state.epoch,userId=state.user?.id,role=state.user?.role;
    form.dataset.busy='true';
    const buttons=[...form.querySelectorAll('button')]; buttons.forEach(b=>b.disabled=true);
    const error=form.querySelector('.form-error'); if(error) error.textContent='';
    try { await operation(); }
    catch(e) {if(state.epoch===epoch && state.user?.id===userId && state.user?.role===role)showError(e,form);}
    finally { form.dataset.busy='false'; buttons.forEach(b=>b.disabled=false);window.CrmPwaTryApplyUpdate?.(); }
  }
  async function mutateAndRefresh(url,method,body) {
    const result=await api(url,{method,body});
    await refresh({quiet:true});
    return result;
  }
  document.addEventListener('submit', event => {
    const form=event.target;
    if (!(form instanceof HTMLFormElement)) return;
    event.preventDefault();
    if(form.id==='attachmentForm') {sendAttachment(form);return;}
    if(form.id==='pairingForm') {requestPairingCode(form);return;}
    const values=new FormData(form);
    const value=name=>String(values.get(name) || '').trim();
    runForm(form,async()=>{
      if(await operationalUI?.submit(form,values))return;
      if(form.id==='ticketEvidenceForm'){await submitTicketEvidence(form,values);return;}
      if(form.id==='integrationForm') {
        await saveIntegration(form,values);
      } else if(form.id==='integrationActionForm') {
        await runIntegrationAction(form);
      } else if(form.id==='archiveUserForm') {
        await submitArchiveUser(form,values);
      } else if(form.id==='ticketCreateForm') {
        await submitTicketCreate(form,values);
      } else if(form.id==='ticketCommentForm') {
        await submitTicketComment(form,values);
      } else if(form.id==='ticketAdminForm') {
        await submitTicketAdmin(form,values);
      } else if(form.id==='adminInviteForm') {
        await submitAdminInvitation(form,values);
      } else if(form.id==='setupForm') {
        await submitSetup(form,values);
      } else if(form.id==='registerForm') {
        await submitRegistration(form,values);
      } else if(form.id==='loginForm') {
        await submitLogin(form,values);
      } else if(form.id==='contactNewForm') {
        const result=await api('/api/contacts',{method:'POST',body:{name:value('name'),phone:value('phone'),channelId:value('channelId'),niche:value('niche'),source:value('source') || 'Manual'}});
        closeModal(); await refresh();
        if(result.conversation?.id) await selectConversation(result.conversation.id,{selectResponsible:true});
        toast('Contato criado.');
      } else if(form.id==='contactEditForm') {
        const raw=value('monthlyVolume'); const cents=raw===''?null:Math.round(Number(raw)*100);
        if(cents!==null && (!Number.isSafeInteger(cents) || cents<0)) throw new ApiError('Informe um volume mensal válido.');
        await api(`/api/contacts/${path(form.dataset.id)}`,{method:'PATCH',body:{name:value('name'),niche:value('niche'),source:value('source') || 'Manual',stage:value('stage'),...(value('conversationId')?{conversationId:value('conversationId')} : {}),monthlyVolumeCents:cents,tags:value('tags').split(',').map(s=>s.trim()).filter(Boolean)}});
        closeModal(); await refresh(); toast('Contato atualizado.');
      } else if(form.id==='transferForm') {
        await api(`/api/conversations/${path(form.dataset.id)}/assignee`,{method:'PATCH',body:{assigneeId:value('assigneeId')}});
        closeModal(); await refresh(); toast('Atendimento transferido.');
      } else if(form.id==='messageForm') {
        const id=form.dataset.conversationId; const text=value('text');
        if(!text || state.sending.has(id)) return;
        if(!canReplyConversation(state.conversations.find(c=>c.id===id)))throw new ApiError('Este atendimento não está disponível para sua resposta. Confira o responsável na fila.');
        const sendEpoch=state.epoch;
        const previous=state.requests.get(id); const clientRequestId=previous?.text===text?previous.id:crypto.randomUUID();
        state.requests.set(id,{text,id:clientRequestId}); state.sending.add(id);
        try {
          const result=await api(`/api/conversations/${path(id)}/messages`,{method:'POST',body:{text,clientRequestId}});
          if(sendEpoch!==state.epoch||!canReadConversation(state.conversations.find(c=>c.id===id)))return;
          if (!result.message) throw new ApiError('O servidor não confirmou o registro da mensagem.');
          if((state.drafts.get(id)||'').trim()===text) state.drafts.set(id,'');
          state.requests.delete(id);
          const cache=state.messages.get(id) || {messages:[],hasMore:false};
          state.messages.set(id,{...cache,messages:[...cache.messages.filter(m=>m.id!==result.message.id),result.message]});
          await refresh({quiet:true});
        } finally { state.sending.delete(id); if(state.user && state.view==='inbox' && !state.modal) renderView(); }
      } else if(form.id==='noteForm') {
        const id=form.dataset.conversationId; const text=value('text'); if(!text) return;
        await api(`/api/conversations/${path(id)}/notes`,{method:'POST',body:{text}});
        if((state.noteDrafts.get(id)||'').trim()===text) state.noteDrafts.set(id,'');
        if(state.modal?.kind==='details') closeModal();
        await loadMessages(id); await refresh({quiet:true}); toast('Anotação salva.');
      } else if(form.id==='taskForm') {
        const due=new Date(value('dueAt')); if(!Number.isFinite(due.getTime())) throw new ApiError('Informe uma data e horário válidos.');
        await api('/api/tasks',{method:'POST',body:{title:value('title'),managerId:isAdmin()?value('managerId'):state.user.id,dueAt:due.toISOString()}});
        closeModal(); await refresh(); toast('Tarefa criada.');
      } else if(form.id==='userForm') {
        await api('/api/users',{method:'POST',body:{name:value('name'),email:value('email'),role:'manager',password:String(values.get('password') || '')}});
        form.reset(); closeModal(); await refresh(); toast('Gerente criado. A senha inicial não foi salva no navegador.');
      } else if(form.id==='channelForm') {
        await api('/api/channels',{method:'POST',body:{name:value('name'),displayPhone:value('displayPhone'),managerId:value('managerId')}});
        closeModal(); await refresh(); toast('Número cadastrado. Escolha como conectar o WhatsApp.');
      } else if(form.id==='passwordForm') {
        await api('/api/auth/password',{method:'POST',body:{currentPassword:String(values.get('currentPassword') || ''),newPassword:String(values.get('newPassword') || '')}});
        form.reset(); closeModal(); toast('Senha alterada.');
      }
    });
  });
  document.addEventListener('input', event => {
    const el=event.target;
    if(operationalUI?.input(el))return;
    if(el.id==='ticketSearch'){state.ticketQuery=el.value;if($('ticketList'))$('ticketList').innerHTML=renderTicketList();if($('ticketResultCount'))$('ticketResultCount').textContent=`Exibindo ${filteredTickets().length} de ${ticketSummaryScope().length} chamados`;return;}
    const ticketForm=el.closest?.('form');
    if(ticketForm?.id==='ticketCreateForm' && ['title','description','priority','contactId','category','dueAt'].includes(el.name))state.ticketCreateDraft[el.name]=el.value;
    if(ticketForm?.id==='ticketCommentForm')state.ticketComments.set(ticketForm.dataset.ticketId,el.value);
    if(ticketForm?.id==='ticketAdminForm')captureTicketAdminDraft(ticketForm);
    if(el.id==='conversationSearch') { state.query=el.value; if($('conversationList')) $('conversationList').innerHTML=renderConversationList(); }
    if(el.id==='messageText') { state.drafts.set(state.activeConversation,el.value); el.style.height='40px'; el.style.height=Math.min(el.scrollHeight,120)+'px'; }
    if(el.id==='noteText') { const id=el.closest('form')?.dataset.conversationId; if(id) state.noteDrafts.set(id,el.value); }
    if(el.id==='attachmentCaption' && state.modal?.kind==='attachment') {
      const draft=getMediaDraft(state.modal.conversationId);
      if(!['reading','sending'].includes(draft.status)) {draft.caption=el.value;draft.error='';}
    }
  });
  document.addEventListener('change', event=>{
    const el=event.target,ticketForm=el.closest?.('form');
    if(operationalUI?.change(el))return;
    if(ticketForm?.id==='ticketEvidenceForm' && el.name==='file'){const id=ticketForm.dataset.ticketId,file=el.files?.[0];if(file)state.ticketEvidence.set(id,{file,requestId:crypto.randomUUID()});else state.ticketEvidence.delete(id);return;}
    if(el.id==='managerWorkspaceResponsible'){if(isAdmin() && state.view==='equipe' && state.teamDashboardMode==='workspace')openTeamDashboard(el.value,'workspace');return;}
    if(el.id==='connectionsResponsible'){state.connectionFilter=isAdmin()?el.value:'all';renderView();return;}
    if(handleAgendaChange(el))return;
    if(el.id==='funnelFrom' || el.id==='funnelTo'){state[el.id]=el.value;state.funnelPeriodExpanded=true;renderView();return;}
    if(el.id==='funnelCommercialStage'){state.funnelCommercialStage=stages.some(([id])=>id===el.value)?el.value:'all';renderView();return;}
    if(el.id==='funnelResponsible'){state.funnelResponsible=isAdmin() && inboxResponsibleUsers().some(user=>user.id===el.value)?el.value:'all';renderView();return;}
    if(Object.hasOwn(el.dataset,'ticketOpenOnly')){state.ticketFilters.openOnly=el.checked;renderView();return;}
    if(el.dataset.ticketFilter && ['status','department','priority','creator'].includes(el.dataset.ticketFilter)){if(el.dataset.ticketFilter==='status')state.ticketFilters.openOnly=false;state.ticketFilters[el.dataset.ticketFilter]=el.value;renderView();return;}
    if(ticketForm?.id==='ticketCreateForm' && ['priority','contactId','category','dueAt'].includes(el.name))state.ticketCreateDraft[el.name]=el.value;
    if(ticketForm?.id==='ticketAdminForm')captureTicketAdminDraft(ticketForm);
    if(event.target.id==='inboxResponsible') {
      setInboxResponsible(event.target.value);state.view='inbox';renderShell();renderView();return;
    }
    if(event.target.id==='dashboardResponsible') {
      if(isAdmin()) {state.dashboardUser=event.target.value;resolveDashboardUser();if(state.view==='dash')renderView();}
      return;
    }
    if(state.modal?.kind!=='attachment') return;
    const id=state.modal.conversationId,draft=getMediaDraft(id);
    if(el.id==='attachmentFile' && el.files?.[0]) selectAttachment(el.files[0],id);
    if(el.id==='attachmentType' && draft.mimeType==='image/webp' && ['image','sticker'].includes(el.value) && !['reading','sending'].includes(draft.status)) {
      draft.type=el.value;draft.error='';draft.definitive=false;draft.requestId=null;draft.requestSignature=null;updateAttachmentView(id);
    }
  });
  document.addEventListener('error',event=>{
    const target=event.target;
    if(!(target instanceof HTMLElement) || !target.matches('img,audio,video')) return;
    const message=target.closest('.message-media');
    if(message) {const warning=message.querySelector('.media-playback-error');if(warning) warning.hidden=false;}
    const preview=target.closest('.attachment-preview');
    if(preview && !preview.querySelector('.preview-error')) {const p=document.createElement('p');p.className='preview-error';p.textContent='A prévia não está disponível neste navegador. O arquivo não será convertido; o destinatário precisa de um formato compatível.';preview.append(p);}
  },true);
  document.addEventListener('keydown', event => {
    if(isAdmin() && event.target.matches?.('[data-admin-team-section][role="tab"]') && ['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) {
      const sections=['access','people'],current=sections.indexOf(event.target.dataset.adminTeamSection);
      const index=event.key==='Home'?0:event.key==='End'?1:(current+1)%2;
      event.preventDefault();showAdminTeamSection(sections[index]);$(`teamTab-${sections[index]}`)?.focus();return;
    }
    if(event.key==='Escape') {
      if(state.modal) closeModal();
      else if(isMobileLayout() && state.view==='inbox' && state.activeConversation) leaveChat();
      $('menu').classList.remove('open');$('meBtn').setAttribute('aria-expanded','false');
    }
    if(event.target.id==='messageText' && event.key==='Enter' && !isMobileLayout() && !event.shiftKey && !event.isComposing) { event.preventDefault(); event.target.form?.requestSubmit(); }
    if(event.key==='Tab' && state.modal) {
      const focusable=modalFocusable();
      const first=focusable[0],last=focusable.at(-1);
      if(event.shiftKey && document.activeElement===first) {event.preventDefault();last?.focus();}
      else if(!event.shiftKey && document.activeElement===last) {event.preventDefault();first?.focus();}
    }
  });
  document.addEventListener('click', async event => {
    if(event.target===$('scrim')) { closeModal(); if(state.user) renderView(); return; }
    const button=event.target.closest('button');
    if(!event.target.closest('#menu') && !event.target.closest('#meBtn')) { $('menu').classList.remove('open'); $('meBtn').setAttribute('aria-expanded','false'); }
    if(!button || button.disabled) return;
    const d=button.dataset;
    try {
      if(await operationalUI?.click(d))return;
      if(d.messageTicket){openMessageTicket(d.messageTicket);return;}
      if(d.messageReactions){showMessageReactions(d.messageReactions,d.reactionEmoji);return;}
      if(d.trainingLesson){selectTrainingLesson(d.trainingLesson);return;}
      if(d.activateSeller){await activateSeller(d.activateSeller);return;}
      if(d.managerInbox){openManagerInbox(d.managerInbox);return;}
      if(d.managerTasks){openManagerTasks(d.managerTasks);return;}
      if(d.managerCommercial){openManagerCommercial(d.managerCommercial);return;}
      if(d.managerArea){openManagerArea(d.managerArea);return;}
      if(d.managerWorkspace){openTeamDashboard(d.managerWorkspace,'workspace');return;}
      if(d.connectionsSection){openConnections(d.connectionsSection);return;}
      if(d.editIntegration){integrationForm(d.editIntegration);return;}
      if(d.integrationRotate){confirmIntegrationAction(d.integrationRotate,'rotate');return;}
      if(d.integrationRotateWebhook){confirmIntegrationAction(d.integrationRotateWebhook,'rotate-webhook-secret');return;}
      if(d.integrationToggle){confirmIntegrationAction(d.integrationToggle,'toggle');return;}
      if(d.integrationDeliveries){await showIntegrationDeliveries(d.integrationDeliveries);return;}
      if(d.copyIntegrationCredential || d.showIntegrationCredential){const id=d.copyIntegrationCredential || d.showIntegrationCredential;if(!isAdmin() || state.modal?.kind!=='integration-credentials' || !['integrationApiKey','integrationWebhookSecret'].includes(id))return;const input=$(id);if(!input)return;if(d.copyIntegrationCredential){if(!navigator.clipboard?.writeText)throw new ApiError('Selecione a credencial e copie manualmente.');await navigator.clipboard.writeText(input.value);toast('Credencial copiada.');}else{input.type=input.type==='password'?'text':'password';button.textContent=input.type==='password'?'Mostrar':'Ocultar';}return;}
      if(handleAgendaClick(d))return;
      if(Object.hasOwn(d,'funnelResetPeriod')){state.funnelFrom='';state.funnelTo='';renderView();return;}
      if(Object.hasOwn(d,'funnelActiveSellers')){state.funnelMode='commercial';state.funnelCommercialStage='ativo';renderView();return;}
      if(button.id==='meBtn') { const open=$('menu').classList.toggle('open'); button.setAttribute('aria-expanded',String(open)); return; }
      if(d.adminTeamSection) {showAdminTeamSection(d.adminTeamSection);return;}
      if(d.ticketStatus) {if(Object.hasOwn(operationalUI?workflowStatuses:ticketStatuses,d.ticketStatus)){state.ticketFilters.openOnly=false;state.ticketFilters.status=state.ticketFilters.status===d.ticketStatus?'all':d.ticketStatus;renderView();}return;}
      if(d.masterTickets) {if(isAdmin() && (d.masterTickets==='all' || state.users.some(user=>user.id===d.masterTickets && !isPendingUser(user)))){state.ticketQuery='';state.ticketFilters={status:'all',department:'',priority:'',creator:d.masterTickets==='all'?'':d.masterTickets};state.activeTicket=null;state.view='tickets';renderShell();renderView();$('view').scrollTop=0;}return;}
      if(d.funnelColumn){const columns=state.funnelMode==='operational'?operationalStages:stages;if(columns.some(([id])=>id===d.funnelColumn)){state.funnelMobileStage[state.funnelMode]=d.funnelColumn;renderView();if(!isMobileLayout())$(`funnelColumn-${d.funnelColumn}`)?.scrollIntoView?.({behavior:'smooth',block:'nearest',inline:'start'});}return;}
      if(d.funnelMode) {if(['commercial','operational'].includes(d.funnelMode)){state.funnelMode=d.funnelMode;renderView();}return;}
      if(d.adminPeopleFilter) {if(isAdmin() && ['active','archived'].includes(d.adminPeopleFilter)){state.adminPeopleFilter=d.adminPeopleFilter;renderView();}return;}
      if(d.archiveUser) {archiveUserModal(d.archiveUser);return;}
      if(d.restoreUser) {await restoreUser(d.restoreUser);return;}
      if(d.ticket) {await openTicket(d.ticket);return;}
      if(d.inboxResponsible) {if(isAdmin()){setInboxResponsible(d.inboxResponsible);state.view='inbox';renderShell();renderView();$('view').scrollTop=0;}return;}
      if(d.dashboardUser) {if(isAdmin()){if(d.dashboardUser==='all'){state.dashboardUser='all';state.view='dash';renderShell();renderView();}else openTeamDashboard(d.dashboardUser);}return;}
      if(d.overviewAction) {if(isAdmin() && d.overviewAction==='responses'){state.funnelMode='operational';state.funnelResponsible='all';state.view='funil';renderShell();renderView();$('view').scrollTop=0;}return;}
      if(d.view) { if(!availableViews().some(([key])=>key===d.view))return;if(state.modal?.kind==='mobile-navigation')closeModal();if(d.view==='conexoes'){openConnections('whatsapp');return;}if(d.view!=='inbox' && isMobileLayout() && state.activeConversation) leaveChat();if(d.view==='dash' && isAdmin())state.dashboardUser='all';state.view=d.view; state.showInfo=false; renderShell(); renderView(); $('view').scrollTop=0; if(d.view==='inbox' && state.activeConversation) await loadMessages(state.activeConversation);if(d.view==='tickets' && state.activeTicket)await loadTicket(state.activeTicket); return; }
      if(d.conversation) { await selectConversation(d.conversation); return; }
      if(d.openConversation) { closeModal(); await selectConversation(d.openConversation,{selectResponsible:true}); return; }
      if(d.channel) {if(openInboxChannel(d.channel)){renderShell();renderView();}return;}
      if(d.channelFilter) {if(d.channelFilter==='all' || inboxChannels().some(c=>c.id===d.channelFilter)){state.channelFilter=d.channelFilter;renderView();}return;}
      if(d.filter) { state.filter=d.filter; renderView(); return; }
      if(d.editContact) { editContactModal(d.editContact); return; }
      if(d.transfer) { transferModal(d.transfer); return; }
      if(d.pairingMethod) {await selectConnectionMethod(d.pairingMethod);return;}
      if(d.connect) { await connectModal(d.connect); return; }
      if(d.historyChannel) {await requestHistory('channel',d.historyChannel);return;}
      if(d.historyConversation) {await requestHistory('conversation',d.historyConversation);return;}
      if(d.fetchMedia) {await fetchPendingMedia(d.fetchMedia);return;}
      if(d.disconnect) {
        if(!window.confirm('Desconectar este número do WhatsApp do CRM?')) return;
        button.disabled=true; await mutateAndRefresh(`/api/channels/${path(d.disconnect)}/disconnect`,'POST',{}); toast('WhatsApp desconectado.'); return;
      }
      if(d.task) { button.disabled=true; await mutateAndRefresh(`/api/tasks/${path(d.task)}`,'PATCH',{completed:d.completed==='true'}); return; }
      if(d.approveUser) {button.disabled=true;if(await approveUser(d.approveUser))toast('Acesso liberado. O gerente já pode entrar com seu e-mail e senha.');return;}
      if(d.user) { if(isArchivedUser(userFor(d.user)))throw new ApiError('Restaure este cadastro em Pessoas removidas.');if(isPendingUser(userFor(d.user)))throw new ApiError('Libere esta solicitação em Solicitações de acesso.');button.disabled=true; await mutateAndRefresh(`/api/users/${path(d.user)}`,'PATCH',{active:d.active==='true'}); toast(d.active==='true'?'Acesso ativado.':'Acesso pausado.'); return; }
      switch(d.action) {
        case 'setup-login': setupToken=null; endSession(); break;
        case 'check-server': button.disabled=true; await checkSession(); break;
        case 'retry-registration': renderRegistration(); break;
        case 'retry': button.disabled=true; await refresh(); break;
        case 'logout': {
          logoutLocally();break;
        }
        case 'notifications': if(window.CrmNotifications) window.CrmNotifications.open(); else toast('Recarregue o aplicativo para abrir as configurações de notificações.'); break;
        case 'password': passwordModal(); break;
        case 'toggle-team-sidebar': if(isAdmin() && state.view==='equipe' && state.teamDashboardUser && !isMobileLayout()){state.teamSidebarExpanded=!state.teamSidebarExpanded;syncMobileClasses();}break;
        case 'team-profile-back': showAdminTeamSection('people');break;
        case 'new-ticket': newTicketModal(); break;
        case 'tickets-back': state.activeTicket=null;renderView();$('view').scrollTop=0;break;
        case 'ticket-reset-filters': state.ticketQuery='';state.ticketFilters={status:'all',department:'',priority:'',creator:''};renderView();break;
        case 'ticket-retry': if(state.activeTicket)await loadTicket(state.activeTicket);break;
        case 'ticket-discard-create': if(!state.ticketMutations.has('create')){state.ticketCreateDraft={title:'',description:'',priority:'normal',contactId:'',requestId:null,signature:null};closeModal();}break;
        case 'ticket-discard-admin': if(state.activeTicket && !state.ticketMutations.has('admin:'+state.activeTicket)){state.ticketAdminDrafts.delete(state.activeTicket);renderView();}break;
        case 'new-contact': newContactModal(); break;
        case 'new-task': newTaskModal(); break;
        case 'new-user': newUserModal(); break;
        case 'more-navigation': openMoreNavigation(); break;
        case 'new-integration': integrationForm(); break;
        case 'reload-integrations': await loadIntegrations(); break;
        case 'new-channel': newChannelModal(); break;
        case 'attach': attachmentModal(); break;
        case 'discard-attachment': {
          const id=state.modal?.kind==='attachment'?state.modal.conversationId:null;
          if(id && !['reading','sending'].includes(getMediaDraft(id).status)) {discardAttachment(id);attachmentModal(id);}
          break;
        }
        case 'close-modal': closeModal(); if(state.user) renderView(); break;
        case 'back': leaveChat(); break;
        case 'details': {
          const c=activeConversation(); if(!c) break;
          if(isMobileLayout()) openModal('details',isGroupConversation(c)?'Informações do grupo':'Dados do contato',`<div class="det" style="display:block;border:0;padding:0;background:none">${renderDetails(c)}</div>`);
          else { state.showInfo=!state.showInfo; renderView(); }
          break;
        }
        case 'older': if(state.activeConversation) {button.disabled=true;await loadMessages(state.activeConversation,{older:true});} break;
        case 'reload-messages': if(state.activeConversation) await loadMessages(state.activeConversation); break;
        case 'qr-retry': await selectConnectionMethod('qr',{restart:true}); break;
        case 'copy-pairing-code': await copyPairingCode(); break;
      }
    } catch(error) { showError(error); }
    finally { if(button.isConnected) button.disabled=false; }
  });
  setInterval(()=>{ if(state.user && !document.hidden) refresh({quiet:true}); },10000);
  window.addEventListener('resize',queueViewportUpdate,{passive:true});
  window.visualViewport?.addEventListener('resize',queueViewportUpdate,{passive:true});
  window.visualViewport?.addEventListener('scroll',queueViewportUpdate,{passive:true});
  document.addEventListener('focusin',queueViewportUpdate);
  document.addEventListener('focusout',queueViewportUpdate);
  window.addEventListener('popstate',()=>{
    if(chatHistoryBackPending) {chatHistoryBackPending=false;if(state.user && state.view==='inbox' && state.activeConversation) pushChatHistory();return;}
    if(chatHistoryPushed) leaveChat({navigateBack:false});
  });
  function resumeConnectionPolling() {if(!document.hidden && state.modal?.kind==='qr')pollQr(state.modal.channelId);}
  window.addEventListener('focus',resumeConnectionPolling);
  window.addEventListener('focus',resumeLogout);
  window.addEventListener('online',resumeLogout);
  window.addEventListener('storage',event=>{if(event.key!==signedOutKey)return;if(event.newValue==='true'){locallySignedOut=true;logoutNeedsRevocation=true;endSession('Você saiu da conta neste aplicativo.');}else{cancelApiRequests(request=>request.logoutCleanup);clearSignedOut();}});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden && state.user)refresh({quiet:true});resumeConnectionPolling();});
  queueViewportUpdate();
  if (adminInviteRequested) checkAdminInviteLink(); else if (setupRequested) checkSetupLink(); else checkSession();
})();
