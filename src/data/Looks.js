/**
 * Looks.js — Cómo se ve cada "actor"
 *
 * Una apariencia (look) es el perfil de QuantumView de siempre, más color y parpadeo:
 *   {
 *     version, element,
 *     color:     '#rrggbb' | null,                       color de la esfera y la superficie
 *     tuning:    { global:     { bright, size, speed, amp, edge, blink },
 *                  sphere:     { bright, size, speed },            solo la esfera; si falta, usa global
 *                  perOrbital: { '3s_m+0': { bright, size, speed, color } } },
 *     layers:    { orbitals: { '3s_m+0': false }, layers: { nucleus: false } },
 *     materials: { sphere, core, semi, valence }         JSON de ShaderLab, tal cual
 *   }
 * Lo que no viene se queda como en el diseño original.
 *
 * Dos niveles: por elemento (se guarda en el navegador; QuantumView y el simulador ven
 * lo mismo) y por átomo (atom.look, vive en la escena). El del átomo va encima.
 *
 * Los objetos no se modifican: cada cambio crea otro. Por eso basta comparar con ===
 * para saber si algo cambió.
 */

const KEY = 'qsim_looks_v1';

export const TUNE = { bright: 5, size: 1, speed: 1, amp: 0.25, edge: 0.15, blink: 0 };
const SPLIT = ['bright', 'size', 'speed'];      // lo que la esfera puede tener distinto de las nubes
export const LAYERS = ['sphere', 'core', 'semi', 'valence'];

class _Looks {

    constructor() {
        this._byElement = new Map();           // las propias, guardadas en el navegador
        this._scene     = null;                // las de la escena de una clase, si hay una abierta
        this._merged    = new WeakMap();       // look de átomo → { base, out }
        this._listeners = new Set();
        this.rev = 0;                          // sube con cada cambio
        this._read();
        // Otra pestaña (QuantumView) guardó algo
        globalThis.addEventListener?.('storage', e => {
            if (e.key !== KEY) return;
            const before = new Map(this._byElement);
            this._read();
            // Con una clase abierta, lo recién guardado allá también se ve aquí
            if (this._scene) for (const s of new Set([...before.keys(), ...this._byElement.keys()])) {
                const now = this._byElement.get(s) ?? null;
                if (JSON.stringify(now) !== JSON.stringify(before.get(s) ?? null)) now ? this._scene.set(s, now) : this._scene.delete(s);
            }
            this._emit(null);
        });
    }

    /** Apariencia guardada de un elemento, o null si es la original */
    element(symbol) { return (this._scene ?? this._byElement).get(symbol) ?? null; }

    /**
     * Usa las apariencias de una escena sin tocar las propias. null: volver a las propias.
     * @param {Object|null} looks — { Na: look, … }
     */
    useScene(looks) {
        if (!looks && !this._scene) return;
        this._scene = looks ? new Map(Object.entries(looks)) : null;
        this._emit(null);
    }

    /** @returns {boolean} false si el navegador no dejó guardarla */
    setElement(symbol, look) {
        look = isEmpty(look) ? null : { version: '1.1', ...look, element: symbol };
        const to = this._scene ?? this._byElement;
        look ? to.set(symbol, look) : to.delete(symbol);
        this._emit(symbol);
        return this._scene ? true : this._write();
    }

    setAtom(atom, look) {
        atom.look = isEmpty(look) ? null : look;
        this._emit(atom.symbol);
    }

    /** La apariencia final de un átomo: la del elemento con la suya encima */
    of(atom) {
        const base = this.element(atom.symbol), own = atom.look ?? null;
        if (!own || !base) return own ?? base;
        const memo = this._merged.get(own);
        if (memo?.base === base) return memo.out;
        const out = merge(base, own);
        this._merged.set(own, { base, out });
        return out;
    }

    /** Las que se están viendo */
    all() { return Object.fromEntries(this._scene ?? this._byElement); }

    /** @param {(symbol: string|null) => void} fn — null: pudo cambiar cualquiera */
    onChange(fn) { this._listeners.add(fn); }

    _emit(symbol) { this.rev++; for (const fn of this._listeners) fn(symbol); }

    _read() {
        this._byElement.clear();
        try {
            for (const [s, l] of Object.entries(JSON.parse(localStorage.getItem(KEY)) ?? {})) this._byElement.set(s, l);
        } catch { /* sin permiso o dañado: apariencia original */ }
    }

    _write() {
        try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(this._byElement))); return true; }
        catch (e) { console.warn('[Looks] No se pudo guardar:', e.message); return false; }
    }
}

// ── Leer y editar ───────────────────────────────────────────────────────────

export const isEmpty = l => !l || !(l.color
    || Object.keys(l.tuning?.global ?? {}).length || Object.keys(l.tuning?.sphere ?? {}).length || Object.keys(l.tuning?.perOrbital ?? {}).length
    || Object.keys(l.layers?.orbitals ?? {}).length || Object.keys(l.layers?.layers ?? {}).length
    || LAYERS.some(k => l.materials?.[k]));

