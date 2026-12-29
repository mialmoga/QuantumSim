/**
 * Tour.js — La guía de inicio: dónde está cada cosa y qué es
 *
 * Señala los botones de verdad, uno por uno. Sale sola la primera vez y se vuelve a abrir desde ⚙️.
 * En «Agregar un átomo» no se lee, se hace: va siguiendo lo que la persona toca.
 */

import { t } from '../data/i18n.js';

const KEY = 'qsim_tour', PAD = 6, GAP = 12;            // px
const $ = id => document.getElementById(id);
const seen = el => el && el.offsetWidth && getComputedStyle(el).visibility !== 'hidden' ? el : null;

/** at: qué se señala. free: se puede tocar la app mientras tanto */
const STEPS = [
    { key: 'move',     at: ['fps-joystick'], free: true },
    { key: 'atom',     at: ['dockElements'], free: true },
    { key: 'add',      at: ['dockAdd'] },
    { key: 'play',     at: ['modeToggle'] },
    { key: 'lab',      at: ['dockPhysics'] },
    { key: 'class',    at: ['collapseClass'] },
    { key: 'pages',    at: ['dockShaderLab', 'dockQuantumView'] },
    { key: 'settings', at: ['settingsBtn'] },
];

let _root, _card, _world, _close, _n = -1, _timer = 0, _had = 0, _done = false, _said = '';

export function initTour({ world, close }) {
    [_world, _close] = [world, close];
    $('tourBtn')?.addEventListener('click', () => { $('settingsDropdown')?.classList.remove('open'); startTour(); });
}

/** La primera vez en este dispositivo */
export function firstTour() {
    try { if (localStorage.getItem(KEY)) return; } catch { return; }       // sin memoria saldría siempre
    if (!_world.mirror) startTour();
}

export function startTour() {
    if (_n >= 0) return;
    if (document.body.classList.contains('presenting')) document.getElementById('barExit')?.click();
    _close();
    if ($('dock').classList.contains('ui-faded')) $('menuTab').click();                          // que se vean los botones
    _root = document.createElement('div');
    _root.id = 'tour';
    _root.innerHTML = `<div class="tour__block"></div><svg class="tour__dim" aria-hidden="true"></svg>
        <div class="tour__card" role="dialog" aria-live="polite" aria-labelledby="tourTitle">
            <small id="tourCount"></small><b id="tourTitle"></b><p id="tourText"></p>
            <div class="btn-row"><button class="btn btn--panel" id="tourSkip"></button><button class="btn btn--blue" id="tourNext"></button></div>
        </div>`;
    document.body.append(_root);
    _card = _root.querySelector('.tour__card');
    $('tourSkip').addEventListener('click', end);
    $('tourNext').addEventListener('click', () => _n + 1 < STEPS.length ? go(_n + 1) : end());
    addEventListener('keydown', onKey);
    go(0);
    _timer = setInterval(place, 150);                      // paneles que se abren, giros de pantalla
}

function end() {
    clearInterval(_timer);
    removeEventListener('keydown', onKey);
    _root?.remove();
    _n = -1; _said = '';
    try { localStorage.setItem(KEY, '1'); } catch { /* saldrá otra vez */ }
}

const onKey = e => { if (e.key === 'Escape') end(); };

function go(n) {
    if (STEPS[_n]?.key === 'atom') { $('ghost-cancel')?.click(); _close(); }       // si lo dejó a medias
    _n = n; _had = _world.atoms.size; _done = false;
    place();
    $('tourNext').focus({ preventScroll: true });
}

/** El paso del átomo va por partes según lo que ya hizo */
function stage(step) {
    if (step.key !== 'atom') return { text: step.key, at: step.at };
    if (_world.atoms.size > _had) _done = true;
    if (_done) return { text: 'atom_done', at: [] };
    const bar = $('ghost-bar');
    if (bar && bar.style.display !== 'none') return { text: 'atom_place', at: ['ghost-bar', 'fps-joystick'] };
    if (!$('elementSelector').classList.contains('hidden')) return { text: 'atom_pick', at: ['elementSelector'] };
    return { text: 'atom', at: step.at };
}

function place() {
    if (_world.mirror) return end();                       // entró a un salón: manda el maestro
    const step = STEPS[_n], { text, at } = stage(step), last = _n === STEPS.length - 1;
    const boxes = at.map($).map(seen).filter(Boolean).map(e => e.getBoundingClientRect());
    const say = [text, _n, t(`tour.${text}`)].join();
    if (say !== _said) {
        _said = say;
        $('tourCount').textContent = `${_n + 1} / ${STEPS.length}`;
        $('tourTitle').textContent = t(`tour.${step.key}_title`);
        $('tourText').textContent  = t(`tour.${text}`);
        $('tourSkip').textContent  = t('tour.skip');
        $('tourNext').textContent  = t(last ? 'tour.end' : 'tour.next');
        $('tourSkip').hidden = last;
    }
    _root.querySelector('.tour__block').hidden = !!step.free;

    // Todo oscuro menos lo señalado
    const W = innerWidth, H = innerHeight, hole = b => {
        const x = Math.max(2, b.left - PAD), y = Math.max(2, b.top - PAD), w = Math.min(W - 2, b.right + PAD) - x, h = Math.min(H - 2, b.bottom + PAD) - y;
        return [x, y, w, h];
    };
    const holes = boxes.map(hole), svg = _root.querySelector('svg');
    const path = ([x, y, w, h], r = Math.min(12, w / 2, h / 2)) => `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${2 * r - w}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - h}a${r} ${r} 0 0 1 ${r} ${-r}z`;
    const draw = `${W},${H},${step.free}` + holes.join('|');
    if (svg.dataset.draw !== draw) {
        svg.dataset.draw = draw;
        svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
        svg.innerHTML = `<path fill-rule="evenodd" fill="rgba(2,5,14,${step.free ? 0.35 : 0.72})" d="M0 0H${W}V${H}H0z${holes.map(h => path(h)).join('')}"/>${holes.map(h => `<path class="tour__ring" d="${path(h)}"/>`).join('')}`;
    }

    // El letrero, donde no tape lo señalado
    const w = _card.offsetWidth, h = _card.offsetHeight, top = ($('app-header')?.offsetHeight ?? 48) + GAP;
    const hit = (x, y) => holes.reduce((s, [a, b, c, d]) => s + Math.max(0, Math.min(x + w, a + c) - Math.max(x, a)) * Math.max(0, Math.min(y + h, b + d) - Math.max(y, b)), 0);
    const mid = holes.length ? holes[0][0] + holes[0][2] / 2 : W / 2, X = x => Math.max(GAP, Math.min(x, W - w - GAP)), Y = y => Math.max(GAP, Math.min(y, H - h - GAP));
    const spots = [[X(W / 2 - w / 2), top], [X(W / 2 - w / 2), Y(H / 2 - h / 2)]];
    for (const [a, b, c, d] of holes) spots.unshift([X(mid - w / 2), Y(b - h - GAP)], [X(mid - w / 2), Y(b + d + GAP)], [X(a - w - GAP), Y(b + d / 2 - h / 2)], [X(a + c + GAP), Y(b + d / 2 - h / 2)]);
    if (step.free && text !== 'atom') spots.unshift([X(W / 2 - w / 2), top]);
    const best = spots.reduce((p, q) => hit(...q) < hit(...p) - 1 ? q : p);
    _card.style.transform = `translate(${Math.round(best[0])}px, ${Math.round(best[1])}px)`;
}
