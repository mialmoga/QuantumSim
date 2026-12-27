/**
 * ZoomIn.js — De una burbuja de jabón a sus moléculas, y de ahí al agua de QSim
 *
 * La burbuja y su película son otra página (burbuja.html): ahí las moléculas solo tiemblan, son
 * decenas de miles. Al entrar al agua se cambia por una caja de QSim, donde sí se calculan. En el
 * cambio las dos miden lo mismo de alto (FIN).
 */

import * as THREE from 'three';
import { t, getLanguage } from '../data/i18n.js';
import { captureScene, restoreScene } from '../data/SceneFile.js';

const FADE = 900;                                      // ms
const wait = ms => new Promise(r => setTimeout(r, ms));

let _busy = false;

/**
 * @param {{world, qr, clear: () => void}} ctx
 * @param {() => Promise} fill — vacía el mundo y pone la caja de agua
 */
export async function zoomIn(ctx, fill) {
    if (_busy) return;
    _busy = true;
    const { world, qr } = ctx, { camera, controls } = qr;
    const root = document.createElement('div');
    root.id = 'zoom';
    root.innerHTML = '<iframe></iframe><div class="zoom__say" role="status"></div><div class="zoom__row" hidden><button></button><button>✕</button></div>';
    const [frame, say, row] = root.children, [back, leave] = row.children;
    frame.title = t('bubble.name');
    say.textContent = t('messages.generating');
    back.textContent = `🫧 ${t('bubble.back')}`;
    leave.setAttribute('aria-label', t('bubble.exit'));
    document.body.append(root);

    let before = null, stage = [], heard = false;
    const show = on => {
        if (!on) stage.push(...qr.scene.children.filter(o => o.visible && (o.isGridHelper || o.name === 'waterBox')));
        for (const o of stage) o.visible = on;
        if (on) stage = [];
    };
    const done = async () => {
        show(true);
        frame.contentWindow?.burbuja?.alto();
        root.remove();
        document.body.classList.remove('zooming');
        qr.covered = false;
        try { if (before?.atoms.length) await restoreScene(ctx, before); }      // lo que ya estaba armado
        finally { _busy = false; }
    };

    let bub;
    try { bub = await open(frame); } catch (e) {
        console.warn('[ZoomIn]', e);
        say.textContent = t('bubble.fail');
        setTimeout(done, 3000);
        return;
    }
    bub.puente.salir = done;
    bub.puente.hondo = async () => {
        try {
            before ??= captureScene(ctx);
            await fill();
            // Sin cuadrícula ni caja, y de frente: la misma vista que trae la película
            const mid = new THREE.Vector3();
            for (const a of world.atoms.values()) mid.add(a.position);
            controls.target.copy(mid.divideScalar(world.atoms.size || 1));
            camera.position.copy(controls.target);
            camera.position.z += 350 + bub.FIN * 1000 / 2 / Math.tan(camera.fov * Math.PI / 360);
            controls.update();
            document.getElementById('modeSim')?.click();
            qr.covered = false;
            await wait(1000);                          // que alcance a hacer sus superficies y su caja
            show(false);
            qr.covered = true;
        } catch (e) {
            console.warn('[ZoomIn]', e);
            qr.covered = true;
            return false;
        }
        heard = bub.apagaMic();                        // allá abajo no hace falta
        await bub.bajar();
        qr.covered = false;
        frame.style.opacity = 0;
        root.classList.remove('arrived');
        root.classList.add('under');
        await wait(FADE);
        bub.anda(false);
        document.body.classList.remove('zooming');
        row.hidden = false;
        say.textContent = t('bubble.real');
        say.hidden = false;
        setTimeout(() => { say.hidden = true; }, 5000);
        return true;
    };
    back.addEventListener('click', async () => {
        row.hidden = say.hidden = true;
        document.body.classList.add('zooming');
        bub.anda(true);
        frame.style.opacity = 1;
        await wait(FADE);
        root.classList.remove('under');
        root.classList.add('arrived');
        qr.covered = true;
        show(true);
        document.getElementById('modeDesign')?.click();
        bub.subir();
        if (heard) bub.abrirMic();
    });
    leave.addEventListener('click', done);

    say.hidden = true;
    document.body.classList.add('zooming');
    bub.interfaz();
    bub.anda(true);
    root.classList.add('arrived');
    frame.style.transition = `opacity ${FADE}ms`;
    frame.style.opacity = 1;
    await wait(FADE);
    qr.covered = true;
}

/** Abre la página y espera a que esté lista */
function open(frame) {
    return new Promise((ok, no) => {
        const limit = performance.now() + 20000;
        frame.src = new URL(`./burbuja.html#${getLanguage()}`, import.meta.url).href;
        const look = setInterval(() => {
            const bub = frame.contentWindow?.burbuja;
            if (!bub && performance.now() < limit) return;
            clearInterval(look);
            bub ? ok(bub) : no(new Error('sin respuesta'));
        }, 100);
    });
}
