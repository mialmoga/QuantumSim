/**
 * Redox.js — Electrones que cambian de dueño en una pieza de metal
 *
 *   clavo   Fe → Fe²⁺ + 2e⁻      Cu²⁺ + 2e⁻ → Cu
 *   árbol   Cu → Cu²⁺ + 2e⁻      Ag⁺ + e⁻ → Ag
 *   ácido   Zn → Zn²⁺ + 2e⁻      2H₃O⁺ + 2e⁻ → H₂ + 2H₂O
 *   pila    Zn → Zn²⁺ + 2e⁻ en un vaso, Cu²⁺ + 2e⁻ → Cu en el otro (Cell.js)
 *   óxido   Fe → Fe²⁺ + 2e⁻      O₂ + 2H₂O + 4e⁻ → 4OH⁻      y luego Fe²⁺ → Fe³⁺ + e⁻
 *
 * De libro: quién le quita electrones a quién (potenciales estándar) y los pasos.
 * Física: llegar al metal, irse nadando, y el sólido o las burbujas que salgan después.
 *
 * No hay cuenta aparte de electrones: cada uno que alguien suelta le sube la carga en 1 a
 * ese átomo, y quien lo recibe la baja en 1. Un átomo del metal que ya soltó uno se queda
 * en su lugar con carga +1 hasta que suelta el segundo y se va.
 */

import { bondData } from './BondData.js';
import { Looks }    from '../data/Looks.js';
import { Cell, CELL } from './Cell.js';

const NU    = 0.1, EASY = 0.12;                    // 1/fs, eV
const TOUCH = 150, HOP = 240;                      // pm de más sobre la suma de radios; un electrón alcanza a cruzar un agua

/** Potencial estándar de reducción, V */
export const VOLT = { Au: 1.50, Ag: 0.80, O2: 0.40, Cu: 0.34, H: 0, Fe: -0.44, Zn: -0.76 };
const GIVES = { Zn: 2, Fe: 2, Cu: 2, Ag: 1 };      // electrones que suelta cada metal; el oro, ninguno aquí

export const PAIRS = {
    nail: { metals: ['Fe', 'Ag'], takes: 'Cu', red: 'Cu²⁺ + 2e⁻ → Cu',             mix: { 'CuSO₄': 4, 'H₂O': 32 } },
    tree: { metals: ['Cu', 'Au'], takes: 'Ag', red: 'Ag⁺ + e⁻ → Ag',               mix: { 'AgNO₃': 6, 'H₂O': 32 } },
    acid: { metals: ['Zn', 'Cu'], takes: 'H',  red: '2H₃O⁺ + 2e⁻ → H₂ + 2H₂O',     mix: { HCl: 6, 'H₂O': 34 } },
    rust: { metals: ['Fe', 'Au'], takes: 'O2', red: 'O₂ + 2H₂O + 4e⁻ → 4OH⁻',      mix: { 'O₂': 4, 'H₂O': 34 } },
    cell: { metals: ['Zn'],       takes: 'Cu', red: 'Cu²⁺ + 2e⁻ → Cu',             mix: {} },
};

/** Red de cada metal: capas cuadradas alternadas (fcc y bcc por su cara 100) o hexagonales */
export const NET = { Fe: { d: 286.7, h: 143.3 }, Cu: { d: 255.6, h: 180.7 }, Ag: { d: 288.9, h: 204.3 }, Au: { d: 288.4, h: 203.9 }, Zn: { d: 266.5, h: 247.3, hex: true } };
export const SIDE = 4, LAYERS = { Fe: 3, Cu: 2, Ag: 2, Au: 2, Zn: 2 };
export const LOOK = { Fe: '#9aa0a8', Cu: '#e08a58', Ag: '#e6ebf2', Au: '#f0c23c', Zn: '#a9b8c9' };

