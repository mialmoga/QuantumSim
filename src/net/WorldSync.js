/**
 * WorldSync.js — El mundo del maestro en la pantalla de cada alumno
 *
 * Solo el maestro calcula física. A los alumnos les llegan dos cosas:
 *   cambios    (canal seguro, numerados)  átomos y enlaces que aparecen, desaparecen o
 *              cambian: iones, dobles enlaces, apariencias
 *   posiciones (canal rápido, 15 por segundo)  si se pierde un cuadro, llega el siguiente
 *
 * La mano viaja como 21 puntos. Quien pasa al pizarrón manda lo que quiere mover, y es el
 * maestro quien lo mueve: así todos ven lo mismo, incluido él.
 *
 * Cada cuadro dice a qué número de cambios corresponde, así una posición nunca se le
 * aplica a otro átomo. Si a un alumno le falta un número, pide todo de nuevo.
 */

import * as THREE from 'three';
import { Looks }  from '../data/Looks.js';
import { stillOn } from '../physics/Still.js';
import { airOn }   from '../physics/Syringe.js';
import { filterOn } from '../physics/Filter.js';
import { jarsOn }   from '../physics/Jars.js';
import { readControls, restoreControls, applyCamera, captureScene, restoreScene } from '../data/SceneFile.js';
import { HandView } from '../renderer/HandView.js';

const F_ATOMS = 1, F_HAND = 2, F_CAMERA = 3;
const TEACHER = 0, BOARD = 1;  // de quién es la mano
const NONE    = 0xffff;
const SCALE   = 4;             // posiciones en cuartos de pm: ±8191 pm caben en 16 bits
const CHUNK   = 48000;         // letras por mensaje: lo grande va en pedazos
const RATE    = n => n <= 300 ? 15 : n <= 700 ? 10 : 6;      // cuadros por segundo según el tamaño

const HAND_MS = 1000 / 15;
const LEASE   = 1200;          // ms sin noticias de quien agarra: se suelta

const r1 = v => Math.round(v * 10) / 10;
const xyz = v => [r1(v.x), r1(v.y), r1(v.z)];

// ── Maestro ─────────────────────────────────────────────────────────────────

export class TeacherSync {

    /** @param {{world, qr, room, lesson: () => Object}} o — lesson: qué escena de la clase se presenta */
    constructor({ world, qr, room, lesson }) {
        Object.assign(this, { world, qr, room, lesson });
        this.v      = 0;
        this._atoms = new Map();       // id → { q, look } como lo tienen los alumnos
        this._order = [];              // átomos, en el orden de los cuadros
        this._bonds = new Map();       // id → orden
        this._sent  = {};              // último valor mandado de cada cosa suelta
        this._next  = 0;
        this.board  = null;            // { id, name } de quien pasó al pizarrón
        this._hands = [null, null];    // última mano del maestro y del pizarrón: { p, atom, new }
        this._boardHand = new HandView(qr.scene, 0xa8ffcf);
        this._ears  = e => this._hear(e.detail);
        room.addEventListener('message', this._ears);
        this._feed = world.reactions.onReaction;
        world.reactions.onReaction = r => { this._feed?.(r); room.broadcast('reaction', r); };
        this._timer = setInterval(() => this._tick(), 1000 / 30);
    }

    stop() {
        clearInterval(this._timer);
        this.room.removeEventListener('message', this._ears);
        this.world.reactions.onReaction = this._feed;
        this.setBoard(null);
        this._boardHand.dispose();
    }

    tick(dt) { this._boardHand.tick(dt); }

    // ── Manos y pizarrón ──────────────────────────────────────────────────

    /** La mano del maestro. @param {Float32Array|null} p — 63 números en pm */
    setHand(p, atom) { this._hands[TEACHER] = { p, atom, fresh: true }; }

    /** @param {{id, name}|null} who */
    setBoard(who) {
        this._letGo();
        this._hands[BOARD] = { p: null, atom: null, fresh: true };
        this._boardHand.set(null);
        this.board = who;
    }

