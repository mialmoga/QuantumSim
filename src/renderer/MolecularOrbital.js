/**
 * MolecularOrbital.js — Orbital molecular por enlace, calculado en caliente
 *
 * Modelo (LCAO de dos centros, orbitales localizados):
 *   ψ = cA·φA ± cB·φB      + enlazante   − antienlazante
 *
 *   φ   Orbitales de Slater: tamaño según la carga efectiva real del elemento
 *       (reglas de Slater, 1930) con el número cuántico efectivo n*.
 *   σ   Bloque p: híbrido s + √k·p apuntando al vecino. k sale del ángulo ideal
 *       del elemento (teorema de Coulson: k = −1/cos θ) o de sus enlaces π.
 *       Bloque s: ns.  Bloque d: dz² (o ns si la capa d está llena).
 *   π   p perpendicular al enlace, solo si a ambos átomos les queda una p libre.
 *   c²  Reparto según electronegatividad (carácter iónico de Pauling).
 *
 * Qué NO es: el orbital deslocalizado de toda la molécula. En el benceno, por
 * ejemplo, los π reales se reparten por el anillo; aquí se ven por enlace.
 *
 * Los puntos se reparten según |ψ|² exacto (rechazo sin aproximar el máximo) y
 * aPhase guarda el signo de ψ. Sin Three.js: se puede probar solo.
 */

const A0      = 52.9177;                                   // radio de Bohr, pm
const N_EFF   = [0, 1, 2, 3, 3.7, 4.0, 4.2, 4.35];         // n* de Slater
const L       = { s: 0, p: 1, d: 2, f: 3 };
const CORES   = {
    He: '1s2',
    Ne: '[He] 2s2 2p6',
    Ar: '[Ne] 3s2 3p6',
    Kr: '[Ar] 3d10 4s2 4p6',
    Xe: '[Kr] 4d10 5s2 5p6',
    Rn: '[Xe] 4f14 5d10 6s2 6p6',
};

// ── Estructura atómica ───────────────────────────────────────────────────────

/** '[Ar] 3d6 4s2' → [{n, l, e}, …] con el núcleo de gas noble expandido */
export function parseConfig(cfg) {
    let s = cfg ?? '1s1';
    for (let m; (m = s.match(/\[(\w+)\]/));) s = s.replace(m[0], CORES[m[1]] ?? '');
    return [...s.matchAll(/(\d)([spdf])(\d+)/g)].map(m => ({ n: +m[1], l: L[m[2]], e: +m[3] }));
}

/** Carga efectiva por reglas de Slater (igual que slater_zeff del horneador) */
export function slaterZeff(n, l, shells) {
    let Z = 0, sigma = 0;
    for (const { n: ni, l: li, e } of shells) {
        Z += e;
        if (l <= 1) {
            if (ni === n && li <= 1) sigma += (li === l ? Math.max(e - 1, 0) : e) * (n === 1 ? 0.30 : 0.35);
            else if (ni === n - 1)   sigma += e * 0.85;
            else if (ni < n - 1)     sigma += e;
        } else if (ni === n && li === l)              sigma += (e - 1) * 0.35;
        else if (ni < n || (ni === n && li < l))      sigma += e;
    }
    return Math.max(Z - sigma, 0.5);
}

/** Orbital de Slater: exponente en 1/pm y n* */
const sto = (n, l, shells) => ({ zeta: slaterZeff(n, l, shells) / (N_EFF[n] * A0), ns: N_EFF[n] });

/** Qué orbital de valencia usa el átomo para enlazar */
function valence(atom) {
    const as     = atom.elementData?.atomic_structure;
    const shells = parseConfig(as?.electron_configuration_string);
    const n      = Math.max(...shells.map(s => s.n));
    const has    = l => shells.find(s => s.n === n && s.l === l);
    const d      = shells.find(s => s.l === 2 && s.n >= n - 1 && s.e < 10);
    const block  = has(1) ? 'p' : (d ? 'd' : (has(0) ? 's' : 'd'));
    return { shells, n, block, d: d ?? shells.findLast(s => s.l === 2) };
}

