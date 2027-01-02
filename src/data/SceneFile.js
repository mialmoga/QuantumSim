/**
 * SceneFile.js — Guardar una escena completa y volver a ella
 *
 *   captureScene(ctx)          → objeto JSON
 *   restoreScene(ctx, scene)   → deja el simulador en pausa, tal como estaba
 *
 * Se guarda lo que define la física: posiciones, velocidades, carga, enlaces con su
 * energía y la geometría de reposo de cada molécula y cristal. Esto último importa: el
 * motor la aprende de las posiciones la primera vez que ve una molécula, y una escena
 * puede capturarse a media vibración.
 *
 * Los átomos y enlaces se nombran por su lugar en la lista, no por id: los id son de la
 * sesión en que se creó.
 */

import * as THREE from 'three';
import { Looks, cleanLook } from './Looks.js';
import { ElementLoader }    from './ElementLoader.js';

const MAX_ATOMS = 3000;
const THUMB     = 160;

const num   = (v, d = 0) => Number.isFinite(+v) ? +v : d;
const round = (v, n) => Number(v.toFixed(n));
const xyz   = (v, n) => [round(v.x, n), round(v.y, n), round(v.z, n)];

/** Controles de física, geometría, Lab y temperatura */
const controls = () => [...document.querySelectorAll('#panel-left input[id]')];

/** Lo que marcan ahora */
export const readControls = () => Object.fromEntries(controls().map(e => [e.id, e.type === 'checkbox' ? e.checked : +e.value]));

// ── Guardar ─────────────────────────────────────────────────────────────────

/**
 * @param {{world, qr}} ctx
 * @param {boolean} [bare] — sin miniatura ni apariencias, para mandarla a un alumno
 */
export function captureScene({ world, qr }, bare = false) {
    const atoms = [...world.atoms.values()], at = new Map(atoms.map((a, i) => [a, i]));
    const bonds = [...world.bonds.values()].filter(b => !b.broken && b.targetProgress > 0);
    const slot  = new Map(bonds.map((b, i) => [b.id, i]));

    // 'id1_id2' → [lugar1, lugar2, valor]
    const rest = memo => [...(memo ?? [])].map(([k, v]) => [...k.split('_').map(id => slot.get(+id)), round(v, 2)])
        .filter(([a, b]) => a !== undefined && b !== undefined);

    return {
        atoms: atoms.map(a => {
            const out = { el: a.symbol, p: xyz(a.position, 2) };
            if (a.velocity.lengthSq() > 0) out.v = xyz(a.velocity, 6);
            if (a._warm) out.warm = 1;
            if (a.charge) out.q = a.charge;
            if (a.isotope) out.iso = a.isotope;
            if (world.held.get(a) ?? a.frozen) out.frozen = 1;
            if (a.look)   out.look = a.look;
            const angles = rest(a._angleRef), lattice = rest(a._latticeRef);
            if (angles.length)  out.angles  = angles;
            if (lattice.length) out.lattice = lattice;
            return out;
        }),
        bonds: bonds.map(b => {
            const out = { a: at.get(b.atomA), b: at.get(b.atomB), type: b.type, order: b.order,
                pm: round(b.equilibriumLength, 2), eV: round(b.deEV, 4), k: b.morseA };
            if (b.lattice)  out.lattice  = 1;
            if (b.designed) out.designed = 1;
            if (b.ageFs !== undefined) out.age = Math.round(b.ageFs);
            return out;
        }),
        controls: readControls(),
        params:   { ...world.params },
        thermal:  { ...world.thermal },
        time:     Math.round(world.engine.time),
        temperature: round(world.engine.temperature, 1),
        camera: {
            p: xyz(qr.camera.position, 1), target: xyz(qr.controls.target, 1),
            aspect: round(qr.camera.aspect, 3), fog: qr.scene.fog?.density ?? null,
        },
        looks: bare ? {} : Looks.all(),
        thumb: bare ? null : _thumb(qr),
    };
}

