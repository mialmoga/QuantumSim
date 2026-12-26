/**
 * Engine.js — Dinámica molecular clásica de QSim
 *
 * Un solo sistema de unidades para todo:
 *   distancia pm · masa u · energía eV · tiempo fs · velocidad pm/fs
 *   aceleración [pm/fs²] = ACC · fuerza[eV/pm] / masa[u]
 *
 * Tiempo: el motor solo sabe de femtosegundos. Cuántos caben en un segundo visto
 * lo decide World.update (cámara lenta).
 *
 * Fuerzas:
 *   Morse         enlaces (energía real del enlace)
 *   Angular       geometría VSEPR
 *   Lennard-Jones contacto y Van der Waals. ε sale de polarizabilidad e
 *                 ionización (London), calibrado con gases nobles
 *   Coulomb       cargas parciales por electronegatividad, entre moléculas
 *                 (de aquí salen los puentes de hidrógeno del agua)
 *   Iones         átomos con carga propia (atom.charge) y sin enlaces: el cristal de
 *                 sal se sostiene solo por atracción, y el agua lo puede deshacer
 *
 * Integrador: Verlet de dos tiempos (r-RESPA): enlaces y ángulos cada ~0.5 fs,
 * fuerzas entre moléculas cada ~2 fs. Conserva la energía y da lo mismo a 30 o
 * a 60 fps. Termostato: Langevin (choques con un baño a temperatura T).
 * Paredes: resorte suave que conserva la energía; si la pared tiene temperatura,
 * agita o frena a lo que la toca.
 *
 * No depende de Three.js: usa los objetos Atom/Bond solo por sus campos.
 */

import { ANIONS, anionOf, solidOf } from './Solubility.js';
import { isPlateMetal as isCatalyst } from './Catalyst.js';

const isPlateMetal = a => isCatalyst(a) || !!a.slab;        // o el metal que se oxida (Redox.js)

export const KB  = 8.617333e-5;      // eV/K
export const ACC = 96.4853;          // (pm/fs²) por (eV/pm)/u
const COULOMB    = 1439.964;         // eV·pm
const ATM        = 1.5812e12;        // (eV/pm³) → atm

const CUTOFF    = 600;               // pm
const CUTOFF_ION = 1000;             // pm — entre iones la fuerza llega más lejos
const SKIN      = 80;                // pm — margen de la lista de vecinos
const LONDON    = 2.0;               // calibra ε con Ne, Ar, Kr y Xe
const IN_BOND   = 0.35;              // un átomo enlazado es menos polarizable
const IN_WATER  = 0.80;              // N/O/F: con esto y rm·1.165 sale el dímero de agua real
const SOFT      = 0.72;              // bajo esta fracción de rm la repulsión es lineal
const POLARIZE  = 1.25;              // la carga aumenta cuando está rodeada
const DT_H      = 0.5;               // fs, subpaso si hay hidrógeno (vibra en ~8 fs)
const DT_HEAVY  = 1.2;
const DT_SLOW   = 2.0;               // fs, fuerzas entre moléculas (cambian más despacio)
const DT_REACT  = 1.0;               // igual, si hay átomos por enlazarse
const MAX_STEPS = 3;                 // pasos lentos por llamada a step()
const WALL_K    = 1e-3;              // eV/pm² — a 300 K un átomo entra ~5 pm en la pared
const DEEP      = 60;                // pm — más hondo que esto se recoloca
const WALL_TAU  = 25;                // fs — qué tan rápido contagia su temperatura una pared
const TENSE     = 0.045;             // eV/pm — fuerza que el calor normal casi nunca produce
const V_MAX     = 200;               // pm/fs — seguro contra explosiones

// Iones: Rmin/2 (pm) y ε (eV) de Joung y Cheatham (2008) para agua tipo TIP3P
const KCAL = 0.0433641;
export const IONS = {
    // radius = radio iónico (Shannon), el que se dibuja
    Li: { q: 1, radius: 76, r: 102.5, e: 0.0279 * KCAL }, Na: { q: 1, radius: 102, r: 136.9, e: 0.0874 * KCAL }, K: { q: 1, radius: 138, r: 170.5, e: 0.1937 * KCAL },
    F: { q: -1, radius: 133, r: 230.3, e: 0.0034 * KCAL }, Cl: { q: -1, radius: 181, r: 251.3, e: 0.0356 * KCAL },
    Br: { q: -1, radius: 196, r: 260.8, e: 0.0587 * KCAL }, I: { q: -1, radius: 220, r: 286.0, e: 0.0537 * KCAL },
    // Los que precipitan. r y e aproximados: puestos para que el agua quede a la distancia medida
    Ag: { q: 1, radius: 115, r: 150, e: 0.05 * KCAL }, Mg: { q: 2, radius: 72, r: 128, e: 0.015 * KCAL }, Ca: { q: 2, radius: 100, r: 152, e: 0.06 * KCAL },
    Ba: { q: 2, radius: 135, r: 183, e: 0.20 * KCAL }, Cu: { q: 2, radius: 73, r: 152, e: 0.015 * KCAL }, Pb: { q: 2, radius: 119, r: 165, e: 0.10 * KCAL },
    Fe: { q: 3, radius: 65, r: 130, e: 0.015 * KCAL }, Zn: { q: 2, radius: 74, r: 140, e: 0.015 * KCAL },
};
// Un ion de carga 2 o 3 aprieta la nube del agua, que lo tapa en parte. Estas aguas son rígidas
// de carga, así que se le descuenta aquí (corrección electrónica del continuo, 0.75)
const SHIELD = { 2: 0.75, 3: 0.6 };
// Un par insoluble (Solubility.js) se pega al tocarse, y se busca un poco desde lejos: en un
// vaso hay tiempo de sobra para que se encuentren; aquí son picosegundos
const STICK = 0.35;                  // eV
const SEEK  = 1.5, SEEK_R = 1000;    // eV, pm
const SINK  = 1.2e-4;                // eV/pm — peso exagerado de un sólido dentro del agua
const LIFT  = 2.0e-4;                // y el empuje, igual de exagerado, de un gas: una burbuja sube
const WATER_O   = { r: 176.8, e: 0.152 * KCAL };
// Núcleo duro del H polar: sin él, el agua apretada mete su H dentro del O vecino.
// U = CORE_EV·(r0/r)^12 con r0 donde ya estorba, antes de la distancia normal
const CORE_EV   = 0.02;
const CORE_OMINUS = 172;             // O⁻: con su carga completa, los H se le encajaban a 130 pm (real: ~170)
const CORE_O    = 145, CORE_ION = { F: 140, Cl: 180, Br: 195, I: 215 };
const SOFT_ION  = 0.45;              // los iones se acercan mucho más que dos átomos neutros

