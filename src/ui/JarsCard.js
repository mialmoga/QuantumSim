/** JarsCard.js — El letrero de los frascos: calor, tapas y cuántas aguas salen y regresan */

import { t } from '../data/i18n.js';
import { JARS, jarsOn, jarCount, JarLog } from '../physics/Jars.js';

const $ = id => document.getElementById(id), LIDS = ['lidLeft', 'lidRight'];
const log = new JarLog();
let _world = null, _key = '';

export function initJarsCard(world) {
    _world = world;
    const heat = $('jarHeat');
    if (heat) { [heat.min, heat.max] = JARS.range; heat.step = 10; }
    heat?.addEventListener('input', () => { if (!_world.mirror) _world.params.jarT = +heat.value; });
    LIDS.forEach((k, s) => $(`jarLid${s}`)?.addEventListener('click', () => { if (!_world.mirror) _world.params[k] = !_world.params[k]; }));
    $('jarMore')?.addEventListener('click', e => {
        const shut = $('jarWhy').classList.toggle('hidden');
        e.currentTarget.setAttribute('aria-expanded', String(!shut));
    });
}

export function tickJarsCard() {
    const row = $('hudJars'), now = _world && jarsOn(_world);
    if (!row) return;
    row.classList.toggle('hidden', !now);
    if (!now) { _key = ''; log.reset(); return; }
    log.tick(_world);
    const n = jarCount(_world), key = JSON.stringify([now, n, log.out, log.back, t('jars.name'), !!_world.mirror]);
    if (key === _key) return;
    _key = key;
    $('jarHeat').value = now.T;
    $('jarHeat').disabled = !!_world.mirror;
    $('jarWant').textContent = `${now.T} K`;
    for (const s of [0, 1]) {
        const b = $(`jarLid${s}`), on = s ? now.right : now.left;
        b.textContent = t(on ? 'jars.closed' : 'jars.open');
        b.setAttribute('aria-pressed', String(on));
        b.disabled = !!_world.mirror;
        b.classList.toggle('seg-btn--active', on);
        $(`jarLiquid${s}`).textContent = n[s].liquid;
        $(`jarVapor${s}`).textContent  = n[s].vapor;
        $(`jarOut${s}`).textContent    = log.out[s];
        $(`jarBack${s}`).textContent   = log.back[s];
        $(`jarGone${s}`).textContent   = Math.max(0, JARS.waters - n[s].liquid - n[s].vapor);
    }
}