    _hear({ from, kind, data }) {
        if (kind === 'need') return this._everything(from);
        if (kind === 'solo') return sendBig(this.room, from, 'scene', captureScene(this, true));
        if (from !== this.board?.id) return;
        if (kind === 'grab' && Array.isArray(data?.p) && data.p.length === 3 && data.p.every(Number.isFinite)) {
            const a = this.world.atoms.get(data.id);
            if (!a || !this._atoms.has(a.id)) return;
            if (this._grip?.atom !== a) { this._letGo(); this.world.hold(a); }
            this._grip = { atom: a, to: new THREE.Vector3(...data.p), at: performance.now() };
        }
        if (kind === 'drop') this._letGo();
        if (kind === 'hand') {
            const p = Array.isArray(data) && data.length === 63 && data.every(Number.isFinite) ? Float32Array.from(data) : null;
            this._hands[BOARD] = { p, atom: this._grip?.atom ?? null, fresh: true };
            this._boardHand.set(p, this._grip?.atom ?? null);
        }
        if (kind === 'play') document.getElementById(data ? 'modeSim' : 'modeDesign')?.click();
    }

    _letGo() { if (this._grip) this.world.drop(this._grip.atom); this._grip = null; }

    _handFrames(now) {
        if (this._grip) {
            if (now - this._grip.at > LEASE || !this.world.atoms.has(this._grip.atom.id)) this._letGo();
            else this._grip.atom.position.lerp(this._grip.to, 0.45);
        }
        if (now < (this._handAt ?? 0)) return;
        this._handAt = now + HAND_MS - 4;
        this._hands.forEach((h, who) => {
            if (!h?.fresh && now < (h?.still ?? Infinity)) return;
            h.fresh = false;
            h.still = h.p ? now + 700 : Infinity;                 // quieta: repetir de vez en cuando
            const b = new DataView(new ArrayBuffer(h.p ? 4 + 126 : 4)), i = h.atom ? this._order.indexOf(h.atom) : -1;
            b.setUint8(0, F_HAND); b.setUint8(1, who); b.setUint16(2, i < 0 ? NONE : i);
            h.p?.forEach((v, k) => b.setInt16(4 + k * 2, Math.max(-32767, Math.min(32767, Math.round(v * SCALE)))));
            const bytes = new Uint8Array(b.buffer);
            this.room.frame(bytes);
            // Que una mano se fue no puede perderse en el camino
            if (!h.p) { setTimeout(() => this.room.frame(bytes), 120); setTimeout(() => this.room.frame(bytes), 400); }
        });
    }

    _tick() {
        if (!this.room.links.size) return;
        const now = performance.now();
        this._handFrames(now);
        if (now < this._next) return;
        this._next = now + 1000 / RATE(this.world.atoms.size) - 4;
        this._changes();
        this._positions(now);
        if (now - (this._slow ?? 0) > 250) { this._slow = now; this._extras(false); }
        if (now - (this._cam ?? 0) > 190)  { this._cam = now; this._camera(); }
    }

    // ── Cambios ───────────────────────────────────────────────────────────

    _atomRow(a) { return [a.id, a.symbol, a.charge || 0, a.frozen ? 1 : 0, ...xyz(a.position), a.look ?? 0, a.isotope ?? 0]; }
    _bondRow(b) { return [b.id, b.atomA.id, b.atomB.id, b.type, b.order, r1(b.equilibriumLength), b.lattice ? 1 : 0]; }
    _alive()    { return [...this.world.bonds.values()].filter(b => !b.broken && b.targetProgress > 0); }

    _changes() {
        const { atoms } = this.world, m = {};
        const put = (k, row) => (m[k] ??= []).push(row);
        // Un átomo que decayó va como uno solo que cambia, no como uno que se borra y otro que nace
        for (const a of atoms.values()) if (a.was !== undefined && !this._atoms.has(a.id) && this._atoms.has(a.was) && !atoms.has(a.was)) {
            put('became', [a.was, this._atomRow(a)]);
            this._order[this._order.findIndex(o => o.id === a.was)] = a;
            this._atoms.delete(a.was);
            this._atoms.set(a.id, { q: a.charge, fr: a.frozen, look: a.look });
        }
        for (const id of this._atoms.keys()) if (!atoms.has(id)) { put('rm', id); this._atoms.delete(id); }
        if (m.rm) this._order = this._order.filter(a => this._atoms.has(a.id));
        for (const a of atoms.values()) {
            const had = this._atoms.get(a.id);
            if (!had) {
                if (!a._ready || (this.world.qr && !a.sphereMesh)) continue;           // todavía se está creando
                put('add', this._atomRow(a));
                this._order.push(a);
                this._atoms.set(a.id, { q: a.charge, fr: a.frozen, look: a.look });
            } else if (had.q !== a.charge || had.fr !== a.frozen || had.look !== a.look) {
                put('set', [a.id, a.charge || 0, a.frozen ? 1 : 0, a.look ?? 0]);
                had.q = a.charge; had.fr = a.frozen; had.look = a.look;
            }
        }
        const alive = this._alive().filter(b => this._atoms.has(b.atomA.id) && this._atoms.has(b.atomB.id)), ids = new Set(alive.map(b => b.id));
        for (const id of this._bonds.keys()) if (!ids.has(id)) { put('cut', id); this._bonds.delete(id); }
        for (const b of alive) {
            const order = this._bonds.get(b.id);
            if (order === undefined) put('tie', this._bondRow(b));
            else if (order !== b.order) put('order', [b.id, b.order]);
            this._bonds.set(b.id, b.order);
        }
        if (!Object.keys(m).length) return;
        this.v = (this.v + 1) & 0xffff;
        this._still = 0;
        sendBig(this.room, null, 'change', { v: this.v, ...m });
    }

