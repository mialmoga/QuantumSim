/**
 * Clear.js — 🧹 Limpiar la escena, con unos segundos para arrepentirse
 */

import { t } from '../data/i18n.js';
import { captureScene, restoreScene } from '../data/SceneFile.js';

const REGRET = 8000;                                   // ms

export function initClear(ctx) {
    const button = document.getElementById('clearScene'), bar = document.getElementById('clearedBar'), undo = document.getElementById('clearedUndo');
    let before = null, timer = 0;
    const forget = () => { clearTimeout(timer); before = null; bar.classList.add('hidden'); };

    button.addEventListener('click', () => {
        if (!ctx.world.atoms.size) return;
        try { before = captureScene(ctx); } catch (e) { console.warn('[Clear]', e); before = null; }
        ctx.clear();
        if (!before) return;
        bar.classList.remove('hidden');
        clearTimeout(timer);
        timer = setTimeout(forget, REGRET);
    });
    undo.addEventListener('click', async () => {
        const scene = before;
        forget();
        if (scene) await restoreScene(ctx, scene);
    });

    // Solo aparece si hay algo que limpiar
    setInterval(() => {
        const n = ctx.world.atoms.size;
        button.classList.toggle('hidden', !n);
        if (n && before) forget();                     // ya se puso algo nuevo: deshacer lo borraría
    }, 300);
}
