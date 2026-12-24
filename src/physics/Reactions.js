/**
 * Reactions.js — Reacciones químicas de QSim
 *
 * Cuatro pasos elementales; las reacciones grandes salen de encadenarlos:
 *   ruptura       A–B            → A· + B·
 *   transferencia X· + Y–Z       → X–Y + Z·        (también X· + Y=Z → X–Y–Z·)
 *   intercambio   A–B + C–D      → A–C + B–D
 *   adición       A–B + C=D      → A–C–D–B
 *   eliminación   A–B–C–D        → B=C + A–D       (así salen el CO₂ y el agua)
 *   y un enlace sube a doble o triple si a sus dos átomos les sobra valencia.
 *
 * Cuándo ocurren: Arrhenius, k = ν·exp(−Ea/kBT), solo mientras se tocan.
 * Ea se estima con Evans–Polanyi (E₀ + ½·ΔH) y nunca es menor que ΔH. Con ½, la
 * reacción de ida y la de vuelta respetan el equilibrio químico.
 *
 * Energía: romper cuesta y formar libera la energía real de cada enlace
 * (BondData.js). La diferencia pasa a calor en Engine.js.
 *
 * Modos: 'realistic' usa Ea tal cual. 'didactic' baja a 30% la parte de la barrera
 * que un catalizador sí puede bajar. Lo que cuesta energía (ΔH > 0) lo sigue
 * costando completo: cambia CUÁNDO reacciona, no hacia dónde ni cuánto libera.
 */

import { bondData } from './BondData.js';
import { IONS }     from './Engine.js';

export const DIDACTIC_BARRIER = 0.3;

const NU       = 0.1;                                    // 1/fs
const E0       = { split: 0, radical: 0.35, exchange: 1.6, ionic: 0.25 };   // eV
const TOUCH    = 0.85;                                   // fracción de la suma de radios VdW
const MULTIPLE = new Set(['C', 'N', 'O', 'S', 'P']);     // forman dobles
const SEPARATE = 0.2;                                    // eV con que se apartan los fragmentos

const vdw = a => a.elementData?.atomic_structure?.vanderwaals_radius_pm ?? a.radius * 1.7;
const eV  = (a, b, order) => bondData(a, b, order).eV;
const ionic = b => Math.abs((b.atomA.electronegativity || 0) - (b.atomB.electronegativity || 0)) > 1.7;
const other = (b, a) => b.atomA === a ? b.atomB : b.atomA;
const usable = b => !b.lattice && b.type !== 'vdw' && b.targetProgress > 0 && !b.broken && (b.ageFs ?? 999) > 60;

/** Un enlace nuevo no puede nacer más estirado de lo que aguanta */
const REACH = 190;                                       // pm sobre su longitud normal
const inReach = (a, b) => a.position.distanceTo(b.position) < bondData(a, b).pm + REACH;

export class Reactions {

    constructor(world) {
        this.world = world;
        this.onReaction = null;      // ({ before, after, dH }) — kJ/mol, negativo = libera
    }

    /** @param {number} fs — tiempo simulado desde la última vez */
    update(fs) {
        this._raiseOrders();
        this._dissolve();
        const p = this.world.params, T = this.world.engine.temperature;
        if (!p.reactionsEnabled || T < 20 || !(fs > 0)) return;
        // Con baño, su temperatura; la medida brinca mucho con pocos átomos
        this.kT    = 8.617333e-5 * (this.world.bathTemperature() ?? T);
        this.scale = p.reactionMode === 'realistic' ? 1 : DIDACTIC_BARRIER;
        this.fs    = fs;
        this._split();
        this._eliminate();
        this._collide();
    }

    /** ¿Ocurre en este rato una reacción que cambia la energía en dE (eV)? */
    _happens(kind, dE) {
        const up = Math.max(dE, 0), Ea = Math.max(0.02, up, E0[kind] + 0.5 * dE);
        return Math.random() < 1 - Math.exp(-NU * this.fs * Math.exp(-(up + (Ea - up) * this.scale) / this.kT));
    }

    // ── Enlaces dobles y triples ──────────────────────────────────────────

