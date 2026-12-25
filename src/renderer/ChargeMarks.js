/**
 * ChargeMarks.js — El + o − sobre cada ion
 *
 * Solo dibujo: lee atom.charge. Los ions con enlaces (H₃O⁺, OH⁻) se verían igual que
 * el agua sin él.
 */

import * as THREE from 'three';

const SIZE = 95;                                      // pm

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
    return new THREE.SpriteMaterial({ map, transparent: true, depthTest: false, depthWrite: false, fog: false });
}

export class ChargeMarks {

    /** @param {{scene: THREE.Scene, world: World}} ctx */
    constructor({ scene, world }) {
        this.world   = world;
        this.enabled = true;
        this.group   = new THREE.Group();
        this.group.name = 'chargeMarks';
        this._skin = { 1: badge(1, '#ff8a5c'), '-1': badge(-1, '#6cc4ff') };
        scene.add(this.group);
    }

    /** Cada cuadro */
    tick() {
        const pool = this.group.children;
        let n = 0;
        if (this.enabled) for (const a of this.world.atoms.values()) {
            if (!a.charge) continue;
            let s = pool[n];
            if (!s) { s = new THREE.Sprite(this._skin[1]); s.renderOrder = 20; s.raycast = () => {}; this.group.add(s); }
            s.material = this._skin[Math.sign(a.charge)];
            s.position.copy(a.position);
            s.position.y += a.radius * 0.75 + 40;
            s.scale.setScalar(SIZE);
            s.visible = true;
            n++;
        }
        for (let i = n; i < pool.length; i++) pool[i].visible = false;
    }
}
