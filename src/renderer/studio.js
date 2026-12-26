/**
 * studio.js — Un cuarto con lámparas, inventado en el shader, para que lo pulido refleje algo
 *
 * Un reflejo de verdad exigiría dibujar la escena otra vez. Esto son unas cuantas cuentas por
 * pixel y no usa texturas. r: dirección del reflejo, en el espacio de la cámara.
 */
export const STUDIO = /* glsl */`
    vec3 studio(vec3 r) {
        float sky  = smoothstep(-0.25, 0.9, r.y);
        vec3  c    = mix(vec3(0.05, 0.06, 0.09), vec3(0.50, 0.58, 0.70), sky);
        c += vec3(0.10, 0.09, 0.08) * smoothstep(0.1, -0.9, r.y);                                     // el piso
        float box  = smoothstep(0.30, 0.42, r.y) * smoothstep(0.86, 0.74, r.y) * smoothstep(-0.85, -0.70, r.x) * smoothstep(0.05, -0.10, r.x);
        float slit = smoothstep(0.62, 0.68, r.x) * smoothstep(0.86, 0.80, r.x) * smoothstep(-0.35, -0.15, r.y) * smoothstep(0.75, 0.55, r.y);
        return c + vec3(1.0, 0.98, 0.94) * box * 1.1 + vec3(0.55, 0.75, 1.0) * slit * 0.7;            // ventana y lámpara
    }`;
