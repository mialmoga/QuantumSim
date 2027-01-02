/**
 * Tour.js — El tutorial: «Conoce QSim»
 *
 * Sale solo la primera vez y se vuelve a abrir desde 🎓 Clase → Conoce QSim o desde ⚙️.
 * Señala los botones de verdad y no se lee, se hace: cada paso mira en qué va la persona
 * (qué panel abrió, qué puso) y por eso no importa si se adelanta o cierra algo.
 * Al final deja la escena como estaba.
 */

import { t } from '../data/i18n.js';
import { ClassPanel } from './ClassPanel.js';
import { Looks } from '../data/Looks.js';
import { captureScene, restoreScene } from '../data/SceneFile.js';

const KEY = 'qsim_tour', PAD = 6, GAP = 12;            // px
const $ = id => document.getElementById(id);
const find = s => $(s) ?? document.querySelector(s);
const seen = el => el && el.offsetWidth && getComputedStyle(el).visibility !== 'hidden' ? el : null;
const open = id => !$(id).classList.contains('hidden');
const showing = () => document.body.classList.contains('presenting');

// ── Pasos ───────────────────────────────────────────────────────────────────
//
// now() → { text, at, done, buttons, next }   en qué va: qué dice, qué señala, si ya pasa solo (next) al siguiente
// block: no se puede tocar la app mientras tanto · enter/leave: al entrar y al salir

const tab = name => ({ key: name, low: true, enter() {
    if (!open('panel-left')) $('dockPhysics').click();
    document.querySelector(`.sptab[data-tab="${name}"]`).click();
}, now: () => ({ text: name, at: ['panel-left'] }), leave: () => _close() });

/** Agregar algo desde ➕: dice `closed` con el panel cerrado, e `inside` con él abierto */
const adding = (closed, inside, at) => (open('addPanel') ? { text: inside, at: [at] } : { text: closed, at: ['dockAdd'] });

/** Ya puso algo: se cierra ➕, que tapa la escena y las pestañas */
const look = say => { if (open('addPanel')) _close(); return say; };

const WELCOME = { key: 'welcome', block: true, now: () => ({ text: 'welcome', at: [], buttons: [['know', 'btn--know', () => go(SURE)], ['start', 'btn--go', () => begin(OPEN)]] }) };
const SURE    = { key: 'sure',    block: true, now: () => ({ text: 'sure', at: [], buttons: [['yes', 'btn--know', () => go(WHERE)], ['teach_me', 'btn--go', () => begin(OPEN)]] }) };
const WHERE   = { key: 'where',   block: true, now: () => ({ text: 'where', at: ['collapseClass'], buttons: [['ok', 'btn--go', () => end()]] }) };
const OPEN    = { key: 'open', now: () => (open('classPanel') ? { text: 'pick', at: ['.class-item--tour'] } : { text: 'open', at: ['collapseClass'] }) };
const ROLE    = { key: 'role', block: true, now: () => ({ text: 'role', at: [], buttons: [['teacher', 'btn--know', () => path(true)], ['learner', 'btn--go', () => path(false)]] }) };

const PRESENT = { key: 'present', now() {
    const c = ClassPanel.now;
    if (showing()) { _mark = true; return c.at > 0 ? { text: 'present_done', at: ['classBar'] } : { text: 'present_next', at: ['classBar'] }; }
    if (_mark) return { next: true };                  // ya salió por su cuenta
    return open('classPanel') ? { text: 'present', at: [c.tour ? 'classPresent' : '.class-item--tour'] } : { text: 'open', at: ['collapseClass'] };
}, leave: fresh };

const ATOM = { key: 'atom', now() {
    if (grew()) return { text: 'atom_done', at: [] };
    const bar = $('ghost-bar');
    if (bar && bar.style.display !== 'none') return { text: 'atom_place', at: ['ghost-bar', 'fps-joystick'] };
    return open('elementSelector') ? { text: 'atom_pick', at: ['elementSelector'] } : { text: 'atom', at: ['dockElements'] };
}, leave() { $('ghost-cancel')?.click(); _close(); } };

