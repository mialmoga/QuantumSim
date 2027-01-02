/**
 * PhotoPanel.js — 📸 Una foto a la vez: de dónde sale la nube
 *
 * Mientras nadie lo mide, el electrón está repartido como una onda. Al medirlo aparece entero en un
 * solo lugar, al azar, según |ψ|². Cada foto es eso: un punto por electrón. Una no dice nada; con
 * miles se dibuja la nube. Los lugares se sacan de los mismos puntos que forman la nube, que ya
 * vienen repartidos como |ψ|².
 *
 * Los puntos de fotos distintas no se unen ni se mueven: el electrón no va brincando de uno a otro.
 */

import * as THREE from 'three';
import { t, getLanguage } from '../data/i18n.js';

const MAX = 12000;                                     // puntos en total
const RUSH = 2.2;                                      // segundos que tarda una tanda de muchas

const VERT = /* glsl */`
    attribute vec3 aColor;
    attribute float aBorn;
    uniform float uNow, uPx, uMany;
    varying vec3 vC;
    varying float vNew;
    void main() {
        float age = uNow - aBorn;
        vNew = exp(-age * 2.2);
        vC = aColor;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = uPx * (mix(6.0, 2.6, uMany) + 22.0 * vNew * (1.0 - uMany * 0.75));
    }`;
const FRAG = /* glsl */`
    uniform float uMany;
    varying vec3 vC;
    varying float vNew;
    void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        if (d > 1.0) discard;
        float core = mix(6.0, 2.6, uMany) / (mix(6.0, 2.6, uMany) + 22.0 * vNew * (1.0 - uMany * 0.75));
        float a = d < core ? 0.95 : 0.55 * vNew * (1.0 - d);        // el punto y su destello
        gl_FragColor = vec4(mix(vC, vec3(1.0), vNew * 0.7), a);
    }`;

const $ = id => document.getElementById(id);
let _ctx = null, _pts = null, _atom = null, _shells = [], _n = 0, _photos = 0, _due = 0, _pace = 0, _now = 0;

export const PhotoPanel = {

    /** @param {{world, qr, pool}} ctx */
    init(ctx) {
        _ctx = ctx;
        for (const [id, n] of [['photo1', 1], ['photo100', 100], ['photo1000', 1000]])
            $(id).addEventListener('click', () => { _due += n; _pace = n === 1 ? Infinity : Math.max(_pace, n / RUSH); });
        $('photoClear').addEventListener('click', _wipe);
        $('photoCloud').addEventListener('click', () => { _cloud(!ctx.qr.cloudLevel); });
        $('photoClose').addEventListener('click', () => this.close());
        document.addEventListener('languageChanged', () => _atom && _show());
    },

    /** Con el átomo que se está viendo de cerca */
    open() {
        if (_atom) return this.close();
        _atom = _ctx.pool.primaryAtom ?? _ctx.world.atoms.values().next().value;
        if (!_atom) return;
        const geo = new THREE.BufferGeometry();
        for (const [name, size] of [['position', 3], ['aColor', 3], ['aBorn', 1]])
            geo.setAttribute(name, new THREE.BufferAttribute(new Float32Array(MAX * size), size));
        _pts = new THREE.Points(geo, new THREE.ShaderMaterial({
            uniforms: { uNow: { value: 0 }, uPx: { value: 1 }, uMany: { value: 0 } },
            vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
        }));
        _pts.frustumCulled = false;
        _pts.renderOrder = 20;
        _ctx.qr.scene.add(_pts);
        _wipe();
        _cloud(false);
        $('photoPanel').classList.remove('hidden');
    },

    /** Antes de la primera foto: sin nube, para no contar el final */
    hush() { _ctx.qr.cloudLevel = 0; },

    /** Ya hay fotos: un toque afuera no debe borrarlas */
    get busy() { return _photos > 0 || _due > 0; },

    close() {
        _ctx.qr.cloudLevel = 1;
        if (!_atom) return;
        _ctx.qr.scene.remove(_pts);
        _pts.geometry.dispose();
        _pts.material.dispose();
        _pts = _atom = null;
        $('photoPanel').classList.add('hidden');
    },

    tick(dt) {
        if (!_atom) return;
        if (!_ctx.world.atoms.has(_atom.id)) return this.close();
        _now += dt;
        const u = _pts.material.uniforms;
        u.uNow.value = _now;
        u.uPx.value = _ctx.qr.renderer.getPixelRatio();
        u.uMany.value += (Math.min(1, _photos / 600) - u.uMany.value) * Math.min(1, dt * 3);
        _pts.position.copy(_atom.position);
        if (_due <= 0) { _pace = 0; return; }
        const batch = Math.min(_due, Number.isFinite(_pace) ? Math.max(1, Math.round(_pace * dt)) : _due);
        if (!_look()) return;                          // la nube todavía está cargando
        let took = 0;
        while (took < batch && _shoot()) took++;
        _due = took < batch ? 0 : _due - took;         // ya no cabe ni un punto más
        for (const a of Object.values(_pts.geometry.attributes)) a.needsUpdate = true;
        _pts.geometry.setDrawRange(0, _n);
        _show();
    },
};

