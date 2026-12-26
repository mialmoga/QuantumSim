/**
 * SyringeView.js — El tubo de vidrio, el émbolo y los golpes del aire
 *
 * Es un dibujo sobre las paredes de la física (Syringe.js), con las mismas medidas. Cada destello
 * es una molécula que acaba de rebotar. El émbolo se agarra con el dedo.
 */

import * as THREE from 'three';
import { AIR, airOn, heightOf } from '../physics/Syringe.js';
import { shine, label } from './CellView.js';

const FLASHES = 48, FADE = 0.35;                       // s
const TOP = AIR.floor + AIR.high + 350;

/** Vidrio de un vaso; uWarm −1…1 lo tiñe de frío o de caliente */
export const GLASS = () => new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uWarm: { value: 0 } },
        vertexShader: `varying vec3 vN, vV;
            void main() { vec4 m = modelViewMatrix * vec4(position, 1.0); vN = normalMatrix * normal; vV = -m.xyz; gl_Position = projectionMatrix * m; }`,
        fragmentShader: `uniform float uWarm; varying vec3 vN, vV;
            void main() {
                vec3 n = normalize(vN), v = normalize(vV); n = dot(n, v) < 0.0 ? -n : n;
                float e = 1.0 - dot(n, v), s = pow(max(dot(n, normalize(normalize(vec3(-0.5, 0.1, 0.6)) + v)), 0.0), 120.0);
                vec3 c = mix(vec3(0.62, 0.84, 1.0), uWarm > 0.0 ? vec3(1.0, 0.6, 0.35) : vec3(0.3, 0.5, 1.0), abs(uWarm) * 0.75);
                gl_FragColor = vec4(c + s * 0.6, 0.03 + 0.5 * e * e * e + s * 0.3); }`,
});

export class SyringeView {

    constructor({ scene, world, camera, canvas }) {
        Object.assign(this, { _scene: scene, _world: world, _camera: camera, _canvas: canvas });
        this.group = null;
        this._ray = new THREE.Raycaster();
        // En window y capturando: antes que la cámara y que los toques a los átomos
        addEventListener('pointerdown', e => this._grab(e), true);
        addEventListener('pointermove', e => this._drag(e), true);
        for (const k of ['pointerup', 'pointercancel']) addEventListener(k, e => { if (e.pointerId === this._hold?.id) this._hold = null; }, true);
    }

    tick(dt) {
        const air = airOn(this._world);
        if (!air) { if (this.group) this._drop(); return; }
        if (!this.group) this._build();
        this._plunger.position.y = AIR.floor + air.h;
        const [lo, hi] = AIR.range, warm = (air.T - AIR.start) / (air.T > AIR.start ? hi - AIR.start : AIR.start - lo);
        this._glass.uniforms.uWarm.value = warm;
        this._knocks(dt, air.h);
    }

