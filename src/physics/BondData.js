/**
 * BondData.js — Longitud (pm) y energía media (kJ/mol) de enlaces reales
 * Valores promedio de tablas de química general; por orden: sencillo, doble, triple.
 * Lo que no está en la tabla se estima con radios covalentes y la ecuación de Pauling.
 */

const T = {
    'H-H': [[74, 436]],
    'C-H': [[109, 413]], 'H-N': [[101, 391]], 'H-O': [[96, 463]], 'F-H': [[92, 567]],
    'H-S': [[134, 347]], 'H-P': [[142, 322]], 'H-Si': [[148, 323]],
    'Cl-H': [[127, 431]], 'Br-H': [[141, 366]], 'H-I': [[161, 299]],
    'C-C': [[154, 348], [134, 614], [120, 839]],
    'C-N': [[147, 293], [129, 615], [116, 891]],
    'C-O': [[143, 358], [120, 799], [113, 1072]],
    'N-N': [[145, 163], [125, 418], [110, 941]],
    'N-O': [[140, 201], [121, 607]],
    'O-O': [[148, 146], [121, 495]],
    'O-S': [[158, 265], [143, 523]], 'S-S': [[205, 226], [189, 425]],
    'O-P': [[163, 335], [150, 544]],
    'C-S': [[182, 259], [160, 577]],
    'F-F': [[142, 155]], 'Cl-Cl': [[199, 242]], 'Br-Br': [[228, 193]], 'I-I': [[267, 151]],
    'C-F': [[135, 485]], 'C-Cl': [[177, 328]], 'Br-C': [[194, 276]], 'C-I': [[214, 240]],
    'F-N': [[136, 272]], 'Cl-N': [[175, 200]], 'Cl-O': [[170, 203]],
    'O-Si': [[163, 452]], 'Cl-Si': [[202, 381]], 'Cl-P': [[203, 326]],
    'Cl-Na': [[236, 410]], 'F-Na': [[193, 477]], 'Cl-K': [[267, 433]], 'F-Li': [[156, 577]],
    'Na-O': [[195, 342]], 'K-O': [[220, 360]], 'H-Na': [[189, 186]],
    'Mg-O': [[175, 363]], 'Ca-O': [[195, 402]], 'Al-O': [[170, 511]],
    'Fe-O': [[162, 407]], 'Cu-O': [[172, 287]], 'O-Zn': [[170, 250]],
    'Cl-Mg': [[220, 406]], 'Ca-Cl': [[244, 409]],
};

const EV = 1 / 96.485;   // kJ/mol → eV
const own = a => (T[`${a.symbol}-${a.symbol}`]?.[0][1] * EV) || a.elementData?.reactivity?.bond_energy_ev || 1.0;

/** @returns {{pm: number, eV: number}} */
export function bondData(a, b, order = 1) {
    const row = T[[a.symbol, b.symbol].sort().join('-')];
    if (row) { const [pm, kJ] = row[Math.min(order, row.length) - 1]; return { pm, eV: kJ * EV }; }
    const d = a.electronegativity && b.electronegativity ? a.electronegativity - b.electronegativity : 0;
    const f = [1, 0.87, 0.78][order - 1] ?? 1;
    return { pm: (a.radius + b.radius) * f, eV: (Math.sqrt(own(a) * own(b)) + d * d * (Math.abs(d) > 1.7 ? 0.5 : 1)) * [1, 1.8, 2.5][order - 1] };
}

/** kJ/mol de tabla, o null si ese enlace no está */
export function tableEnergy(symA, symB, order = 1) {
    return T[[symA, symB].sort().join('-')]?.[order - 1]?.[1] ?? null;
}
