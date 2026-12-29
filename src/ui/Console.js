/**
 * DevConsole.js — Consola del motor de simulación
 *
 * Panel flotante con:
 *   - Log coloreado por tipo (INFO / WARN / ERROR / CMD / RESULT / SYS)
 *   - ? lista de comandos (Commands.js), TAB en pantalla: completa sin teclado físico
 *   - Tocar un comando, del log o de la lista, lo pone en el input
 *   - Input para ejecutar JS arbitrario contra window.QSim
 *   - Historial de comandos (↑↓)
 *   - Intercepta console.log / warn / error del motor (opcional)
 *   - API pública: DevConsole.log(), .warn(), .error(), .sys()
 *
 * Uso desde cualquier módulo:
 *   import { DevConsole } from './src/ui/DevConsole.js';
 *   DevConsole.log('World inicializado', 'INFO');
 */

import { t } from '../data/i18n.js';
import { HELP } from './Commands.js';

const MAX_ENTRIES = 300;
const BADGE_LABELS = {
    info:   'INFO',
    warn:   'WARN',
    error:  'ERR',
    cmd:    'CMD',
    result: '←',
    sys:    'SYS',
};

class _DevConsole {
    constructor() {
        this._log    = null;   // #consoleLog
        this._input  = null;   // #consoleInput
        this._panel  = null;   // #devConsole
        this._history = [];
        this._histIdx = -1;
        this._entryCount = 0;
        this._intercepting = false;
        this._ready = false;
    }

    /** Inicializar — llamar después de DOMContentLoaded */
    init() {
        this._panel = document.getElementById('devConsole');
        this._log   = document.getElementById('consoleLog');
        this._input = document.getElementById('consoleInput');

        if (!this._panel || !this._log || !this._input) {
            console.warn('[DevConsole] DOM no encontrado — ¿falta el HTML?');
            return;
        }

        this._bindUI();
        this._ready = true;

        this.sys('DevConsole ✅ · ?');
    }

    // ── Bind de UI ──────────────────────────────────────────────────────

    _bindUI() {
        // Botón Run
        document.getElementById('consoleRun')?.addEventListener('click', () => this._run());

        // Enter para ejecutar, ↑↓ para historial, Tab para completar
        this._input.addEventListener('keydown', e => {
            if (e.key === 'Enter') { e.preventDefault(); this._run(); return; }
            if (e.key === 'ArrowUp')   { e.preventDefault(); this._historyNav(-1); return; }
            if (e.key === 'ArrowDown') { e.preventDefault(); this._historyNav(+1); return; }
            if (e.key === 'Tab')       { e.preventDefault(); this._autocomplete(); return; }
        });

        // ? y TAB: que tocar no abra ni cierre el teclado
        const tap = (id, fn) => {
            const b = document.getElementById(id);
            b?.addEventListener('mousedown', e => e.preventDefault());
            b?.addEventListener('click', fn);
        };
        tap('consoleHelp', () => this.help());
        tap('consoleTab',  () => this._autocomplete());
        this._log.addEventListener('mousedown', e => { if (e.target.closest('[data-put]')) e.preventDefault(); });
        this._log.addEventListener('click', e => {
            const put = e.target.closest('[data-put]')?.dataset.put;
            if (put) this._put(put);
        });

        // Limpiar
        document.getElementById('consoleClear')?.addEventListener('click', () => this.clear());

        // Cerrar
        document.getElementById('consoleClose')?.addEventListener('click', () => this.hide());

        // Toggle desde botón lateral
        document.getElementById('collapseConsole')?.addEventListener('click', () => this.toggle());
    }

    // ── Ejecutar comando ────────────────────────────────────────────────

