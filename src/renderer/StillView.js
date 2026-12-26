/**
 * StillView.js — El vidrio de la destilación, la llama y el hielo
 *
 * Es un dibujo sobre las paredes que usa la física (Still.js), con las mismas medidas. Cada tramo
 * borra lo que queda dentro de otro, así las piezas se ven soldadas en un solo recipiente.
 */

import * as THREE from 'three';
import { STILL, stillOn } from '../physics/Still.js';
import { shine, label }   from './CellView.js';
import { t } from '../data/i18n.js';

const N = STILL.parts.length;

export class StillView {

    constructor({ scene, world }) {
        Object.assign(this, { _scene: scene, _world: world, _time: 0 });
        this.group = null;
        document.addEventListener('languageChanged', () => this._drop());
    }

    tick(dt) {
        const T = stillOn(this._world);
        if (!T) { if (this.group) this._drop(); return; }
        if (!this.group) this._build();
        this._time += dt;
        const [lo, hi] = STILL.range, heat = Math.max(0, (T - lo) / (hi - lo));
        this._fire.material.opacity = heat * (0.75 + 0.12 * Math.sin(this._time * 9) + 0.08 * Math.sin(this._time * 23));
        this._fire.scale.set(1100, 500 + heat * 650, 1);
        for (const [m, x] of this._glass) m.uniforms.uWarm.value = x < 0 ? heat : -0.6;
    }

    _drop() {
        if (!this.group) return;
        this._scene.remove(this.group);
        this.group.traverse(o => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose(); });
        this.group = null;
    }

    _build() {
        const g = this.group = new THREE.Group();
        g.name = 'still';
        const ends = STILL.parts.map(p => new THREE.Vector4(p[0], p[1], p[2], p[3])), radii = STILL.parts.map(p => p[4]);
        this._glass = STILL.parts.map(([ax, ay, bx, by, R], k) => {
            const L = Math.hypot(bx - ax, by - ay);
            const geo = L ? new THREE.CapsuleGeometry(R, L, 12, 40) : new THREE.SphereGeometry(R, 48, 32);
            const mat = new THREE.ShaderMaterial({
                transparent: true, depthWrite: false, side: THREE.DoubleSide,
                uniforms: { uEnds: { value: ends }, uR: { value: radii }, uMe: { value: k }, uWarm: { value: 0 } },
                vertexShader: `varying vec3 vN, vV, vW;
                    void main() { vec4 w = modelMatrix * vec4(position, 1.0), m = viewMatrix * w; vW = w.xyz; vN = normalMatrix * normal; vV = -m.xyz; gl_Position = projectionMatrix * m; }`,
                fragmentShader: `uniform vec4 uEnds[${N}]; uniform float uR[${N}], uWarm; uniform int uMe; varying vec3 vN, vV, vW;
                    void main() {
                        for (int i = 0; i < ${N}; i++) { if (i == uMe) continue;
                            vec2 a = uEnds[i].xy, u = uEnds[i].zw - a; float L = dot(u, u), t = L > 0.0 ? clamp(dot(vW.xy - a, u) / L, 0.0, 1.0) : 0.0;
                            if (length(vec3(vW.xy - a - t * u, vW.z)) < uR[i] + (i < uMe ? 3.0 : -10.0)) discard; }
                        vec3 n = normalize(vN), v = normalize(vV); n = dot(n, v) < 0.0 ? -n : n;
                        float e = 1.0 - dot(n, v), s = pow(max(dot(n, normalize(normalize(vec3(-0.45, 0.75, 0.55)) + v)), 0.0), 90.0);
                        vec3 c = mix(vec3(0.62, 0.84, 1.0), uWarm > 0.0 ? vec3(1.0, 0.62, 0.35) : vec3(0.35, 0.65, 1.0), abs(uWarm) * 0.7 * smoothstep(500.0, -500.0, vW.y));
                        gl_FragColor = vec4(c + s, 0.035 + 0.5 * e * e * e + s * 0.55); }`,
            });
            const m = new THREE.Mesh(geo, mat);
            m.position.set((ax + bx) / 2, (ay + by) / 2, 0);
            if (L) m.rotation.z = Math.atan2(by - ay, bx - ax) - Math.PI / 2;
            m.renderOrder = 6;
            g.add(m);
            return [mat, (ax + bx) / 2];
        });
        const glow = (x, y, tint) => {
            const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: shine(tint), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, depthTest: false, fog: false }));
            s.renderOrder = -1;
            s.position.set(x, y, -100);
            g.add(s);
            return s;
        };
        this._fire = glow(-800, -430, ['255,225,150', '255,150,50']);
        const ice = glow(800, -470, ['190,230,255', '70,150,255']);
        ice.scale.set(1000, 480, 1);
        ice.material.opacity = 0.55;
        for (const [x, key, color] of [[-800, 'still.hot', '#ffb27a'], [800, 'still.cold', '#8fc8ff']]) {
            const s = label(t(key), color);
            s.position.set(x, -720, 0);
            g.add(s);
        }
        g.traverse(o => { o.raycast = () => {}; });
        this._scene.add(g);
    }
}
