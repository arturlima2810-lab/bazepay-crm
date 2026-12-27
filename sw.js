'use strict';

// This cache contains public branding and a generic offline page only.
// Never put authenticated HTML, API responses, media or user data in CacheStorage.
const CACHE_PREFIX = 'bazepay-crm-public-';
const APP_VERSION = '__CRM_APP_VERSION__';
const CACHE_NAME = `${CACHE_PREFIX}v3-${/^[a-f0-9]{64}$/i.test(APP_VERSION) ? APP_VERSION.toLowerCase() : 'public'}`;
const OFFLINE_URL = '/offline.html';
const PUBLIC_ASSETS = new Set([
  OFFLINE_URL,
  '/icons/icon-192.png', '/icons/icon-512.png',
  '/icons/icon-maskable-192.png', '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png',
]);
const PUSH_TITLE = 'Nova mensagem no BazePay CRM';
const PUSH_BODY = 'Abra o aplicativo para consultar.';
const TEST_TITLE = 'Teste de notificação do BazePay CRM';
const TEST_BODY = 'Este é um aviso de teste.';
const OPAQUE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function crmClient(client) {
  try {
    const url = new URL(client.url);
    return url.origin === self.location.origin && !url.username && !url.password ? url : null;
  } catch { return null; }
}
const crmAppPath=url=>url?.pathname==='/' || url?.pathname==='/index.html';

// Push data never supplies display text, images, destinations, actions or API
// parameters. Even malformed/data-less pushes remain user-visible and generic.
self.addEventListener('push', event => {
  event.waitUntil((async () => {
    let payload = {};
    try {
      const value = event.data?.json();
      if (value && typeof value === 'object' && !Array.isArray(value)) payload = value;
    } catch {}
    const id = [payload.tag, payload.messageId].find(value => typeof value === 'string' && OPAQUE_ID.test(value));
    const isTest = payload.kind === 'test';
    try {
      await self.registration.showNotification(isTest ? TEST_TITLE : PUSH_TITLE, {
        body: isTest ? TEST_BODY : PUSH_BODY,
        icon: '/icons/icon-192.png',
        badge: '/icons/icon-192.png',
        lang: 'pt-BR',
        dir: 'ltr',
        tag: id || 'bazepay-crm-new-message',
        data: { url: '/' },
        renotify: false,
        requireInteraction: false,
      });
    } catch {
      // Permission may have been revoked in the OS. Never ask for permission or
      // retry notifications from a background worker.
    }
  })());
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // Prefer the already open CRM: focusing it keeps active drafts and playback.
    const ordered = [...windows].sort((a, b) => Number(crmAppPath(crmClient(b))) - Number(crmAppPath(crmClient(a))));
    for (const client of ordered) {
      const url = crmClient(client);
      if (!url || typeof client.focus !== 'function') continue;
      try {
        if (!crmAppPath(url)) {
          if (typeof client.navigate !== 'function') continue;
          const navigated = await client.navigate('/');
          if (!navigated) continue;
          return await navigated.focus();
        }
        return await client.focus();
      } catch { /* A window may have closed while the notification was clicked. */ }
    }
    if (self.clients.openWindow) return self.clients.openWindow('/');
  })().catch(() => {}));
});
self.addEventListener('notificationclose', () => {
  // Dismissal is final: no requeue, network request or notification resurrection.
});
self.addEventListener('pushsubscriptionchange', event => {
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) if (crmClient(client)) client.postMessage({ type: 'PUSH_SUBSCRIPTION_CHANGED' });
    // When no window is open the authenticated app checks its subscription on
    // next launch. The worker holds no account credentials or signing keys.
  })().catch(() => {}));
});

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll([...PUBLIC_ASSETS].map(path => new Request(path, { credentials: 'omit', cache: 'reload' })))).then(() => self.skipWaiting()));
  // Automatic activation changes only public assets. The page preserves active work before reloading.
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME).map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});
self.addEventListener('message', event => {
  if (['GET_PUSH_CAPABILITIES', 'PUSH_CAPABILITIES'].includes(event.data?.type)) {
    event.ports?.[0]?.postMessage({ type: 'PUSH_CAPABILITIES', push: true, version: 2 });
    return;
  }
  if (event.data?.type === 'APPLY_UPDATE') event.waitUntil(self.skipWaiting());
});
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || request.method !== 'GET') return;
  if (url.pathname === '/api' || url.pathname.startsWith('/api/') || request.headers.has('authorization') || request.headers.has('range')) {
    event.respondWith(fetch(request, { cache: 'no-store' }));
    return;
  }
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request, { cache: 'no-store' }).catch(async () => {
      const cache = await caches.open(CACHE_NAME);
      return await cache.match(OFFLINE_URL) || new Response('Conexão indisponível. Reconecte-se e recarregue o CRM.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
    }));
    return;
  }
  if (PUBLIC_ASSETS.has(url.pathname) && !url.search) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(url.pathname);
      if (cached) return cached;
      // No runtime cache writes: even an unexpected server response stays private.
      return fetch(request, { cache: 'no-store' });
    })());
  }
});
