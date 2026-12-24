/**
 * pointScale.js — Tamaño de puntos igual en teléfono, laptop y proyector
 *
 * El tamaño en pantalla de cualquier objeto 3D depende del ALTO de la vista
 * (el FOV de la cámara es vertical), no de su ancho. Los puntos deben crecer
 * igual, o dejan huecos en la esfera.
 *
 * Antes se usaba alto/ancho: en un teléfono (~412 px de ancho, donde se
 * calibraron los materiales) da ~2, pero en una laptop ~0.5 y los puntos salían
 * cuatro veces más chicos. Con 412 fijo el teléfono queda idéntico y las demás
 * pantallas lo igualan.
 *
 * POINT_ASPECT es UN solo uniform compartido por todos los materiales: se
 * actualiza una vez y ninguno se queda con un valor viejo.
 */

const REF_WIDTH = 412;   // px CSS del teléfono de referencia

export const POINT_ASPECT = { value: window.innerHeight / REF_WIDTH };

let _raw    = false;
let _height = window.innerHeight;

/** Llamar al cambiar el tamaño de la vista (alto en px CSS) */
export function setViewHeight(h) {
    _height = h || _height;
    POINT_ASPECT.value = _raw ? 1.0 : _height / REF_WIDTH;
}
/** Modo Raw: puntos con el tamaño original del shader */
export function setRawPoints(raw) {
    _raw = raw;
    setViewHeight(_height);
}
