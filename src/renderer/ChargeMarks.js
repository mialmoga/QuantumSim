/**
 * ChargeMarks.js — El + o − sobre cada ion
 *
 * Solo dibujo: lee atom.charge. Los ions con enlaces (H₃O⁺, OH⁻) se verían igual que
 * el agua sin él. Corriendo funciona como aviso: sale cuando un átomo gana o pierde carga
 * y se apaga solo. En pausa salen todos. De muy cerca se desvanece.
 */

import * as THREE from 'three';

const SIZE = 95;                                      // pm
const STAY = 3, FADE = 0.7;                           // s
const CLOSE = 380, CLEAR = 620;                       // pm a la cámara: invisible · entero
const KEY = 'qsim_marks';

function badge(sign, color) {
    const c = document.createElement('canvas'), g = c.getContext('2d');
    c.width = c.height = 64;
    g.beginPath(); g.arc(32, 32, 27, 0, 7);
    g.fillStyle = 'rgba(8,10,20,0.78)'; g.fill();
    g.lineWidth = 4; g.strokeStyle = g.fillStyle = color; g.stroke();
    g.fillRect(18, 29, 28, 6);
    if (sign > 0) g.fillRect(29, 18, 6, 28);
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    return map;
}

export class ChargeMarks {

    /** @param {{scene: THREE.Scene, world: World, camera: THREE.Camera}} ctx */
    constructor({ scene, world, camera }) {
        this.world   = world;
        this._camera = camera;
        const saved  = localStorage.getItem(KEY);
        this.mode    = ['change', 'always', 'never'].includes(saved) ? saved : 'change';
        this.group   = new THREE.Group();
        this.group.name = 'chargeMarks';
        this._skin = { 1: badge(1, '#ff8a5c'), '-1': badge(-1, '#6cc4ff') };
        this._seen = new Map();                       // átomo → { q, left, a }
        this._ran  = false;
        scene.add(this.group);
    }

    /** @param {'change'|'always'|'never'} mode */
    setMode(mode) { this.mode = mode; localStorage.setItem(KEY, mode); }

    /**
     * Cada cuadro
     * @param {number} dt — s
     * @param {boolean} running — en un salón, si la clase corre
     */
    tick(dt, running) {
        const pool = this.group.children, started = running && !this._ran;
        this._ran = running;
        let n = 0;
        for (const a of this._seen.keys()) if (!a.charge || !this.world.atoms.has(a.id)) this._seen.delete(a);
        for (const a of this.world.atoms.values()) {
            if (!a.charge) continue;
            let m = this._seen.get(a);
            if (!m) this._seen.set(a, m = { q: a.charge, left: STAY, a: 0 });
            if (m.q !== a.charge || started) { m.q = a.charge; m.left = STAY; }
            if (running) m.left = Math.max(0, m.left - dt);
            const on = a.selected || this.mode === 'always' || (this.mode === 'change' && (!running || m.left > 0));
            m.a = on ? Math.min(1, m.a + dt / 0.2) : Math.max(0, m.a - dt / FADE);
            const d = a.position.distanceTo(this._camera.position);
            const near = a.selected ? 1 : Math.max(0, Math.min(1, (d - CLOSE) / (CLEAR - CLOSE)));
            if (m.a * near < 0.01) continue;
            let s = pool[n];
            if (!s) {
                s = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false, depthWrite: false, fog: false, map: this._skin[1] }));
                s.renderOrder = 20; s.raycast = () => {};
                this.group.add(s);
            }
            s.material.map = this._skin[Math.sign(a.charge)];
            s.material.opacity = m.a * near;
            s.position.copy(a.position);
            s.position.y += a.radius * 0.75 + 40;
            s.scale.setScalar(SIZE);
            s.visible = true;
            n++;
        }
        for (let i = n; i < pool.length; i++) pool[i].visible = false;
    }
}