export function site(metal, floor, i, j, k) {
    const { d, h, hex } = NET[metal], y = floor + d / 2 + k * h, m = (SIDE - 1) / 2;
    if (hex) return { x: (i - m + (j & 1 ? 0.25 : -0.25) + (k & 1 ? 0.5 : 0)) * d, y, z: ((j - m) * 0.866 + (k & 1 ? 0.289 : 0)) * d };
    const s = k & 1 ? 0.25 : -0.25;
    return { x: (i - m + s) * d, y, z: (j - m + s) * d };
}
/** Lo mismo en un vaso de la pila: pieza más chica y centrada en él */
export function cellSite(metal, floor, i, j, k) {
    const { d, hex } = NET[metal], m = (SIDE - 1) / 2 - (CELL.side - 1) / 2, p = site(metal, floor, i + m, j + m, k);
    return { x: p.x + (metal === 'Zn' ? -1 : 1) * CELL.cx + (hex ? -0.25 * d : 0), y: p.y, z: p.z };
}
export const width = metal => SIDE * NET[metal].d;
export const slabLook = metal => ({ color: LOOK[metal], tuning: { global: { bright: metal === 'Fe' ? 0.5 : 0.6 } } });

const alive = b => b.type !== 'vdw' && !b.broken && b.targetProgress > 0;
const other = (b, a) => b.atomA === a ? b.atomB : b.atomA;
const mates = a => [...a.bonds].filter(alive).map(b => other(b, a));
const isWater = o => o.symbol === 'O' && !o.charge && mates(o).length === 2 && mates(o).every(h => h.symbol === 'H');
const sign  = (s, q) => q ? s + (Math.abs(q) > 1 ? '⁰¹²³⁴'[Math.abs(q)] : '') + (q > 0 ? '⁺' : '⁻') : s;
const E     = n => Array(n).fill('e⁻');

export class Redox {

    constructor(world) { this.world = world; this.slab = []; this._base = null; this.cell = new Cell(world); }

    get active() { return !!PAIRS[this.world.params.recipe]; }

    /** Qué es metal, qué viene a quitarle electrones y qué quedó pegado */
    _look() {
        const w = this.world, slab = [];
        for (const a of w.atoms.values()) {
            const is = a.frozen && !!NET[a.symbol] && !a.bonds.size;
            if ((a.slab ?? false) !== is) { a.slab = is; w.engine.dirty = true; }
            if (is) slab.push(a);
        }
        this.slab = slab;
        this._base = slab.length ? slab.reduce((m, a) => a.id < m.id ? a : m).symbol : null;      // el primero que se puso
        for (const a of w.atoms.values()) {
            if (a.slab) continue;
            const free = a.symbol === 'H' && !mates(a).length;
            const ads  = free && (a.ads || this._touches(a));
            const comes = !free && ((a.charge > 0 && (a.symbol === 'Cu' || a.symbol === 'Ag' || a.symbol === 'O')) || this._isO2(a));
            const grip = ads ? 2 : comes ? 1 : 0;
            if ((a.ads ?? false) !== ads || (a.grip ?? 0) !== grip) { a.ads = ads; a.grip = grip; w.engine.dirty = true; }
        }
    }

    _isO2(a) { if (a.symbol !== 'O' || a.charge || a.bonds.size !== 1) return false; const m = mates(a)[0]; return m?.symbol === 'O' && m.bonds.size === 1; }
    _touches(a, more = TOUCH) { return this.slab.some(m => (!this.cell.active || m.symbol === 'Cu') && m.position.distanceTo(a.position) < m.radius + a.radius + more); }

