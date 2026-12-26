/**
 * ElectronView.js — Los electrones que pasan de un átomo a otro en una reacción redox
 *
 * Es un dibujo: un electrón no es una bolita que viaja. Sirve para contar cuántos pasan y
 * de quién a quién. Recibe el camino en el evento de la reacción, igual para maestro y alumnos.
 */

import * as THREE from 'three';

const LIFE = 1.1, TAIL = 7, MAX = 24;               // s, puntos por estela, a la vez

export class ElectronView {

    constructor(scene) {
        const n = MAX * TAIL;
        this._pos = new Float32Array(n * 3); this._a = new Float32Array(n);
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(this._pos, 3));
        geo.setAttribute('aGlow', new THREE.BufferAttribute(this._a, 1));
        this.points = new THREE.Points(geo, new THREE.ShaderMaterial({
            transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
            uniforms: { uH: { value: 800 } },
            vertexShader: `attribute float aGlow; uniform float uH; varying float vG;
                void main() { vG = aGlow; vec4 m = modelViewMatrix * vec4(position, 1.0);
                gl_Position = projectionMatrix * m; gl_PointSize = aGlow > 0.0 ? uH * 190.0 * (0.4 + 0.6 * aGlow) / -m.z : 0.0; }`,
            fragmentShader: `varying float vG;
                void main() { float d = length(gl_PointCoord - 0.5) * 2.0; if (d > 1.0 || vG <= 0.0) discard;
                float core = smoothstep(0.45, 0.1, d), halo = pow(1.0 - d, 2.0);
                gl_FragColor = vec4(mix(vec3(0.25, 0.75, 1.0), vec3(1.0), core) * vG, max(core, halo * 0.7) * vG); }`,
        }));
        this.points.frustumCulled = false;
        this.points.renderOrder = 30;
        this.points.visible = false;
        this.points.raycast = () => {};
        scene.add(this.points);
        this._runs = [];
        this._p = new THREE.Vector3(); this._q = new THREE.Vector3();
    }

    /** @param {number[][]} paths — [x,y,z, x,y,z] por electrón, o más puntos si va por un cable */
    add(paths) {
        paths.forEach((p, k) => {
            if (this._runs.length >= MAX || p.length < 6 || p.length % 3 || !p.every(Number.isFinite)) return;
            const n = p.length - 3, run = { a: new THREE.Vector3(p[0], p[1], p[2]), b: new THREE.Vector3(p[n], p[n + 1], p[n + 2]), t: -k * 0.16, life: LIFE };
            if (n > 3) {
                run.line = [];
                run.life = LIFE * 2.4;
                for (let i = 0; i <= n; i += 3) run.line.push(new THREE.Vector3(p[i], p[i + 1], p[i + 2]));
                run.far = [0];
                for (let i = 1; i < run.line.length; i++) run.far.push(run.far[i - 1] + run.line[i].distanceTo(run.line[i - 1]));
            }
            this._runs.push(run);
        });
    }

    tick(dt, height) {
        if (!this._runs.length) { this.points.visible = false; return; }
        this.points.visible = true;
        this.points.material.uniforms.uH.value = height * 1.2;                // px por pm a distancia 1, con la cámara de 45°
        this._a.fill(0);
        this._runs = this._runs.filter(r => (r.t += dt) < r.life);
        this._runs.forEach((r, i) => {
            for (let k = 0; k < TAIL; k++) {
                const s = (r.t - k * 0.028) / r.life;
                if (s < 0) continue;
                const e = s * s * (3 - 2 * s), at = i * TAIL + k;
                if (r.line) {
                    _along(r, s, this._p);
                    this._pos.set([this._p.x, this._p.y, this._p.z], at * 3);
                    this._a[at] = (1 - k / TAIL) * Math.min(1, s * 12, (1 - s) * 12);
                    continue;
                }
                this._p.lerpVectors(r.a, r.b, e);
                // Un arco leve y un temblorcito, para que dos no vayan encimados
                const lift = Math.sin(Math.PI * e) * r.a.distanceTo(r.b) * 0.18;
                this._pos.set([this._p.x + Math.sin(e * 9 + i) * 14, this._p.y + lift, this._p.z + Math.cos(e * 9 + i) * 14], at * 3);
                this._a[at] = (1 - k / TAIL) * Math.min(1, s * 8, (1 - s) * 8);
            }
        });
        this.points.geometry.attributes.position.needsUpdate = true;
        this.points.geometry.attributes.aGlow.needsUpdate = true;
    }
}

/** Punto a la fracción s del camino, a paso parejo */
function _along(r, s, out) {
    const d = s * r.far[r.far.length - 1];
    let i = 1;
    while (i < r.far.length - 1 && r.far[i] < d) i++;
    return out.lerpVectors(r.line[i - 1], r.line[i], Math.max(0, Math.min(1, (d - r.far[i - 1]) / (r.far[i] - r.far[i - 1] || 1))));
}
