/** spark.js — Destello y acorde al conectarse dos dispositivos: un enlace que se forma */

import { SoundEngine } from '../audio/SoundEngine.js';

export function bondSpark() {
    navigator.vibrate?.([40, 60, 90]);
    SoundEngine.chime();
    const d = document.createElement('div');
    d.className = 'bond-spark';
    d.addEventListener('animationend', () => d.remove());
    document.body.append(d);
}
