/**
 * Jars.js — Dos frascos con la misma agua: uno abierto y uno con tapa
 *
 * De la superficie siempre se suelta alguna molécula. Sin tapa se va; con tapa choca, regresa al
 * agua, y llega un momento en que salen tantas como regresan: el equilibrio.
 *
 * Hipotético: paredes sin átomos. Exagerado, y la tarjeta lo dice:
 *   calor     a temperatura de cuarto una molécula tardaría mucho más que una clase en soltarse
 *   gravedad  para que el agua se quede abajo
 *   la salida lo que pasa del borde se borra, como si se lo llevara el aire
 */

export const JARS = {
    x: 900, R: 640, floor: -350, high: 2700,           // pm
    start: 620, range: [300, 750],                     // K
    gravity: 3.0e-4,                                   // pm/fs²
    waters: 25,
};
const SURFACE = JARS.floor + 750;                      // debajo de aquí hay líquido
const TOUCH = 380, DROP = 3;                           // pm entre oxígenos vecinos · desde cuántas aguas es líquido

export const jarsOn = world => world.mirror ? world.jarsSeen ?? null
    : world.params.recipe === 'jars' ? { T: world.params.jarT, left: world.params.lidLeft, right: world.params.lidRight } : null;

export const jarVessel = ({ T, left, right }) => ({
    jars: [-1, 1].map(s => ({ x: s * JARS.x, R: JARS.R, floor: JARS.floor, h: (s < 0 ? left : right) ? JARS.high : Infinity })),
    // En el vapor el calor llega casi solo por choques
    heat: (x, y, out) => { out[0] = T; out[1] = y < SURFACE ? 300 : 4000; },
});

/** Moléculas que ya pasaron el borde de un frasco abierto */
export function escaped(world) {
    const out = [], top = JARS.floor + JARS.high;
    for (const a of world.atoms.values()) if (a.position.y > top + 250) out.push(...world.getMoleculeAtoms(a));
    return [...new Set(out)];
}

/** [izquierdo, derecho]: { liquid, vapor } */
export function jarCount(world) {
    const jars = [{ liquid: 0, vapor: 0 }, { liquid: 0, vapor: 0 }];
    for (const [s, n] of jars.entries()) {
        const O = [...world.atoms.values()].filter(a => a.symbol === 'O' && (a.position.x > 0) === (s === 1)), left = new Set(O);
        for (const o of O) {
            if (!left.delete(o)) continue;
            const group = [o];
            for (const a of group) for (const b of left) if (a.position.distanceTo(b.position) < TOUCH) { left.delete(b); group.push(b); }
            n[group.length >= DROP ? 'liquid' : 'vapor'] += group.length;
        }
    }
    return jars;
}

const NEAR = 360, FAR = 560;                           // con dos medidas, un temblor en la superficie no cuenta como salida

/** Cuenta quién se suelta del líquido y quién regresa. Se llama en cada cuadro */
export class JarLog {
    constructor() { this.reset(); }
    reset() { this.out = [0, 0]; this.back = [0, 0]; this._state = new WeakMap(); this._any = false; this._time = 0; }

    tick(world) {
        const now = world.engine.time, O = [...world.atoms.values()].filter(a => a.symbol === 'O');
        if (now < this._time || (this._any && !O.some(a => this._state.has(a)))) this.reset();      // otra escena
        this._time = now; this._any = O.length > 0;
        for (const a of O) {
            let near = 0, some = false;
            for (const b of O) if (b !== a) { const d = a.position.distanceTo(b.position); if (d < NEAR) near++; if (d < FAR) some = true; }
            const was = this._state.get(a), is = !some ? 'vapor' : near >= 2 ? 'liquid' : was, s = a.position.x < 0 ? 0 : 1;
            if (was && is !== was) (is === 'vapor' ? this.out : this.back)[s]++;
            if (is) this._state.set(a, is);
        }
    }
}
