import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { runInNewContext } from 'node:vm';
import { createApp } from '../server/app.mjs';

const root = new URL('../', import.meta.url);
const source = name => readFileSync(new URL(name, root), 'utf8');
const pwaOrigin = 'https://crm.example.test';

async function staticRequest(app, path, method = 'GET') {
  const req = Readable.from([]); Object.assign(req, { url: path, method, headers: {}, socket: {} });
  const headers = new Headers(); const chunks = []; let status;
  const res = { setHeader(k,v) { headers.set(k,v); }, writeHead(s,h) { status = s; for (const [k,v] of Object.entries(h || {})) headers.set(k,v); this.headersSent = true; }, end(value) { if (value !== undefined) chunks.push(Buffer.from(value)); } };
  await app.handler(req, res);
  return { status, headers, bytes: Buffer.concat(chunks) };
}

test('manifest scopes the standalone Portuguese CRM to HTTPS origin root and icons have real PNG dimensions', () => {
  const manifest = JSON.parse(source('manifest.webmanifest'));
  assert.equal(manifest.id, '/'); assert.equal(manifest.start_url, '/'); assert.equal(manifest.scope, '/');
  assert.equal(manifest.display, 'standalone'); assert.equal(manifest.lang, 'pt-BR'); assert.equal(manifest.name, 'BazePay CRM');
  assert.equal(manifest.theme_color, '#000d0a'); assert.equal(manifest.background_color, '#000d0a');
  for (const icon of manifest.icons) {
    const bytes = readFileSync(new URL(icon.src.slice(1), root));
    assert.deepEqual(bytes.subarray(0, 8), Buffer.from([137,80,78,71,13,10,26,10]));
    assert.equal(`${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`, icon.sizes);
    assert.equal(icon.type, 'image/png'); assert.ok(['any', 'maskable'].includes(icon.purpose));
  }
  assert.equal(manifest.icons.filter(icon => icon.purpose === 'maskable').length, 2);
  const apple = readFileSync(new URL('icons/apple-touch-icon.png', root));
  assert.equal(apple.readUInt32BE(16), 180); assert.equal(apple.readUInt32BE(20), 180);
});

test('PWA assets use exact public allowlists, correct MIME, empty HEAD and a root-scoped fresh service worker', async t => {
  const app = createApp({ dbPath: ':memory:', origin: pwaOrigin, env: { NODE_ENV: 'production' } }); t.after(() => app.close());
  const paths = [ ['/manifest.webmanifest','application/manifest+json'], ['/sw.js','text/javascript'], ['/pwa.js','text/javascript'], ['/offline.html','text/html'], ['/icons/icon-192.png','image/png'], ['/icons/icon-512.png','image/png'], ['/icons/apple-touch-icon.png','image/png'] ];
  for (const [path, mime] of paths) {
    const get = await staticRequest(app, path), head = await staticRequest(app, path, 'HEAD');
    assert.equal(get.status, 200, path); assert.ok(get.headers.get('content-type').startsWith(mime));
    assert.equal(head.status, 200); assert.equal(head.bytes.length, 0); assert.equal(Number(head.headers.get('content-length')), get.bytes.length);
  }
  const worker = await staticRequest(app, '/sw.js');
  assert.equal(worker.headers.get('service-worker-allowed'), '/'); assert.match(worker.headers.get('cache-control'), /no-cache/);
  assert.match(worker.headers.get('content-security-policy'), /worker-src 'self'/); assert.match(worker.headers.get('content-security-policy'), /manifest-src 'self'/);
  assert.match((await staticRequest(app, '/')).headers.get('cache-control'), /no-store/);
  for (const path of ['/sw.js.map','/icons/missing.png','/icons/../server/db.mjs','/manifest.webmanifest.html','/var/crm.sqlite']) assert.equal((await staticRequest(app, path)).status, 404, path);
  assert.equal((await staticRequest(app, '/sw.js', 'POST')).status, 404);
  assert.equal((await staticRequest(app, '/api/bootstrap')).status, 401);
  assert.equal((await staticRequest(app, '/api/messages/private/media')).status, 401);
});

