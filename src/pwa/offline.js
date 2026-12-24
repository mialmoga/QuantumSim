/**
 * offline.js — Descarga completa para usar QSim sin internet
 *
 * - Registra sw.js.
 * - Compara offline-files.json (lista ruta → hash) con lo ya guardado y baja
 *   solo lo que falta o cambió. Si se interrumpe, sigue donde se quedó.
 * - En datos móviles o con ahorro de datos NO baja solo: espera el tap.
 * - Botón 📥 en ⚙️ con el estado.
 *
 * En localhost no se activa (estorbaría al desarrollar). Para probarlo ahí:
 * abrir con ?offline=1
 */

import { t } from '../data/i18n.js';

const ROOT     = new URL('../../', import.meta.url);
const CACHE    = 'qsim-offline-v1';          // mismo nombre en sw.js
const LIST     = new URL('offline-files.json', ROOT).href;
const DONE     = new URL('__offline-done', ROOT).href;   // ruta → hash ya guardado
const DIRECT   = { 'x-qsim-direct': '1' };   // el service worker no toca estas peticiones
const PARALLEL = 2;                          // suave para el G24
const DELAY    = 8000;                       // deja arrancar la escena primero

let _state = 'idle';   // idle | pending | busy | ready | error
let _pct   = 0;
let _mb    = 0;

const isLocal   = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
const supported = 'serviceWorker' in navigator && 'caches' in window
    && (!isLocal || new URLSearchParams(location.search).has('offline'));

function _paint(state = _state) {
    _state = state;
    const btn = document.getElementById('offlineBtn');
    if (!btn) return;
    btn.style.display = '';
    btn.classList.toggle('active', state === 'ready');
    document.getElementById('offlineLabel').textContent =
        t(`settings.offline_${state}`, { pct: _pct, mb: _mb });
}

/** Lista a guardar, y qué falta. Sin red usa la última lista guardada. */
async function _check() {
    const cache = await caches.open(CACHE);
    let res = null;
    try { res = await fetch(LIST, { cache: 'no-cache', headers: DIRECT }); } catch { /* sin red */ }
    if (res?.ok) await cache.put(LIST, res.clone());
    else res = await cache.match(LIST);
    if (!res) return null;

    const { files } = await res.json();
    const done    = await (await cache.match(DONE))?.json() ?? {};
    const have    = new Set((await cache.keys()).map(r => r.url));
    const missing = files.filter(([path, , hash]) =>
        done[path] !== hash || !have.has(new URL(path, ROOT).href));
    _mb = Math.max(1, Math.round(missing.reduce((s, f) => s + f[1], 0) / 1e6));
    return { cache, done, missing };
}

async function _download() {
    if (_state === 'busy') return;
    _pct = 0;
    _paint('busy');
    try {
        const plan = await _check();
        if (!plan) return _paint('error');
        const { cache, done, missing } = plan;
        const total  = missing.reduce((s, f) => s + f[1], 0) || 1;
        const queue  = [...missing];
        const save   = () => cache.put(DONE, new Response(JSON.stringify(done)));
        let bytes = 0, count = 0, failed = 0;

        const worker = async () => {
            for (let f; (f = queue.shift());) {
                const [path, size, hash] = f;
                const url = new URL(path, ROOT).href;
                try {
                    const res = await fetch(url, { cache: 'no-cache', headers: DIRECT });
                    if (!res.ok) throw new Error(`HTTP ${res.status}`);
                    await cache.put(url, res);
                    done[path] = hash;
                } catch (err) {
                    failed++;
                    console.warn(`[Offline] ${path}: ${err.message}`);
                    if (failed >= 5) queue.length = 0;   // se fue la red: no insistir
                }
                bytes += size;
                _pct = Math.floor(bytes / total * 100);
                _paint('busy');
                if (++count % 40 === 0) await save();
            }
        };
        await Promise.all(Array.from({ length: PARALLEL }, worker));
        await save();
        if (!failed) navigator.storage?.persist?.();     // pedir que Android no lo borre
        _paint(failed ? 'error' : 'ready');
    } catch (err) {
        console.warn('[Offline]', err);                  // p. ej. sin espacio
        _paint('error');
    }
}

/**
 * Recarga del logo: vacía la copia local solo si de verdad hay internet.
 * Sin red, borrarla dejaría la app muerta.
 */
export async function forceReload() {
    try {
        const res = await fetch(new URL('site.webmanifest', ROOT), { cache: 'no-store', headers: DIRECT });
        if (res.ok && 'caches' in window)
            await Promise.all((await caches.keys()).map(n => caches.delete(n)));
    } catch { /* sin internet: conservar la copia */ }
    location.reload();
}

async function _init() {
    if (!supported) return;
    await navigator.serviceWorker.register(new URL('sw.js', ROOT));
    document.addEventListener('languageChanged', () => _paint());
    document.getElementById('offlineBtn')?.addEventListener('click', _download);

    await new Promise(r => setTimeout(r, DELAY));
    if (_state === 'busy') return;
    const plan = await _check();
    if (!plan)                return _paint('error');
    if (!plan.missing.length) return _paint('ready');
    const c = navigator.connection;
    if (c?.saveData || c?.type === 'cellular') return _paint('pending');
    _download();
}

_init().catch(err => console.warn('[Offline]', err));
