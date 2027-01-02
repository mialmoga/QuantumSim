/**
 * DecayPanel.js — Decaimiento radiactivo (botón ⏳ con un átomo de la cadena elegido)
 *
 *   un átomo    salta al siguiente isótopo, uno por uno o la cadena completa hasta el plomo
 *   cien        muchos átomos iguales: nadie sabe cuál sigue, pero siempre se va la mitad
 *
 * En un salón solo el maestro lo maneja; a los alumnos les llega lo que pasa.
 */

import { t, getLanguage } from '../data/i18n.js';
import { SoundEngine }    from '../audio/SoundEngine.js';
import { DecayView }      from '../renderer/DecayView.js';
import { setCheck }       from '../structures/Stage.js';
import { loadChain, nextStep, placeOf, isotopeOf, symbolOf, humanTime, decays } from '../nuclear/Decay.js';

const HALF  = 8;                 // segundos en pantalla que dura una vida media en el experimento
const MANY  = 100, FEW = 8;      // cuántos se ponen; desde cuántos vale la pena contarlos
const DIM   = { global: { bright: 0.5 } };       // de lejos los puntos se enciman y se queman a blanco
const FRESH = { color: '#ffc400', tuning: DIM }, SPENT = { color: '#2f6fd0', tuning: DIM };

const $ = id => document.getElementById(id);
let _ctx = null, _view = null, _chain = [], _atom = null, _busy = false, _auto = false, _said = null, _near = null;
let _test = null;                // { isotope, step, left:Set, n, t, on, curve }

const fill = (key, o) => Object.entries(o).reduce((s, [k, v]) => s.replace(`{${k}}`, v), t(key));
const time = s => { const h = humanTime(s); return `${h.n.toLocaleString(getLanguage() === 'en' ? 'en-US' : 'es-MX')} ${t('decay.' + h.unit)}`; };

export const DecayPanel = {

    /** @param {{world, qr, pool, clear, select, tell}} ctx — tell(datos): avisar al salón */
    async init(ctx) {
        _ctx  = ctx;
        _view = new DecayView(ctx);
        $('decayClose').addEventListener('click', () => this.close());
        $('decayGo').addEventListener('click', () => _go(false));
        $('decayAll').addEventListener('click', () => { if (_auto) { _auto = false; _show(); } else _go(true); });
        $('decayIn').addEventListener('click', _dive);
        $('decayMany').addEventListener('click', _place);
        $('decayRun').addEventListener('click', () => { if (_test) { _test.on = !_test.on; _show(); } });
        document.addEventListener('languageChanged', _show);
        _chain = await loadChain();
    },

    /** ¿Este átomo es de la cadena? Entonces hay botón ⏳ */
    knows: atom => !!atom && placeOf(atom) >= 0,

    toggle(atom) {
        if (!$('decayPanel').classList.contains('hidden')) return this.close();
        _atom = atom;
        _said = null;
        _count();
        $('nuclear-tuner-panel').classList.add('hidden');
        $('decayPanel').classList.remove('hidden');
        _show();
    },

    /** Desde una clase: con el primer átomo de la cadena que haya, sin tener que elegirlo */
    open() {
        const atom = [..._ctx.world.atoms.values()].find(a => nextStep(a));
        if (atom) this.toggle(atom);
    },

    /** Hay algo a medias: un toque afuera no debe cerrarlo */
    get busy() { return _busy || _auto || !!_test?.t; },

    close() {
        _auto = false;
        if (_test) _test.on = false;
        $('decayPanel').classList.add('hidden');
    },

    /** Cambió la selección */
    follow(atom) {
        if (_busy || $('decayPanel').classList.contains('hidden')) return;
        if (!this.knows(atom)) return _test ? undefined : this.close();
        if (atom !== _atom) { _atom = atom; _said = null; _show(); }
    },

    /** Lo que decidió el maestro, visto desde un alumno */
    watch(atom, mode) { SoundEngine.geiger(); return _view.play(atom, mode); },

    tick(dt) {
        _view?.tick(dt);
        if (!_view || $('decayPanel').classList.contains('hidden')) return;
        // El botón "ir al núcleo" aparece y desaparece según dónde esté la cámara
        const near = !_atom || _view.inside(_atom);
        if (near !== _near) { _near = near; _show(); }
        if (_test?.on) _run(Math.min(dt, 0.1));
    },
};

// ── Un átomo ────────────────────────────────────────────────────────────────

