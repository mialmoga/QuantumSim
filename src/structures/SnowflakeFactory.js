/**
 * SnowflakeFactory.js — Copos de nieve que crecen sobre la red del hielo
 *
 * Una sola capa de hielo Ih vista de frente: anillos de seis aguas. Un copo es un conjunto de
 * anillos pegados, y cada agua nueva cae en un lugar verdadero de la red, así que nada se encima.
 *
 * El ADN describe un brazo y los seis lo copian, con su espejo:
 *   placa  — hasta qué anillo está lleno (poca humedad: plaquita de seis lados)
 *   ramas  — cuánto mide la rama que sale de cada anillo del brazo (mucha humedad: estrella)
 * En el aire pasa parecido: con mucho vapor las puntas atrapan más agua y salen ramas.
 * Uno real tiene trillones de moléculas; este es la miniatura.
 *
 * Idea original, con sus seis brazos y su ADN compartido: Éter (Gemini). Portado y rehecho sobre
 * la red por Ámbar (Claude). Distancias en pm (1wu = 1pm).
 */

import * as THREE from 'three';

const A    = 452;                                     // pm entre centros de anillos (hielo Ih)
const D_OO = 276, D_OH = 96;                          // pm
const FLAT = A / Math.sqrt(3);                        // O–O visto de frente
const RISE = Math.sqrt(D_OO * D_OO - FLAT * FLAT) / 2; // la capa va arrugada: uno arriba, otro abajo
const MOST = 240;                                     // aguas

const V = (x, y, z) => new THREE.Vector3(x, y, z);
/** Anillo (q, r) → su centro, de frente. Los brazos salen a 30°, 90°… para que una punta quede arriba */
const center = (q, r) => { const x = A * (q + r / 2), y = A * r * Math.sqrt(3) / 2; return [x * Math.cos(Math.PI / 6) - y * 0.5, x * 0.5 + y * Math.cos(Math.PI / 6)]; };
const turn   = ([q, r]) => [-r, q + r];               // 60°
const mirror = ([q, r]) => [r, q];
const far    = ([q, r]) => Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));

export class SnowflakeFactory {

    /** @param {import('../core/World.js').World} world */
    constructor(world) { this._world = world; }

    /**
     * @param {number} size      1–5
     * @param {number} humidity  0 (placa) – 1 (estrella)
     * @param {number} chaos     0–1, qué tan distinto sale cada uno
     * @param {(radius: number) => {x,y,z}} place — recibe cuánto mide y dice dónde va el centro
     * @param {(atoms: Atom[]) => (void|Promise)} [step] — tras cada vuelta de aguas, para verlo crecer
     * @returns {Promise<Atom[]>}
     */
    async generate(size, humidity, chaos, place = () => V(0, 0, 0), step = null) {
        const dna = this._dna(size, humidity, chaos);
        let sites = this._sites(this._cells(dna));
        // Si salió muy grande se podan las ramas más largas, en los seis brazos por igual
        while (sites.length > MOST) {
            const i = dna.sides.lastIndexOf(Math.max(...dna.sides));
            if (dna.sides[i] > 0) dna.sides[i]--; else if (dna.plate > 1 && dna.plate >= dna.arm) dna.arm = --dna.plate; else dna.arm--;
            sites = this._sites(this._cells(dna));
        }
        const waters = this._hydrogens(sites), at = place(Math.max(...sites.map(w => w.p.length())) + 150);
        const world = this._world, auto = world.params.autoBond, atoms = [];
        world.params.autoBond = false;
        try {
            let ring = waters[0]?.ring;
            for (const w of waters) {
                if (w.ring !== ring) { ring = w.ring; await step?.(atoms); }
                const put = (el, p) => world.addAtom(el, { x: at.x + p.x, y: at.y + p.y, z: at.z + p.z }, { frozen: true });
                const O = await put('O', w.p);
                atoms.push(O);
                for (const d of w.h) {
                    const H = await put('H', w.p.clone().addScaledVector(d, D_OH));
                    atoms.push(H);
                    world.addBond(O, H)?.snapFormed();
                }
            }
        } finally { world.params.autoBond = auto; }
        this._freezeAll(atoms);
        return atoms;
    }

    // ── Forma ───────────────────────────────────────────────────────────────

    _dna(size, humidity, chaos) {
        const arm   = size + (humidity > 0.45 ? 1 : 0);
        const plate = Math.max(1, Math.round((1 - humidity) * size * 1.05));
        const odd   = Math.random() < 0.5 ? 0 : 1, sides = [];
        for (let i = 0; i <= arm; i++) {
            const room = Math.max(0, i - 3);           // que no se junten con las del brazo de al lado
            const on   = i > plate && (i % 2 === odd || Math.random() < chaos * 0.35);
            sides.push(on ? Math.max(0, Math.round(room * humidity * (1 - Math.random() * chaos * 0.8) + 0.25)) : 0);
        }
        if (arm > 3 && arm > plate + 1 && !sides.some(Boolean)) sides[arm - 1 > 3 ? arm - 1 : arm] = 1;
        return { arm, plate, sides };
    }

