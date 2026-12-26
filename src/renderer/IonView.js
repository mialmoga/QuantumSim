/**
 * IonView.js — Enlace iónico: la atracción entre un + y un − que se tocan
 *
 * No se comparte nada: uno cedió electrones, el otro los tomó, y se atraen. Por eso no hay nube
 * entre los dos, sino una línea que va del color del + al del −. Cada ion jala a todos sus
 * vecinos contrarios, no a uno solo: en la sal son seis.
 */

import * as THREE from 'three';

const MAX = 500, TOUCH = 1.22;                         // líneas · veces la suma de los radios

/** ¿Metal que cedió y no metal que tomó? Con la regla de clase: diferencia de electronegatividad > 1.7 */
export function ionicPair(b) {
    if (b._ionic !== undefined && b._ionicFor === b.atomA) return b._ionic;
    const metal = a => /^(alkali|transition|post_transition|lanthanide|actinide)/.test(a.meta?.group ?? '');
    const [m, n] = metal(b.atomA) ? [b.atomA, b.atomB] : [b.atomB, b.atomA];
    b._ionicFor = b.atomA;
    return b._ionic = b.type !== 'vdw' && metal(m) && !metal(n) && (n.electronegativity || 0) - (m.electronegativity || 0) > 1.7;
}

export class IonView {

    constructor({ scene, world }) {
        this._world = world;
        this._links = new Map();                       // 'id-id' → { p, n, goal, now }
        this._frame = 0;
        const geo = new THREE.InstancedBufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0]), 3));
        geo.setIndex([0, 1, 2, 0, 2, 3]);
        const attr = n => new THREE.InstancedBufferAttribute(new Float32Array(MAX * n), n).setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute('aFrom', attr(4));            // xyz del +, y cuánto se ve
        geo.setAttribute('aTo', attr(4));              // xyz del −, y cuánto acercar a la cámara
        this.lines = new THREE.Mesh(geo, new THREE.ShaderMaterial({
            transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide,
            // Se dibuja sobre los dos iones que une (corrida hacia la cámara), pero detrás de los de enfrente
            vertexShader: `attribute vec4 aFrom, aTo; varying vec2 vP; varying float vA;
                void main() {
                    vec3 a = (viewMatrix * vec4(aFrom.xyz, 1.0)).xyz, b = (viewMatrix * vec4(aTo.xyz, 1.0)).xyz;
                    float t = mix(0.10, 0.90, position.x);
                    vec3 p = mix(a, b, t), d = b - a;
                    vec2 s = normalize(vec2(-d.y, d.x) + vec2(1e-5, 0.0));
                    p.xy += s * position.y * 13.0;
                    vP = vec2(position.x, position.y); vA = aFrom.w;
                    gl_Position = projectionMatrix * vec4(p, 1.0);
                    vec4 near = projectionMatrix * vec4(p * (1.0 - aTo.w / max(length(p), aTo.w + 1.0)), 1.0);
                    gl_Position.z = near.z / near.w * gl_Position.w;
                }`,
            fragmentShader: `varying vec2 vP; varying float vA;
                void main() {
                    float soft = pow(1.0 - abs(vP.y), 1.4), ends = smoothstep(0.0, 0.18, vP.x) * smoothstep(1.0, 0.82, vP.x);
                    vec3 c = mix(vec3(1.0, 0.54, 0.36), vec3(0.42, 0.77, 1.0), smoothstep(0.25, 0.75, vP.x));
                    gl_FragColor = vec4(mix(c, vec3(1.0), smoothstep(0.7, 1.0, soft) * 0.45), soft * ends * vA);
                }`,
        }));
        this.lines.name = 'ionLines';
        this.lines.renderOrder = 10;
        this.lines.frustumCulled = this.lines.visible = false;
        this.lines.raycast = () => {};
        scene.add(this.lines);
    }

    /** Cada cuadro */
    tick(dt, hold = false) {
        if (hold || this._world.params.bondsVisible === false) { this.lines.visible = false; this._links.clear(); return; }
        if (this._frame++ % 6 === 0) this._find();
        const from = this.lines.geometry.attributes.aFrom, to = this.lines.geometry.attributes.aTo;
        let i = 0;
        for (const [k, l] of this._links) {
            const alive = this._world.atoms.has(l.p.id) && this._world.atoms.has(l.n.id);
            l.now += Math.sign(l.goal - l.now) * Math.min(Math.abs(l.goal - l.now), dt * 3);
            if (!alive || (!l.goal && l.now <= 0)) { this._links.delete(k); continue; }
            if (i >= MAX) continue;
            const p = l.p.position, n = l.n.position;
            from.setXYZW(i, p.x, p.y, p.z, l.now);
            to.setXYZW(i++, n.x, n.y, n.z, Math.max(l.p.radius, l.n.radius) * 1.12);
        }
        this.lines.geometry.instanceCount = i;
        this.lines.visible = i > 0;
        from.needsUpdate = to.needsUpdate = i > 0;
    }

    _find() {
        for (const l of this._links.values()) l.goal = 0;
        const plus = [], minus = [];
        for (const a of this._world.atoms.values()) if (a.charge) (a.charge > 0 ? plus : minus).push(a);
        const add = (p, n) => {
            const k = `${p.id}-${n.id}`, l = this._links.get(k);
            if (l) l.goal = 0.75; else this._links.set(k, { p, n, goal: 0.75, now: 0 });
        };
        for (const p of plus) for (const n of minus)
            if (p.position.distanceTo(n.position) < (p.radius + n.radius) * TOUCH) add(p, n);
        for (const b of this._world.bonds.values()) if (!b.broken && b.targetProgress > 0 && ionicPair(b))
            (b.atomA.electronegativity < b.atomB.electronegativity) ? add(b.atomA, b.atomB) : add(b.atomB, b.atomA);
    }
}
