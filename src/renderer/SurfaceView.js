/**
 * SurfaceView.js — LOD lejano: cada molécula como una sola superficie lisa
 *
 *   cerca  → puntos y orbitales, como siempre
 *   lejos  → superficie (y se dejan de dibujar sus puntos: también es más ligero)
 *
 * La malla se calcula una vez por tipo de molécula y se comparte. Cada frame
 * solo se busca la rotación de la molécula; los átomos que vibran jalan su parte
 * de la superficie. Se rehace si cambian los enlaces o se deforma demasiado.
 *
 * Fuera: cristales, moléculas congeladas, metales y sales, y más de 64 átomos.
 */

import * as THREE from 'three';
import { bakeSurface } from './MolecularSurface.js';

const NEAR      = 650;   // wu al átomo más cercano: aquí empieza a aparecer
const FAR       = 900;   // aquí ya es solo superficie
const MAX_ATOMS = 64;
const MAX_WARP  = 45;    // pm de deformación antes de recalcular la malla
const KEY       = 'qsim_surface';

const VERT = /* glsl */`
    #define N_ATOMS ${MAX_ATOMS}
    uniform mat3 uRot;
    uniform vec3 uCenter;
    uniform vec3 uShift[N_ATOMS];
    attribute vec3 aColor, aIdx, aW;
    varying vec3 vN, vC, vV;
    void main() {
        vec3 p = uRot * position + uCenter
               + aW.x * uShift[int(aIdx.x)] + aW.y * uShift[int(aIdx.y)] + aW.z * uShift[int(aIdx.z)];
        vec4 mv = viewMatrix * vec4(p, 1.0);
        vN = mat3(viewMatrix) * (uRot * normal);
        vV = -mv.xyz;
        vC = aColor;
        gl_Position = projectionMatrix * mv;
    }`;

// Luz de estudio fija a la cámara. La transición es por puntos descartados
// (no transparencia): sin problemas de orden y barata.
const FRAG = /* glsl */`
    uniform float uFade;
    varying vec3 vN, vC, vV;
    void main() {
        float dither = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
        if (dither >= uFade) discard;
        vec3 n = normalize(vN), v = normalize(vV);
        vec3 l = normalize(vec3(-0.45, 0.75, 0.55));
        float dif  = 0.5 + 0.5 * dot(n, l);
        float spec = pow(max(dot(n, normalize(l + v)), 0.0), 48.0);
        float rim  = pow(1.0 - max(dot(n, v), 0.0), 3.0);
        vec3 col = vC * (0.16 + 0.62 * dif * dif)
                 + vec3(0.30) * spec
                 + mix(vC, vec3(0.45, 0.65, 1.0), 0.6) * rim * 0.35;
        gl_FragColor = vec4(col, 1.0);
    }`;

// Zero-alloc por frame
const _c = new THREE.Vector3(), _v = new THREE.Vector3(), _w = new THREE.Vector3();
const _q = new THREE.Quaternion(), _m = new THREE.Matrix4();
const _col = new THREE.Color();
const _r0 = new THREE.Vector3(), _r1 = new THREE.Vector3(), _r2 = new THREE.Vector3();
const _cov = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];

export class SurfaceView {

    constructor({ scene, world, camera }) {
        this._scene   = scene;
        this._world   = world;
        this._camera  = camera;
        this._mols    = [];
        this._byAtom  = new Map();    // atom.id → molécula
        this._cache   = new Map();    // tipo de molécula → { geo, rest }
        this._sig     = '';
        this._frame   = 0;
        this.enabled  = localStorage.getItem(KEY) !== '0';
    }

    setEnabled(on) {
        this.enabled = on;
        localStorage.setItem(KEY, on ? '1' : '0');
        if (!on) this._dropAll();
    }

    /** ¿El átomo está cubierto por completo por su superficie? */
    covers(atom) { return (this._byAtom.get(atom.id)?.fade ?? 0) >= 1; }

