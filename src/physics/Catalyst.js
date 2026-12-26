/**
 * Catalyst.js — Reacciones sobre una placa de metal
 *
 * La placa son átomos fijos de Pt, Pd o Ni. Los pasos son los que se le conocen a cada
 * reacción, y el * marca lo que está pegado al metal:
 *
 *   H₂O₂    H₂O₂ → H₂O + O*        H₂O₂ + O* → H₂O + O₂
 *   NO+CO   NO → N* + O*           CO + O* → CO₂          2 N* → N₂
 *   C₂H₄    H₂ → 2 H*              C₂H₄ + H* → C₂H₅*      C₂H₅* + H* → C₂H₆
 *
 * De libro: los pasos y las barreras (kJ/mol, medidas). Física: llegar, pegarse, encontrarse
 * e irse. Con esas barreras tardaría desde microsegundos hasta horas; para verlo en ps se
 * resta lo mismo (`fast`) a la ruta con metal y a la ruta sin él, así que la ventaja del
 * catalizador queda intacta. Lo de la ruta sin metal, aun así, no alcanza a ocurrir.
 *
 * Fuentes: H₂O₂ 75 → 49 (Moelwyn-Hughes) · C₂H₄ 180 → 34 (Pease; Horiuti y Miyahara,
 * NSRDS-NBS 13) · NO sin metal 254 o más (Wu y Yeh 1996), con Pt ~63 (Frank 1998, medida
 * con H₂ en un catalizador parecido).
 */

import { bondData } from './BondData.js';

const NU    = 0.1;                       // 1/fs
const QUICK = 0.12;                      // eV — los pasos que siguen al difícil
const KJ    = 96.485;
const LIGHT = { H: 1, C: 4, N: 3, O: 2 };

export const RECIPES = {
    h2o2: { metal: 'Pt', alone: 75,  helped: 49, fast: 33, dH: -98,  T: 300, needs: ['H₂O₂'],         made: 'O₂',
        net: '2 H₂O₂ → 2 H₂O + O₂' },
    nox:  { metal: 'Pt', alone: 254, helped: 63, fast: 30, dH: -373, T: 600, needs: ['NO', 'CO'],     made: 'CO₂',
        net: '2 NO + 2 CO → N₂ + 2 CO₂' },
    c2h4: { metal: 'Ni', alone: 180, helped: 34, fast: 15, dH: -137, T: 300, needs: ['C₂H₄', 'H₂'],   made: 'C₂H₆',
        net: 'C₂H₄ + H₂ → C₂H₆' },
};
const WHO = { 'H₂O₂': 'h2o2', NO: 'nox', CO: 'nox', 'C₂H₄': 'c2h4', 'H₂': 'c2h4' };
const LEAVE = new Set(['H₂O', 'O₂', 'N₂', 'CO₂', 'C₂H₆']);

export const isPlateMetal = a => a.symbol === 'Pt' || a.symbol === 'Pd' || a.symbol === 'Ni';

/** CO y NO son estables aunque les cuenten brazos libres: aceptan un O o un H, no se encadenan entre sí */
export function shyWith(a, b) {
    if ((a.symbol !== 'C' && a.symbol !== 'N') || b.symbol === 'O' || b.symbol === 'H' || a.bonds.size !== 1) return false;
    const k = a.bonds.values().next().value;
    return k.order > 1 && other(k, a).symbol === 'O';
}

const alive = b => b.type !== 'vdw' && !b.broken && b.targetProgress > 0;
const other = (b, a) => b.atomA === a ? b.atomB : b.atomA;

export class Catalyst {

    constructor(world, name) {
        this.world = world;
        this.name  = name;
        this.plate = [];
        this._from = 0;                  // con cuántos átomos empezó la placa
        this._first = null;
    }