    _run() {
        const raw = this._input.value.trim();
        if (!raw) return;

        this._input.value = '';
        this._histIdx = -1;
        if (/^(\?|help|ayuda)(\(\))?$/i.test(raw)) return this.help(true);

        this._addEntry('cmd', raw).querySelector('.log-entry__msg').dataset.put = raw;
        this._historyPush(raw);

        try {
            // eslint-disable-next-line no-new-func
            const result = new Function('QSim', `"use strict"; return (${raw})`)(window.QSim);

            if (result instanceof Promise) {
                result
                    .then(v  => this._addEntry('result', this._serialize(v)))
                    .catch(e => this._addEntry('error',  String(e)));
            } else {
                this._addEntry('result', this._serialize(result));
            }
        } catch (err) {
            this._addEntry('error', err.message || String(err));
        }
    }

    _serialize(v) {
        if (v === undefined) return 'undefined';
        if (v === null)      return 'null';
        if (typeof v === 'function') return `[Function: ${v.name || 'anonymous'}]`;
        if (typeof v === 'string') return v;
        const short = x => (x?.symbol && x.id !== undefined ? `${x.symbol} #${x.id}` : null);
        if (short(v)) return short(v);
        if (v instanceof Map) return `Map(${v.size}) ${[...v.values()].slice(0, 40).map(x => short(x) ?? x?.constructor?.name ?? x).join(', ')}${v.size > 40 ? '…' : ''}`;
        try {
            return JSON.stringify(v, null, 2);
        } catch {
            return `${v.constructor?.name ?? 'Object'} { ${Object.keys(v).filter(k => k[0] !== '_').join(', ')} }`;   // se contiene a sí mismo
        }
    }

    // ── Historial ───────────────────────────────────────────────────────

    _historyPush(cmd) {
        if (this._history[0] !== cmd) this._history.unshift(cmd);
        if (this._history.length > 80) this._history.pop();
    }

    _historyNav(dir) {
        const len = this._history.length;
        if (!len) return;
        this._histIdx = Math.max(-1, Math.min(len - 1, this._histIdx + dir));
        this._input.value = this._histIdx < 0 ? '' : this._history[this._histIdx];
        // Cursor al final
        requestAnimationFrame(() => {
            this._input.setSelectionRange(this._input.value.length, this._input.value.length);
        });
    }

    // ── Autocompletado ──────────────────────────────────────────────────

    _put(text) {
        this._input.value = text;
        this._input.setSelectionRange(text.length, text.length);
        this._input.scrollLeft = this._input.scrollWidth;
    }

    /** Completa la última palabra: 'QSim.world.at' → 'QSim.world.atoms'. Con varias opciones, las lista para tocarlas */
    _autocomplete() {
        const v = this._input.value, word = v.match(/([A-Za-z_$][\w$]*(\.[\w$]*)*)?$/)[0], before = v.slice(0, v.length - word.length);
        const path = word.split('.'), typed = path.pop(), prefix = typed.toLowerCase();
        if (!path.length) {
            if ('qsim'.startsWith(prefix)) this._put(before + 'QSim.');
            return;
        }
        if (path[0] !== 'QSim') return;
        let obj = window.QSim;
        for (const k of path.slice(1)) obj = obj?.[k];
        if (obj === null || typeof obj !== 'object') return;

        const names = new Set();
        for (let o = obj; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) for (const k of Object.getOwnPropertyNames(o)) names.add(k);
        const keys = [...names].filter(k => k !== 'constructor' && /^[A-Za-z_$][\w$]*$/.test(k) && (typed[0] === '_' || k[0] !== '_') && k.toLowerCase().startsWith(prefix)).sort();
        if (!keys.length) return;

        const root = before + path.join('.') + '.';
        const full = k => root + k + (typeof obj[k] === 'function' ? '(' : '');
        if (keys.length === 1) return this._put(full(keys[0]));
        let common = keys[0];
        for (const k of keys) while (!k.startsWith(common)) common = common.slice(0, -1);
        if (common.length > typed.length) this._put(root + common);
        const msg = this._addEntry('result', '').querySelector('.log-entry__msg');
        msg.classList.add('log-keys');
        msg.append(...keys.map(k => {
            const b = Object.assign(document.createElement('button'), { className: 'log-key', textContent: k + (typeof obj[k] === 'function' ? '()' : '') });
            b.dataset.put = full(k);
            return b;
        }));
        this._log.scrollTop = this._log.scrollHeight;
    }

