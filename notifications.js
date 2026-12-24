(() => {
  'use strict';
  const DEVICE_KEY = 'bzcrm.pushDeviceId';
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const $ = id => document.getElementById(id);
  const ios = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const supported = () => window.isSecureContext && 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;
  const permission = () => 'Notification' in window ? Notification.permission : 'unsupported';
  const state = {
    userId:null, epoch:0, deviceId:null, storageAvailable:true, config:null, registration:null,
    subscription:null, bound:null, capable:false, loading:false, busy:'', notice:'', error:'', refreshAgain:false,reopenNeeded:false,confirmReopen:false
  };
  let refreshPromise = null;
  let dialog = null;

  class PushError extends Error {
    constructor(code, status=0) {super(code);this.code=code;this.status=status;}
  }
  function deviceId() {
    if(state.deviceId) return state.deviceId;
    try {
      const saved=localStorage.getItem(DEVICE_KEY);
      state.deviceId=UUID.test(saved || '')?saved:newDeviceId();
      if(state.deviceId) localStorage.setItem(DEVICE_KEY,state.deviceId);
    } catch (_) {state.storageAvailable=false;state.deviceId=newDeviceId();}
    return state.deviceId;
  }
  function newDeviceId() {
    if(typeof crypto?.randomUUID==='function') return crypto.randomUUID();
    if(typeof crypto?.getRandomValues!=='function') return null;
    const bytes=crypto.getRandomValues(new Uint8Array(16));bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
    const hex=[...bytes].map(b=>b.toString(16).padStart(2,'0')).join('');
    return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
  }
  async function api(url,method='GET',body) {
    let response,data;
    try {
      response=await fetch(url,{method,credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json',...(body!==undefined?{'Content-Type':'application/json'}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})});
      data=await response.json();
    } catch (_) {throw new PushError('NETWORK');}
    if(!response.ok) throw new PushError(data?.error?.code || 'PUSH_REQUEST_FAILED',response.status);
    return data;
  }
  function friendlyError(error) {
    if(error?.status===401) return 'Entre novamente na sua conta para configurar as notificações deste aparelho.';
    const messages={
      NETWORK:'Não foi possível confirmar o estado no servidor. Verifique a conexão e atualize o status.',
      PUSH_DISABLED:'O servidor ainda não disponibiliza notificações. Tente novamente depois que a configuração for concluída.',
      PUSH_UNAVAILABLE:'O servidor ainda não disponibiliza notificações. Tente novamente depois que a configuração for concluída.',
      PUSH_DEVICE_IN_USE:'A inscrição anterior deste navegador precisa ser removida. Desative neste aparelho e tente ativar novamente.',
      PUSH_SUBSCRIPTION_INVALID:'O navegador não forneceu uma inscrição válida. Atualize o status e tente novamente.',
      INVALID_PUSH_SUBSCRIPTION:'O navegador não forneceu uma inscrição válida. Atualize o status e tente novamente.',
      PUSH_SUBSCRIPTION_NOT_FOUND:'Este aparelho ainda não está ativado para esta conta. Ative as notificações antes do teste.',
      PUSH_NOT_SUBSCRIBED:'Este aparelho ainda não está ativado para esta conta. Ative as notificações antes do teste.',
      PUSH_DEVICE_NOT_FOUND:'Este aparelho ainda não está ativado para esta conta. Ative as notificações antes do teste.',
      RATE_LIMIT:'Aguarde alguns instantes antes de repetir esta ação.',
      PUSH_RATE_LIMIT:'Aguarde alguns instantes antes de repetir esta ação.',
      PUSH_TEST_RATE_LIMIT:'Aguarde alguns instantes antes de solicitar outro teste.',
      WORKER_NOT_READY:'O aplicativo ainda precisa preparar o recurso de notificações. Use Preparar notificações e, depois, Ativar notificações.',
      UPDATE_TIMEOUT:'A preparação ainda não foi confirmada. Atualize o status para verificar antes de tentar novamente.',
      UNSUBSCRIBE_FAILED:'Não foi possível remover a inscrição anterior deste navegador. Tente desativar neste aparelho novamente.',
      ACTIVATION_NOT_CONFIRMED:'Não foi possível confirmar a ativação neste aparelho. Atualize o status antes de tentar novamente.'
    };
    return messages[error?.code] || 'Não foi possível concluir esta ação neste aparelho. Atualize o status e tente novamente.';
  }
  function keyBytes(key) {
    if(typeof key!=='string' || !/^[A-Za-z0-9_-]+$/.test(key)) throw new PushError('PUSH_DISABLED');
    let bytes;
    try {const raw=atob(key.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-key.length%4)%4));bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));}
    catch (_) {throw new PushError('PUSH_DISABLED');}
    if(bytes.length!==65 || bytes[0]!==4) throw new PushError('PUSH_DISABLED');
    return bytes;
  }
  async function registration() {
    if(!supported()) return null;
    const current=state.registration || await navigator.serviceWorker.getRegistration('/');
    state.registration=current || null;
    return current || null;
  }
  function capabilities(worker,timeoutMs=2500) {
    if(!worker || typeof MessageChannel!=='function') return Promise.resolve(false);
    return new Promise(resolve=>{
      const channel=new MessageChannel();let settled=false;
      const finish=value=>{if(settled)return;settled=true;clearTimeout(timer);channel.port1.close();channel.port2.close();resolve(value);};
      const timer=setTimeout(()=>finish(false),timeoutMs);
      channel.port1.onmessage=event=>finish(event.data?.type==='PUSH_CAPABILITIES' && event.data.push===true && Number(event.data.version)>=2);
      try {worker.postMessage({type:'GET_PUSH_CAPABILITIES'},[channel.port2]);} catch (_) {finish(false);}
    });
  }
  async function activeCapabilities(reg,timeoutMs=2500) {
    if(await capabilities(reg?.active,timeoutMs))return true;
    const controller=navigator.serviceWorker?.controller;
    return controller && controller!==reg?.active?capabilities(controller,timeoutMs):false;
  }
  function expired(subscription) {return Boolean(subscription?.expirationTime && subscription.expirationTime<=Date.now());}
  function activeHere() {
    return supported() && (!ios() || standalone()) && state.config?.enabled===true && state.capable && permission()==='granted' && Boolean(state.subscription) && !expired(state.subscription) && state.bound===true;
  }
  async function checkBinding(subscription) {
    // The endpoint verifies this browser inscription without placing credentials in a URL.
    return api('/api/push/status','POST',{deviceId:deviceId(),subscription:subscription?.toJSON() || null});
  }
  async function inspect() {
    if(!state.userId) {render();return;}
    if(state.busy) {state.refreshAgain=true;return;}
    if(refreshPromise) {state.refreshAgain=true;return refreshPromise;}
    const epoch=state.epoch;
    state.loading=true;state.error='';render();
    refreshPromise=(async()=>{
      try {
        const config=await api('/api/push/config');
        if(epoch!==state.epoch) return;
        state.config={enabled:config?.enabled===true,publicKey:typeof config?.publicKey==='string'?config.publicKey:''};
        if(state.config.enabled) {try {keyBytes(state.config.publicKey);}catch(error){state.config.enabled=false;throw error;}}
        if(!supported() || (ios() && !standalone())) {state.capable=false;state.subscription=null;state.bound=false;return;}
        const reg=await registration();
        if(epoch!==state.epoch) return;
        const sub=reg?.pushManager?await reg.pushManager.getSubscription():null;
        const bound=await checkBinding(sub);
        if(epoch!==state.epoch) return;
        state.subscription=sub;state.bound=bound?.subscribed===true;
        // Removing a stale inscription is privacy cleanup, never automatic activation.
        if(sub && !state.bound) {
          const removed=await sub.unsubscribe();
          if(epoch!==state.epoch) return;
          if(!removed) throw new PushError('UNSUBSCRIBE_FAILED');
          state.subscription=null;
        }
        const capable=await activeCapabilities(reg);
        if(epoch!==state.epoch) return;
        state.capable=capable;
        if(capable){state.reopenNeeded=false;state.confirmReopen=false;}
      } catch(error) {
        if(epoch===state.epoch) {state.bound=null;state.error=friendlyError(error);}
      } finally {
        if(epoch===state.epoch) state.loading=false;
        refreshPromise=null;render();
        if(state.refreshAgain && state.userId) {state.refreshAgain=false;inspect();}
      }
    })();
    return refreshPromise;
  }
  function finishOperation(epoch) {
    if(epoch!==state.epoch) return;
    state.busy='';render();
    if(state.refreshAgain && state.userId) {state.refreshAgain=false;inspect();}
  }
  function createPanel() {
    if(dialog) return;
    dialog=document.createElement('dialog');dialog.id='pushPanel';dialog.className='push-panel';dialog.setAttribute('aria-labelledby','pushPanelTitle');
    dialog.innerHTML='<div class="push-header"><h2 id="pushPanelTitle">Notificações no celular</h2><button type="button" class="ibtn" data-push-action="close" aria-label="Fechar notificações">✕</button></div><p class="push-intro">Configure alertas para esta conta neste aparelho, inclusive quando o CRM estiver fechado.</p><div id="pushEnvironment" class="notice"></div><dl class="push-facts"><div><dt>Permissão do navegador</dt><dd id="pushPermission"></dd></div><div><dt>Neste aparelho</dt><dd id="pushDeviceStatus"></dd></div><div><dt>Recurso do aplicativo</dt><dd id="pushWorkerStatus"></dd></div></dl><div id="pushNotice" class="notice" role="status" hidden></div><div id="pushError" class="notice error" role="alert" hidden></div><div class="push-actions"><button class="btn pri" type="button" id="pushEnable" data-push-action="enable" hidden>Ativar notificações</button><button class="btn pri" type="button" id="pushPrepare" data-push-action="prepare" hidden>Preparar notificações</button><button class="btn" type="button" id="pushTest" data-push-action="test" hidden>Testar neste aparelho</button><button class="btn" type="button" id="pushDisable" data-push-action="disable" hidden>Desativar neste aparelho</button><button class="btn pri" type="button" id="pushReopen" data-push-action="reopen" hidden>Reabrir CRM para concluir</button><button class="btn" type="button" id="pushRefresh" data-push-action="refresh">Atualizar status</button></div><div id="pushReopenConfirm" class="notice warn" hidden><p>Reabrir aplica a atualização e recarrega o CRM. Rascunhos e arquivos ainda não enviados podem ser perdidos. Use Voltar para manter a página aberta.</p><div class="push-actions"><button class="btn pri" id="pushReopenNow" type="button" data-push-action="reopen-now">Reabrir agora</button><button class="btn" id="pushReopenBack" type="button" data-push-action="reopen-back">Voltar</button></div></div><p class="push-foot">Os alertas mostram apenas um aviso genérico do CRM. A exibição depende da permissão e dos ajustes do aparelho. Sair desta conta remove a inscrição vinculada a esta sessão.</p>';
    document.body.append(dialog);
    dialog.addEventListener('close',()=>{state.confirmReopen=false;if(!document.querySelector('#scrim.open')) document.body.classList.remove('crm-modal-open');});
    dialog.addEventListener('click',event=>{
      const button=event.target.closest('[data-push-action]');if(!button || button.disabled)return;
      switch(button.dataset.pushAction) {
        case 'close':dialog.close();break;
        case 'enable':enableFromGesture();break;
        case 'prepare':prepare();break;
        case 'disable':disable();break;
        case 'test':test();break;
        case 'refresh':inspect();break;
        case 'reopen':state.confirmReopen=true;render();break;
        case 'reopen-back':state.confirmReopen=false;render();break;
        case 'reopen-now':reopenConfirmed();break;
      }
    });
    dialog.addEventListener('click',event=>{if(event.target===dialog){const r=dialog.getBoundingClientRect();if(event.clientX<r.left || event.clientX>r.right || event.clientY<r.top || event.clientY>r.bottom)dialog.close();}});
  }
  function render() {
    if(!dialog) return;
    const nativePermission=permission();
    const active=activeHere(),busy=Boolean(state.busy || state.loading),needsInstall=ios() && !standalone();
    let environment='Este navegador oferece notificações para este aparelho. Você decide quando conceder a permissão.';
    if(!state.userId) environment='Entre na sua conta para configurar as notificações neste aparelho.';
    else if(!window.isSecureContext) environment='Abra o endereço HTTPS do CRM para configurar notificações.';
    else if(needsInstall) environment='No iPhone ou iPad, instale o CRM: Safari → Compartilhar → Adicionar à Tela de Início. Abra pelo ícone criado e volte aqui. É necessário iOS/iPadOS 16.4 ou posterior.';
    else if(!supported()) environment=ios()?'Este aparelho precisa de iOS/iPadOS 16.4 ou posterior e do CRM aberto pelo ícone da Tela de Início.':'Este navegador não oferece todos os recursos de notificações push. Abra o CRM em um navegador compatível.';
    else if(nativePermission==='denied') environment=ios()?'A permissão está bloqueada. Abra Ajustes → Notificações → BazePay e permita os avisos. Depois atualize o status aqui.':'A permissão está bloqueada. Abra as configurações deste site no navegador → Notificações e permita os avisos. Depois atualize o status aqui.';
    else if(state.config && !state.config.enabled) environment='O servidor ainda não disponibiliza notificações para a operação. O restante do CRM continua funcionando.';
    else if(active) environment='Notificações ativadas para esta conta neste aparelho. Use o teste abaixo para conferir a exibição no sistema.';
    $('pushEnvironment').textContent=environment;
    $('pushPermission').textContent=({default:'Ainda não solicitada',granted:'Permitida pelo navegador',denied:'Bloqueada',unsupported:'Indisponível'})[nativePermission] || 'Indisponível';
    $('pushDeviceStatus').textContent=state.loading?'Verificando…':state.busy==='enabling'?'Ativando…':state.busy==='disabling'?'Desativando…':active?'Ativadas nesta conta':expired(state.subscription)?'Inscrição expirada; precisa ativar novamente':state.bound===null?'Vínculo não confirmado':state.subscription?'Inscrição do navegador sem vínculo confirmado':'Desativadas nesta conta';
    $('pushWorkerStatus').textContent=!supported()?'Indisponível neste navegador':needsInstall?'Abra pelo ícone da Tela de Início':state.busy==='preparing'?'Preparando…':state.busy==='reopening'?'Aplicando atualização…':state.capable?'Pronto para notificações':state.loading?'Verificando…':'Precisa preparar ou atualizar';
    $('pushNotice').hidden=!state.notice;$('pushNotice').textContent=state.notice;
    $('pushError').hidden=!state.error;$('pushError').textContent=state.error;
    const allowed=Boolean(state.userId && supported() && !needsInstall && state.config?.enabled && nativePermission!=='denied');
    $('pushEnable').hidden=!allowed || !state.capable || active;
    $('pushPrepare').hidden=!allowed || state.capable || state.reopenNeeded;
    $('pushReopen').hidden=!allowed || state.capable || !state.reopenNeeded || state.confirmReopen;
    $('pushReopenConfirm').hidden=!state.confirmReopen || state.capable;
    $('pushTest').hidden=!active;
    $('pushDisable').hidden=!state.userId || (!state.subscription && state.bound!==true);
    for(const id of ['pushEnable','pushPrepare','pushReopen','pushReopenNow','pushReopenBack','pushTest','pushDisable','pushRefresh']) $(id).disabled=busy;
    if(!state.storageAvailable && !state.notice) {$('pushNotice').hidden=false;$('pushNotice').textContent='O navegador não permitiu guardar o identificador aleatório deste aparelho. Pode ser necessário ativar novamente após reabrir.';}
  }
  async function open() {
    createPanel();state.notice='';state.error='';render();
    document.querySelector('#menu')?.classList.remove('open');
    document.querySelector('#meBtn')?.setAttribute('aria-expanded','false');
    document.body.classList.add('crm-modal-open');
    if(!dialog.open) dialog.showModal();
    await inspect();
  }
  function enableFromGesture() {
    if(state.busy || state.loading || !state.userId || !state.capable || !state.config?.enabled || !supported() || (ios() && !standalone()) || permission()==='denied') return;
    let consent;
    // This call is deliberately synchronous in the user's click handler (Safari requirement).
    try {consent=permission()==='default'?Notification.requestPermission():Promise.resolve(permission());}
    catch (_) {state.error='O navegador não abriu a solicitação de permissão. Confira as configurações deste aparelho.';render();return;}
    const epoch=state.epoch;state.busy='enabling';state.error='';state.notice='';render();
    completeEnable(consent,epoch);
  }
  async function completeEnable(consent,epoch) {
    let created=null;
    try {
      const decision=await consent;
      if(epoch!==state.epoch) return;
      if(decision!=='granted') {state.notice=decision==='denied'?'A permissão foi bloqueada. Use as configurações do aparelho para alterar essa escolha.':'A permissão não foi concedida. As notificações continuam desativadas.';return;}
      const reg=state.registration;
      if(!reg?.active || !state.capable) throw new PushError('WORKER_NOT_READY');
      const previous=await reg.pushManager.getSubscription();
      if(epoch!==state.epoch) return;
      if(previous) {
        if(!await previous.unsubscribe()) throw new PushError('UNSUBSCRIBE_FAILED');
        if(epoch!==state.epoch) return;
        if(state.bound) await api('/api/push/unsubscribe','POST',{deviceId:deviceId()});
        if(epoch!==state.epoch) return;
      }
      created=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:keyBytes(state.config.publicKey)});
      if(epoch!==state.epoch) {await created.unsubscribe().catch(()=>{});return;}
      const result=await api('/api/push/subscriptions','POST',{deviceId:deviceId(),subscription:created.toJSON()});
      if(epoch!==state.epoch) {await created.unsubscribe().catch(()=>{});return;}
      if(result?.subscribed!==true) throw new PushError('ACTIVATION_NOT_CONFIRMED');
      state.subscription=created;state.bound=true;state.notice='Ativadas nesta conta neste aparelho. Você pode solicitar um teste pelo botão abaixo.';
    } catch(error) {
      if(created) await created.unsubscribe().catch(()=>{});
      if(epoch===state.epoch) {state.subscription=null;state.bound=null;state.error=friendlyError(error);}
    } finally {finishOperation(epoch);}
  }
  function watchUpdate(reg,timeoutMs) {
    let timer,done=false,resolve;
    const workers=new Map();
    const promise=new Promise(r=>{resolve=r;});
    const finish=()=>{
      if(done)return;done=true;clearTimeout(timer);
      reg.removeEventListener?.('updatefound',scan);
      navigator.serviceWorker.removeEventListener('controllerchange',finish);
      workers.forEach((listener,worker)=>worker.removeEventListener?.('statechange',listener));
      resolve();
    };
    const scan=()=>{
      if(reg.waiting){finish();return;}
      const worker=reg.installing;
      if(!worker)return;
      if(!workers.has(worker)){const changed=()=>{scan();if(['installed','activated','redundant'].includes(worker.state))setTimeout(finish,0);};workers.set(worker,changed);worker.addEventListener('statechange',changed);}
      if(['installed','activated','redundant'].includes(worker.state))setTimeout(finish,0);
    };
    reg.addEventListener?.('updatefound',scan);
    navigator.serviceWorker.addEventListener('controllerchange',finish);
    timer=setTimeout(finish,timeoutMs);scan();
    return{promise,finish};
  }
  function applyWaiting(reg,timeoutMs) {
    const waiting=reg.waiting;
    if(!waiting) return Promise.resolve();
    return new Promise((resolve,reject)=>{
      let done=false,timer;
      const finish=()=>{if(done)return;done=true;clearTimeout(timer);navigator.serviceWorker.removeEventListener('controllerchange',finish);resolve();};
      timer=setTimeout(finish,timeoutMs);
      navigator.serviceWorker.addEventListener('controllerchange',finish);
      try{waiting.postMessage({type:'APPLY_UPDATE'});}catch(error){clearTimeout(timer);navigator.serviceWorker.removeEventListener('controllerchange',finish);reject(error);}
    });
  }
  async function prepareWorker(epoch,{forReload=false}={}) {
    let reg=await navigator.serviceWorker.getRegistration('/');
    if(epoch!==state.epoch)return null;
    // Apply an already installed update before register() can return a wrapper
    // that does not expose that waiting worker.
    if(reg?.waiting){
      state.registration=reg;await applyWaiting(reg,3500);
      if(epoch!==state.epoch)return null;
      if(forReload || await activeCapabilities(reg,1200))return reg;
    }
    if(epoch!==state.epoch)return null;
    reg=await navigator.serviceWorker.register('/sw.js',{scope:'/',updateViaCache:'none'});
    if(epoch!==state.epoch)return null;
    state.registration=reg;
    const update=watchUpdate(reg,6000);
    try{
      await reg.update();
      if(epoch!==state.epoch)return null;
      if(!reg.waiting){
        if(await activeCapabilities(reg,1200))return reg;
        if(epoch!==state.epoch)return null;
        await update.promise;
        if(epoch!==state.epoch)return null;
        const existing=await navigator.serviceWorker.getRegistration('/');
        if(epoch!==state.epoch)return null;
        if(existing?.waiting)reg=existing;
      }
      state.registration=reg;
      if(reg.waiting)await applyWaiting(reg,3500);
      return epoch===state.epoch?reg:null;
    }finally{update.finish();}
  }
  async function prepare() {
    if(state.busy || state.loading || !state.userId) return;
    const epoch=state.epoch;state.busy='preparing';state.error='';state.notice='Preparando o recurso sem recarregar a conversa ou apagar rascunhos. Depois, toque em Ativar notificações.';render();
    try {
      const reg=await prepareWorker(epoch);
      if(!reg || epoch!==state.epoch)return;
      const capable=await activeCapabilities(reg,1800);
      if(epoch!==state.epoch)return;
      state.capable=capable;
      if(!capable)throw new PushError('UPDATE_TIMEOUT');
      state.reopenNeeded=false;state.confirmReopen=false;
      state.notice='Recurso preparado. Toque em Ativar notificações para solicitar a permissão neste aparelho.';
    } catch(error) {
      if(epoch===state.epoch){state.error=friendlyError(error);if(error.code==='UPDATE_TIMEOUT'){state.reopenNeeded=true;state.notice='O navegador ainda não confirmou o recurso atualizado. Você pode aplicar a atualização e reabrir o CRM; isso só ocorrerá após sua confirmação.';}}
    } finally {finishOperation(epoch);}
  }
  async function reopenConfirmed() {
    if(!state.confirmReopen || !state.reopenNeeded || state.busy || !state.userId)return;
    const epoch=state.epoch;state.busy='reopening';state.error='';state.notice='Aplicando a atualização antes de reabrir o CRM…';render();
    try {
      const reg=await prepareWorker(epoch,{forReload:true});
      if(!reg || epoch!==state.epoch || !dialog?.open || !state.confirmReopen)return;
      window.location.reload();
    } catch(error) {
      if(epoch===state.epoch){state.error=friendlyError(error);state.notice='A atualização não foi concluída. Sua página permanece aberta.';state.confirmReopen=false;}
    } finally {finishOperation(epoch);}
  }
  async function removeHere({server=true,epoch=state.epoch}={}) {
    let serverOk=!server,browserOk=true;
    if(server && state.userId) {try {await api('/api/push/unsubscribe','POST',{deviceId:deviceId()});serverOk=true;}catch (_) {}}
    try {
      if(epoch!==state.epoch) return {serverOk,browserOk:false};
      const reg=state.registration || await registration();
      if(epoch!==state.epoch) return {serverOk,browserOk:false};
      const sub=await reg?.pushManager?.getSubscription();
      if(epoch!==state.epoch) return {serverOk,browserOk:false};
      if(sub) browserOk=await sub.unsubscribe();
    }catch (_) {browserOk=false;}
    if(epoch===state.epoch) {state.subscription=null;state.bound=serverOk?false:null;}
    return {serverOk,browserOk};
  }
  async function disable() {
    if(state.busy || !state.userId) return;
    const epoch=state.epoch;state.busy='disabling';state.notice='';state.error='';render();
    const result=await removeHere();
    if(epoch!==state.epoch) return;
    if(result.serverOk && result.browserOk) state.notice='Notificações desativadas para esta conta neste aparelho. A permissão do navegador permanece sob seu controle nas configurações.';
    else state.error='A remoção não foi confirmada em todas as etapas. Atualize o status e tente desativar novamente.';
    finishOperation(epoch);
  }
  async function test() {
    if(state.busy || !activeHere()) return;
    const epoch=state.epoch;state.busy='testing';state.notice='';state.error='';render();
    try {const result=await api('/api/push/test','POST',{deviceId:deviceId()});if(epoch!==state.epoch)return;if(result?.queued!==true)throw new PushError('PUSH_REQUEST_FAILED');state.notice='Teste aceito pelo servidor para este aparelho. Confira no sistema se a notificação apareceu.';}
    catch(error){if(epoch===state.epoch)state.error=friendlyError(error);}
    finally{finishOperation(epoch);}
  }
  async function setSession(userId) {
    const next=typeof userId==='string' && userId?userId:null;
    if(next===state.userId) return;
    state.epoch+=1;const epoch=state.epoch;
    state.userId=next;state.config=null;state.bound=null;state.capable=false;state.busy='';state.loading=false;state.notice='';state.error='';state.reopenNeeded=false;state.confirmReopen=false;
    if(!next) {dialog?.close();await removeHere({server:false});return;}
    deviceId();await inspect();
    if(epoch!==state.epoch) return;
  }
  async function beforeLogout() {try {await removeHere({server:false});}catch (_) {}}
  document.addEventListener('keydown',event=>{if(dialog?.open && event.key==='Escape')event.stopPropagation();},true);
  navigator.serviceWorker?.addEventListener('message',event=>{
    if(event.data?.type!=='PUSH_SUBSCRIPTION_CHANGED') return;
    state.bound=null;state.notice='A inscrição deste navegador mudou. Atualize o status; uma nova ativação exige sua confirmação.';render();
    if(state.userId && !document.hidden) inspect();
  });
  navigator.serviceWorker?.addEventListener('controllerchange',()=>{if(state.userId && dialog?.open && !state.busy) inspect();});
  window.addEventListener('focus',()=>{if(state.userId && dialog?.open && !state.busy)inspect();});
  window.CrmNotifications=Object.freeze({open,setSession,beforeLogout,getDeviceId:deviceId});
  if(window.CrmNotificationUser) setSession(window.CrmNotificationUser);
})();
