/**
 * Acids.js — Ácidos y bases: un protón (H⁺) que cambia de dueño
 *
 *   ácido + agua     HCl + H₂O  → Cl⁻ + H₃O⁺
 *   salto            H₃O⁺ + H₂O → H₂O + H₃O⁺       (así viaja el H⁺ por el agua)
 *   neutralización   H₃O⁺ + OH⁻ → 2 H₂O
 *   y todo lo que salga de juntar un donador con un aceptador.
 *
 * Quién lo suelta y quién lo toma lo deciden los pKa medidos: pasar un protón de un
 * ácido a otro cuesta ΔG = kT·ln10·(pKa del que da − pKa del que recibe). Por eso el
 * HCl se separa casi siempre y el vinagre casi nunca, sin escribir la regla.
 *
 * Es un modelo con datos de libro, no mecánica cuántica: el salto ocurre cuando el H
 * ya apunta a su nuevo dueño, y su calor sale de las entalpías medidas (no de las
 * fuerzas del motor, que no saben de solvatación).
 */

import { bondData } from './BondData.js';

const NU      = 0.1;         // 1/fs, igual que en Reactions.js
const HOP     = 0.10;        // eV — barrera del salto entre iguales (~1 salto por ps en agua real)
const EASY    = 0.05;        // eV — si va de bajada
const NEAR_H  = 205;         // pm — del H a quien lo recibe (un puente de hidrógeno mide ~190)
const HEAVY   = 310;         // pm — entre los dos átomos pesados
const REST    = 150;         // fs — un protón recién llegado se queda un rato
const SHELL   = 430;         // pm — aguas que cuentan como "alrededor"
const SOLVENT = 3;           // aguas para que se separen cargas

const HALIDE  = { F: 3.17, Cl: -6.3, Br: -9, I: -9.3 };
const WATER   = 15.7, HYDRONIUM = -1.7, AMMONIUM = 9.25;

/** ΔH de soltar el H⁺ en agua, kJ/mol (medido) */
const HEAT = [[HYDRONIUM, 0], [WATER, 55.8], [AMMONIUM, 52.2], [3.17, -13.3], [-6.3, -74.8], [-9, -85.1], [-9.3, -81.7],
    [4.76, -0.4], [6.35, 9.2], [10.33, 14.7], [-3.1, -33.3], [-3, -73.3], [1.99, -21.9], [2.15, -8.0], [7.2, 3.6], [12.32, 16.0]];
const heatOf = pKa => HEAT.find(h => h[0] === pKa)?.[1] ?? null;

const alive   = b => b.type !== 'vdw' && !b.broken && b.targetProgress > 0;
const other   = (b, a) => b.atomA === a ? b.atomB : b.atomA;
const mates   = a => [...a.bonds].filter(alive).map(b => other(b, a));
/** Coseno del ángulo a–c–b */
const cos     = (a, c, b) => {
    const p = a.position, q = c.position, r = b.position;
    const x = p.x - q.x, y = p.y - q.y, z = p.z - q.z, u = r.x - q.x, v = r.y - q.y, w = r.z - q.z;
    return (x * u + y * v + z * w) / Math.sqrt((x * x + y * y + z * z) * (u * u + v * v + w * w) || 1);
};
const doubleO = x => [...x.bonds].filter(b => alive(b) && b.order > 1 && other(b, x).symbol === 'O').length;

/** pKa de X–O–H según lo que cuelga de X */
function oxyAcid(X, O) {
    const twins = [...X.bonds].filter(b => alive(b) && b.order === 1 && other(b, X).symbol === 'O' && other(b, X) !== O).map(b => other(b, X));
    const lost  = twins.filter(o => o.charge < 0).length;          // protones que ya soltó
    const acid  = twins.filter(o => o.charge < 0 || mates(o).some(m => m.symbol === 'H')).length;
    switch (X.symbol) {
        case 'C': return !doubleO(X) ? null : acid ? [6.35, 10.33][Math.min(lost, 1)] : 4.76;
        case 'N': return -3.1;      // medido: -1.4; en esta cajita el par se reencuentra más que en un vaso
        case 'S': return doubleO(X) >= 2 ? [-3, 1.99][Math.min(lost, 1)] : null;
        case 'P': return [2.15, 7.2, 12.32][Math.min(lost, 2)];
        default:  return null;
    }
}

/** pKa de D soltando un H, o null si no lo suelta */
export function acidity(D) {
    if (D.symbol in HALIDE) return D.charge ? null : HALIDE[D.symbol];
    if (D.symbol === 'N')   return D.charge > 0 ? AMMONIUM : null;
    if (D.symbol !== 'O' || D.charge < 0) return null;
    if (D.charge > 0) return HYDRONIUM;
    const rest = mates(D).filter(m => m.symbol !== 'H');
    return !rest.length ? (mates(D).length === 2 ? WATER : null) : rest.length === 1 && mates(D).length === 2 ? oxyAcid(rest[0], D) : null;      // sin H no hay qué soltar
}

