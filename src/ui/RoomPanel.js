/**
 * RoomPanel.js — Abrir un salón o entrar a uno
 *
 * Presentarse es un ida y vuelta de códigos QR: quien está adentro muestra el suyo, el
 * nuevo lo lee y enseña su respuesta. Cualquiera que ya esté adentro puede meter a otro.
 * La red vive en src/net/Room.js y el mundo compartido en src/net/WorldSync.js.
 */

import { DecayPanel } from './DecayPanel.js';
import { Room }                       from '../net/Room.js';
import { QrCamera, drawQR }           from '../net/QrCamera.js';
import { TeacherSync, StudentSync, sendBig } from '../net/WorldSync.js';
import { captureScene, restoreScene, parseClass } from '../data/SceneFile.js';
import { ClassStore }                 from '../data/ClassStore.js';
import { Looks }                      from '../data/Looks.js';
import { bondSpark }                  from './spark.js';
import { t }                          from '../data/i18n.js';

const $ = id => document.getElementById(id);
const NAME = 'qsim_nombre';
let _ctx = null, _room = null, _sync = null, _cam = null, _facing = 'user', _read = null;
let _before = null, _waiting = null, _lesson = null, _timer = null, _classRev = -1, _lock = null;

export const RoomPanel = {

    /** El maestro hizo decaer un átomo: que los alumnos también lo vean */
    decay(data) { if (_room?.teacher) _room.broadcast('decay', data); },

    /** @param {{world, qr, clear, classes, gesture}} ctx — classes: ClassPanel */
    init(ctx) {
        _ctx = ctx;
        _cam = new QrCamera($('meetCam'));
        $('roomOpen').addEventListener('click', () => _begin(true));
        $('roomJoin').addEventListener('click', () => _begin(false));
        $('roomBring').addEventListener('click', _bring);
        $('roomClose').addEventListener('click', _leave);
        $('mirrorBring').addEventListener('click', _bring);
        $('mirrorExit').addEventListener('click', _leave);
        $('mirrorBack').addEventListener('click', _enter);
        $('mirrorFollow').addEventListener('click', () => {
            _sync.follow = !_sync.follow;
            $('mirrorFollow').classList.toggle('active', _sync.follow);
        });
        $('mirrorSolo').addEventListener('click', () => (_sync.solo ? _sync.comeBack() : _sync.goSolo()));
        $('mirrorPlay').addEventListener('click', () => _sync.play(document.body.dataset.mode !== 'sim'));
        $('mirrorHand').addEventListener('click', () => $('gestureBtn').click());
        $('mirrorText').addEventListener('click', () => $('mirrorBar').classList.toggle('class-bar--short'));
        $('meetFlip').addEventListener('click', () => { _facing = _facing === 'user' ? 'environment' : 'user'; _look(); });
        $('meetCancel').addEventListener('click', () => { _part(); if (_room && !_room.teacher && !_sync) _leave(); });
        $('meetName').value = _saved();
        new ResizeObserver(() => { if (_sync && !_room?.teacher) document.body.style.setProperty('--class-h', `${$('mirrorBar').offsetHeight + 8}px`); }).observe($('mirrorBar'));
        document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && _room && _awake());
        document.addEventListener('languageChanged', () => { _people.key = null; _state(); if (_room?.teacher) _people(); });
    },

    /** La mano de este dispositivo, venga del maestro o de quien pasó al pizarrón */
    hand(points, atom) { _sync?.setHand(points, atom); },
    tick(dt) { if (_room?.teacher) _sync?.tick(dt); },
    get meeting() { return !$('meet').classList.contains('hidden'); },
};

const _saved = () => { try { return localStorage.getItem(NAME) ?? ''; } catch { return ''; } };
async function _awake() { try { _lock = await navigator.wakeLock?.request('screen'); } catch { /* la pantalla se podrá apagar */ } }

// ── Entrar y salir ──────────────────────────────────────────────────────────

async function _begin(teacher) {
    if (_room) return;
    if (!globalThis.RTCPeerConnection || !navigator.mediaDevices) { _ctx.classes.note(t('room.unsupported'), true); return; }
    const name = await _askName(teacher);
    if (name === null) return;
    _room = new Room({ teacher, name });
    globalThis.QSimRoom = { room: _room, read: text => _read?.(text), get sync() { return _sync; } };
    _listen(_room);
    _awake();
    if (teacher) {
        _sync = new TeacherSync({ ..._ctx, room: _room, lesson: () => _ctx.classes.lesson() });
        _room.addEventListener('message', e => { if (e.detail.kind === 'need') _shareClass(e.detail.from); });
        _timer = setInterval(() => { _room.ping(); if (_ctx.classes.rev !== _classRev) _shareClass(null); }, 1000);
        document.body.classList.add('teaching');
        _people();
        _bring();
    } else _enter();
}

