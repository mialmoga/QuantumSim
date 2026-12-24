/**
 * LookPanel.js — Apariencia del átomo seleccionado (panel derecho de QSim)
 *
 * "Todos los Na" cambia el elemento y se guarda solo en el navegador; QuantumView ve lo
 * mismo. "Solo este átomo" lo distingue de los demás y vive en la escena.
 */

import { Looks, tune, withColor, withTune, withMaterial, materialLayer, parseLook, downloadLook, merge } from '../data/Looks.js';
import { OrbitalCache } from '../renderer/OrbitalCache.js';
import { atomColor }    from '../renderer/palette.js';
import { buildLayerPanel, lookModel } from '../renderer/LayerPanel.js';
import { t }            from '../data/i18n.js';

const SLIDERS = { bright: 'lookBright', size: 'lookSize', blink: 'lookBlink', speed: 'lookSpeed' };
const $ = id => document.getElementById(id);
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
            _set(withTune(_get(), param, parseFloat(e.target.value)));
            _label(param);
        });
        $('lookReset').addEventListener('click', () => { if (_atom) { _set(null); _fill(); _note(t('look.was_reset')); } });
        $('lookExport').addEventListener('click', () => _atom && downloadLook(_atom.symbol, Looks.of(_atom) ?? {}));
        $('lookImport').addEventListener('click', () => $('lookFile').click());
        $('lookFile').addEventListener('change', _import);
        // En otra pestaña: volver aquí no pierde la escena, y lo que se guarde allá llega solo
        $('lookQV').addEventListener('click', () => _atom && window.open(`./QuantumView.html?el=${_atom.symbol}`, 'qsim-quantumview'));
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
    const v = tune(_get(), param);
    $(SLIDERS[param] + 'Val').textContent = param === 'blink' ? `${Math.round(v * 100)}%` : v.toFixed(1);
}

async function _fill() {
    $('lookAll').textContent = t('look.all_of').replace('{el}', _atom.symbol);
    $('lookAll').classList.toggle('seg-btn--active', !_one);
    $('lookOne').classList.toggle('seg-btn--active', _one);
    const look = _get();
    $('lookColor').value = look?.color ?? '#' + atomColor(_atom, _world.params.cpkColors).getHexString();
    for (const [param, id] of Object.entries(SLIDERS)) { $(id).value = tune(look, param); _label(param); }

    const symbol = _atom.symbol, meta = await OrbitalCache.loadMeta(symbol);
    if (_atom?.symbol !== symbol) return;
    if (meta) buildLayerPanel(lookModel(meta.orbitals, _get, _set), $('qvLayerList'), _onBohr);
    else $('qvLayerList').textContent = '—';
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