    _drop() {
        this._scene.remove(this.group);
        this.group.traverse(o => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose(); });
        this.group = this._hold = null;
    }

    _build() {
        const g = this.group = new THREE.Group();
        g.name = 'syringe';
        this._glass = GLASS();
        const glass = (geo, y) => { const m = new THREE.Mesh(geo, this._glass); m.position.y = y; m.renderOrder = 6; g.add(m); return m; };
        glass(new THREE.CylinderGeometry(AIR.R, AIR.R, TOP - AIR.floor, 64, 1, true), (TOP + AIR.floor) / 2);
        glass(new THREE.CircleGeometry(AIR.R, 64), AIR.floor).rotation.x = -Math.PI / 2;
        glass(new THREE.TorusGeometry(AIR.R + 35, 35, 10, 64), TOP).rotation.x = Math.PI / 2;

        // Rayas: cuánto espacio libre queda si el émbolo está ahí
        for (const share of [0.25, 0.5, 0.75, 1]) {
            const y = AIR.floor + heightOf(share), pts = [];
            for (let i = 0; i <= 16; i++) { const a = 0.15 + i / 16 * 0.75; pts.push(new THREE.Vector3(Math.cos(a) * AIR.R, y, Math.sin(a) * AIR.R)); }
            g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xbfe4ff, transparent: true, opacity: 0.7 })));
            const s = label(`${share * 100}%`, '#bfe4ff');
            s.position.set(AIR.R + 340, y, 0);
            s.scale.multiplyScalar(1.25);
            g.add(s);
        }

        const p = this._plunger = new THREE.Group(), part = (geo, y, color, metalness, roughness) => {
            const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, metalness, roughness }));
            m.position.y = y;
            p.add(m);
            return m;
        };
        part(new THREE.CylinderGeometry(AIR.R - 70, AIR.R - 70, 230, 64), 116, 0x35404f, 0.1, 0.65);
        part(new THREE.CylinderGeometry(150, 150, 800, 24), 630, 0xc8d4e0, 0.2, 0.4);
        part(new THREE.CylinderGeometry(800, 800, 140, 48), 1100, 0xff9933, 0.05, 0.45);
        // Agarradera invisible, del tamaño de un dedo
        this._handle = new THREE.Mesh(new THREE.CylinderGeometry(AIR.R, AIR.R, 1300, 16), new THREE.MeshBasicMaterial({ visible: false }));
        this._handle.position.y = 650;
        p.add(this._handle);
        g.add(p);

        this._flashes = Array.from({ length: FLASHES }, () => {
            const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this._map ??= shine(), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false, opacity: 0 }));
            s.visible = false;
            g.add(s);
            return s;
        });
        this._map = null;                              // lo borra _drop
        this._next = 0;
        this._was = new Map();
        g.traverse(o => { if (o !== this._handle) o.raycast = () => {}; });
        this._scene.add(g);
    }

    /** Un rebote: la molécula iba hacia una pared cercana y ahora se aleja */
    _knocks(dt, h) {
        for (const s of this._flashes) if (s.visible) {
            s.material.opacity -= dt / FADE;
            s.scale.setScalar(420 + 420 * (1 - s.material.opacity));
            s.visible = s.material.opacity > 0;
        }
        const top = AIR.floor + h, seen = new Set();
        for (const b of this._world.bonds.values()) {
            const p = b.atomA.position, q = b.atomB.position, x = (p.x + q.x) / 2, y = (p.y + q.y) / 2, z = (p.z + q.z) / 2;
            const r = Math.hypot(x, z) || 1, was = this._was.get(b.id), side = AIR.R - r, up = top - y, down = y - AIR.floor;
            seen.add(b.id);
            const now = { x, y, z, r, dr: 0, dy: 0 };
            if (was && Math.hypot(x - was.x, y - was.y, z - was.z) < 600) {
                now.dr = r - was.r; now.dy = y - was.y;
                if (!now.dr && !now.dy) { now.dr = was.dr; now.dy = was.dy; }          // en pausa
                if (side < 400 && was.dr > 0 && now.dr < 0)      this._flash(x / r * AIR.R, y, z / r * AIR.R);
                else if (up < 400 && was.dy > 0 && now.dy < 0)   this._flash(x, top - 10, z);
                else if (down < 400 && was.dy < 0 && now.dy > 0) this._flash(x, AIR.floor + 10, z);
            }
            this._was.set(b.id, now);
        }
        for (const id of this._was.keys()) if (!seen.has(id)) this._was.delete(id);
    }

    _flash(x, y, z) {
        const s = this._flashes[this._next++ % FLASHES];
        s.position.set(x, y, z);
        s.material.opacity = 0.9;
        s.visible = true;
    }

    // ── El dedo ───────────────────────────────────────────────────────────

    _grab(e) {
        if (!this.group || this._world.mirror || e.target !== this._canvas || !e.isPrimary || e.button) return;
        const r = this._canvas.getBoundingClientRect();
        this._ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), this._camera);
        const hit = this._ray.intersectObject(this._handle)[0];
        if (!hit) return;
        e.stopImmediatePropagation();
        // Cuántos pm sube el émbolo por pixel, a esa distancia
        const pm = 2 * hit.distance * Math.tan(this._camera.fov * Math.PI / 360) / r.height;
        this._hold = { id: e.pointerId, y: e.clientY, h: this._world.params.airNow, pm };
        if (document.body.dataset.mode !== 'sim') document.getElementById('modeSim')?.click();      // en pausa no hay quien empuje
    }

    _drag(e) {
        const o = this._hold;
        if (!o || e.pointerId !== o.id) return;
        e.stopImmediatePropagation();
        this._world.params.airTo = Math.max(AIR.low, Math.min(AIR.high, o.h + (o.y - e.clientY) * o.pm));
    }
}
