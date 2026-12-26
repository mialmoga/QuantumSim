/**
 * Filter.js — El filtro: un vaso arriba, una malla con hoyitos y otro abajo
 *
 * Pasa lo que cabe. El agua y los iones disueltos se cuelan; los granitos se quedan.
 *
 * La malla es hipotética: no tiene átomos y no se moja. Exagerado, y la tarjeta lo dice:
 *   hoyitos  miles de veces más chicos que los de un filtro de café, igual que los granitos
 *   gravedad billones de veces la de aquí; con la real, a este tamaño el agua no cae: se queda pegada
 */

export const SIEVE = {
    R: 1080, floor: -350, high: 3800,                   // pm. Vaso completo
    y: 1500, thick: 160,                               // la malla
    pad: 80,                                           // una molécula es más gorda que el núcleo que choca
    gravity: 3.0e-3,                                   // pm/fs²
    // radio de cada hoyo y sus centros [x, z]
    holes: [
        { p: 150, at: [[0, 0], ...ring(6, 640)] },
        { p: 395, at: ring(4, 640) },
        { p: 900, at: [[0, 0]] },
    ],
    waters: 45, grains: 2, salts: 5, rinse: 15, rinses: 2,      // aguas por enjuague y cuántos caben
};

function ring(n, r) { return Array.from({ length: n }, (_, i) => [r * Math.cos(i / n * 2 * Math.PI + 0.5), r * Math.sin(i / n * 2 * Math.PI + 0.5)]); }

export const filterOn = world => world.mirror ? world.filterSeen ?? null : world.params.recipe === 'filter' ? world.params.sieve : null;

/** Lo que usa el motor */
export const filterVessel = size => ({
    tube:  { R: SIEVE.R, floor: SIEVE.floor, h: SIEVE.high, to: SIEVE.high, speed: 0 },
    sieve: { ...SIEVE.holes[size], y: SIEVE.y, half: SIEVE.thick / 2, pad: SIEVE.pad },
});

/** Cuánto hay arriba y abajo de la malla */
export function filterCount(world) {
    const n = { water: 0, waterDown: 0, solid: 0, solidDown: 0, loose: 0, looseDown: 0 };
    for (const a of world.atoms.values()) {
        const down = a.position.y < SIEVE.y - 100 ? 1 : 0;
        if (a.symbol === 'Ag') { n.solid++; n.solidDown += down; }
        else if (a.symbol === 'Na' || a.symbol === 'N') { n.loose++; n.looseDown += down; }
        else if (a.symbol === 'O' && [...a.bonds].length === 2) { n.water++; n.waterDown += down; }
    }
    return n;
}