function serviceWorkerHarness() {
  const listeners = new Map(), stores = new Map(), fetched = [], deleted = [], installed = [];
  let offline = false, networkText = 'PUBLIC_NETWORK_RESPONSE', claimed = 0, skipped = 0;
  const cacheFor = name => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name);
    return {
      async addAll(requests) { for (const request of requests) { const path = new URL(request.url).pathname; installed.push({ path, credentials: request.credentials }); store.set(path, new Response(path === '/offline.html' ? source('offline.html') : 'PUBLIC_ICON')); } },
      async match(input) { const path = new URL(typeof input === 'string' ? input : input.url, pwaOrigin).pathname; return store.get(path)?.clone(); },
    };
  };
  const caches = { open: async name => cacheFor(name), keys: async () => [...stores.keys()], delete: async name => { deleted.push(name); return stores.delete(name); } };
  class BrowserRequest extends Request { constructor(input, options) { super(new URL(input, pwaOrigin), options); } }
  const self = { location: { origin: pwaOrigin }, addEventListener(name, listener) { listeners.set(name, listener); }, clients: { claim: async () => { claimed++; } }, skipWaiting: async () => { skipped++; } };
  const fetch = async (request, options) => { fetched.push({ url: request.url, options }); if (offline) throw new TypeError('NETWORK_OFFLINE'); return new Response(networkText); };
  runInNewContext(source('sw.js'), { self, caches, fetch, Request: BrowserRequest, Response, URL, Set, Promise });
  async function lifecycle(type, extra = {}) { let pending; listeners.get(type)({ waitUntil(value) { pending = value; }, ...extra }); await pending; }
  function request(path, options = {}) { let response; const req = { url: new URL(path, pwaOrigin).href, method: 'GET', mode: 'cors', headers: new Headers(), ...options }; listeners.get('fetch')({ request: req, respondWith(value) { response = value; } }); return response; }
  return { lifecycle, request, stores, fetched, deleted, installed, setOffline(value) { offline = value; }, setNetworkText(value) { networkText = value; }, get claimed() { return claimed; }, get skipped() { return skipped; } };
}

test('service worker precaches only public branding/offline and leaves unrelated caches intact', async () => {
  const sw = serviceWorkerHarness();
  sw.stores.set('bazepay-crm-public-v0', new Map()); sw.stores.set('other-application', new Map());
  await sw.lifecycle('install'); await sw.lifecycle('activate');
  assert.equal(sw.skipped, 1); assert.equal(sw.claimed, 1);
  assert.deepEqual(sw.deleted, ['bazepay-crm-public-v0']); assert.equal(sw.stores.has('other-application'), true);
  assert.ok(sw.installed.length >= 6);
  for (const item of sw.installed) { assert.ok(item.path === '/offline.html' || /^\/icons\/[^/]+\.png$/.test(item.path)); assert.equal(item.credentials, 'omit'); }
  await sw.lifecycle('message', { data: { type: 'UNKNOWN' } }); assert.equal(sw.skipped, 1);
  await sw.lifecycle('message', { data: { type: 'APPLY_UPDATE' } }); assert.equal(sw.skipped, 2);
});

test('API, authentication, media and ranges are network-only, including navigation requests', async () => {
  const sw = serviceWorkerHarness(); await sw.lifecycle('install');
  const paths = ['/api', '/api/bootstrap', '/api/session', '/api/auth/login', '/api/events', '/api/messages/secret/media'];
  sw.setNetworkText('PRIVATE_USER_DATA_SENTINEL');
  for (const path of paths) assert.equal(await (await sw.request(path, { mode: 'navigate' })).text(), 'PRIVATE_USER_DATA_SENTINEL');
  await sw.request('/icons/icon-192.png', { headers: new Headers({ authorization: 'Bearer fake-test-only' }) });
  await sw.request('/icons/icon-192.png', { headers: new Headers({ range: 'bytes=0-3' }) });
  for (const call of sw.fetched) assert.equal(call.options.cache, 'no-store');
  sw.setOffline(true);
  for (const path of paths) await assert.rejects(sw.request(path, { mode: 'navigate' }), /NETWORK_OFFLINE/);
  for (const store of sw.stores.values()) for (const response of store.values()) assert.equal((await response.clone().text()).includes('PRIVATE_USER_DATA_SENTINEL'), false);
  assert.equal(sw.request('/api/auth/logout', { method: 'POST' }), undefined);
  assert.equal(sw.request('https://external.example/anything'), undefined);
});