let _spare = null;
function gauss() {
    if (_spare !== null) { const s = _spare; _spare = null; return s; }
    let u, v, r;
    do { u = 2 * Math.random() - 1; v = 2 * Math.random() - 1; r = u * u + v * v; } while (r >= 1 || r === 0);
    const f = Math.sqrt(-2 * Math.log(r) / r);
    _spare = v * f;
    return u * f;
}

// ── Datos de átomos y pares ──────────────────────────────────────────────────

/** Fracción de carga que se va al más electronegativo (Pauling) */
const ionicShare = (a, b) => {
    const d = (a.electronegativity || 0) - (b.electronegativity || 0);
    return a.electronegativity && b.electronegativity ? (1 - Math.exp(-d * d / 4)) * Math.sign(d) : 0;
};

/** ε de London para un par, en eV */
function londonEps(a, b, rm) {
    const pa = a.elementData?.electromagnetism_and_mechanics?.polarizability_angstrom3 || 1;
    const pb = b.elementData?.electromagnetism_and_mechanics?.polarizability_angstrom3 || 1;
    const ia = a.elementData?.atomic_structure?.ionization_energy_eV || 10;
    const ib = b.elementData?.atomic_structure?.ionization_energy_eV || 10;
    const r  = rm / 100;
    return LONDON * 1.5 * pa * pb * ia * ib / (ia + ib) / (2 * r ** 6);
}

export function idealAngle(center, nBonds, doubles) {
    if (nBonds === 2) {
        if (doubles >= 2) return 180;
        const d = center.elementData?.reactivity?.ideal_bond_angle;
        if (doubles === 1) return 120;
        return d ?? 180;
    }
    if (nBonds === 3) return doubles ? 120 : (center.elementData?.reactivity?.ideal_bond_angle ?? 120);
    if (nBonds === 4) return 109.5;
    return 90;
}

// ── Motor ────────────────────────────────────────────────────────────────────

export class Engine {

    constructor() {
        this.time        = 0;          // fs simulados
        this.pressure    = 0;          // atm, promedio reciente
        this.temperature = 0;          // K, promedio reciente
        this.quiet       = false;      // el próximo cambio de enlaces no genera calor
        this.dirty       = true;       // cambiaron átomos o enlaces
        this._push       = 0;          // impulso a paredes acumulado
        this._pushTime   = 0;
        this._pairs      = new Float64Array(0);
        this._nPairs     = 0;
        this._heat       = 0;          // eV por repartir (reacciones); negativo = deuda
        this.owed        = false;      // el próximo cambio es un protón que saltó: la energía se cobra siempre
        this._debt       = 0;          // eV que esos saltos deben
        this._goal       = null;       // { T, until } — a dónde lleva una reacción cuyo calor es de tabla
        this.floaters    = [];         // átomos de un gas dentro del agua (Grains.js)
        this.chill       = -1;         // hasta cuándo enfría más fuerte el baño
        this.sinkers     = [];         // átomos de un sólido en el agua (Grains.js)
        this._bans       = [];         // pares recién separados, no se buscan por un rato
    }

    /**
     * Avanza hasta `fs` femtosegundos (como máximo maxStep por llamada).
     * @param {Map<number, Atom>} atoms
     * @param {Map<number, Bond>} bonds
     * @param {number} total — fs
     * @returns {number} fs avanzados
     * @param {Object} env — ver World._environment()
     */
    step(atoms, bonds, total, env) {
        if (!atoms.size) return total;
        if (this._goal && (env.bathT !== null || this._goal.until < this.time)) this._goal = null;
        // Cargas nuevas en un solo punto sueltan ahí mucho calor: el agua de un vaso se lo lleva enseguida
        if (this.time < this.chill && env.bathT !== null) env = { ...env, bathTau: Math.min(env.bathTau, 25) };
        if (this._goal) env = { ...env, bathT: this._goal.T };
        const old = this.list, changed = this.dirty;
        this._load(atoms, bonds, env);
        const n     = Math.min(MAX_STEPS, Math.max(1, Math.ceil(total / this._dtSlow)));
        const dt    = Math.min(total / n, this._dtSlow);
        const inner = Math.ceil(dt / (this._dtFast * (this.temperature > 1500 ? 0.5 : 1)));   // caliente = más fino
        this._slow(env); this._fast(env);
        // Cambiaron los enlaces: la energía que apareció o faltó es el calor de la
        // reacción. Así la cuenta cierra sin importar qué reacción fue.
        const same = changed && old && old.length === this.list.length && old.every((a, i) => a === this.list[i]);
        if (same) this._settle(env);
        if (this.quiet) this.quiet = false;                       // un par iónico se separó: no es calor de reacción
        else if (same && this.potential !== undefined) {       // en el primer paso no hay con qué comparar
            const dU = this.potential - (this._uFast + this._uSlow);
            if (this.owed) this._debt += dU; else this._heat += dU;
        }
        this.owed = false;
        for (let s = 0; s < n; s++) this._advance(dt, inner, env);
        this.time += dt * n;
        for (const { b } of this.bonds) if (b._snap) { b._snap = false; b._breakBond(); this.dirty = true; }
        this._shareHeat(env);
        if (this._bans.length && this._bans[0].until < this.time) {
            this._bans = this._bans.filter(b => b.until >= this.time);
            this.dirty = true;
        }
        this._store();
        this._measure(dt * n, env);
        return dt * n;
    }

    /** Lo más que conviene avanzar de una vez: entre pasos se revisan choques y enlaces */
    get maxStep() { return MAX_STEPS * (this._dtSlow ?? DT_REACT); }

    /** Reloj y medidores al volver a una escena guardada */
    reset(time, temperature) {
        this.time = time;
        this.chill = -1;
        this.temperature = temperature;
        this._warm = temperature > 0;
        this.pressure = this._push = this._pushTime = this._heat = this._debt = 0;
        this._goal = null;
        this._bans = [];
        this._x0   = null;
        this.quiet = this.dirty = true;
    }

    /**
     * Acomoda sin mover el reloj: cada átomo baja por donde lo empujan hasta que nada
     * está encimado. Para usar después de poner moléculas o cristales.
     * @returns {number} energía final, eV
     */
    relax(atoms, bonds, env, steps = 250) {
        if (!atoms.size) return 0;
        this.dirty = true;
        this._load(atoms, bonds, env);
        const { x, w, _n: n } = this, still = { ...env, floor: env.floor && { ...env.floor, T: null }, ceiling: env.ceiling && { ...env.ceiling, T: null } };
        let gain = 200, last = Infinity;                          // pm por (eV/pm)
        for (let s = 0; s < steps; s++) {
            this._slow(still); this._fast(still);
            const U = this._uSlow + this._uFast, { f, g } = this;
            gain *= U < last ? 1.15 : 0.4;
            if (Math.abs(last - U) < 1e-4 && s > 20) break;
            last = U;
            for (let i = 0, k = 0; i < n; i++, k += 3) {
                if (!w[i]) continue;
                const a = (f[k] + g[k]) * gain, b = (f[k + 1] + g[k + 1]) * gain, c = (f[k + 2] + g[k + 2]) * gain;
                const m = Math.sqrt(a * a + b * b + c * c), q = m > 8 ? 8 / m : 1;   // máximo 8 pm por vuelta
                x[k] += a * q; x[k + 1] += b * q; x[k + 2] += c * q;
            }
        }
        this._store();
        this.dirty = true;
        return last;
    }

