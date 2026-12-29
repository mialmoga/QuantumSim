/**
 * BondCloudView.js — Muestra los orbitales de enlace de una molécula
 *
 * Mientras está abierto: oculta esferas y cuellos, marca los núcleos con un
 * punto de su color y dibuja la nube de cada enlace. La ficha de abajo permite
 * cambiar enlazante ↔ antienlazante y cerrar.
 *
 * Uso (app.js):
 *   const clouds = new BondCloudView({ scene, world, pool });
 *   clouds.open(atoms);   clouds.tick(elapsed);   clouds.close();
 */

import * as THREE from 'three';
import { bondOrbitals, piCount } from './MolecularOrbital.js';
import { OrbitalCache }          from './OrbitalCache.js';
import { atomColor }             from './palette.js';
import { PULSE }                 from './shaders.js';
import { t }                     from '../data/i18n.js';

const BUDGET  = { standard: 15_000, high: 30_000, ultra: 60_000 };   // puntos en total
const MAX_PTS = 5000;                                                // por orbital

const VERT = PULSE + /* glsl */`
    uniform float uTime, uScale, uSize;
    uniform vec3  uPlus, uMinus;
    attribute float aPhase;
    varying vec3 vCol;
    varying float vOn;
    void main() {
        vCol = mix(uMinus, uPlus, aPhase);
        vOn  = 0.35 + 0.65 * pulso(float(gl_VertexID), uTime);      // el mismo pulso que los átomos, sin apagarse del todo
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = max(1.0, uScale * uSize / -mv.z);
        gl_Position  = projectionMatrix * mv;
    }`;
const FRAG = /* glsl */`
    uniform float uAlpha;
    varying vec3 vCol;
    varying float vOn;
    void main() {
        vec2 uv = gl_PointCoord - 0.5;
        float d = dot(uv, uv);
        if (d > 0.25) discard;
        gl_FragColor = vec4(vCol, min(1.0, uAlpha * vOn) * (1.0 - smoothstep(0.08, 0.25, d)));
    }`;

// Zero-alloc por frame
const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();
const _m = new THREE.Matrix4();

export class BondCloudView {

    constructor({ scene, world, pool }) {
        this._scene = scene;
        this._world = world;
        this._pool  = pool;
        this._items = [];        // { bond, pts, dist, normal }
        this._atoms = [];
        this._anti  = false;
        this.active = false;
        this.group  = new THREE.Group();
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        this._mat = new THREE.ShaderMaterial({
            uniforms: {
                uTime:  { value: 0 },
                uScale: { value: 900 * dpr },
                uSize:  { value: 1.5 },
                uAlpha: { value: 0.55 },
                uPlus:  { value: new THREE.Color(0x35b8ff) },
                uMinus: { value: new THREE.Color(0xff7a2f) },
            },
            vertexShader: VERT, fragmentShader: FRAG,
            transparent: true, depthWrite: false, toneMapped: false,
        });
        this._dotGeo = new THREE.SphereGeometry(1, 16, 12);
        this._dots   = new Map();   // atom → Mesh
        document.addEventListener('languageChanged', () => this.active && this._renderCard());
    }

    /** @returns {boolean} false si no hay enlaces que mostrar */
    open(atoms) {
        const bonds = new Set();
        for (const a of atoms) for (const b of a.bonds)
            if (!b.isBroken() && b.type !== 'vdw') bonds.add(b);
        if (!bonds.size) return false;

        if (!this.active) this._lodWas = this._pool.enabled;
        this._clear();
        this.active = true;
        this._anti  = false;
        this._pool.enabled = false;             // los orbitales atómicos taparían la nube
        this._atoms = [...atoms];
        this._bonds = [...bonds];
        this._scene.add(this.group);

        for (const atom of this._atoms) {
            const dot = new THREE.Mesh(this._dotGeo, new THREE.MeshBasicMaterial({ color: atomColor(atom, true) }));
            dot.scale.setScalar(Math.max(6, atom.radius * 0.14));
            this.group.add(dot);
            this._dots.set(atom, dot);
        }
        this._build();
        this._renderCard();
        return true;
    }

    close() {
        if (!this.active) return;
        this._clear();
        this.active = false;
        this._scene.remove(this.group);
        this._pool.enabled = this._lodWas;
        for (const b of this._bonds) if (!b.isBroken()) b.setVisible(true);
        const cages = this._world._designMode && this._world._cageSensorsEnabled;
        for (const a of this._world.atoms.values()) {
            if (a.sphereMesh) a.sphereMesh.visible = true;
            a.setCageVisible?.(!!cages);
        }
        this._card?.remove();
        this._card = null;
    }

    setAnti(anti) {
        this._anti = anti;
        this._clearClouds();
        this._build();
        this._renderCard();
    }

    /** Llamar cada frame DESPUÉS de pool.tick() */
    tick(elapsed) {
        if (!this.active) return;
        this._mat.uniforms.uTime.value = elapsed;

        for (const [atom, dot] of this._dots) {
            const alive = this._world.atoms.has(atom.id);
            dot.visible = alive;
            if (!alive) continue;
            dot.position.copy(atom.position);
            if (atom.sphereMesh) atom.sphereMesh.visible = false;
            if (atom._cagePts)   atom._cagePts.visible   = false;
        }
        let any = false;
        for (const it of this._items) {
            const { bond, pts } = it;
            pts.visible = !bond.isBroken() && bond.isActive()
                && this._world.atoms.has(bond.atomA.id) && this._world.atoms.has(bond.atomB.id);
            if (!pts.visible) continue;
            any = true;
            bond.setVisible(false);
            this._place(it);
        }
        if (!any) this.close();                 // la molécula se rompió o se borró
    }

