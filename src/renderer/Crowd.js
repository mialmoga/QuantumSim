/**
 * Crowd.js — Qué tan amontonados están los puntos de un átomo a cada distancia del núcleo
 *
 * El shader de la nube lo usa para la exposición (ver ORBITAL_VERT). Se cuenta con los puntos que
 * de verdad se están dibujando, así sirve igual para el hidrógeno que para el uranio.
 */

import { CROWD_N } from './shaders.js';

/** Mitad del alto del lienzo en pixeles. Uno solo para todos los materiales */
export const VIEW_H = { value: 400 };

const STEP = 2.5, FROM = 1.6;                          // los mismos números que en el shader
const at   = r => (Math.log(Math.max(r, 0.2)) + FROM) * STEP;
const edge = k => Math.exp(k / STEP - FROM);

/** @param {Float32Array} out — uCrowd · @param {Iterable<THREE.Points>} clouds */
export function countCrowd(out, clouds) {
    out.fill(0);
    for (const { geometry, material } of clouds) {
        const p = geometry.attributes.position, share = material.uniforms.uShare?.value ?? 1;
        const jump = Math.max(1, Math.floor(p.count / 1200)), each = jump * share;
        for (let i = 0; i < p.count; i += jump) {
            const k = Math.round(at(Math.hypot(p.getX(i), p.getY(i), p.getZ(i))));
            if (k >= 0 && k < CROWD_N) out[k] += each;
        }
    }
    // Vistos de frente, los de una cáscara caen dentro de su círculo: también tapan a los de adentro
    let outer = 0;
    for (let k = CROWD_N - 1; k >= 0; k--) {
        const R = edge(k + 0.5);
        outer += out[k] / (Math.PI * R * R);
        out[k] = outer;
    }
}
