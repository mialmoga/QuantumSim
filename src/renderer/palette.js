/**
 * palette.js — Los dos colores de un átomo
 *   aparente: cómo se ve el elemento a temperatura ambiente (index.color)
 *   CPK:      el estándar de los modelos moleculares (index.cpk_color)
 * Encima de los dos, el que se haya elegido en su apariencia (Looks.js) y el del sólido
 * que forma en agua: el amarillo del PbI₂ no es de ningún átomo suelto (Grains.js)
 */

import * as THREE from 'three';
import { Looks }  from '../data/Looks.js';

const hex = v => parseInt(String(v).replace('0x', ''), 16);

export function atomColor(atom, cpk) {
    const own = Looks.of(atom)?.color;
    if (own || atom.solid) return new THREE.Color(own || atom.solid);
    return new THREE.Color(cpk && atom.meta?.cpk_color ? hex(atom.meta.cpk_color) : (atom._color ?? 0xffffff));
}
