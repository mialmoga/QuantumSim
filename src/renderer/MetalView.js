/**
 * MetalView.js — Enlace metálico: iones fijos en un mar de electrones que es de todos
 *
 * Un metal no tiene enlaces de dos en dos, así que no se dibuja ninguno: se ven los iones (el
 * átomo sin sus electrones de afuera, por eso más chico) y los electrones que cada uno puso en
 * común, contados, paseando de vecino en vecino. Es un dibujo: un electrón no es una bolita con
 * camino. Solo lee el mundo; no toca la física. De cerca vuelven los puntos y orbitales de siempre.
 */

import * as THREE from 'three';
import { atomColor } from './palette.js';
import { STUDIO }    from './studio.js';
import { NET }       from '../physics/Redox.js';

const NEAR = 420, TAIL = 6, MAX_E = 360;               // pm a la cámara · puntos por estela · electrones
const CORE = 0.62;                                     // Fe²⁺ mide 78 pm y el átomo de hierro 126
const POLISH = [3.1, 4.0];                             // de lejos (veces su tamaño) deja de verse por dentro: pieza pulida
const HOP  = 0.9;                                      // s de un vecino al siguiente
const SEA  = { Cu: 1, Ag: 1, Au: 1, Cr: 1, Mo: 1, Pt: 1, Al: 3, Ga: 3, In: 3, Tl: 3, Sn: 4, Pb: 4, Bi: 5 };
const GIVE = { alkali_metal: 1, alkaline_earth: 2 };
const shared = a => SEA[a.symbol] ?? GIVE[a.meta?.group] ?? 2;

const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _box = new THREE.Box3();

export class MetalView {

    constructor({ scene, world, camera }) {
        Object.assign(this, { _scene: scene, _world: world, _camera: camera });
        this._near = new Map();                        // átomo → vecinos
        this._hid  = new Set();                        // a los que se les apagó su esfera de puntos
        this._runs = [];
        this._sig = ''; this._frame = 0; this._time = 0;

        const n = MAX_E * TAIL, geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
        geo.setAttribute('aGlow', new THREE.BufferAttribute(new Float32Array(n), 1));
        this.sea = new THREE.Points(geo, new THREE.ShaderMaterial({
            transparent: true, depthWrite: false, toneMapped: false,
            uniforms: { uH: { value: 800 }, uSee: { value: 1 } },
            vertexShader: `attribute float aGlow; uniform float uH; varying float vG;
                void main() { vG = aGlow; vec4 m = modelViewMatrix * vec4(position, 1.0);
                gl_Position = projectionMatrix * m; gl_PointSize = uH * 62.0 * (0.35 + 0.65 * aGlow) / -m.z; }`,
            fragmentShader: `uniform float uSee; varying float vG;
                void main() { float d = length(gl_PointCoord - 0.5) * 2.0; if (d > 1.0) discard;
                float core = smoothstep(0.55, 0.2, d), halo = pow(1.0 - d, 2.0);
                gl_FragColor = vec4(mix(vec3(0.2, 0.68, 1.0), vec3(0.85, 0.97, 1.0), core), max(core, halo * 0.6) * vG * uSee); }`,
        }));
        this.sea.name = 'electronSea';
        this.sea.frustumCulled = this.sea.visible = false;
        this.sea.raycast = () => {};
        scene.add(this.sea);
        this._geo = new THREE.SphereGeometry(1, 24, 16);
        this._mat = new THREE.ShaderMaterial({
            uniforms: { uFar: { value: 0 } },
            vertexShader: `varying vec3 vN, vV, vC;
                void main() { vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
                vN = normalMatrix * mat3(instanceMatrix) * normal; vV = -mv.xyz; vC = instanceColor;
                gl_Position = projectionMatrix * mv; }`,
            // El metal refleja con su propio color: por eso el oro da reflejos amarillos
            fragmentShader: STUDIO + `uniform float uFar; varying vec3 vN, vV, vC;
                void main() { vec3 n = normalize(vN), v = normalize(vV), l = normalize(vec3(-0.45, 0.75, 0.55));
                float dif = 0.5 + 0.5 * dot(n, l), rim = pow(1.0 - max(dot(n, v), 0.0), 3.0);
                float spec = pow(max(dot(n, normalize(l + v)), 0.0), 45.0);
                gl_FragColor = vec4(vC * (0.14 + 0.62 * dif * dif) * mix(0.8, 0.45, uFar) + vC * spec * 0.8 + vC * studio(reflect(-v, n)) * mix(0.55, 1.5, uFar) + mix(vC, vec3(0.45, 0.65, 1.0), 0.6) * rim * 0.28, 1.0); }`,
        });
        this.cores = null;
    }