    sameMolecule(a, b) {
        const i = this._at?.get(a), j = this._at?.get(b);
        return i !== undefined && j !== undefined && this._mol[i] === this._mol[j];
    }

    /**
     * Tras una reacción, los átomos que cambiaron de pareja quedan en lugares tensos y
     * saldrían disparados. Se mueven un poco hasta que afloje; esa energía cuenta como calor.
     */
    _settle(env) {
        const { x, w, _n: n } = this;
        for (let s = 0; s < 40; s++) {
            const { f, g } = this;
            let tense = false;
            for (let i = 0, k = 0; i < n; i++, k += 3) {
                if (!w[i]) continue;
                const a = f[k] + g[k], b = f[k + 1] + g[k + 1], c = f[k + 2] + g[k + 2], F = Math.sqrt(a * a + b * b + c * c);
                if (F < TENSE) continue;
                const m = Math.min(4, F * 40) / F;                // pm
                x[k] += a * m; x[k + 1] += b * m; x[k + 2] += c * m;
                tense = true;
            }
            if (!tense) return;
            this._slow(env); this._fast(env);
        }
    }

    // ── Calor de reacción ─────────────────────────────────────────────────

    /** Estos dos no se atraen durante un rato: acaban de separarse */
    ban(a, b, fs = 200) { this._bans.push({ a, b, until: this.time + fs }); this.dirty = true; }

    /** Separa dos fragmentos con cierta energía, que se cobra al calor */
    pushApart(a, b, eV) {
        this.ban(a, b);
        const wa = a.frozen ? 0 : 1 / a.mass, wb = b.frozen ? 0 : 1 / b.mass;
        if (!(wa + wb)) return;
        const dx = b.position.x - a.position.x, dy = b.position.y - a.position.y, dz = b.position.z - a.position.z;
        const r = Math.hypot(dx, dy, dz) || 1;
        const u = ((b.velocity.x - a.velocity.x) * dx + (b.velocity.y - a.velocity.y) * dy + (b.velocity.z - a.velocity.z) * dz) / r;
        const mu = 1 / (wa + wb), goal = Math.sqrt(2 * eV * ACC / mu);
        if (u >= goal) return;
        const J = mu * (goal - u);
        a.velocity.set(a.velocity.x - J * wa * dx / r, a.velocity.y - J * wa * dy / r, a.velocity.z - J * wa * dz / r);
        b.velocity.set(b.velocity.x + J * wb * dx / r, b.velocity.y + J * wb * dy / r, b.velocity.z + J * wb * dz / r);
        this._heat -= (0.5 * mu * (goal * goal - u * u) / ACC);
    }

    /**
     * Calor de una reacción entre iones, tomado de tabla (eV, positivo = se libera).
     * Las fuerzas del motor no saben cuánto cuesta quitar un protón, así que durante unos
     * ps la mezcla se lleva a la temperatura que le toca con ese calor. Con baño no hace falta.
     */
    tableHeat(eV) {
        const T = (this._goal?.T ?? this.temperature) + eV / (3 * (this._n || 1) * KB);
        this._goal = { T: Math.max(20, T), until: this.time + 4000 };
    }

    /** Con baño, el ambiente absorbe el calor. Aislado, acelera a todos los átomos */
    _shareHeat(env) {
        if (env.bathT !== null) {
            if (this._goal) this._goal.T = Math.max(20, this._goal.T + this._heat / (3 * this._n * KB));
            this._heat = 0;
        }
        this._heat += this._debt; this._debt = 0;
        if (!this._heat) return;
        const { v, w, _n: n } = this;
        let K = 0;
        for (let i = 0, k = 0; i < n; i++, k += 3) if (w[i]) K += 0.5 / w[i] * (v[k] ** 2 + v[k + 1] ** 2 + v[k + 2] ** 2);
        K /= ACC;
        if (K <= 0) return;
        const E = Math.max(-0.3 * K, Math.min(0.5 * K, this._heat)), c = Math.sqrt(1 + E / K);
        for (let k = 0; k < n * 3; k++) v[k] *= c;
        this._heat -= E;
        if (Math.abs(this._heat) < 1e-6) this._heat = 0;
        if (env.bathT !== null) { this._debt = this._heat; this._heat = 0; }
    }

    // ── Entrada y salida ──────────────────────────────────────────────────

    _load(atoms, bonds, env) {
        if (this.dirty || this._n !== atoms.size) this._topology(atoms, bonds, env);
        const { x, v, w, list } = this;
        let frozen = 0;
        for (let i = 0, k = 0; i < list.length; i++, k += 3) {
            const a = list[i], p = a.position, u = a.velocity;
            x[k] = p.x; x[k + 1] = p.y; x[k + 2] = p.z;
            v[k] = u.x; v[k + 1] = u.y; v[k + 2] = u.z;
            w[i] = a.frozen ? 0 : 1 / Math.max(a.mass, 0.1);
            if (a.frozen) { frozen++; a._warm = false; }
            if (w[i] && !a._warm) {                               // recién llegado: a temperatura ambiente
                const s = Math.sqrt(KB * env.startT * ACC * w[i]);
                v[k] = s * gauss(); v[k + 1] = s * gauss(); v[k + 2] = s * gauss();
                a._warm = true;
            }
        }
        if (frozen !== this._frozen) { this._frozen = frozen; this._x0 = null; }
    }

    _store() {
        const { x, v, w, list } = this;
        for (let i = 0, k = 0; i < list.length; i++, k += 3) {
            if (!w[i]) continue;
            list[i].position.set(x[k], x[k + 1], x[k + 2]);
            list[i].velocity.set(v[k], v[k + 1], v[k + 2]);
        }
    }

