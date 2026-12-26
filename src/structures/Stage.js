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
import { RECIPES } from '../physics/Catalyst.js';
import { PAIRS }   from '../physics/Redox.js';
import { CELL }    from '../physics/Cell.js';
import { STILL }   from '../physics/Still.js';
import { AIR }     from '../physics/Syringe.js';
import { SIEVE }   from '../physics/Filter.js';
import { JARS }    from '../physics/Jars.js';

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

const PLATE_MIX = { h2o2: { 'H₂O₂': 8, 'H₂O': 24 }, nox: { NO: 6, CO: 6 }, c2h4: { 'C₂H₄': 5, 'H₂': 6 } };

/** Una reacción con su placa de metal, o la misma sin ella */
export async function catalysis(world, qr, factory, crystals, id, withPlate) {
    const r = RECIPES[id], floor = world.params.floorY, mix = PLATE_MIX[id];
    const { side, top } = withPlate ? await crystals.generatePlate(r.metal)
        : { side: 4 * { Pt: 277.5, Ni: 249.2 }[r.metal], top: floor };
    return over(world, qr, factory, mix, side, top, mix['H₂O'] ? 1200 : 1100);
}

/** Un metal sumergido en lo que le va a quitar electrones, o en lo que no puede */
export async function redox(world, qr, factory, crystals, id, metal) {
    const { side, top } = await crystals.generateSlab(metal);
    return over(world, qr, factory, PAIRS[id].mix, side, top, 1250);
}

/** Reparte una mezcla al azar, sin encimarse, por encima de `top` */
async function over(world, qr, factory, mix, side, top, room) {
    const list = factory.getList(), floor = world.params.floorY;
    const L = Math.ceil(side / 100) * 100, H = Math.ceil((top - floor + room) / 100) * 100;
    const all = Object.entries(mix).flatMap(([f, n]) => Array(n).fill(list.find(m => m.formula === f)));
    const spots = [];
    for (let gap = 380, tries = 0; spots.length < all.length && gap > 200; tries++) {
        if (tries > 4000) { tries = 0; gap -= 12; }
        const half = L / 2 - 130, p = new THREE.Vector3((Math.random() * 2 - 1) * half, top + 230 + Math.random() * (floor + H - top - 380), (Math.random() * 2 - 1) * half);
        if (spots.every(q => q.distanceTo(p) > gap)) spots.push(p);
    }
    for (const [k, p] of spots.entries()) {
        const { atoms } = await factory.create(all[k].index, p), q = new THREE.Quaternion().random();
        for (const a of atoms) a.position.sub(p).applyQuaternion(q).add(p);
    }
    setBox(world, L, H);
    world.relax(300);
    frame(world, qr, L, H);
    return spots.length;
}

export async function saltWater(world, qr, factory, crystals, count = 40) {
    await crystals.generateNaCl(2);
    return addWater(world, qr, factory, count);
}

/** La pila: dos vasos con su metal y su sal ya disuelta, y el puente cargado de K⁺ y Cl⁻ */
export async function battery(world, qr, factory, crystals) {
    const list = factory.getList(), find = f => list.find(m => m.formula === f), floor = world.params.floorY, top = floor + 513;
    await crystals.generateCell();
    for (const side of [-1, 1]) {
        const salts = side < 0 ? CELL.salts.left : CELL.salts.right, total = salts + CELL.waters, spots = [];
        for (let gap = 400, tries = 0; spots.length < total && gap > 200; tries++) {
            if (tries > 4000) { tries = 0; gap -= 12; }
            const p = new THREE.Vector3(side * (CELL.split + 190 + Math.random() * (CELL.half - CELL.split - 380)), top + 180 + Math.random() * (CELL.height - 513 - 340) * (spots.length < salts ? 0.45 : 1), (Math.random() * 2 - 1) * (CELL.depth - 170));
            if (spots.every(q => q.distanceTo(p) > (Math.min(spots.length, 1) && spots.indexOf(q) < salts ? gap + 60 : gap))) spots.push(p);
        }
        for (const [k, p] of spots.entries()) {
            const { atoms } = await factory.create(find(k < salts ? 'CuSO₄' : 'H₂O').index, p), q = new THREE.Quaternion().random();
            for (const a of atoms) a.position.sub(p).applyQuaternion(q).add(p);
            if (k >= salts) continue;
            const cu = atoms.find(a => a.symbol === 'Cu');
            for (const a of atoms) if (cu.position.y > p.y) a.position.y = 2 * p.y - a.position.y;      // el Cu²⁺, del lado del metal
            world.ionize(cu);
            if (side > 0) continue;
            const at = cu.position.clone();                      // la biblioteca no tiene ZnSO₄: es el mismo con otro metal
            world.removeAtom(cu.id);
            await world.addAtom('Zn', at, { charge: 2 });
        }
    }
    const ions = [];
    for (let k = 0; k < CELL.stock * 2; k++) ions.push(await world.addAtom(k % 2 ? 'K' : 'Cl', { x: k, y: floor + CELL.height + 300, z: 0 }, { frozen: true, charge: k % 2 ? 1 : -1 }));
    world.params.bridge = true;
    world.reactions.redox.cell.place(ions).forEach((p, k) => ions[k].position.set(...p));
    setBox(world, CELL.half * 2, CELL.height);
    world.relax(300);
    frame(world, qr, CELL.half * 2, CELL.height + 1150);
    if (qr.camera.aspect < 1) {                                  // parado sobra alto: más arriba, libre del joystick
        qr.controls.target.y -= 480;
        qr.camera.position.y -= 480;
        qr.controls.update();
    }
    return CELL.waters * 2;
}

