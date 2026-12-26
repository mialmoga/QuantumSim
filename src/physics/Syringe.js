/**
 * Syringe.js — La jeringa: aire encerrado en un tubo con un émbolo que se mueve
 *
 * La presión no se calcula con una fórmula: son los golpes de las moléculas contra las paredes
 * (Engine._wall). Si salen los números de Boyle es porque las moléculas chocan más seguido.
 * El émbolo empuja de verdad: si va rápido calienta el aire, y luego se enfría solo.
 *
 * Hipotético: paredes lisas sin átomos. Exagerado: 30 moléculas en este espacio son aire a unas
 * 40 atm; al aire de la calle le tocaría menos de una.
 */

export const AIR = {
    R: 1400, floor: -350,                               // pm. El tubo sube desde floor
    low: 1000, high: 5600,                             // altura del émbolo sobre el fondo
    start: 300, range: [100, 900],                     // K
    speed: 0.25,                                       // pm/fs: la mitad de lo que corre una molécula de aire
    cooling: 15000,                                    // fs que tarda en volver a la temperatura del cuarto
    mix: { 'N₂': 24, 'O₂': 6 },
    // Cuánto se tocan y se atraen dos moléculas de aire (TraPPE): pm, eV. La tabla general está hecha para el agua
    touch: { N: { rm: 371.5, e: 0.00310 }, O: { rm: 339, e: 0.00422 } },
    skin: 100,                                         // el centro de un átomo no llega a la pared
};

/** { h, to, T } de la jeringa en la escena, o null */
export const airOn = world => world.mirror ? world.airSeen ?? null
    : world.params.recipe === 'syringe' ? { h: world.params.airNow, to: world.params.airTo, T: world.params.airT } : null;

/** Espacio libre, 0–1 */
export const room    = h => (h - 2 * AIR.skin) / (AIR.high - 2 * AIR.skin);
export const heightOf = share => share * (AIR.high - 2 * AIR.skin) + 2 * AIR.skin;

/** El tubo que usa el motor. Lee y escribe los parámetros: así se guarda en la escena */
export function tube(params) {
    return {
        R: AIR.R, floor: AIR.floor, speed: AIR.speed,
        get h()  { return params.airNow; }, set h(v) { params.airNow = v; },
        get to() { return Math.max(AIR.low, Math.min(AIR.high, params.airTo)); },
    };
}

/** pm² que reciben golpes */
export function area(h) {
    const a = AIR.R - AIR.skin;
    return 2 * Math.PI * a * (a + h - 2 * AIR.skin);
}
