// আল-ইহসান মাদারিস — Service Worker
// Blueprint v1.3: Custom SW (next-pwa ব্যবহার নয়)

const CACHE_VERSION = 'al-ihsan-v1';
const APP_SHELL_CACHE = `${CACHE_VERSION}-shell`;
const DATA_CACHE = `${CACHE_VERSION}-data`;

// App Shell — critical assets (30 দিন cache)
const APP_SHELL_URLS = [
  '/',
  '/login',
  '/dashboard',
  '/dashboard/madrasa-admin',
  '/offline',
];

// ============================================================
// INSTALL: App Shell cache করা
// ============================================================
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(APP_SHELL_CACHE).then((cache) => {
      return cache.addAll(APP_SHELL_URLS).catch((err) => {
        console.warn('[SW] App shell cache partial failure:', err);
      });
    }).then(() => self.skipWaiting())
  );
});

// ============================================================
// ACTIVATE: পুরনো cache মুছা
// ============================================================
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith('al-ihsan-') && key !== APP_SHELL_CACHE && key !== DATA_CACHE)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

// ============================================================
// FETCH: Cache strategy
// ============================================================
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Firebase API calls — never cache
  if (url.hostname.includes('firebaseio.com') ||
      url.hostname.includes('googleapis.com') ||
      url.hostname.includes('firebase.google.com') ||
      url.pathname.startsWith('/api/')) {
    return; // browser handle করবে
  }

  // Static assets — Cache First (30 দিন)
  if (
    url.pathname.startsWith('/_next/static/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname.endsWith('.png') ||
    url.pathname.endsWith('.svg') ||
    url.pathname.endsWith('.ico')
  ) {
    event.respondWith(cacheFirst(request, APP_SHELL_CACHE));
    return;
  }

  // Navigation (HTML pages) — Network First, fallback to cache
  if (request.mode === 'navigate') {
    event.respondWith(networkFirstWithFallback(request));
    return;
  }

  // Everything else — Network First
  event.respondWith(networkFirst(request, DATA_CACHE));
});

// ============================================================
// Cache Strategies
// ============================================================

async function cacheFirst(request, cacheName) {
  const cached = await caches.match(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(cacheName);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    return new Response('Offline', { status: 503 });
  }
}

async function networkFirst(request, cacheName) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(cacheName);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    const cached = await caches.match(request);
    return cached || new Response('Offline', { status: 503 });
  }
}

async function networkFirstWithFallback(request) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(APP_SHELL_CACHE);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    // অফলাইনে cached page দাও
    const cached = await caches.match(request);
    if (cached) return cached;
    // Dashboard-এর fallback
    const dashboardCache = await caches.match('/dashboard');
    if (dashboardCache) return dashboardCache;
    // শেষ fallback
    return caches.match('/') || new Response('অফলাইন — নেট সংযোগ নেই', {
      status: 503,
      headers: { 'Content-Type': 'text/html; charset=utf-8' }
    });
  }
}

// ============================================================
// Background Sync — নেট ফিরলে offline queue process
// ============================================================
self.addEventListener('sync', (event) => {
  if (event.tag === 'al-ihsan-sync') {
    event.waitUntil(notifyClientsToSync());
  }
});

async function notifyClientsToSync() {
  const clients = await self.clients.matchAll({ type: 'window' });
  clients.forEach((client) => {
    client.postMessage({ type: 'SYNC_REQUESTED' });
  });
}

// Online event-এ clients-কে জানানো
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
