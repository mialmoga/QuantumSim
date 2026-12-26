/**
 * Grains.js — Reconoce el sólido que se va formando en el agua
 *
 * No mueve nada salvo el peso: mira qué iones de un par insoluble se están tocando, los
 * junta en granos y les pone nombre y color. Un sólido real cae porque pesa más que el
 * agua; a esta escala tardaría una eternidad, así que aquí cae con peso exagerado.
 */

import { IONS } from './Engine.js';
import { ANIONS, anionOf, solidOf, ratio, saltName } from './Solubility.js';

const TOUCH = 75;              // pm de más sobre la suma de radios
const EVERY = 200;             // fs simulados entre revisiones

const ionText = (s, q) => s + (Math.abs(q) > 1 ? '⁰¹²³⁴⁵⁶⁷⁸⁹'[Math.abs(q)] : '') + (q > 0 ? '⁺' : '⁻');
const count   = (n, s) => (n > 1 ? n : '') + s;

export class Grains {

    constructor(world) {
        this.world = world;
        this.reset();
    }

    reset() {
        this.solids = [];         // [{ name, units, ionic, color }] lo que hay ahora
        this.free   = [];         // ['Na⁺', 'NO₃⁻'] los que no forman nada
        this._most  = {};         // unidades máximas vistas, para avisar una vez por cada una
        this._at    = -1e9;
        this.changed = new Set(); // átomos que cambiaron de color; los vacía quien pinta
        this._first  = null;
        this.world.engine.sinkers = []; this.world.engine.floaters = [];
        this.gas = {};            // { 'CO₂': 3 } burbujas
    }

    /** Gases disueltos: suben. Solo donde hay agua líquida de por medio */
    _bubbles() {
        const w = this.world, up = [], gas = {};
        let water = 0;
        for (const a of w.atoms.values()) if (a.symbol === 'O' && !a.charge && a.bonds.size === 2 && [...a.bonds].every(b => (b.atomA === a ? b.atomB : b.atomA).symbol === 'H')) water++;
        if (water >= 15 && w.engine.temperature < 420) for (const a of w.atoms.values()) {
            const n = a.bonds.size;
            if (a.charge || a.frozen || n < 1 || n > 2 || !/^[CONH]$/.test(a.symbol) || (a.symbol === 'O' && w.params.recipe === 'rust')) continue;
            const ties = [...a.bonds], to = ties.map(b => b.atomA === a ? b.atomB : b.atomA);
            const name = n === 2 ? (a.symbol === 'C' && ties.every(b => b.order === 2) && to.every(x => x.symbol === 'O') ? 'CO₂' : null)
                : to[0].symbol === a.symbol && to[0].bonds.size === 1 && a.id < to[0].id && (ties[0].order > 1 || a.symbol === 'H') ? a.symbol + '₂' : null;
            if (!name) continue;
            gas[name] = (gas[name] ?? 0) + 1;
            up.push(a, ...to);
        }
        w.engine.floaters = up;
        this.gas = gas;
    }

    /** @returns {Array<{before, after, dH}>} lo que se acaba de formar */
    scan(force = false) {
        const w = this.world, now = w.engine.time;
        const first = w.atoms.keys().next().value ?? null;
        if (first !== this._first) { this.reset(); this._first = first; }      // escena nueva
        if (first === null) return [];
        if (!force && Math.abs(now - this._at) < EVERY) return [];
        this._at = now;

        this._bubbles();
        const metals = [], anions = [], unit = new Map();
        for (const a of w.atoms.values()) {
            if (a.slab) continue;
            if (a.charge > 0 && IONS[a.symbol]) metals.push(a);
            else {
                const kind = anionOf(a);
                if (!kind) continue;
                const all = w.getMoleculeAtoms(a), id = all.reduce((m, x) => x.id < m.id ? x : m);
                a.stuck = false;
                anions.push({ a, kind, id });
                unit.set(id, { kind, all });
            }
        }

        // Juntar por contacto
        const up = new Map(), root = x => { while (up.has(x)) x = up.get(x); return x; };
        const pair = new Map();
        for (const M of metals) for (const { a, kind, id } of anions) {
            if (!solidOf(M.symbol, kind, M.charge)) continue;
            pair.set(M.symbol + M.charge + kind, [M, kind]);
            if (M.position.distanceTo(a.position) > IONS[M.symbol].radius + ANIONS[kind].r + TOUCH) continue;
            a.stuck = true;                                       // Acids.js: el agua ya no le pasa su H
            const p = root(M), q = root(id);
            if (p !== q) up.set(p, q);
        }
        const heaps = new Map(), put = (x, k) => { const r = root(x); (heaps.get(r) ?? heaps.set(r, { M: [], U: [] }).get(r))[k].push(x); };
        for (const M of metals) put(M, 'M');
        for (const id of unit.keys()) put(id, 'U');

        const painted = new Map(), heavy = [], made = {};
        for (const { M, U } of heaps.values()) {
            if (!M.length || !U.length) continue;
            for (const [name, [m, kind]] of pair) {
                const mine = M.filter(x => x.symbol === m.symbol && x.charge === m.charge), his = U.filter(u => unit.get(u).kind === kind);
                const [c, a] = ratio(m.charge, kind), units = Math.min(Math.floor(mine.length / c), Math.floor(his.length / a));
                if (!units) continue;
                const s = made[name] ??= { M: m, kind, units: 0 };
                s.units += units;
                if (mine.length + his.length < 3) continue;       // una sola pareja todavía no es un sólido
                const { color } = solidOf(m.symbol, kind, m.charge);
                for (const x of [...mine, ...his.flatMap(u => unit.get(u).all)]) { painted.set(x, color); heavy.push(x); }
            }
        }
        for (const a of w.atoms.values()) {
            const c = painted.get(a) ?? null;
            if ((a.solid ?? null) !== c) { a.solid = c; this.changed.add(a); }
        }
        w.engine.sinkers = heavy;

        // Lo que hay, y lo nuevo
        const news = [];
        this.solids = Object.values(made).map(({ M, kind, units }) => {
            const [c, a] = ratio(M.charge, kind), { color, dH } = solidOf(M.symbol, kind, M.charge), name = saltName(M.symbol, M.charge, kind);
            const left = [ionText(M.symbol, M.charge), ionText(kind, -ANIONS[kind].q)];
            for (let k = this._most[name] ?? 0; k < units; k++)
                news.push({ before: [...Array(c).fill(left[0]), ...Array(a).fill(left[1])], after: [name + '↓'], dH });
            this._most[name] = Math.max(this._most[name] ?? 0, units);
            return { name, units, color, ionic: `${count(c, left[0])} + ${count(a, left[1])} → ${name}↓` };
        });
        const busy = new Set([...pair.values()].flatMap(([m, kind]) => [m.symbol, kind]));
        this.free = pair.size ? [...new Set([
            ...metals.filter(m => !busy.has(m.symbol)).map(m => ionText(m.symbol, m.charge)),
            ...[...unit.values()].filter(u => !busy.has(u.kind)).map(u => ionText(u.kind, -ANIONS[u.kind].q)),
        ])] : [];
        return news;
    }
}
