/**
 * Equation.js — Lee, revisa y balancea ecuaciones químicas (cálculo puro)
 *
 *   parseEquation('2H2 + O2 → 2H2O')
 *     → { left: [{n:2, formula:'H₂', atoms:{H:2}}, …], right: […], heat: false, reversible: false }
 */

const SUB = '₀₁₂₃₄₅₆₇₈₉';
const toSub   = s => s.replace(/\d/g, d => SUB[d]);
const fromSub = s => s.replace(/[₀-₉]/g, d => SUB.indexOf(d));

const SYMBOLS = new Set(('H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr '
    + 'Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu '
    + 'Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr '
    + 'Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og').split(' '));

/**
 * Pone bonito lo escrito: números tras un elemento → subíndice; flechas; signos.
 * Al inicio de cada sustancia el número es coeficiente y se queda normal.
 */
export function prettify(text) {
    const s = fromSub(text)
        .replace(/<[-=]+>|<->/g, '⇌').replace(/[-=]+>|⟶|➔|➝/g, '→')
        .replace(/=/g, '→').replace(/\s+/g, ' ');
    let out = '', inFormula = false;
    for (const c of s) {
        if (/\d/.test(c)) { out += inFormula ? SUB[c] : c; continue; }
        if (/[A-Za-z)\]]/.test(c)) inFormula = true;
        else inFormula = false;
        out += c;
    }
    return out;
}

/** 'Ca(OH)₂' → {Ca:1, O:2, H:2}. Lanza { code, what } si no se entiende */
export function parseFormula(text) {
    const s = fromSub(text).replace(/\[/g, '(').replace(/\]/g, ')');
    let i = 0;
    const group = depth => {
        const out = {};
        while (i < s.length) {
            let part;
            if (s[i] === '(') { i++; part = group(depth + 1); if (s[i++] !== ')') throw { code: 'paren', what: text }; }
            else if (s[i] === ')') { if (!depth) throw { code: 'paren', what: text }; break; }
            else {
                const m = /^[A-Z][a-z]?/.exec(s.slice(i));
                if (!m) throw { code: 'formula', what: text };
                const sym = SYMBOLS.has(m[0]) ? m[0] : m[0][0];
                if (!SYMBOLS.has(sym)) throw { code: 'element', what: m[0] };
                i += sym.length;
                if (/[a-z]/.test(s[i] ?? '')) throw { code: 'element', what: m[0] };
                part = { [sym]: 1 };
            }
            const k = /^\d+/.exec(s.slice(i));
            if (k) i += k[0].length;
            const times = k ? +k[0] : 1;
            if (!times) throw { code: 'formula', what: text };
            for (const e in part) out[e] = (out[e] ?? 0) + part[e] * times;
        }
        return out;
    };
    const atoms = group(0);
    if (!Object.keys(atoms).length) throw { code: 'formula', what: text };
    return atoms;
}

function side(text) {
    return text.split('+').map(t => t.trim()).filter(Boolean).map(t => {
        const m = /^(\d+)?\s*(.+)$/.exec(fromSub(t).replace(/\((s|l|g|ac|aq)\)$/i, ''));
        const n = m[1] ? +m[1] : 1;
        if (!n) throw { code: 'formula', what: t };
        return { n, formula: toSub(m[2].trim()), atoms: parseFormula(m[2].trim()) };
    });
}

export function parseEquation(text) {
    const heat = /Δ|∆/.test(text), clean = prettify(text).replace(/[Δ∆]/g, ' ');
    const arrows = clean.match(/[→⇌]/g) ?? [];
    if (arrows.length > 1) throw { code: 'arrows' };
    const [l, r = ''] = clean.split(/[→⇌]/);
    const left = side(l), right = side(r);
    if (!left.length) throw { code: 'empty' };
    return { left, right, heat, reversible: arrows[0] === '⇌' };
}

