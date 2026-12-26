/** FilterCard.js — El letrero del filtro: tamaño de los hoyitos y qué se queda o se cuela */

import { t } from '../data/i18n.js';
import { SIEVE, filterOn, filterCount } from '../physics/Filter.js';

const $ = id => document.getElementById(id);
let _world = null, _key = '';

export function initFilterCard(world) {
    _world = world;
    SIEVE.holes.forEach((_, n) => $(`sieve${n}`)?.addEventListener('click', () => { if (!_world.mirror) _world.params.sieve = n; }));
    $('filterMore')?.addEventListener('click', e => {
        const shut = $('filterWhy').classList.toggle('hidden');
        e.currentTarget.setAttribute('aria-expanded', String(!shut));
    });
}

export function tickFilterCard() {
    const row = $('hudFilter'), size = _world ? filterOn(_world) : null, on = size !== null;
    if (!row) return;
    row.classList.toggle('hidden', !on);
    if (!on) { _key = ''; return; }
    $('hudIons')?.classList.add('hidden');                     // aquí casi todos los iones son del sólido: ese conteo confunde
    const n = filterCount(_world), key = [size, ...Object.values(n), t('filter.name'), !!_world.mirror].join();
    if (key === _key) return;
    _key = key;
    $('sieveSeg').classList.toggle('hidden', !!_world.mirror);
    SIEVE.holes.forEach((_, i) => $(`sieve${i}`).classList.toggle('seg-btn--active', i === size));
    const say = (id, key, a, b) => { $(id).textContent = t(key).replace('{n}', a).replace('{m}', b); };
    say('filterWater', 'filter.water', n.waterDown, n.water);
    say('filterLoose', 'filter.loose', n.looseDown, n.loose);
    say('filterSolid', 'filter.solid', n.solid - n.solidDown, n.solid);
}