function _thumb(qr) {
    try {
        qr.composer ? qr.composer.render() : qr.renderer.render(qr.scene, qr.camera);
        const src = qr.renderer.domElement, side = Math.min(src.width, src.height);
        const c = document.createElement('canvas');
        c.width = c.height = THUMB;
        c.getContext('2d').drawImage(src, (src.width - side) / 2, (src.height - side) / 2, side, side, 0, 0, THUMB, THUMB);
        return c.toDataURL('image/jpeg', 0.7);
    } catch { return null; }
}

// ── Volver ──────────────────────────────────────────────────────────────────

/** @param {{world, qr, clear: () => void}} ctx — keepView: conserva cámara y apariencias */
export async function restoreScene({ world, qr, clear }, scene, { keepView = false } = {}) {
    document.getElementById('modeDesign')?.click();
    clear();
    if (!keepView) Looks.useScene(scene.looks);
    restoreControls(scene.controls);

    const auto = world.params.autoBond, sound = world._onBondCreated;
    world.params.autoBond = false;
    world._onBondCreated  = null;                      // no son enlaces nuevos: sin sonido
    try {
        const atoms = [];
        for (const s of scene.atoms) {
            const a = await world.addAtom(s.el, { x: s.p[0], y: s.p[1], z: s.p[2] },
                { frozen: !!s.frozen, charge: s.q ?? 0, look: s.look ?? null, isotope: s.iso ?? null });
            if (s.v) a.velocity.set(...s.v);
            a._warm = !!s.warm;
            atoms.push(a);
        }
        const bonds = scene.bonds.map(s => {
            const b = world.addBond(atoms[s.a], atoms[s.b], { type: s.type, order: s.order, lattice: !!s.lattice,
                equilibrium: s.pm, deEV: s.eV, morseA: s.k });
            if (!b) return null;
            b.designed = !!s.designed;
            b.ageFs    = s.age;
            b.snapFormed();
            return b;
        });
        scene.atoms.forEach((s, i) => {
            const memo = list => new Map(list.filter(([p, q]) => bonds[p] && bonds[q]).map(([p, q, v]) => [`${bonds[p].id}_${bonds[q].id}`, v]));
            if (s.angles)  atoms[i]._angleRef   = memo(s.angles);
            if (s.lattice) atoms[i]._latticeRef = memo(s.lattice);
            atoms[i]._bondFlash = 0;
        });
    } finally {
        world.params.autoBond = auto;
        world._onBondCreated  = sound;
    }

    world.params.recipe = '';                          // una escena vieja no lo trae
    // Lo que un botón pudo dejar entre dos marcas del slider
    for (const [k, v] of Object.entries(scene.params ?? {})) if (typeof v === typeof world.params[k]) world.params[k] = v;
    for (const [k, v] of Object.entries(scene.thermal ?? {})) if (k in world.thermal) world.thermal[k] = v;
    // Escenas de antes guardaron esta palomita apagada con la fuerza prendida: manda la fuerza
    const lj = document.getElementById('lennardJonesToggle');
    if (lj) lj.checked = world.params.ljEnabled;
    document.getElementById(world.params.reactionMode === 'realistic' ? 'modeRealistic' : 'modeDidactic')?.click();
    world.engine.reset(scene.time ?? 0, scene.temperature ?? 0);
    world.setBondsVisible(world.params.bondsVisible);
    world.syncMeshes();
    if (scene.camera && !keepView) applyCamera(qr, scene.camera);
}

/** Mueve solo los que cambian */
export function restoreControls(saved = {}) {
    // Primero los sliders: encender una pared usa la temperatura que ya marque el suyo
    for (const type of ['range', 'checkbox']) for (const e of controls()) {
        if (e.type !== type || !(e.id in saved)) continue;
        if (type === 'range') { if (+e.value === saved[e.id]) continue; e.value = saved[e.id]; e.dispatchEvent(new Event('input')); }
        else if (e.checked !== !!saved[e.id]) { e.checked = !!saved[e.id]; e.dispatchEvent(new Event('change')); }
    }
}

/** La misma vista en otra pantalla: en una más angosta se aleja para que quepa lo mismo */
/** @param {number} k — 1: de golpe; menos: acercarse poco a poco */
export function applyCamera({ camera, controls, scene }, cam, k = 1) {
    const target = new THREE.Vector3(...cam.target), away = new THREE.Vector3(...cam.p).sub(target);
    away.multiplyScalar(Math.min(1, cam.aspect || 1) / Math.min(1, camera.aspect));
    camera.position.lerp(away.add(target), k);
    controls.target.lerp(target, k);
    if (scene.fog && cam.fog) scene.fog.density = cam.fog;
    controls.update();
}

