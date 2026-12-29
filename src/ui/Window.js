/**
 * Window.js — QuantumView y ShaderLab encima del simulador, sin salir de él
 *
 * Antes se cambiaba de página: se salía de pantalla completa y se perdía la escena (y el salón).
 * Aquí la otra página se abre en un marco y QSim la espera en pausa. Se cierra con su propio enlace
 * de regreso o con el botón "atrás" del teléfono.
 */

import { t } from '../data/i18n.js';

let _qr = null, _root = null, _was = false;

export const Window = {
    init(qr) {
        _qr = qr;
        window.addEventListener('popstate', () => _root && _close());
        document.getElementById('dockQuantumView')?.addEventListener('click', () => this.open('QuantumView.html'));
        document.getElementById('dockShaderLab')?.addEventListener('click', () => this.open('ShaderLab/index.html'));
    },

    /** @param {string} page — ruta desde index.html */
    open(page) {
        if (_root) return;
        const home = new URL('./index.html', document.baseURI).href;
        _root = document.createElement('div');
        _root.id = 'window';
        _root.innerHTML = '<p></p><iframe allow="fullscreen"></iframe>';
        const [say, frame] = _root.children;
        say.textContent = t('messages.generating');
        frame.title = page.split(/[/.]/)[0];
        frame.addEventListener('load', () => {
            const doc = frame.contentDocument;
            if (!doc) return;
            doc.documentElement.classList.add('in-qsim');
            doc.addEventListener('click', e => {
                const a = e.target.closest?.('a[href]');
                if (!a || a.href.split(/[?#]/)[0] !== home) return;
                e.preventDefault();
                history.back();
            }, true);
            frame.focus();
        });
        frame.src = page;
        document.body.append(_root);
        _was = _qr.covered;
        _qr.covered = true;
        history.pushState({ window: page }, '');
    },
};

function _close() {
    _root.remove();                                    // con el marco se va también su memoria de video
    _root = null;
    _qr.covered = _was;
}