    /**
     * Cada frame, DESPUÉS de pool.tick().
     * @param {boolean} hold — true mientras otra vista usa las moléculas (orbital ⚛)
     */
    tick(dt, hold) {
        if (!this.enabled) return;
        if (hold) { if (this._mols.length) this._dropAll(); return; }
        if (this._frame++ % 10 === 0) this._refresh();

        let baked = false;
        for (const mol of this._mols) {
            let near = Infinity;
            for (const a of mol.atoms) near = Math.min(near, a.position.distanceTo(this._camera.position));
            const goal = near > (mol.on ? (NEAR + FAR) / 2 - 40 : (NEAR + FAR) / 2 + 40) ? 1 : 0;
            mol.on = goal === 1;
            if (goal && !mol.mesh) {
                if (baked) continue;                       // una malla nueva por frame
                baked = this._attach(mol);
            }
            mol.fade = goal ? Math.min(1, mol.fade + dt * 2.5) : Math.max(0, mol.fade - dt * 2.5);
            if (mol.mesh) {
                mol.mesh.visible = mol.fade > 0;
                mol.mesh.material.uniforms.uFade.value = mol.fade;
                if (mol.fade > 0 && this._pose(mol, 2) > MAX_WARP && !baked) { this._rebake(mol); baked = true; }
            }
            this._showAtoms(mol);
        }
    }

    // ── Moléculas presentes ───────────────────────────────────────────────

    _refresh() {
        let sig = this._world.atoms.size + '|';
        let sum = 0, n = 0;
        for (const b of this._world.bonds.values()) if (b.isActive()) { sum += (b.id + 1) * 31 % 9973; n++; }
        let ids = 0, frozen = 0;
        for (const a of this._world.atoms.values()) { ids += a.id; if (a.frozen) frozen++; }
        sig += `${ids}|${frozen}|${n}|${sum}`;
        if (sig === this._sig) return;
        this._sig = sig;

        const old  = new Map(this._mols.map(m => [m.key + '#' + m.atoms[0].id, m]));
        const seen = new Set();
        this._mols = [];
        this._byAtom.clear();
        for (const start of this._world.atoms.values()) {
            if (seen.has(start.id)) continue;
            const atoms = [start], bonds = new Set();
            let ok = true;
            seen.add(start.id);
            for (let i = 0; i < atoms.length; i++) for (const b of atoms[i].bonds) {
                if (b.type === 'vdw' || !b.isActive()) continue;
                if (b.type !== 'covalent') ok = false;
                bonds.add(b);
                const o = b.atomA === atoms[i] ? b.atomB : b.atomA;
                if (!seen.has(o.id)) { seen.add(o.id); atoms.push(o); }
            }
            if (!ok || atoms.length < 2 || atoms.length > MAX_ATOMS
                || atoms.some(a => !a.sphereMesh) || atoms.every(a => a.frozen)) continue;

            atoms.sort((a, b) => a.id - b.id);
            const at  = new Map(atoms.map((a, i) => [a, i]));
            const key = atoms.map(a => a.symbol).join('') + ':'
                + [...bonds].map(b => [at.get(b.atomA), at.get(b.atomB)].sort((x, y) => x - y).join('-')).sort().join(',');
            const id  = key + '#' + atoms[0].id;
            const mol = old.get(id) ?? { key, atoms, bonds: [], mesh: null, fade: 0, on: false, quat: new THREE.Quaternion() };
            old.delete(id);
            mol.bonds = [...bonds];
            this._mols.push(mol);
            for (const a of atoms) this._byAtom.set(a.id, mol);
        }
        for (const m of old.values()) this._drop(m);
    }

    // ── Malla ─────────────────────────────────────────────────────────────

