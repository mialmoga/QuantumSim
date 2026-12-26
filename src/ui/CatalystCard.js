/**
 * CatalystCard.js — El letrero de las escenas con catalizador: la montañita de energía con
 * y sin placa, cuántas reacciones van y cuánto metal se ha gastado (nada)
 */

import { t } from '../data/i18n.js';

const $ = id => document.getElementById(id);
let _world = null, _key = '';

/** @param {(id: string, on: boolean) => void} restart — vuelve a empezar la escena con o sin placa */
export function initCatalystCard(world, restart) {
    _world = world;
    for (const [id, on] of [['catWith', true], ['catWithout', false]]) $(id)?.addEventListener('click', () => {
        const s = _world.reactions.catalyst.state();
        if (s && !_world.mirror) restart(s.id, on);
    });
    $('catMore')?.addEventListener('click', e => {
        const shut = $('catWhy').classList.toggle('hidden');
        e.currentTarget.setAttribute('aria-expanded', String(!shut));
    });
}

export function tickCatalystCard() {
    const row = $('hudCat'), s = _world?.reactions.catalyst.state();
    if (!row) return;
    row.classList.toggle('hidden', !s);
    if (!s) { _key = ''; return; }
    const key = [s.id, s.on, s.made, s.spent, s.metal, t('cat.with'), !!_world.mirror].join();
    if (key === _key) return;
    _key = key;
    $('catName').textContent  = s.on ? t(`cat.metal_${s.metal}`) : t('cat.none');
    $('catCount').textContent = `${s.recipe.made} ×${s.made}`;
    $('catSpent').textContent = s.on ? `${t('cat.spent')}: ${s.spent}` : '';
    $('catWith').classList.toggle('seg-btn--active', s.on);
    $('catWithout').classList.toggle('seg-btn--active', !s.on);
    $('catSeg').classList.toggle('hidden', !!_world.mirror);
    $('catNet').textContent   = s.recipe.net;
    $('catHill').innerHTML    = _hill(s.recipe, s.on);
}

/** Dos caminos entre las mismas dos alturas: solo cambia la montaña */
function _hill({ alone, helped, dH }, on) {
    const W = 214, H = 118, x0 = 34, x1 = 180, base = 74, up = 58 / alone, end = base + Math.min(30, -dH * 0.12);
    const path = Ea => { const m = (x0 + x1) / 2, y = base - Ea * up; return `M8 ${base}H${x0}C${m - 26} ${base} ${m - 24} ${y} ${m} ${y}S${m + 26} ${end} ${x1} ${end}H${W - 6}`; };
    const line = (Ea, color, live) => `<path d="${path(Ea)}" fill="none" stroke="${color}" stroke-width="${live ? 3 : 1.6}" ${live ? '' : 'stroke-dasharray="4 4" opacity=".65"'}/>`;
    const label = (x, y, text, color, anchor = 'middle') => `<text x="${x}" y="${y}" fill="${color}" font-size="10" text-anchor="${anchor}">${text}</text>`;
    const A = '#ff8a5c', B = '#7ddc8a', m = (x0 + x1) / 2;
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${t('cat.hill')}">${line(alone, A, !on)}${line(helped, B, on)}`
        + label(m, 11, `${alone} kJ/mol`, A) + label(m, Math.min(base - helped * up + 14, base + 10), String(helped), B)
        + label(W - 6, H - 3, `ΔH ${dH < 0 ? '−' : ''}${Math.abs(dH)}`, '#9fb3c8', 'end') + '</svg>';
}
