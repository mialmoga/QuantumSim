/**
 * lookShader.js — Hace ajustable un shader de ShaderLab ya compilado
 *
 * Los compilados traen tamaño, brillo y ritmo escritos como números, así que los
 * uniforms uSize/uBright/uSpeed no los mueven. Aquí se les agrega al final un factor
 * uLook = (tamaño, brillo, ritmo) relativo al diseño original: con (1,1,1) se ven igual.
 * El JSON no se toca.
 */

const DECL = 'uniform vec3 uLook;\n';

const atEnd = (src, line) => {
    const i = src.lastIndexOf('}');
    return `${src.slice(0, i)}  ${line}\n}${src.slice(i + 1)}`;
};
const pace = src => src.replace(/void\s+main\s*\([\s\S]*$/, m => m.replace(/\buTime\b/g, '(uTime*uLook.z)'));

export function tunable(vert, frag) {
    return {
        vert: DECL + atEnd(pace(vert), 'gl_PointSize*=uLook.x;'),
        // uNuclearFade: los puntos se apagan al entrar al núcleo
        frag: DECL + (frag.includes('uNuclearFade') ? '' : 'uniform float uNuclearFade;\n')
            + atEnd(pace(frag), 'gl_FragColor.rgb*=uLook.y;' + (frag.includes('uNuclearFade') ? '' : ' gl_FragColor*=1.0-uNuclearFade;')),
    };
}

/** Parpadeo del actor completo, 0..1. blink = qué tanto se apaga */
export const blinkAt = (t, blink, speed) => blink > 0 ? 1 - blink * (0.5 + 0.5 * Math.sin(t * speed * 5)) : 1;