/** El nombre se pide en la misma pantalla del código */
function _askName(teacher) {
    _open(t(teacher ? 'room.open' : 'room.join'), t(teacher ? 'room.open_help' : 'room.join_help'), {});
    $('meetForm').hidden = false;
    $('meetName').placeholder = t(teacher ? 'room.teacher' : 'room.student');
    $('meetName').focus();
    return new Promise(ok => {
        const done = v => { $('meetForm').onsubmit = null; $('meetCancel').removeEventListener('click', no); $('meetForm').hidden = true; if (v === null) _part(); ok(v); };
        const no = () => done(null);
        $('meetCancel').addEventListener('click', no);
        $('meetForm').onsubmit = e => {
            e.preventDefault();
            const v = $('meetName').value.trim();
            try { localStorage.setItem(NAME, v); } catch { /* no se recordará */ }
            done(v || $('meetName').placeholder);
        };
    });
}

async function _leave() {
    const teacher = _room?.teacher, back = _before;
    clearInterval(_timer);
    _part();
    _sync?.stop();
    _room?.close();
    _lock?.release?.().catch(() => {});
    _room = _sync = _before = _waiting = _lesson = _lock = null;
    _classRev = -1;
    document.body.classList.remove('teaching');
    $('roomPeople').replaceChildren();
    $('mirrorFollow').classList.remove('active');
    if (!teacher) {
        _ctx.clear();
        if (back) await restoreScene(_ctx, back);
        Looks.useScene(null);
    }
    _state();
}

// ── Presentarse ─────────────────────────────────────────────────────────────

function _open(title, help, { code = null, read = null, big = false }) {
    $('meet').classList.remove('hidden');
    $('meetTitle').textContent = title;
    $('meetHelp').textContent = help;
    _note('');
    $('meetQr').hidden = !code;
    if (code) drawQR($('meetQr'), code);
    $('meetCamBox').hidden = $('meetFlip').hidden = !read;
    $('meetCamBox').classList.toggle('big', big);
    _read = read;
    if (read) _look(); else _cam.stop();
}
function _part() { _cam.stop(); _read = null; $('meet').classList.add('hidden'); }
function _note(text, bad = false) { $('meetNote').textContent = text; $('meetNote').classList.toggle('bad', bad); }
function _look() {
    _cam.start(_facing, _read).catch(e => _note(e.name === 'NotAllowedError' ? t('room.no_camera') : `${t('room.camera_error')} (${e.name})`, true));
}
const _buzz = () => navigator.vibrate?.(80);
/** Un código a la vez; fn dice si ya era el bueno */
const _once = fn => { let busy = false; return text => { if (!busy) { busy = true; Promise.resolve(fn(text)).then(ok => { busy = !!ok; }); } return false; }; };

async function _bring() {
    if (!_room?.inside) return;
    _facing = 'user';
    const code = await _room.invite();
    _waiting = null;
    _open(t('room.bring'), t('room.bring_help'), { code, read: _once(async text => {
        try {
            const who = await _room.accept(text);
            _buzz(); _cam.stop();
            if (!_room.expecting) return true;                      // ya conectó
            _waiting = _room.expecting;
            _note(t('room.connecting').replace('{x}', who || '…'));
            return true;
        } catch (e) { if (e.message === 'ajeno') _note(t('room.old_code'), true); return false; }
    }) });
}

function _enter() {
    _facing = 'environment';
    _open(t('room.join'), t('room.scan_help'), { big: true, read: _once(async text => {
        try {
            const answer = await _room.join(text);
            _buzz(); _cam.stop();
            _open(t('room.show'), t('room.show_help'), { code: answer });
            return true;
        } catch (e) { if (e.message !== 'codigo') console.warn('[RoomPanel]', e); return false; }
    }) });
}

// ── Lo que pasa ─────────────────────────────────────────────────────────────

