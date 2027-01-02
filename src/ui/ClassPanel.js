/**
 * ClassPanel.js — La clase: escenas con título y nota, como diapositivas vivas
 *
 *   Panel   biblioteca de clases y editor (el maestro)
 *   Barra   presentar o repasar: anterior, siguiente, reiniciar (todos)
 *
 * Todo cambio se guarda solo en este dispositivo. El archivo .qsim es para llevarla a otro.
 */

import { captureScene, restoreScene, newClass, parseClass, downloadClass } from '../data/SceneFile.js';
import { ClassStore } from '../data/ClassStore.js';
import { Looks }      from '../data/Looks.js';
import { t, getLanguage } from '../data/i18n.js';
import { AddPanel }   from './AddPanel.js';
import { DecayPanel } from './DecayPanel.js';
import { PhotoPanel } from './PhotoPanel.js';

const $ = id => document.getElementById(id), TOUR = 'conoceqsim01';   // la clase del tutorial: no se guarda entre las tuyas
let _ctx = null, _class = null, _at = -1, _busy = false, _before = null, _saving = null, _ready = null, _pairs = null, _folded = false;

export const ClassPanel = {

    /** @param {{world, qr, clear: () => void, close: () => void}} ctx — close: cierra los demás paneles */
    init(ctx) {
        _ctx = ctx;
        $('collapseClass').addEventListener('click', () => {
            if ($('classPanel').classList.contains('hidden')) { ctx.close(); $('classPanel').classList.remove('hidden'); _draw(); }
            else _hide();
        });
        $('classClose').addEventListener('click', _hide);
        $('classBack').addEventListener('click', () => {
            _flush();
            _class = null; _at = -1; _before = null;
            document.body.classList.remove('presenting');
            Looks.useScene(null);
            _draw();
        });
        $('classNew').addEventListener('click', () => { _class = newClass(''); _draw(); $('classTitle').focus(); });
        $('classOpen').addEventListener('click', () => $('classFile').click());
        $('classFile').addEventListener('change', _open);
        $('classTitle').addEventListener('input', e => { _class.title = e.target.value; _save(); });
        $('classCapture').addEventListener('click', () => _capture(-1));
        $('classExport').addEventListener('click', () => { _flush(); downloadClass(_class); });
        $('classPresent').addEventListener('click', () => _show(0, true));

        $('barPrev').addEventListener('click', () => _show(_at - 1, true));
        $('barNext').addEventListener('click', () => _show(_at + 1, true));
        $('barTrip').addEventListener('click', () => { const s = _class?.scenes[_at]; if (s?.trip && !_busy) {
            const panel = { decay: DecayPanel, photo: PhotoPanel }[s.trip];
            if (!panel) return AddPanel.trip(s.trip);
            _folded ||= !$('classBar').classList.contains('class-bar--short');
            $('classBar').classList.add('class-bar--short');         // deja ver; tocando el título vuelve la nota
            panel.open();
        } });
        $('barReset').addEventListener('click', () => _show(_at, true));
        $('barText').addEventListener('click', () => { $('classBar').classList.toggle('class-bar--short'); });
        $('barEdit').addEventListener('click', () => { ctx.close(); $('classPanel').classList.remove('hidden'); _draw(); });
        $('barExit').addEventListener('click', _exit);

        new ResizeObserver(() => document.body.style.setProperty('--class-h', `${$('classBar').offsetHeight + 8}px`)).observe($('classBar'));
        document.addEventListener('languageChanged', async () => { await _speak(_class); _draw(); _bar(); });
        addEventListener('pagehide', _flush);
    },
    hide: () => _hide(),
    note: (text, bad) => _note(text, bad),
    /** Al entrar a un salón: se cierra lo que hubiera abierto */
    close() { PhotoPanel.close(); _flush(); _class = null; _at = -1; _before = null; document.body.classList.remove('presenting'); Looks.useScene(null); _hide(); },

    // Para el tutorial (Tour.js)
    /** Deja el panel en la lista de clases */
    home() { _flush(); _class = null; _at = -1; _before = null; _draw(); },
    /** Lo que está abierto ahora */
    get now() { return { tour: _class?.id === TOUR, scenes: _class ? _class.scenes.length : -1, at: _at }; },

    // Para el salón
    rev: 0,                                            // sube cuando cambia la clase que se presenta
    lesson() {
        const s = document.body.classList.contains('presenting') && _class?.scenes[_at];
        return s ? { title: _name(s, _at), note: s.note, i: _at + 1, n: _class.scenes.length } : null;
    },
    shared: () => (document.body.classList.contains('presenting') ? _class : null),
};

function _hide() { $('classPanel').classList.add('hidden'); _note(''); }
function _note(text, bad = false) { $('classNote').textContent = text; $('classNote').classList.toggle('bad', bad); }

// ── Guardado automático ─────────────────────────────────────────────────────

