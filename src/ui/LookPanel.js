/**
 * LookPanel.js — Apariencia del átomo seleccionado (panel derecho de QSim)
 *
 * "Todos los Na" cambia el elemento y se guarda solo en el navegador; QuantumView ve lo
 * mismo. "Solo este átomo" lo distingue de los demás y vive en la escena.
 */

import { Window } from './Window.js';
import { Looks, LAYERS, tune, withColor, withTune, withMaterial, withShiny, isShiny, materialLayer, parseLook, downloadLook, merge } from '../data/Looks.js';
import { ElementLoader } from '../data/ElementLoader.js';
import { OrbitalCache } from '../renderer/OrbitalCache.js';
import { atomColor }    from '../renderer/palette.js';
import { buildLayerPanel, lookModel } from '../renderer/LayerPanel.js';
import { loadKnobs, knobsOf, retune, ownMaterial, shinyFor } from '../renderer/Knobs.js';
import { t }            from '../data/i18n.js';

const SLIDERS = { bright: 'lookBright', size: 'lookSize', blink: 'lookBlink', speed: 'lookSpeed' };
const $ = id => document.getElementById(id);
let _part = 'sphere';                  // qué mueven brillo, tamaño y ritmo: 'sphere' o 'clouds'
let _atom = null, _one = false, _world = null, _onBohr = null;

const _get = () => (_one ? Looks.of(_atom) : Looks.element(_atom.symbol));
function _set(look) {
    if (_one) Looks.setAtom(_atom, look);
    else if (!Looks.setElement(_atom.symbol, look)) _note(t('look.not_saved'));
}

export const LookPanel = {

    init(world, onBohr) {
        _world = world;
        _onBohr = onBohr;
        $('lookAll').addEventListener('click', () => _scope(false));
        $('lookOne').addEventListener('click', () => _scope(true));
        $('lookColor').addEventListener('input', e => _atom && _set(withColor(_get(), e.target.value)));
        for (const [param, id] of Object.entries(SLIDERS)) $(id).addEventListener('input', e => {
            if (!_atom) return;
            _set(withTune(_get(), param, parseFloat(e.target.value), _part));
            _label(param);
            _shiny();
        });
        for (const [id, part] of [['lookSphere', 'sphere'], ['lookClouds', 'clouds']]) $(id).addEventListener('click', () => { _part = part; _fill(); });
        $('lookShiny').addEventListener('click', async () => {
            const atom = _atom, shiny = atom && await _shinyNow();
            if (!shiny || atom !== _atom) return;
            _set(withShiny(_get(), isShiny(_get(), shiny) ? null : shiny));
            _part = 'sphere';
            _fill();
        });
        $('lookKnobs').addEventListener('toggle', () => _atom && _knobs());
        $('lookReset').addEventListener('click', () => { if (_atom) { _set(null); _fill(); _note(t('look.was_reset')); } });
        $('lookExport').addEventListener('click', () => _atom && downloadLook(_atom.symbol, Looks.of(_atom) ?? {}));
        $('lookImport').addEventListener('click', () => $('lookFile').click());
        $('lookFile').addEventListener('change', _import);
        // En otra pestaña: volver aquí no pierde la escena, y lo que se guarde allá llega solo
        $('lookQV').addEventListener('click', () => _atom && Window.open(`QuantumView.html?el=${_atom.symbol}`));
        Looks.onChange(symbol => { if (symbol === null && _atom) _fill(); });
        document.addEventListener('languageChanged', () => _atom && _fill());
    },

    /** Muestra la apariencia de un átomo. Llamar al seleccionar o al abrir el panel */
    show(atom) {
        if (atom !== _atom) _one = !!atom.look;
        _atom = atom;
        _note('');
        _fill();
    },
};

function _scope(one) { _one = one; _fill(); }
function _note(text) { $('lookNote').textContent = text; }
function _label(param) {
    const v = tune(_get(), param, _part);
    $(SLIDERS[param] + 'Val').textContent = param === 'blink' ? `${Math.round(v * 100)}%` : v.toFixed(1);
}