/** Las capas a la vista, con sus electrones. @returns {number} cuántos electrones salen en cada foto */
function _look() {
    const { qr } = _ctx, meta = new Map((qr._orbMeta?.orbitals ?? []).map(o => [o.orbital_key, o])), by = new Map();
    for (const [key, pts] of qr._byKey) {
        const o = meta.get(key);
        if (!pts.visible || !o) continue;
        const s = by.get(o.subshell) ?? { e: 0, clouds: [] };
        s.e += o.electrons ?? 0;
        s.clouds.push(pts);
        by.set(o.subshell, s);
    }
    _shells = [...by.values()].map(s => ({ e: Math.round(s.e) || 1, clouds: s.clouds }));
    return _shells.reduce((n, s) => n + s.e, 0);
}

/** Una foto: cada electrón, en un lugar al azar de su nube */
function _shoot() {
    const each = _shells.reduce((n, s) => n + s.e, 0);
    if (_n + each > MAX) return false;
    const { position, aColor, aBorn } = _pts.geometry.attributes;
    for (const { e, clouds } of _shells) for (let i = 0; i < e; i++) {
        const c = clouds[Math.floor(Math.random() * clouds.length)], p = c.geometry.attributes.position;
        const k = Math.floor(Math.random() * p.count), color = c.material.uniforms.uColor.value;
        position.setXYZ(_n, p.getX(k), p.getY(k), p.getZ(k));
        aColor.setXYZ(_n, color.r, color.g, color.b);
        aBorn.setX(_n, _now);
        _n++;
    }
    _photos++;
    return true;
}

function _wipe() {
    _n = _photos = _due = _pace = 0;
    _pts?.geometry.setDrawRange(0, 0);
    _show();
}

function _cloud(on) {
    _ctx.qr.cloudLevel = on ? 1 : 0;
    $('photoCloud').setAttribute('aria-pressed', on);
    $('photoCloud').textContent = t(on ? 'photo.cloud_off' : 'photo.cloud_on');
}

function _show() {
    const f = n => n.toLocaleString(getLanguage() === 'en' ? 'en-US' : 'es-MX'), full = _n + _shells.reduce((n, s) => n + s.e, 0) > MAX;
    $('photoCount').textContent = _photos === 1 ? t('photo.one') : t('photo.count').replace('{n}', f(_photos)).replace('{p}', f(_n));
    $('photoSaid').textContent = t(!_photos ? 'photo.none' : full ? 'photo.full' : _photos < 30 ? 'photo.few' : _photos < 1000 ? 'photo.some' : 'photo.many');
    for (const id of ['photo1', 'photo100', 'photo1000']) $(id).disabled = full;
    $('photoClear').disabled = !_photos;
    $('photoCloud').setAttribute('aria-pressed', !!_ctx.qr.cloudLevel);
    $('photoCloud').textContent = t(_ctx.qr.cloudLevel ? 'photo.cloud_off' : 'photo.cloud_on');
}
