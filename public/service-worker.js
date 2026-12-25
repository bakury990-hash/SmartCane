const SHELL_CACHE = 'smart-cane-shell-v3';
const RUNTIME_CACHE = 'smart-cane-runtime-v1';
const BASE_URL = new URL('./', self.registration.scope);
const SHELL_FILES = [
  './',
  './index.html',
  './manifest.json',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png'
].map((path) => new URL(path, BASE_URL).href);

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const response = await fetch(new URL('./index.html', BASE_URL));
      if (!response.ok) throw new Error(`Could not fetch app shell: HTTP ${response.status}`);
      const html = await response.text();
      const bundledFiles = [...html.matchAll(/\b(?:src|href)="([^"]+\.(?:js|css)(?:\?[^"]*)?)"/g)]
        .map((match) => new URL(match[1], BASE_URL).href);
      const cache = await caches.open(SHELL_CACHE);
      await cache.addAll([...new Set([...SHELL_FILES, ...bundledFiles])]);
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key.startsWith('smart-cane-') && ![SHELL_CACHE, RUNTIME_CACHE].includes(key))
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;

  const navigation = request.mode === 'navigate';
  event.respondWith((async () => {
    const cached = await caches.match(request);
    if (cached) return cached;
    try {
      const response = await fetch(request);
      if (response.ok) {
        const cache = await caches.open(RUNTIME_CACHE);
        await cache.put(request, response.clone());
      }
      return response;
    } catch {
      if (navigation) {
        const fallback = await caches.match(new URL('./index.html', BASE_URL).href);
        if (fallback) return fallback;
      }
      return new Response('This resource is not available offline. Prepare offline files while online.', {
        status: 503,
        statusText: 'Offline resource not cached',
        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
      });
    }
  })());
});