    // ── Privado ───────────────────────────────────────────────────────────

    _build() {
        let total = 0;
        for (const b of this._bonds) total += 1 + piCount(b);
        const n = Math.min(MAX_PTS, Math.floor((BUDGET[OrbitalCache.getResolution()] ?? 30_000) / total));

        const piDir = new Map();                // átomo → dirección de su primer π
        for (const bond of this._bonds) {
            const orbs = bondOrbitals(bond, this._anti, n);
            const nPi  = piCount(bond);
            const dir  = this._piDirection(bond, nPi, piDir);
            for (let i = 0; i <= nPi; i++) {
                const o   = orbs[Math.min(i, 1)];
                const geo = new THREE.BufferGeometry();
                geo.setAttribute('position', new THREE.BufferAttribute(o.positions, 3));
                geo.setAttribute('aPhase',   new THREE.BufferAttribute(o.phase, 1));
                const pts = new THREE.Points(geo, this._mat);
                pts.frustumCulled    = false;
                pts.matrixAutoUpdate = false;
                this.group.add(pts);
                const normal = dir.clone();
                if (i === 2) normal.cross(_z.subVectors(bond.atomB.position, bond.atomA.position).normalize());
                this._items.push({ bond, pts, normal, dist: bond.currentLength() });
            }
        }
    }

    /**
     * Hacia dónde apuntan los lóbulos π: perpendicular al plano local de la
     * molécula. Si el átomo ya tiene otro π (CO₂), el segundo va girado 90°.
     */
    _piDirection(bond, nPi, piDir) {
        const { atomA: A, atomB: B } = bond;
        const axis = new THREE.Vector3().subVectors(B.position, A.position).normalize();
        const dir  = new THREE.Vector3();
        if (nPi) {
            const prev = piDir.get(A) ?? piDir.get(B);
            if (prev) dir.crossVectors(axis, prev);
        }
        for (const [c, o] of [[A, B], [B, A]]) {
            if (dir.lengthSq() > 0.01) break;
            for (const b of c.bonds) {
                const nb = b.atomA === c ? b.atomB : b.atomA;
                if (nb === o) continue;
                dir.crossVectors(axis, _x.subVectors(nb.position, c.position).normalize());
                if (dir.lengthSq() > 0.01) break;
            }
        }
        if (dir.lengthSq() <= 0.01) dir.crossVectors(axis, Math.abs(axis.y) < 0.9 ? _x.set(0, 1, 0) : _x.set(1, 0, 0));
        dir.normalize();
        // Mismo lado en toda la molécula, para que las fases no salgan volteadas al azar
        if (dir.x + dir.y * 1.01 + dir.z * 1.02 < 0) dir.negate();
        if (nPi) { piDir.set(A, dir); piDir.set(B, dir); }
        return dir;
    }

    /** Coloca la nube entre los dos átomos; sigue la vibración estirando el eje */
    _place({ bond, pts, normal, dist }) {
        const a = bond.atomA.position, b = bond.atomB.position;
        _z.subVectors(b, a);
        const len = _z.length() || 1;
        _z.divideScalar(len);
        _y.crossVectors(_z, normal);
        if (_y.lengthSq() < 1e-4) _y.set(_z.y, -_z.x, 0.01);
        _y.normalize();
        _x.crossVectors(_y, _z);
        normal.copy(_x);                        // el plano π gira junto con la molécula
        _m.makeBasis(_x, _y, _z.multiplyScalar(len / dist));
        _m.setPosition((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
        pts.matrix.copy(_m);
        pts.matrixWorldNeedsUpdate = true;
    }

    _clearClouds() {
        for (const { pts } of this._items) { this.group.remove(pts); pts.geometry.dispose(); }
        this._items.length = 0;
    }

    _clear() {
        this._clearClouds();
        for (const dot of this._dots.values()) { this.group.remove(dot); dot.material.dispose(); }
        this._dots.clear();
        if (this.active) for (const b of this._bonds) if (!b.isBroken()) b.setVisible(true);
    }

    _renderCard() {
        if (!this._card) {
            this._card = document.createElement('div');
            this._card.id = 'mo-card';
            document.body.appendChild(this._card);
        }
        const mode = this._anti ? 'anti' : 'bonding';
        this._card.innerHTML = `
            <div class="mo-card__row">
                <button data-anti="0" aria-pressed="${!this._anti}">${t('mo.bonding')}</button>
                <button data-anti="1" aria-pressed="${this._anti}">${t('mo.anti')}</button>
                <button data-close aria-label="${t('mo.close')}">✕</button>
            </div>
            <p>${t(`mo.${mode}_hint`)}</p>
            <p class="mo-card__note"><i class="mo-plus"></i>+ <i class="mo-minus"></i>− ${t('mo.phase')} · ${t('mo.note')}</p>`;
        for (const b of this._card.querySelectorAll('[data-anti]'))
            b.addEventListener('click', () => this.setAnti(b.dataset.anti === '1'));
        this._card.querySelector('[data-close]').addEventListener('click', () => this.close());
    }
}
