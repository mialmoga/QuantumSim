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
 *
 * Integrador: Verlet de dos tiempos (r-RESPA): enlaces y ángulos cada ~0.5 fs,
 * fuerzas entre moléculas cada ~2 fs. Conserva la energía y da lo mismo a 30 o
 * a 60 fps. Termostato: Langevin (choques con un baño a temperatura T).
 * Paredes: rebote elástico, o térmico si la pared tiene temperatura.
 *
 * No depende de Three.js: usa los objetos Atom/Bond solo por sus campos.
 */

export const KB  = 8.617333e-5;      // eV/K
export const ACC = 96.4853;          // (pm/fs²) por (eV/pm)/u
const COULOMB    = 1439.964;         // eV·pm
const ATM        = 1.5812e12;        // (eV/pm³) → atm

const CUTOFF    = 600;               // pm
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
const V_MAX     = 200;               // pm/fs — seguro contra explosiones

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
        this.dirty       = true;       // cambiaron átomos o enlaces
        this._push       = 0;          // impulso a paredes acumulado
        this._pushTime   = 0;
        this._pairs      = new Float64Array(0);
        this._nPairs     = 0;
        this._heat       = 0;          // eV por repartir (reacciones); negativo = deuda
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
        const old = this.list, changed = this.dirty;
        this._load(atoms, bonds, env);
        const n     = Math.min(MAX_STEPS, Math.max(1, Math.ceil(total / this._dtSlow)));
        const dt    = Math.min(total / n, this._dtSlow);
        const inner = Math.ceil(dt / (this._dtFast * (this.temperature > 1500 ? 0.5 : 1)));   // caliente = más fino
        this._slow(env); this._fast(env);
        // Cambiaron los enlaces: la energía que apareció o faltó es el calor de la
        // reacción. Así la cuenta cierra sin importar qué reacción fue.
        if (changed && old && old.length === this.list.length && old.every((a, i) => a === this.list[i]))
            this._heat += this.potential - (this._uFast + this._uSlow);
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

    sameMolecule(a, b) {
        const i = this._at?.get(a), j = this._at?.get(b);
        return i !== undefined && j !== undefined && this._mol[i] === this._mol[j];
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

    /** Con baño, el ambiente absorbe el calor. Aislado, acelera a todos los átomos */
    _shareHeat(env) {
        if (!this._heat) return;
        if (env.bathT !== null) { this._heat = 0; return; }
        const { v, w, _n: n } = this;
        let K = 0;
        for (let i = 0, k = 0; i < n; i++, k += 3) if (w[i]) K += 0.5 / w[i] * (v[k] ** 2 + v[k + 1] ** 2 + v[k + 2] ** 2);
        K /= ACC;
        if (K <= 0) return;
        const E = Math.max(-0.3 * K, Math.min(0.5 * K, this._heat)), c = Math.sqrt(1 + E / K);
        for (let k = 0; k < n * 3; k++) v[k] *= c;
        this._heat -= E;
        if (Math.abs(this._heat) < 1e-6) this._heat = 0;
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

        // Cargas parciales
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
                    let ideal = idealAngle(list[c], L.length, doubles);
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
            const k = `${a.symbol}|${bonded}|${polar}|${open ? a.usedValence() : '-'}`;
            if (!kinds.has(k)) { kinds.set(k, rep.length); rep.push({ a, bonded, polar, open }); }
            kind[i] = kinds.get(k);
            this.r[i] = a.radius;
        }
        const T = this._T = rep.length;
        this._rm = new Float64Array(T * T); this._ep = new Float64Array(T * T);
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
            if (A.open && B.open && env.autoBond && env.canPair(A.a, B.a)) {
                // Todavía pueden enlazarse: se atraen como lo haría ese enlace
                this._De[o] = env.pairEnergy(A.a, B.a);
                this._re[o] = env.pairLength(A.a, B.a);
                this._dtSlow = DT_REACT;
            }
        }
        this.dirty = false;
    }

    // ── Lista de vecinos ──────────────────────────────────────────────────

    _neighbors() {
        const { x, _n: n, w } = this, R = CUTOFF + SKIN, R2 = R * R;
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
                    if (dx * dx + dy * dy + dz * dz > R2 || this._ex.has(i * n + j)) continue;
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
        const P = this._list, rc2 = CUTOFF * CUTOFF, irc2 = 1 / rc2;
        const rep = env.repulsion, att = env.attraction;
        for (let m = 0; m < this._nList; m += 2) {
            const i = P[m] * 3, j = P[m + 1] * 3;
            const dx = x[j] - x[i], dy = x[j + 1] - x[i + 1], dz = x[j + 2] - x[i + 2];
            const r2 = dx * dx + dy * dy + dz * dz;
            if (r2 > rc2 || r2 < 1) continue;
            const r = Math.sqrt(r2), o = kd[P[m]] * T + kd[P[m + 1]];
            let F;                                                // > 0 separa
            const De = this._De[o];
            if (De > 0) {
                const e = Math.exp(-0.0193 * (r - this._re[o]));
                F = -2 * De * 0.0193 * (1 - e) * e;
                U += De * ((1 - e) ** 2 - 1);
            } else {
                const rm = this._rm[o], ep = this._ep[o], s = Math.max(r, SOFT * rm);
                const s6 = (rm / s) ** 6, s12 = s6 * s6;
                F = 12 * ep / s * (rep * s12 - att * s6);
                U += ep * (rep * s12 - 2 * att * s6) + F * (s - r);
                const qq = q[P[m]] * q[P[m + 1]];
                if (qq !== 0 && mol[P[m]] !== mol[P[m + 1]]) {     // corte suave; tope a 120 pm
                    const c = r > 120 ? r : 120;
                    const E = COULOMB * qq * (1 / (c * c) - irc2);
                    F += E;
                    U += COULOMB * qq * (1 / c + c * irc2 - 2 / CUTOFF) + E * (c - r);
                }
            }
            const g = F / r;
            f[i] -= g * dx; f[i + 1] -= g * dy; f[i + 2] -= g * dz;
            f[j] += g * dx; f[j + 1] += g * dy; f[j + 2] += g * dz;
        }

        this._uSlow = U;
    }

    /** Enlaces, resortes de cristal y ángulos → this.f */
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
            if (r > b.ruptureLength) b._snap = true;             // se rompe al terminar el paso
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
        this._uFast = U;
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
            this._walls(env);
            this._fast(env);
            this._kick(this.f, 0.5 * h * ACC);
        }
        this._slow(env);
        this._kick(this.g, 0.5 * dt * ACC);
        if (G) for (let i = 0; i < n; i++) if (w[i]) v[i * 3 + 1] -= G;
        this.potential = this._uFast + this._uSlow;

        // Baño térmico (Langevin): frena y empuja en la proporción que da T
        if (env.bathT !== null) {
            const c = Math.exp(-dt / env.bathTau), s = Math.sqrt((1 - c * c) * KB * env.bathT * ACC);
            for (let i = 0, k = 0; i < n; i++, k += 3) {
                if (!w[i]) continue;
                const a = s * Math.sqrt(w[i]);
                v[k] = v[k] * c + a * gauss(); v[k + 1] = v[k + 1] * c + a * gauss(); v[k + 2] = v[k + 2] * c + a * gauss();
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
     * Rebote contra una pared de normal interior (nx,ny,nz).
     * Con temperatura: el átomo sale con velocidad de esa temperatura.
     */
    _bounce(i, nx, ny, nz, T, e) {
        const { v, w } = this, k = i * 3;
        const vn = v[k] * nx + v[k + 1] * ny + v[k + 2] * nz;
        if (vn >= 0) return;
        let out;
        if (T !== null) {
            const s = Math.sqrt(KB * T * ACC * w[i]);
            out = s * Math.sqrt(-2 * Math.log(1 - Math.random()));
            const gx = s * gauss(), gy = s * gauss(), gz = s * gauss(), gn = gx * nx + gy * ny + gz * nz;
            v[k] = gx + (out - gn) * nx; v[k + 1] = gy + (out - gn) * ny; v[k + 2] = gz + (out - gn) * nz;
        } else {
            out = -vn * e;
            v[k] += (out - vn) * nx; v[k + 1] += (out - vn) * ny; v[k + 2] += (out - vn) * nz;
        }
        this._push += (out - vn) / w[i];
    }

    _walls(env) {
        const { x, w, r, _n: n } = this, { floor, ceiling, box, sphere } = env;
        if (!floor && !ceiling && !box && !sphere) return;
        for (let i = 0, k = 0; i < n; i++, k += 3) {
            if (!w[i]) continue;
            if (floor && x[k + 1] < floor.y + r[i])     { x[k + 1] = floor.y + r[i];   this._bounce(i, 0, 1, 0, floor.T, floor.e); }
            if (ceiling && x[k + 1] > ceiling.y - r[i]) { x[k + 1] = ceiling.y - r[i]; this._bounce(i, 0, -1, 0, ceiling.T, ceiling.e); }
            if (box) for (const a of [0, 2]) {
                const L = box.half - r[i];
                if (x[k + a] < -L)     { x[k + a] = -L; this._bounce(i, a ? 0 : 1, 0, a ? 1 : 0, null, box.e); }
                else if (x[k + a] > L) { x[k + a] = L;  this._bounce(i, a ? 0 : -1, 0, a ? -1 : 0, null, box.e); }
            }
            if (sphere) {
                const dx = x[k], dy = x[k + 1] - sphere.y, dz = x[k + 2], d = Math.sqrt(dx * dx + dy * dy + dz * dz), L = sphere.R - r[i];
                if (d > L && d > 0) {
                    x[k] = dx / d * L; x[k + 1] = sphere.y + dy / d * L; x[k + 2] = dz / d * L;
                    const T = sphere.T ? sphere.T[0] + (sphere.T[1] - sphere.T[0]) * (dy / d + 1) / 2 : null;
                    this._bounce(i, -dx / d, -dy / d, -dz / d, T, sphere.e);
                }
            }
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
            const P = this._push / this._pushTime / env.wallArea / ACC * ATM, a = 1 - Math.exp(-this._pushTime / 1500);
            this.pressure += (P - this.pressure) * a;
            this._push = this._pushTime = 0;
        } else if (!env.wallArea) { this.pressure = 0; this._push = this._pushTime = 0; }
    }
}

function angleDeg(a, c, b) {
    const x = a.x - c.x, y = a.y - c.y, z = a.z - c.z, u = b.x - c.x, v = b.y - c.y, w = b.z - c.z;
    return Math.acos(Math.max(-1, Math.min(1, (x * u + y * v + z * w) / (Math.hypot(x, y, z) * Math.hypot(u, v, w))))) * 180 / Math.PI;
}