    /** ¿Ya se ve como ion del metal? Entonces no hay que cargarle orbitales */
    covers(atom) { return this._hid.has(atom); }

    /**
     * Cada cuadro, después de pool.tick().
     * @param {boolean} hold — otra vista está usando los átomos (orbitales de enlace)
     */
    tick(dt, height, hold = false) {
        if (this._frame++ % 10 === 0) this._refresh();
        const on = this._near.size > 0 && !hold;
        if (this.cores) this.cores.visible = on;
        this.sea.visible = on && this._world.params.bondsVisible !== false;
        if (!on) { for (const a of [...this._hid]) this._show(a); return; }

        // Qué tan lejos está la pieza completa, medida con su propio tamaño
        _box.makeEmpty();
        for (const a of this._near.keys()) _box.expandByPoint(a.position);
        const size = _box.getSize(_p).length() + 260, away = _box.getCenter(_p).distanceTo(this._camera.position) / size;
        const f = Math.max(0, Math.min(1, (away - POLISH[0]) / (POLISH[1] - POLISH[0]))), far = f * f * (3 - 2 * f);
        this._mat.uniforms.uFar.value = far;
        this.sea.material.uniforms.uSee.value = 1 - far;
        if (far >= 1) this.sea.visible = false;

        let i = 0;
        for (const a of this._near.keys()) {
            const d = a.position.distanceTo(this._camera.position), solid = d > (this._hid.has(a) ? NEAR - 30 : NEAR + 30);
            if (solid) {
                this._hid.add(a);
                if (a.sphereMesh) a.sphereMesh.visible = false;
                if (a._cagePts)   a._cagePts.visible   = false;
            } else if (this._hid.has(a)) this._show(a);
            const r = solid ? a.radius * (CORE + (1.32 - CORE) * far) : 0;
            _m.makeScale(r, r, r).setPosition(a.position);
            this.cores.setMatrixAt(i++, _m);
        }
        this.cores.instanceMatrix.needsUpdate = true;
        if (this.sea.visible) this._flow(dt, height);
    }

    _show(a) {
        this._hid.delete(a);
        if (!this._world.atoms.has(a.id)) return;
        if (a.sphereMesh) a.sphereMesh.visible = true;
        a.setCageVisible?.(!!(this._world._designMode && this._world._cageSensorsEnabled));
    }