    /** Arma arreglos planos, ángulos, exclusiones y parámetros por tipo de par */
    _topology(atoms, bonds, env) {
        const list = this.list = [...atoms.values()], n = this._n = list.length;
        const at   = this._at = new Map(list.map((a, i) => [a, i]));
        this.x = new Float64Array(n * 3); this.v = new Float64Array(n * 3);
        this.f = new Float64Array(n * 3); this.g = new Float64Array(n * 3); this.w = new Float64Array(n);
        this.r = new Float64Array(n);     this.q = new Float64Array(n);
        this._x0 = null;                                          // fuerza lista nueva
        this._dtFast = list.some(a => a.mass < 3) ? DT_H : DT_HEAVY;
        this._dtSlow = DT_SLOW;

        const live = [...bonds.values()].filter(b => !b.broken && b.targetProgress > 0 && b.type !== 'vdw');
        const nb   = Array.from({ length: n }, () => []);
        for (const b of live) {
            const i = at.get(b.atomA), j = at.get(b.atomB);
            nb[i].push([j, b]); nb[j].push([i, b]);
        }
        this.bonds = live.map(b => ({ b, i: at.get(b.atomA), j: at.get(b.atomB) }));

        // Cargas: la propia de los iones y las parciales por electronegatividad
        const ions = list.some(a => a.charge);
        this._ion = Uint8Array.from(list, a => a.charge ? 1 : 0);
        this._rc = ions ? CUTOFF_ION : CUTOFF;
        for (let i = 0; i < n; i++) this.q[i] = (list[i].charge || 0) * (SHIELD[list[i].charge] ?? 1);
        for (const { b, i, j } of this.bonds) {
            if (b.lattice) continue;                              // en un cristal ya va en el enlace
            const s = ionicShare(b.atomA, b.atomB) * POLARIZE;
            this.q[i] -= s; this.q[j] += s;
        }

        // Molécula de cada átomo
        const mol = this._mol = new Int32Array(n).fill(-1);
        let m = 0;
        for (let i = 0; i < n; i++) if (mol[i] < 0) {
            const stack = [i];
            mol[i] = m;
            while (stack.length) for (const [j] of nb[stack.pop()]) if (mol[j] < 0) { mol[j] = m; stack.push(j); }
            m++;
        }

        // Vecinos a 1, 2 o 3 enlaces: su distancia la deciden enlaces y ángulos
        const ex = this._ex = new Set(), key = (i, j) => i < j ? i * n + j : j * n + i;
        for (let i = 0; i < n; i++) for (const [j] of nb[i]) {
            ex.add(key(i, j));
            for (const [k] of nb[j]) if (k !== i) { ex.add(key(i, k)); for (const [l] of nb[k]) if (l !== i) ex.add(key(i, l)); }
        }
        // Puentes de hidrógeno dibujados: solo visuales, la fuerza es Coulomb
        for (const { a, b } of this._bans) if (at.has(a) && at.has(b)) ex.add(key(at.get(a), at.get(b)));

        // Ángulos (moléculas) y resortes a segundos vecinos (cristales)
        this.angles = []; this.springs = [];
        const tied = new Map();
        const K0 = 9 * (env.angleStrength ?? 0.5);                // 4.5 eV/rad², como el agua real
        for (let c = 0; c < n; c++) {
            const L = nb[c];
            const doubles = L.reduce((s, [, b]) => s + (b.order - 1), 0);
            for (let p = 0; p < L.length; p++) for (let q = p + 1; q < L.length; q++) {
                const [i, b1] = L[p], [k, b2] = L[q];
                if (b1.lattice && b2.lattice) {
                    const memo = (list[c]._latticeRef ??= new Map()), id = b1.id + '_' + b2.id;
                    if (!memo.has(id)) memo.set(id, list[i].position.distanceTo(list[k].position));
                    // Dos átomos pueden compartir varios vecinos: un solo resorte
                    const pair = i < k ? i * n + k : k * n + i, old = tied.get(pair), K = 0.5 * b1.deEV * b1.morseA ** 2;
                    if (old) old.K += K;
                    else { const s = { i, k, d: memo.get(id), K, b1, b2 }; tied.set(pair, s); this.springs.push(s); }
                } else {
                    let ideal = list[c].charge > 0 && L.length === 3 ? 111 : idealAngle(list[c], L.length, doubles);   // H₃O⁺
                    if (b1.designed && b2.designed) {             // molécula de la biblioteca: su geometría
                        const memo = (list[c]._angleRef ??= new Map()), id = b1.id + '_' + b2.id;
                        if (!memo.has(id)) memo.set(id, angleDeg(list[i].position, list[c].position, list[k].position));
                        ideal = memo.get(id);
                    }
                    this.angles.push({ i, c, k, t: ideal * Math.PI / 180, K: K0, b1, b2 });
                }
            }
        }

        // Tabla de pares por tipo: elemento + enlazado + H unido a N/O/F
        const kinds = new Map(), kind = this._kind = new Uint16Array(n), rep = [];
        for (let i = 0; i < n; i++) {
            const a = list[i], bonded = nb[i].length > 0;
            const polar = a.symbol === 'H' && nb[i].some(([j]) => /^(N|O|F)$/.test(list[j].symbol));
            const open  = a.canBond();
            const k = `${a.symbol}|${bonded}|${polar}|${open ? a.usedValence() : '-'}|${a.charge || 0}|${anionOf(a) ?? ''}|${a.grip ?? 0}|${a.slab ? 1 : 0}`;
            if (!kinds.has(k)) { kinds.set(k, rep.length); rep.push({ a, bonded, polar, open }); }
            kind[i] = kinds.get(k);
            this.r[i] = a.radius;
        }
        const T = this._T = rep.length;
        this._rm = new Float64Array(T * T); this._ep = new Float64Array(T * T);
        this._so = new Float64Array(T * T).fill(SOFT);
        this._co = new Float64Array(T * T); this._pu = new Float64Array(T * T);
        this._De = new Float64Array(T * T); this._re = new Float64Array(T * T);
        const hetero = t => t.bonded && /^(N|O|F)$/.test(t.a.symbol);
        const vdw    = t => t.a.elementData?.atomic_structure?.vanderwaals_radius_pm ?? t.a.radius * 1.7;
        for (let s = 0; s < T; s++) for (let t = 0; t < T; t++) {
            const A = rep[s], B = rep[t], o = s * T + t, both = hetero(A) && hetero(B);
            const rm = (vdw(A) + vdw(B)) * (both ? 1.165 : 1);
            this._rm[o] = rm;
            let e = londonEps(A.a, B.a, vdw(A) + vdw(B));
            if (A.bonded || B.bonded) e *= both ? IN_WATER : IN_BOND;
            if (A.a.symbol === 'H' || B.a.symbol === 'H') e = Math.min(e, 0.002);
            // El H de O-H, N-H y F-H casi no tiene nube: queda dentro de su vecino
            if ((A.polar && (B.polar || hetero(B))) || (B.polar && hetero(A))) e = 0;
            this._ep[o] = e;
            const p1 = A.bonded && env.touch?.[A.a.symbol], p2 = B.bonded && env.touch?.[B.a.symbol];
            if (p1 && p2) { this._rm[o] = (p1.rm + p2.rm) / 2; this._ep[o] = Math.sqrt(p1.e * p2.e); }      // gas medido
            if (A.a.charge || B.a.charge) {
                const own = t => (t.a.charge && IONS[t.a.symbol]) || (hetero(t) ? WATER_O : { r: vdw(t), e: 0.003 });
                const p = own(A), q = own(B);
                this._rm[o] = p.r + q.r;
                this._ep[o] = A.polar || B.polar ? 0 : Math.sqrt(p.e * q.e);
                this._so[o] = SOFT_ION;
                const [M, X] = A.a.charge > 0 ? [A.a, B.a] : [B.a, A.a], kind = anionOf(X);
                if (kind && IONS[M.symbol] && solidOf(M.symbol, kind, M.charge)) {
                    this._rm[o] = (IONS[M.symbol].radius + ANIONS[kind].r) * (M.charge > 1 ? 1.13 : 1.06);
                    this._ep[o] = STICK;
                    this._pu[o] = SEEK;
                }
            }
            // Placa de metal (Catalyst.js): sostiene átomos sueltos, retiene un rato lo que va a
            // reaccionar y suelta lo demás
            const onPlate = isPlateMetal(A.a) ? B.a : isPlateMetal(B.a) ? A.a : null;
            if (onPlate && onPlate.charge && !isPlateMetal(onPlate) && !(A.a.charge && B.a.charge)) {
                const M = onPlate === A.a ? B.a : A.a;
                this._rm[o] = (M.radius + onPlate.radius) * 1.02; this._ep[o] = 0.05; this._so[o] = 0.6;      // firme: una carga de adentro no lo mete a través del metal
                this._pu[o] = !onPlate.grip ? 0 : onPlate.symbol === 'O' ? 0.1 : 0.16;
            } else if (onPlate && !onPlate.charge && !isPlateMetal(onPlate) && !(A.a.charge || B.a.charge)) {   // un átomo del metal ya con carga se rodea de agua como cualquier ion
                const g = onPlate.grip ?? 0, M = onPlate === A.a ? B.a : A.a;
                if (g === 2) { this._rm[o] = (M.radius + onPlate.radius) * 1.08; this._ep[o] = onPlate.symbol === 'H' ? 0.14 : 0.3; this._so[o] = 0.75;
                    if (onPlate.symbol === 'H') this._dtSlow = Math.min(this._dtSlow, DT_H);      // tan ligero que vibra contra el metal en ~10 fs
                }
                else if (g === 1) { this._ep[o] = 0.05; this._pu[o] = M.slab ? 0.1 : 0.045; this._so[o] = 0.9; }
                else { this._ep[o] = Math.min(this._ep[o], 0.004); this._so[o] = 0.8; }   // lo recién hecho nace pegado al metal: que salga sin patada
            } else if (A.a.grip === 2 && B.a.grip) this._pu[o] = B.a.grip === 2 ? 0.4 : 0.2;
            else if (B.a.grip === 2 && A.a.grip) this._pu[o] = 0.2;
            const core = (h, o) => !h.polar ? 0 : o.a.charge && CORE_ION[o.a.symbol] ? CORE_ION[o.a.symbol] : hetero(o) ? (o.a.charge < 0 ? CORE_OMINUS : CORE_O) : 0;
            this._co[o] = Math.max(core(A, B), core(B, A));
            if (A.open && B.open && env.autoBond && env.canPair(A.a, B.a)) {
                // Todavía pueden enlazarse: se atraen como lo haría ese enlace
                this._De[o] = env.pairEnergy(A.a, B.a);
                this._re[o] = env.pairLength(A.a, B.a);
                this._dtSlow = Math.min(this._dtSlow, DT_REACT);
            }
        }
        this.dirty = false;
    }