    /** @returns {Array<{before, after, dH, e}>|null} e: por dónde va cada electrón, [x,y,z, x,y,z] */
    update(fs, kT) {
        if (!this.active) return null;
        this._look();
        if (!this.slab.length) return null;
        if (this.cell.active) this.cell.update(fs);
        const w = this.world, p = 1 - Math.exp(-NU * fs * Math.exp(-EASY / kT));
        for (const a of w.atoms.values()) {
            if (a.slab || Math.random() > p) continue;
            if (a.grip === 1 && this._touches(a, HOP)) {
                const done = a.symbol === 'O' ? (a.charge > 0 ? this._hydron(a) : this._oxygen(a)) : this._plate(a);
                if (done) return done;
            } else if (a.ads) {
                const b = [...w.grid.getNearby(a.position)].find(x => x !== a && x.ads && x.position.distanceTo(a.position) < bondData(a, x).pm + 190);
                if (b) {
                    a.ads = b.ads = false;
                    b.position.sub(a.position).setLength(bondData(a, b).pm).add(a.position);
                    w.formBond(a, b).ageFs = 200;
                    w.engine.dirty = true;
                    return [{ before: ['H*', 'H*'], after: ['H₂↑'], dH: null }];
                }
            }
        }
        return null;
    }

    /**
     * n electrones de quien los suelte más fácil que `volt`, o null si nadie quiere.
     * Primero el átomo que ya soltó uno; luego uno de la orilla.
     */
    _take(n, volt, near, extra = []) {
        const give = [], plus = new Map(), q = a => a.charge + (plus.get(a) ?? 0);
        for (const a of extra) if (give.length < n) { give.push(a); plus.set(a, 1); }
        const open = this.slab.filter(a => GIVES[a.symbol] && VOLT[a.symbol] < volt - 0.01);
        if (!open.length) return null;
        const around = new Map(open.map(a => [a, this.slab.filter(b => b !== a && b.position.distanceTo(a.position) < NET[a.symbol].d * 1.12).length
            + this.slab.filter(b => b.position.y > a.position.y + 60 && b.position.distanceTo(a.position) < NET[a.symbol].d * 1.12).length * 10]));
        while (give.length < n) {
            let best = null, score = Infinity;
            for (const a of open) {
                if (q(a) >= GIVES[a.symbol]) continue;
                const s = (q(a) > 0 ? -1000 : 0) + around.get(a) * 40 + VOLT[a.symbol] * 100 + (a.position.distanceTo(near.position) < 260 ? 60 : 0) + Math.random() * 30;
                if (s < score) { score = s; best = a; }
            }
            if (!best) return null;
            give.push(best);
            plus.set(best, (plus.get(best) ?? 0) + 1);
        }
        return give;
    }

    /** Cobra los electrones: sube cargas y suelta del metal a quien ya dio todos */
    _pay(give, to) {
        const w = this.world, path = give.map(a => [...a.position.toArray(), ...to.position.toArray()].map(Math.round)), out = [];
        for (const a of new Set(give)) {
            const n = give.filter(x => x === a).length, was = a.charge;
            a.setIon(was + n);
            if (!a.slab) { out.push({ before: [sign(a.symbol, was)], after: [sign(a.symbol, was + n), ...E(n)], dH: null }); continue; }
            if (a.charge < GIVES[a.symbol]) continue;
            a.slab = false;
            a.setFrozen(false);
            Looks.setAtom(a, null);
            a._warm = false;
            out.push({ before: [a.symbol], after: [sign(a.symbol, a.charge), ...E(a.charge)], dH: null });
        }
        w.engine.dirty = true;
        w.engine.chill = w.engine.time + 700;
        w._sizeOf = -1;
        return { path, out };
    }

    /** Cu²⁺ o Ag⁺ recibe sus electrones y se acomoda en la red */
    _plate(ion) {
        if (this.cell.active && !this.cell.flows) return null;
        const n = ion.charge, spot = this._spot(ion), give = spot && this._take(n, VOLT[ion.symbol], ion);
        if (!give) return null;
        const before = [sign(ion.symbol, n), ...E(n)], { path, out } = this._pay(give, ion);
        ion.setIon(0);
        ion.position.set(spot.x, spot.y, spot.z);
        ion.setFrozen(true);
        ion.slab = true; ion.grip = 0;
        Looks.setAtom(ion, slabLook(ion.symbol));
        return [{ before, after: [ion.symbol], dH: null, e: path }, ...out];
    }