const _here = atom => !!atom && _ctx.world.atoms.has(atom.id);

async function _go(all) {
    if (_busy || !_here(_atom)) return;
    _auto = all;
    do {
        const step = nextStep(_atom);
        if (!step) break;
        _busy = true;
        _said = null;
        _show();
        try {
            const next = await _decay(_atom, step, null);
            if (!next) break;
            _atom = next;
            _said = step;
        } finally { _busy = false; }
        _show();
        if (_auto) await new Promise(r => setTimeout(r, 1900));    // que dé tiempo de leer
    } while (_auto && _here(_atom) && nextStep(_atom));
    _auto = false;
    _show();
}

/** Se ve, y luego el átomo es otro. @returns {Promise<Atom|null>} */
async function _decay(atom, step, look) {
    const { world, tell } = _ctx, inside = _view.inside(atom);
    SoundEngine.geiger();
    tell({ id: atom.id, mode: step.decay_mode, wait: inside });
    // El elemento nuevo se va cargando mientras se ve la animación
    await _view.play(atom, step.decay_mode);
    return _here(atom) ? world.transmute(atom, symbolOf(step.daughter), step.daughter, look) : null;
}

/** La cámara entra hasta el núcleo */
function _dive() {
    if (!_here(_atom)) return;
    const { qr } = _ctx, cam = qr.camera, atom = _atom;
    // El núcleo a media pantalla: queda aire para ver lo que sale
    const near = Math.min(17, Math.max(5.5, 2.7 / Math.tan(cam.fov * Math.PI / 360) / Math.min(1, cam.aspect)));
    const dir = cam.position.clone().sub(atom.position), d0 = Math.max(dir.length(), near), t0 = performance.now();
    dir.normalize();
    const go = now => {
        const k = Math.min(1, (now - t0) / 2600), s = k * k * (3 - 2 * k);
        if (!_here(atom)) return;
        qr.controls.target.copy(atom.position);
        cam.position.copy(atom.position).addScaledVector(dir, d0 * Math.pow(near / d0, s));   // parejo en cada escala
        qr.controls.update();
        if (k < 1) requestAnimationFrame(go);
    };
    requestAnimationFrame(go);
}

// ── Cien átomos ─────────────────────────────────────────────────────────────

/** Si en la escena ya hay muchos iguales al elegido, se cuentan esos */
function _count() {
    const step = _atom && nextStep(_atom);
    _test = null;
    if (!step) return;
    const same = [..._ctx.world.atoms.values()].filter(a => isotopeOf(a) === step.isotope);
    if (same.length >= FEW) _test = { step, left: new Set(same), n: same.length, t: 0, on: false, curve: [[0, same.length]] };
}

async function _place() {
    if (_busy || !_here(_atom)) return;
    const { world, qr, clear } = _ctx, isotope = isotopeOf(_atom), symbol = _atom.symbol;
    if (!nextStep(_atom)) return;
    _busy = true;
    _show();
    try {
        const gap = Math.max(260, (_atom.radius || 150) * 2.15), side = Math.sqrt(MANY), y0 = world.params.floorY + gap;
        document.getElementById('modeDesign')?.click();
        clear();
        setCheck('boxToggle', false);
        const mid = (side - 1) / 2;
        let first = null;
        for (let i = 0; i < MANY; i++) {
            const a = await world.addAtom(symbol, { x: (i % side - mid) * gap, y: y0 + Math.floor(i / side) * gap, z: 0 }, { frozen: true, isotope, look: FRESH });
            a.setCageVisible?.(false);
            first ??= a;
        }
        const w = side * gap, cam = qr.camera, y = y0 + mid * gap;
        const d = w * 0.52 / Math.min(1, cam.aspect) / Math.tan(cam.fov * Math.PI / 360);
        qr.controls.maxDistance = Math.max(qr.controls.maxDistance, d * 1.2);
        qr.controls.target.set(0, y, 0);
        cam.position.set(0, y, d);
        if (qr.scene.fog) qr.scene.fog.density = Math.min(qr.scene.fog.density, 0.4 / d);
        qr.controls.update();
        _atom = first;
        _said = null;
        _count();
    } finally { _busy = false; }
    $('decayPanel').classList.remove('hidden');
    _show();
}

