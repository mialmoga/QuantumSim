/**
 * Knobs.js — Mover desde QSim los parámetros de un shader de ShaderLab
 *
 * Un JSON de ShaderLab trae sus etapas (pipeline) con sus valores, y el shader ya
 * compilado con esos valores escritos como números. Aquí:
 *   knobsOf()  dice qué perillas tiene
 *   retune()   mueve una y devuelve otro JSON del mismo formato, recompilado
 *   live()     el mismo shader con los valores como uniforms, para que se mueva sin recompilar
 *
 * Si el shader se editó a mano y ya no coincide con sus etapas, se respeta tal cual y no
 * hay perillas: recompilarlo borraría lo escrito.
 */

import { compilePipeline } from '../../ShaderLab/js/pipeline.js';

const at     = file => new URL(`../../${file}`, import.meta.url);
const STAGES = ['point_size', 'sphere_pulse', 'blink', 'turbulence', 'disc_shape', 'brightness', 'color_grade',
    'fresnel_fake', 'phase_color', 'glow', 'especular_metal', 'alpha_curve'];

let _defs = null, _loading = null;
const _memo = new WeakMap(), _own = new Map();

/** Descarga las definiciones de las etapas. Mientras no se llame, live() no hace nada */
export function loadKnobs() {
    return _loading ??= Promise.all(STAGES.map(async k => [k, await (await fetch(at(`ShaderLab/shader_modules/${k}.json`))).json()]))
        .then(list => { _defs = Object.fromEntries(list); })
        .catch(e => { _loading = null; throw e; });
}

/** El shader de fábrica de la esfera de un elemento, o null */
export async function ownMaterial(symbol) {
    if (!_own.has(symbol)) {
        const res = await fetch(at(`src/materials/${symbol}.json`)).catch(() => null);
        _own.set(symbol, res?.ok ? { layer: 'sphere', ...await res.json() } : null);
    }
    return _own.get(symbol);
}

const hydrate = preset => preset.pipeline.map(s => ({ ...s, enabled: s.enabled !== false, def: _defs[s.key] }));
const bare    = s => s.replace(/\s+/g, '');
const target  = preset => preset.target === 'sphere' ? 'sphere' : 'orbital';

/** ¿Sus etapas dan de verdad el shader que trae? */
function faithful(preset) {
    if (!_defs || !preset?.pipeline?.length) return false;
    if (_memo.has(preset)) return _memo.get(preset);
    let ok = false;
    if (preset.pipeline.every(s => _defs[s.key] && !s.custom)) {
        const c = compilePipeline(hydrate(preset), target(preset));
        ok = bare(c.vert) === bare(preset.compiled.vert) && bare(c.frag) === bare(preset.compiled.frag);
    }
    _memo.set(preset, ok);
    return ok;
}

/** @returns {Array<{stage: number, key: string, name: string, params: Array}>} vacío si no se puede */
export function knobsOf(preset) {
    if (!faithful(preset)) return [];
    return preset.pipeline.flatMap((s, i) => s.enabled === false ? [] : [{
        stage: i, key: s.key, name: _defs[s.key].name,
        params: Object.entries(_defs[s.key].params ?? {}).map(([id, p]) => ({ id, ...p, val: s.params?.[id] ?? p.val })),
    }]);
}

/** Otro preset con esa perilla movida. No toca el original */
export function retune(preset, stage, param, value) {
    const next = { ...preset, pipeline: preset.pipeline.map((s, i) => i === stage ? { ...s, params: { ...s.params, [param]: value } } : s) };
    next.compiled = { ...preset.compiled, ...compilePipeline(hydrate(next), target(next)) };
    _memo.set(next, true);
    return next;
}

/** @returns {{vert, frag, values: Object}|null} */
export function live(preset) {
    if (!faithful(preset)) return null;
    const values = {}, list = hydrate(preset).map((n, i) => ({ ...n, i }));
    const { vert, frag } = compilePipeline(list, target(preset), n => n.def.glsl.replace(/\{\{(\w+)\}\}/g, (_, p) => {
        const name = `knob${n.i}_${p}`;
        values[name] = Number(n.params[p] ?? 0);
        return name;
    }));
    const decl = src => Object.keys(values).filter(k => src.includes(k)).map(k => `uniform float ${k};\n`).join('');
    return { vert: decl(vert) + vert, frag: decl(frag) + frag, values };
}

// ── Brillante ───────────────────────────────────────────────────────────────

/** Luz que da la esfera de un material: cuánto se enciman sus puntos y qué tan claro es cada uno */
function lightOf(preset, radius) {
    const p = Object.fromEntries((preset?.pipeline ?? []).filter(s => s.enabled !== false).map(s => [s.key, s.params]));
    const c = p.color_grade, f = p.fresnel_fake, b = p.brightness;
    if (!p.point_size || !b) return null;
    const tone = c ? (c.r + c.g + c.b) / 3 : 1;
    return {
        metal: !!f,                                          // su borde de luz ya viene intenso
        cover: p.point_size.sz * p.point_size.persp / radius,
        glow:  (b.bright * b.base * tone + (f ? f.rim * (f.r + f.g + f.b) / 3 : 0)) * (p.alpha_curve?.opacity ?? 1),
    };
}

// El que gustó: el oxígeno rojo con brillo 9 y tamaño 3.4. Los demás se igualan a su luz,
// porque los metales ya vienen intensos y con esos números quemarían la pantalla
const MODEL = { cover: 0.303 * 46.6 / 66 * 3.4, light: 0 };
MODEL.light = MODEL.cover ** 2 * 1.944 * 0.3 * 0.847 * 0.261 * 9 / 5 * 0.34;

/**
 * @param {Object} preset — material de su esfera
 * @param {number} radius — pm
 * @param {THREE.Color} color — con el que se pinta (lo claro necesita menos)
 * @returns {{bright: number, size: number}}
 */
export function shinyFor(preset, radius, color) {
    const m = lightOf(preset, radius);
    if (!m) return { bright: 9, size: 3.4 };
    const size = Math.min(3.4, Math.max(1.3, MODEL.cover / m.cover)), tone = Math.max((color.r + color.g + color.b) / 3, 0.15);
    // Uno blanco satura rojo, verde y azul a la vez; uno de color solo el suyo, y se le ve el tono
    const top = Math.max(color.r, color.g, color.b), hue = top > 0 ? (top - Math.min(color.r, color.g, color.b)) / top : 0;
    const bright = 5 * (0.22 + 0.78 * hue ** 4) * MODEL.light / ((size * m.cover) ** 2 * m.glow * tone);
    return { bright: +Math.min(m.metal ? 2 : 15, Math.max(0.3, bright)).toFixed(1), size: +size.toFixed(2) };
}