/** Combinación de orbitales puros para el enlace σ: [{type, c, zeta, ns}] */
function sigmaBasis(atom, nPi) {
    const v     = valence(atom);
    const theta = atom.elementData?.reactivity?.ideal_bond_angle;
    if (v.block === 'd') return [{ type: 'dz2', c: 1, ...sto(v.d.n, 2, v.shells) }];

    const s = { type: 's', ...sto(v.n, 0, v.shells) };
    let k;                                                  // carácter p: sp^k
    if (v.block === 's')                 k = v.n > 1 && theta === 180 ? 1 : 0;   // Be: sp
    else if (nPi > 0)                    k = nPi === 1 ? 2 : 1;                  // sp², sp
    else if (theta > 92 && theta < 150)  k = -1 / Math.cos(theta * Math.PI / 180);
    else if (theta)                      k = Infinity;                           // halógenos: p pura
    else                                 k = 2;                                  // Al, Ga…: sp²
    if (k === 0) return [{ ...s, c: 1 }];
    const p = { type: 'pz', ...sto(v.n, 1, v.shells) };
    if (k === Infinity) return [{ ...p, c: 1 }];
    return [{ ...s, c: Math.sqrt(1 / (1 + k)) }, { ...p, c: Math.sqrt(k / (1 + k)) }];
}

// ── Enlaces π disponibles ────────────────────────────────────────────────────

/** Cuántas p le quedan libres a un átomo después de sus enlaces σ */
function freeP(atom) {
    return valence(atom).block === 'p' ? Math.max(0, Math.min(2, 4 - atom.bonds.size)) : 0;
}

export const piCount = bond =>
    Math.max(0, Math.min((bond.order ?? 1) - 1, freeP(bond.atomA), freeP(bond.atomB)));

function atomPi(atom) {
    let n = 0;
    for (const b of atom.bonds) n += piCount(b);
    return Math.min(n, 2);
}

// ── Muestreo de |ψ|² ─────────────────────────────────────────────────────────

const _tables = new Map();

/** Tabla inversa de la distribución radial r²R² (cubre 99.5%) */
function radialTable({ zeta, ns }) {
    const key = `${zeta.toFixed(6)}|${ns}`;
    let t = _tables.get(key);
    if (t) return t;
    const N = 1024, rMax = (2 * ns + 12) / (2 * zeta) * 1.4;
    const cdf = new Float64Array(N + 1);
    for (let i = 1; i <= N; i++) {
        const r = (i - 0.5) / N * rMax;
        cdf[i] = cdf[i - 1] + Math.pow(r, 2 * ns) * Math.exp(-2 * zeta * r);
    }
    const total = cdf[N] * 0.995, inv = new Float32Array(513);
    for (let i = 0, j = 0; i <= 512; i++) {
        while (j < N && cdf[j + 1] < i / 512 * total) j++;
        const seg = cdf[j + 1] - cdf[j];
        inv[i] = (j + (seg > 0 ? (i / 512 * total - cdf[j]) / seg : 0)) / N * rMax;
    }
    _tables.set(key, t = inv);
    return t;
}

function gamma(x) {                                          // Lanczos, x > 0.5
    const g = [676.5203681218851, -1259.1392167224028, 771.32342877765313,
        -176.61502916214059, 12.507343278686905, -0.13857109526572012,
        9.9843695780195716e-6, 1.5056327351493116e-7];
    x -= 1;
    let a = 0.99999999999980993;
    g.forEach((c, i) => { a += c / (x + i + 1); });
    const t = x + 7.5;
    return Math.sqrt(2 * Math.PI) * Math.pow(t, x + 0.5) * Math.exp(-t) * a;
}

/** Valor de un orbital puro. (x,y,z) relativo a su núcleo, z hacia el vecino */
function evalTerm(t, x, y, z) {
    const r = Math.hypot(x, y, z) || 1e-9;
    const R = t.norm * Math.pow(r, t.ns - 1) * Math.exp(-t.zeta * r);
    switch (t.type) {
        case 's':   return R * 0.28209479;
        case 'pz':  return R * 0.48860251 * z / r;
        case 'px':  return R * 0.48860251 * x / r;
        default:    return R * 0.31539157 * (3 * z * z / (r * r) - 1);   // dz²
    }
}

const _v = [0, 0, 0];
/** Punto al azar según |φ|² de un orbital puro */
function sampleTerm(t, rnd) {
    const u = rnd() * 512, i = Math.min(511, u | 0);
    const r = t.table[i] + (t.table[i + 1] - t.table[i]) * (u - i);
    let c;
    if (t.type === 's') c = 2 * rnd() - 1;
    else if (t.type === 'dz2') { do c = 2 * rnd() - 1; while (rnd() * 4 > (3 * c * c - 1) ** 2); }
    else c = Math.cbrt(2 * rnd() - 1);                       // densidad ∝ cos²
    const s = Math.sqrt(Math.max(0, 1 - c * c)) * r, a = 2 * Math.PI * rnd();
    const p = s * Math.cos(a), q = s * Math.sin(a);
    if (t.type === 'px') { _v[0] = c * r; _v[1] = p; _v[2] = q; }
    else                 { _v[0] = p;     _v[1] = q; _v[2] = c * r; }
}

