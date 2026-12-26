/**
 * Cell.js — La pila de Daniell: dos vasos, un puente salino, y los electrones por fuera
 *
 *   vaso izquierdo   Zn → Zn²⁺ + 2e⁻     en ZnSO₄
 *   vaso derecho     Cu²⁺ + 2e⁻ → Cu     en CuSO₄
 *
 * La reacción es la de Redox.js; aquí van las medidas de los vasos y el puente. Por cada 2
 * electrones el vaso del zinc queda +2 y el del cobre −2. El puente lo empareja soltando Cl⁻ de
 * un lado y K⁺ del otro. Sin puente esa carga se queda y ya no pasa ni un par más.
 * Simplificado: los iones del puente van guardados en fila y bajan en cuanto hacen falta.
 */

export const CELL = {
    half: 1150, depth: 450, split: 70, height: 1600,       // pm: medio ancho, media profundidad, medio muro, alto
    cx: 610, side: 3, layers: 2,                           // centro de cada pieza de metal
    lift: 750,                                             // cuánto sube el puente al quitarlo
    waters: 18, salts: { left: 2, right: 3 }, stock: 6,
};
const LEG = 520, DIP = 130, ARCH = 330, RISE = 170;        // el tubo del puente: a los lados, lo que se mete, el arco
const FLOW = 0.6;                                          // pm/fs

/** Punto del puente. s: 0 en la boca izquierda, 1 en la derecha @returns {[number, number]} x, y */
export function bridgeAt(s, floor) {
    const top = floor + CELL.height, leg = DIP + RISE, arc = Math.PI * Math.sqrt((LEG * LEG + ARCH * ARCH) / 2), all = 2 * leg + arc;
    let d = Math.max(0, Math.min(1, s)) * all;
    if (d < leg) return [-LEG, top - DIP + d];
    if (d > leg + arc) return [LEG, top - DIP + all - d];
    d = Math.PI * (d - leg) / arc;
    return [-LEG * Math.cos(d), top + RISE + ARCH * Math.sin(d)];
}
const LENGTH = 2 * (DIP + RISE) + Math.PI * Math.sqrt((LEG * LEG + ARCH * ARCH) / 2);

/** Los iones que siguen en el tubo: quietos, y no son del metal */
export const inBridge = a => a.frozen && !a.bonds.size && (a.symbol === 'K' || a.symbol === 'Cl') && a.charge !== 0;

export class Cell {

    constructor(world) { this.world = world; }

    get active() { return this.world.params.recipe === 'cell'; }

    /** Carga de cada vaso, sin contar el puente */
    charges() {
        const q = [0, 0];
        for (const a of this.world.atoms.values()) if (a.charge && !inBridge(a)) q[a.position.x < 0 ? 0 : 1] += a.charge;
        return q;
    }

    /** ¿Aguanta el vaso del cobre recibir otro par? Un poco de carga de más ya los frena */
    get flows() { const [l, r] = this.charges(); return r > -2 && l < 2; }

    stock() { return [...this.world.atoms.values()].filter(inBridge); }

    /** Lugares de los que están en fila */
    place(ions) {
        const floor = this.world.params.floorY, up = this.world.params.bridge ? 0 : CELL.lift;
        return ions.map((a, k) => {
            const [x, y] = bridgeAt(0.13 + 0.74 * (ions.length > 1 ? k / (ions.length - 1) : 0.5), floor);
            return [x, y + up, k % 2 ? 150 : -150];
        });
    }

    /** Pone o quita el puente, con todo y sus iones */
    setBridge(on) {
        this.world.params.bridge = on;
        const ions = this._row();
        for (const a of ions) a._leaves = null;
        this.place(ions).forEach((p, k) => ions[k].position.set(...p));
        this.world.engine.dirty = this.world.engine.quiet = true;
        this.world.syncMeshes?.();
    }

    _row() { return this.stock().sort((a, b) => a.position.x - b.position.x); }

    /** Mueve los iones del tubo y suelta los que hagan falta */
    update(fs) {
        if (!this.world.params.bridge) return;
        const row = this._row();
        if (!row.length) return;
        const [left, right] = this.charges(), going = s => row.filter(a => a._leaves === s).length;
        const send = (side, sym, n) => {
            for (let k = going(side); k < n; k++) {
                const list = row.filter(a => a.symbol === sym && !a._leaves), a = side < 0 ? list[0] : list[list.length - 1];
                if (!a) return;
                a._leaves = side;
                a._s = this._where(a);
            }
        };
        send(-1, 'Cl', left);
        send(1, 'K', -right);

        const step = FLOW * fs, floor = this.world.params.floorY;
        for (const a of row) if (a._leaves) {
            a._s += a._leaves * step / LENGTH;
            const [x, y] = bridgeAt(a._s, floor);
            a.position.set(x, y, a.position.z * Math.exp(-step / 200));
            if (a._s > 0 && a._s < 1) continue;
            this._free(a);
        }
        const rest = row.filter(a => !a._leaves);
        this.place(rest).forEach((p, k) => {
            const a = rest[k], [dx, dy, dz] = [p[0] - a.position.x, p[1] - a.position.y, p[2] - a.position.z], d = Math.hypot(dx, dy, dz), f = d > step ? step / d : 1;
            if (d > 0.5) { a.position.x += dx * f; a.position.y += dy * f; a.position.z += dz * f; }
        });
    }

    _where(a) {
        let best = 0, least = Infinity;
        for (let k = 0; k <= 60; k++) { const [x, y] = bridgeAt(k / 60, this.world.params.floorY), d = Math.hypot(x - a.position.x, y - a.position.y); if (d < least) { least = d; best = k / 60; } }
        return best;
    }

    /** Sale del tubo al hueco más libre bajo la boca y de ahí nada solo */
    _free(a) {
        const w = this.world, side = a._leaves, top = w.params.floorY + CELL.height;
        const rest = [...w.atoms.values()].filter(x => x !== a && !inBridge(x) && x.position.x * side > 0);
        let best = null, most = -Infinity;
        for (let t = 0; t < 250; t++) {
            const x = side * (CELL.split + 200 + Math.random() * (CELL.half - CELL.split - 400)), z = (Math.random() * 2 - 1) * (CELL.depth - 190), y = top - 200 - Math.random() * 450;
            let gap = Infinity;
            for (const o of rest) gap = Math.min(gap, Math.hypot(o.position.x - x, o.position.y - y, o.position.z - z) - a.radius - (o.symbol === 'H' ? 60 : 150));
            const v = Math.min(gap, 20) - Math.hypot(x - side * LEG, y - top + DIP) * 0.04;
            if (v > most) { most = v; best = [x, y, z]; }
        }
        a.position.set(...best);
        a._leaves = null;
        a.setFrozen(false);
        a._warm = false;
        w.engine.dirty = w.engine.quiet = true;
        w.engine.chill = w.engine.time + 700;
    }
}