    _refresh() {
        const w = this._world, near = new Map(), cpk = !!w.params.cpkColors;
        let sig = `${cpk}|`;
        const join = (a, b) => { for (const [x, y] of [[a, b], [b, a]]) near.has(x) ? near.get(x).push(y) : near.set(x, [y]); };
        for (const b of w.bonds.values()) {
            if (b.type !== 'metallic' || b.broken || b.targetProgress <= 0) continue;   // congelado no avanza su progreso, pero cuenta
            join(b.atomA, b.atomB);
        }
        // Las piezas de Redox.js van sin enlaces: vecinos son los que se tocan. No se usa a.slab:
        // un alumno en el salón no corre las reacciones y no lo tiene
        const slab = [...w.atoms.values()].filter(a => a.frozen && NET[a.symbol] && !a.bonds.size && !a.charge);
        for (let i = 0; i < slab.length; i++) for (let j = i + 1; j < slab.length; j++)
            if (slab[i].position.distanceTo(slab[j].position) < (slab[i].radius + slab[j].radius) * 1.2) join(slab[i], slab[j]);
        const color = new Map();
        for (const [a, m] of near) { const c = atomColor(a, cpk); color.set(a, c); sig += `${a.id}:${m.length}${c.getHexString()},`; }
        if (sig === this._sig) return;
        this._sig = sig;
        this._near = near;
        for (const a of [...this._hid]) if (!near.has(a)) this._show(a);

        if (this.cores) { this._scene.remove(this.cores); this.cores.dispose(); this.cores = null; }
        if (near.size) {
            this.cores = new THREE.InstancedMesh(this._geo, this._mat, near.size);
            this.cores.name = 'metalCores';
            this.cores.frustumCulled = false;
            this.cores.raycast = () => {};
            let i = 0;
            for (const c of color.values()) this.cores.setColorAt(i++, c);
            this._scene.add(this.cores);
        }
        // Los que siguen teniendo dónde andar conservan su camino
        this._runs = this._runs.filter(r => near.get(r.a)?.includes(r.b));
        const have = new Map();
        for (const r of this._runs) have.set(r.home, (have.get(r.home) ?? 0) + 1);
        this._runs = this._runs.filter(r => near.has(r.home));
        // En un cristal muy grande no se dibujan todos, pero sí parejo por todo el metal
        let total = 0, due = 0;
        for (const a of near.keys()) total += shared(a);
        const part = Math.min(1, MAX_E / Math.max(1, total));
        for (const [a, m] of near) {
            due += shared(a) * part + 1e-9;
            const mine = Math.floor(due);
            due -= mine;
            for (let k = have.get(a) ?? 0; k < mine && this._runs.length < MAX_E; k++) {
            const u = Math.random() * 2 - 1, f = Math.random() * 6.283, s = Math.sqrt(1 - u * u);
            this._runs.push({ home: a, a, b: m[Math.floor(Math.random() * m.length)], s: Math.random(), v: 0.75 + Math.random() * 0.5,
                off: new THREE.Vector3(s * Math.cos(f), u, s * Math.sin(f)), axis: new THREE.Vector3(u, s * Math.sin(f), s * Math.cos(f)).normalize(), tail: null });
            }
        }
    }

    _flow(dt, height) {
        const pos = this.sea.geometry.attributes.position, glow = this.sea.geometry.attributes.aGlow;
        const step = Math.min(dt, 0.05);
        this._time += step;
        this.sea.material.uniforms.uH.value = height * 1.2;
        const push = this._time > 0.03;                // la estela mide lo mismo a 30 o a 120 cuadros
        if (push) this._time = 0;
        let i = 0;
        for (const r of this._runs) {
            r.s += step * r.v / HOP;
            if (r.s >= 1) {
                r.s %= 1;
                const from = r.a, m = this._near.get(r.b);
                r.a = r.b;
                r.b = m[Math.floor(Math.random() * m.length)];
                if (r.b === from && m.length > 1) r.b = m[(m.indexOf(from) + 1) % m.length];
            }
            r.off.applyAxisAngle(r.axis, step * 1.3).normalize();
            _p.lerpVectors(r.a.position, r.b.position, r.s).addScaledVector(r.off, r.a.radius * CORE * 1.25);   // por fuera del ion
            if (!r.tail) r.tail = Array.from({ length: TAIL }, () => _p.clone());
            if (push) r.tail.unshift(r.tail.pop());
            r.tail[0].copy(_p);
            for (let k = 0; k < TAIL; k++) { pos.setXYZ(i, r.tail[k].x, r.tail[k].y, r.tail[k].z); glow.setX(i++, k ? 0.55 * (1 - k / TAIL) : 1); }
        }
        this.sea.geometry.setDrawRange(0, i);
        pos.needsUpdate = glow.needsUpdate = true;
    }
}
