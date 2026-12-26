/**
 * Still.js — La destilación chiquita: agua con sal en un matraz caliente, un tubo, y un matraz frío
 *
 * Las aguas se sueltan, cruzan el tubo y se juntan en lo frío. La sal se queda: sus iones se jalan
 * mucho más fuerte. Nadie las guía; son choques contra el vidrio, y por eso unas se regresan.
 *
 * El recipiente es hipotético: paredes sin átomos (Engine._glass). Exagerado, y la tarjeta lo dice:
 *   calor    750 K en vez de 373, para que hierva en segundos con 24 moléculas
 *   gravedad unas 10¹² veces la de aquí; con la real, a este tamaño no hay abajo
 */

/** pm. parts: tramos de tubo [ax, ay, bx, by, radio]; una esfera es un tramo sin largo */
export const STILL = {
    parts: [[-800, 350, -800, 350, 740], [-800, 650, -800, 1250, 440], [-800, 1250, 800, 900, 440], [800, 900, 800, 150, 440], [800, 150, 800, 150, 640]],
    cold: 250, start: 750, range: [300, 1000],
    gravity: 1.0e-4,                                   // pm/fs²
    waters: 24, salt: 2,
};
const SURFACE = 350, TUBE_END = 310;                   // hasta dónde llega el líquido · dónde empieza lo frío

export const stillOn = world => world.mirror ? (world.stillSeen || 0) : world.params.recipe === 'still' ? world.params.stillT : 0;

/** Lo que el motor necesita: vidrio y temperatura de cada zona. out = [K, fs que tarda en tomarla] */
export function vessel(T) {
    return { parts: STILL.parts, heat: (x, y, out) => {
        if (x > TUBE_END)      { out[0] = STILL.cold; out[1] = 300; }
        else if (y < SURFACE)  { out[0] = T; out[1] = 300; }
        else                   { out[0] = T; out[1] = 3000; }                // vapor: casi solo choca
    } };
}

/** Cuántas aguas y cuántos iones hay de cada lado */
export function stillCount(world) {
    const n = { waters: 0, passed: 0, ions: 0, escaped: 0 };
    for (const a of world.atoms.values()) {
        const over = a.position.x > TUBE_END && a.position.y < 900;
        if (a.symbol === 'O') { n.waters++; if (over) n.passed++; }
        else if (a.symbol === 'Na' || a.symbol === 'Cl') { n.ions++; if (over) n.escaped++; }
    }
    return n;
}
