/**
 * JarsView.js — Los dos frascos y sus tapas
 *
 * Es un dibujo sobre las paredes de la física (Jars.js), con las mismas medidas. También saca de
 * la escena a las moléculas que ya se fueron del frasco abierto.
 */

import * as THREE from 'three';
import { JARS, jarsOn, escaped } from '../physics/Jars.js';
import { GLASS } from './SyringeView.js';
import { label } from './CellView.js';
import { t } from '../data/i18n.js';

export class JarsView {

    /** @param {(atom) => void} remove quita un átomo del mundo y de lo que esté seleccionado */
    constructor({ scene, world, remove }) {
        Object.assign(this, { _scene: scene, _world: world, _remove: remove, group: null });
        document.addEventListener('languageChanged', () => this._drop());
    }

    tick(dt) {
        const now = jarsOn(this._world);
        if (!now) { this._drop(); return; }
        if (!this.group) this._build();
        const [lo, hi] = JARS.range;
        this._glass.uniforms.uWarm.value = Math.max(0, (now.T - lo) / (hi - lo)) * 0.8;
        for (const [s, on] of [now.left, now.right].entries()) {
            const j = this._jars[s], y = on ? JARS.floor + JARS.high : JARS.floor + JARS.high + 420;
            j.lid.position.y += (y - j.lid.position.y) * Math.min(1, dt * 9);
            j.lid.visible = on || j.lid.position.y < y - 15;
            j.closed.visible = on; j.open.visible = !on;
        }
        if (!this._world.mirror) for (const a of escaped(this._world)) this._remove(a);
    }

    _drop() {
        if (!this.group) return;
        this._scene.remove(this.group);
        this.group.traverse(o => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose(); });
        this.group = null;
    }

    _build() {
        const { x, R, floor, high } = JARS, g = this.group = new THREE.Group();
        g.name = 'jars';
        this._glass = GLASS();
        this._jars = [-1, 1].map(s => {
            const add = (geo, mat, y, flat = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(s * x, y, 0); m.rotation.x = flat; g.add(m); return m; };
            for (const m of [
                add(new THREE.CylinderGeometry(R, R, high, 56, 1, true), this._glass, floor + high / 2),
                add(new THREE.CircleGeometry(R, 56), this._glass, floor, -Math.PI / 2),
                add(new THREE.TorusGeometry(R + 25, 25, 10, 56), this._glass, floor + high - 30, Math.PI / 2),
            ]) m.renderOrder = 6;
            const lid = new THREE.Group();
            for (const [r, h, y] of [[R + 60, 150, 75], [130, 110, 205]]) {
                const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 48), new THREE.MeshStandardMaterial({ color: 0xff9933, roughness: 0.45, metalness: 0.05 }));
                m.position.y = y;
                lid.add(m);
            }
            lid.position.set(s * x, floor + high, 0);
            g.add(lid);
            const sign = (key, color) => { const l = label(t(key), color); l.position.set(s * x, floor + high - 330, 0); g.add(l); return l; };
            return { lid, open: sign('jars.open', '#8fc8ff'), closed: sign('jars.closed', '#ffd9a0') };
        });
        g.traverse(o => { o.raycast = () => {}; });
        this._scene.add(g);
    }
}