    _raiseOrders() {
        const w = this.world;
        for (const b of w.bonds.values()) {
            if (b.order >= 3 || b.lattice || b.designed || b.type === 'vdw' || b.targetProgress <= 0) continue;
            if ((b.ageFs ?? 0) < 20) continue;
            const { atomA: A, atomB: B } = b;
            if (!MULTIPLE.has(A.symbol) || !MULTIPLE.has(B.symbol)) continue;
            if (b.order === 2 && (A.symbol === 'O' || B.symbol === 'O')) continue;
            if (w.freeValence(A, B) < 1 || w.freeValence(B, A) < 1) continue;
            if (eV(A, B, b.order + 1) <= eV(A, B, b.order)) continue;
            w.setBondOrder(b, b.order + 1);
        }
    }

    // ── Disolver ──────────────────────────────────────────────────────────

    /**
     * Una sal ya formada (Na–Cl) se vuelve Na⁺ y Cl⁻ cuando 3 aguas rodean al metal.
     * De ahí en adelante manda la física: el agua los separa o se reencuentran.
     */
    _dissolve() {
        const w = this.world;
        for (const b of w.bonds.values()) {
            const { atomA: A, atomB: B } = b, p = IONS[A.symbol], q = IONS[B.symbol];
            if (!p || !q || p.q === q.q || b.lattice || b.broken || A.bonds.size > 1 || B.bonds.size > 1) continue;
            const metal = p.q > 0 ? A : B, salt = metal === A ? B : A;
            let waters = 0;
            for (const o of w.grid.getNearby(metal.position))
                if (o.symbol === 'O' && o.usedValence() === 2 && [...o.bonds].filter(k => other(k, o).symbol === 'H' && k.type !== 'vdw').length === 2
                    && o.position.distanceTo(metal.position) < 370) waters++;
            if (waters < 3) continue;
            const name = formula([A.symbol, B.symbol]);
            w.ionize(b);
            this.onReaction?.({ before: [name], after: [metal.symbol + '⁺', salt.symbol + '⁻'], dH: null });
            return;
        }
    }

    // ── Ruptura por calor ─────────────────────────────────────────────────

    _split() {
        for (const b of [...this.world.bonds.values()]) {
            if (!usable(b) || !this._happens('split', b.deEV)) continue;
            this._report([b.atomA], b.deEV, () => {
                this.world.cutBond(b);
                this.world.engine.pushApart(b.atomA, b.atomB, SEPARATE);
            });
            return;                                      // una por cuadro
        }
    }

    // ── Eliminación: sale una molécula chica y queda un doble ─────────────

    _eliminate() {
        const w = this.world;
        for (const mid of w.bonds.values()) {
            if (!usable(mid) || mid.order > 1 || !MULTIPLE.has(mid.atomA.symbol) || !MULTIPLE.has(mid.atomB.symbol)) continue;
            const { atomA: B, atomB: C } = mid, gain = eV(B, C, 2) - mid.deEV;
            if (gain <= 0) continue;
            for (const b1 of B.bonds) {
                if (b1 === mid || !usable(b1) || b1.order > 1) continue;
                const A = other(b1, B);
                for (const b2 of C.bonds) {
                    if (b2 === mid || !usable(b2) || b2.order > 1) continue;
                    const D = other(b2, C);
                    if (A === D || !w.compatible(A, D) || (A.symbol !== 'H' && D.symbol !== 'H') || !inReach(A, D)) continue;
                    const dE = b1.deEV + b2.deEV - gain - eV(A, D, 1);
                    if (!this._happens('exchange', dE)) continue;
                    this._report([B], dE, () => {
                        w.cutBond(b1); w.cutBond(b2);
                        w.engine.ban(A, B); w.engine.ban(C, D);
                        w.setBondOrder(mid, 2);
                        w.formBond(A, D);
                    });
                    return;
                }
            }
        }
    }

    // ── Choques ───────────────────────────────────────────────────────────

    _collide() {
        const w = this.world;
        for (const X of w.atoms.values()) {
            if (X.frozen) continue;
            const open = X.canBond();
            for (const Y of w.grid.getNearby(X.position)) {
                if (Y === X || Y.frozen || (!open && Y.id < X.id)) continue;
                if (X.position.distanceTo(Y.position) > TOUCH * (vdw(X) + vdw(Y))) continue;
                if (w.engine.sameMolecule(X, Y) || !w.compatible(X, Y)) continue;
                if (open && w.freeValence(X, Y) > 0 ? this._transfer(X, Y) : (Y.id > X.id && this._exchange(X, Y))) return;
            }
        }
    }

