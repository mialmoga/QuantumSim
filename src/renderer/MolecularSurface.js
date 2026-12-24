/**
 * MolecularSurface.js — Superficie lisa de una molécula (cálculo puro)
 *
 * Es la superficie de Van der Waals: hasta dónde "llega" la molécula para otra
 * que se le acerca. Radios reales del elemento, unión suave entre átomos.
 *
 *   campo(p) = −k · ln Σ exp(−(|p − cᵢ| − rᵢ) / k)      superficie: campo = 0
 *
 * La malla sale con Surface Nets: un vértice por celda que cruza la superficie.
 * Sin Three.js: se puede probar solo.
 */

const BLEND       = 22;    // pm — redondeo donde se juntan dos átomos
const PAINT_BLEND = 30;    // pm — ancho de la mezcla de color y material
const MIN_CELL    = 14;    // pm
const MAX_CELLS   = 64;    // por eje

// Las 12 aristas de una celda, como pares de esquinas (bits x,y,z)
const EDGES = [];
for (let a = 0; a < 8; a++) for (const bit of [1, 2, 4]) if (!(a & bit)) EDGES.push([a, a | bit]);

/**
 * @param {Array<{x,y,z,r}>} atoms — posiciones y radios en pm
 * @returns {{positions, normals, skinIdx, skinW, index}}
 *   skinIdx/skinW: los 3 átomos que mandan en cada vértice, para seguir la vibración
 */
export function bakeSurface(atoms) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const a of atoms) [a.x, a.y, a.z].forEach((v, i) => {
        lo[i] = Math.min(lo[i], v - a.r); hi[i] = Math.max(hi[i], v + a.r);
    });
    const span = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
    const h    = Math.max(MIN_CELL, span / MAX_CELLS);
    const pad  = BLEND * 2 + h * 2;
    for (let i = 0; i < 3; i++) lo[i] -= pad;
    const nx = Math.ceil((hi[0] + pad - lo[0]) / h) + 1;
    const ny = Math.ceil((hi[1] + pad - lo[1]) / h) + 1;
    const nz = Math.ceil((hi[2] + pad - lo[2]) / h) + 1;

    // Cada átomo solo toca los nodos de su vecindad
    const sum = new Float32Array(nx * ny * nz);
    for (const a of atoms) {
        const R  = a.r + BLEND * 5;
        const i0 = Math.max(0, Math.floor((a.x - R - lo[0]) / h)), i1 = Math.min(nx - 1, Math.ceil((a.x + R - lo[0]) / h));
        const j0 = Math.max(0, Math.floor((a.y - R - lo[1]) / h)), j1 = Math.min(ny - 1, Math.ceil((a.y + R - lo[1]) / h));
        const k0 = Math.max(0, Math.floor((a.z - R - lo[2]) / h)), k1 = Math.min(nz - 1, Math.ceil((a.z + R - lo[2]) / h));
        for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) {
            const dy = lo[1] + j * h - a.y, dz = lo[2] + k * h - a.z, yz = dy * dy + dz * dz;
            for (let i = i0, n = i0 + nx * (j + ny * k); i <= i1; i++, n++) {
                const dx = lo[0] + i * h - a.x;
                sum[n] += Math.exp((a.r - Math.sqrt(dx * dx + yz)) / BLEND);
            }
        }
    }
    // Dentro: sum > 1. Interpolar en el logaritmo, que ahí es casi lineal
    const f = sum;
    for (let n = 0; n < f.length; n++) f[n] = f[n] > 0 ? -BLEND * Math.log(f[n]) : BLEND * 6;

    const P = [], I = [];
    const vert = new Int32Array(nx * ny * nz).fill(-1);
    const step = [1, nx, nx * ny];
    const corner = c => (c & 1) + ((c >> 1) & 1) * nx + ((c >> 2) & 1) * nx * ny;
    const off = [0, 1, 2, 3, 4, 5, 6, 7].map(corner);

    for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
        const n = i + nx * (j + ny * k);
        let mask = 0;
        for (let c = 0; c < 8; c++) if (f[n + off[c]] < 0) mask |= 1 << c;
        if (mask === 0 || mask === 255) continue;
        let x = 0, y = 0, z = 0, m = 0;
        for (const [a, b] of EDGES) {
            if (((mask >> a) & 1) === ((mask >> b) & 1)) continue;
            const fa = f[n + off[a]], t = fa / (fa - f[n + off[b]]), d = a ^ b;
            x += (a & 1) + (d === 1 ? t : 0);
            y += ((a >> 1) & 1) + (d === 2 ? t : 0);
            z += ((a >> 2) & 1) + (d === 4 ? t : 0);
            m++;
        }
        vert[n] = P.length / 3;
        P.push(lo[0] + (i + x / m) * h, lo[1] + (j + y / m) * h, lo[2] + (k + z / m) * h);
        // Un cuadro por cada arista que cruza y que ya tiene sus 4 celdas
        const ijk = [i, j, k];
        for (let ax = 0; ax < 3; ax++) {
            const u = (ax + 1) % 3, v = (ax + 2) % 3;
            if (!ijk[u] || !ijk[v]) continue;
            const inside = mask & 1;
            if (inside === ((mask >> (1 << ax)) & 1)) continue;
            const A = vert[n], B = vert[n - step[u]], C = vert[n - step[u] - step[v]], D = vert[n - step[v]];
            if (inside) I.push(A, B, C, A, C, D);
            else        I.push(A, C, B, A, D, C);
        }
    }

    // Normales exactas del campo y átomos que mandan
    const nV = P.length / 3, N = new Float32Array(nV * 3);
    const S  = new Float32Array(nV * 3), W = new Float32Array(nV * 3);
    const w  = new Float64Array(atoms.length);
    for (let v = 0; v < nV; v++) {
        const o = v * 3;
        // Un paso de Newton: pega el vértice a la superficie y quita el escalonado
        for (let pass = 0; pass < 2; pass++) {
            let s = 0, gx = 0, gy = 0, gz = 0;
            for (const a of atoms) {
                const dx = P[o] - a.x, dy = P[o + 1] - a.y, dz = P[o + 2] - a.z;
                const d = Math.hypot(dx, dy, dz) || 1, e = Math.exp((a.r - d) / BLEND);
                s += e; gx += e * dx / d; gy += e * dy / d; gz += e * dz / d;
            }
            const g = Math.hypot(gx, gy, gz) || 1;
            if (pass === 0) {
                const move = Math.max(-h, Math.min(h, BLEND * Math.log(s) * s / g));
                P[o] += gx / g * move; P[o + 1] += gy / g * move; P[o + 2] += gz / g * move;
            } else { N[o] = gx / g; N[o + 1] = gy / g; N[o + 2] = gz / g; }
        }
        weights(atoms, P[o], P[o + 1], P[o + 2], w);
        let tot = 0;
        for (let t = 0; t < 3; t++) {
            let best = 0;
            for (let q = 1; q < w.length; q++) if (w[q] > w[best]) best = q;
            S[o + t] = best; W[o + t] = Math.max(0, w[best]); tot += W[o + t]; w[best] = -1;
        }
        for (let t = 0; t < 3; t++) W[o + t] /= tot;
    }
    return { positions: new Float32Array(P), normals: N, skinIdx: S, skinW: W,
        index: nV > 65535 ? new Uint32Array(I) : new Uint16Array(I) };
}

