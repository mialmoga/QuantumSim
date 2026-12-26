/** StillCard.js — El letrero de la destilación: calor, cuántas aguas pasaron y cuánta sal se quedó */

import { t } from '../data/i18n.js';
import { STILL, stillOn, stillCount } from '../physics/Still.js';

const $ = id => document.getElementById(id);
let _world = null, _key = '';

export function initStillCard(world) {
    _world = world;
    const s = $('stillHeat');
    if (s) { [s.min, s.max] = STILL.range; s.step = 10; }
    s?.addEventListener('input', () => { if (!_world.mirror) _world.params.stillT = +s.value; });
    $('stillMore')?.addEventListener('click', e => {
        const shut = $('stillWhy').classList.toggle('hidden');
        e.currentTarget.setAttribute('aria-expanded', String(!shut));
    });
}

export function tickStillCard() {
    const row = $('hudStill'), T = _world && stillOn(_world);
    if (!row) return;
    row.classList.toggle('hidden', !T);
    $('hudAmbientTemp')?.parentElement.classList.toggle('hidden', !!T);       // aquí hay dos temperaturas; el promedio confunde
    if (!T) { _key = ''; return; }
    const n = stillCount(_world), key = [T, n.waters, n.passed, n.ions, n.escaped, t('still.name'), !!_world.mirror].join();
    if (key === _key) return;
    _key = key;
    $('stillHeat').value = T;
    $('stillHeat').disabled = !!_world.mirror;
    $('stillTemps').textContent = `${T} K → ${STILL.cold} K`;
    $('stillPassed').textContent = t('still.passed').replace('{n}', n.passed).replace('{m}', n.waters);
    $('stillSalt').textContent = t('still.salt').replace('{n}', n.ions - n.escaped).replace('{m}', n.ions);
}