test('offline navigation shows a generic reload page after private online navigation without caching the session document', async () => {
  const sw = serviceWorkerHarness(); await sw.lifecycle('install');
  sw.setNetworkText('PRIVATE_CONTACTS_AND_MESSAGES');
  assert.equal(await (await sw.request('/', { mode: 'navigate' })).text(), 'PRIVATE_CONTACTS_AND_MESSAGES');
  sw.setOffline(true);
  const fallback = await (await sw.request('/', { mode: 'navigate' })).text();
  assert.match(fallback, /Não foi possível conectar ao CRM/); assert.match(fallback, /Recarregar/);
  assert.equal(fallback.includes('PRIVATE_CONTACTS_AND_MESSAGES'), false); assert.equal(fallback.includes('loginForm'), false);
  assert.equal([...sw.stores.values()].some(store => store.has('/')), false);
});

function installUiHarness({ withServiceWorker = false, withAuthCard = false, withWaiting = true, updateMode = 'resolve', ios = false, browser = {}, withVersion = false } = {}) {
  const elements = new Map(), events = new Map(), workerEvents = new Map(), documentEvents = new Map(); let reloads = 0, prompts = 0, updateCalls = 0;
  const observers = [], timers = new Map(); let nextTimer=1,now=0,freshRegistration;
  const timer=(fn,delay)=>{const id=nextTimer++;timers.set(id,{fn,at:now+delay});return id;};
  const clearTimer=id=>timers.delete(id);
  const settle=async()=>{for(let i=0;i<12;i++)await Promise.resolve();};
  async function advance(ms){const end=now+ms;await settle();for(let i=0;i<1000;i++){const next=[...timers].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!next)break;now=next[1].at;timers.delete(next[0]);next[1].fn();await settle();}now=end;await settle();}
  class Element {
    constructor(tag) { this.tag = tag; this.events = new Map(); this.hidden = false; this.disabled=false;this.open=false;this.isConnected=true;this.children = []; const classes = new Set(); this.classList = { contains: value => classes.has(value), toggle(value, force) { if (force === true || (force === undefined && !classes.has(value))) classes.add(value); else classes.delete(value); } }; }
    set id(value) { this._id = value; elements.set(value, this); } get id() { return this._id; }
    set innerHTML(value) { this._html = value; for (const [,id] of value.matchAll(/id="([^"]+)"/g)) { const el = new Element('test'); el.id = id; if (new RegExp(`id="${id}"[^>]*hidden`).test(value)) el.hidden = true; } }
    append(...children) { for (const child of children) { if (child.parentNode) child.parentNode.children = child.parentNode.children.filter(existing => existing !== child); child.parentNode = this; this.children.push(child); } } setAttribute() {} addEventListener(type, fn) { this.events.set(type, fn); }
    focus(){document.activeElement=this;}
    close() {this.open=false;this.events.get('close')?.();} showModal() {this.open=true;}
  }
  let apiVersion='a'.repeat(64);const players=[],versionRequests=[];
  const document = { head: new Element('head'), body: new Element('body'), readyState: 'complete', createElement: tag => new Element(tag), getElementById: id => elements.get(id), querySelector(selector){return withVersion && selector==='meta[name="crm-app-version"]'?{content:'a'.repeat(64)}:null;},querySelectorAll:()=>players,addEventListener(type, listener) { documentEvents.set(type, listener); } };
  document.activeElement=document.body;
  let authCard = null;
  if (withAuthCard) { const authRoot = new Element('section'); authRoot.id = 'authRoot'; authCard = new Element('card'); authRoot.append(authCard); authRoot.querySelector = () => authCard; document.body.append(authRoot); }
  class MutationObserver { constructor(callback) { this.callback = callback; this.targets = []; observers.push(this); } observe(target, options) { this.targets.push({ target, options }); } }
  const waiting = { state:'installed',messages: [], postMessage(value) { this.messages.push(value); } };
  const registration = { waiting:withWaiting?waiting:null, addEventListener() {},async update(){updateCalls++;if(updateMode==='reject')throw new Error('OFFLINE');if(updateMode==='hang')await new Promise(()=>{});} };
  const navigator = { userAgent: browser.userAgent??(ios?'Test iPhone':'Test Chromium'), platform: browser.platform??(ios?'iPhone':'Test'), maxTouchPoints: browser.maxTouchPoints??(ios?5:0),standalone:browser.navigatorStandalone??false,onLine: true, ...(withServiceWorker ? { serviceWorker: { controller: {}, addEventListener(type, fn) { workerEvents.set(type, fn); }, async getRegistration(){return freshRegistration || registration;},async register() { return registration; } } } : {}) };
  const window = { isSecureContext: true, location: { reload() { reloads++; } }, matchMedia: () => ({ matches: browser.displayStandalone??false, addEventListener() {} }), addEventListener(type, fn) { events.set(type, fn); }, confirm(){assert.fail('PWA updates must use the branded dialog');},alert() {} };
  const fetch=async(url,options)=>{assert.equal(url,'/api/version');versionRequests.push({url,options});return{ok:true,async json(){return{version:apiVersion};}};};
  runInNewContext(source('pwa.js'), { document, navigator, window, MutationObserver,setTimeout:timer,clearTimeout:clearTimer,setInterval:()=>1,...(withVersion?{fetch}:{}) });
  return { elements, events, waiting, registration,workerEvents, documentEvents, document,window,navigator,players,versionRequests,observers,settle,advance,schedule:timer,setVersion(value){apiVersion=value;},setFreshRegistration(value){freshRegistration=value;},get updateCalls(){return updateCalls;}, get authCard() { return authCard; }, replaceAuthCard() { const authRoot = elements.get('authRoot'); authCard = new Element('card'); authRoot.children = []; authRoot.append(authCard); for (const observer of observers) observer.callback(); }, setAuthenticated(value) { document.body.classList.toggle('crm-authenticated', value); for (const observer of observers) observer.callback(); },get reloads() { return reloads; }, async offerInstall() { events.get('beforeinstallprompt')({ preventDefault() {}, async prompt() { prompts++; }, userChoice: Promise.resolve({ outcome: 'accepted' }) }); }, get prompts() { return prompts; } };
}

