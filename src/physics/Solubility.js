/**
 * Solubility.js — Qué sales se hacen sólido en agua (la tabla de los libros)
 *
 * Es un dato, no un cálculo: el motor sabe que las cargas se atraen, no por qué el AgCl
 * se hunde y el NaCl no. Con el sí o no de esta tabla, Engine.js hace que los iones de un
 * par insoluble se peguen al tocarse; cómo se encuentran y crece el sólido ya es física.
 */

/** Aniones: carga y cómo se escriben */
export const ANIONS = {
    F: { q: 1, r: 133 }, Cl: { q: 1, r: 181 }, Br: { q: 1, r: 196 }, I: { q: 1, r: 220 },
    OH: { q: 1, r: 137 }, 'NO₃': { q: 1, r: 140 }, 'CO₃': { q: 2, r: 140 }, 'SO₄': { q: 2, r: 140 }, 'PO₄': { q: 3, r: 140 },
};

/** Catión → aniones con los que precipita. dH: kJ/mol medido; color: el del sólido real */
const W = '#f4f4f0';
const SOLIDS = {
    Ag: { Cl: [W, -65.5], Br: ['#f3e6b0', -84.5], I: ['#f0e060', -112.2], OH: ['#6b4a32', null], 'CO₃': ['#efe6b8', null], 'PO₄': ['#f2dc4e', null] },
    Pb: { Cl: [W, -23.3], Br: [W, null], I: ['#ffcf1a', -63.4], OH: [W, null], 'CO₃': [W, null], 'SO₄': [W, -9.0], 'PO₄': [W, null] },
    Ba: { 'SO₄': [W, -26.3], 'CO₃': [W, null], 'PO₄': [W, null] },
    Ca: { F: [W, null], 'CO₃': [W, 13.0], 'PO₄': [W, null] },
    Mg: { F: [W, null], OH: [W, null], 'CO₃': [W, null], 'PO₄': [W, null] },
    Cu: { OH: ['#3f9be8', -54.6], 'CO₃': ['#3fbf9a', null], 'PO₄': ['#4aa8d8', null] },
    Fe: { OH: ['#b5521e', -84.5], 'PO₄': ['#e8d8a8', null] },
    Fe2: { OH: ['#7fa58c', null], 'CO₃': ['#c9c3b0', null] },          // Fe²⁺: verdoso; con aire pasa a Fe³⁺, el óxido
    Zn: { OH: [W, null], 'CO₃': [W, null], 'PO₄': [W, null] },
};

/** @returns {{color: string, dH: number|null}|null} null si se queda disuelta */
export function solidOf(cation, anion, q) {
    const s = SOLIDS[cation === 'Fe' && q === 2 ? 'Fe2' : cation]?.[anion];
    return s ? { color: s[0], dH: s[1] } : null;
}

const alive = b => b.type !== 'vdw' && !b.broken && b.targetProgress > 0;
const mates = a => [...a.bonds].filter(alive).map(b => b.atomA === a ? b.atomB : b.atomA);

/** De qué anión es este átomo cargado: 'Cl', 'OH', 'CO₃'… o null */
export function anionOf(a) {
    if (!(a.charge < 0)) return null;
    if (a.symbol !== 'O') return ANIONS[a.symbol] ? a.symbol : null;
    const m = mates(a);
    if (m.length !== 1) return null;
    if (m[0].symbol === 'H') return 'OH';
    const O = mates(m[0]).filter(o => o.symbol === 'O'), minus = O.filter(o => o.charge < 0).length;
    const id = { N: 'NO₃', C: 'CO₃', S: 'SO₄', P: 'PO₄' }[m[0].symbol];
    // Con un H todavía puesto (HCO₃⁻, HSO₄⁻) es otro ion, y casi siempre soluble
    return id && O.length === (m[0].symbol === 'N' || m[0].symbol === 'C' ? 3 : 4) && minus === ANIONS[id].q ? id : null;
}

const CENTER = new Set(['N', 'C', 'S', 'P']), HALOGEN = new Set(['F', 'Cl', 'Br', 'I']);

/** N, C, S o P de un nitrato, carbonato o sulfato completo: todos sus O sencillos tienen carga o metal */
function isOxo(x) {
    if (!CENTER.has(x.symbol)) return false;
    const single = [...x.bonds].filter(b => alive(b) && b.order === 1).map(b => b.atomA === x ? b.atomB : b.atomA);
    return single.length > 0 && single.every(o => o.symbol === 'O' && (o.charge < 0 || mates(o).some(m => CHARGE[m.symbol])));
}

/** Metales que se disuelven como iones → su carga */
export const CHARGE = { Li: 1, Na: 1, K: 1, Ag: 1, Mg: 2, Ca: 2, Ba: 2, Cu: 2, Zn: 2, Pb: 2, Fe: 3 };

/** Un metal que ya tiene toda su sal (CaCl₂, CuSO₄): no le quedan lugares, aunque su elemento admita más */
export function isFull(a) {
    if (!CHARGE[a.symbol]) return false;
    const m = mates(a);
    return m.length >= CHARGE[a.symbol] && m.every(x => HALOGEN.has(x.symbol) || (x.symbol === 'O' && mates(x).some(c => c !== a && (c.symbol === 'H' || CENTER.has(c.symbol)))));
}

/** ¿Este enlace es de un ion de varios átomos o de una sal suya? Esos se separan en agua enteros, no por pedazos */
export function inSalt(b) {
    const { atomA: A, atomB: B } = b;
    if (isOxo(A) || isOxo(B)) return true;
    const M = CHARGE[A.symbol] ? A : CHARGE[B.symbol] ? B : null;
    return !!M && isFull(M) && (CHARGE[M.symbol] > 1 || mates(M === A ? B : A).some(x => CENTER.has(x.symbol)));
}

const SUB = '₀₁₂₃₄₅₆₇₈₉', gcd = (a, b) => b ? gcd(b, a % b) : a;
const times = (s, n) => n === 1 ? s : (/^[A-Z][a-z]?$/.test(s) ? s : `(${s})`) + SUB[n];

/** Cuántos de cada uno para que las cargas den cero: Pb²⁺ con I⁻ → [1, 2] */
export function ratio(q, anion) {
    const p = ANIONS[anion].q, g = gcd(q, p);
    return [p / g, q / g];
}

/** 'Pb', 2, 'NO₃' → 'Pb(NO₃)₂' */
export function saltName(metal, q, anion) {
    const [c, a] = ratio(q, anion);
    return times(metal, c) + times(anion, a);
}