function _save() {
    clearTimeout(_saving);
    _saving = setTimeout(_flush, 600);
}
function _flush() {
    if (!_saving) return;
    clearTimeout(_saving);
    _saving = null;
    // Una clase recién creada y vacía no vale la pena guardarla
    ClassPanel.rev++;
    if (_class && _class.id !== TOUR && (_class.scenes.length || _class.title.trim()))
        ClassStore.save(_class).catch(e => { console.error('[ClassPanel]', e); _note(t('class.not_saved'), true); });
}

// ── Panel ───────────────────────────────────────────────────────────────────

const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls ?? '', ...(text !== undefined && { textContent: text }) });
function button(text, title, fn, cls = 'btn-sm') {
    const b = el('button', cls, text);
    b.title = title;
    b.setAttribute('aria-label', title);
    b.addEventListener('click', fn);
    return b;
}
/** Borrar pide un segundo toque */
function trash(fn) {
    const b = button('🗑', t('class.delete'), () => {
        if (b._sure) return fn();
        b._sure = true;
        b.textContent = t('class.sure');
        setTimeout(() => { b._sure = false; b.textContent = '🗑'; }, 3000);
    });
    return b;
}
const _count = n => t(n === 1 ? 'class.one_scene' : 'class.n_scenes').replace('{n}', n);
const _name  = (s, i) => s.title || `${t('class.scene')} ${i + 1}`;

async function _draw() {
    if ($('classPanel').classList.contains('hidden')) return;
    $('classLibrary').hidden = !!_class;
    $('classEditor').hidden  = !_class;
    $('classBack').hidden    = !_class;
    if (!_class) return _drawLibrary();

    if (document.activeElement !== $('classTitle')) $('classTitle').value = _class.title;
    $('classExport').disabled = $('classPresent').disabled = !_class.scenes.length;
    $('classEmpty').hidden = _class.scenes.length > 0;
    $('classScenes').replaceChildren(..._class.scenes.map((s, i) => {
        const row = el('div', 'class-scene' + (i === _at ? ' class-scene--on' : ''));
        const img = el(s.thumb ? 'img' : 'div', 'class-thumb');
        if (s.thumb) { img.src = s.thumb; img.alt = ''; }
        const title = Object.assign(el('input', 'class-field'), { value: s.title, placeholder: `${t('class.scene')} ${i + 1}`, maxLength: 120 });
        const note  = Object.assign(el('textarea', 'class-field'), { value: s.note, placeholder: t('class.note'), rows: 2, maxLength: 2000 });
        title.addEventListener('input', () => { s.title = title.value; _save(); _bar(); });
        note.addEventListener('input',  () => { s.note = note.value; _save(); _bar(); });
        const tools = el('div', 'class-tools');
        const move = d => { _class.scenes.splice(i + d, 0, ..._class.scenes.splice(i, 1)); _at = _at === i ? i + d : _at === i + d ? i : _at; _save(); _draw(); _bar(); };
        const up = button('↑', t('class.up'), () => move(-1)), down = button('↓', t('class.down'), () => move(1));
        up.disabled = i === 0; down.disabled = i === _class.scenes.length - 1;
        tools.append(button(`👁 ${t('class.view')}`, t('class.view'), () => _show(i, false)), button(`📸 ${t('class.update')}`, t('class.update_hint'), () => _capture(i)), up, down,
            trash(() => { _class.scenes.splice(i, 1); if (_at >= i) _at--; _save(); _draw(); _bar(); }));
        const body = el('div', 'class-body');
        body.append(title, note);
        row.append(img, body, tools);
        return row;
    }));
}

async function _drawLibrary() {
    let all = [];
    try { all = await ClassStore.list(); } catch (e) { console.error('[ClassPanel]', e); _note(t('class.no_storage'), true); }
    const titles = new Map(await Promise.all(all.map(async c => [c, (await _words(c.id))?.get(c.title) ?? c.title])));
    $('classList').replaceChildren(...all.map(c => {
        const row = el('div', 'class-item'), open = el('button', 'class-item__open');
        open.append(el('b', '', titles.get(c) || t('class.untitled')), el('span', '', _count(c.scenes.length)));
        open.addEventListener('click', async () => { _class = c; _at = -1; await _speak(c); _draw(); });
        row.append(open, trash(async () => { await ClassStore.remove(c.id); _drawLibrary(); }));
        return row;
    }));
    $('classNone').hidden = all.length > 0;
    _drawReady(all);
}

