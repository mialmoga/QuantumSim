/**
 * palette.js — Los dos colores de un átomo
 *   aparente: cómo se ve el elemento a temperatura ambiente (index.color)
 *   CPK:      el estándar de los modelos moleculares (index.cpk_color)
 */

import * as THREE from 'three';

const hex = v => parseInt(String(v).replace('0x', ''), 16);

export function atomColor(atom, cpk) {
    return new THREE.Color(cpk && atom.meta?.cpk_color ? hex(atom.meta.cpk_color) : (atom._color ?? 0xffffff));
}