    /** @returns {Array<[number, number]>} anillos, con las seis vueltas y el espejo */
    _cells({ arm, plate, sides }) {
        const all = new Map(), add = c => {
            for (let m of [c, mirror(c)]) for (let k = 0; k < 6; k++, m = turn(m)) all.set(m.join(), m);
        };
        for (let q = 0; q <= plate; q++) for (let r = 0; q + r <= plate; r++) add([q, r]);
        for (let i = 1; i <= arm; i++) for (let k = 0; k <= sides[i]; k++) add([i, k]);
        return [...all.values()].sort((a, b) => far(a) - far(b));
    }

    // ── Aguas ───────────────────────────────────────────────────────────────

    /** Las esquinas de los anillos, cada una una vez */
    _sites(cells) {
        const list = [];
        for (const c of cells) {
            const [x, y] = center(...c);
            for (let k = 0; k < 6; k++) {
                const g = k * Math.PI / 3, px = x + FLAT * Math.cos(g), py = y + FLAT * Math.sin(g);
                if (!list.some(w => Math.abs(w.p.x - px) < 40 && Math.abs(w.p.y - py) < 40)) list.push({ p: V(px, py, k % 2 ? RISE : -RISE), up: k % 2 ? 1 : -1, ring: far(c), h: [] });
            }
        }
        return list;
    }

    /** Hacia dónde apuntan los dos H de cada agua */
    _hydrogens(list) {
        // Puentes entre vecinas. Regla del hielo: cada agua pone a lo mucho 2 H y recibe a lo mucho 2
        const links = [];
        for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++)
            if (list[i].p.distanceTo(list[j].p) < D_OO * 1.1) links.push(Math.random() < 0.5 ? [list[i], list[j]] : [list[j], list[i]]);
        for (let t = 0; t < 300; t++) {
            let wrong = 0;
            for (const w of list) for (const side of [0, 1]) {
                const mine = links.filter(l => l[side] === w);
                if (mine.length > 2) { mine[Math.floor(Math.random() * mine.length)].reverse(); wrong++; }
            }
            if (!wrong) break;
        }
        for (const w of list) {
            const taken = [];
            for (const l of links) if (l.includes(w)) {
                const d = (l[0] === w ? l[1] : l[0]).p.clone().sub(w.p).normalize();
                taken.push(d);
                if (l[0] === w && w.h.length < 2) w.h.push(d);
            }
            // Los H que sobran van a los lugares donde seguiría la red: hacia afuera o hacia el frente
            const free = [V(0, 0, w.up)];
            const some = taken[0];
            for (const k of [1, 2]) if (some) { const d = some.clone().applyAxisAngle(V(0, 0, 1), k * Math.PI * 2 / 3); if (taken.every(x => x.dot(d) < 0.8)) free.push(d); }
            free.sort(() => Math.random() - 0.5);
            while (w.h.length < 2) w.h.push(free.pop());
        }
        return list.sort((a, b) => a.ring - b.ring || Math.atan2(a.p.y, a.p.x) - Math.atan2(b.p.y, b.p.x));
    }

    // ── Helpers ──────────────────────────────────────────────────────────────

    _addAtom(pos, symbol) { return this._world.addAtom(symbol, pos, { frozen: true }); }

    _freezeAll(atoms) {
        for (const atom of atoms) {
            atom.frozen = true;
            atom.velocity.set(0, 0, 0);
            atom.force.set(0, 0, 0);
        }
    }

    // ── Export/Import JSON ───────────────────────────────────────────────────

    exportJSON(atoms) {
        const atomSet = new Set(atoms.map(a => a.id));
        const bondList = [];
        for (const bond of this._world.bonds.values()) {
            if (atomSet.has(bond.atomA.id) && atomSet.has(bond.atomB.id)) {
                bondList.push(bond);
            }
        }
        const atomArr = [...atoms];
        return JSON.stringify({
            name:    'Copo Diseñado',
            formula: 'H2O_Snow',
            icon:    '❄️',
            atoms: atomArr.map(a => ({
                element:  a.symbol,
                position: [
                    parseFloat(a.position.x.toFixed(1)),
                    parseFloat(a.position.y.toFixed(1)),
                    parseFloat(a.position.z.toFixed(1)),
                ],
            })),
            bonds: bondList.map(b => ({
                from: atomArr.findIndex(a => a.id === b.atomA.id),
                to:   atomArr.findIndex(a => a.id === b.atomB.id),
                order: 1,
            })),
        }, null, 2);
    }

    async loadJSON(data) {
        const prevAuto = this._world.params.autoBond;
        this._world.params.autoBond = false;

        const atoms = [];
        for (const ad of data.atoms) {
            const pos = { x: ad.position[0], y: ad.position[1], z: ad.position[2] };
            const atom = await this._addAtom(pos, ad.element);
            atoms.push(atom);
        }
        for (const bd of data.bonds) {
            const a1 = atoms[bd.from];
            const a2 = atoms[bd.to];
            // Solo O–H: los puentes entre aguas no son enlaces. Los archivos viejos los traían como si sí
            if (a1 && a2 && a1.symbol !== a2.symbol && a1.position.distanceTo(a2.position) < 140) this._world.addBond(a1, a2)?.snapFormed();
        }
        this._freezeAll(atoms);
        this._world.params.autoBond = prevAuto;
        return atoms;
    }
}
