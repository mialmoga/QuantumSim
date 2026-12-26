/**
 * Smooth.js — Ofrecer menos resolución cuando el dispositivo va apretado
 *
 * Nunca la baja solo: mide, y si va lento un buen rato, pregunta. Lo que se elija se
 * recuerda, y siempre se puede cambiar en ⚙️.
 */

import { t } from '../data/i18n.js';

const SLOW   = 24;               // cuadros por segundo
const WATCH  = 6;                // s seguidos por debajo antes de preguntar
const LEVELS = [1, 0.75, 0.55];
const KEY    = 'qsim_resolucion';       // { level, asked }

const $ = id => document.getElementById(id);
let _qr = null, _busy = null, _level = 0, _asked = 0, _n = 0, _t = 0, _slow = 0, _open = false;

export const Smooth = {
    /** @param {() => boolean} busy — cargando o con otra pantalla encima: no medir */
    init(qr, busy) {
        _qr = qr; _busy = busy;
        try { ({ level: _level = 0, asked: _asked = 0 } = JSON.parse(localStorage.getItem(KEY)) ?? {}); } catch { /* de fábrica */ }
        $('smoothYes').addEventListener('click', () => { _set(_level + 1); _close(_level); });
        $('smoothNo').addEventListener('click', () => _close(LEVELS.length));                // no volver a preguntar
        $('resBtn').addEventListener('click', () => { _set((_level + 1) % LEVELS.length); _asked = LEVELS.length; _save(); });
        document.addEventListener('languageChanged', _label);
        _set(LEVELS[_level] ? _level : 0);
    },

    /** Cada cuadro, con el tiempo real desde el anterior (s) */
    tick(real) {
        if (document.hidden || _open || real > 1 || _busy()) { _n = _t = _slow = 0; return; }
        _n++; _t += real;
        if (_t < 1) return;
        const fps = _n / _t;
        _n = _t = 0;
        _slow = fps < SLOW ? _slow + 1 : Math.max(0, _slow - 2);
        if (_slow < WATCH || document.getElementById('tour') || _level >= LEVELS.length - 1 || _asked > _level) return;
        _slow = 0;
        _open = true;
        $('smoothText').textContent = t('smooth.ask').replace('{n}', Math.round(fps));
        $('smooth').classList.remove('hidden');
    },
};

function _close(asked) { _open = false; _asked = asked; _save(); $('smooth').classList.add('hidden'); }
function _set(level) { _level = level; _qr.setPixelScale(LEVELS[level]); _label(); _save(); }
function _label() { $('resValue').textContent = `${Math.round(LEVELS[_level] * 100)}%`; }
function _save() { try { localStorage.setItem(KEY, JSON.stringify({ level: _level, asked: _asked })); } catch { /* solo esta vez */ } }
