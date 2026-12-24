/**
 * sw.js — Service Worker de QuantumSim (modo sin internet)
 *
 * Con internet: el código siempre viene de la red, así lo que subes a GitHub
 * se ve al recargar. Sin internet (o con red muy lenta): sale de la copia local.
 *
 * Lo pesado que casi nunca cambia (orbitales, fuente, MediaPipe, Three.js)
 * sale primero de la copia local.
 *
 * La descarga completa la hace src/pwa/offline.js, no este archivo.
 */

const CACHE       = 'qsim-offline-v1';   // mismo nombre en src/pwa/offline.js
const NET_TIMEOUT = 2500;                // ms de espera antes de usar la copia
const SLOW_WINDOW = 30_000;              // ms sin volver a esperar a una red mala

const HEAVY = /\.(bin|tflite|wasm|data|woff2)$|\/components\/mediapipe\/|\/lib\//;
const SKIP  = /\/DOCS\/|\.zip$/;

let badNetUntil = 0;

self.addEventListener('install',  () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil((async () => {
    for (const n of await caches.keys())
        if (n.startsWith('qsim-offline-') && n !== CACHE) await caches.delete(n);
    await self.clients.claim();
})()));

self.addEventListener('fetch', e => {
    const req = e.request;
    if (req.method !== 'GET' || req.headers.has('range')) return;
    if (req.headers.has('x-qsim-direct')) return;            // offline.js habla directo con la red
    const url = new URL(req.url);
    if (url.origin !== self.location.origin || SKIP.test(url.pathname)) return;

    // Clave limpia: sin ?query ni #hash, y '/' equivale a index.html
    const key = url.origin + url.pathname.replace(/\/$/, '/index.html');
    e.respondWith(HEAVY.test(url.pathname) ? cacheFirst(e, key) : networkFirst(e, key));
});

async function fromNetwork(e, key, cache) {
    const res = await fetch(e.request);
    if (res.status === 200 && !res.redirected) {
        const copy = res.clone();
        e.waitUntil(cache.put(key, copy).catch(() => { /* sin espacio */ }));
    }
    return res;
}

const noNet = () => new Response('', { status: 504, statusText: 'Sin internet' });

async function cacheFirst(e, key) {
    const cache = await caches.open(CACHE);
    return await cache.match(key) ?? fromNetwork(e, key, cache).catch(noNet);
}

async function networkFirst(e, key) {
    const cache  = await caches.open(CACHE);
    const cached = await cache.match(key);
    if (!cached) return fromNetwork(e, key, cache).catch(noNet);
    if (Date.now() < badNetUntil) return cached;

    const net = fromNetwork(e, key, cache).catch(() => null);
    e.waitUntil(net);
    let timer;
    const res = await Promise.race([
        net,
        new Promise(r => { timer = setTimeout(r, NET_TIMEOUT, null); }),
    ]);
    clearTimeout(timer);
    if (!res) { badNetUntil = Date.now() + SLOW_WINDOW; return cached; }
    return res.status >= 500 ? cached : res;
}
