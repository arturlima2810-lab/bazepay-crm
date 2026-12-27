(() => {
  'use strict';
  let installPrompt = null;
  let registration = null;
  const standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const ios = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  const style = document.createElement('style');
  style.textContent = `
    #pwa-tools{position:fixed;right:max(12px,env(safe-area-inset-right,0px));bottom:calc(16px + env(safe-area-inset-bottom,0px));z-index:65;font:13px/1.4 system-ui,sans-serif;color:#ecf8f3}
    #pwa-tools .pwa-controls{display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;max-width:min(340px,calc(100vw - 24px))}
    #pwa-tools.pwa-in-auth{position:static;inset:auto;margin-top:16px;width:100%;z-index:auto}
    #pwa-tools.pwa-in-auth .pwa-controls{justify-content:flex-start;max-width:100%}
    #pwa-tools button{border:1px solid #326051;border-radius:12px;background:#062a23;color:#ecf8f3;font:600 12px/1.3 system-ui;padding:11px 14px;min-height:44px;cursor:pointer;box-shadow:0 4px 20px #0008}
    #pwa-tools button:focus-visible,#pwa-help button:focus-visible{outline:2px solid #40ffbc;outline-offset:3px}
    #pwa-tools [hidden]{display:none!important}
    #pwa-connectivity{position:fixed;left:50%;top:calc(8px + env(safe-area-inset-top,0px));transform:translateX(-50%);padding:7px 12px;border:1px solid #7b6436;border-radius:10px;background:#302817;color:#ffe4a4;max-width:min(90vw,440px);text-align:center;pointer-events:none;z-index:110;font-size:12px}
    #pwa-help{color:#ecf8f3;background:#03201a;border:1px solid #326051;border-radius:18px;padding:24px;width:min(440px,calc(100vw - 32px));max-height:80dvh;line-height:1.6;box-shadow:0 20px 90px #000a;font:15px/1.6 system-ui,sans-serif}
    #pwa-help::backdrop{background:#000b}#pwa-help h2{font-size:21px;line-height:1.3;margin:0 0 12px}#pwa-help p{color:#afc5bd;margin:0 0 18px}#pwa-help button{background:#40ffbc;color:#000d0a;border:0;border-radius:10px;min-height:44px;padding:10px 18px;font:600 14px system-ui;cursor:pointer}
    #pwa-refresh-status{color:#40ffbc;font:12px/1.5 Inter,system-ui,sans-serif;padding:8px 12px;border:1px solid #326051;border-radius:10px;background:#03201a}

    body.crm-chat-open #pwa-tools .pwa-controls,body.crm-keyboard-open #pwa-tools .pwa-controls,body.crm-modal-open #pwa-tools .pwa-controls{display:none}
    body.crm-authenticated #pwa-install{display:none!important}
    @media(display-mode:standalone){[data-pwa-install]{display:none!important}}
    @media(max-width:900px){#pwa-tools{bottom:calc(78px + env(safe-area-inset-bottom,0px))}}
  `;
  document.head.append(style);
  const tools = document.createElement('aside');
  tools.id = 'pwa-tools'; tools.setAttribute('aria-label', 'Aplicativo BazePay');
  tools.innerHTML = '<div id="pwa-connectivity" role="status" aria-live="polite" hidden>Sem internet. Reconecte-se para atualizar o CRM.</div><div class="pwa-controls"><button id="pwa-install" type="button">Adicionar à tela inicial</button><span id="pwa-refresh-status" role="status" aria-live="polite" hidden></span></div>';
  function placeTools() {
    const authRoot = document.getElementById('authRoot');
    const card = !document.body.classList.contains('crm-authenticated') ? authRoot?.querySelector('.auth-card') : null;
    const parent = card || document.getElementById('pwa-host') || document.body;
    tools.classList.toggle('pwa-in-auth', !!card);
    if (tools.parentNode !== parent) parent.append(tools);
  }
  placeTools();
  if (typeof MutationObserver === 'function') {
    const observer = new MutationObserver(placeTools);
    const authRoot = document.getElementById('authRoot');
    if (authRoot) observer.observe(authRoot, { childList: true });
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }
  const install = document.getElementById('pwa-install');
  const connectivity = document.getElementById('pwa-connectivity');
  const renderConnection = () => { connectivity.hidden = navigator.onLine !== false; };
  const renderInstall = () => { install.hidden = standalone(); };
  renderConnection(); renderInstall();
  window.addEventListener('online', renderConnection); window.addEventListener('offline', renderConnection);
  window.matchMedia('(display-mode: standalone)').addEventListener?.('change', renderInstall);

  function installationHelp() {
    let help = document.getElementById('pwa-help');
    if (!help) {
      help = document.createElement('dialog'); help.id = 'pwa-help';
      const title = document.createElement('h2'); title.textContent = 'BazePay na tela inicial';
      const text = document.createElement('p'); text.id = 'pwa-help-text';
      const close = document.createElement('button'); close.type = 'button'; close.textContent = 'Entendi'; close.addEventListener('click', () => help.close());
      help.append(title, text, close); document.body.append(help);
      help.setAttribute('aria-labelledby', title.id = 'pwa-help-title');
    }
    const instructions = !window.isSecureContext ? 'Abra o endereço HTTPS do CRM no navegador para adicionar o aplicativo à tela inicial.' : ios() ? 'No Safari, toque em Compartilhar e depois em Adicionar à Tela de Início. Ative Abrir como App da Web, se essa opção aparecer, e confirme em Adicionar. Se Adicionar à Tela de Início não aparecer, abra o CRM diretamente no Safari.' : 'No menu do navegador, procure Instalar aplicativo ou Adicionar à tela inicial. A opção depende do navegador e pode levar alguns instantes para aparecer.';
    document.getElementById('pwa-help-text').textContent = instructions;
    if (typeof help.showModal === 'function') help.showModal(); else window.alert(instructions);
  }
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault(); installPrompt = event; install.textContent = 'Instalar BazePay'; renderInstall();
  });
  async function beginInstall() {
    if (!installPrompt) { installationHelp(); return; }
    const prompt = installPrompt; installPrompt = null;
    try { await prompt.prompt(); await prompt.userChoice; } catch { installationHelp(); }
    // Only appinstalled/standalone indicates installation, not a prompt acceptance.
    install.textContent = 'Adicionar à tela inicial'; renderInstall();
  }
  install.addEventListener('click', beginInstall);
  document.addEventListener('click', event => {
    if (!event.target?.closest?.('[data-pwa-install]')) return;
    event.preventDefault(); beginInstall();
  });
  window.addEventListener('appinstalled', () => { installPrompt = null; install.hidden = true; });

  const VERSION = /^[a-f0-9]{64}$/i;
  const normalizeVersion = value => typeof value==='string' && VERSION.test(value) ? value.toLowerCase() : null;
  let loadedVersion=normalizeVersion(document.querySelector?.('meta[name="crm-app-version"]')?.content);
  let latestVersion=loadedVersion,pendingVersion=null,registeredVersion=null,checking=null;
  let preparingWorker=false,reloadStarted=false,safetyTimer=null;
  let workerRetryVersion=null,workerRetryAt=0,workerRetryDelay=5000;
  const workerObservers=new WeakMap();
  const visibleOnline=()=>document.hidden!==true && navigator.onLine!==false;
  function bounded(operation,ms) {
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('UPDATE_TIMEOUT')),ms);
      Promise.resolve(operation).then(value=>{clearTimeout(timer);resolve(value);},error=>{clearTimeout(timer);reject(error);});
    });
  }
  function tryApplyUpdate() {
    if(!pendingVersion || pendingVersion===loadedVersion || reloadStarted || preparingWorker || !visibleOnline())return;
    let safe=false;
    try {safe=typeof window.CrmCanApplyUpdate==='function' && window.CrmCanApplyUpdate()===true;} catch(_) {}
    if(!safe)return;
    reloadStarted=true;
    const status=document.getElementById('pwa-refresh-status');if(status){status.textContent='Atualizando…';status.hidden=false;}
    window.location.reload();
  }
  function queueSafetyCheck() {
    clearTimeout(safetyTimer);safetyTimer=setTimeout(tryApplyUpdate,200);
  }
  function retryWorker(version) {
    if(version!==latestVersion)return;
    registeredVersion=null;
    const now=Date.now();
    if(workerRetryVersion===version && workerRetryAt>now)return;
    if(workerRetryVersion!==version)workerRetryDelay=5000;
    workerRetryVersion=version;workerRetryAt=now+workerRetryDelay;
    workerRetryDelay=Math.min(workerRetryDelay*2,60000);
  }
  function applyWaiting(reg) {
    const waiting=reg?.waiting;
    if(waiting && waiting.state!=='redundant' && waiting.state!=='activated') {
      try {waiting.postMessage({type:'APPLY_UPDATE'});} catch(_) {}
    }
  }
  const usableWorker=reg=>Boolean(reg?.active && reg.active.state!=='redundant' || reg?.waiting && reg.waiting.state==='installed' || reg?.installing && reg.installing.state==='installed');
  function observeWorker(reg,version) {
    let observation=workerObservers.get(reg);
    if(!observation) {
      observation={version,failed:false,workers:new WeakMap(),currentWorker:null};
      observation.watch=worker=>{
        if(!worker)return;
        if(observation.workers.has(worker)){observation.workers.get(worker)();return;}
        const changed=()=>{
          if(worker.state==='installed')applyWaiting(reg);
          if(worker.state==='redundant' && observation.currentWorker===worker && latestVersion===observation.version) {
            observation.failed=true;retryWorker(observation.version);
          }
        };
        observation.workers.set(worker,changed);
        worker.addEventListener?.('statechange',changed);changed();
      };
      reg.addEventListener('updatefound',()=>{observation.currentWorker=reg.installing || reg.waiting;observation.watch(reg.installing);});
      workerObservers.set(reg,observation);
    }
    observation.version=version;observation.failed=false;
    observation.currentWorker=reg.installing || reg.waiting;
    observation.watch(reg.installing);observation.watch(reg.waiting);
    return observation;
  }
  function waitForWorker(reg,observation,timeoutMs=2500) {
    if(observation.failed || reg.installing?.state==='redundant')return Promise.reject(new Error('WORKER_INSTALL_FAILED'));
    if(usableWorker(reg))return Promise.resolve();
    return new Promise((resolve,reject)=>{
      const workers=new Set();let done=false,timer;
      const finish=error=>{
        if(done)return;done=true;clearTimeout(timer);
        reg.removeEventListener?.('updatefound',scan);
        for(const worker of workers)worker.removeEventListener?.('statechange',scan);
        error?reject(error):resolve();
      };
      const scan=()=>{
        for(const worker of [reg.installing,reg.waiting])if(worker && !workers.has(worker)){workers.add(worker);worker.addEventListener?.('statechange',scan);}
        if(observation.failed || reg.installing?.state==='redundant')finish(new Error('WORKER_INSTALL_FAILED'));
        else if(usableWorker(reg))finish();
      };
      reg.addEventListener('updatefound',scan);
      timer=setTimeout(()=>finish(new Error('WORKER_INSTALL_TIMEOUT')),timeoutMs);scan();
    });
  }
  async function prepareWorker(version) {
    if(!('serviceWorker' in navigator) || !window.isSecureContext || (registeredVersion===version && usableWorker(registration)) || (workerRetryVersion===version && Date.now()<workerRetryAt))return;
    preparingWorker=true;
    try {
      if(registration && typeof navigator.serviceWorker.getRegistration==='function')registration=await bounded(navigator.serviceWorker.getRegistration('/'),2500) || null;
      if(!registration)registration=await bounded(navigator.serviceWorker.register('/sw.js',{scope:'/',updateViaCache:'none'}),4000);
      const observation=observeWorker(registration,version);
      applyWaiting(registration);
      if(typeof registration.update==='function')await bounded(registration.update(),2500);
      applyWaiting(registration);
      await waitForWorker(registration,observation);
      registeredVersion=version;workerRetryVersion=null;workerRetryAt=0;workerRetryDelay=5000;
    } catch(_) {retryWorker(version);}
    finally {preparingWorker=false;}
  }
  function checkVersion() {
    if(checking)return checking;
    if(!visibleOnline())return Promise.resolve({version:latestVersion,pending:!!pendingVersion,checked:false});
    checking=(async()=>{
      const response=await bounded(fetch('/api/version',{cache:'no-store',credentials:'same-origin',headers:{Accept:'application/json'}}),4000);
      if(!response.ok)throw new Error('VERSION_UNAVAILABLE');
      const data=await bounded(response.json(),1500),version=normalizeVersion(data?.version);
      if(!version)throw new Error('VERSION_INVALID');
      if(!loadedVersion)loadedVersion=version;
      latestVersion=version;pendingVersion=version===loadedVersion?null:version;
      await prepareWorker(version);
      return {version,pending:!!pendingVersion,checked:true};
    })().catch(()=>({version:latestVersion,pending:!!pendingVersion,checked:false})).finally(()=>{checking=null;tryApplyUpdate();});
    return checking;
  }
  window.CrmPwaCheckUpdate=checkVersion;
  window.CrmPwaTryApplyUpdate=tryApplyUpdate;
  if('serviceWorker' in navigator)navigator.serviceWorker.addEventListener('controllerchange',queueSafetyCheck);
  for(const name of ['focus','online'])window.addEventListener(name,checkVersion);
  document.addEventListener('visibilitychange',()=>{if(visibleOnline())checkVersion();});
  for(const name of ['input','change','submit','click','focusin','focusout','pause','ended'])document.addEventListener(name,queueSafetyCheck,true);
  setInterval(()=>{if(visibleOnline())checkVersion();},30000);
  if(document.readyState==='complete')checkVersion();else window.addEventListener('load',checkVersion,{once:true});
})();