    // ── Lista de vecinos ──────────────────────────────────────────────────

    _neighbors() {
        const { x, _n: n, w } = this, R = this._rc + SKIN, R2 = R * R, N2 = (CUTOFF + SKIN) ** 2, ion = this._ion;
        if (this._x0) {
            let max = 0;
            for (let i = 0; i < n * 3; i += 3) {
                const a = x[i] - this._x0[i], b = x[i + 1] - this._x0[i + 1], c = x[i + 2] - this._x0[i + 2];
                max = Math.max(max, a * a + b * b + c * c);
            }
            if (max < SKIN * SKIN / 4) return;
        }
        this._x0 = x.slice();
        const cells = new Map(), key = (a, b, c) => ((a + 1024) * 2048 + (b + 1024)) * 2048 + (c + 1024);
        for (let i = 0; i < n; i++) {
            const k = key(Math.floor(x[i * 3] / R), Math.floor(x[i * 3 + 1] / R), Math.floor(x[i * 3 + 2] / R));
            const c = cells.get(k);
            c ? c.push(i) : cells.set(k, [i]);
        }
        let m = 0, P = this._list ?? new Int32Array(4096);
        for (let i = 0; i < n; i++) {
            const xi = x[i * 3], yi = x[i * 3 + 1], zi = x[i * 3 + 2];
            const cx = Math.floor(xi / R), cy = Math.floor(yi / R), cz = Math.floor(zi / R);
            for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
                const cell = cells.get(key(cx + a, cy + b, cz + c));
                if (cell) for (const j of cell) {
                    if (j <= i || (!w[i] && !w[j])) continue;
                    const dx = x[j * 3] - xi, dy = x[j * 3 + 1] - yi, dz = x[j * 3 + 2] - zi;
                    if (dx * dx + dy * dy + dz * dz > (ion[i] | ion[j] ? R2 : N2) || this._ex.has(i * n + j)) continue;
                    if (m + 2 > P.length) { const Q = new Int32Array(P.length * 2); Q.set(P); P = Q; }
                    P[m++] = i; P[m++] = j;
                }
            }
        }
        this._list = P; this._nList = m;
    }

    // ── Fuerzas ───────────────────────────────────────────────────────────

    /** Entre átomos no enlazados → this.g */
    _slow(env) {
        const { x, g: f, q, _kind: kd, _T: T, _mol: mol } = this;
        f.fill(0);
        this._neighbors();
        let U = 0;

        // Sin enlace: Lennard-Jones + Coulomb, o atracción si aún pueden enlazarse
        // Es el ciclo más caliente de la app: sin potencias ni búsquedas repetidas
        const P = this._list, nP = this._nList, rc = this._rc, rc2 = rc * rc, irc2 = 1 / rc2;
        const rn2 = CUTOFF * CUTOFF, irn2 = 1 / rn2;
        const rep = env.repulsion, att = env.attraction;
        const { _De: DE, _re: RE, _rm: RM, _ep: EP, _so: SO, _co: CO, _ion: ION, _pu: PU } = this;
        for (let m = 0; m < nP; m += 2) {
            const a = P[m], b = P[m + 1], i = a * 3, j = b * 3;
            const dx = x[j] - x[i], dy = x[j + 1] - x[i + 1], dz = x[j + 2] - x[i + 2];
            const r2 = dx * dx + dy * dy + dz * dz;
            const far = ION[a] | ION[b];                          // con un ion, alcance largo
            if (r2 > (far ? rc2 : rn2) || r2 < 1) continue;
            const r = Math.sqrt(r2), o = kd[a] * T + kd[b];
            let F = 0;                                            // > 0 separa
            const De = DE[o];
            if (De > 0) {
                const e = Math.exp(-0.0193 * (r - RE[o]));
                F = -2 * De * 0.0193 * (1 - e) * e;
                U += De * ((1 - e) * (1 - e) - 1);
            } else {
                const ep = EP[o];
                if (ep > 0) {
                    const rm = RM[o], lo = SO[o] * rm, s = r > lo ? r : lo;
                    const c = rm / s, c2 = c * c, s6 = c2 * c2 * c2, s12 = s6 * s6;
                    F = 12 * ep / s * (rep * s12 - att * s6);
                    U += ep * (rep * s12 - 2 * att * s6) + F * (s - r);
                }
                const r0 = CO[o];
                if (r < 2 * r0) {                                 // lineal bajo 0.6·r0
                    const lo = 0.6 * r0, c = r > lo ? r : lo, t = r0 / c, t2 = t * t, t6 = t2 * t2 * t2;
                    const u = CORE_EV * t6 * t6, G = 12 * u / c;
                    F += G; U += u + G * (c - r);
                }
                if (PU[o] > 0 && r < SEEK_R) {
                    const k = 1 - r / SEEK_R;
                    F -= 2 * PU[o] * k / SEEK_R; U -= PU[o] * k * k;
                }
                const qq = q[a] * q[b];
                if (qq !== 0 && mol[a] !== mol[b]) {              // corte suave; tope a 120 pm
                    const c = r > 120 ? r : 120, ic = 1 / c, k = far ? irc2 : irn2, R = far ? rc : CUTOFF;
                    const E = COULOMB * qq * (ic * ic - k);
                    F += E;
                    U += COULOMB * qq * (ic + c * k - 2 / R) + E * (c - r);
                }
            }
            const g = F / r, gx = g * dx, gy = g * dy, gz = g * dz;
            f[i] -= gx; f[i + 1] -= gy; f[i + 2] -= gz;
            f[j] += gx; f[j + 1] += gy; f[j + 2] += gz;
        }

        for (const a of this.floaters) {
            const i = this._at.get(a);
            if (i === undefined) continue;
            f[i * 3 + 1] += LIFT; U -= LIFT * x[i * 3 + 1];
        }
        for (const a of this.sinkers) {
            const i = this._at.get(a);
            if (i === undefined) continue;
            f[i * 3 + 1] -= SINK; U += SINK * x[i * 3 + 1];
        }
        this._uSlow = U;
    }

    /** Enlaces, resortes de cristal, ángulos y paredes → this.f */
    _fast(env) {
        const { x, f } = this;
        f.fill(0);
        let U = 0;

        // Enlaces: Morse
        for (const { b, i, j } of this.bonds) {
            if (b.broken || b.targetProgress <= 0) continue;
            const a = i * 3, c = j * 3;
            const dx = x[c] - x[a], dy = x[c + 1] - x[a + 1], dz = x[c + 2] - x[a + 2];
            const r = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-3;
            // Un ion (OH⁻, SO₄²⁻) no se parte en radicales por un tirón: su enlace regresa solo
            if (r > b.ruptureLength * (env.wet || b.atomA.charge || b.atomB.charge ? 1.6 : 1) && (b.lattice || b.designed || b.ageFs > 150)) b._snap = true;   // se rompe al terminar el paso; uno recién nacido aún se está cerrando
            const De = b.deEV * env.bondStrength, e = Math.exp(-b.morseA * (r - b.equilibriumLength));
            const F = 2 * De * b.morseA * (1 - e) * e / r;
            U += De * ((1 - e) ** 2 - 1);
            f[a] += F * dx; f[a + 1] += F * dy; f[a + 2] += F * dz;
            f[c] -= F * dx; f[c + 1] -= F * dy; f[c + 2] -= F * dz;
        }

        // Cristales: resorte entre segundos vecinos, da rigidez de corte
        for (const s of this.springs) {
            if (s.b1.targetProgress <= 0 || s.b2.targetProgress <= 0) continue;
            const a = s.i * 3, c = s.k * 3;
            const dx = x[c] - x[a], dy = x[c + 1] - x[a + 1], dz = x[c + 2] - x[a + 2];
            const r = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-3, F = s.K * (r - s.d) / r;
            U += 0.5 * s.K * (r - s.d) ** 2;
            f[a] += F * dx; f[a + 1] += F * dy; f[a + 2] += F * dz;
            f[c] -= F * dx; f[c + 1] -= F * dy; f[c + 2] -= F * dz;
        }

        // Ángulos
        for (const g of this.angles) {
            if (g.b1.targetProgress <= 0 || g.b2.targetProgress <= 0) continue;
            const i = g.i * 3, c = g.c * 3, k = g.k * 3;
            const ax = x[i] - x[c], ay = x[i + 1] - x[c + 1], az = x[i + 2] - x[c + 2];
            const bx = x[k] - x[c], by = x[k + 1] - x[c + 1], bz = x[k + 2] - x[c + 2];
            const la = Math.sqrt(ax * ax + ay * ay + az * az) || 1, lb = Math.sqrt(bx * bx + by * by + bz * bz) || 1;
            const cos = Math.max(-1, Math.min(1, (ax * bx + ay * by + az * bz) / (la * lb)));
            let D;                                                // dU/dcos
            if (g.t > 2.97) { D = g.K; U += g.K * (1 + cos); }    // casi recto: sin singularidad
            else {
                const th = Math.acos(cos), sin = Math.max(Math.sqrt(1 - cos * cos), 0.05);
                D = -g.K * (th - g.t) / sin; U += 0.5 * g.K * (th - g.t) ** 2;
            }
            const p = -D / la, s = -D / lb, ca = cos / la, cb = cos / lb;
            const f1x = p * (bx / lb - ax * ca), f1y = p * (by / lb - ay * ca), f1z = p * (bz / lb - az * ca);
            const f2x = s * (ax / la - bx * cb), f2y = s * (ay / la - by * cb), f2z = s * (az / la - bz * cb);
            f[i] += f1x; f[i + 1] += f1y; f[i + 2] += f1z;
            f[k] += f2x; f[k + 1] += f2y; f[k + 2] += f2z;
            f[c] -= f1x + f2x; f[c + 1] -= f1y + f2y; f[c + 2] -= f1z + f2z;
        }
        this._uFast = U + this._walls(env);
    }

    // ── Un paso ────────────────────────────────────────────────────────

    _kick(f, h) {
        const { v, w, _n: n } = this;
        for (let i = 0, k = 0; i < n; i++, k += 3) {
            const c = h * w[i];
            v[k] += c * f[k]; v[k + 1] += c * f[k + 1]; v[k + 2] += c * f[k + 2];
        }
    }

    _advance(dt, inner, env) {
        const { x, v, w, _n: n } = this, h = dt / inner, G = env.gravity * dt * 0.5;
        const tube = env.vessel?.tube;                            // el émbolo avanza hacia donde lo llevan
        if (tube && tube.h !== tube.to) { const go = tube.to - tube.h, m = tube.speed * dt; tube.h += Math.abs(go) < m ? go : Math.sign(go) * m; }
        this._kick(this.g, 0.5 * dt * ACC);
        if (G) for (let i = 0; i < n; i++) if (w[i]) v[i * 3 + 1] -= G;
        for (let s = 0; s < inner; s++) {
            this._kick(this.f, 0.5 * h * ACC);
            for (let i = 0, k = 0; i < n; i++, k += 3) {
                if (!w[i]) { v[k] = v[k + 1] = v[k + 2] = 0; continue; }
                const s2 = v[k] * v[k] + v[k + 1] * v[k + 1] + v[k + 2] * v[k + 2];
                if (!(s2 < V_MAX * V_MAX)) { const c = s2 > 0 && s2 < Infinity ? V_MAX / Math.sqrt(s2) : 0; v[k] = v[k] * c || 0; v[k + 1] = v[k + 1] * c || 0; v[k + 2] = v[k + 2] * c || 0; }
                x[k] += h * v[k]; x[k + 1] += h * v[k + 1]; x[k + 2] += h * v[k + 2];
            }
            this._fast(env);
            this._kick(this.f, 0.5 * h * ACC);
            this._push += this._wallF * ACC * h;
            if (this._hot.length) this._wallHeat(h);
        }
        this._slow(env);
        this._kick(this.g, 0.5 * dt * ACC);
        if (G) for (let i = 0; i < n; i++) if (w[i]) v[i * 3 + 1] -= G;
        this.potential = this._uFast + this._uSlow;

        // Baño térmico (Langevin): frena y empuja en la proporción que da T
        if (env.bathT !== null) {
            const c = Math.exp(-dt / env.bathTau), s = Math.sqrt((1 - c * c) * KB * env.bathT * ACC);
            const zone = env.vessel?.heat, hot = [0, 0];
            for (let i = 0, k = 0; i < n; i++, k += 3) {
                if (!w[i]) continue;
                let ci = c, a = s * Math.sqrt(w[i]);
                if (zone) {                                       // cada parte del recipiente con su temperatura
                    zone(x[k], x[k + 1], hot);
                    ci = Math.exp(-dt / hot[1]);
                    a = Math.sqrt((1 - ci * ci) * KB * hot[0] * ACC * w[i]);
                }
                v[k] = v[k] * ci + a * gauss(); v[k + 1] = v[k + 1] * ci + a * gauss(); v[k + 2] = v[k + 2] * ci + a * gauss();
            }
        }
        if (env.drag > 0) {
            const c = Math.exp(-env.drag * dt);
            for (let k = 0; k < n * 3; k++) v[k] *= c;
        }
        // Enlace recién nacido: su exceso de vibración pasa a calor (~100 fs)
        for (const o of this.bonds) {
            const b = o.b;
            if (b.lattice || b.designed || (b.ageFs = (b.ageFs ?? 0) + dt) > 150) continue;
            const a = o.i * 3, c = o.j * 3, wi = w[o.i], wj = w[o.j];
            if (!(wi + wj)) continue;
            const dx = x[c] - x[a], dy = x[c + 1] - x[a + 1], dz = x[c + 2] - x[a + 2];
            const r2 = dx * dx + dy * dy + dz * dz || 1;
            const u = ((v[c] - v[a]) * dx + (v[c + 1] - v[a + 1]) * dy + (v[c + 2] - v[a + 2]) * dz) / r2;
            const c2 = Math.exp(-dt / 15), j = u * (1 - c2) / (wi + wj);
            this._heat += 0.5 * u * u * r2 * (1 - c2 * c2) / (wi + wj) / ACC;
            v[a] += j * wi * dx; v[a + 1] += j * wi * dy; v[a + 2] += j * wi * dz;
            v[c] -= j * wj * dx; v[c + 1] -= j * wj * dy; v[c + 2] -= j * wj * dz;
        }
    }

    // ── Paredes ───────────────────────────────────────────────────────────

    /**
     * Pared suave: un resorte que solo empuja hacia adentro. Una pared rígida que voltea
     * la velocidad de golpe crea energía cuando el átomo pertenece a una molécula.
     * Deja anotados los contactos para la presión y para las paredes con temperatura.
     */
    _wall(i, d, nx, ny, nz, T, e) {
        const { f, x, v } = this, k = i * 3;
        if (d > DEEP) {                                           // nació afuera: meterlo
            const m = d - DEEP;
            x[k] += m * nx; x[k + 1] += m * ny; x[k + 2] += m * nz;
            d = DEEP;
        }
        let F = WALL_K * d;
        const U = 0.5 * F * d;
        if (T === null && e < 1 && v[k] * nx + v[k + 1] * ny + v[k + 2] * nz > 0) F *= e * e;   // rebote que pierde energía
        f[k] += F * nx; f[k + 1] += F * ny; f[k + 2] += F * nz;
        this._wallF += F;
        if (T !== null) this._hot.push(i, T);
        return U;
    }

    /** @returns {number} energía guardada en las paredes, eV */
    _walls(env) {
        const { x, w, r, _n: n } = this, { floor, ceiling, box, sphere, vessel } = env;
        this._wallF = 0; this._hot = [];
        if (!floor && !ceiling && !box && !sphere && !vessel) return 0;
        let U = 0;
        for (let i = 0, k = 0; i < n; i++, k += 3) {
            if (!w[i]) continue;
            let d;
            if (floor   && (d = floor.y + r[i] - x[k + 1]) > 0)   U += this._wall(i, d, 0, 1, 0, floor.T, floor.e);
            if (ceiling && (d = x[k + 1] - ceiling.y + r[i]) > 0) U += this._wall(i, d, 0, -1, 0, ceiling.T, ceiling.e);
            if (box) {
                const L = box.half - r[i], Z = (box.depth || box.half) - r[i];
                if ((d = -L - x[k]) > 0)          U += this._wall(i, d, 1, 0, 0, null, box.e);
                else if ((d = x[k] - L) > 0)      U += this._wall(i, d, -1, 0, 0, null, box.e);
                if ((d = -Z - x[k + 2]) > 0)      U += this._wall(i, d, 0, 0, 1, null, box.e);
                else if ((d = x[k + 2] - Z) > 0)  U += this._wall(i, d, 0, 0, -1, null, box.e);
                // Un muro a la mitad: dos vasos (Cell.js)
                if (box.split && (d = box.split + r[i] - Math.abs(x[k])) > 0) U += this._wall(i, d, x[k] < 0 ? -1 : 1, 0, 0, null, box.e);
            }
            if (vessel?.parts) U += this._glass(i, vessel.parts);
            if (vessel?.tube)  U += this._barrel(i, vessel.tube);
            if (vessel?.jars)  U += this._barrel(i, vessel.jars[x[k] < 0 ? 0 : 1]);
            if (vessel?.sieve) U += this._mesh(i, vessel.sieve);
            if (sphere) {
                const dx = x[k], dy = x[k + 1] - sphere.y, dz = x[k + 2], R = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
                if ((d = R - sphere.R + r[i]) > 0) {
                    const T = sphere.T ? sphere.T[0] + (sphere.T[1] - sphere.T[0]) * (dy / R + 1) / 2 : null;
                    U += this._wall(i, d, -dx / R, -dy / R, -dz / R, T, sphere.e);
                }
            }
        }
        return U;
    }

    /**
     * Vidrio de un recipiente (Vessel.js): tramos de tubo [ax, ay, bx, by, R], redondos y unidos.
     * Se está adentro si se está adentro de cualquiera; empuja el que falta menos por alcanzar.
     */
    _glass(i, parts) {
        const { x, r } = this, k = i * 3, X = x[k], Y = x[k + 1], Z = x[k + 2];
        let least = Infinity, nx = 0, ny = 0, nz = 0;
        for (const p of parts) {
            const ux = p[2] - p[0], uy = p[3] - p[1], L = ux * ux + uy * uy;
            const t = L ? Math.max(0, Math.min(1, ((X - p[0]) * ux + (Y - p[1]) * uy) / L)) : 0;
            const dx = X - p[0] - t * ux, dy = Y - p[1] - t * uy, R = Math.sqrt(dx * dx + dy * dy + Z * Z) || 1, d = R + r[i] - p[4];
            if (d <= 0) return 0;
            if (d < least) { least = d; nx = -dx / R; ny = -dy / R; nz = -Z / R; }
        }
        return this._wall(i, least, nx, ny, nz, null, 1);
    }

    /** Tubo parado con émbolo (Syringe.js): pared redonda, fondo y tapa a la altura h */
    _barrel(i, tube) {
        const { x, r } = this, k = i * 3, X = x[k] - (tube.x ?? 0), Y = x[k + 1] - tube.floor, Z = x[k + 2], R = Math.sqrt(X * X + Z * Z) || 1;
        let d, U = 0;
        if ((d = R + r[i] - tube.R) > 0) U += this._wall(i, d, -X / R, 0, -Z / R, null, 1);
        if ((d = r[i] - Y) > 0)          U += this._wall(i, d, 0, 1, 0, null, 1);
        if ((d = Y + r[i] - tube.h) > 0) U += this._wall(i, d, 0, -1, 0, null, 1);
        return U;
    }

    /** Malla acostada con hoyos redondos (Filter.js): empuja hacia arriba, hacia abajo o al centro del hoyo, lo que quede más cerca */
    _mesh(i, m) {
        const { x, r } = this, k = i * 3, Y = x[k + 1] - m.y, R = r[i] + m.pad, d = m.half + R - Math.abs(Y);
        if (d <= 0) return 0;
        let q = Infinity, ux = 0, uz = 0;
        for (const [a, c] of m.at) { const X = a - x[k], Z = c - x[k + 2], D = Math.sqrt(X * X + Z * Z); if (D < q) { q = D; ux = X / (D || 1); uz = Z / (D || 1); } }
        const side = q + R - m.p;
        if (side <= 0) return 0;
        return side < d ? this._wall(i, side, ux, 0, uz, null, 1) : this._wall(i, d, 0, Y < 0 ? -1 : 1, 0, null, 1);
    }

    /** Lo que toca una pared con temperatura se acerca a ella (Langevin local) */
    _wallHeat(h) {
        const { v, w, _hot: H } = this;
        const c = Math.exp(-h / WALL_TAU), s = Math.sqrt((1 - c * c) * KB * ACC);
        for (let m = 0; m < H.length; m += 2) {
            const k = H[m] * 3, a = s * Math.sqrt(w[H[m]] * H[m + 1]);
            v[k] = v[k] * c + a * gauss(); v[k + 1] = v[k + 1] * c + a * gauss(); v[k + 2] = v[k + 2] * c + a * gauss();
        }
    }

    // ── Mediciones ────────────────────────────────────────────────────────

    _measure(dt, env) {
        const { v, w, _n: n } = this;
        let M = 0, px = 0, py = 0, pz = 0, K = 0, c = 0;
        for (let i = 0, k = 0; i < n; i++, k += 3) if (w[i]) {
            const m = 1 / w[i];
            M += m; px += m * v[k]; py += m * v[k + 1]; pz += m * v[k + 2]; c++;
            K += 0.5 * m * (v[k] ** 2 + v[k + 1] ** 2 + v[k + 2] ** 2);
        }
        this.kinetic = K / ACC;
        if (!c) return;
        // El movimiento de todo el conjunto no es calor
        const heat = c > 1 ? K - 0.5 * (px * px + py * py + pz * pz) / M : K;
        const T = 2 * heat / ACC / (3 * Math.max(c - 1, 1) * KB);
        const s = 1 - Math.exp(-dt / 60);
        this.temperature += (T - this.temperature) * (this._warm ? s : 1);
        this._warm = true;

        this._pushTime += dt;
        if (env.wallArea && this._pushTime > 1) {
            const P = this._push / this._pushTime / env.wallArea / ACC * ATM, a = 1 - Math.exp(-this._pushTime / (env.pressureTau ?? 1500));
            this.pressure += (P - this.pressure) * a;
            this._push = this._pushTime = 0;
        } else if (!env.wallArea) { this.pressure = 0; this._push = this._pushTime = 0; }
    }
}

function angleDeg(a, c, b) {
    const x = a.x - c.x, y = a.y - c.y, z = a.z - c.z, u = b.x - c.x, v = b.y - c.y, w = b.z - c.z;
    return Math.acos(Math.max(-1, Math.min(1, (x * u + y * v + z * w) / (Math.hypot(x, y, z) * Math.hypot(u, v, w))))) * 180 / Math.PI;
}