    /** X· + Y–Z → X–Y + Z· */
    _transfer(X, Y) {
        const w = this.world;
        if (w.freeValence(Y, X) > 0) return false;       // libres los dos: eso ya lo une el mundo
        for (const b of Y.bonds) {
            if (!usable(b)) continue;
            const Z = other(b, Y);
            if (Z === X || Z.symbol === X.symbol) continue;       // quedaría igual
            const cost = b.order > 1 ? b.deEV - eV(Y, Z, b.order - 1) : b.deEV;
            const dE   = cost - eV(X, Y, 1);
            if (!this._happens(ionic(b) ? 'ionic' : 'radical', dE)) continue;
            this._report([X, Y], dE, () => {
                if (b.order > 1) w.setBondOrder(b, b.order - 1);
                else { w.cutBond(b); w.engine.pushApart(Y, Z, SEPARATE / 2); }
                w.formBond(X, Y);
            });
            return true;
        }
        return false;
    }

    /** A–B + C–D → A–C + B–D, o adición si C=D */
    _exchange(A, C) {
        const w = this.world;
        for (const b1 of A.bonds) {
            if (!usable(b1)) continue;
            const B = other(b1, A);
            for (const b2 of C.bonds) {
                if (!usable(b2)) continue;
                const D = other(b2, C);
                if (B === C || D === A || B === D || A.symbol === D.symbol || B.symbol === C.symbol || (b1.order > 1 && b2.order > 1)) continue;
                if (w._bondExists(B, D) || !w.compatible(B, D)) continue;
                if (!inReach(B, D) || !inReach(A, C)) continue;
                const cost = b => b.order > 1 ? b.deEV - eV(b.atomA, b.atomB, b.order - 1) : b.deEV;
                const dE   = cost(b1) + cost(b2) - eV(A, C, 1) - eV(B, D, 1);
                const soft = ionic(b1) || ionic(b2);
                if (!this._happens(soft ? 'ionic' : 'exchange', dE)) continue;
                this._report([A, C], dE, () => {
                    for (const [b, p, q] of [[b1, A, B], [b2, C, D]]) {
                        if (b.order > 1) w.setBondOrder(b, b.order - 1);
                        else { w.cutBond(b); w.engine.ban(p, q); }
                    }
                    w.formBond(A, C);
                    w.formBond(B, D);
                });
                return true;
            }
        }
        return false;
    }

    // ── Aviso para la interfaz ────────────────────────────────────────────

    _report(seeds, dE, act) {
        const w = this.world, split = set => {
            const seen = new Set(), out = [];
            for (const a of set) if (!seen.has(a)) { const m = w.getMoleculeAtoms(a); m.forEach(x => seen.add(x)); out.push(m); }
            return out;
        };
        const before = split(seeds), all = before.flat();
        const names  = before.map(m => formula(m.map(a => a.symbol))).sort();
        act();
        this.onReaction?.({ before: names, after: split(all).map(m => formula(m.map(a => a.symbol))).sort(), dH: dE * 96.485 });
    }
}

const SUB   = '₀₁₂₃₄₅₆₇₈₉';
const toSub = k => String(k).replace(/\d/g, d => SUB[d]);
/** ['H','O','H'] → 'H₂O', en el orden que se usa en clase: H₂SO₄, NaOH, NH₃, CH₄ */
const RANK = ['Cs','K','Na','Li','Ca','Mg','Al','Fe','Zn','Cu','Si','H','P','S','C','N','I','Br','Cl','O','F'];
export function formula(symbols) {
    const n = {};
    for (const s of symbols) n[s] = (n[s] ?? 0) + 1;
    if (n.H && Object.keys(n).every(s => s === 'N' || s === 'P' || s === 'H')) {
        const c = n.N ? 'N' : 'P';                                       // NH₃, PH₃
        if (n[c]) return c + (n[c] > 1 ? toSub(n[c]) : '') + 'H' + (n.H > 1 ? toSub(n.H) : '');
    }
    const base = ['Cs','K','Na','Li','Ca','Mg','Al'].some(s => n[s]) && n.O && n.O === n.H;   // NaOH
    const pos = s => n.C && s === 'C' ? -2 : n.C && s === 'H' ? -1 : base && s === 'H' ? 99 : (RANK.indexOf(s) + 1 || 5);
    return Object.keys(n).sort((a, b) => pos(a) - pos(b))
        .map(s => s + (n[s] > 1 ? toSub(n[s]) : '')).join('');
}