// Execute the application guard itself; do not replace playback protection with
// a fixture predicate. This remains a simulated DOM, not native media playback.
function attachApplicationGuard(ui) {
  const app=source('app.js'),start=app.indexOf('window.CrmCanApplyUpdate=()=>{'),end=app.indexOf('\n  async function api(',start);
  assert.ok(start>=0 && end>start);
  // Supply the enclosing application's optional module and evidence state.
  // The extracted production guard below remains unchanged.
  const state={user:{id:'simulated-manager',role:'manager'},modal:null,sending:new Set(),approvingUsers:new Set(),userAdminMutations:new Set(),sellerActivations:new Set(),ticketMutations:new Set(),ticketEvidence:new Map(),ticketAdminDrafts:new Map(),ticketCreateDraft:{title:'',description:'',contactId:'',priority:'normal'},ticketComments:new Map(),view:'dash',activeConversation:null,drafts:new Map(),noteDrafts:new Map(),mediaDrafts:new Map()};
  runInNewContext(app.slice(start,end),{window:ui.window,document:ui.document,$:id=>ui.elements.get(id),state,operationalUI:null,mutatingRequests:0,setupToken:null,adminInviteToken:null,adminInviteSubmitting:false});
  return state;
}

const simulatedAndroid={userAgent:'Mozilla/5.0 (Linux; Android 14) Chrome/131.0.0.0 Mobile Safari/537.36',platform:'Linux armv8l',maxTouchPoints:5,navigatorStandalone:false,displayStandalone:false};
const simulatedIphone={userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0 Mobile Safari/604.1',platform:'iPhone',maxTouchPoints:5,navigatorStandalone:false,displayStandalone:false};
const simulatedIpad={userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) Version/17.0 Safari/605.1.15',platform:'MacIntel',maxTouchPoints:5,navigatorStandalone:false,displayStandalone:false};

test('simulated browser matrix: installation follows browser and standalone state without declaring a prompt acceptance installed',async t=>{
  const cases=[['Android browser',simulatedAndroid,false],['Android standalone',{...simulatedAndroid,displayStandalone:true},true],['iPhone Safari',simulatedIphone,false],['iPhone navigator.standalone',{...simulatedIphone,navigatorStandalone:true},true],['iPhone display-mode standalone',{...simulatedIphone,displayStandalone:true},true],['iPad desktop UA with touch',simulatedIpad,false],['iPad desktop UA navigator.standalone',{...simulatedIpad,navigatorStandalone:true},true],['iPad desktop UA display-mode standalone',{...simulatedIpad,displayStandalone:true},true]];
  for(const [name,browser,installed]of cases)await t.test(`simulated browser: ${name}`,async()=>{
    const ui=installUiHarness({browser}),install=ui.elements.get('pwa-install');
    assert.equal(install.hidden,installed);assert.equal(ui.prompts,0);
    if(installed){assert.equal(ui.elements.has('pwa-help'),false);return;}
    if(name==='Android browser') {
      await ui.offerInstall();assert.equal(ui.prompts,0);await install.events.get('click')();
      assert.equal(ui.prompts,1);assert.equal(install.hidden,false);ui.events.get('appinstalled')();assert.equal(install.hidden,true);
    } else {
      await install.events.get('click')();assert.equal(ui.elements.get('pwa-help').open,true);
      assert.match(ui.elements.get('pwa-help-text').textContent,/Safari.*Adicionar à Tela de Início/);
      assert.match(ui.elements.get('pwa-help-text').textContent,/Abrir como App da Web/);assert.equal(ui.prompts,0);
    }
  });
});

test('simulated browser matrix: Android and installed Apple profiles retain active playback until the real application guard allows update',async t=>{
  const cases=[['Android browser',simulatedAndroid],['Android standalone',{...simulatedAndroid,displayStandalone:true}],['iPhone navigator.standalone',{...simulatedIphone,navigatorStandalone:true}],['iPhone display-mode standalone',{...simulatedIphone,displayStandalone:true}],['iPad MacIntel touch standalone',{...simulatedIpad,displayStandalone:true}]];
  for(const [name,browser]of cases)await t.test(`simulated browser: ${name}`,async()=>{
    const ui=installUiHarness({browser,withServiceWorker:true,withVersion:true});attachApplicationGuard(ui);await ui.window.CrmPwaCheckUpdate();
    const player={paused:false,ended:false,currentTime:17.5};ui.players.push(player);
    ui.setVersion('b'.repeat(64));const update=await ui.window.CrmPwaCheckUpdate();
    assert.equal(update.pending,true);assert.equal(ui.window.CrmCanApplyUpdate(),false);assert.equal(ui.reloads,0);assert.equal(player.currentTime,17.5);assert.equal(ui.prompts,0);
    if(browser.navigatorStandalone || browser.displayStandalone)assert.equal(ui.elements.get('pwa-install').hidden,true);
    player.paused=true;ui.documentEvents.get('pause')({target:player});await ui.advance(201);
    assert.equal(ui.window.CrmCanApplyUpdate(),true);assert.equal(ui.reloads,1);
    ui.window.CrmPwaTryApplyUpdate();await ui.advance(1000);assert.equal(ui.reloads,1);
  });
});

test('installation requires the install button gesture and prompt acceptance alone never claims installation', async () => {
  const ui = installUiHarness(); await ui.offerInstall();
  assert.equal(ui.prompts, 0);
  await ui.elements.get('pwa-install').events.get('click')();
  assert.equal(ui.prompts, 1); assert.equal(ui.elements.get('pwa-install').hidden, false);
  ui.events.get('appinstalled')(); assert.equal(ui.elements.get('pwa-install').hidden, true);
});

test('iPhone installation help explains the optional web app switch without invoking a permission or install prompt', async () => {
  const ui=installUiHarness({ios:true});
  assert.equal(ui.elements.has('pwa-help'),false);
  await ui.elements.get('pwa-install').events.get('click')();
  assert.equal(ui.elements.get('pwa-help').open,true);
  assert.match(ui.elements.get('pwa-help-text').textContent,/Safari.*Compartilhar.*Adicionar à Tela de Início/);
  assert.match(ui.elements.get('pwa-help-text').textContent,/Abrir como App da Web, se essa opção aparecer/);
  assert.equal(ui.prompts,0);
});

test('login installation controls stay inline through login rerenders and move out after authentication', () => {
  const ui = installUiHarness({ withAuthCard: true });
  const tools = ui.elements.get('pwa-tools');
  assert.equal(tools.parentNode, ui.authCard); assert.equal(tools.classList.contains('pwa-in-auth'), true);
  const oldCard = ui.authCard; ui.replaceAuthCard();
  assert.notEqual(ui.authCard, oldCard); assert.equal(tools.parentNode, ui.authCard);
  assert.equal(ui.authCard.children.filter(child => child === tools).length, 1);
  ui.setAuthenticated(true); assert.equal(tools.parentNode, ui.document.body); assert.equal(tools.classList.contains('pwa-in-auth'), false);
  ui.setAuthenticated(false); assert.equal(tools.parentNode, ui.authCard); assert.equal(tools.classList.contains('pwa-in-auth'), true);
  assert.equal(ui.observers[0].targets.some(({ options }) => options.childList === true && !options.subtree), true);
});
