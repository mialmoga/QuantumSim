/**
 * HBondView.js — Puentes de hidrógeno: la línea punteada de los libros, calculada en vivo
 *
 * No es un enlace: es la atracción de un H pegado a O, N o F con otro O, N o F. La física ya la
 * hace con sus cargas; aquí solo se mira dónde ocurre, con el criterio usual (cerca y casi en
 * línea), y se dibuja. Más corto y derecho = más fuerte = más marcado.
 */

import * as THREE from 'three';

const REACH = 245, LINE = -0.64;                       // pm de H a su vecino · cos del ángulo X–H···Y (130°)
const DOTS = 5, MAX = 400;
const POLAR = new Set(['O', 'N', 'F']);
const KEY = 'qsim_hbonds';
const _d = new THREE.Vector3(), _u = new THREE.Vector3();

export class HBondView {

    constructor({ scene, world }) {
        this._world = world;
        this.enabled = localStorage.getItem(KEY) !== '0';
        this._links = new Map();                       // id del H → { h, to, goal, now }
        this._frame = 0;
        const n = MAX * DOTS, geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
        geo.setAttribute('aGlow', new THREE.BufferAttribute(new Float32Array(n), 1));
        // Sin profundidad: las superficies de dos aguas unidas se traslapan y lo taparían
        this.points = new THREE.Points(geo, new THREE.ShaderMaterial({
            transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
            uniforms: { uH: { value: 800 } },
            vertexShader: `attribute float aGlow; uniform float uH; varying float vG;
                void main() { vG = aGlow; vec4 m = modelViewMatrix * vec4(position, 1.0);
                gl_Position = projectionMatrix * m; gl_PointSize = max(uH * 17.0 / -m.z, 2.5); }`,
            fragmentShader: `varying float vG;
                void main() { float d = length(gl_PointCoord - 0.5) * 2.0; if (d > 1.0) discard;
                gl_FragColor = vec4(vec3(0.62, 0.9, 1.0), smoothstep(1.0, 0.6, d) * vG); }`,
        }));
        this.points.name = 'hBonds';
        this.points.renderOrder = 15;
        this.points.frustumCulled = this.points.visible = false;
        this.points.raycast = () => {};
        scene.add(this.points);
    }

    setEnabled(on) { this.enabled = on; localStorage.setItem(KEY, on ? '1' : '0'); }

    /** Cada cuadro */
    tick(dt, height, hold = false) {
        const on = this.enabled && !hold && this._world.params.bondsVisible !== false;
        if (!on) { this.points.visible = false; this._links.clear(); return; }
        if (this._frame++ % 6 === 0) this._find();
        const pos = this.points.geometry.attributes.position, glow = this.points.geometry.attributes.aGlow;
        let i = 0;
        for (const [id, l] of this._links) {
            const alive = this._world.atoms.has(l.h.id) && this._world.atoms.has(l.to.id);
            l.now += Math.sign(l.goal - l.now) * Math.min(Math.abs(l.goal - l.now), dt * 3);
            if (!alive || (l.goal === 0 && l.now <= 0)) { this._links.delete(id); continue; }
            if (i >= MAX * DOTS) continue;
            for (let k = 0; k < DOTS; k++) {
                _d.lerpVectors(l.h.position, l.to.position, 0.2 + 0.6 * k / (DOTS - 1));
                pos.setXYZ(i, _d.x, _d.y, _d.z); glow.setX(i++, l.now);
            }
        }
        this.points.visible = i > 0;
        if (!i) return;
        this.points.geometry.setDrawRange(0, i);
        this.points.material.uniforms.uH.value = height * 1.2;
        pos.needsUpdate = glow.needsUpdate = true;
    }

    _find() {
        for (const l of this._links.values()) l.goal = 0;
        const to = [], give = [];
        for (const a of this._world.atoms.values()) {
            if (POLAR.has(a.symbol)) { if (!(a.charge > 0)) to.push(a); continue; }
            if (a.symbol !== 'H') continue;
            for (const b of a.bonds) {
                if (b.type === 'vdw' || b.broken || b.targetProgress <= 0) continue;
                const x = b.atomA === a ? b.atomB : b.atomA;
                if (POLAR.has(x.symbol)) { give.push([a, x]); break; }
            }
        }
        for (const [h, x] of give) {
            const p = h.position;
            _u.subVectors(x.position, p).normalize();
            let best = null, far = REACH;
            for (const o of to) {
                if (o === x || Math.abs(o.position.x - p.x) > far) continue;
                _d.subVectors(o.position, p);
                const d = _d.length();
                if (d >= far || _d.dot(_u) > LINE * d || linked(o, x)) continue;
                best = o; far = d;
            }
            if (!best) continue;
            const l = this._links.get(h.id), goal = 0.4 + 0.55 * Math.min(1, (REACH - far) / 65);
            if (l?.to === best) l.goal = goal;
            else this._links.set(h.id, { h, to: best, goal, now: 0 });
        }
    }
}

/** ¿Son vecinos en la misma molécula? (N–O del nitrato, por ejemplo) */
function linked(a, b) {
    for (const k of a.bonds) if (k.type !== 'vdw' && (k.atomA === b || k.atomB === b)) return true;
    return false;
}
