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
  assert.equal(sw.skipped, 0); assert.equal(sw.claimed, 1);
  assert.deepEqual(sw.deleted, ['bazepay-crm-public-v0']); assert.equal(sw.stores.has('other-application'), true);
  assert.ok(sw.installed.length >= 6);
  for (const item of sw.installed) { assert.ok(item.path === '/offline.html' || /^\/icons\/[^/]+\.png$/.test(item.path)); assert.equal(item.credentials, 'omit'); }
  await sw.lifecycle('message', { data: { type: 'UNKNOWN' } }); assert.equal(sw.skipped, 0);
  await sw.lifecycle('message', { data: { type: 'APPLY_UPDATE' } }); assert.equal(sw.skipped, 1);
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

function installUiHarness({ withServiceWorker = false, withAuthCard = false } = {}) {
  const elements = new Map(), events = new Map(), workerEvents = new Map(), documentEvents = new Map(); let reloads = 0, prompts = 0, confirms = false;
  const observers = [];
  class Element {
    constructor(tag) { this.tag = tag; this.events = new Map(); this.hidden = false; this.children = []; const classes = new Set(); this.classList = { contains: value => classes.has(value), toggle(value, force) { if (force === true || (force === undefined && !classes.has(value))) classes.add(value); else classes.delete(value); } }; }
    set id(value) { this._id = value; elements.set(value, this); } get id() { return this._id; }
    set innerHTML(value) { this._html = value; for (const [,id] of value.matchAll(/id="([^"]+)"/g)) { const el = new Element('test'); el.id = id; if (new RegExp(`id="${id}"[^>]*hidden`).test(value)) el.hidden = true; } }
    append(...children) { for (const child of children) { if (child.parentNode) child.parentNode.children = child.parentNode.children.filter(existing => existing !== child); child.parentNode = this; this.children.push(child); } } setAttribute() {} addEventListener(type, fn) { this.events.set(type, fn); }
    close() {} showModal() {}
  }
  const document = { head: new Element('head'), body: new Element('body'), readyState: 'complete', createElement: tag => new Element(tag), getElementById: id => elements.get(id), addEventListener(type, listener) { documentEvents.set(type, listener); } };
  let authCard = null;
  if (withAuthCard) { const authRoot = new Element('section'); authRoot.id = 'authRoot'; authCard = new Element('card'); authRoot.append(authCard); authRoot.querySelector = () => authCard; document.body.append(authRoot); }
  class MutationObserver { constructor(callback) { this.callback = callback; this.targets = []; observers.push(this); } observe(target, options) { this.targets.push({ target, options }); } }
  const waiting = { messages: [], postMessage(value) { this.messages.push(value); } };
  const registration = { waiting, addEventListener() {} };
  const navigator = { userAgent: 'Test Chromium', platform: 'Test', maxTouchPoints: 0, onLine: true, ...(withServiceWorker ? { serviceWorker: { controller: {}, addEventListener(type, fn) { workerEvents.set(type, fn); }, async register() { return registration; } } } : {}) };
  const window = { isSecureContext: true, location: { reload() { reloads++; } }, matchMedia: () => ({ matches: false, addEventListener() {} }), addEventListener(type, fn) { events.set(type, fn); }, confirm: () => confirms, alert() {} };
  runInNewContext(source('pwa.js'), { document, navigator, window, MutationObserver });
  return { elements, events, waiting, workerEvents, documentEvents, document, observers, get authCard() { return authCard; }, replaceAuthCard() { const authRoot = elements.get('authRoot'); authCard = new Element('card'); authRoot.children = []; authRoot.append(authCard); for (const observer of observers) observer.callback(); }, setAuthenticated(value) { document.body.classList.toggle('crm-authenticated', value); for (const observer of observers) observer.callback(); }, setConfirm(value) { confirms = value; }, get reloads() { return reloads; }, async offerInstall() { events.get('beforeinstallprompt')({ preventDefault() {}, async prompt() { prompts++; }, userChoice: Promise.resolve({ outcome: 'accepted' }) }); }, get prompts() { return prompts; } };
}

test('installation requires the install button gesture and prompt acceptance alone never claims installation', async () => {
  const ui = installUiHarness(); await ui.offerInstall();
  assert.equal(ui.prompts, 0);
  await ui.elements.get('pwa-install').events.get('click')();
  assert.equal(ui.prompts, 1); assert.equal(ui.elements.get('pwa-install').hidden, false);
  ui.events.get('appinstalled')(); assert.equal(ui.elements.get('pwa-install').hidden, true);
});

test('service-worker updates never reload an active conversation without explicit confirmation', async () => {
  const ui = installUiHarness({ withServiceWorker: true }); await new Promise(resolve => setImmediate(resolve));
  ui.workerEvents.get('controllerchange')(); assert.equal(ui.reloads, 0);
  const update = ui.elements.get('pwa-update'); assert.equal(update.hidden, false);
  update.events.get('click')(); assert.equal(ui.waiting.messages.length, 0); assert.equal(ui.reloads, 0);
  ui.setConfirm(true); update.events.get('click')(); assert.equal(ui.waiting.messages[0].type, 'APPLY_UPDATE'); assert.equal(ui.reloads, 0);
  ui.workerEvents.get('controllerchange')(); assert.equal(ui.reloads, 1);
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