    /** A un recién llegado, o a quien perdió el hilo */
    _everything(id) {
        this._changes();
        const has = this._bonds;
        sendBig(this.room, id, 'change', { v: this.v, all: 1, add: this._order.map(a => this._atomRow(a)),
            tie: this._alive().filter(b => has.has(b.id)).map(b => this._bondRow(b)) });
        this._extras(true, id);
        this._still = 0;
        this._cam = 0;
    }

    // ── Posiciones ────────────────────────────────────────────────────────

    _positions(now) {
        const n = this._order.length, b = new DataView(new ArrayBuffer(4 + n * 6));
        b.setUint8(0, F_ATOMS);
        b.setUint16(2, this.v);
        let sum = 0;
        for (let i = 0; i < n; i++) {
            const p = this._order[i].position;
            for (let k = 0; k < 3; k++) {
                const v = Math.max(-32767, Math.min(32767, Math.round((k ? k === 1 ? p.y : p.z : p.x) * SCALE)));
                b.setInt16(4 + (i * 3 + k) * 2, v);
                sum = (sum * 31 + v) | 0;
            }
        }
        // Quieto: basta repetirlo de vez en cuando, por si alguien perdió el último
        if (sum === this._sum && now < this._still) return;
        this._sum = sum;
        this._still = now + 1000;
        this.room.frame(new Uint8Array(b.buffer));
    }

    _camera() {
        const { camera, controls, scene } = this.qr, f = new Float32Array(9);
        f.set([F_CAMERA, ...camera.position.toArray(), ...controls.target.toArray(), camera.aspect, scene.fog?.density ?? 0]);
        const key = f.join();
        if (key === this._camKey && performance.now() < this._camStill) return;
        this._camKey = key;
        this._camStill = performance.now() + 1000;
        // Primer byte = tipo, como en los demás cuadros
        const out = new Uint8Array(1 + 32);
        out[0] = F_CAMERA;
        out.set(new Uint8Array(f.buffer, 4), 1);
        this.room.frame(out);
    }

    // ── Lo demás: controles, medidores, apariencias, clase ────────────────

    _extras(all, id = null) {
        const e = this.world.engine;
        const now = {
            controls: readControls(),
            mode:     document.body.dataset.mode,
            hud:      { T: Math.round(e.temperature), P: Math.round(e.pressure), t: Math.round(e.time) },
            looks:    Looks.all(),
            lesson:   this.lesson(),
            board:    this.board,
            still:    stillOn(this.world),
            air:      airOn(this.world),
            sieve:    filterOn(this.world),
            jars:     jarsOn(this.world),
        };
        for (const [k, v] of Object.entries(now)) {
            const s = k === 'looks' && !all && this._rev === Looks.rev ? this._sent.looks : JSON.stringify(v ?? null);
            if (!all && s === this._sent[k]) continue;
            if (!all) this._sent[k] = s;
            sendBig(this.room, id, k, v ?? null);
        }
        this._rev = Looks.rev;
    }
}

// ── Alumno ──────────────────────────────────────────────────────────────────

export class StudentSync {