const MOLECULE = { key: 'mol', enter: () => $('showMolecules').click(), now: () => (grew() ? look({ text: 'mol_done', at: [] }) : adding('mol', 'mol_pick', 'moleculesSection')), leave: () => _close() };

const EXPERIMENT = { key: 'exp', enter() { $('volcano').addEventListener('click', () => { _mark = true; }, { once: true }); }, now() {
    if (!_mark) return adding('exp', 'exp_pick', 'volcano');
    if ($('volcano').disabled) return { text: 'exp_wait', at: [] };
    if (document.body.dataset.mode === 'sim') _ran = true;
    return _ran ? { text: 'exp_done', at: ['modeToggle'] } : { text: 'exp_play', at: ['modeToggle'] };
}, leave: fresh };

const FORMULA = { key: 'eq', now() {
    if (!open('equationPanel')) return _mark ? { text: 'eq_done', at: [] } : adding('eq', 'eq_open', 'openEquation');
    const box = $('eqInput');
    if (!box.value) { box.value = 'H₂ + O₂ → H₂O'; box.dispatchEvent(new Event('input')); }
    _mark ||= !!$('eqStatus').querySelector('p.good');
    return _mark ? { text: 'eq_done', at: ['eqInput'] } : { text: 'eq_balance', at: ['eqBalance'] };
}, leave: fresh };

// Maestro: una clase de dos escenas, de principio a fin
const MAKE = { key: 'make', enter: () => { ClassPanel.home(); $('showMolecules').click(); }, now() {
    const c = ClassPanel.now, list = open('classPanel'), n = _world.atoms.size;
    if (showing()) { _mark = true; return { text: 'make_done', at: ['classBar'] }; }
    if (_mark) return { next: true };
    if (c.scenes < 1) {
        if (!n) return adding('make', 'make_mol', 'moleculesSection');
        if (!list) return look({ text: 'make_open', at: ['collapseClass'] });
        _had = n;
        return c.scenes < 0 ? { text: 'make_new', at: ['classNew'] } : { text: 'make_shot', at: ['classCapture'] };
    }
    if (c.scenes > 1) return list ? { text: 'make_present', at: ['classTitle', 'classPresent'] } : { text: 'make_open', at: ['collapseClass'] };
    if (n === _had) return adding('make_more', 'make_mol', 'moleculesSection');
    return list ? { text: 'make_shot2', at: ['classCapture'] } : look({ text: 'make_back', at: ['collapseClass'] });
}, leave: fresh };

const END_L = { key: 'end_learner', block: true, now: () => ({ text: 'end_learner', at: ['collapseClass'], buttons: [['end', 'btn--go', () => end()]] }) };
const END_T = { key: 'end_teacher', block: true, now: () => ({ text: 'end_teacher', at: ['collapseClass'], buttons: [['end', 'btn--go', () => end()]] }) };

const WALK = [PRESENT, ATOM, MOLECULE, EXPERIMENT, FORMULA, tab('physics'), tab('geometry'), tab('lab'), tab('temperature')];

// ── Estado ──────────────────────────────────────────────────────────────────

let _root = null, _card, _ctx, _world, _close, _step = null, _path = [], _timer = 0, _said = '', _aim = '', _moving = false;
let _had = 0, _mark = false, _ran = false;             // del paso actual
let _base = null, _own = false;                        // la escena de antes, y si tenía algo
const grew = () => (_mark ||= _world.atoms.size > _had);

export function initTour(ctx) {
    [_ctx, _world, _close] = [ctx, ctx.world, ctx.close];
    $('tourBtn')?.addEventListener('click', () => { $('settingsDropdown')?.classList.remove('open'); if (!_step) startTour(); });
    document.addEventListener('class:tour', () => {    // tocó «Conoce QSim» en la lista
        if (_step && _step !== OPEN) return;
        if (!_step) mount();
        begin(ROLE);
    });
}