/** pKa de lo que quedaría si A recibe un H, o null si no lo recibe */
export function basicity(A) {
    if (A.symbol === 'F') return A.charge < 0 ? HALIDE.F : null;
    const m = mates(A);
    // Aminas: el par libre debe estar disponible (no en amidas ni anillos aromáticos)
    if (A.symbol === 'N') return !A.charge && m.length === 3 && A.usedValence() === 3
        && m.every(x => x.symbol === 'H' || (x.symbol === 'C' && x.usedValence() === mates(x).length)) ? AMMONIUM : null;
    if (A.symbol !== 'O') return null;
    if (A.charge < 0) return m.length !== 1 ? null : m[0].symbol === 'H' ? WATER : oxyAcid(m[0], A);
    return !A.charge && m.length === 2 && m.every(x => x.symbol === 'H') ? HYDRONIUM : null;
}

/** Aguas (ya completas) alrededor de un punto */
export function watersNear(world, p, reach) {
    let n = 0;
    for (const o of world.grid.getNearby(p))
        if (o.symbol === 'O' && !o.charge && o.position.distanceTo(p) < reach && basicity(o) !== null) n++;
    return n;
}

export class Acids {

    /** @param {World} world @param {(molecule: Atom[]) => string} name */
    constructor(world, name) {
        this.world = world;
        this.name  = name;
    }

    /** Un salto por llamada, como mucho. @returns {{before, after, dH}|null|true} true = salto entre iguales */
    update(fs, kT) {
        const w = this.world, now = w.engine.time;
        for (const H of w.atoms.values()) {
            if (H.symbol !== 'H' || H.frozen || H.charge || now - (H._movedAt ?? -1e9) < REST) continue;
            let bond = null;
            for (const b of H.bonds) if (alive(b)) { bond = b; break; }
            if (!bond || bond.order > 1) continue;
            const D = other(bond, H);
            if (!/^(O|N|F|Cl|Br|I)$/.test(D.symbol)) continue;
            let give = null;
            for (const A of w.grid.getNearby(H.position)) {
                if (A === D || !/^(O|N|F)$/.test(A.symbol) || A.position.distanceTo(H.position) > NEAR_H) continue;
                if (A.position.distanceTo(D.position) > HEAVY || w.engine.sameMolecule(A, D)) continue;
                // Como un puente de hidrógeno: D–H···A casi en línea y por el lado libre de A
                if (cos(D, H, A) > -0.6 || mates(A).some(m => cos(m, A, H) > 0.2)) continue;
                give ??= acidity(D);
                if (give === null) break;
                const take = basicity(A);
                if (take === null || (A.stuck && give > 7)) continue;          // ya es parte del sólido: solo un ácido se lo lleva
                const dG = kT * Math.LN10 * (give - take);
                const Ea = dG < -0.01 ? EASY : HOP + Math.max(0, dG);
                if (Math.random() >= 1 - Math.exp(-NU * fs * Math.exp(-Ea / kT))) continue;
                // Aparecen dos cargas de donde no había: solo si el agua las puede rodear.
                // El HCl con amoniaco es la excepción conocida: hace humo blanco de NH₄Cl en seco
                const splits = !D.charge && !A.charge;
                if (splits && give - take > -10 && watersNear(w, D.position, SHELL) < SOLVENT) continue;
                return this._move(H, bond, D, A, give, take);
            }
        }
        return null;
    }

    _move(H, bond, D, A, give, take) {
        const w = this.world, hop = give === take;
        const before = [this.name(w.getMoleculeAtoms(D)), this.name(w.getMoleculeAtoms(A))].sort();
        const sound = w._onBondCreated;
        if (hop) w._onBondCreated = null;                        // salta tan seguido que sería puro ruido
        w.cutBond(bond);
        D.setIon(D.charge - 1);
        // Llega ya a su distancia: si no, la recorre a tirones y calienta todo
        const pm = bondData(A, H).pm;
        H.position.sub(A.position).setLength(pm).add(A.position);
        const born = w.formBond(A, H);
        if (born) born.ageFs = 200;
        A.setIon(A.charge + 1);
        w._onBondCreated = sound;
        H._movedAt = w.engine.time;
        const a = heatOf(give), b = heatOf(take), dH = a === null || b === null ? null : a - b;
        w.engine.owed = true;                                    // el agua aún no se acomoda a la carga: se cobra ahora y vuelve después
        if (!hop) w.engine.tableHeat(-(dH ?? 0) / 96.485);
        w._sizeOf = -1;
        if (hop) return true;
        return { before, after: [this.name(w.getMoleculeAtoms(D)), this.name(w.getMoleculeAtoms(A))].sort(), dH };
    }
}
