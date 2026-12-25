/**
 * Stage.js — Poner cosas dentro del recipiente
 *
 *   setBox()     ajusta la caja y el techo con los controles de siempre
 *   frame()      encuadra la caja completa
 *   addWater()   rodea de agua lo que haya
 *   dissolve()   unas moléculas de cada cosa en agua
 *   saltWater()  un cubito de sal de 8 iones en agua, listo para disolverse
 */

import * as THREE from 'three';

const WATER_A3 = 30;       // Å³ por molécula de agua líquida
const ROOM     = 1.35;     // aire de más para que se puedan mover
const NEAR_O   = 262;      // pm mínimos entre oxígenos al colocarlos

const $ = id => document.getElementById(id);
export const setSlider = (id, v) => { const e = $(id); if (e) { e.value = v; e.dispatchEvent(new Event('input')); } };
export const setCheck  = (id, v) => { const e = $(id); if (e && e.checked !== v) { e.checked = v; e.dispatchEvent(new Event('change')); } };

let _fog = null;

export function setBox(world, L, H = L) {
    setSlider('boxWidthSlider', Math.ceil(L / 100));
    setSlider('ceilingYSlider', Math.ceil((world.params.floorY + H) / 100));
    setCheck('boxToggle', true);
}

/** La caja completa a la vista, también con el teléfono parado */
export function frame(world, qr, L, H = L) {
    const { camera, controls, scene } = qr, y = world.params.floorY + H / 2;
    const d = Math.max(H, L / Math.min(1, camera.aspect)) / 2 / Math.tan(camera.fov * Math.PI / 360) * 1.1 + L / 2;
    controls.target.set(0, y, 0);
    camera.position.set(d * 0.25, y + d * 0.15, d * 0.95);
    if (scene.fog) scene.fog.density = Math.min(_fog ??= scene.fog.density, 0.55 / d);   // que la neblina no la tape
    controls.update();
}

/** @returns {Promise<number>} aguas agregadas */
export async function addWater(world, qr, factory, count) {
    const water = factory.getList().find(m => m.formula === 'H₂O');
    const old   = [...world.atoms.values()], box = new THREE.Box3().setFromPoints(old.map(a => a.position));
    const size  = old.length ? box.getSize(new THREE.Vector3()) : new THREE.Vector3();
    const heavy = old.filter(a => a.symbol !== 'H').length;
    const L = Math.ceil(Math.max(1000, Math.cbrt((count * WATER_A3 + heavy * 25) * 1e6 * ROOM) + 160,
        size.x + 300, size.y + 300, size.z + 300) / 100) * 100;
    const mid = new THREE.Vector3(0, world.params.floorY + L / 2, 0);

    // Lo que ya estaba queda al centro de la caja
    if (old.length) {
        const move = mid.clone().sub(box.getCenter(new THREE.Vector3()));
        for (const a of old) { a.position.add(move); a.setFrozen(false); }
    }
    // Primero los lugares más cercanos a lo que se va a rodear
    const spots = [], half = L / 2 - 90;
    for (let gap = NEAR_O, tries = 0; spots.length < count && gap > 200; tries++) {
        if (tries > 6000) { tries = 0; gap -= 12; }
        const reach = half * Math.min(1, 0.55 + spots.length / count * 0.6);
        const p = new THREE.Vector3().random().subScalar(0.5).multiplyScalar(2 * reach).add(mid);
        if (spots.some(q => q.distanceTo(p) < gap)) continue;
        if (old.some(a => a.position.distanceTo(p) < (a.symbol === 'H' ? 200 : gap + 20))) continue;
        spots.push(p);
    }
    for (const p of spots) {
        const { atoms } = await factory.create(water.index, p), q = new THREE.Quaternion().random();
        for (const a of atoms) a.position.sub(p).applyQuaternion(q).add(p);
    }
    setBox(world, L);
    world.relax(400);
    frame(world, qr, L);
    return spots.length;
}

/** @param {Object<string, number>} mix — { 'HCl': 4 } */
export async function dissolve(world, qr, factory, mix, count = 40) {
    const list = factory.getList();
    // Repartidos: los distintos quedan intercalados, en espiral y a tres alturas
    const all = Object.entries(mix).flatMap(([f, n]) => Array.from({ length: n }, (_, i) => ({ m: list.find(m => m.formula === f), at: i / n })))
        .sort((p, q) => p.at - q.at).map(o => o.m);
    for (const [k, m] of all.entries()) {
        const a = k * 2.4, r = 190 * Math.sqrt(k + 1);
        await factory.create(m.index, new THREE.Vector3(r * Math.cos(a), 1500 + (k % 3 - 1) * 260, r * Math.sin(a)));
    }
    return addWater(world, qr, factory, count);
}

export async function saltWater(world, qr, factory, crystals, count = 40) {
    await crystals.generateNaCl(2);
    return addWater(world, qr, factory, count);
}