    /**
     * @param {{world, qr, room, clear}} o
     * Avisos: onLesson(lesson), onClass(clase), onState() cuando cambia el pizarrón o `solo`,
     * onDecay(átomo, modo) → promesa: ya se vio
     */
    constructor({ world, qr, room, clear, onLesson, onClass, onState, onDecay }) {
        Object.assign(this, { world, qr, room, clear, onLesson, onClass, onState, onDecay });
        this.board   = null;           // { id, name } de quien está en el pizarrón
        this.solo    = false;          // probando por su cuenta
        this._hands  = [new HandView(qr.scene), new HandView(qr.scene, 0xa8ffcf)];
        this.follow  = false;          // ver lo mismo que el maestro
        this._v      = -1;
        this._atoms  = new Map();      // id del maestro → átomo de aquí
        this._bonds  = new Map();
        this._order  = [];
        this._queue  = Promise.resolve();
        this._parts  = new Map();
        this._from   = null; this._to = null; this._at = 0; this._gap = 1 / 15;
        this._ears = [
            ['message', e => this._read(e.detail)],
            ['frame',   e => this._frame(e.detail.bytes)],
            ['in',      () => this._ask()],
        ];
        for (const [k, f] of this._ears) room.addEventListener(k, f);
        world.mirror = this;
        world.setRunning(false);
        document.body.classList.add('mirroring');
        this._ask();
    }

    stop() {
        for (const [k, f] of this._ears) this.room.removeEventListener(k, f);
        this._dead = true;
        this.world.mirror = null;
        this._hands.forEach(h => h.dispose());
        document.body.classList.remove('mirroring', 'solo', 'at-board');
        document.getElementById('modeDesign')?.click();
    }

    get atBoard() { return !this.solo && this.board?.id === this.room.id; }

    // ── En el pizarrón ────────────────────────────────────────────────────

    hold(atom) {
        if (!this.atBoard || atom._tid === undefined) return false;
        this._held = { atom, until: Infinity };
        return true;
    }
    drop() { if (this._held) { this.room.tell('drop'); this._held = { atom: this._held.atom, until: performance.now() + 250, off: true }; } }
    /** Movido con el joystick: se suelta solo al dejar de empujar */
    nudge(atom) { if (this.hold(atom)) this._held.until = performance.now() + 250; }

    /** Mi mano, si estoy en el pizarrón */
    setHand(p, atom) {
        this._hands[BOARD].set(this.atBoard ? p : null, atom);
        const now = performance.now();
        if (!this.atBoard || (p && now - (this._handAt ?? 0) < HAND_MS)) return;
        this._handAt = now;
        this.room.tell('hand', p ? Array.from(p, Math.round) : null);
    }
    play(on) { if (this.atBoard) this.room.tell('play', on); }

    _tellHeld() {
        const h = this._held, now = performance.now();
        if (!h) return;
        if (now > h.until || !this.world.atoms.has(h.atom.id)) { if (!h.off) this.room.tell('drop'); this._held = null; return; }
        if (h.off || now - (this._heldAt ?? 0) < HAND_MS) return;
        this._heldAt = now;
        this.room.tell('grab', { id: h.atom._tid, p: xyz(h.atom.position) });
    }

    // ── Probar por mi cuenta ──────────────────────────────────────────────

    /** Pide la escena completa, con velocidades, y suelta al maestro */
    goSolo() { if (!this.solo) this.room.tell('solo'); }

    async _startSolo(scene) {
        this.solo = true;
        this._held = null;
        this._hands.forEach(h => h.set(null));
        this.world.mirror = null;
        document.body.classList.remove('mirroring');
        document.body.classList.add('solo');
        await restoreScene(this, scene, { keepView: true });
        this.onState?.();
    }

    comeBack() {
        if (!this.solo) return;
        this.solo = false;
        document.body.classList.remove('solo');
        this.world.setRunning(false);
        this.world.mirror = this;
        document.body.classList.add('mirroring');
        this._v = -1;
        this._ask();
        this.onState?.();
    }

    _ask() { this._asked = performance.now(); this.room.tell('need'); }

    // ── Mensajes ──────────────────────────────────────────────────────────

