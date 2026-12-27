import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const origin = 'https://crm.example.test';
const workerSource = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
const messageId = '15729e5c-7dbb-49fa-bfbe-a14762b124b1';
const json = value => JSON.parse(JSON.stringify(value));

function workerHarness() {
  const handlers = new Map(), notifications = [], fetched = [], opened = [], cacheWrites = [], removed = [], windows = [];
  let skipped = 0, claimed = 0, displayError = false;
  const self = {
    location: { origin },
    registration: { async showNotification(title, options) { if (displayError) throw new Error('permission revoked'); notifications.push({ title, options: json(options) }); } },
    clients: {
      async matchAll() { return windows; },
      async openWindow(url) { opened.push(url); return { url: new URL(url, origin).href }; },
      async claim() { claimed++; },
    },
    async skipWaiting() { skipped++; },
    addEventListener(name, handler) { handlers.set(name, handler); },
  };
  const stores = new Map();
  const caches = {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      return {
        async addAll(requests) { for (const request of requests) { const url = new URL(request.url); stores.get(name).set(url.pathname, 'PUBLIC_ASSET'); cacheWrites.push({ name, url: request.url, credentials: request.credentials }); } },
        async match(path) { return stores.get(name).has(path) ? new Response('PUBLIC_ASSET') : undefined; },
      };
    },
    async keys() { return [...stores.keys()]; },
    async delete(name) { removed.push(name); return stores.delete(name); },
  };
  class BrowserRequest extends Request { constructor(url, options) { super(new URL(url, origin), options); } }
  runInNewContext(workerSource, {
    self, caches, Request: BrowserRequest, Response, URL,
    fetch: async (...args) => { fetched.push(args); return new Response('PRIVATE_SENTINEL'); },
  });
  async function dispatch(name, values = {}) {
    const promises = [];
    handlers.get(name)?.({ waitUntil(value) { promises.push(value); }, ...values });
    await Promise.all(promises);
  }
  function client(url, { failsFocus = false, navigate = true } = {}) {
    const target = { url, focused: 0, navigations: [], messages: [],
      async focus() { if (failsFocus) throw new Error('window closed'); target.focused++; return target; },
      postMessage(message) { target.messages.push(json(message)); },
      ...(navigate ? { async navigate(destination) { target.navigations.push(destination); target.url = new URL(destination, origin).href; return target; } } : {}),
    };
    return target;
  }
  return { dispatch, handlers, notifications, fetched, opened, cacheWrites, removed, stores, windows, client,
    failDisplay() { displayError = true; }, get skipped() { return skipped; }, get claimed() { return claimed; } };
}

test('push event remains visible with closed app and uses only approved generic text and public branding', async () => {
  const sw = workerHarness();
  await sw.dispatch('push', { data: { json: () => ({ title: 'Pessoa privada', body: 'Texto privado 5511999999999', url: 'https://evil.example/steal', icon: 'https://evil.example/track.png', tag: messageId, actions: [{ action: 'delete', title: 'Excluir tudo' }] }) } });
  assert.equal(sw.notifications.length, 1);
  const notice = sw.notifications[0];
  assert.equal(notice.title, 'Nova mensagem no BazePay CRM');
  assert.equal(notice.options.body, 'Abra o aplicativo para consultar.');
  assert.equal(notice.options.icon, '/icons/icon-192.png');
  assert.equal(notice.options.badge, '/icons/icon-192.png');
  assert.equal(notice.options.tag, messageId);
  assert.deepEqual(notice.options.data, { url: '/' });
  assert.equal(notice.options.actions, undefined);
  assert.equal(notice.options.renotify, false);
  assert.equal(JSON.stringify(notice).includes('privad'), false);
  assert.equal(JSON.stringify(notice).includes('evil.example'), false);
  assert.equal(sw.fetched.length, 0);
  assert.equal(sw.cacheWrites.length, 0);
  assert.equal(sw.opened.length, 0);
});

test('empty, malformed and non-object push payloads still notify generically without parsing text into display', async () => {
  const sw = workerHarness();
  for (const data of [undefined, { json() { throw new SyntaxError('invalid JSON'); } }, { json: () => null }, { json: () => ['private text'] }, { json: () => 'private text' }]) {
    await sw.dispatch('push', { data });
  }
  assert.equal(sw.notifications.length, 5);
  assert.ok(sw.notifications.every(notice => notice.title === 'Nova mensagem no BazePay CRM' && notice.options.body === 'Abra o aplicativo para consultar.' && notice.options.tag === 'bazepay-crm-new-message'));
  assert.equal(sw.fetched.length, 0);
});

