/**
 * HudPanel.js — El panel de temperatura e indicaciones: se arrastra de su barra y se pliega con un toque
 *
 * Guarda un lugar para vertical y otro para horizontal. Lo que se guarda es dónde lo dejó la
 * persona; al dibujarlo se ajusta para no salirse de la pantalla ni tapar el joystick.
 */

const KEY = 'qsim_hud', EDGE = 8, TABS = 44;                  // px · TABS: pestañas del lado derecho
const $ = id => document.getElementById(id);
let _hud, _bar, _body, _state = {};

const wide  = () => innerWidth > innerHeight ? 'wide' : 'tall';
const small = () => Math.min(innerWidth, innerHeight) < 500;
const save  = () => localStorage.setItem(KEY, JSON.stringify(_state));

export function initHudPanel() {
    [_hud, _bar, _body] = [$('temp-hud'), $('hudBar'), $('hudBody')];
    if (!_hud || !_bar) return;
    try { _state = JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { _state = {}; }
    _fold(_state.shut ?? small());

    let from = null;
    _bar.addEventListener('pointerdown', e => {
        const r = _hud.getBoundingClientRect();
        from = { x: e.clientX, y: e.clientY, dx: e.clientX - r.left, dy: e.clientY - r.top, moved: false };
        _bar.setPointerCapture(e.pointerId);
    });
    _bar.addEventListener('pointermove', e => {
        if (!from) return;
        if (!from.moved && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 7) return;
        from.moved = true;
        _hud.classList.add('temp-hud--drag');
        _put(e.clientX - from.dx, e.clientY - from.dy);
    });
    const end = e => {
        if (!from) return;
        const { moved } = from;
        from = null;
        _hud.classList.remove('temp-hud--drag');
        if (!moved) return;
        _bar.dataset.dragged = '1';                            // ese toque no lo pliega
        setTimeout(() => delete _bar.dataset.dragged, 60);
        const r = _hud.getBoundingClientRect();
        _state[wide()] = [Math.round(r.left), Math.round(r.top - _shift())];
        save();
        _place();
    };
    _bar.addEventListener('pointerup', end);
    _bar.addEventListener('pointercancel', end);
    _bar.addEventListener('click', () => {                     // también con teclado
        if (_bar.dataset.dragged) return;
        _state.shut = !_state.shut;
        save();
        _fold(_state.shut);
        _place();
    });
    addEventListener('resize', _place);
    new ResizeObserver(_place).observe(_hud);
    _place();
}

/** Lo último que pasó, para la línea plegada. '' lo borra */
export function hudSays(text) { const el = $('hudLast'); if (el) el.textContent = text; }

function _fold(shut) {
    _state.shut = shut;
    _hud.classList.toggle('temp-hud--shut', shut);
    _bar.setAttribute('aria-expanded', String(!shut));
    document.body.classList.toggle('hud-shut', shut);        // plegado ya dice lo último: el letrero de abajo sobra en pantalla chica
}

/** La barra de clase empuja el panel hacia abajo (css: translateY) */
function _shift() { const m = getComputedStyle(_hud).transform; return m === 'none' ? 0 : new DOMMatrix(m).m42; }

function _put(x, y) {
    const w = _hud.offsetWidth, down = _shift(), top = ($('app-header') ?? document.querySelector('header'))?.offsetHeight ?? 48;
    x = Math.max(EDGE, Math.min(x, innerWidth - w - EDGE));
    y = Math.max(top + 4 + down, Math.min(y, innerHeight - _bar.offsetHeight - EDGE));
    _hud.style.left = `${x}px`;
    _hud.style.top  = `${y - down}px`;
    return [x, y, w];
}

function _place() {
    if (!_hud.offsetWidth || _hud.classList.contains('temp-hud--drag')) return;      // oculto o en la mano
    const down = _shift(), mine = _state[wide()];
    const first = wide() === 'wide' && innerHeight < 500 ? [innerWidth - _hud.offsetWidth - TABS, 0] : [12, 0];
    let [x, y, w] = _put(mine ? mine[0] : first[0], (mine ? mine[1] : 0) + down);

    const joy = $('fps-joystick')?.getBoundingClientRect(), head = _bar.offsetHeight;
    let floor = innerHeight - EDGE;
    if (joy?.width && x < joy.right + EDGE && x + w > joy.left - EDGE) {
        const above = joy.top - EDGE - y;
        // Arriba del joystick cabe si queda lugar; si no, a su derecha
        if (above >= (_state.shut ? head + 2 : head + 110)) floor = joy.top - EDGE;
        else if (y < joy.bottom + EDGE) [x, y] = _put(joy.right + EDGE, y);
    }
    const up = $('dockElements')?.getBoundingClientRect();     // la flecha de abajo tampoco se tapa
    if (up?.width && x < up.right + EDGE && x + w > up.left - EDGE) floor = Math.min(floor, up.top - EDGE);
    // Y si abajo no cabe abierto, que suba
    const need = Math.min(_state.shut ? 0 : _body.scrollHeight, 150);
    if (floor - y - head < need) y = _put(x, floor - head - need)[1];
    const room = Math.max(60, floor - y - head - 4);
    _body.style.maxHeight = `${room}px`;
    _body.classList.toggle('temp-hud__body--long', _body.scrollHeight > room + 1);
}