    /** Lugar vacío de la red, pegado al metal, más cercano al ion */
    _spot(ion) {
        const floor = this.world.params.floorY, cell = this.cell.active, base = cell ? 'Cu' : this._base, { d } = NET[base], side = cell ? CELL.side : SIDE;
        let best = null, least = 520;
        for (let k = 0; k < LAYERS[base] + 4; k++) for (let i = 0; i < side; i++) for (let j = 0; j < side; j++) {
            const s = (cell ? cellSite : site)(base, floor, i, j, k), far = Math.hypot(s.x - ion.position.x, s.y - ion.position.y, s.z - ion.position.z);
            if (far >= least) continue;
            let touch = 0, busy = false;
            for (const m of this.slab) {
                const r = Math.hypot(s.x - m.position.x, s.y - m.position.y, s.z - m.position.z);
                if (r < d * 0.6) { busy = true; break; }
                if (r < d * 1.12) touch++;
            }
            if (busy || touch < 2) continue;
            best = s; least = far;
        }
        return best;
    }

    /** H₃O⁺ + e⁻ → H₂O + H pegado al metal */
    _hydron(O) {
        const give = this._take(1, VOLT.H, O);
        if (!give) return null;
        const w = this.world, H = mates(O).filter(x => x.symbol === 'H').sort((a, b) => a.position.y - b.position.y)[0];
        if (!H) return null;
        const { path, out } = this._pay(give, H);
        w.cutBond([...O.bonds].find(b => other(b, O) === H));
        w.engine.ban(O, H);
        O.setIon(0);
        O.grip = 0; H.ads = true; H.grip = 2;
        return [{ before: ['H₃O⁺', 'e⁻'], after: ['H₂O', 'H*'], dH: null, e: path }, ...out];
    }

    /**
     * O₂ + 2H₂O + 4e⁻ → 4OH⁻. El H⁺ corre por el agua de una molécula a otra, así que cada O
     * se lleva dos H y las cuatro cargas quedan en aguas separadas, no encimadas: la cuenta es
     * la misma. El Fe²⁺ que tenga cerca también pone de los suyos: así llega a óxido.
     */
    _oxygen(a) {
        const w = this.world, b = mates(a)[0], from = [];
        const near = [...w.atoms.values()].filter(isWater).map(o => [o, o.position.distanceTo(a.position)]).filter(([, r]) => r < 800).sort((p, q) => p[1] - q[1]);
        for (const [o] of near) if (from.length < 4 && from.every(x => x.position.distanceTo(o.position) > 330)) from.push(o);
        if (from.length < 4) return null;
        const rusty = [...w.atoms.values()].filter(x => x.symbol === 'Fe' && x.charge === 2 && !x.slab && x.position.distanceTo(a.position) < 700).slice(0, 4);
        const give = this._take(4, VOLT.O2, a, rusty);
        if (!give) return null;
        const { path, out } = this._pay(give, a);
        w.cutBond([...a.bonds].find(k => other(k, a) === b));
        from.forEach((W, n) => {
            const O = n % 2 ? b : a, H = mates(W).sort((p, q) => p.position.distanceTo(O.position) - q.position.distanceTo(O.position))[0];
            w.cutBond([...W.bonds].find(k => other(k, W) === H));
            w.engine.ban(W, H);
            const k = w.formBond(O, H);
            if (k) k.ageFs = 200;                                // nace ya en su lugar (_settle)
            W.setIon(-1);
        });
        // Donde cabía un O₂ no caben dos aguas: cada una nace en el hueco más libre de por ahí
        this._settle(a, a.position.clone());
        this._settle(b, a.position.clone());
        a.grip = b.grip = 0;
        w.engine.ban(a, b);
        w.engine.dirty = w.engine.quiet = true;                  // su calor se lo lleva el baño
        return [{ before: ['O₂', 'H₂O', 'H₂O', ...E(4)], after: ['OH⁻', 'OH⁻', 'OH⁻', 'OH⁻'], dH: null, e: path }, ...out];
    }

