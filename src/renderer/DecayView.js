/**
 * DecayView.js — Cómo se ve un decaimiento, en cámara lenta
 *
 * Dentro del núcleo:
 *   alfa  el núcleo tiembla y se estira; 2 protones y 2 neutrones se juntan en la punta
 *         y salen; lo que queda vuelve a su forma
 *   beta  un neutrón brilla, cambia de color porque ya es protón, y sale un electrón
 *
 * De lejos: un destello en el átomo y la partícula que se va.
 *
 * Son esquemas: los tamaños y el tiempo están agrandados para poder verlo.
 */

import * as THREE from 'three';

const PROTON = 0xff3a66, NEUTRON = 0x35d8ff, ELECTRON = 0xfff2a0;
const DOT    = 0.13;                    // radio de un nucleón que sale, en pm del dibujo
const ALPHA  = { grip: 1.7, out: 2.6, change: 3.4, end: 5.0 };        // segundos
const BETA   = { flip: 1.5, out: 1.9, change: 2.8, end: 3.6 };
const FAR    = { change: 0.35, end: 1.1 };
const TETRA  = [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]].map(v => new THREE.Vector3(...v).normalize());

const ease  = x => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
const span  = (t, a, b) => ease((t - a) / (b - a));
const _v    = new THREE.Vector3();

let _ball = null, _glowMap = null;
const ball = () => (_ball ??= new THREE.SphereGeometry(1, 20, 14));
function glowMap() {
    if (_glowMap) return _glowMap;
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(255,255,255,1)');
    r.addColorStop(0.35, 'rgba(255,255,255,0.35)');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 64, 64);
    return (_glowMap = new THREE.CanvasTexture(c));
}