    _read({ kind, data }) {
        if (kind === 'reaction') { if (!this.solo) this.world.reactions.onReaction?.(data); return; }
        if (kind === 'decay') {
            const a = !this.solo && this._atoms.get(data?.id);
            // Los cambios esperan a que termine de verse
            if (a && (data.mode === 'alpha' || data.mode === 'beta_minus')) {
                const seen = this.onDecay?.(a, data.mode);
                if (seen && data.wait) this._queue = this._queue.then(() => seen);
            }
            return;
        }
        if (kind !== 'big') return;
        const { k, id, i, n, s } = data;
        if (!this._parts.has(id)) this._parts.set(id, []);
        const p = this._parts.get(id);
        p[i] = s;
        if (Object.keys(p).length < n) return;
        this._parts.delete(id);
        const v = JSON.parse(p.join(''));
        // Crear átomos toma tiempo: todo en fila, en el orden en que llegó
        this._queue = this._queue.then(() => this._dead ? null : this._apply(k, v)).catch(e => console.error('[StudentSync]', k, e));
    }

    async _apply(k, v) {
        const { world } = this;
        if (k === 'class')  return this.onClass?.(v);
        if (k === 'lesson') return this.onLesson?.(v);
        if (k === 'board')  { this.board = v; document.body.classList.toggle('at-board', this.atBoard); return this.onState?.(); }
        if (k === 'scene')  return this._startSolo(v);
        if (this.solo) return;                                                // al volver se pide todo de nuevo
        if (k === 'change') return this._change(v);
        if (k === 'looks')  return Looks.useScene(v ?? {});
        if (k === 'controls') return restoreControls(v);
        if (k === 'hud') { world.engine.temperature = v.T; world.engine.pressure = v.P; world.engine.time = v.t; return; }
        if (k === 'jars')  { world.jarsSeen = v; return; }
        if (k === 'sieve') { world.filterSeen = v; return; }
        if (k === 'air')   { world.airSeen = v; return; }
        if (k === 'still') { world.stillSeen = +v || 0; return; }
        if (k === 'mode') {
            document.body.dataset.mode = v === 'sim' ? 'sim' : 'design';
            document.querySelectorAll('.mode-toggle__btn').forEach(b => b.classList.toggle('mode-toggle__btn--active', b.dataset.mode === v));
            world.setDesignMode(false);
        }
    }

    async _change(m) {
        const { world } = this;
        if (m.all) { this.clear(); this._atoms.clear(); this._bonds.clear(); this._order = []; }
        else if (((this._v - m.v) & 0xffff) < 1000) return;                   // repetido o viejo: llegó por dos caminos
        else if (m.v !== ((this._v + 1) & 0xffff)) { if (performance.now() - this._asked > 1500) this._ask(); return; }

        const sound = world._onBondCreated;
        if (m.all || (m.add?.length ?? 0) > 3) world._onBondCreated = null;   // escena nueva, no enlaces nuevos
        try {
            for (const id of m.cut ?? []) { this._bonds.get(id)?.forceBreak(); this._bonds.delete(id); }
            await Promise.all((m.became ?? []).map(async ([was, [id, el, , , , , , look, iso]]) => {
                const old = this._atoms.get(was), a = old && await world.transmute(old, el, iso || null, look || null);
                if (!a) return;
                a._tid = id;
                this._atoms.delete(was);
                this._atoms.set(id, a);
                this._order[this._order.indexOf(old)] = a;
            }));
            for (const id of m.rm ?? []) this._drop(id);
            if (m.rm) this._order = this._order.filter(a => world.atoms.has(a.id));
            for (const [id, el, q, fr, x, y, z, look, iso] of m.add ?? []) {
                const a = await world.addAtom(el, { x, y, z }, { frozen: !!fr, charge: q, look: look || null, isotope: iso || null });
                a.setCageVisible?.(false);
                a._tid = id;
                this._atoms.set(id, a);
                this._order.push(a);
            }
            for (const [id, q, fr, look] of m.set ?? []) {
                const a = this._atoms.get(id);
                if (!a) continue;
                a.frozen = !!fr;
                if (q !== a.charge) { this._untie(a); a.setIon(q); }
                if (JSON.stringify(look || null) !== JSON.stringify(a.look)) Looks.setAtom(a, look || null);
            }
            for (const [id, p, q, type, order, pm, lattice] of m.tie ?? []) {
                const a = this._atoms.get(p), b = this._atoms.get(q);
                if (!a || !b) continue;
                // Uno viejo entre los mismos dos que aún se desvanecía
                for (const old of [...a.bonds]) if ((old.atomA === b || old.atomB === b) && old.targetProgress <= 0) world.removeBond(old.id);
                const bond = world.addBond(a, b, { type, order, equilibrium: pm, lattice: !!lattice });
                if (!bond) continue;
                if (world._onBondCreated === null) { bond.snapFormed(); a._bondFlash = b._bondFlash = 0; }
                this._bonds.set(id, bond);
            }
            for (const [id, order] of m.order ?? []) { const b = this._bonds.get(id); if (b) world.setBondOrder(b, order); }
        } finally { world._onBondCreated = sound; }
        this._v  = m.v;
        this._to = null;                                                      // los cuadros de antes ya no aplican
        if (this._early?.v === m.v) this._frame(this._early.bytes);
        this._early = null;
    }