    /** Acomoda un agua entera (O y sus dos H) en el lugar y la postura con menos estorbo */
    _settle(O, near) {
        const H = mates(O), rest = [...this.world.atoms.values()].filter(x => x !== O && !H.includes(x) && x.position.distanceTo(near) < 900);
        const gap = (p, need) => { let g = Infinity; for (const x of rest) g = Math.min(g, x.position.distanceTo(p) - (x.symbol === 'H' ? need - 90 : need)); return g; };
        const half = this.world.params.boxEnabled ? this.world.params.boxHalf - 90 : Infinity;
        const pick = (tries, make, score) => { let best = null, top = -Infinity; for (let k = 0; k < tries; k++) { const c = make(), v = score(c); if (v > top) { top = v; best = c; } } return best; };
        const v = () => near.clone().set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
        const p = pick(160, () => v().multiplyScalar(420 * Math.cbrt(Math.random())).add(near),
            c => Math.abs(c.x) > half || Math.abs(c.z) > half || c.y < this.world.params.floorY + 90 ? -1e6 : Math.min(gap(c, 280), 30) - c.distanceTo(near) * 0.05);
        const pose = pick(30, () => { const u = v(), s = v().cross(u).normalize(); return [1, -1].map(k => p.clone().addScaledVector(u, 59).addScaledVector(s, 76 * k)); },
            hs => Math.min(gap(hs[0], 190), gap(hs[1], 190)));
        O.position.copy(p);
        H.forEach((h, k) => h.position.copy(pose[k]));
    }

    /** Para el letrero. @returns {{id, pair, metal, volts}|null} */
    state() {
        const pair = PAIRS[this.world.params.recipe];
        let first = null;
        for (const a of this.world.atoms.values()) if (a.frozen && NET[a.symbol] && !a.bonds.size) { first = a; break; }
        // Un alumno no recibe el nombre de la escena: se reconoce por el metal y lo que nada
        const id = pair ? this.world.params.recipe : first && this._guess(first.symbol);
        if (!id || !first) return null;
        const p = PAIRS[id], q = id === 'cell' ? this.cell.charges() : null;
        return { id, charges: q, bridge: q && this.bridged, stuck: !!q && !(q[1] > -2 && q[0] < 2),
            spent: !!q && ![...this.world.atoms.values()].some(a => a.symbol === 'Cu' && a.charge > 0), pair: p, metal: first.symbol, volts: VOLT[p.takes] - VOLT[first.symbol], ox: GIVES[first.symbol] ? `${first.symbol} → ${sign(first.symbol, GIVES[first.symbol])} + ${GIVES[first.symbol] > 1 ? GIVES[first.symbol] : ''}e⁻` : null };
    }

    /** Un alumno lo sabe por dónde están los iones del puente */
    get bridged() {
        if (!this.world.mirror) return this.world.params.bridge;
        const ions = this.cell.stock();
        return !ions.length || Math.min(...ions.map(a => a.position.y)) < this.world.params.floorY + CELL.height + 700;
    }

    _guess(metal) {
        let has = new Set();
        const solid = new Set([...this.world.atoms.values()].filter(a => a.frozen && NET[a.symbol] && !a.bonds.size && !a.charge).map(a => a.symbol));
        if (solid.has('Zn') && solid.has('Cu')) return 'cell';
        for (const a of this.world.atoms.values()) if (a.symbol !== metal) has.add(a.symbol);
        if (!has.has('O') || !has.has('H')) return null;
        return Object.keys(PAIRS).find(k => PAIRS[k].metals.includes(metal) && has.has({ nail: 'S', tree: 'N', acid: 'Cl', rust: 'O' }[k])) ?? null;
    }
}
