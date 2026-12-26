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
 * El material sale de los mismos JSON que usan los puntos (src/materials, hechos
 * con generate_materials.py + ShaderLab): cada zona hereda el del átomo que manda
 * ahí. El color sigue la paleta activa: aparente (a temperatura ambiente) o CPK.
 *
 * Fuera: cristales (menos el hielo), moléculas congeladas, metales, y más de 64 átomos.
 */

import * as THREE from 'three';
import { bakeSurface, paintSurface } from './MolecularSurface.js';
import { MaterialLibrary }           from './MaterialLibrary.js';
import { atomColor }                 from './palette.js';
import { blinkAt }                   from './lookShader.js';
import { STUDIO }                    from './studio.js';
import { ionicPair }                 from './IonView.js';
import { IONS }                      from '../physics/Engine.js';
import { Looks, tune }               from '../data/Looks.js';

const NEAR      = 650;   // wu al átomo más cercano: aquí empieza a aparecer
const FAR       = 900;   // aquí ya es solo superficie
const MAX_ATOMS = 64;
const MAX_WARP  = 45;    // pm de deformación antes de recalcular la malla
const WET       = 12;    // aguas juntas para que se vea como líquido: una sola molécula no moja
const KEY       = 'qsim_surface';

const VERT = /* glsl */`
    #define N_ATOMS ${MAX_ATOMS}
    uniform mat3 uRot;
    uniform vec3 uCenter;
    uniform vec4 uShift[N_ATOMS];      // xyz: cuánto se movió · w: brillo de ese átomo
    attribute vec3 aColor, aIdx, aW;
    attribute vec4 aMat;
    varying vec3 vN, vC, vV;
    varying vec4 vM;
    varying float vGlow;
    void main() {
        vM = aMat;
        vec4 s0 = uShift[int(aIdx.x)], s1 = uShift[int(aIdx.y)], s2 = uShift[int(aIdx.z)];
        vGlow = (aW.x * s0.w + aW.y * s1.w + aW.z * s2.w) / max(aW.x + aW.y + aW.z, 0.001);
        vec3 p = uRot * position + uCenter
               + aW.x * s0.xyz + aW.y * s1.xyz + aW.z * s2.xyz;
        vec4 mv = viewMatrix * vec4(p, 1.0);
        vN = mat3(viewMatrix) * (uRot * normal);
        vV = -mv.xyz;
        vC = aColor;
        gl_Position = projectionMatrix * mv;
    }`;

// Luz de estudio fija a la cámara. La transición es por puntos descartados
// (no transparencia): sin problemas de orden y barata.
// vM = material del átomo que manda en ese punto, ver _material()
const FRAG = STUDIO + /* glsl */`
    uniform vec3  uWet;        // cuánto parece agua · cuánto se tiñe de azul (menos con colores CPK) · escarcha
    uniform float uFade, uTime, uSolid;   // uSolid < 1: agua transparente, para ver lo que tiene disuelto
    uniform vec2  uPulse;      // frecuencia (masa) y amplitud (punto de fusión)
    varying vec3 vN, vC, vV;
    varying vec4 vM;
    varying float vGlow;
    void main() {
        float dither = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
        if (dither >= uFade) discard;
        float gloss = vM.x, light = vM.y, body = vM.z, metal = vM.w;
        vec3 n = normalize(vN), v = normalize(vV);
        vec3 l = normalize(vec3(-0.45, 0.75, 0.55));
        float dif  = 0.5 + 0.5 * dot(n, l);
        float spec = pow(max(dot(n, normalize(l + v)), 0.0), mix(10.0, 90.0, gloss)) * mix(0.12, 0.55, gloss);
        float rim  = pow(1.0 - max(dot(n, v), 0.0), 3.0);
        vec3 col = vC * (0.16 + 0.62 * dif * dif) * mix(0.75, 1.15, light) * mix(1.0, 0.6, metal);
        col += mix(vec3(1.0), vC * 1.6, metal) * spec * mix(1.0, 2.2, metal);
        col += mix(vC, vec3(0.45, 0.65, 1.0), 0.6) * rim * mix(0.7, 0.3, body);
        if (uWet.x > 0.0) {
            vec3 deep = vec3(0.10, 0.34, 0.55) * (0.55 + 0.75 * dif) + vec3(0.12, 0.42, 0.50) * pow(0.5 - 0.5 * dot(n, l), 3.0);   // la luz que la cruza
            col = mix(col, deep, 0.8 * uWet.y);
            col += (studio(reflect(-v, n)) * (0.10 + 0.75 * rim) + vec3(1.0) * pow(max(dot(n, normalize(l + v)), 0.0), 160.0) * 0.9) * uWet.x;
            // Congelada: orilla blanca y destellos que prenden y apagan, como la nieve al sol
            col += uWet.z * (vec3(0.75, 0.88, 1.0) * (0.10 + 0.55 * rim));
            vec3 g = floor(n * 9.0 + vC * 40.0 + vV.x * 0.02);
            float s = fract(sin(dot(g, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
            col += uWet.z * vec3(1.0) * smoothstep(0.985, 1.0, s) * (0.5 + 0.5 * sin(uTime * 2.5 + s * 900.0)) * 0.9;
        }
        col *= (1.0 + 0.12 * uPulse.y * sin(uTime * uPulse.x)) * vGlow;
        gl_FragColor = vec4(col, uSolid + (1.0 - uSolid) * 0.7 * rim);
    }`;