/** Cuánto manda cada átomo en un punto de la superficie (suma 1) */
function weights(atoms, x, y, z, out) {
    let sum = 0;
    for (let q = 0; q < atoms.length; q++) {
        const a = atoms[q];
        sum += out[q] = Math.exp((a.r - Math.hypot(x - a.x, y - a.y, z - a.z)) / PAINT_BLEND);
    }
    for (let q = 0; q < atoms.length; q++) out[q] /= sum;
}

/**
 * Pinta una superficie ya calculada: mezcla color y material de los átomos.
 * Separado de la forma para poder cambiar de paleta sin rehacer la malla.
 *
 * @param {Float32Array} positions
 * @param {Array<{x,y,z,r, color:[r,g,b], mat:[brillo,luz,cuerpo,metal]}>} atoms
 * @returns {{colors: Float32Array, mats: Float32Array}} 3 y 4 valores por vértice
 */
export function paintSurface(positions, atoms) {
    const nV = positions.length / 3, w = new Float64Array(atoms.length);
    const colors = new Float32Array(nV * 3), mats = new Float32Array(nV * 4);
    for (let v = 0; v < nV; v++) {
        weights(atoms, positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2], w);
        for (let q = 0; q < atoms.length; q++) {
            for (let c = 0; c < 3; c++) colors[v * 3 + c] += w[q] * atoms[q].color[c];
            for (let c = 0; c < 4; c++) mats[v * 4 + c]   += w[q] * atoms[q].mat[c];
        }
    }
    return { colors, mats };
}