/** Las que vienen con QSim (carpeta clases/). Al abrir una se guarda copia aquí, para poder cambiarla */
async function _drawReady(mine) {
    try { _ready ??= await (await fetch('./clases/index.json')).json(); } catch { return; }
    const left = await Promise.all(_ready.filter(c => !mine.some(m => m.id === c.id))
        .map(async c => ({ ...c, title: (await _words(c.id))?.get(c.title) ?? c.title })));
    $('classReadyBox').hidden = !left.length;
    $('classReady').replaceChildren(...left.map(c => {
        const row = el('div', c.tour ? 'class-item class-item--tour' : 'class-item'), open = el('button', 'class-item__open');
        open.append(el('b', '', c.tour ? `👋 ${c.title}` : c.title), el('span', '', c.tour ? t('class.tour') : _count(c.scenes)));
        open.addEventListener('click', async () => {
            open.disabled = true;
            try { _class = parseClass(await (await fetch(`./clases/${c.file}`)).text()); _at = -1; await _speak(_class); _save(); _flush(); _draw(); if (c.tour) document.dispatchEvent(new CustomEvent('class:tour')); }
            catch (err) { console.info('[ClassPanel]', err.message); open.disabled = false; _note(t('class.cant_ready'), true); }
        });
        row.append(open);
        return row;
    }));
}

/**
 * Las clases de QSim van en el idioma de la pantalla. clases/en.json trae pares [español, inglés]:
 * se cambia solo el texto que sigue igual al original; lo que el maestro escribió no se toca.
 */
async function _speak(c) {
    const words = c && await _words(c.id);
    if (!words) return;
    const say = s => words.get(s) ?? s;
    let changed = false;
    for (const [o, k] of [[c, 'title'], ...c.scenes.flatMap(s => [[s, 'title'], [s, 'note']])])
        if (say(o[k]) !== o[k]) { o[k] = say(o[k]); changed = true; }
    if (changed && c === _class) { ClassPanel.rev++; _save(); }
}
async function _words(id) {
    try { _pairs ??= await (await fetch('./clases/en.json')).json(); } catch { return null; }
    const en = getLanguage() === 'en';
    return Object.hasOwn(_pairs, id) ? new Map(_pairs[id].map(([a, b]) => (en ? [a, b] : [b, a]))) : null;
}

// ── Escenas ─────────────────────────────────────────────────────────────────

function _capture(i) {
    if (!_ctx.world.atoms.size) return _note(t('class.nothing'), true);
    const now = captureScene(_ctx);
    if (i < 0) { _class.scenes.push({ title: '', note: '', ...now }); _at = _class.scenes.length - 1; }
    else { Object.assign(_class.scenes[i], now); _at = i; }
    _save();
    _draw();
    _bar();
    _note(t(i < 0 ? 'class.captured' : 'class.updated').replace('{x}', _name(_class.scenes[_at], _at)));
}

/** @param {boolean} present — cerrar el panel y dejar la barra */
async function _show(i, present) {
    const s = _class?.scenes[i];
    if (!s || _busy) return;
    _busy = true;
    DecayPanel.close();
    PhotoPanel.close();
    if (_folded) { $('classBar').classList.remove('class-bar--short'); _folded = false; }
    $('classBar').classList.add('class-bar--busy');
    // Lo que había antes de abrir la clase se devuelve al salir
    if (_at < 0 && !_before && _ctx.world.atoms.size) _before = captureScene(_ctx);
    try {
        if (s.trip === 'photo') PhotoPanel.hush();
        await restoreScene(_ctx, s);
        _at = i;
        if (present) {
            if (!document.body.classList.contains('presenting')) ClassPanel.rev++;
            document.body.classList.add('presenting');
            _hide();
        }
        _note('');
    } catch (e) {
        console.error('[ClassPanel]', e);
        _note(t('class.cant_show'), true);
    } finally {
        _busy = false;
        $('classBar').classList.remove('class-bar--busy');
        _draw();
        _bar();
    }
}

function _bar() {
    const s = _class?.scenes[_at];
    if (!document.body.classList.contains('presenting')) return;
    if (!s) return _exit();
    $('barCount').textContent = `${_at + 1}/${_class.scenes.length}`;
    $('barTitle').textContent = _name(s, _at);
    $('barNote').textContent  = s.note;
    $('barTrip').hidden = !s.trip;
    if (s.trip) $('barTrip').textContent = t(`class.trip_${s.trip}`);
    $('barPrev').disabled = _at === 0;
    $('barNext').disabled = _at === _class.scenes.length - 1;
}

async function _exit() {
    if (_busy) return;
    DecayPanel.close();
    PhotoPanel.close();
    document.body.classList.remove('presenting');
    _at = -1;
    const back = _before;
    _before = null;
    if (back) { _busy = true; try { await restoreScene(_ctx, back); } finally { _busy = false; } }
    Looks.useScene(null);
    _draw();
}

/** Abrir un archivo: se guarda en este dispositivo y empieza por la primera escena */
async function _open(e) {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
        const c = parseClass(await file.text());
        _flush();
        _class = c;
        _at = -1;
        _save();
        _flush();
        if (c.scenes.length) await _show(0, true); else _draw();
    } catch (err) { console.info('[ClassPanel]', err.message); _note(t('class.bad_file'), true); }
}