    _bake(mol) {
        this._center(mol.atoms);
        const rest = mol.atoms.map(a => a.position.clone().sub(_c));
        const s = bakeSurface(mol.atoms.map((a, i) => {
            _col.set(parseInt((a.meta?.cpk_color ?? '0xcccccc').replace('0x', ''), 16));
            return { x: rest[i].x, y: rest[i].y, z: rest[i].z,
                r: a.elementData?.atomic_structure?.vanderwaals_radius_pm ?? a.radius * 1.7,
                color: [_col.r, _col.g, _col.b] };
        }));
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(s.positions, 3));
        geo.setAttribute('normal',   new THREE.BufferAttribute(s.normals, 3));
        geo.setAttribute('aColor',   new THREE.BufferAttribute(s.colors, 3));
        geo.setAttribute('aIdx',     new THREE.BufferAttribute(s.skinIdx, 3));
        geo.setAttribute('aW',       new THREE.BufferAttribute(s.skinW, 3));
        geo.setIndex(new THREE.BufferAttribute(s.index, 1));
        return { geo, rest };
    }

    /** @returns {boolean} true si hubo que calcular la malla */
    _attach(mol) {
        let shape = this._cache.get(mol.key), fresh = false;
        if (!shape) { this._cache.set(mol.key, shape = this._bake(mol)); fresh = true; }
        const mat = new THREE.ShaderMaterial({
            uniforms: {
                uFade:   { value: 0 },
                uRot:    { value: new THREE.Matrix3() },
                uCenter: { value: new THREE.Vector3() },
                uShift:  { value: Array.from({ length: MAX_ATOMS }, () => new THREE.Vector3()) },
            },
            vertexShader: VERT, fragmentShader: FRAG,
        });
        mol.shape = shape;
        mol.mesh  = new THREE.Mesh(shape.geo, mat);
        mol.mesh.frustumCulled = false;
        this._scene.add(mol.mesh);
        // Primera orientación: probar 4 arranques y quedarse con el mejor
        let best = Infinity;
        const keep = new THREE.Quaternion();
        for (const start of [[0, 0, 0, 1], [1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0]]) {
            mol.quat.set(...start);
            const warp = this._pose(mol, 40);
            if (warp < best) { best = warp; keep.copy(mol.quat); }
            if (best < 5) break;
        }
        mol.quat.copy(keep);
        return fresh;
    }

    _rebake(mol) {
        if (mol.own) mol.shape.geo.dispose();
        mol.shape = this._bake(mol);
        mol.own   = true;                    // malla propia, no la compartida
        mol.mesh.geometry = mol.shape.geo;
        mol.quat.identity();
        this._pose(mol, 1);
    }

    _center(atoms) {
        _c.set(0, 0, 0);
        for (const a of atoms) _c.add(a.position);
        _c.divideScalar(atoms.length);
    }

    /**
     * Rotación que mejor lleva la forma guardada a los átomos de ahora
     * (Müller et al. 2016, parte de la del frame anterior). Lo que sobra es
     * vibración y se pasa por átomo.
     * @returns {number} mayor desplazamiento, pm
     */
    _pose(mol, iterations) {
        const { atoms, shape: { rest }, quat, mesh } = mol;
        this._center(atoms);
        for (const v of _cov) v.set(0, 0, 0);
        for (let i = 0; i < atoms.length; i++) {
            _v.subVectors(atoms[i].position, _c);
            _cov[0].addScaledVector(_v, rest[i].x);
            _cov[1].addScaledVector(_v, rest[i].y);
            _cov[2].addScaledVector(_v, rest[i].z);
        }
        for (let it = 0; it < iterations; it++) {
            _m.makeRotationFromQuaternion(quat).extractBasis(_r0, _r1, _r2);
            _w.crossVectors(_r0, _cov[0]);
            _w.add(_v.crossVectors(_r1, _cov[1])).add(_v.crossVectors(_r2, _cov[2]));
            _w.divideScalar(Math.abs(_r0.dot(_cov[0]) + _r1.dot(_cov[1]) + _r2.dot(_cov[2])) + 1e-6);
            const ang = _w.length();
            if (ang < 1e-6) break;
            quat.premultiply(_q.setFromAxisAngle(_w.divideScalar(ang), ang)).normalize();
        }
        const u = mesh.material.uniforms;
        _m.makeRotationFromQuaternion(quat);
        u.uRot.value.setFromMatrix4(_m);
        u.uCenter.value.copy(_c);
        let max = 0;
        for (let i = 0; i < atoms.length; i++) {
            const s = u.uShift.value[i].copy(rest[i]).applyQuaternion(quat);
            s.subVectors(_v.subVectors(atoms[i].position, _c), s);
            max = Math.max(max, s.length());
        }
        return max;
    }

    // ── Átomos y enlaces debajo de la superficie ──────────────────────────

    _showAtoms(mol) {
        const f = mol.fade;
        if (f === 0 && !mol.touched) return;
        mol.touched = f > 0;
        for (const a of mol.atoms) {
            const u = a.sphereMesh?.material?.uniforms?.uLodFade;
            if (u) u.value = 1 - f;
            if (f >= 1) {
                if (a.sphereMesh) a.sphereMesh.visible = false;
                if (a._cagePts)   a._cagePts.visible   = false;
            } else if (mol.hid) {
                if (a.sphereMesh) a.sphereMesh.visible = true;
                a.setCageVisible?.(!!(this._world._designMode && this._world._cageSensorsEnabled));
            }
        }
        mol.hid = f >= 1;
        const show = f < 0.5;
        for (const b of mol.bonds) if (b.visible !== show && !b.isBroken()) b.setVisible(show);
    }

    _drop(mol) {
        mol.fade = 0;
        mol.touched = true;
        this._showAtoms(mol);
        if (!mol.mesh) return;
        this._scene.remove(mol.mesh);
        mol.mesh.material.dispose();
        if (mol.own) mol.shape.geo.dispose();
        mol.mesh = null;
    }

    _dropAll() {
        for (const m of this._mols) this._drop(m);
        this._mols = [];
        this._byAtom.clear();
        this._sig = '';
    }
}