export function merge(a, b) {
    const deep = (x = {}, y = {}) => {
        const out = { ...x };
        for (const [k, v] of Object.entries(y)) out[k] = { ...x[k], ...v };
        return out;
    };
    // Lo que b dice en general manda sobre lo que a decía solo de la esfera
    const sphere = { ...a.tuning?.sphere };
    for (const k of Object.keys(b.tuning?.global ?? {})) delete sphere[k];
    Object.assign(sphere, b.tuning?.sphere);
    return {
        ...a, ...b,
        color:     b.color ?? a.color ?? null,
        tuning:    { global: { ...a.tuning?.global, ...b.tuning?.global }, ...(Object.keys(sphere).length && { sphere }), perOrbital: deep(a.tuning?.perOrbital, b.tuning?.perOrbital) },
        layers:    { orbitals: { ...a.layers?.orbitals, ...b.layers?.orbitals }, layers: { ...a.layers?.layers, ...b.layers?.layers } },
        materials: Object.fromEntries(LAYERS.map(k => [k, b.materials?.[k] ?? a.materials?.[k] ?? null])),
    };
}

/** @param {string} [part] — 'sphere': lo que vale para la esfera */
export const tune = (look, param, part) =>
    (part === 'sphere' ? look?.tuning?.sphere?.[param] : undefined) ?? look?.tuning?.global?.[param] ?? TUNE[param];

export const orbitalVisible = (look, key, layer) =>
    look?.layers?.orbitals?.[key] ?? look?.layers?.layers?.[layer] ?? true;

export const nucleusVisible = look => look?.layers?.layers?.nucleus ?? true;

/** Ajuste propio de un orbital. Acepta también reglas por subcapa o por capa */
export function orbitalTune(look, { orbKey, subshell, layer }) {
    const p = look?.tuning?.perOrbital;
    return p ? { ...p[layer], ...p[subshell], ...p[orbKey] } : {};
}

export const withColor   = (l, color) => merge({ ...l, color: null }, { color });
/** @param {string} [part] — 'sphere' o 'clouds': mueve solo esa parte. Sin él, las dos */
export function withTune(l, param, v, part) {
    if (!part || !SPLIT.includes(param)) return merge(l ?? {}, { tuning: { global: { [param]: v } } });
    if (part === 'sphere') return merge(l ?? {}, { tuning: { sphere: { [param]: v } } });
    return merge(l ?? {}, { tuning: { global: { [param]: v }, sphere: { [param]: tune(l, param, 'sphere') } } });   // la esfera se queda como estaba
}

/**
 * Esfera encendida: puntos grandes que se enciman y brillan. Pesa más en pantalla.
 * @param {{bright, size}|null} shiny — de Knobs.shinyFor(); null la apaga
 */
export const withShiny = (l, shiny) => merge(l ?? {}, { tuning: { sphere: shiny ?? { bright: TUNE.bright, size: TUNE.size } } });
export const isShiny   = (l, shiny) => !!shiny && Math.abs((l?.tuning?.sphere?.size ?? 0) - shiny.size) < 0.01;
export const withOrbital = (l, key, param, v) => merge(l ?? {}, { tuning: { perOrbital: { [key]: { [param]: v } } } });
export const withVisible = (l, keys, v) => merge(l ?? {}, { layers: { orbitals: Object.fromEntries(keys.map(k => [k, v])) } });
export const withNucleus = (l, v) => merge(l ?? {}, { layers: { layers: { nucleus: v } } });
export function withMaterial(l, layer, preset) {
    const out = merge(l ?? {}, {});
    out.materials[layer] = preset ?? null;
    return out;
}

/** A qué capa va un JSON de ShaderLab */
export const materialLayer = preset =>
    preset.target === 'sphere' ? 'sphere' : LAYERS.includes(preset.layer) ? preset.layer : 'valence';

// ── Archivo ─────────────────────────────────────────────────────────────────

/**
 * Una apariencia que viene de fuera: deja pasar solo lo que se entiende
 * @returns {Object|null} null si no queda nada
 */
export function cleanLook(j) {
    if (!j || typeof j !== 'object') return null;
    const color = c => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? c : undefined;
    const nums  = o => Object.fromEntries(Object.entries(o ?? {}).filter(([k, v]) => k in TUNE && Number.isFinite(v)));
    const flags = o => Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => typeof v === 'boolean'));
    const out = {
        color:  color(j.color) ?? null,
        tuning: { global: nums(j.tuning?.global), sphere: Object.fromEntries(Object.entries(nums(j.tuning?.sphere)).filter(([k]) => SPLIT.includes(k))), perOrbital: {} },
        layers: { orbitals: flags(j.layers?.orbitals), layers: flags(j.layers?.layers) },
        materials: Object.fromEntries(LAYERS.map(k => {
            const m = j.materials?.[k];
            return [k, typeof m?.compiled?.vert === 'string' && typeof m.compiled.frag === 'string' ? m : null];
        })),
    };
    for (const [k, v] of Object.entries(j.tuning?.perOrbital ?? {})) {
        const own = { ...nums(v), ...(color(v?.color) && { color: v.color }) };
        if (Object.keys(own).length) out.tuning.perOrbital[k] = own;
    }
    return isEmpty(out) ? null : out;
}

/** @throws {Error} si no es un perfil ni un shader */
export function parseLook(text) {
    const j = JSON.parse(text);
    if (j.compiled?.vert && j.compiled?.frag) return { shader: j };
    if (j.tuning || j.layers || j.materials || j.color) return { look: cleanLook(j) ?? {} };
    throw new Error('formato');
}

export function downloadLook(symbol, look) {
    const a = Object.assign(document.createElement('a'), {
        href: URL.createObjectURL(new Blob([JSON.stringify({ version: '1.1', created: new Date().toISOString(), ...look, element: symbol }, null, 2)], { type: 'application/json' })),
        download: `apariencia_${symbol}.json`,
    });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export const Looks = new _Looks();
