/**
 * HandView.js — Una mano dentro de la escena
 *
 * No es video: son 21 puntos en coordenadas del mundo (pm), así que se ve desde cualquier
 * ángulo y del tamaño correcto junto a los átomos. Si agarra uno, lo rodea un halo.
 */

import * as THREE from 'three';

export const HAND_BONES = [
    [0,1],[1,2],[2,3],[3,4],  [0,5],[5,6],[6,7],[7,8],  [0,9],[9,10],[10,11],[11,12],
    [0,13],[13,14],[14,15],[15,16],  [0,17],[17,18],[18,19],[19,20],  [5,9],[9,13],[13,17],
];
const TIPS = new Set([4, 8, 12, 16, 20]);
const UP = new THREE.Vector3(0, 1, 0);
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _d = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _m = new THREE.Matrix4();

export class HandView {

    constructor(scene, color = 0x9fd8ff) {
        this._scene = scene;
        this._now   = new Float32Array(63);
        this._goal  = new Float32Array(63);
        this._fade  = 0;
        this._on    = false;
        this._atom  = null;
        const mat = o => new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, ...o });
        this._bones  = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 8, 1, true), mat(), HAND_BONES.length);
        this._joints = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 12, 8), mat(), 21);
        this._halo   = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), mat({ color: 0x7ee2a8, wireframe: true }));
        this._group  = new THREE.Group();
        this._group.add(this._bones, this._joints, this._halo);
        this._group.visible = false;
        this._group.traverse(o => { o.frustumCulled = false; o.renderOrder = 20; });
        scene.add(this._group);
    }

    /** @param {ArrayLike<number>|null} points — 63 números; null: la mano se fue */
    set(points, atom = null) {
        this._atom = atom;
        if (!points) { this._on = false; return; }
        this._goal.set(points);
        if (!this._on && this._fade < 0.05) this._now.set(points);      // aparece en su lugar, no llega volando
        this._on = true;
    }

    tick(dt) {
        this._fade += ((this._on ? 1 : 0) - this._fade) * Math.min(1, dt * 8);
        this._group.visible = this._fade > 0.02;
        if (!this._group.visible) return;
        const k = 1 - Math.exp(-dt * 16), p = this._now;
        for (let i = 0; i < 63; i++) p[i] += (this._goal[i] - p[i]) * k;

        // Grosor según el tamaño de la palma
        const size = Math.max(20, _a.fromArray(p, 0).distanceTo(_b.fromArray(p, 27)));
        HAND_BONES.forEach(([i, j], n) => {
            _a.fromArray(p, i * 3); _b.fromArray(p, j * 3); _d.subVectors(_b, _a);
            const len = _d.length() || 1;
            _q.setFromUnitVectors(UP, _d.divideScalar(len));
            this._bones.setMatrixAt(n, _m.compose(_a.lerp(_b, 0.5), _q, _s.set(size * 0.022, len, size * 0.022)));
        });
        for (let i = 0; i < 21; i++) {
            const r = size * (TIPS.has(i) ? 0.055 : 0.036);
            this._joints.setMatrixAt(i, _m.compose(_a.fromArray(p, i * 3), _q.identity(), _s.set(r, r, r)));
        }
        this._bones.instanceMatrix.needsUpdate = this._joints.instanceMatrix.needsUpdate = true;
        this._bones.material.opacity  = 0.35 * this._fade;
        this._joints.material.opacity = 0.75 * this._fade;
        this._halo.visible = !!this._atom;
        if (this._atom) {
            this._halo.position.copy(this._atom.position);
            this._halo.scale.setScalar(this._atom.radius * 1.3);
            this._halo.rotation.y += dt;
            this._halo.material.opacity = 0.16 * this._fade;
        }
    }

    dispose() {
        this._scene.remove(this._group);
        for (const o of this._group.children) { o.geometry.dispose(); o.material.dispose(); o.dispose?.(); }
    }
}
