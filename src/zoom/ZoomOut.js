/**
 * ZoomOut.js — Alejarse de unas moléculas de agua hasta ver a un tardígrado en su gota
 *
 * Son dos escenas distintas: entre una y otra hay cientos de miles de veces de diferencia, y nada
 * las puede dibujar juntas. El cambio pasa cuando todo es agua. El contador sí es de verdad: es el
 * ancho de lo que se ve, medido con cada cámara, y avanza parejo en potencias.
 */

import * as THREE from 'three';
import { t, getLanguage } from '../data/i18n.js';

const TIME = 9;                                        // s
const PM   = 1e8;                                      // pm por unidad del microscopio (100 µm)
const CLOSE = 1300;                                    // pm: dónde empieza la cámara
const ss = (a, b, x) => { x = Math.max(0, Math.min(1, (x - a) / (b - a))); return x * x * (3 - 2 * x); };
const mix = (a, b, k) => a + (b - a) * k;

/** 0.8 nm, 12 µm… */
function size(pm) {
    const [n, u] = pm < 1e6 ? [pm / 1e3, 'nm'] : [pm / 1e6, 'µm'];
    return `${n < 10 ? n.toFixed(1) : +n.toPrecision(2)} ${u}`;
}

let _busy = false;

export async function zoomOut(world, qr) {
    if (_busy) return;
    _busy = true;
    const { camera, controls } = qr, still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const root = document.createElement('div');
    root.id = 'zoom';
    root.innerHTML = '<canvas></canvas><iframe></iframe><div class="zoom__say" role="status"></div><button class="zoom__back" hidden></button>';
    const [haze, frame, say, back] = root.children;
    frame.title = t('zoom.name');
    say.textContent = t('zoom.wait');
    back.textContent = `💧 ${t('zoom.back')}`;
    document.body.append(root);

    // Cámara junto a la molécula de en medio
    const O = [...world.atoms.values()].filter(a => a.symbol === 'O'), mid = O.reduce((v, a) => v.add(a.position), new THREE.Vector3()).divideScalar(O.length || 1);
    const near = O.reduce((p, a) => a.position.distanceTo(mid) < p.position.distanceTo(mid) ? a : p, O[0]).position.clone();
    const way = new THREE.Vector3(0.25, 0.3, 1).normalize(), far = controls.maxDistance;
    const look = k => { controls.target.copy(near); camera.position.copy(near).addScaledVector(way, CLOSE * k); controls.update(); };
    controls.maxDistance = 1e6;
    look(1);
    document.getElementById('modeSim')?.click();
    const stage = qr.scene.children.filter(o => o.visible && (o.isGridHelper || o.name === 'waterBox'));     // cuadrícula y caja, fuera de cuadro
    for (const o of stage) o.visible = false;
    document.body.classList.add('zooming');

    const done = () => {
        for (const o of stage) o.visible = true;
        frame.contentWindow?.tardi?.alto();
        frame.remove(); root.remove();
        document.body.classList.remove('zooming');
        qr.covered = false; controls.maxDistance = far; _busy = false;
    };

    let bug;
    try { bug = await open(frame); } catch (e) {
        console.warn('[ZoomOut]', e);
        say.textContent = t('zoom.fail');
        setTimeout(done, 3000);
        return;
    }
    const W0 = 2 * CLOSE * Math.tan(camera.fov * Math.PI / 360) * camera.aspect;
    const W1 = 2 * bug.U.uFoco.value * Math.tan(17 * Math.PI / 180) * innerWidth / innerHeight * PM;
    const water = dots(haze);

    const show = p => {
        const w = W0 * (W1 / W0) ** p, k = w / W0, over = ss(0.6, 2.2, Math.log(k));
        qr.covered = over === 1;
        if (!qr.covered) look(k);
        haze.style.opacity = over;
        if (over && p < 1) water(Math.log2(k), ss(0.68, 0.93, p));
        const seen = ss(0.84, 0.97, p);
        frame.style.opacity = seen;
        bug.anda(seen > 0);
        bug.C.zoom = Math.max(0.05, w / W1);
        say.textContent = t('zoom.see').replace('{n}', size(w));
    };
    const travel = (from, to) => new Promise(end => {
        const t0 = performance.now(), time = (still ? 1 : TIME) * 1000;
        const step = now => {
            const s = Math.min(1, Math.max(0, now - t0) / time), e = s * s * (3 - 2 * s);
            show(mix(from, to, e));
            s < 1 ? requestAnimationFrame(step) : end();
        };
        requestAnimationFrame(step);
    });

    show(0);
    await new Promise(r => setTimeout(r, 1200));           // tantito para ver las moléculas
    await travel(0, 1);
    root.classList.add('arrived');
    back.hidden = false;
    setTimeout(() => { say.hidden = true; }, 2500);
    back.addEventListener('click', async () => {
        back.hidden = true; say.hidden = false;
        root.classList.remove('arrived');
        await travel(1, 0);
        done();
    }, { once: true });
}

/** Abre el microscopio y lo deja listo, ya con sus shaders compilados */
function open(frame) {
    return new Promise((ok, no) => {
        const limit = performance.now() + 20000;
        frame.src = new URL(`./tardigrado.html#${getLanguage()}`, import.meta.url).href;
        const look = setInterval(() => {
            const bug = frame.contentWindow?.tardi;
            if (bug) {
                clearInterval(look);
                try { bug.paso(0.016); bug.pinta(); ok(bug); } catch (e) { no(e); }
            } else if (performance.now() > limit) { clearInterval(look); no(new Error('sin respuesta')); }
        }, 100);
    });
}

/**
 * La neblina: capas de gotitas que se achican, una detrás de otra, y nunca se acaban.
 * @returns {(zoom: number, light: number) => void} zoom en potencias de 2; light: 0 agua oscura, 1 luz del microscopio
 */
function dots(canvas) {
    const tile = document.createElement('canvas'), S = tile.width = tile.height = 512, g = tile.getContext('2d');
    for (let i = 0; i < 46; i++) {
        const r = 5 + Math.random() ** 2 * 26, x = r + Math.random() * (S - 2 * r), y = r + Math.random() * (S - 2 * r), c = g.createRadialGradient(x - r * 0.3, y - r * 0.35, 0, x, y, r);
        c.addColorStop(0, 'rgba(225,245,255,0.75)'); c.addColorStop(0.35, 'rgba(120,185,225,0.32)'); c.addColorStop(0.9, 'rgba(110,180,225,0.2)'); c.addColorStop(1, 'rgba(110,180,225,0)');
        g.fillStyle = c; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
    }
    const W = canvas.width = innerWidth, H = canvas.height = innerHeight, ctx = canvas.getContext('2d'), fill = ctx.createPattern(tile, 'repeat');
    return (zoom, light) => {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = 1;
        const c = [[14, 213], [42, 221], [78, 190]].map(([a, b]) => Math.round(mix(a, b, light)));
        ctx.fillStyle = `rgb(${c})`;
        ctx.fillRect(0, 0, W, H);
        const base = Math.floor(zoom), part = zoom - base;
        for (let k = 0; k < 5; k++) {
            const s = 2 ** (k - part - 1.5), id = base + k;                       // la misma capa se va achicando
            ctx.globalAlpha = 0.8 * Math.sin(Math.PI * (k + 1 - part) / 5) ** 1.2 * (1 - light * 0.8);
            fill.setTransform(new DOMMatrix().translate(W / 2, H / 2).scale(s).translate((id * 197) % S, (id * 331) % S));
            ctx.fillStyle = fill;
            ctx.fillRect(0, 0, W, H);
        }
    };
}