/** La primera vez en este dispositivo */
export function firstTour() {
    try { if (localStorage.getItem(KEY)) return; } catch { return; }       // sin memoria saldría siempre
    if (_world.mirror || _step || showing()) return;
    mount();
    go(WELCOME);
}

export function startTour() {
    if (showing()) $('barExit').click();
    _close();
    ClassPanel.home();
    mount();
    begin(OPEN);
}

function mount() {
    if ($('dock').classList.contains('ui-faded')) $('menuTab').click();                          // que se vean los botones
    _root = document.createElement('div');
    _root.id = 'tour';
    _root.innerHTML = `<div class="tour__block"></div><svg class="tour__dim" aria-hidden="true"></svg>
        <div class="tour__card" role="dialog" aria-live="polite" aria-labelledby="tourTitle">
            <small id="tourCount"></small><b id="tourTitle"></b><p id="tourText"></p><div class="btn-row" id="tourButtons"></div>
        </div>`;
    document.body.append(_root);
    _card = _root.querySelector('.tour__card');
    addEventListener('keydown', onKey);
    _timer = setInterval(place, 150);                      // paneles que se abren, giros de pantalla
}

/** Desde aquí se va a usar la escena: se guarda la de antes */
function begin(step) {
    if (!_base) { _own = _world.atoms.size > 0; _base = captureScene(_ctx); }
    go(step);
}
function path(teacher) { _path = teacher ? [...WALK, MAKE, END_T] : [...WALK, END_L]; go(PRESENT); }

/** Escena vacía, con los controles y la cámara de antes */
async function fresh() {
    _close();
    if (showing()) { $('barExit').click(); ClassPanel.home(); document.body.classList.remove('presenting'); }
    await restoreScene(_ctx, { ..._base, atoms: [], bonds: [], looks: {} });
    Looks.useScene(null);
}

function end() {
    clearInterval(_timer);
    removeEventListener('keydown', onKey);
    _root?.remove();
    _root = _step = null; _said = _aim = ''; _path = [];
    try { localStorage.setItem(KEY, '1'); } catch { /* saldrá otra vez */ }
    if (_own && _base) restoreScene(_ctx, _base).then(() => Looks.useScene(null));
    _base = null; _own = false;
}

const skip  = async () => { const was = _step; _step = null; _moving = true; try { await was.leave?.(); } finally { _moving = false; } _close(); go(WHERE); };
const onKey = e => { if (e.key === 'Escape' && _step !== WHERE && !_moving) skip(); };

async function go(step) {
    if (_moving) return;
    _moving = true;
    try { await _step?.leave?.(); } finally { _moving = false; }
    if (!_root) return;
    _step = step; _had = _world.atoms.size; _mark = _ran = false;
    step.enter?.();
    place();
    _card.querySelector('.btn:last-child')?.focus({ preventScroll: true });
}
const onward = () => go(_path[_path.indexOf(_step) + 1]);