function _run(dt) {
    const T = _test;
    T.t += dt;
    for (const a of [...T.left]) {
        if (!_here(a)) { T.left.delete(a); continue; }
        if (!decays(dt, HALF)) continue;
        T.left.delete(a);
        _decay(a, T.step, SPENT).then(next => { if (next && a === _atom) _atom = next; }).catch(e => console.warn('[DecayPanel]', e));
    }
    T.curve.push([T.t, T.left.size]);
    if (!T.left.size) T.on = false;
    _numbers();
    if (!T.on) _show();
}

function _numbers() {
    const T = _test;
    $('decayLeft').textContent = fill('decay.left', { x: T.left.size, n: T.n, h: (T.t / HALF).toFixed(1) });
    const c = $('decayCurve'), g = c.getContext('2d'), W = c.width, H = c.height, end = Math.max(HALF * 5, T.t);
    const X = s => 6 + s / end * (W - 12), Y = k => H - 6 - k / T.n * (H - 12);
    g.clearRect(0, 0, W, H);
    g.lineWidth = 1;
    g.strokeStyle = 'rgba(255,255,255,0.13)';
    g.beginPath();
    for (let h = HALF; h < end; h += HALF) { g.moveTo(X(h), 4); g.lineTo(X(h), H - 4); }
    g.stroke();
    // Lo que se espera
    g.setLineDash([6, 6]);
    g.lineWidth = 2;
    g.strokeStyle = 'rgba(255,255,255,0.4)';
    g.beginPath();
    for (let i = 0; i <= 60; i++) g.lineTo(X(end * i / 60), Y(T.n * Math.pow(2, -end * i / 60 / HALF)));
    g.stroke();
    g.setLineDash([]);
    // Lo que pasó
    g.lineWidth = 3;
    g.strokeStyle = FRESH.color;
    g.beginPath();
    for (const [s, k] of T.curve) g.lineTo(X(s), Y(k));
    g.stroke();
}

// ── Pantalla ────────────────────────────────────────────────────────────────

function _show() {
    if (!_chain.length || !_atom || $('decayPanel').classList.contains('hidden')) return;
    const many = !!_test, at = many ? _chain.indexOf(_test.step) : placeOf(_atom), step = _chain[at], iso = many ? step.isotope : isotopeOf(_atom);
    if (!step) return;
    $('decayName').textContent = iso;
    $('decayStep').textContent = step.daughter ? fill('decay.step', { x: at + 1, n: _chain.length - 1 }) : t('decay.end');

    const said = $('decaySaid');
    if (many)               said.textContent = fill('decay.many_note', { a: _test.step.isotope, b: _test.step.daughter });
    else if (_busy)         said.textContent = t(step.decay_mode === 'alpha' ? 'decay.alpha_now' : 'decay.beta_now');
    else if (_said)         said.textContent = fill(_said.decay_mode === 'alpha' ? 'decay.alpha_done' : 'decay.beta_done', { a: _said.isotope, b: _said.daughter });
    else                    said.textContent = step.daughter ? '' : t('decay.stable');
    $('decayWait').textContent = many ? fill('decay.many_real', { a: _test.step.isotope, x: time(_test.step.half_life_s) })
        : step.daughter ? fill('decay.wait', { a: iso, x: time(step.half_life_s) }) : '';

    $('decayPanel').classList.toggle('brief', _busy && !many);      // que no tape lo que está pasando
    const strip = $('decayChain');
    strip.hidden = many;
    strip.replaceChildren(..._chain.flatMap((s, i) => {
        const chip = document.createElement('span');
        chip.className = 'dk-chip' + (i < at ? ' was' : i === at ? ' now' : '');
        chip.textContent = s.isotope;
        if (!s.daughter) return [chip];
        const how = document.createElement('i');
        how.className = s.decay_mode === 'alpha' ? 'a' : 'b';
        how.textContent = s.decay_mode === 'alpha' ? 'α' : 'β';
        return [chip, how];
    }));

    $('decayOne').hidden = many;
    $('decayTest').hidden = !many;
    $('decayGo').disabled = _busy || !step.daughter;
    $('decayAll').disabled = !step.daughter || (_busy && !_auto);
    $('decayAll').textContent = t(_auto ? 'decay.stop' : 'decay.all');
    $('decayIn').hidden = many || _view.inside(_atom);
    $('decayMany').disabled = _busy || !step.daughter;
    if (many) {
        $('decayRun').textContent = t(_test.on ? 'decay.pause' : _test.t ? 'decay.go_on' : 'decay.run');
        $('decayRun').disabled = !_test.left.size;
        _numbers();
    }
}
