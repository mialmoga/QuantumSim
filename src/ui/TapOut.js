/**
 * TapOut.js — Tocar fuera de un panel lo cierra
 *
 * Solo cuenta un toque en la escena; girar, acercar o usar otro botón no cierra nada.
 * Ese toque nada más cierra: no elige, no suelta la selección ni borra (lo consulta initInteraction en app.js).
 * Tocar un átomo deja abiertos los paneles que hablan del átomo, para poder pasar de uno a otro,
 * y un experimento a medias (fotos, decaimiento) no se pierde por un toque: ese se cierra con su ✕.
 */

import { ClassPanel } from './ClassPanel.js';
import { DecayPanel } from './DecayPanel.js';
import { PhotoPanel } from './PhotoPanel.js';

const $ = id => document.getElementById(id);
const open = id => !!$(id) && !$(id).classList.contains('hidden');
const hide = id => () => $(id).classList.add('hidden');

const PANELS = [
    { id: 'panel-left',      close: hide('panel-left') },
    { id: 'elementSelector', close: hide('elementSelector') },
    { id: 'addPanel',        close: hide('addPanel') },
    { id: 'equationPanel',   close: hide('equationPanel') },
    { id: 'groupPanel',      close: hide('groupPanel') },
    { id: 'classPanel',      close: () => ClassPanel.hide() },
    { id: 'devConsole',          atom: true, close: hide('devConsole') },
    { id: 'panel-right',         atom: true, close: () => $('closeQV').click() },   // la pestaña vuelve
    { id: 'nuclear-tuner-panel', atom: true, close: hide('nuclear-tuner-panel') },
    { id: 'decayPanel',          atom: true, close: () => DecayPanel.close(), busy: () => DecayPanel.busy },
    { id: 'photoPanel',          atom: true, close: () => PhotoPanel.close(), busy: () => PhotoPanel.busy },
];

let _last = -Infinity;

export const TapOut = {
    /** ¿Este toque es para cerrar? @param {boolean} onAtom */
    wants: onAtom => PANELS.some(p => _closes(p, onAtom)),

    /** Cierra lo que toque. @returns {boolean} si cerró algo: entonces el toque ya se gastó */
    take(onAtom) {
        const out = PANELS.filter(p => _closes(p, onAtom));
        if (!out.length) return false;
        document.activeElement?.blur?.();              // que se vaya también el teclado
        for (const p of out) p.close();
        document.querySelectorAll('.dock-btn').forEach(b => b.classList.remove('active'));
        _last = performance.now();
        return true;
    },

    /** Recién cerró algo: el segundo clic de un doble clic no debe borrar el átomo de abajo */
    just: () => performance.now() - _last < 600,
};

const _closes = (p, onAtom) => open(p.id) && !(onAtom && p.atom) && !p.busy?.();
