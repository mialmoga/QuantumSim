/**
 * RedoxCard.js — Letrero de las escenas redox: quién se oxida, quién se reduce, el voltaje
 * y cuántos electrones han pasado
 */

import { t } from '../data/i18n.js';

const $ = id => document.getElementById(id);
let _world = null, _key = '', _passed = 0, _scene = null;

/** @param {(id: string, metal: string) => void} restart */
export function initRedoxCard(world, restart) {
    _world = world;
    for (const n of [0, 1]) $(`rxMetal${n}`)?.addEventListener('click', () => {
        const s = _world.reactions.redox.state();
        if (s && !_world.mirror) restart(s.id, s.pair.metals[n]);
    });
    $('rxMore')?.addEventListener('click', e => {
        const shut = $('rxWhy').classList.toggle('hidden');
        e.currentTarget.setAttribute('aria-expanded', String(!shut));
    });
}

/** Llamar con cada reacción que se anuncia */
export function countElectrons(r) { _fresh(); if (r.e) _passed += r.e.length; }

function _fresh() {
    const scene = _world?.atoms.keys().next().value ?? null;
    if (scene !== _scene) { _scene = scene; _passed = 0; }
}

export function tickRedoxCard() {
    const row = $('hudRedox'), s = _world?.reactions.redox.state();
    if (!row) return;
    row.classList.toggle('hidden', !s);
    _fresh();
    if (!s) { _key = ''; return; }
    const key = [s.id, s.metal, _passed, t('rx.goes'), !!_world.mirror].join();
    if (key === _key) return;
    _key = key;
    const go = s.volts > 0;
    row.dataset.go = go;
    $('rxVolts').textContent = `${go ? '+' : '−'}${Math.abs(s.volts).toFixed(2)} V`;
    $('rxGoes').textContent  = t(go ? 'rx.goes' : 'rx.stays');
    $('rxOx').textContent    = go ? s.ox : '';
    $('rxRed').textContent   = go ? s.pair.red : '';
    $('rxOxRow').classList.toggle('hidden', !go);
    $('rxRedRow').classList.toggle('hidden', !go);
    $('rxPassed').textContent = `${t('rx.passed')}: ${_passed}`;
    $('rxSeg').classList.toggle('hidden', !!_world.mirror);
    s.pair.metals.forEach((m, n) => {
        $(`rxMetal${n}`).textContent = t(`rx.metal_${m}`);
        $(`rxMetal${n}`).classList.toggle('seg-btn--active', m === s.metal);
    });
}