/**
 * Material de un átomo para la superficie, leído de su JSON de ShaderLab:
 *   brillo ← disc_shape.soft      (electronegatividad: borde nítido = reflejo nítido)
 *   luz    ← brightness.bright    (energía de ionización)
 *   cuerpo ← alpha_curve.opacity  (densidad: los ligeros dejan ver más el borde)
 *   metal  ← grupo del elemento
 *   pulso  ← sphere_pulse         (masa y punto de fusión)
 */
function _material(atom) {
    const pipe = Looks.of(atom)?.materials?.sphere?.pipeline ?? MaterialLibrary.getCached(atom.meta?.material)?.meta.pipeline ?? [];
    const get  = (key, p, def) => pipe.find(n => n.key === key)?.params?.[p] ?? def;
    const metal = /metal|alkali|transition|lanthanide|actinide/.test(atom.meta?.group ?? '')
        && atom.meta?.group !== 'nonmetal' && atom.meta?.group !== 'metalloid';
    return {
        mat: [
            1 - (get('disc_shape', 'soft', 0.25) - 0.05) / 0.40,
            Math.min(1, get('brightness', 'bright', 1.5) / 3),
            get('alpha_curve', 'opacity', 0.8),
            metal && !atom.charge ? 1 : 0,
        ],
        freq: get('sphere_pulse', 'freq', 2),
        amp:  get('sphere_pulse', 'amp', 0.3),
    };
}

/** Agua congelada: se ve como el agua, no como los otros cristales */
const isIce = atoms => atoms.length === 3 && atoms.filter(a => a.symbol === 'H').length === 2 && atoms.some(a => a.symbol === 'O');
const atomsAlone = mol => mol.atoms.length === 1;