    /** Placa presente, qué toca y cómo se pega. Barato: solo cambia algo tras una reacción */
    _look() {
        const w = this.world, first = w.atoms.keys().next().value ?? null;
        if (first !== this._first) { this._first = first; this._from = 0; }
        const plate = [];
        for (const a of w.atoms.values()) if (a.frozen && isPlateMetal(a)) plate.push(a);
        this.plate = plate.length >= 8 ? plate : [];
        this._from = Math.max(this._from, this.plate.length);
        this.mols = [];
        if (!this.plate.length) {
            if (!w.reactions.redox.active) for (const a of w.atoms.values()) if (a.ads || a.grip) { a.ads = false; a.grip = 0; w.engine.dirty = true; }
            return;
        }
        const seen = new Set();
        for (const a of w.atoms.values()) {
            if (seen.has(a) || isPlateMetal(a)) continue;
            const all = w.getMoleculeAtoms(a), name = this.name(all);
            for (const x of all) seen.add(x);
            const mol = { name, all, near: all.some(x => this._touches(x)) };
            this.mols.push(mol);
            const known = WHO[name] || LEAVE.has(name);
            for (const x of all) {
                let used = 0;
                for (const b of x.bonds) if (alive(b)) used += b.order ?? 1;
                // Átomo con un brazo suelto que toca el metal: el metal lo sostiene
                const ads  = !known && !x.charge && used < (LIGHT[x.symbol] ?? 0) && (x.ads || this._touches(x));
                const grip = ads ? 2 : WHO[name] ? 1 : 0;
                if ((x.ads ?? false) !== ads || (x.grip ?? 0) !== grip) { x.ads = ads; x.grip = grip; w.engine.dirty = true; }
            }
        }
    }

    _touches(a) {
        for (const m of this.plate) if (m.position.distanceTo(a.position) < m.radius + a.radius + 150) return true;
        return false;
    }

