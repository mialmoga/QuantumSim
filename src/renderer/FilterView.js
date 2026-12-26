/**
 * FilterView.js — El vaso de vidrio y la malla con hoyitos
 *
 * Es un dibujo sobre las paredes de la física (Filter.js), con las mismas medidas.
 */

import * as THREE from 'three';
import { SIEVE, filterOn } from '../physics/Filter.js';
import { GLASS } from './SyringeView.js';
import { label } from './CellView.js';
import { t } from '../data/i18n.js';

export class FilterView {

    constructor({ scene, world }) {
        Object.assign(this, { _scene: scene, _world: world, group: null, _size: null });
        document.addEventListener('languageChanged', () => this._drop());
    }

    tick() {
        const size = filterOn(this._world);
        if (size === this._size) return;
        this._drop();
        if (SIEVE.holes[size]) this._build(size);
        this._size = size;
    }

    _drop() {
        this._size = null;
        if (!this.group) return;
        this._scene.remove(this.group);
        this.group.traverse(o => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose(); });
        this.group = null;
    }

    _build(size) {
        const { R, floor, high, y, thick, holes } = SIEVE, g = this.group = new THREE.Group(), glass = GLASS();
        g.name = 'filter';
        const add = (geo, mat, h, flat) => { const m = new THREE.Mesh(geo, mat); m.position.y = h; if (flat) m.rotation.x = flat; g.add(m); return m; };
        for (const m of [
            add(new THREE.CylinderGeometry(R, R, high, 64, 1, true), glass, floor + high / 2),
            add(new THREE.CircleGeometry(R, 64), glass, floor, -Math.PI / 2),
            add(new THREE.TorusGeometry(R + 30, 30, 10, 64), glass, floor + high, Math.PI / 2),
        ]) m.renderOrder = 6;

        const disc = new THREE.Shape().absarc(0, 0, R - 50, 0, Math.PI * 2);
        for (const [x, z] of holes[size].at) disc.holes.push(new THREE.Path().absarc(x, -z, holes[size].p, 0, Math.PI * 2));
        add(new THREE.ExtrudeGeometry(disc, { depth: thick, bevelEnabled: false, curveSegments: 40 }),
            new THREE.MeshStandardMaterial({ color: 0xc9a56b, roughness: 0.8, metalness: 0 }), y - thick / 2, -Math.PI / 2);

        for (const [h, key, color] of [[y + 700, 'filter.stays', '#ffd9a0'], [y - 900, 'filter.passes', '#8fc8ff']]) {
            const s = label(t(key), color);
            s.position.set(R + 420, h, 0);
            g.add(s);
        }
        g.traverse(o => { o.raycast = () => {}; });
        this._scene.add(g);
    }
}