const solid = color => {
    const mat = new THREE.ShaderMaterial({
        uniforms: { uColor: { value: new THREE.Color(color) }, uAlpha: { value: 0 } },
        vertexShader: `varying vec3 vN; void main() { vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `uniform vec3 uColor; uniform float uAlpha; varying vec3 vN;
            void main() {
                vec3 n = normalize(vN);
                float light = 0.35 + 0.75 * max(0.0, dot(n, normalize(vec3(0.5, 0.7, 0.6))));
                float shine = pow(max(0.0, dot(n, normalize(vec3(0.35, 0.5, 0.8)))), 28.0);
                gl_FragColor = vec4(uColor * light + shine * 0.7, uAlpha);
            }`,
        transparent: true, depthTest: false,
    });
    const m = new THREE.Mesh(ball(), mat);
    m.renderOrder = 12;
    return m;
};
const glow = color => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowMap(), color, transparent: true, opacity: 0,
        blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false }));
    s.renderOrder = 11;
    return s;
};

export class DecayView {

    /** @param {{qr, pool}} o */
    constructor({ qr, pool }) {
        this.qr = qr;
        this.pool = pool;
        this._live = new Set();
    }

    /** ¿Se está viendo el núcleo de este átomo por dentro? */
    inside(atom) {
        const { qr } = this;
        return this.pool.primaryAtom === atom && qr._lodState === 'nuclear' && qr._nuclearFade > 0.5 && !!qr._nucleusBuilder?._volUniforms;
    }

    /**
     * @param {Atom} atom
     * @param {'alpha'|'beta_minus'} mode
     * @returns {Promise<void>} cuando el núcleo ya es otro: ese es el momento de cambiar el átomo
     */
    play(atom, mode) {
        const { camera } = this.qr, e = camera.matrixWorld.elements;
        // Sale hacia arriba y a la derecha de quien mira, un poco hacia él
        const dir = new THREE.Vector3(e[0], e[1], e[2]).multiplyScalar(0.55)
            .add(_v.set(e[4], e[5], e[6]).multiplyScalar(0.8)).add(_v.set(e[8], e[9], e[10]).multiplyScalar(0.2)).normalize();
        return new Promise(changed => {
            const ev = { atom, mode, dir, t: 0, changed, group: new THREE.Group(), at: atom.position.clone() };
            ev.group.position.copy(ev.at);
            this.qr.scene.add(ev.group);
            if (this.inside(atom)) this._setUpInside(ev); else this._setUpFar(ev);
            this._live.add(ev);
        });
    }

    tick(dt) {
        dt = Math.min(dt, 0.1);
        for (const ev of this._live) {
            ev.t += dt;
            ev.step(ev.t, dt);
            if (ev.t >= ev.times.change && ev.changed) { ev.finish?.(); ev.changed(); ev.changed = null; }
            if (ev.t >= ev.times.end) this._remove(ev);
        }
    }

    /** Escena nueva: se acaba todo de golpe */
    clear() { for (const ev of [...this._live]) { ev.finish?.(); ev.changed?.(); this._remove(ev); } }

    _remove(ev) {
        this._live.delete(ev);
        ev.group.traverse(o => o.material?.dispose());
        this.qr.scene.remove(ev.group);
    }

    // ── Dentro del núcleo ─────────────────────────────────────────────────

    _setUpInside(ev) {
        const b = this.qr._nucleusBuilder;
        if (b._morph) b._tickMorph(10);                    // termina de acomodarse
        ev.b = b;
        ev.all = b._allNucleonVec4;
        ev.rest = ev.all.map(v => new THREE.Vector3(v.x, v.y, v.z));
        ev.R = b._lastR;
        ev.finish = () => { b.hot = null; };
        if (ev.mode === 'alpha') this._alpha(ev); else this._beta(ev);
    }

    /** Todo el núcleo tiembla y se alarga hacia `dir`; `skip` se mueve por su cuenta */
    _shape(ev, shake, stretch, skip) {
        const { all, rest, dir } = ev, thin = 1 / Math.sqrt(1 + stretch) - 1;
        for (let i = 0; i < all.length; i++) {
            if (skip?.has(i)) continue;
            const p = rest[i], along = p.dot(dir), a = ev.t * 23 + i * 2.4;
            all[i].x = p.x + dir.x * along * stretch + (p.x - dir.x * along) * thin + shake * Math.sin(a);
            all[i].y = p.y + dir.y * along * stretch + (p.y - dir.y * along) * thin + shake * Math.sin(a * 1.3 + 1);
            all[i].z = p.z + dir.z * along * stretch + (p.z - dir.z * along) * thin + shake * Math.sin(a * 0.8 + 2);
        }
    }

    _alpha(ev) {
        const { all, rest, dir, R } = ev;
        // Los 2 protones y 2 neutrones más cercanos a la punta
        const tip = dir.clone().multiplyScalar(R);
        const order = rest.map((p, i) => i).sort((i, j) => rest[i].distanceToSquared(tip) - rest[j].distanceToSquared(tip));
        const four = [...order.filter(i => all[i].w > 0.5).slice(0, 2), ...order.filter(i => all[i].w <= 0.5).slice(0, 2)];
        const out  = new Set(four);
        ev.b.hot = new Set(four.map(i => all[i]));
        const balls = four.map(i => solid(all[i].w > 0.5 ? PROTON : NEUTRON));
        const halo  = glow(0xffc890);
        ev.group.add(halo, ...balls);
        ev.times = ALPHA;
        const c = new THREE.Vector3(), p = new THREE.Vector3();
        // El núcleo que queda es el que sigue: los cuatro ya no cuentan
        const done = ev.finish;
        ev.finish = () => { done(); ev.b._allNucleonVec4 = all.filter((v, i) => !out.has(i)); };

        ev.step = t => {
            const pull = span(t, 0.3, ALPHA.grip), go = Math.max(0, t - ALPHA.grip);
            if (ev.changed) {
                const after = Math.max(0, t - ALPHA.out);
                const stretch = 0.38 * pull * (t < ALPHA.out ? 1 : Math.exp(-after * 3) * Math.cos(after * 9));
                this._shape(ev, R * 0.035 * span(t, 0, 0.8) * (1 - span(t, ALPHA.out, ALPHA.change)), stretch, out);
            }
            // El grupito: se junta en la punta y se va cada vez más rápido
            c.copy(dir).multiplyScalar(R * (1.15 + 0.25 * pull) + 0.35 * go + 0.55 * go * go);
            const show = span(t, 0.9, ALPHA.grip), fade = 1 - span(t, ALPHA.end - 0.6, ALPHA.end);
            four.forEach((n, k) => {
                p.copy(TETRA[k]).applyAxisAngle(dir, t * 1.5).multiplyScalar(DOT * 1.25).add(c);
                p.lerpVectors(rest[n], p, pull);
                if (ev.changed) {
                    // El campo del volumen se apaga conforme aparece la bolita
                    if (show < 1) all[n].set(p.x, p.y, p.z, all[n].w); else all[n].set(999, 999, 999, all[n].w);
                }
                balls[k].position.copy(p);
                balls[k].scale.setScalar(DOT * (0.5 + 0.5 * show));
                balls[k].material.uniforms.uAlpha.value = show * fade;
            });
            halo.position.copy(c);
            halo.scale.setScalar(R * (1 + 0.8 * Math.exp(-Math.pow((t - ALPHA.out) * 3, 2))));
            halo.material.opacity = fade * (0.25 * show + 0.5 * Math.exp(-Math.pow((t - ALPHA.out) * 4, 2)));
        };
    }

    _beta(ev) {
        const { all, rest, R } = ev, cam = this.qr.camera.position.clone().sub(ev.at).normalize();
        // Un neutrón de los que dan a la cámara, para que se vea el cambio
        let n = -1, best = -Infinity;
        rest.forEach((p, i) => { const d = p.dot(cam) + 0.35 * p.dot(ev.dir); if (all[i].w <= 0.5 && d > best) { best = d; n = i; } });
        if (n < 0) n = 0;
        ev.b.hot = new Set([all[n]]);
        const one = solid(NEUTRON), halo = glow(0xffffff), e = solid(ELECTRON), eGlow = glow(ELECTRON);
        const trail = Array.from({ length: 10 }, () => glow(ELECTRON));
        ev.group.add(halo, one, eGlow, e, ...trail);
        ev.times = BETA;
        const from = rest[n].clone().multiplyScalar(1.12), a = new THREE.Color(NEUTRON), z = new THREE.Color(PROTON), p = new THREE.Vector3();
        const at = (t, v) => { const g = Math.max(0, t - BETA.out); return v.copy(from).addScaledVector(ev.dir, 1.5 * g + 5 * g * g); };

        ev.step = t => {
            const flip = span(t, BETA.flip - 0.25, BETA.flip + 0.35), show = span(t, 0.2, 0.9), fade = 1 - span(t, BETA.change - 0.2, BETA.end - 0.2);
            if (ev.changed) {
                this._shape(ev, R * 0.02 * span(t, 0, 0.8) * (1 - flip), 0, null);
                all[n].w = flip;
            }
            one.position.copy(from);
            one.scale.setScalar(DOT * (1 + 0.25 * Math.sin(t * 9) * (1 - flip)) * 1.1);
            one.material.uniforms.uColor.value.lerpColors(a, z, flip);
            one.material.uniforms.uAlpha.value = show * fade * 0.95;
            halo.position.copy(from);
            halo.scale.setScalar(R * (0.7 + 1.1 * Math.exp(-Math.pow((t - BETA.flip) * 3.5, 2))));
            halo.material.opacity = fade * (0.3 * show + 0.6 * Math.exp(-Math.pow((t - BETA.flip) * 4, 2)));
            const born = span(t, BETA.out - 0.1, BETA.out + 0.1), gone = 1 - span(t, BETA.end - 0.5, BETA.end);
            e.position.copy(at(t, p));
            e.scale.setScalar(DOT * 0.45);                // mucho más ligero que un nucleón
            e.material.uniforms.uAlpha.value = born * gone;
            eGlow.position.copy(p);
            eGlow.scale.setScalar(R * 0.6);
            eGlow.material.opacity = born * gone * 0.8;
            trail.forEach((s, i) => {
                s.position.copy(at(t - (i + 1) * 0.035, p));
                s.scale.setScalar(R * 0.45 * (1 - i / 11));
                s.material.opacity = born * gone * 0.5 * (1 - i / 10);
            });
        };
    }

    // ── De lejos ──────────────────────────────────────────────────────────

    _setUpFar(ev) {
        const r = ev.atom.radius || 100, alpha = ev.mode === 'alpha';
        const a = Math.random() * Math.PI * 2, y = Math.random() * 1.6 - 0.8, s = Math.sqrt(1 - y * y);
        const dir = new THREE.Vector3(Math.cos(a) * s, y, Math.sin(a) * s);
        const flash = glow(alpha ? 0xffb070 : 0xa8e0ff), bit = glow(alpha ? 0xffd0a0 : ELECTRON);
        ev.group.add(flash, bit);
        ev.times = FAR;
        ev.step = t => {
            const k = Math.exp(-Math.pow((t - 0.25) * 5, 2));
            flash.scale.setScalar(r * (2 + 4 * k));
            flash.material.opacity = 0.9 * k;
            const go = Math.max(0, t - 0.25);
            bit.position.copy(dir).multiplyScalar(r * (0.8 + (alpha ? 7 : 14) * go));
            bit.scale.setScalar(r * (alpha ? 0.9 : 0.5));
            bit.material.opacity = go > 0 ? 1 - ease(go / 0.8) : 0;
        };
    }
}