/** Destilación: agua con sal ya disuelta, en el fondo del matraz caliente */
export async function still(world, qr, factory) {
    const water = factory.getList().find(m => m.formula === 'H₂O'), [x, y, , , R] = STILL.parts[0], spots = [];
    setCheck('boxToggle', false);
    for (let gap = 330, tries = 0; spots.length < STILL.waters + STILL.salt * 2 && gap > 200; tries++) {
        if (tries > 4000) { tries = 0; gap -= 12; }
        const p = new THREE.Vector3().random().subScalar(0.5).multiplyScalar(2 * R - 360);
        if (p.length() < R - 190 && p.y < 150 && spots.every(q => q.distanceTo(p) > gap)) spots.push(p);
    }
    for (const [k, p] of spots.entries()) {
        p.add(new THREE.Vector3(x, y, 0));
        if (k < STILL.salt * 2) { await world.addAtom(k % 2 ? 'Cl' : 'Na', p, { charge: k % 2 ? -1 : 1 }); continue; }
        const { atoms } = await factory.create(water.index, p), q = new THREE.Quaternion().random();
        for (const a of atoms) a.position.sub(p).applyQuaternion(q).add(p);
    }
    world.params.stillT = STILL.start;
    world.relax(300);
    const { camera, controls, scene } = qr, d = Math.max(2500, 3150 / camera.aspect) / 2 / Math.tan(camera.fov * Math.PI / 360) * 1.05 + 400;
    controls.maxDistance = Math.max(controls.maxDistance, d);
    controls.target.set(0, camera.aspect < 1 ? 450 : 480, 0);
    camera.position.set(d * 0.08, 350 + d * 0.1, d);
    if (scene.fog) scene.fog.density = Math.min(0.00028, 0.55 / d);
    controls.update();
    return STILL.waters;
}

/** Jeringa: aire en un tubo con émbolo */
export async function syringe(world, qr, factory) {
    const p = world.params, spots = [];
    setCheck('boxToggle', false);
    Object.assign(p, { airNow: AIR.high, airTo: AIR.high, airT: AIR.start });
    const names = Object.entries(AIR.mix).flatMap(([f, n]) => Array(n).fill(factory.getList().find(m => m.formula === f)));
    while (spots.length < names.length) {
        const q = new THREE.Vector3((Math.random() * 2 - 1) * AIR.R, AIR.floor + 260 + Math.random() * (AIR.high - 520), (Math.random() * 2 - 1) * AIR.R);
        if (Math.hypot(q.x, q.z) < AIR.R - 260 && spots.every(s => s.distanceTo(q) > 420)) spots.push(q);
    }
    for (const [k, q] of spots.entries()) {
        const { atoms } = await factory.create(names[k].index, q), turn = new THREE.Quaternion().random();
        for (const a of atoms) a.position.sub(q).applyQuaternion(turn).add(q);
    }
    const { camera, controls, scene } = qr, tall = 7600, mid = AIR.floor - 200 + tall / 2;
    const d = Math.max(tall * (camera.aspect < 1 ? 1.45 : 1.12), 4300 / camera.aspect) / 2 / Math.tan(camera.fov * Math.PI / 360);
    controls.maxDistance = Math.max(controls.maxDistance, d);
    controls.target.set(0, mid + (camera.aspect < 1 ? 800 : 0), 0);
    camera.position.set(d * 0.1, controls.target.y + d * 0.12, d);
    if (scene.fog) scene.fog.density = Math.min(0.00028, 0.55 / d);
    controls.update();
    return names.length;
}