    // ── Lista de comandos ───────────────────────────────────────────────

    /** El botón ? la pone y la quita */
    help(keep = false) {
        const old = this._log.querySelector('.log-help');
        old?.remove();
        if (old && !keep) return;
        const box = Object.assign(document.createElement('div'), { className: 'log-help' });
        box.append(Object.assign(document.createElement('p'), { textContent: t('console.help_how') }));
        for (const [key, code] of HELP) {
            const b = Object.assign(document.createElement('button'), { className: 'log-help__row' });
            b.dataset.put = code;
            b.append(Object.assign(document.createElement('code'), { textContent: code }), Object.assign(document.createElement('span'), { textContent: t(`console.help_${key}`) }));
            box.append(b);
        }
        this._log.append(box);
        this._log.scrollTop += box.getBoundingClientRect().top - this._log.getBoundingClientRect().top - 4;
    }

    // ── DOM: agregar entrada ────────────────────────────────────────────

    _addEntry(type, msg) {
        if (!this._log) return;

        const now  = new Date();
        const time = `${now.getHours().toString().padStart(2,'0')}:${now.getMinutes().toString().padStart(2,'0')}:${now.getSeconds().toString().padStart(2,'0')}`;

        const row = document.createElement('div');
        row.className = `log-entry log-entry--${type}`;

        const lines = String(msg).split('\n');
        const preview = lines.length > 6
            ? lines.slice(0, 6).join('\n') + `\n… (+${lines.length - 6} ${t('console.more_lines')})`
            : msg;

        row.innerHTML = `
            <span class="log-entry__time">${time}</span>
            <span class="log-entry__badge">${BADGE_LABELS[type] ?? type.toUpperCase()}</span>
            <span class="log-entry__msg">${this._escapeHtml(String(preview))}</span>
        `;

        this._log.appendChild(row);
        this._entryCount++;

        // Purgar entradas viejas
        while (this._log.children.length > MAX_ENTRIES) {
            this._log.removeChild(this._log.firstChild);
        }

        // Scroll al fondo
        this._log.scrollTop = this._log.scrollHeight;
        return row;
    }

    _escapeHtml(s) {
        return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    }

    // ── API pública ─────────────────────────────────────────────────────

    log(msg)   { if (this._ready) this._addEntry('info',  msg); }
    warn(msg)  { if (this._ready) this._addEntry('warn',  msg); }
    error(msg) { if (this._ready) this._addEntry('error', msg); }
    sys(msg)   { if (this._ready) this._addEntry('sys',   msg); }
    clear()    { if (this._log) this._log.innerHTML = ''; this._entryCount = 0; }

    show()   { this._panel?.classList.remove('hidden'); this._input?.focus(); }
    hide()   { this._panel?.classList.add('hidden'); }
    toggle() { this._panel?.classList.contains('hidden') ? this.show() : this.hide(); }

    /**
     * Interceptar console.log/warn/error del motor y mostrarlos en la consola.
     * Llamar con DevConsole.interceptConsole() después de init().
     */
    interceptConsole() {
        if (this._intercepting) return;
        this._intercepting = true;

        const _log   = console.log.bind(console);
        const _warn  = console.warn.bind(console);
        const _error = console.error.bind(console);

        console.log = (...args) => {
            _log(...args);
            // Solo mostrar logs del motor (que empiecen con [)
            const s = args.map(String).join(' ');
            if (s.startsWith('[')) this.log(s);
        };
        console.warn = (...args) => {
            _warn(...args);
            this.warn(args.map(String).join(' '));
        };
        console.error = (...args) => {
            _error(...args);
            this.error(args.map(String).join(' '));
        };
    }
}

export const DevConsole = new _DevConsole();
