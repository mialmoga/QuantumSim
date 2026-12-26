/**
 * CellView.js — Lo que no son átomos en la pila: el muro entre los vasos, el tubo del puente,
 * el cable, el foquito y los letreros
 *
 * Es un dibujo: el cable de verdad está hecho de átomos de cobre y es millones de veces más largo.
 * El foco prende cuando pasa un electrón por él. Se reconoce por los dos metales, así que un
 * alumno en el salón ve lo mismo.
 */

import * as THREE from 'three';
import { CELL, bridgeAt } from '../physics/Cell.js';
import { t } from '../data/i18n.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const GLASS = side => new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side,
    uniforms: { uTint: { value: new THREE.Color(0x9fd8ff) }, uGlow: { value: 0 } },
    vertexShader: `varying vec3 vN, vV; void main() { vec4 m = modelViewMatrix * vec4(position, 1.0); vN = normalMatrix * normal; vV = -m.xyz; gl_Position = projectionMatrix * m; }`,
    fragmentShader: `uniform vec3 uTint; uniform float uGlow; varying vec3 vN, vV;
        void main() { vec3 n = normalize(vN), v = normalize(vV); float e = 1.0 - abs(dot(n, v));
        float s = pow(max(dot(n, normalize(vec3(-0.45, 0.75, 0.55) + v)), 0.0), 60.0);
        gl_FragColor = vec4(mix(uTint, vec3(1.0, 0.86, 0.45), uGlow) + s, 0.05 + 0.4 * e * e + s * 0.6 + uGlow * 0.55); }`,
});

export class CellView {

    constructor({ scene, world }) {
        Object.assign(this, { _scene: scene, _world: world, _frame: 0, _light: 0, _due: [] });
        this.group = null;
        document.addEventListener('languageChanged', () => this._drop());
    }

    /** Camino de un electrón: por el cable si va de un vaso al otro. Un punto cada 3 números */
    route(p) {
        if (!this.group || p.length !== 6 || p[0] * p[3] > 0) return p;
        const a = V(...p), b = V(p[3], p[4], p[5]);
        this._due.push(1.25);                                  // cuando va a la mitad, está en el foco
        return [a, ...this._wire.getPoints(60), b].flatMap(q => q.toArray());
    }

    tick(dt, bridge) {
        if (this._frame++ % 20 === 0) {
            const has = { Zn: 0, Cu: 0 };
            for (const a of this._world.atoms.values()) if (a.frozen && !a.charge && !a.bonds.size && a.symbol in has) has[a.symbol]++;
            const on = has.Zn > 1 && has.Cu > 1;
            if (on && !this.group) this._build(); else if (!on && this.group) this._drop();
        }
        if (!this.group) { this._due.length = 0; return; }
        this._due = this._due.map(s => s - dt).filter(s => { if (s > 0) return true; this._light = 1; return false; });
        this._light = Math.max(0, this._light - dt / 1.6);
        const glow = Math.min(1, this._light * 1.8);
        this._bulb.material.uniforms.uGlow.value = glow;
        this._halo.material.opacity = glow * 0.85;
        this._coil.material.color.setRGB(0.35 + glow * 1.6, 0.25 + glow * 1.15, 0.18 + glow * 0.5);
        this._tube.position.y += ((bridge ? 0 : CELL.lift) - this._tube.position.y) * Math.min(1, dt * 8);
    }

    _drop() {
        if (!this.group) return;
        this._scene.remove(this.group);
        this.group.traverse(o => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose(); });
        this.group = null;
    }

    _build() {
        const g = this.group = new THREE.Group(), floor = this._world.params.floorY, top = floor + CELL.height, high = top + 1020;
        g.name = 'cell';
        // Muro entre los dos vasos
        const wall = new THREE.BoxGeometry(CELL.split * 2, CELL.height, CELL.depth * 2);
        const pane = new THREE.Mesh(wall, new THREE.MeshBasicMaterial({ color: 0x4fc3f7, transparent: true, opacity: 0.07, depthWrite: false, side: THREE.DoubleSide }));
        const rim  = new THREE.LineSegments(new THREE.EdgesGeometry(wall), new THREE.LineBasicMaterial({ color: 0x4fc3f7, transparent: true, opacity: 0.45 }));
        pane.position.y = rim.position.y = floor + CELL.height / 2;
        // Puente
        const curve = new THREE.CatmullRomCurve3(Array.from({ length: 41 }, (_, k) => V(...bridgeAt(k / 40, floor), 0)));
        this._tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 64, 330, 24, false), GLASS(THREE.DoubleSide));
        this._tube.scale.z = 1.05;
        // Cable: sale de cada metal por atrás, sube y se juntan en el foco
        const half = s => [V(s * CELL.cx, floor + 420, -CELL.depth + 120), V(s * (CELL.cx + 60), floor + 640, -CELL.depth - 60), V(s * (CELL.half + 60), top - 300, -CELL.depth - 60), V(s * (CELL.half + 40), high - 260, -CELL.depth + 60), V(s * 620, high, -60)];
        this._wire = new THREE.CatmullRomCurve3([...half(-1), V(-110, high, 0), V(0, high + 60, 0), V(110, high, 0), ...half(1).reverse()], false, 'centripetal');
        const cable = new THREE.Mesh(new THREE.TubeGeometry(this._wire, 160, 17, 8, false), new THREE.MeshBasicMaterial({ color: 0xa8693f }));
        // Foco
        this._bulb = new THREE.Mesh(new THREE.SphereGeometry(165, 28, 20), GLASS(THREE.FrontSide));
        this._bulb.position.set(0, high + 70, 0);
        this._coil = new THREE.Mesh(new THREE.TorusGeometry(48, 9, 8, 24), new THREE.MeshBasicMaterial({ color: 0x554433 }));
        this._coil.position.copy(this._bulb.position);
        this._halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: shine(), blending: THREE.AdditiveBlending, transparent: true, opacity: 0, depthWrite: false, fog: false }));
        this._halo.position.copy(this._bulb.position);
        this._halo.scale.setScalar(1100);
        g.add(pane, rim, this._tube, cable, this._coil, this._bulb, this._halo);
        for (const [s, key, color] of [[-1, 'rx.anode', '#a9c4e8'], [1, 'rx.cathode', '#f0a070']]) {
            const sign = label(t(key), color);
            sign.position.set(s * CELL.cx, floor - 150, CELL.depth);
            g.add(sign);
        }
        g.traverse(o => { o.raycast = () => {}; });
        this._scene.add(g);
        this._tube.position.y = this._world.params.bridge ? 0 : CELL.lift;
    }
}

/** Resplandor redondo. Colores: centro y orilla */
export function shine([core, edge] = ['255,225,150', '255,170,60']) {
    const c = document.createElement('canvas'), g = c.getContext('2d');
    c.width = c.height = 128;
    const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    r.addColorStop(0, `rgba(${core},0.9)`); r.addColorStop(0.25, `rgba(${edge},0.4)`); r.addColorStop(1, `rgba(${edge},0)`);
    g.fillStyle = r; g.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
}

export function label(text, color) {
    const c = document.createElement('canvas'), g = c.getContext('2d');
    c.width = 512; c.height = 96;
    g.font = '600 52px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = color; g.fillText(text, 256, 48, 500);
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, depthTest: false, fog: false }));
    s.scale.set(1000, 187, 1);
    return s;
}
