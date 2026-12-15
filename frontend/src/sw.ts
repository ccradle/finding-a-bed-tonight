/// <reference lib="webworker" />
import { precacheAndRoute } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { NetworkFirst } from 'workbox-strategies';
import { API_CACHE, PURGE_MESSAGE, apiCacheKey, purgeApiCache } from './services/deviceData';

declare let self: ServiceWorkerGlobalScope;

// Precache static assets (injected by vite-plugin-pwa)
precacheAndRoute(self.__WB_MANIFEST);

// Runtime cache: GET /api/v1/* — NetworkFirst with 5-second timeout
// Offline resilience for mutations (POST/PATCH) is handled entirely by the
// app-level IndexedDB queue (offlineQueue.ts), not by the service worker.
// This avoids dual-queue deduplication complexity and keeps offline behavior
// fully testable in Playwright. See design.md "Architecture decision: single queue".
//
// IMPORTANT: SSE (notifications/stream) is EXCLUDED from service worker routing.
// Workbox strategies are incompatible with SSE streaming responses — the SW gets
// stuck in a "busy" state holding the connection open, preventing new SW versions
// from activating (Workbox issue #2692). The SSE connection must pass through
// to the network directly without SW interception.
//
// Copies are keyed by user and access (services/deviceData.ts), and requests without a
// signed-in user are not routed here, so one user is never served another user's copy.
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.delete('api-cache')); // copies from before they were keyed by user
});

// Goes up at every sign-in and sign-out. An answer to a request from an earlier session is not stored.
let session = 0;
self.addEventListener('message', (event) => {
  if (event.data !== PURGE_MESSAGE) return;
  session += 1;
  event.waitUntil(purgeApiCache());
});

registerRoute(
  ({ url, request }) =>
    url.pathname.startsWith('/api/v1/') &&
    request.method === 'GET' &&
    !url.pathname.includes('/notifications/stream') &&
    apiCacheKey(url.href, request.headers.get('Authorization')) !== null,
  new NetworkFirst({
    cacheName: API_CACHE,
    networkTimeoutSeconds: 5,
    plugins: [
      {
        cacheKeyWillBeUsed: async ({ request }) =>
          apiCacheKey(request.url, request.headers.get('Authorization')) ?? request,
        handlerWillStart: async ({ state }) => { if (state) state.session = session; },
        cacheWillUpdate: async ({ response, state }) => {
          // Only cache successful responses, and only for the session that asked
          return response && response.status === 200 && state?.session === session ? response : null;
        },
      },
    ],
  })
);