test('an explicit test payload shows only fixed test text while all other kinds remain generic message notices', async () => {
  const sw = workerHarness();
  await sw.dispatch('push', { data: { json: () => ({ kind: 'test', title: 'Nome privado', body: 'Texto privado', tag: messageId }) } });
  assert.equal(sw.notifications[0].title, 'Teste de notificação do BazePay CRM');
  assert.equal(sw.notifications[0].options.body, 'Este é um aviso de teste.');
  assert.equal(JSON.stringify(sw.notifications[0]).includes('privado'), false);
  for (const kind of ['TEST', 'message', '', 1, null]) await sw.dispatch('push', { data: { json: () => ({ kind }) } });
  assert.ok(sw.notifications.slice(1).every(notice => notice.title === 'Nova mensagem no BazePay CRM' && notice.options.body === 'Abra o aplicativo para consultar.'));
  assert.equal(sw.fetched.length, 0);
});

test('notification tags accept only opaque UUIDs and never phone numbers, text or unsafe URLs', async () => {
  const sw = workerHarness();
  for (const tag of ['5511999999999', 'Rafael Mendes', 'https://evil.example/', 'a'.repeat(2000)]) await sw.dispatch('push', { data: { json: () => ({ tag }) } });
  assert.ok(sw.notifications.every(notice => notice.options.tag === 'bazepay-crm-new-message'));
  await sw.dispatch('push', { data: { json: () => ({ messageId }) } });
  assert.equal(sw.notifications.at(-1).options.tag, messageId);
});

test('revoked notification permission is contained without background permission prompts or retries', async () => {
  const sw = workerHarness(); sw.failDisplay();
  await sw.dispatch('push');
  assert.equal(sw.notifications.length, 0);
  assert.equal(sw.fetched.length, 0);
  assert.equal(sw.opened.length, 0);
});

test('notification click focuses the existing root CRM without reloading drafts or opening another window', async () => {
  const sw = workerHarness();
  const other = sw.client('https://external.example/'), api = sw.client(`${origin}/api/bootstrap`), crm = sw.client(`${origin}/#inbox`);
  sw.windows.push(other, api, crm);
  let closed = 0;
  await sw.dispatch('notificationclick', { notification: { data: { url: 'https://evil.example/' }, close() { closed++; } } });
  assert.equal(closed, 1);
  assert.equal(crm.focused, 1);
  assert.deepEqual(crm.navigations, []);
  assert.equal(api.focused, 0);
  assert.equal(other.focused, 0);
  assert.deepEqual(sw.opened, []);
  assert.equal(sw.fetched.length, 0);
});

test('notification click preserves the index.html CRM and prefers app windows over navigation fallbacks', async () => {
  const sw=workerHarness(),offline=sw.client(`${origin}/offline.html`),app=sw.client(`${origin}/index.html?view=inbox#draft`);
  sw.windows.push(offline,app);
  await sw.dispatch('notificationclick',{notification:{data:{url:'/api/auth/logout'},close(){}}});
  assert.equal(app.focused,1);assert.deepEqual(app.navigations,[]);assert.equal(app.url,`${origin}/index.html?view=inbox#draft`);
  assert.equal(offline.focused,0);assert.deepEqual(offline.navigations,[]);assert.deepEqual(sw.opened,[]);assert.equal(sw.fetched.length,0);
});

test('root and index.html preserve the most recent matching app while login and signup paths still navigate safely', async () => {
  const sw=workerHarness(),index=sw.client(`${origin}/index.html`),root=sw.client(`${origin}/`);
  sw.windows.push(index,root);
  await sw.dispatch('notificationclick',{notification:{close(){}}});
  assert.equal(index.focused,1);assert.equal(root.focused,0);assert.deepEqual(index.navigations,[]);
  for(const path of ['/login','/cadastro','/offline.html']) {
    const fallback=workerHarness(),client=fallback.client(`${origin}${path}`);fallback.windows.push(client);
    await fallback.dispatch('notificationclick',{notification:{close(){}}});
    assert.deepEqual(client.navigations,['/']);assert.equal(client.focused,1);assert.deepEqual(fallback.opened,[]);assert.equal(fallback.fetched.length,0);
  }
});

