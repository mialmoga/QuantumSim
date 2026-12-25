/**
 * Decay.js — La cadena de decaimiento del uranio-238 (cálculo puro)
 *
 * Los datos viven en src/elements/U.json → decay_chain: 14 saltos, 8 alfa y 6 beta,
 * hasta el plomo-206, que es estable.
 *
 *   alfa  (Z, A) → (Z−2, A−4)   salen 2 protones y 2 neutrones juntos
 *   beta  (Z, A) → (Z+1, A)     un neutrón se vuelve protón y sale un electrón
 */

import { ElementLoader } from '../data/ElementLoader.js';
import { commonMass }    from '../renderer/NucleusBuilder.js';

/** 'Pa-234m' → 'Pa' */
export const symbolOf = isotope => isotope.split('-')[0];
/** 'Pa-234m' → 234 */
export const massOf   = isotope => parseInt(isotope.split('-')[1], 10);

let _chain = [], _at = new Map();

export async function loadChain() {
    if (!_chain.length) {
        _chain = (await ElementLoader.load('U'))?.decay_chain ?? [];
        _at    = new Map(_chain.map((s, i) => [s.isotope, i]));
    }
    return _chain;
}

/** Isótopo de un átomo: el suyo, o el más común de su elemento */
export const isotopeOf = atom => atom.isotope ?? `${atom.symbol}-${commonMass(atom.elementData)}`;

/** Lugar del átomo en la cadena, o −1 */
export const placeOf = atom => _at.get(isotopeOf(atom)) ?? -1;

/** Siguiente salto del átomo, o null si es estable o no es de esta cadena */
export function nextStep(atom) {
    const s = _chain[placeOf(atom)];
    return s?.daughter ? s : null;
}

const YEAR = 31557600;
/** 141000000000000000 → { n: 4470, unit: 'million_years' } — tres cifras, para leerse */
export function humanTime(s) {
    const [unit, size] = s < 1e-3 ? ['microseconds', 1e-6] : s < 120 ? ['seconds', 1] : s < 7200 ? ['minutes', 60]
        : s < 172800 ? ['hours', 3600] : s < 2 * YEAR ? ['days', 86400] : s < 1e6 * YEAR ? ['years', YEAR] : ['million_years', 1e6 * YEAR];
    return { n: Number((s / size).toPrecision(3)), unit };
}

/** ¿Decae en este rato? Cada átomo tiene la misma suerte siempre, sin importar su edad */
export const decays = (dt, halfLife) => Math.random() < 1 - Math.pow(2, -dt / halfLife);