    _untie(a) { for (const b of [...a.bonds]) if (b.targetProgress <= 0) this.world.removeBond(b.id); }
    _drop(id) {
        const a = this._atoms.get(id);
        this._atoms.delete(id);
        if (a) { this.onDrop?.(a); this.world.removeAtom(a.id); }
    }

    // ── Cuadros ───────────────────────────────────────────────────────────

    _frame(bytes) {
        const b = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        if (bytes[0] === F_CAMERA && bytes.length === 33) {
            const f = Array.from({ length: 8 }, (_, i) => b.getFloat32(1 + i * 4, true));
            if (f.every(Number.isFinite)) this._view = { p: f.slice(0, 3), target: f.slice(3, 6), aspect: f[6], fog: f[7] || null };
            if (!this._seen && this._view) { this._seen = true; applyCamera(this.qr, this._view); }
            return;
        }
        if (this.solo) return;
        if (bytes[0] === F_HAND && bytes.length >= 4) {
            const who = bytes[1], i = b.getUint16(2);
            if (who > 1 || (who === BOARD && this.atBoard)) return;           // la mía ya la veo
            this._hands[who].set(bytes.length === 130 ? Float32Array.from({ length: 63 }, (_, k) => b.getInt16(4 + k * 2) / SCALE) : null, this._order[i] ?? null);
            return;
        }
        if (bytes[0] !== F_ATOMS) return;
        const v = b.getUint16(2);
        if (v !== this._v) {
            this._early = { v, bytes };                                       // llegó antes que su cambio
            if (performance.now() - this._asked > 4000) this._ask();
            return;
        }
        const n = this._order.length;
        if (bytes.length !== 4 + n * 6) return;
        const to = new Float32Array(n * 3), from = new Float32Array(n * 3), now = performance.now();
        for (let i = 0; i < n * 3; i++) to[i] = b.getInt16(4 + i * 2) / SCALE;
        this._order.forEach((a, i) => a.position.toArray(from, i * 3));
        this._gap = Math.min(0.25, Math.max(0.03, this._gap * 0.8 + (now - this._at) / 1000 * 0.2));
        this._at = now; this._from = from; this._to = to;
    }

    /** Cada cuadro de pantalla: camina hacia la última posición recibida */
    tick(dt) {
        const { world } = this;
        if (this._to && this._to.length === this._order.length * 3) {
            const k = Math.min(1, (performance.now() - this._at) / 1000 / this._gap), f = this._from, t = this._to;
            this._order.forEach((a, i) => {
                if (this._held?.atom === a) return;                           // lo llevo yo
                const j = i * 3;
                a.position.set(f[j] + (t[j] - f[j]) * k, f[j + 1] + (t[j + 1] - f[j + 1]) * k, f[j + 2] + (t[j + 2] - f[j + 2]) * k);
            });
        }
        this._tellHeld();
        this._hands.forEach(h => h.tick(dt));
        for (const b of world.bonds.values()) b.tick(dt);
        world._cleanBrokenBonds();
        world._elapsed += dt;
        world.syncMeshes();
        world._rebuildGrid();
        if (this.follow && this._view) applyCamera(this.qr, this._view, 1 - Math.exp(-dt * 8));
    }
}

// ── Mensajes grandes ────────────────────────────────────────────────────────

let _seq = 0;
/** @param {string|null} id — null: a todos */
export function sendBig(room, id, k, data) {
    const s = JSON.stringify(data), n = Math.max(1, Math.ceil(s.length / CHUNK)), key = ++_seq;
    for (let i = 0; i < n; i++) {
        const part = { k, id: key, i, n, s: s.slice(i * CHUNK, (i + 1) * CHUNK) };
        id ? room.sendTo(id, 'big', part) : room.broadcast('big', part);
    }
}
