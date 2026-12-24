(() => {
  'use strict';

  if (window.location.hostname === 'arturlima2810-lab.github.io') {
    window.location.replace('https://bazepay-crm-gerentes-ohpd.onrender.com/' + window.location.hash);
    return;
  }

  let setupToken = null;
  let setupRequested = false;
  {
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    setupRequested = fragment.has('setup');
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
  const views = [['dash','Painel'],['inbox','Conversas'],['funil','Funil'],['agenda','Agenda'],['equipe','Equipe']];
  const icons = {
    dash:'<path d="M4 13h6V4H4zM14 20h6v-9h-6zM4 20h6v-3H4zM14 4v3h6V4z"/>',
    inbox:'<path d="M20 11.5a8 8 0 0 1-11.6 7.1L4 20l1.4-4.2A8 8 0 1 1 20 11.5z"/>',
    funil:'<path d="M4 5h16M7 10h10M10 15h4M11.5 20h1"/>',
    agenda:'<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M4 10h16M9 3v4M15 3v4"/>',
    equipe:'<circle cx="9" cy="8" r="3"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0M16 5.5a3 3 0 0 1 0 5.6M18 14.2a5.5 5.5 0 0 1 2.5 4.8"/>',
    search:'<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    send:'<path d="M4 12 20 4l-6 16-3-7z"/>', back:'<path d="M15 5l-7 7 7 7"/>',
    info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    check:'<path d="M5 12.5 9.5 17 19 7.5"/>', money:'<rect x="3" y="6" width="18" height="12" rx="3"/><circle cx="12" cy="12" r="2.5"/>',
    users:'<circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/>',
    target:'<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/>',
    clock:'<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'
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
  const connectionLabels = {disconnected:'Desconectado',connecting:'Conectando',qr:'Aguardando QR',connected:'Conectado',error:'Erro na conexão'};
  const state = {
    user:null, users:[], channels:[], contacts:[], conversations:[], tasks:[], activity:[],
    view:'dash', activeConversation:null, channelFilter:'all', filter:'all', query:'',
    messages:new Map(), drafts:new Map(), noteDrafts:new Map(), requests:new Map(),
    refreshing:false, syncError:'', lastSync:null, backendUnavailable:false, showInfo:false,
    modal:null, modalReturnFocus:null, qrTimer:null, qrBusy:null, sending:new Set(), reading:new Set(), epoch:0, forceMessageBottom:false
  };
  const isAdmin = () => state.user?.role === 'admin';
  const contactFor = c => state.contacts.find(x => x.id === c?.contactId);
  const channelFor = c => state.channels.find(x => x.id === c?.channelId);
  const userFor = id => state.users.find(x => x.id === id) || (state.user?.id === id ? state.user : null);
  const conversationForContact = id => state.conversations.find(c => c.contactId === id);
  const activeConversation = () => state.conversations.find(c => c.id === state.activeConversation);
  const connected = channel => channel?.status === 'connected' || (channel?.configured === true && !channel?.status);
  const channelStatus = channel => channel?.status || (channel?.configured ? 'connected' : 'disconnected');
  const waiting = conversation => conversation.lastMessage?.direction === 'in';
  const unread = () => state.conversations.reduce((n,c) => n + (Number(c.unreadCount) || 0), 0);
  const empty = text => `<div class="empty-block">${esc(text)}</div>`;

  class ApiError extends Error {
    constructor(message, status = 0, code = '') { super(message); this.status = status; this.code = code; }
  }
  async function api(url, options = {}) {
    let response;
    try {
      response = await fetch(url, {
        method:options.method || 'GET', credentials:'same-origin', cache:'no-store',
        headers:{Accept:'application/json', ...(options.body !== undefined ? {'Content-Type':'application/json'} : {})},
        ...(options.body !== undefined ? {body:JSON.stringify(options.body)} : {})
      });
    } catch (_) { throw new ApiError('Não foi possível conectar ao servidor. Verifique sua conexão e tente novamente.', 0, 'NETWORK'); }
    let data;
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      throw new ApiError('Este endereço não disponibiliza o servidor do CRM. Abra a URL do servidor da aplicação; o GitHub Pages hospeda somente os arquivos da interface.', response.status, 'NO_BACKEND');
    }
    try { data = await response.json(); }
    catch (_) { throw new ApiError('O servidor respondeu em um formato inválido.', response.status, 'INVALID_RESPONSE'); }
    if (!response.ok) throw new ApiError(data?.error?.message || 'A operação não foi concluída. Tente novamente.', response.status, data?.error?.code || '');
    return data;
  }

  let toastTimer;
  function toast(message) {
    $('toast').querySelector('span').textContent = message;
    $('toast').classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $('toast').classList.remove('show'), 4000);
  }
  function showError(error, form) {
    if (error.status === 401) { endSession('Sua sessão expirou. Entre novamente.'); return; }
    const target = form?.querySelector('.form-error');
    if (target) target.textContent = error.message;
    else { state.syncError = error.message; renderShell(); }
  }
  function endSession(message = '') {
    state.epoch += 1;
    closeModal();
    state.user = null;
    for (const key of ['users','channels','contacts','conversations','tasks','activity']) state[key] = [];
    state.messages.clear(); state.drafts.clear(); state.noteDrafts.clear(); state.requests.clear();
    state.sending.clear(); state.reading.clear();
    state.activeConversation = null; state.syncError = ''; state.lastSync = null;
    $('app').hidden = true; $('authRoot').hidden = false;
    for (const id of ['view','nav','bn','nums','menu','meBtn']) $(id).innerHTML='';
    $('accountLabel').textContent='';
    renderLogin(message);
  }
  function renderLogin(message = '', unavailable = state.backendUnavailable) {
    $('authRoot').innerHTML = `<div class="card auth-card"><div class="brand"><span><b>baze</b>pay</span></div><h1>Acesse seu CRM</h1><p>Entre com o acesso criado pelo administrador da sua operação.</p>
      ${unavailable ? `<div class="notice warn login-status">Este endereço precisa do servidor do CRM. O GitHub Pages não executa login, banco de dados nem a conexão com o WhatsApp. Abra a URL do servidor publicada para sua operação.</div>` : ''}
      <form id="loginForm" class="form-grid"><label class="field">E-mail<input name="email" type="email" autocomplete="username" required maxlength="254"></label><label class="field">Senha<input name="password" type="password" autocomplete="current-password" required></label><div class="form-error" role="alert">${esc(message)}</div><button class="btn pri" type="submit">Entrar</button></form>
      <div class="actions" style="margin-top:16px"><button class="btn" data-action="check-server">Verificar servidor</button></div></div>`;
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
    if (!data?.user || !['users','channels','contacts','conversations','tasks','activity'].every(key => Array.isArray(data[key]))) {
      throw new ApiError('O servidor não retornou os dados esperados do CRM.', 0, 'INVALID_RESPONSE');
    }
    if (data.user.active === false) throw new ApiError('Seu acesso está pausado. Fale com o administrador.', 401, 'INACTIVE');
    state.user = data.user;
    for (const key of ['users','channels','contacts','conversations','tasks','activity']) state[key] = data[key];
    if (state.activeConversation && !activeConversation()) { state.activeConversation = null; state.showInfo = false; }
    if (state.channelFilter !== 'all' && !state.channels.some(c => c.id === state.channelFilter)) state.channelFilter = 'all';
    state.lastSync = new Date(); state.syncError = '';
  }
  async function refresh({quiet = false} = {}) {
    if (!state.user || state.refreshing) return;
    state.refreshing = true;
    const epoch=state.epoch;
    try {
      const result=await api('/api/bootstrap');
      if(epoch!==state.epoch || !state.user) return;
      setBootstrap(result);
      if (state.view === 'inbox' && state.activeConversation) await loadMessages(state.activeConversation, {quiet:true});
      renderShell();
      if (!state.modal) renderView();
    } catch (error) {
      if(epoch!==state.epoch) return;
      if (error.status === 401) endSession('Sua sessão expirou. Entre novamente.');
      else { state.syncError = error.message; renderShell(); if (!quiet && !state.modal) renderView(); }
    } finally { state.refreshing = false; }
  }
  async function startSession(user) {
    state.epoch += 1;
    const epoch=state.epoch;
    state.user = user;
    const data = await api('/api/bootstrap');
    if(epoch!==state.epoch) return;
    setBootstrap(data);
    $('authRoot').hidden = true; $('app').hidden = false;
    renderShell(); renderView();
  }
  async function checkSession() {
    try {
      const result = await api('/api/session');
      if (!result || !Object.prototype.hasOwnProperty.call(result,'user')) throw new ApiError('Servidor do CRM indisponível neste endereço.',0,'NO_BACKEND');
      state.backendUnavailable = false;
      if (result.user) await startSession(result.user); else endSession();
    } catch (error) {
      state.backendUnavailable = error.code === 'NO_BACKEND';
      endSession(error.message);
    }
  }

  function renderShell() {
    if (!state.user) return;
    const u = unread();
    const nav = cls => views.map(([key,label]) => `<button class="${cls} ${state.view === key ? 'on' : ''}" data-view="${key}">${svg(key)}<span>${label}</span>${key === 'inbox' && u ? `<span class="ct">${u}</span>` : ''}</button>`).join('');
    $('nav').innerHTML = nav('nv'); $('bn').innerHTML = nav(''); $('bn').style.setProperty('--n', views.length);
    $('nums').innerHTML = state.channels.map(c => `<button class="numrow" data-channel="${esc(c.id)}">${avatar(c.name,'s')}<span class="t"><b>${esc(c.name)}</b><span>${esc(c.displayPhone || 'Número não informado')}</span></span><span class="pill ${connected(c) ? 'good' : 'warn'}">${connected(c) ? 'Conectado' : 'Pendente'}</span></button>`).join('') || '<div class="no-channel">Nenhum número vinculado</div>';
    $('meBtn').innerHTML = `${avatar(state.user.name,'s')}<span class="t"><b>${esc(state.user.name)}</b><span>${isAdmin() ? 'Administrador' : 'Gerente'}</span></span>`;
    $('menu').innerHTML = `<div class="hd">${esc(state.user.email)}</div><button data-action="password">Alterar senha</button><button data-action="logout">Sair da conta</button>`;
    $('accountLabel').textContent = state.user.name;
    const title = views.find(v => v[0] === state.view)?.[1] || 'Painel';
    $('title').textContent = title;
    $('sub').textContent = {dash:'Dados reais da sua operação',inbox:'Atendimento e histórico de conversas',funil:'Acompanhe a etapa de cada contato',agenda:'Tarefas e compromissos da equipe',equipe:isAdmin() ? 'Gerentes e conexões WhatsApp' : 'Sua conexão WhatsApp'}[state.view];
    const indicator = $('connection');
    indicator.className = `connection ${state.syncError ? 'error' : 'ok'}`;
    indicator.textContent = state.syncError ? 'Sem atualização' : state.lastSync ? `Atualizado às ${time(state.lastSync.toISOString())}` : 'Carregando';
    $('syncBanner').hidden = !state.syncError; $('syncError').textContent = state.syncError;
  }
  function renderView() {
    if (!state.user) return;
    const focused = document.activeElement;
    const focusId = focused?.id && $('view').contains(focused) ? focused.id : null;
    const selection = focusId && typeof focused.selectionStart === 'number' ? [focused.selectionStart,focused.selectionEnd] : null;
    const oldScroll = $('view').scrollTop;
    const oldMessages = $('msgs');
    const messageScroll = oldMessages ? {top:oldMessages.scrollTop, atBottom:oldMessages.scrollHeight-oldMessages.scrollTop-oldMessages.clientHeight < 70} : null;
    const v = $('view');
    v.className = 'view' + (['inbox','funil'].includes(state.view) ? ' flush' : '');
    ({dash:renderDashboard,inbox:renderInbox,funil:renderFunnel,agenda:renderAgenda,equipe:renderTeam})[state.view](v);
    v.scrollTop = oldScroll;
    const msgs = $('msgs');
    if (msgs) msgs.scrollTop = !state.forceMessageBottom && messageScroll && !messageScroll.atBottom ? messageScroll.top : msgs.scrollHeight;
    state.forceMessageBottom=false;
    if (focusId && $(focusId)) {
      $(focusId).focus({preventScroll:true});
      if (selection && typeof $(focusId).setSelectionRange === 'function') $(focusId).setSelectionRange(...selection);
    }
  }
  function renderDashboard(v) {
    const active = state.contacts.filter(c => c.stage === 'ativo').length;
    const awaiting = state.conversations.filter(waiting).length;
    const pendingTasks = state.tasks.filter(t => !t.completedAt);
    const pendingChannels = state.channels.filter(c => !connected(c));
    const kpi = (label,value,icon,foot,hero=false) => `<div class="card kpi ${hero ? 'hero' : ''}"><div class="lb">${label}${svg(icon)}</div><div class="num ${typeof value === 'string' ? 'metric-text' : ''}">${value}</div><div class="metric-foot">${foot}</div></div>`;
    v.innerHTML = `<div class="hello"><div><h2>Olá, ${esc(state.user.name.split(' ')[0])}</h2><p>${unread()} mensagens não lidas · ${pendingTasks.length} tarefas pendentes</p></div><button class="btn pri" data-action="new-contact">Novo contato</button></div>
      ${pendingChannels.length ? `<div class="notice warn" style="margin-bottom:16px">${pendingChannels.length} ${pendingChannels.length === 1 ? 'número precisa' : 'números precisam'} de conexão com o WhatsApp. <button data-view="equipe" style="text-decoration:underline">Abrir conexões</button></div>` : ''}
      <div class="kpis">${kpi('Contatos',state.contacts.length,'users','Contatos disponíveis no seu acesso',true)}${kpi('Sellers ativos',active,'target','Contatos na etapa Seller ativo')}${kpi('Aguardando resposta',awaiting,'inbox','Conversas com última mensagem recebida')}${kpi('TPV processado','Sem integração','money','A fonte financeira ainda não está conectada')}</div>
      <div class="g2"><div class="card"><div class="hd"><h2>Funil de contatos</h2><button class="btn" data-view="funil">Abrir funil</button></div><div class="fun">${stages.map(s => {const count=state.contacts.filter(c => c.stage===s[0]).length;return `<div class="sw"><span>${esc(s[1])}</span><b>${count}</b></div>`;}).join('')}</div></div>
      <div class="card"><div class="hd"><h2>Atividade recente</h2></div><div class="feed">${renderActivity()}</div></div></div>
      <div class="card"><div class="hd"><div><h2>Próximas tarefas</h2><p>Horários apresentados no seu fuso local</p></div><button class="btn" data-view="agenda">Abrir agenda</button></div>${pendingTasks.length ? `<div class="task-list">${pendingTasks.slice().sort((a,b)=>Date.parse(a.dueAt)-Date.parse(b.dueAt)).slice(0,5).map(renderTask).join('')}</div>` : empty('Nenhuma tarefa pendente.')}</div>`;
  }
  function renderActivity() {
    return state.activity.slice().sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt)).slice(0,10).map(a => `<div class="fe">${avatar(userFor(a.actorId)?.name || 'Operação','s')}<div><p>${esc(a.description)}</p><small>${dateTime(a.createdAt)}</small></div></div>`).join('') || empty('Nenhuma atividade registrada.');
  }
  function filteredConversations() {
    let result = state.conversations;
    if (state.channelFilter !== 'all') result = result.filter(c => c.channelId === state.channelFilter);
    if (state.filter === 'unread') result = result.filter(c => c.unreadCount > 0);
    if (state.filter === 'waiting') result = result.filter(waiting);
    if (state.query.trim()) {
      const q = state.query.trim().toLocaleLowerCase('pt-BR');
      result = result.filter(c => {const contact=contactFor(c);return [contact?.name,contact?.phone,contact?.niche].join(' ').toLocaleLowerCase('pt-BR').includes(q);});
    }
    return result.slice().sort((a,b)=>(Date.parse(b.lastMessageAt)||0)-(Date.parse(a.lastMessageAt)||0));
  }
  function renderInbox(v) {
    const selected = activeConversation();
    v.innerHTML = `<div class="ib ${selected ? 'open' : ''} ${state.showInfo ? 'info' : 'noinfo'}" id="ib"><div class="lst"><div class="lh"><div class="actions" style="justify-content:space-between"><h2>Conversas</h2><button class="btn" data-action="new-contact">Novo contato</button></div><label class="srch">${svg('search')}<input id="conversationSearch" placeholder="Buscar nome, nicho ou telefone" value="${esc(state.query)}" aria-label="Buscar conversas" autocomplete="off"></label><div class="tabs"><button class="tab all ${state.channelFilter==='all'?'on':''}" data-channel-filter="all">Todos os números</button>${state.channels.map(c=>`<button class="tab all ${state.channelFilter===c.id?'on':''}" data-channel-filter="${esc(c.id)}">${esc(c.name)}</button>`).join('')}</div><div class="flt">${[['all','Todas'],['unread','Não lidas'],['waiting','Aguardando']].map(([id,label])=>`<button class="${state.filter===id?'on':''}" data-filter="${id}">${label}</button>`).join('')}</div></div><div class="cl" id="conversationList">${renderConversationList()}</div></div><div class="cv" id="cv">${renderConversation(selected)}</div><aside class="det" id="det">${selected ? renderDetails(selected) : ''}</aside></div>`;
  }
  function renderConversationList() {
    const result = filteredConversations();
    return result.length ? result.map(c => {
      const contact=contactFor(c); const st=stage(contact?.stage); const m=c.lastMessage; const channel=channelFor(c);
      const preview = m ? (m.direction==='out'?'Você: ':'') + (m.type==='unsupported' ? 'Tipo de mensagem não suportado' : m.text || 'Mensagem sem texto') : 'Nenhuma mensagem';
      return `<button class="ci ${state.activeConversation===c.id?'on':''}" data-conversation="${esc(c.id)}">${avatar(contact?.name)}<span class="t"><span class="r1"><b>${esc(contact?.name || 'Contato sem nome')}</b><small>${time(c.lastMessageAt)}</small></span><span class="r2"><span>${esc(preview)}</span>${c.unreadCount>0?`<em>${c.unreadCount}</em>`:''}</span><span class="r3"><span class="chip" style="--c:${st[2]}"><i></i>${st[1]}</span><span class="via">${esc(channel?.name || 'Sem canal')}</span></span></span></button>`;
    }).join('') : '<div class="list-empty"><span>Nenhuma conversa neste filtro.</span><button class="btn" data-action="new-contact">Cadastrar contato</button></div>';
  }
  function renderMessage(m) {
    const system=m.direction==='system';
    const label=statusLabels[m.status] || 'Status não informado';
    return `<div class="m ${m.direction==='out'?'o':''} ${system?'system-note':''}">${system?'<small>Anotação / histórico interno</small>':''}${m.type==='unsupported'?'Mensagem recebida em formato ainda não suportado.':esc(m.text)}<div class="mt">${dateTime(m.createdAt)}</div>${m.direction==='out'?`<div class="message-status ${m.status==='failed'?'failed':''}">${esc(label)}${m.error?` · ${esc(typeof m.error==='string'?m.error:m.error.message || 'Falha no provedor')}`:''}</div>`:''}</div>`;
  }
  function renderConversation(c) {
    if (!c) return `<div class="empty"><div>${svg('inbox')}<p>Escolha uma conversa para começar.</p></div></div>`;
    const contact=contactFor(c); const channel=channelFor(c); const cache=state.messages.get(c.id);
    const disabled=!connected(channel) || state.sending.has(c.id);
    return `<div class="ch"><button class="ibtn back" data-action="back" aria-label="Voltar">${svg('back')}</button>${avatar(contact?.name)}<div class="t"><b>${esc(contact?.name || 'Contato sem nome')}</b><span>${esc(contact?.phone || '')} · ${esc(channel?.name || 'Sem canal')}</span></div><div class="chat-tools"><button class="ibtn" data-action="details" aria-label="Dados e ações do contato">${svg('info')}</button></div></div>
      <div class="msgs" id="msgs">${cache?.hasMore?'<button class="btn messages-more" data-action="older">Carregar mensagens anteriores</button>':''}${cache ? cache.messages.map(renderMessage).join('') || '<div class="empty-block">Nenhuma mensagem nesta conversa.</div>' : '<div class="loading">Carregando mensagens…</div>'}${cache?.error?`<div class="notice error conversation-error">${esc(cache.error)} <button class="btn" data-action="reload-messages">Tentar novamente</button></div>`:''}</div>
      ${!connected(channel)?'<div class="composer-notice">WhatsApp desconectado. Abra Equipe para vincular este número pelo QR Code.</div>':''}
      <form class="cmp" id="messageForm" data-conversation-id="${esc(c.id)}"><div class="box"><textarea id="messageText" rows="1" name="text" placeholder="Escreva uma mensagem" aria-label="Mensagem" maxlength="10000" ${disabled?'disabled':''}>${esc(state.drafts.get(c.id) || '')}</textarea></div><button class="send" type="submit" aria-label="Enviar mensagem" ${disabled?'disabled':''}>${svg('send')}</button></form>`;
  }
  function renderDetails(c) {
    const contact=contactFor(c); if (!contact) return empty('Contato indisponível.');
    const st=stage(contact.stage); const assignee=userFor(c.assigneeId);
    return `<div class="dh">${avatar(contact.name,'l')}<b>${esc(contact.name)}</b><span>${esc(contact.phone)}</span><span class="chip" style="--c:${st[2]}"><i></i>${st[1]}</span></div><div class="blk"><h3>Negócio</h3><dl class="kv"><dt>Volume mensal declarado</dt><dd>${money(contact.monthlyVolumeCents)}</dd><dt>Nicho</dt><dd>${esc(contact.niche || 'Não informado')}</dd><dt>Origem</dt><dd>${esc(contact.source || 'Não informada')}</dd><dt>Responsável</dt><dd>${esc(assignee?.name || 'Não atribuído')}</dd><dt>Cadastro</dt><dd>${date(contact.createdAt)}</dd></dl><div class="tags">${(contact.tags || []).map(t=>`<span class="chip">${esc(t)}</span>`).join('')}</div><div class="info-actions"><button class="btn" data-edit-contact="${esc(contact.id)}">Editar contato e etapa</button>${isAdmin()?`<button class="btn" data-transfer="${esc(c.id)}">Transferir atendimento</button>`:''}</div></div><div class="blk"><h3>Anotação interna</h3><form class="form-grid" id="noteForm" data-conversation-id="${esc(c.id)}"><label class="field"><span>Visível somente à equipe autorizada</span><textarea id="noteText" name="text" maxlength="10000" required placeholder="Escreva uma anotação">${esc(state.noteDrafts.get(c.id) || '')}</textarea></label><div class="form-error" role="alert"></div><button class="btn" type="submit">Salvar anotação</button></form></div>`;
  }
  async function loadMessages(id, {quiet=false, older=false} = {}) {
    const epoch=state.epoch;
    const cache=state.messages.get(id);
    const query=older && cache?.nextBefore ? `?before=${encodeURIComponent(cache.nextBefore)}` : '';
    try {
      const result=await api(`/api/conversations/${path(id)}/messages${query}`);
      if (!Array.isArray(result.messages)) throw new ApiError('Não foi possível interpretar o histórico da conversa.');
      if (!state.user || epoch!==state.epoch) return;
      const current=state.messages.get(id);
      const merged=new Map((current?.messages || []).map(m=>[m.id,m]));
      result.messages.forEach(m=>merged.set(m.id,m));
      state.messages.set(id, {messages:[...merged.values()].sort((a,b)=>Date.parse(a.createdAt)-Date.parse(b.createdAt)),hasMore:older || !current?.loadedOlder ? Boolean(result.hasMore) : current.hasMore,nextBefore:older || !current?.loadedOlder ? result.nextBefore : current.nextBefore,loadedOlder:older || current?.loadedOlder || false,error:''});
      if (!quiet && state.view==='inbox' && state.activeConversation===id) renderView();
      if (state.view==='inbox' && state.activeConversation===id && !document.hidden) await markRead(id);
    } catch (error) {
      if(epoch!==state.epoch) return;
      if (error.status===401) { endSession('Sua sessão expirou. Entre novamente.'); return; }
      const old=state.messages.get(id) || {messages:[],hasMore:false};
      state.messages.set(id,{...old,error:error.message});
      if (!quiet && state.view==='inbox' && state.activeConversation===id) renderView();
      if (quiet) throw error;
    }
  }
  async function markRead(id) {
    const c=state.conversations.find(x=>x.id===id);
    if (!c?.unreadCount || state.reading.has(id)) return;
    state.reading.add(id);
    try { await api(`/api/conversations/${path(id)}/read`,{method:'POST',body:{}}); c.unreadCount=0; renderShell(); if ($('conversationList')) $('conversationList').innerHTML=renderConversationList(); }
    finally { state.reading.delete(id); }
  }
  async function selectConversation(id) {
    state.activeConversation=id; state.view='inbox'; state.showInfo=false;
    state.forceMessageBottom=true;
    renderShell(); renderView();
    await loadMessages(id);
  }
  function renderFunnel(v) {
    v.innerHTML=`<div class="section-actions" style="padding:20px 24px 0"><div><h2>${state.contacts.length} contatos no funil</h2><p>Toque em um contato para editar sua etapa.</p></div><button class="btn pri" data-action="new-contact">Novo contato</button></div><div class="kb">${stages.map(s=>{const contacts=state.contacts.filter(c=>c.stage===s[0]);return `<section class="kc" style="--c:${s[2]}"><div class="kch"><div class="r"><h3><i></i>${s[1]}</h3><span class="n">${contacts.length}</span></div></div><div class="kl">${contacts.map(c=>{const conv=conversationForContact(c.id);return `<button class="kd" data-edit-contact="${esc(c.id)}"><span class="r">${avatar(c.name,'s')}<span class="t"><b>${esc(c.name)}</b><span>${esc(c.niche || c.phone)}</span></span></span><div class="val">${money(c.monthlyVolumeCents)}<small>volume mensal declarado</small></div><span class="ft"><span class="g">${esc(userFor(conv?.assigneeId)?.name || 'Não atribuído')}</span><span>${esc(c.source || '')}</span></span></button>`;}).join('') || empty('Nenhum contato nesta etapa.')}</div></section>`;}).join('')}</div>`;
  }
  function renderTask(t) {
    const overdue=!t.completedAt && Date.parse(t.dueAt)<Date.now();
    return `<div class="card task-row ${t.completedAt?'done':''} ${overdue?'overdue':''}"><div class="task-body"><b>${esc(t.title)}</b><small>${dateTime(t.dueAt)} · ${esc(userFor(t.managerId)?.name || 'Responsável indisponível')}${overdue?' · Atrasada':''}</small></div><button class="btn ${t.completedAt?'':'pri'}" data-task="${esc(t.id)}" data-completed="${t.completedAt?'false':'true'}">${t.completedAt?'Reabrir':'Concluir'}</button></div>`;
  }
  function renderAgenda(v) {
    const tasks=state.tasks.slice().sort((a,b)=>Boolean(a.completedAt)-Boolean(b.completedAt) || Date.parse(a.dueAt)-Date.parse(b.dueAt));
    v.innerHTML=`<div class="section-actions"><div><h2>Agenda da operação</h2><p>Fuso: ${esc(Intl.DateTimeFormat().resolvedOptions().timeZone)} · ${tasks.filter(t=>!t.completedAt).length} pendentes</p></div><button class="btn pri" data-action="new-task">Nova tarefa</button></div><div class="task-list">${tasks.length?tasks.map(renderTask).join(''):empty('Nenhuma tarefa criada. Cadastre a primeira tarefa da equipe.')}</div>`;
  }
  function renderTeam(v) {
    const users=isAdmin()?state.users:state.users.filter(u=>u.id===state.user.id);
    v.innerHTML=`<div class="section-actions"><div><h2>Conexões WhatsApp</h2><p>Cada número é vinculado ao responsável pela operação.</p></div>${isAdmin()?'<button class="btn pri" data-action="new-channel">Adicionar número</button>':''}</div><div class="notice" style="margin-bottom:16px">Para conectar, abra o WhatsApp no celular em <strong>Dispositivos conectados → Conectar dispositivo</strong> e escaneie o QR Code. A sessão fica vinculada ao servidor do CRM.</div><div class="tm">${state.channels.map(c=>`<div class="card tc"><div class="top">${avatar(c.name)}<div class="t"><b>${esc(c.name)}</b><span>${esc(c.displayPhone || 'Número não informado')}</span></div><span class="pill ${connected(c)?'good':'warn'}">${esc(connectionLabels[channelStatus(c)] || 'Pendente')}</span></div><div class="sw"><span>Gerente</span><b>${esc(userFor(c.managerId)?.name || 'Não atribuído')}</b></div><div class="acts"><button class="btn ${connected(c)?'':'pri'}" data-connect="${esc(c.id)}">${connected(c)?'Ver conexão':'Conectar WhatsApp'}</button>${connected(c)?`<button class="btn" data-disconnect="${esc(c.id)}">Desconectar</button>`:''}</div></div>`).join('') || empty(isAdmin()?'Adicione um número e vincule-o a um gerente.':'Nenhum número atribuído. Peça ao administrador para cadastrar seu canal.')}</div>
      <div class="section-actions team-section"><div><h2>${isAdmin()?'Equipe e acessos':'Minha conta'}</h2><p>${isAdmin()?'As permissões são aplicadas pelo servidor.':'Seu acesso é definido pelo administrador.'}</p></div>${isAdmin()?'<button class="btn pri" data-action="new-user">Criar gerente</button>':''}</div><div class="tm">${users.map(u=>{const assigned=state.conversations.filter(c=>c.assigneeId===u.id);return `<div class="card tc"><div class="top">${avatar(u.name)}<div class="t"><b>${esc(u.name)}</b><span>${esc(u.email)}</span></div><span class="pill ${u.active?'good':'warn'}">${u.active?'Ativo':'Pausado'}</span></div><div class="sw"><span>Papel</span><b>${u.role==='admin'?'Administrador':'Gerente'}</b></div><div class="sw"><span>Conversas atribuídas</span><b>${assigned.length}</b></div>${isAdmin() && u.id!==state.user.id?`<div class="acts"><button class="btn" data-user="${esc(u.id)}" data-active="${u.active?'false':'true'}">${u.active?'Pausar acesso':'Ativar acesso'}</button></div>`:''}</div>`;}).join('')}</div>`;
  }

  function closeModal() {
    clearTimeout(state.qrTimer); state.qrTimer=null; state.modal=null;
    $('scrim').classList.remove('open'); $('sheet').innerHTML='';
    state.modalReturnFocus?.focus?.({preventScroll:true}); state.modalReturnFocus=null;
  }
  function openModal(kind,title,html) {
    clearTimeout(state.qrTimer); state.qrTimer=null;
    state.modalReturnFocus=document.activeElement;
    state.modal={kind};
    $('sheet').innerHTML=`<div class="sheet-header"><h2>${esc(title)}</h2><button class="ibtn" data-action="close-modal" aria-label="Fechar">✕</button></div>${html}`;
    $('scrim').classList.add('open');
    $('sheet').querySelector('input,select,textarea,button')?.focus();
  }
  const formError = '<div class="form-error" role="alert"></div>';
  const userOptions = selected => state.users.filter(u=>u.active).map(u=>`<option value="${esc(u.id)}" ${u.id===selected?'selected':''}>${esc(u.name)}${u.role==='admin'?' · Admin':''}</option>`).join('');
  const activeManagers = () => state.users.filter(u=>u.active && u.role==='manager');
  const managerOptions = selected => `<option value="">Selecione um gerente</option>${activeManagers().map(u=>`<option value="${esc(u.id)}" ${u.id===selected?'selected':''}>${esc(u.name)}</option>`).join('')}`;
  function newContactModal() {
    openModal('contact-new','Novo contato',`<form id="contactNewForm" class="form-grid"><label class="field">Nome<input name="name" required maxlength="150" autocomplete="name"></label><label class="field">Telefone com DDI<input name="phone" type="tel" placeholder="+55 11 99999-9999" autocomplete="tel" required maxlength="40"></label><label class="field">Número de atendimento<select name="channelId" required><option value="">Selecione</option>${state.channels.map(c=>`<option value="${esc(c.id)}">${esc(c.name)} · ${esc(c.displayPhone || 'Sem número informado')}</option>`).join('')}</select></label><label class="field">Nicho<input name="niche" maxlength="150"></label><label class="field">Origem<input name="source" maxlength="150" placeholder="Ex.: indicação"></label>${!state.channels.length?'<div class="notice warn">Cadastre primeiro um número em Equipe.</div>':''}${formError}<button class="btn pri" type="submit" ${!state.channels.length?'disabled':''}>Criar contato</button></form>`);
  }
  function editContactModal(id) {
    const c=state.contacts.find(x=>x.id===id); if (!c) return;
    const conv=conversationForContact(id);
    openModal('contact-edit','Editar contato',`<form id="contactEditForm" class="form-grid" data-id="${esc(id)}"><label class="field">Nome<input name="name" required maxlength="150" value="${esc(c.name)}"></label><label class="field">Etapa<select name="stage">${stages.map(s=>`<option value="${s[0]}" ${s[0]===c.stage?'selected':''}>${s[1]}</option>`).join('')}</select></label><label class="field">Nicho<input name="niche" maxlength="150" value="${esc(c.niche)}"></label><label class="field">Origem<input name="source" maxlength="150" value="${esc(c.source)}"></label><label class="field">Volume mensal declarado (R$)<input name="monthlyVolume" type="number" step="0.01" min="0" value="${Number.isSafeInteger(c.monthlyVolumeCents)?c.monthlyVolumeCents/100:''}" placeholder="Não informado"><small>Valor declarado pelo contato; não representa TPV processado.</small></label><label class="field">Etiquetas<input name="tags" value="${esc((c.tags || []).join(', '))}" maxlength="1000"><small>Separe por vírgulas.</small></label>${formError}<button class="btn pri" type="submit">Salvar alterações</button>${conv?`<button class="btn" type="button" data-open-conversation="${esc(conv.id)}">Abrir conversa</button>`:''}</form>`);
  }
  function transferModal(id) {
    const c=state.conversations.find(x=>x.id===id); if (!c || !isAdmin()) return;
    if(!activeManagers().length) {
      openModal('transfer','Transferir atendimento','<div class="notice warn">Crie ou ative um gerente antes de transferir o atendimento.</div><button class="btn pri" style="margin-top:16px" data-action="new-user">Criar gerente</button>');
      return;
    }
    openModal('transfer','Transferir atendimento',`<p style="margin-top:12px">O novo responsável terá acesso a esta conversa conforme as permissões do servidor.</p><form class="form-grid" id="transferForm" data-id="${esc(id)}"><label class="field">Responsável<select name="assigneeId" required>${managerOptions(c.assigneeId)}</select></label>${formError}<button class="btn pri" type="submit">Transferir</button></form>`);
  }
  function newTaskModal() {
    openModal('task','Nova tarefa',`<form class="form-grid" id="taskForm"><label class="field">Título<input name="title" required maxlength="300"></label><label class="field">Responsável${isAdmin()?`<select name="managerId" required>${userOptions(state.user.id)}</select>`:`<input value="${esc(state.user.name)}" readonly>`}</label><label class="field">Data e horário local<input name="dueAt" type="datetime-local" required><small>${esc(Intl.DateTimeFormat().resolvedOptions().timeZone)}</small></label>${formError}<button class="btn pri" type="submit">Criar tarefa</button></form>`);
  }
  function newUserModal() {
    if (!isAdmin()) return;
    openModal('user','Criar gerente',`<form class="form-grid" id="userForm"><label class="field">Nome<input name="name" required maxlength="150" autocomplete="off"></label><label class="field">E-mail<input name="email" type="email" required maxlength="254" autocomplete="off"></label><label class="field">Senha inicial<input name="password" type="password" required minlength="12" autocomplete="new-password"><small>Use pelo menos 12 caracteres. O gerente pode alterar a senha após entrar.</small></label>${formError}<button class="btn pri" type="submit">Criar acesso</button></form>`);
  }
  function newChannelModal() {
    if (!isAdmin()) return;
    if(!activeManagers().length) {
      openModal('channel','Adicionar número WhatsApp','<div class="notice warn">Crie ou ative um gerente antes de cadastrar um número WhatsApp.</div><button class="btn pri" style="margin-top:16px" data-action="new-user">Criar gerente</button>');
      return;
    }
    openModal('channel','Adicionar número WhatsApp',`<form class="form-grid" id="channelForm"><label class="field">Nome do canal<input name="name" required maxlength="150" placeholder="Ex.: Atendimento comercial"></label><label class="field">Telefone para identificação (opcional)<input name="displayPhone" type="tel" maxlength="40" placeholder="+55 11 99999-9999"></label><label class="field">Gerente responsável<select name="managerId" required>${managerOptions('')}</select></label><div class="notice">Depois de cadastrar, clique em Conectar WhatsApp e escaneie o QR Code pelo celular.</div>${formError}<button class="btn pri" type="submit">Cadastrar número</button></form>`);
  }
  function passwordModal() {
    openModal('password','Alterar senha',`<form class="form-grid" id="passwordForm"><label class="field">Senha atual<input name="currentPassword" type="password" autocomplete="current-password" required></label><label class="field">Nova senha<input name="newPassword" type="password" autocomplete="new-password" required minlength="12"><small>Pelo menos 12 caracteres.</small></label>${formError}<button class="btn pri" type="submit">Alterar senha</button></form>`);
  }
  async function connectModal(id) {
    const channel=state.channels.find(c=>c.id===id); if (!channel) return;
    openModal('qr',`WhatsApp · ${channel.name}`,`<div id="qrContent" class="loading">Consultando conexão…</div><div class="notice">No celular: <strong>WhatsApp → Dispositivos conectados → Conectar dispositivo</strong>. Escaneie o QR exibido aqui. Mantenha esta janela aberta até a confirmação.</div><div class="form-error" id="qrError" role="alert"></div>`);
    state.modal.channelId=id;
    try {
      if (!connected(channel)) await api(`/api/channels/${path(id)}/connect`,{method:'POST',body:{}});
      await pollQr(id);
    } catch (error) {
      if (state.modal?.kind==='qr' && state.modal.channelId===id) { $('qrError').textContent=error.message; $('qrContent').innerHTML='<button class="btn pri" data-action="qr-retry">Tentar conectar novamente</button>'; }
    }
  }
  async function pollQr(id) {
    if (state.modal?.kind!=='qr' || state.modal.channelId!==id || state.qrBusy===id) return;
    state.qrBusy=id;
    try {
      const result=await api(`/api/channels/${path(id)}/status`);
      if (state.modal?.kind!=='qr' || state.modal.channelId!==id) return;
      const c=state.channels.find(x=>x.id===id);
      if(c) { c.status=result.status; c.configured=result.status==='connected'; if(result.displayPhone) c.displayPhone=result.displayPhone; }
      renderShell();
      $('qrError').textContent=result.error || '';
      if (result.status==='connected') { $('qrContent').innerHTML='<div class="notice" style="color:var(--mint)">WhatsApp conectado. As novas mensagens deste número aparecerão no CRM.</div>'; }
      else if (result.status==='qr' && typeof result.qrDataUrl==='string' && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(result.qrDataUrl)) { $('qrContent').innerHTML=`<img src="${result.qrDataUrl}" alt="QR Code para conectar seu WhatsApp" style="display:block;width:min(100%,290px);height:auto;background:#fff;padding:12px;border-radius:12px;margin:auto">`; }
      else if (result.status==='error' || result.status==='disconnected') { $('qrContent').innerHTML=`<div class="notice warn">${result.status==='error'?'Não foi possível conectar.':'WhatsApp desconectado.'}</div><button class="btn pri" style="margin-top:12px" data-action="qr-retry">Tentar conectar novamente</button>`; }
      else { $('qrContent').innerHTML='<div class="loading">Preparando conexão e QR Code…</div>'; }
      if (!['connected','error','disconnected'].includes(result.status)) state.qrTimer=setTimeout(()=>pollQr(id),2000);
      if (result.status==='connected') await refresh({quiet:true});
    } catch (error) {
      if (error.status===401) { endSession('Sua sessão expirou. Entre novamente.'); return; }
      if (state.modal?.kind==='qr' && state.modal.channelId===id) { $('qrError').textContent=error.message; state.qrTimer=setTimeout(()=>pollQr(id),2000); }
    } finally { if(state.qrBusy===id) state.qrBusy=null; }
  }

  async function runForm(form, operation) {
    if (form.dataset.busy==='true') return;
    form.dataset.busy='true';
    const buttons=[...form.querySelectorAll('button')]; buttons.forEach(b=>b.disabled=true);
    const error=form.querySelector('.form-error'); if(error) error.textContent='';
    try { await operation(); }
    catch(e) { showError(e,form); }
    finally { form.dataset.busy='false'; buttons.forEach(b=>b.disabled=false); }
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
    const values=new FormData(form);
    const value=name=>String(values.get(name) || '').trim();
    runForm(form,async()=>{
      if(form.id==='setupForm') {
        await submitSetup(form,values);
      } else if(form.id==='loginForm') {
        const result=await api('/api/auth/login',{method:'POST',body:{email:value('email'),password:String(values.get('password') || '')}});
        if(!result.user) throw new ApiError('O servidor não confirmou sua sessão.');
        form.reset(); await startSession(result.user);
      } else if(form.id==='contactNewForm') {
        const result=await api('/api/contacts',{method:'POST',body:{name:value('name'),phone:value('phone'),channelId:value('channelId'),niche:value('niche'),source:value('source') || 'Manual'}});
        closeModal(); await refresh();
        if(result.conversation?.id) await selectConversation(result.conversation.id);
        toast('Contato criado.');
      } else if(form.id==='contactEditForm') {
        const raw=value('monthlyVolume'); const cents=raw===''?null:Math.round(Number(raw)*100);
        if(cents!==null && (!Number.isSafeInteger(cents) || cents<0)) throw new ApiError('Informe um volume mensal válido.');
        await api(`/api/contacts/${path(form.dataset.id)}`,{method:'PATCH',body:{name:value('name'),niche:value('niche'),source:value('source') || 'Manual',stage:value('stage'),monthlyVolumeCents:cents,tags:value('tags').split(',').map(s=>s.trim()).filter(Boolean)}});
        closeModal(); await refresh(); toast('Contato atualizado.');
      } else if(form.id==='transferForm') {
        await api(`/api/conversations/${path(form.dataset.id)}/assignee`,{method:'PATCH',body:{assigneeId:value('assigneeId')}});
        closeModal(); await refresh(); toast('Atendimento transferido.');
      } else if(form.id==='messageForm') {
        const id=form.dataset.conversationId; const text=value('text');
        if(!text || state.sending.has(id)) return;
        const previous=state.requests.get(id); const clientRequestId=previous?.text===text?previous.id:crypto.randomUUID();
        state.requests.set(id,{text,id:clientRequestId}); state.sending.add(id);
        try {
          const result=await api(`/api/conversations/${path(id)}/messages`,{method:'POST',body:{text,clientRequestId}});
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
        closeModal(); await refresh(); toast('Número cadastrado. Conecte pelo QR Code.');
      } else if(form.id==='passwordForm') {
        await api('/api/auth/password',{method:'POST',body:{currentPassword:String(values.get('currentPassword') || ''),newPassword:String(values.get('newPassword') || '')}});
        form.reset(); closeModal(); toast('Senha alterada.');
      }
    });
  });
  document.addEventListener('input', event => {
    const el=event.target;
    if(el.id==='conversationSearch') { state.query=el.value; if($('conversationList')) $('conversationList').innerHTML=renderConversationList(); }
    if(el.id==='messageText') { state.drafts.set(state.activeConversation,el.value); el.style.height='40px'; el.style.height=Math.min(el.scrollHeight,120)+'px'; }
    if(el.id==='noteText') { const id=el.closest('form')?.dataset.conversationId; if(id) state.noteDrafts.set(id,el.value); }
  });
  document.addEventListener('keydown', event => {
    if(event.key==='Escape') { closeModal(); $('menu').classList.remove('open'); $('meBtn').setAttribute('aria-expanded','false'); }
    if(event.target.id==='messageText' && event.key==='Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); event.target.form?.requestSubmit(); }
    if(event.key==='Tab' && state.modal) {
      const focusable=[...$('sheet').querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]')];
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
      if(button.id==='meBtn') { const open=$('menu').classList.toggle('open'); button.setAttribute('aria-expanded',String(open)); return; }
      if(d.view) { state.view=d.view; state.showInfo=false; renderShell(); renderView(); $('view').scrollTop=0; if(d.view==='inbox' && state.activeConversation) await loadMessages(state.activeConversation); return; }
      if(d.conversation) { await selectConversation(d.conversation); return; }
      if(d.openConversation) { closeModal(); await selectConversation(d.openConversation); return; }
      if(d.channel) { state.channelFilter=d.channel; state.view='inbox'; state.activeConversation=null; renderShell(); renderView(); return; }
      if(d.channelFilter) { state.channelFilter=d.channelFilter; renderView(); return; }
      if(d.filter) { state.filter=d.filter; renderView(); return; }
      if(d.editContact) { editContactModal(d.editContact); return; }
      if(d.transfer) { transferModal(d.transfer); return; }
      if(d.connect) { await connectModal(d.connect); return; }
      if(d.disconnect) {
        if(!window.confirm('Desconectar este número do WhatsApp do CRM?')) return;
        button.disabled=true; await mutateAndRefresh(`/api/channels/${path(d.disconnect)}/disconnect`,'POST',{}); toast('WhatsApp desconectado.'); return;
      }
      if(d.task) { button.disabled=true; await mutateAndRefresh(`/api/tasks/${path(d.task)}`,'PATCH',{completed:d.completed==='true'}); return; }
      if(d.user) { button.disabled=true; await mutateAndRefresh(`/api/users/${path(d.user)}`,'PATCH',{active:d.active==='true'}); toast(d.active==='true'?'Acesso ativado.':'Acesso pausado.'); return; }
      switch(d.action) {
        case 'setup-login': setupToken=null; endSession(); break;
        case 'check-server': button.disabled=true; await checkSession(); break;
        case 'retry': button.disabled=true; await refresh(); break;
        case 'logout': await api('/api/auth/logout',{method:'POST',body:{}}); endSession(); break;
        case 'password': passwordModal(); break;
        case 'new-contact': newContactModal(); break;
        case 'new-task': newTaskModal(); break;
        case 'new-user': newUserModal(); break;
        case 'new-channel': newChannelModal(); break;
        case 'close-modal': closeModal(); if(state.user) renderView(); break;
        case 'back': state.activeConversation=null; state.showInfo=false; renderView(); break;
        case 'details': {
          const c=activeConversation(); if(!c) break;
          if(window.innerWidth<=820) openModal('details','Dados do contato',`<div class="det" style="display:block;border:0;padding:0;background:none">${renderDetails(c)}</div>`);
          else { state.showInfo=!state.showInfo; renderView(); }
          break;
        }
        case 'older': if(state.activeConversation) {button.disabled=true;await loadMessages(state.activeConversation,{older:true});} break;
        case 'reload-messages': if(state.activeConversation) await loadMessages(state.activeConversation); break;
        case 'qr-retry': if(state.modal?.channelId) { const id=state.modal.channelId; button.disabled=true; await connectModal(id); } break;
      }
    } catch(error) { showError(error); }
    finally { if(button.isConnected) button.disabled=false; }
  });
  setInterval(()=>{ if(state.user && !document.hidden) refresh({quiet:true}); },10000);
  document.addEventListener('visibilitychange',()=>{ if(!document.hidden && state.user) refresh({quiet:true}); });
  if (setupRequested) checkSetupLink(); else checkSession();
})();