/** Conteo de átomos por lado: [{symbol, left, right}] */
export function countAtoms(eq) {
    const n = {};
    for (const [k, terms] of [['left', eq.left], ['right', eq.right]])
        for (const t of terms) for (const s in t.atoms) ((n[s] ??= { symbol: s, left: 0, right: 0 })[k] += t.n * t.atoms[s]);
    return Object.values(n);
}

export const isBalanced = eq => eq.right.length > 0 && countAtoms(eq).every(c => c.left === c.right);

const gcd = (a, b) => { a = a < 0n ? -a : a; b = b < 0n ? -b : b; while (b) [a, b] = [b, a % b]; return a; };

/**
 * Coeficientes enteros mínimos (espacio nulo exacto, con fracciones BigInt).
 * @returns {number[]|null} uno por sustancia (izquierda y luego derecha), o null
 */
export function balance(eq) {
    const terms = [...eq.left, ...eq.right], nL = eq.left.length, C = terms.length;
    if (!eq.right.length) return null;
    const symbols = [...new Set(terms.flatMap(t => Object.keys(t.atoms)))];
    const M = symbols.map(s => terms.map((t, i) => BigInt((t.atoms[s] ?? 0) * (i < nL ? 1 : -1))));
    // Gauss–Jordan sin dividir
    const pivots = [];
    let r = 0;
    for (let c = 0; c < C && r < M.length; c++) {
        const p = M.findIndex((row, i) => i >= r && row[c] !== 0n);
        if (p < 0) continue;
        [M[r], M[p]] = [M[p], M[r]];
        for (let i = 0; i < M.length; i++) if (i !== r && M[i][c] !== 0n) {
            const a = M[r][c], b = M[i][c];
            M[i] = M[i].map((v, k) => v * a - M[r][k] * b);
            const g = M[i].reduce(gcd, 0n);
            if (g > 1n) M[i] = M[i].map(v => v / g);
        }
        pivots.push(c); r++;
    }
    const free = [...Array(C).keys()].filter(c => !pivots.includes(c));
    if (!free.length) return null;
    // Una libre: solución única. Varias: probar combinaciones chicas y quedarse con la menor
    let best = null;
    const lim = free.length === 1 ? 1 : free.length === 2 ? 12 : 5, pick = Array(free.length).fill(1);
    for (;;) {
        const num = Array(C).fill(0n), den = Array(C).fill(1n);
        free.forEach((c, i) => { num[c] = BigInt(pick[i]); });
        pivots.forEach((c, i) => {
            let s = 0n;
            free.forEach((f, k) => { s -= M[i][f] * BigInt(pick[k]); });
            num[c] = s; den[c] = M[i][c];
            if (den[c] < 0n) { num[c] = -num[c]; den[c] = -den[c]; }
        });
        if (num.every(v => v > 0n)) {
            const L = den.reduce((a, b) => a / gcd(a, b) * b, 1n);
            let x = num.map((v, i) => v * (L / den[i]));
            const g = x.reduce(gcd, 0n);
            x = x.map(v => Number(v / g));
            const total = x.reduce((a, b) => a + b, 0);
            if (!best || total < best.total) best = { x, total };
        }
        let i = 0;
        while (i < pick.length && ++pick[i] > lim) pick[i++] = 1;
        if (i === pick.length) break;
    }
    return best?.x ?? null;
}

export function format(eq, coefs) {
    const terms = [...eq.left, ...eq.right], one = (t, i) => ((coefs?.[i] ?? t.n) > 1 ? (coefs?.[i] ?? t.n) : '') + t.formula;
    const all = terms.map(one), nL = eq.left.length;
    return all.slice(0, nL).join(' + ') + ` ${eq.heat ? 'Δ' : ''}${eq.reversible ? '⇌' : '→'} ` + all.slice(nL).join(' + ');
}

export const atomsKey = atoms => Object.keys(atoms).sort().map(s => s + atoms[s]).join('');