/** Filtro: agua con granitos de AgCl y una sal disuelta, arriba de la malla */
export async function filter(world, qr, factory) {
    const list = factory.getList(), water = list.find(m => m.formula === 'H₂O'), salt = list.find(m => m.formula === 'NaNO₃'), base = SIEVE.y + 420, D = 277, taken = [];
    setCheck('boxToggle', false);
    // Granitos ya hechos: 2×2×4 iones acostados
    for (let g = 0; g < SIEVE.grains; g++) {
        const a = g / SIEVE.grains * 2 * Math.PI, c = new THREE.Vector3(480 * Math.cos(a), base + 700 + g * 300, 480 * Math.sin(a)), turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -a + Math.PI / 2);
        for (let i = 0; i < 16; i++) {
            const [x, y, z] = [i & 1, i >> 1 & 1, i >> 2], q = new THREE.Vector3((z - 1.5) * D, (y - 0.5) * D, (x - 0.5) * D).applyQuaternion(turn).add(c), plus = (x + y + z) % 2 === 0;
            await world.addAtom(plus ? 'Ag' : 'Cl', q, { charge: plus ? 1 : -1 });
            taken.push(q);
        }
    }
    const spot = (gap, room, tall = 1500) => {
        for (let k = 0; ; k++) {
            const q = new THREE.Vector3((Math.random() * 2 - 1) * SIEVE.R, base + Math.random() * tall, (Math.random() * 2 - 1) * SIEVE.R);
            if (Math.hypot(q.x, q.z) < SIEVE.R - room && taken.every(s => s.distanceTo(q) > gap)) { taken.push(q); return q; }
            if (k > 3000) { gap -= 10; k = 0; }
        }
    };
    for (let i = 0; i < SIEVE.salts; i++) await factory.create(salt.index, spot(420, 420, 60 + i * 260));
    for (let i = 0; i < SIEVE.waters; i++) {
        const p = spot(330, 190), { atoms } = await factory.create(water.index, p), q = new THREE.Quaternion().random();
        for (const a of atoms) a.position.sub(p).applyQuaternion(q).add(p);
    }
    world.params.sieve = 1;
    world.relax(300);
    const { camera, controls, scene } = qr, d = Math.max(SIEVE.high * (camera.aspect < 1 ? 1.75 : 1.42), 3900 / camera.aspect) / 2 / Math.tan(camera.fov * Math.PI / 360);
    controls.maxDistance = Math.max(controls.maxDistance, d);
    controls.target.set(camera.aspect < 1 ? 250 : 0, SIEVE.y + (camera.aspect < 1 ? 450 : 0), 0);
    camera.position.set(controls.target.x + d * 0.08, controls.target.y + d * 0.3, d * 0.95);
    if (scene.fog) scene.fog.density = Math.min(0.00028, 0.55 / d);
    controls.update();
    return SIEVE.waters;
}

/** Enjuague del filtro: aguas limpias desde arriba. @returns {boolean} false si ya no caben */
export async function rinse(world, factory) {
    const water = factory.getList().find(m => m.formula === 'H₂O'), taken = [...world.atoms.values()].map(a => a.position.clone());
    if ([...world.atoms.values()].filter(a => a.symbol === 'O' && a.bonds.size === 2).length >= SIEVE.waters + SIEVE.rinse * SIEVE.rinses) return false;
    const top = SIEVE.floor + SIEVE.high - 200;
    for (let i = 0, gap = 330, k = 0; i < SIEVE.rinse; k++) {
        if (k > 3000) { k = 0; gap -= 15; }
        const p = new THREE.Vector3((Math.random() * 2 - 1) * SIEVE.R, top - Math.random() * 900, (Math.random() * 2 - 1) * SIEVE.R);
        if (Math.hypot(p.x, p.z) > SIEVE.R - 200 || taken.some(s => s.distanceTo(p) < gap)) continue;
        const { atoms } = await factory.create(water.index, p), q = new THREE.Quaternion().random();
        for (const a of atoms) a.position.sub(p).applyQuaternion(q).add(p);
        taken.push(p); i++;
    }
    return true;
}

/** Dos frascos con la misma agua; el izquierdo sin tapa */
export async function jars(world, qr, factory) {
    const water = factory.getList().find(m => m.formula === 'H₂O');
    setCheck('boxToggle', false);
    Object.assign(world.params, { jarT: JARS.start, lidLeft: false, lidRight: true });
    for (const s of [-1, 1]) {
        const taken = [];
        for (let gap = 310, k = 0; taken.length < JARS.waters; k++) {
            if (k > 3000) { k = 0; gap -= 10; }
            const p = new THREE.Vector3((Math.random() * 2 - 1) * JARS.R, JARS.floor + 190 + Math.random() * 750, (Math.random() * 2 - 1) * JARS.R);
            if (Math.hypot(p.x, p.z) > JARS.R - 180 || taken.some(q => q.distanceTo(p) < gap)) continue;
            taken.push(p.clone());
            p.x += s * JARS.x;
            const { atoms } = await factory.create(water.index, p), q = new THREE.Quaternion().random();
            for (const a of atoms) a.position.sub(p).applyQuaternion(q).add(p);
        }
    }
    world.relax(300);
    const { camera, controls, scene } = qr, d = Math.max(3900 * (camera.aspect < 1 ? 1 : 1.12), 3500 / camera.aspect) / 2 / Math.tan(camera.fov * Math.PI / 360);
    controls.maxDistance = Math.max(controls.maxDistance, d);
    controls.target.set(0, JARS.floor + JARS.high / 2 + (camera.aspect < 1 ? 350 : 0), 0);
    camera.position.set(0, controls.target.y + d * 0.16, d);
    if (scene.fog) scene.fog.density = Math.min(0.00028, 0.55 / d);
    controls.update();
    return JARS.waters * 2;
}