function _listen(room) {
    const on = (k, f) => room.addEventListener(k, e => { if (room === _room) f(e.detail); });
    on('in', () => {
        _part(); bondSpark();
        if (!_sync) {
            _ctx.classes.close();
            _before = _ctx.world.atoms.size ? captureScene(_ctx) : null;
            _sync = new StudentSync({ ..._ctx, room, onLesson: l => { _lesson = l; _state(); }, onClass: _keepClass, onDecay: (a, mode) => DecayPanel.watch(a, mode),
                onState: () => { if (!_sync.atBoard && _ctx.gesture.isActive) $('gestureBtn').click(); _state(); } });
        }
        _state();
    });
    on('direct', _state);
    on('out', _state);
    on('roster', _people);
    on('linked', ({ id }) => { if (id === room.expecting) { room.expecting = _waiting = null; _part(); bondSpark(); } });
    on('failed', async ({ name }) => {
        const text = t('room.failed').replace('{x}', name || '…');
        if (_waiting) { _waiting = null; await _bring(); } else if (!room.inside) _enter(); else return;
        _note(text, true);
    });
}

/** La clase que se presenta le queda guardada a cada alumno */
function _shareClass(id) {
    const c = _ctx.classes.shared();
    if (id === null) _classRev = _ctx.classes.rev;
    if (c) sendBig(_room, id, 'class', c);
}
function _keepClass(c) {
    try { ClassStore.save(parseClass(JSON.stringify(c))).catch(e => console.warn('[RoomPanel]', e)); } catch (e) { console.warn('[RoomPanel] clase', e.message); }
}

function _state() {
    const inRoom = !!_room;
    $('roomEnter').hidden = inRoom;
    $('roomInside').hidden = !_room?.teacher;
    if (!_sync || _room.teacher) return;
    const out = !_room.inside, { solo, atBoard, board } = _sync;
    $('mirrorBack').hidden   = !out;
    $('mirrorBring').hidden  = out;
    $('mirrorFollow').hidden = out || solo || atBoard;
    $('mirrorSolo').hidden   = out && !solo;
    $('mirrorSolo').lastElementChild.textContent = t(solo ? 'room.come_back' : 'room.solo');
    $('mirrorPlay').hidden   = $('mirrorHand').hidden = out || !atBoard;
    if (atBoard && _sync.follow) $('mirrorFollow').click();
    $('mirrorTitle').textContent = out ? t('room.lost') : _lesson ? `${_lesson.i}/${_lesson.n} ${_lesson.title}` : t('room.live');
    if (!out && solo) $('mirrorTitle').textContent = t('room.solo_on');
    $('mirrorNote').textContent  = out ? t('room.lost_help') : _lesson?.note ?? '';
    $('mirrorHow').textContent   = out ? '' : atBoard ? t('room.you_board') : board ? t('room.at_board').replace('{x}', board.name) : _room.direct ? (_room.friend ? t('room.direct_by').replace('{x}', _room.friend) : t('room.direct')) : t('room.through').replace('{x}', _room.friend);
}

const _how = p => p.gone ? t('room.gone') : [p.by && t('room.by').replace('{x}', p.by), !p.direct && t('room.relayed'), p.ms !== null && `${p.ms} ms`].filter(Boolean).join(' · ');

function _people() {
    const key = JSON.stringify([..._room.people.values()].map(p => [p.id, p.name, p.by, p.direct, !!p.gone])) + _sync?.board?.id;
    if (key === _people.key && $('roomPeople').childElementCount) {                  // solo cambiaron los milisegundos
        for (const p of _room.people.values()) { const s = $('roomPeople').querySelector(`[data-id="${p.id}"] small`); if (s) s.textContent = _how(p); }
        return;
    }
    _people.key = key;
    const all = [..._room.people.values()], here = all.filter(p => !p.gone).length;
    $('roomCount').textContent = t(here === 1 ? 'room.one_inside' : 'room.n_inside').replace('{n}', here);
    $('collapseClass').dataset.count = here || '';
    $('roomPeople').replaceChildren(...all.map(p => {
        const li = document.createElement('li'), a = document.createElement('span'), b = document.createElement('small');
        a.textContent = p.name || '—';
        li.dataset.id = p.id;
        b.textContent = _how(p);
        li.classList.toggle('gone', !!p.gone);
        const on = _sync?.board?.id === p.id, go = document.createElement('button');
        if (on && p.gone) _sync.setBoard(null);
        go.className = 'btn-sm' + (on && !p.gone ? ' active' : '');
        go.textContent = `✋ ${t(on && !p.gone ? 'room.take_board' : 'room.give_board')}`;
        go.disabled = !!p.gone;
        go.addEventListener('click', () => { _sync.setBoard(on ? null : { id: p.id, name: p.name }); _people(); });
        li.append(a, b, go);
        return li;
    }));
    _state();
}