/** Generador con semilla: el mismo enlace da siempre la misma nube */
function rng(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/**
 * Nube de puntos de un orbital. Marco local en pm: A en z=−d/2, B en z=+d/2,
 * lóbulos π sobre x.
 * @returns {{positions: Float32Array, phase: Float32Array}}
 */
function sampleOrbital(basisA, basisB, cA, cB, d, nPoints) {
    const terms = [];
    for (const [basis, coef, z0, dir] of [[basisA, cA, -d / 2, 1], [basisB, cB, d / 2, -1]])
        for (const b of basis) terms.push({
            ...b, w: coef * b.c, z0, dir,
            norm:  Math.pow(2 * b.zeta, b.ns + 0.5) / Math.sqrt(gamma(2 * b.ns + 1)),
            table: radialTable(b),
        });
    const K    = terms.length;
    const wSum = terms.reduce((s, t) => s + t.w * t.w, 0);
    const rnd  = rng(1 + Math.round(d * 100) + K);
    const positions = new Float32Array(nPoints * 3), phase = new Float32Array(nPoints);

    for (let n = 0, tries = nPoints * 60; n < nPoints && tries > 0; tries--) {
        // Proponer desde Σw²φ² y aceptar con ψ² / (K·Σw²φ²), que nunca pasa de 1
        let u = rnd() * wSum, t = terms[K - 1];
        for (const c of terms) { u -= c.w * c.w; if (u <= 0) { t = c; break; } }
        sampleTerm(t, rnd);
        const x = _v[0], y = _v[1], z = t.z0 + t.dir * _v[2];
        let psi = 0, env = 0;
        for (const c of terms) {
            const f = c.w * evalTerm(c, x, y, (z - c.z0) * c.dir);
            psi += f; env += f * f;
        }
        if (rnd() * K * env > psi * psi) continue;
        positions[n * 3] = x; positions[n * 3 + 1] = y; positions[n * 3 + 2] = z;
        phase[n++] = psi > 0 ? 1 : 0;
    }
    return { positions, phase };
}

// ── API ──────────────────────────────────────────────────────────────────────

const _cache = new Map();

/**
 * Orbitales de un enlace: σ y, si es doble o triple, sus π.
 * @param {Bond}    bond
 * @param {boolean} anti     — true: antienlazante
 * @param {number}  nPoints  — puntos por orbital
 * @returns {Array<{type: 'sigma'|'pi', positions, phase}>} (compartidos: no modificar)
 */
export function bondOrbitals(bond, anti, nPoints) {
    const { atomA: A, atomB: B } = bond;
    const d   = Math.max(10, Math.round(bond.currentLength() / 2) * 2);
    const nPi = piCount(bond), hA = atomPi(A), hB = atomPi(B);
    const key = `${A.symbol}${hA}|${B.symbol}${hB}|${nPi > 0}|${d}|${anti}|${nPoints}`;
    if (_cache.has(key)) return _cache.get(key);

    // El más electronegativo se queda con más nube en el enlazante, y con menos
    // en el antienlazante.
    const dChi  = A.electronegativity && B.electronegativity ? A.electronegativity - B.electronegativity : 0;
    const ionic = (1 - Math.exp(-dChi * dChi / 4)) * Math.sign(dChi);
    let a2 = (1 + ionic) / 2;
    if (anti) a2 = 1 - a2;
    const cA = Math.sqrt(a2), cB = Math.sqrt(1 - a2) * (anti ? -1 : 1);

    const out = [{ type: 'sigma', ...sampleOrbital(sigmaBasis(A, hA), sigmaBasis(B, hB), cA, cB, d, nPoints) }];
    if (nPi > 0) {
        const px = atom => { const v = valence(atom); return [{ type: 'px', c: 1, ...sto(v.n, 1, v.shells) }]; };
        out.push({ type: 'pi', ...sampleOrbital(px(A), px(B), cA, cB, d, nPoints) });
    }
    if (_cache.size > 60) _cache.clear();
    _cache.set(key, out);
    return out;
}