test('notification click sanitizes same-origin non-app paths to the root and ignores payload actions and credential URLs', async () => {
  const sw = workerHarness();
  const credentials = sw.client('https://user:secret@crm.example.test/'), stale = sw.client(`${origin}/offline.html`);
  sw.windows.push(credentials, stale);
  await sw.dispatch('notificationclick', { action: 'delete', notification: { data: { url: '/api/auth/logout?force=1' }, close() {} } });
  assert.deepEqual(stale.navigations, ['/']);
  assert.equal(stale.focused, 1);
  assert.equal(credentials.focused, 0);
  assert.equal(sw.fetched.length, 0);
  assert.equal(sw.opened.length, 0);
});

test('notification click opens only the root when no usable same-origin window exists', async () => {
  const sw = workerHarness();
  sw.windows.push(sw.client('https://external.example/'), sw.client('javascript:alert(1)'), sw.client(`${origin}/api/events`, { navigate: false }));
  await sw.dispatch('notificationclick', { notification: { data: { url: 'javascript:alert(1)' }, close() {} } });
  assert.deepEqual(sw.opened, ['/']);
  assert.equal(sw.fetched.length, 0);
  assert.equal(sw.cacheWrites.length, 0);
});

test('a closed-window race still opens the CRM safely and notification dismissal is a no-op', async () => {
  const sw = workerHarness(); sw.windows.push(sw.client(`${origin}/`, { failsFocus: true }));
  await sw.dispatch('notificationclick', { notification: { close() {} } });
  assert.deepEqual(sw.opened, ['/']);
  await sw.dispatch('notificationclose', { notification: { data: { url: '/api/auth/logout' } } });
  assert.equal(sw.fetched.length, 0);
  assert.equal(sw.notifications.length, 0);
});

test('subscription changes notify only same-origin windows and never renew or transmit credentials from the worker', async () => {
  const sw = workerHarness();
  const crm = sw.client(`${origin}/`), external = sw.client('https://external.example/'); sw.windows.push(crm, external);
  await sw.dispatch('pushsubscriptionchange', { oldSubscription: { endpoint: 'https://private-push-endpoint.example/' }, newSubscription: { endpoint: 'https://new-private-push-endpoint.example/' } });
  assert.deepEqual(crm.messages, [{ type: 'PUSH_SUBSCRIPTION_CHANGED' }]);
  assert.deepEqual(external.messages, []);
  sw.windows.length = 0;
  await sw.dispatch('pushsubscriptionchange');
  assert.equal(sw.fetched.length, 0);
  assert.equal(sw.cacheWrites.length, 0);
  assert.equal(sw.notifications.length, 0);
});

test('push capabilities stay public while automatic installation and legacy apply activate the worker', async () => {
  const sw = workerHarness(); const replies = [];
  await sw.dispatch('install');
  assert.equal(sw.skipped, 1);
  assert.ok(sw.cacheWrites.every(write => /^bazepay-crm-public-v3-(?:[a-f0-9]{64}|public)$/.test(write.name) && write.credentials === 'omit' && (new URL(write.url).pathname === '/offline.html' || new URL(write.url).pathname.startsWith('/icons/'))));
  await sw.dispatch('message', { data: { type: 'GET_PUSH_CAPABILITIES' }, ports: [{ postMessage: value => replies.push(json(value)) }] });
  assert.deepEqual(replies, [{ type: 'PUSH_CAPABILITIES', push: true, version: 2 }]);
  assert.equal(sw.skipped, 1);
  sw.stores.set('bazepay-crm-public-v1', new Map()); sw.stores.set('other-app-cache', new Map());
  await sw.dispatch('activate');
  assert.ok(sw.removed.includes('bazepay-crm-public-v1'));
  assert.ok(!sw.removed.includes('other-app-cache'));
  assert.equal(sw.claimed, 1);
  assert.equal(sw.skipped, 1);
  await sw.dispatch('message', { data: { type: 'APPLY_UPDATE' } });
  assert.equal(sw.skipped, 2);
});