    /** @returns {{before, after, dH}|null} un paso, como mucho */
    update(fs, kT) {
        this._look();
        if (!this.plate.length) return null;
        const metal = this.plate[0].symbol;
        const hard = id => {
            const r = RECIPES[id];
            // El níquel solo hidrogena; el platino y el paladio hacen las tres
            return metal === 'Ni' && id !== 'c2h4' ? 0 : this._chance(fs, kT, (r.helped - r.fast) / KJ);
        };
        const quick = this._chance(fs, kT, QUICK), yes = p => Math.random() < p;
        const held = s => this.mols.filter(m => m.all.some(a => a.ads && a.symbol === s));
        const single = s => held(s).filter(m => m.all.length === 1).map(m => m.all[0]);

        for (const m of this.mols) {
            if (!m.near) continue;
            if (m.name === 'H₂O₂') {
                const O = m.all.filter(a => a.symbol === 'O'), free = single('O').find(o => this._reach(O[0], o) || this._reach(O[1], o));
                if (free ? yes(quick) : yes(hard('h2o2'))) return this._peroxide(m, O, free);
            } else if (m.name === 'NO' && yes(hard('nox'))) {
                return this._step([m], () => { this._cut(m.all[0], m.all[1]); return m.all; });
            } else if (m.name === 'H₂' && yes(hard('c2h4'))) {
                return this._step([m], () => { this._cut(m.all[0], m.all[1]); return m.all; });
            } else if (m.name === 'CO') {
                const C = m.all.find(a => a.symbol === 'C'), o = single('O').find(x => this._reach(C, x));
                if (o && yes(quick)) return this._step([m, { all: [o], name: 'O' }], () => {
                    this.world.setBondOrder(this._bond(...m.all), 2);
                    this._join(C, o, 2);
                    return [];
                });
            } else if (m.name === 'C₂H₄') {
                const C = m.all.filter(a => a.symbol === 'C'), h = single('H').find(x => C.some(c => this._reach(c, x)));
                if (h && yes(quick)) return this._step([m, { all: [h], name: 'H' }], () => {
                    const c = this._reach(C[0], h) ? C[0] : C[1];
                    this.world.setBondOrder(this._bond(C[0], C[1]), 1);
                    this._join(c, h, 1);
                    return [C[0] === c ? C[1] : C[0]];
                });
            }
        }
        // Entre los que ya están pegados
        for (const m of held('C')) {
            const c = m.all.find(a => a.ads), h = single('H').find(x => this._reach(c, x));
            if (h && yes(quick)) return this._step([m, { all: [h], name: 'H' }], () => { this._join(c, h, 1); return []; });
        }
        for (const [s, order] of [['N', 3], ['O', 2]]) {
            if (s === 'O' && this.mols.some(m => m.name === 'CO')) continue;     // con CO a la mano, el O* se va con él
            const list = single(s);
            for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++)
                if (this._reach(list[i], list[j]) && yes(quick))
                    return this._step([{ all: [list[i]], name: s }, { all: [list[j]], name: s }], () => { this._join(list[i], list[j], order); return []; });
        }
        return null;
    }

    _chance(fs, kT, Ea) { return 1 - Math.exp(-NU * fs * Math.exp(-Ea / kT)); }
    _reach(a, b) { return a.position.distanceTo(b.position) < bondData(a, b).pm + 190; }
    _bond(a, b) { for (const k of a.bonds) if (alive(k) && other(k, a) === b) return k; return null; }

    /** El H de un O pasa al otro y queda agua; el O que se queda solo va al metal o se une al que ya estaba */
    _peroxide(m, O, free) {
        const keep = free && !this._reach(O[1], free) ? O[1] : O[0], gone = keep === O[0] ? O[1] : O[0];
        return this._step(free ? [m, { all: [free], name: 'O' }] : [m], () => {
            const k = [...gone.bonds].find(b => other(b, gone).symbol === 'H'), H = other(k, gone);
            this._cut(gone, keep); this._cut(gone, H);
            this._join(keep, H, 1);
            if (!free) return [gone];
            this._join(gone, free, 2);
            return [];
        });
    }

    _cut(a, b)  { this.world.cutBond(this._bond(a, b)); this.world.engine.ban(a, b); }
    _join(a, b, order) {
        a.ads = b.ads = false;
        // El H llega ya a su distancia: si la recorre a tirones, calienta todo
        const [h, x] = a.symbol === 'H' ? [a, b] : [b, a];
        if (h.symbol === 'H') h.position.sub(x.position).setLength(bondData(a, b).pm).add(x.position);
        const k = this.world.formBond(a, b);
        if (h.symbol === 'H') k.ageFs = 200;
        if (order > 1) this.world.setBondOrder(k, order);
        return k;
    }

    /** @param {() => Atom[]} act — devuelve los que quedan pegados al metal */
    _step(mols, act) {
        const all = mols.flatMap(m => m.all), star = m => m.name + (m.all.some(a => a.ads) ? '*' : '');
        const before = mols.map(star).sort();
        for (const a of act()) a.ads = true;
        this.world.engine.dirty = true;
        const after = [], seen = new Set();
        for (const a of all) if (!seen.has(a)) {
            const g = this.world.getMoleculeAtoms(a);
            g.forEach(x => seen.add(x));
            after.push(star({ all: g, name: this.name(g) }));
        }
        return { before, after: after.sort(), dH: null };
    }

    /** Para el letrero. @returns {{id, recipe, metal, on, made, spent}|null} */
    state() {
        const w = this.world, seen = new Set(), n = {};
        let plate = 0, metal = null;
        for (const a of w.atoms.values()) {
            if (a.frozen && isPlateMetal(a)) { plate++; metal = a.symbol; continue; }
            if (seen.has(a)) continue;
            const g = w.getMoleculeAtoms(a), name = this.name(g);
            g.forEach(x => seen.add(x));
            n[name] = (n[name] ?? 0) + 1;
        }
        const has = r => r.needs.some(k => n[k]) || n[r.made];
        const on  = plate >= 8;
        let id = w.params.recipe && has(RECIPES[w.params.recipe] ?? { needs: [] }) ? w.params.recipe : null;
        if (!id && on) id = Object.keys(RECIPES).find(k => has(RECIPES[k])) ?? null;
        if (!id) return null;
        return { id, recipe: RECIPES[id], metal: metal ?? RECIPES[id].metal, on, made: n[RECIPES[id].made] ?? 0, spent: Math.max(0, this._from - plate) };
    }
}
