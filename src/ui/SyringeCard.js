/** SyringeCard.js — El letrero de la jeringa: espacio, presión, calor y una libreta para anotar medidas */

import { t } from '../data/i18n.js';
import { AIR, airOn, room, heightOf } from '../physics/Syringe.js';
import { hudSays } from './HudPanel.js';

const $ = id => document.getElementById(id), ROWS = 5;
let _world = null, _key = '', _notes = [], _first = null, _time = 0;

export function initSyringeCard(world) {
    _world = world;
    const push = $('airRoom'), heat = $('airHeat');
    push?.addEventListener('input', () => {
        if (_world.mirror) return;
        _world.params.airTo = heightOf(push.value / 100);
        if (document.body.dataset.mode !== 'sim') $('modeSim')?.click();
    });
    heat?.addEventListener('input', () => { if (!_world.mirror) _world.params.airT = +heat.value; });
    $('airNote')?.addEventListener('click', () => {
        const air = airOn(_world), P = _world.engine.pressure;
        if (!air || !P) return;
        _notes.push([Math.round(room(air.h) * 100), Math.round(P), Math.round(_world.engine.temperature)]);
        _notes = _notes.slice(-ROWS);
        _draw();
    });
    $('airMore')?.addEventListener('click', e => {
        const shut = $('airWhy').classList.toggle('hidden');
        e.currentTarget.setAttribute('aria-expanded', String(!shut));
    });
}

export function tickSyringeCard() {
    const row = $('hudAir'), air = _world && airOn(_world);
    if (!row) return;
    row.classList.toggle('hidden', !air);
    if (!air) { if (_key) { _key = ''; _notes = []; _draw(); hudSays(''); } return; }
    const first = _world.atoms.values().next().value;
    const now = _world.engine.time;
    if (first !== _first || now < _time) { _first = first; _notes = []; _draw(); if (!_world.mirror) _world.engine.pressure = 0; }          // otra escena, otra hoja
    _time = now;
    const P = Math.round(_world.engine.pressure), space = Math.round(room(air.h) * 100), to = Math.round(room(air.to) * 100);
    hudSays(P ? `${P} atm` : '');
    const key = [P, space, to, air.T, !!_world.mirror].join();
    if (key === _key) return;
    _key = key;
    $('airP').textContent = P ? `${P} atm` : '—';
    $('airSpace').textContent = `${space}%`;
    $('airWant').textContent = `${air.T} K`;
    if (document.activeElement !== $('airRoom') || to !== +$('airRoom').value) $('airRoom').value = to;
    $('airHeat').value = air.T;
    $('airRoom').disabled = $('airHeat').disabled = !!_world.mirror;
}

function _draw() {
    const box = $('airNotes');
    if (!box) return;
    box.classList.toggle('hidden', !_notes.length);
    box.innerHTML = _notes.length ? `<tr><th>${t('air.space')}</th><th>atm</th><th>K</th><th>${t('air.product')}</th></tr>`
        + _notes.map(([s, P, T]) => `<tr><td>${s}%</td><td>${P}</td><td>${T}</td><td>${Math.round(s * P / 100)}</td></tr>`).join('') : '';
}