// ── Archivo de clase ────────────────────────────────────────────────────────

const FORMAT = 'qsim-clase';

export const newClass = title => ({ format: FORMAT, version: 1, id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    title, created: new Date().toISOString(), scenes: [] });

/**
 * Lee un .qsim. Viene de otra persona: solo pasa lo que se entiende.
 * @throws {Error} si no es una clase
 */
export function parseClass(text) {
    const j = JSON.parse(text);
    if (j?.format !== FORMAT || !Array.isArray(j.scenes)) throw new Error('formato');
    const out = newClass(String(j.title ?? '').slice(0, 120));
    if (/^[a-z0-9]{6,24}$/.test(j.id)) out.id = j.id;
    if (typeof j.created === 'string') out.created = j.created.slice(0, 30);
    out.scenes = j.scenes.map(_cleanScene);
    return out;
}

function _cleanScene(s) {
    const n = s.atoms?.length ?? 0;
    if (!Array.isArray(s.atoms) || !Array.isArray(s.bonds) || n > MAX_ATOMS) throw new Error('escena');
    const v3 = v => [num(v?.[0]), num(v?.[1]), num(v?.[2])];
    const refs = l => Array.isArray(l) ? l.filter(r => r?.length === 3 && r.every(Number.isFinite)) : undefined;
    const plain = o => Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => ['number', 'boolean', 'string'].includes(typeof v) || v === null));
    const looks = {};
    for (const [el, l] of Object.entries(s.looks ?? {})) if (ElementLoader.getMeta(el) && cleanLook(l)) looks[el] = cleanLook(l);
    return {
        title: String(s.title ?? '').slice(0, 120),
        note:  String(s.note ?? '').slice(0, 2000),
        trip:  ['out', 'in', 'decay', 'photo'].includes(s.trip) ? s.trip : undefined, // botón en la barra: un viaje (src/zoom) o los paneles ⏳ y 📸
        atoms: s.atoms.map(a => {
            if (!ElementLoader.getMeta(a.el)) throw new Error('elemento');
            return { el: a.el, p: v3(a.p), v: a.v && v3(a.v), warm: a.warm ? 1 : 0, q: Math.max(-4, Math.min(4, Math.round(num(a.q)))), frozen: a.frozen ? 1 : 0,
                iso: /^[A-Z][a-z]?-\d{1,3}m?$/.test(a.iso ?? '') && a.iso.split('-')[0] === a.el ? a.iso : undefined,
                look: cleanLook(a.look), angles: refs(a.angles), lattice: refs(a.lattice) };
        }),
        bonds: s.bonds.filter(b => b.a !== b.b && b.a >= 0 && b.b >= 0 && b.a < n && b.b < n && Number.isInteger(b.a) && Number.isInteger(b.b)).map(b => ({
            a: b.a, b: b.b, type: ['covalent', 'ionic', 'metallic', 'vdw'].includes(b.type) ? b.type : 'covalent',
            order: Math.min(3, Math.max(1, Math.round(num(b.order, 1)))), pm: num(b.pm, 150), eV: num(b.eV, 1), k: num(b.k, 0.0193),
            lattice: b.lattice ? 1 : 0, designed: b.designed ? 1 : 0, age: b.age === undefined ? undefined : num(b.age),
        })),
        controls: plain(s.controls), params: plain(s.params), thermal: plain(s.thermal),
        time: num(s.time), temperature: num(s.temperature),
        camera: s.camera && { p: v3(s.camera.p), target: v3(s.camera.target), aspect: num(s.camera.aspect, 1), fog: s.camera.fog === null ? null : num(s.camera.fog) },
        looks,
        thumb: /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(s.thumb ?? '') ? s.thumb : null,
    };
}

export function downloadClass(c) {
    const name = (c.title || 'clase').replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'clase';
    const a = Object.assign(document.createElement('a'), {
        href: URL.createObjectURL(new Blob([JSON.stringify(c)], { type: 'application/octet-stream' })), download: `${name}.qsim` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
