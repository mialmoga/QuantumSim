/**
 * Commands.js — Lo que se puede escribir en la consola
 *
 * Atajos cortos sobre window.QSim. Mueven los mismos controles que la pantalla,
 * así el panel y la consola nunca se contradicen.
 * HELP es la lista del botón ?; cada texto está en i18n: console.help_<clave>.
 */

import { AddPanel }            from './AddPanel.js';
import { setSlider, setCheck } from '../structures/Stage.js';

const click = selector => document.querySelector(selector)?.click();
const TIME = [10, 50000];                              // fs/s: los topes de la cámara lenta

export function commands({ world }) {
    return {
        add:    name => AddPanel.add(name),
        list:   () => AddPanel.formulas(),
        play:   () => { click('.mode-toggle__btn[data-mode="sim"]'); return '▶'; },
        pause:  () => { click('.mode-toggle__btn[data-mode="design"]'); return '⏸'; },
        heat(kelvin) {
            if (!(kelvin >= 0)) throw new Error('QSim.heat(600)');
            setCheck('tempEnabledToggle', true);
            setSlider('tempSlider', kelvin);
            return `${world.thermal.T} K`;
        },
        speed(fs) {
            if (!(fs > 0)) throw new Error('QSim.speed(1000)');
            setSlider('timeSpeedSlider', Math.log10(Math.min(TIME[1], Math.max(TIME[0], fs))));
            return `${Math.round(world.params.fsPerSecond)} fs/s`;
        },
        freeze: (on = true) => { world.setAllFrozen(!!on); return world.atoms.size; },
        clear:  () => { click('#clearScene'); return '🧹'; },
    };
}

export const HELP = [
    ['add',     "QSim.add('H2O')"],
    ['atom',    "QSim.add('Fe')"],
    ['list',    'QSim.list()'],
    ['play',    'QSim.play()'],
    ['pause',   'QSim.pause()'],
    ['heat',    'QSim.heat(600)'],
    ['speed',   'QSim.speed(1000)'],
    ['freeze',  'QSim.freeze()'],
    ['thaw',    'QSim.freeze(false)'],
    ['clear',   'QSim.clear()'],
    ['atoms',   'QSim.world.atoms'],
    ['physics', 'QSim.world.setParams({ ljStrength: 2 })'],
    ['save',    'QSim.world.serialize()'],
];