async function _fill() {
    $('lookAll').textContent = t('look.all_of').replace('{el}', _atom.symbol);
    $('lookAll').classList.toggle('seg-btn--active', !_one);
    $('lookOne').classList.toggle('seg-btn--active', _one);
    const look = _get();
    $('lookColor').value = look?.color ?? '#' + atomColor(_atom, _world.params.cpkColors).getHexString();
    for (const [param, id] of Object.entries(SLIDERS)) { $(id).value = tune(look, param, _part); _label(param); }
    $('lookSphere').classList.toggle('seg-btn--active', _part === 'sphere');
    $('lookClouds').classList.toggle('seg-btn--active', _part === 'clouds');
    _shiny();
    _knobs();

    const symbol = _atom.symbol, meta = await OrbitalCache.loadMeta(symbol);
    if (_atom?.symbol !== symbol) return;
    if (meta) buildLayerPanel(lookModel(meta.orbitals, _get, _set), $('qvLayerList'), _onBohr);
    else $('qvLayerList').textContent = '—';
}

async function _shinyNow() {
    const atom = _atom, preset = Looks.of(atom)?.materials?.sphere ?? await ownMaterial(atom.symbol);
    return shinyFor(preset, atom.ionCharge ? atom.radius : ElementLoader.radius(atom.elementData) || 100, atomColor(atom, _world.params.cpkColors));
}

async function _shiny() {
    const atom = _atom, shiny = await _shinyNow();
    if (atom !== _atom) return;
    const on = isShiny(_get(), shiny);
    $('lookShiny').classList.toggle('active', on);
    $('lookShiny').setAttribute('aria-pressed', String(on));
}

/** Los parámetros con que se diseñó cada shader en ShaderLab. El de fábrica también se puede mover */
async function _knobs() {
    if (!$('lookKnobs').open) return;
    const atom = _atom, box = $('lookKnobList'), own = await ownMaterial(atom.symbol).catch(() => null);
    try { await loadKnobs(); } catch { box.textContent = t('look.no_knobs'); return; }
    if (atom !== _atom) return;
    const rows = [];
    for (const layer of LAYERS) {
        const preset = _get()?.materials?.[layer] ?? (layer === 'sphere' ? own : null);
        if (!preset) continue;
        const list = knobsOf(preset);
        rows.push(Object.assign(document.createElement('h4'), { textContent: `${t('look.layer_' + layer)} · ${preset.name ?? '?'}` }));
        if (!list.length) rows.push(Object.assign(document.createElement('p'), { className: 'look-note', textContent: t('look.no_knobs') }));
        for (const s of list) {
            rows.push(Object.assign(document.createElement('h5'), { textContent: _word(`knobs.${s.key}.name`, s.name) }));
            for (const p of s.params) rows.push(_knob(layer, own, s, p));
        }
    }
    box.replaceChildren(...rows);
}

const _word = (key, or) => { const w = t(key); return !w || w === key ? or : w; };

function _knob(layer, own, s, p) {
    const row = document.createElement('div'), name = document.createElement('span'), val = document.createElement('span');
    const range = Object.assign(document.createElement('input'), { type: 'range', min: p.min, max: Math.max(p.max, p.val), step: 'any' });
    row.className = 'slider-row';
    val.className = 'slider-val';
    name.textContent = _word(`knobs.${s.key}.${p.id}`, p.label ?? p.id);
    range.setAttribute('aria-label', name.textContent);
    range.value = p.val;
    const show = v => { val.textContent = (+v).toFixed(p.step < 0.1 ? 2 : 1); };
    show(p.val);
    range.addEventListener('input', () => {
        const now = _get()?.materials?.[layer] ?? own;
        show(range.value);
        _set(withMaterial(_get(), layer, retune(now, s.stage, p.id, +range.value)));
    });
    row.append(name, range, val);
    return row;
}

/** Un perfil completo o un shader suelto de ShaderLab */
async function _import(e) {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file || !_atom) return;
    try {
        const { shader, look } = parseLook(await file.text());
        if (shader) _set(withMaterial(_get(), materialLayer(shader), shader));
        else _set(merge({}, look));
        _fill();
        _note(t('look.applied').replace('{x}', shader?.name ?? file.name));
    } catch { _note(t('look.bad_file')); }
}
