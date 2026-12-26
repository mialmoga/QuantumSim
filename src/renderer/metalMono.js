/**
 * metalMono.js — La piel metálica de MoNo (el tamagotchi 3D de Brujito), adaptada a QSim
 *
 * Cromo pintado: no usa texturas ni luces de la escena. Un cuarto inventado con cielo claro, piso
 * tibio y una raya negra de horizonte, chueca a propósito: esa raya es la que se lee como metal.
 * © 2026 Brujito. Viene de MoNo, GPL-3.0, igual que QSim.
 * c: color del metal · N: normal · V: hacia la cámara, los dos en el espacio de la cámara.
 */
export const METAL_MONO = /* glsl */`
    vec3 metalMono(vec3 c, vec3 N, vec3 V, float brillo) {
        vec3 arriba = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz, L = (viewMatrix * vec4(0.272, 0.680, 0.680, 0.0)).xyz;
        vec3 R = reflect(-V, N);
        float nv = max(dot(N, V), 0.0), sp = max(dot(N, normalize(L + V)), 0.0);
        float y = dot(R, arriba) + 0.10 * sin(R.x * 4.0 + 1.0) + 0.12 * R.x;
        const vec3 negro = vec3(0.03, 0.03, 0.05);
        vec3 e = y > 0.0
            ? mix(vec3(1.0), vec3(0.20, 0.27, 0.42), pow(clamp(y * 1.1, 0.0, 1.0), 0.7))
            : mix(negro, vec3(0.62, 0.52, 0.48), smoothstep(0.0, 0.85, -y));
        e = mix(negro, e, smoothstep(0.0, 0.09, abs(y + 0.02)));
        vec3 o = e * mix(vec3(0.75, 0.77, 0.82), c * 1.35 + 0.05, 0.78) + c * 0.10;
        o = pow(o, vec3(1.7)) * 1.08;                                 // aquí la pantalla aclara más que en MoNo
        return o + vec3(1.0, 0.97, 0.9) * (smoothstep(0.955, 0.975, sp) * 0.8 + pow(1.0 - nv, 4.0) * 0.35) * brillo;
    }`;