// Zero-alloc por frame
const _c = new THREE.Vector3(), _v = new THREE.Vector3(), _w = new THREE.Vector3();
const _q = new THREE.Quaternion(), _m = new THREE.Matrix4();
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
        this._cpk     = false;
        this._time    = { value: 0 };   // compartido por todas las superficies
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
        this._time.value += dt;
        if (this._cpk !== !!this._world.params.cpkColors) this._repaint();

        let baked = false;
        const solute = this._solute;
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
                const mat = mol.mesh.material, veil = this._solid && !mol.solid ? (mol.water ? 0.09 : 0.3) : solute && mol.water ? 0.22 : mol.water && this._wet ? 0.5 : 1, clear = veil < 1;
                mat.uniforms.uFade.value = mol.fade;
                if (mat.transparent !== clear) {
                    mat.transparent = clear; mat.depthWrite = !clear; mat.needsUpdate = true;
                }
                mat.uniforms.uSolid.value = veil;
                const wet = mol.water && this._wet ? 1 : 0;
                mat.uniforms.uWet.value.set(wet, wet * (this._cpk ? 0.25 : mol.atoms[0].silver ? 0.15 : 1), wet && mol.atoms[0].frozen ? 1 : 0);
                // Con el tiempo acelerado puede dar varias vueltas entre cuadros: realinear antes de rehacer
                if (mol.fade > 0 && this._pose(mol, 2) > MAX_WARP && this._align(mol) > MAX_WARP && !baked) { this._rebake(mol); baked = true; }
            }
            this._showAtoms(mol);
        }
    }

    // ── Moléculas presentes ───────────────────────────────────────────────

    _refresh() {
        let sig = this._world.atoms.size + '|';
        let sum = 0, n = 0;
        for (const b of this._world.bonds.values()) if (b.isActive()) { sum += (b.id + 1) * 31 % 9973; n++; }
        let ids = 0, frozen = 0, solid = 0;
        for (const a of this._world.atoms.values()) { ids += a.id; if (a.frozen) frozen++; if (a.solid) solid += a.id; }
        sig += `${ids}|${frozen}|${solid}|${n}|${sum}|${Looks.rev}`;
        if (sig === this._sig) return;
        this._sig = sig;

        const old  = new Map(this._mols.map(m => [m.key + '#' + m.atoms[0].id, m]));
        const seen = new Set();
        this._mols = [];
        this._byAtom.clear();
        for (const start of this._world.atoms.values()) {
            if (seen.has(start.id)) continue;
            const atoms = [start], bonds = new Set(), tied = new Set();
            let ok = true;
            seen.add(start.id);
            for (let i = 0; i < atoms.length; i++) for (const b of atoms[i].bonds) {
                if (b.type === 'vdw' || !b.isActive()) continue;
                if (ionicPair(b)) { tied.add(atoms[i]); continue; }        // no comparten: cada quien su superficie (IonView.js)
                if (b.type !== 'covalent') ok = false;
                bonds.add(b);
                const o = b.atomA === atoms[i] ? b.atomB : b.atomA;
                if (!seen.has(o.id)) { seen.add(o.id); atoms.push(o); }
            }
            if (!ok || (atoms.length < 2 && !start.ionCharge && !tied.size) || atoms.length > MAX_ATOMS
                || atoms.some(a => !a.sphereMesh) || (!start.ionCharge && atoms.every(a => a.frozen) && !isIce(atoms))) continue;

            atoms.sort((a, b) => a.id - b.id);
            const at  = new Map(atoms.map((a, i) => [a, i]));
            const key = atoms.map(a => a.symbol + (tied.has(a) && !a.charge ? '*' : '')).join('') + ':'
                + [...bonds].map(b => [at.get(b.atomA), at.get(b.atomB)].sort((x, y) => x - y).join('-')).sort().join(',')
                + atoms.map((a, i) => { const l = Looks.of(a), m = l?.materials?.sphere, tint = l?.color ?? a.solid ?? ''; return tint || m ? `|${i}${tint}${m ? m.created + m.name : ''}` : ''; }).join('');
            const id  = key + '#' + atoms[0].id;
            const mol = old.get(id) ?? { key, atoms, bonds: [], mesh: null, fade: 0, on: false, quat: new THREE.Quaternion() };
            old.delete(id);
            mol.bonds = [...bonds];
            mol.tied  = tied;
            mol.water = key.startsWith('HHO:') || key.startsWith('OHH:') || key.startsWith('HOH:');
            mol.solid = atoms.some(a => a.solid);
            this._mols.push(mol);
            for (const a of atoms) this._byAtom.set(a.id, mol);
        }
        for (const m of old.values()) this._drop(m);
        // Con algo disuelto, el agua se vuelve transparente para poder verlo
        this._solid = this._mols.some(m => m.solid);                // y si ya hay un sólido, que se vea él
        const waters = this._mols.filter(m => m.water).length;
        this._wet = waters >= WET;
        this._solute = this._mols.some(m => m.atoms.some(a => a.charge)) || (waters >= 20 && waters < this._mols.length)
            || (waters > 0 && [...this._world.bonds.values()].some(b => b.type === 'metallic'));      // un metal sumergido también se tiene que ver
    }

    // ── Malla ─────────────────────────────────────────────────────────────

    _bake(mol) {
        this._center(mol.atoms);
        const rest = mol.atoms.map(a => a.position.clone().sub(_c));
        const spec = mol.atoms.map((a, i) => ({ x: rest[i].x, y: rest[i].y, z: rest[i].z,
            r: a.ionCharge ? a.radius : mol.tied?.has(a) && atomsAlone(mol) && IONS[a.symbol] ? IONS[a.symbol].radius : a.elementData?.atomic_structure?.vanderwaals_radius_pm ?? a.radius * 1.7 }));
        const s = bakeSurface(spec);
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(s.positions, 3));
        geo.setAttribute('normal',   new THREE.BufferAttribute(s.normals, 3));
        geo.setAttribute('aIdx',     new THREE.BufferAttribute(s.skinIdx, 3));
        geo.setAttribute('aW',       new THREE.BufferAttribute(s.skinW, 3));
        geo.setIndex(new THREE.BufferAttribute(s.index, 1));
        const shape = { geo, rest, spec };
        this._paint(shape, mol.atoms);
        return shape;
    }

    /** Color de la paleta activa y material de cada átomo → vértices */
    _paint(shape, atoms) {
        this._cpk = !!this._world.params.cpkColors;
        const src = atoms.map(_material);
        const { colors, mats } = paintSurface(shape.geo.getAttribute('position').array,
            shape.spec.map((p, i) => ({ ...p, color: atomColor(atoms[i], this._cpk).toArray(), mat: src[i].mat })));
        shape.geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
        shape.geo.setAttribute('aMat',   new THREE.BufferAttribute(mats, 4));
        const mean = k => src.reduce((t, m) => t + m[k], 0) / src.length;
        shape.pulse = new THREE.Vector2(mean('freq'), mean('amp'));
    }

    /** Cambió la paleta (aparente ↔ CPK): repintar sin rehacer mallas */
    _repaint() {
        this._cpk = !!this._world.params.cpkColors;
        const used = new Map();
        for (const m of this._mols) if (m.mesh) used.set(m.shape, m.atoms);
        for (const [key, shape] of this._cache)
            if (!used.has(shape)) { shape.geo.dispose(); this._cache.delete(key); }
        for (const [shape, atoms] of used) this._paint(shape, atoms);
    }

    /** @returns {boolean} true si hubo que calcular la malla */
    _attach(mol) {
        let shape = this._cache.get(mol.key), fresh = false;
        if (!shape) { this._cache.set(mol.key, shape = this._bake(mol)); fresh = true; }
        const mat = new THREE.ShaderMaterial({
            uniforms: {
                uFade:   { value: 0 },
                uSolid:  { value: 1 },
                uWet:    { value: new THREE.Vector3() },
                uTime:   this._time,
                uPulse:  { value: shape.pulse },
                uRot:    { value: new THREE.Matrix3() },
                uCenter: { value: new THREE.Vector3() },
                uShift:  { value: Array.from({ length: MAX_ATOMS }, () => new THREE.Vector4(0, 0, 0, 1)) },
            },
            vertexShader: VERT, fragmentShader: FRAG,
        });
        mol.shape = shape;
        mol.mesh  = new THREE.Mesh(shape.geo, mat);
        mol.mesh.frustumCulled = false;
        this._scene.add(mol.mesh);
        this._align(mol);
        return fresh;
    }

    /** Busca la rotación desde cero: 4 arranques y se queda con el mejor */
    _align(mol) {
        let best = Infinity;
        const keep = new THREE.Quaternion();
        for (const start of [[0, 0, 0, 1], [1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0]]) {
            mol.quat.set(...start);
            const warp = this._pose(mol, 40);
            if (warp < best) { best = warp; keep.copy(mol.quat); }
            if (best < 5) break;
        }
        mol.quat.copy(keep);
        return this._pose(mol, 1);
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
            const s = _w.copy(rest[i]).applyQuaternion(quat);
            s.subVectors(_v.subVectors(atoms[i].position, _c), s);
            const look = Looks.of(atoms[i]);
            u.uShift.value[i].set(s.x, s.y, s.z, look ? tune(look, 'bright', 'sphere') / 5 * blinkAt(this._time.value, tune(look, 'blink'), tune(look, 'speed')) : 1);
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