function place() {
    if (!_step || _moving) return;
    if (_world.mirror) return end();                       // entró a un salón: manda el maestro
    const step = _step, { text, at, buttons, next } = step.now(), i = _path.indexOf(step);
    if (next) return onward();
    const say = [text, step.key, t(`tour.${text}`)].join();
    if (say !== _said) {
        _said = say;
        $('tourCount').textContent = i >= 0 ? `${i + 1} / ${_path.length}` : '';
        $('tourTitle').textContent = t(`tour.${step.key}_title`);
        $('tourText').textContent  = t(`tour.${text}`);
        const all = buttons ?? [['skip', 'btn--panel', skip], ...(i >= 0 ? [['next', 'btn--blue', onward]] : [])];
        $('tourButtons').replaceChildren(...all.map(([key, cls, fn]) => {
            const b = Object.assign(document.createElement('button'), { className: `btn ${cls}`, textContent: t(`tour.${key}`) });
            b.addEventListener('click', fn);
            return b;
        }));
    }
    const els = at.map(find).map(seen).filter(Boolean);
    // Un botón a media lista: se trae a la vista una vez
    const aim = text + at;
    if (els.length && aim !== _aim) { _aim = aim; els.at(-1).closest('.bottom-sheet') && els.at(-1).scrollIntoView({ block: els.at(-1).offsetHeight > 200 ? 'start' : 'center' }); }
    const boxes = els.map(clip);
    _root.querySelector('.tour__block').hidden = !step.block;

    // Todo oscuro menos lo señalado
    const W = innerWidth, H = innerHeight, hole = b => {
        const x = Math.max(2, b.left - PAD), y = Math.max(2, b.top - PAD), w = Math.min(W - 2, b.right + PAD) - x, h = Math.min(H - 2, b.bottom + PAD) - y;
        return [x, y, w, h];
    };
    const holes = boxes.map(hole), svg = _root.querySelector('svg');
    const path = ([x, y, w, h], r = Math.min(12, w / 2, h / 2)) => `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${2 * r - w}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - h}a${r} ${r} 0 0 1 ${r} ${-r}z`;
    const draw = `${W},${H},${step.block}` + holes.join('|');
    if (svg.dataset.draw !== draw) {
        svg.dataset.draw = draw;
        svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
        svg.innerHTML = `<path fill-rule="evenodd" fill="rgba(2,5,14,${step.block ? 0.72 : 0.35})" d="M0 0H${W}V${H}H0z${holes.map(h => path(h)).join('')}"/>${holes.map(h => `<path class="tour__ring" d="${path(h)}"/>`).join('')}`;
    }

    // El letrero, donde no tape lo señalado
    const w = _card.offsetWidth, h = _card.offsetHeight, top = ($('app-header')?.offsetHeight ?? 48) + GAP;
    const hit = (x, y) => holes.reduce((s, [a, b, c, d]) => s + Math.max(0, Math.min(x + w, a + c) - Math.max(x, a)) * Math.max(0, Math.min(y + h, b + d) - Math.max(y, b)), 0);
    const mid = holes.length ? holes[0][0] + holes[0][2] / 2 : W / 2, X = x => Math.max(GAP, Math.min(x, W - w - GAP)), Y = y => Math.max(GAP, Math.min(y, H - h - GAP));
    const side = H < 500 ? GAP : X(W / 2 - w / 2);          // acostado, en la esquina: el centro es la escena
    const spots = [[side, top], [X(W / 2 - w / 2), Y(H / 2 - h / 2)]];
    for (const [a, b, c, d] of holes) spots.unshift([X(mid - w / 2), Y(b - h - GAP)], [X(mid - w / 2), Y(b + d + GAP)], [X(a - w - GAP), Y(b + d / 2 - h / 2)], [X(a + c + GAP), Y(b + d / 2 - h / 2)]);
    if (step.low) spots.splice(0, Infinity, [X(W - w - GAP), Y(H)]);
    else if (holes.length && !step.block && !['dockAdd', 'dockElements', 'collapseClass'].includes(at[0])) spots.unshift([side, top]);
    else if (!holes.length) spots.splice(0, Infinity, step.block ? [X(W / 2 - w / 2), Y(H / 2 - h / 2)] : [side, top]);
    const best = spots.reduce((p, q) => hit(...q) < hit(...p) - 1 ? q : p);
    _card.style.transform = `translate(${Math.round(best[0])}px, ${Math.round(best[1])}px)`;
}

/** Lo que se ve de un elemento: una lista larga se sale de su panel */
function clip(el) {
    const a = el.getBoundingClientRect(), box = el.closest('.bottom-sheet, .side-panel')?.getBoundingClientRect() ?? a;
    const left = Math.max(a.left, box.left), top = Math.max(a.top, box.top), right = Math.min(a.right, box.right), bottom = Math.min(a.bottom, box.bottom);
    return { left, top, right, bottom, width: right - left, height: bottom - top };
}
