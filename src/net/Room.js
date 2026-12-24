/**
 * Room.js — El salón: un maestro y sus alumnos, sin servidor
 *
 * La idea (de Brujo): el maestro solo se presenta con UN alumno. Los demás se presentan
 * con cualquiera que ya esté adentro, y ese compañero le lleva los datos al maestro como
 * un mensaje. Al final cada alumno queda conectado directo con el maestro.
 *
 *   maestro:  invite() → código      accept(código del alumno)
 *   alumno:   join(código) → código  (que lee quien lo invitó)
 *   Quien ya está adentro puede invitar igual que el maestro.
 *
 * Mientras no haya conexión directa (o si la red no la permite), el compañero que lo
 * presentó le sigue pasando todo: funciona, solo que con una parada en medio.
 *
 * Dos canales por conexión: uno seguro para mensajes y uno rápido, que puede perder
 * cuadros, para posiciones de átomos y la mano.
 *
 * Eventos (detail):
 *   'in'      { }                      ya hay camino al maestro
 *   'direct'  { by }                   ya hay conexión directa con el maestro
 *   'out'     { }                      se perdió todo camino
 *   'linked'  { id, name }               se abrió una conexión con alguien
 *   'roster'  { people: [...] }        cambió la lista (maestro)
 *   'message' { from, kind, data }     mensaje de la aplicación
 *   'frame'   { bytes: Uint8Array }    cuadro rápido (alumno)
 *   'failed'  { name }                 una presentación no logró conectarse
 */

import { gathered, pack, unpack } from './Handshake.js';

const TEACHER  = 'T';
const GIVE_UP  = 12000;        // ms para que una presentación conecte
const RETRY    = 4000;
const SILENCE  = 5000;         // ms sin contestar: se le da por ido (si vuelve, vuelve)
const MAX_LAG  = 64 * 1024;    // bytes en cola: si un alumno se atrasa, se salta cuadros

const code = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');

export class Room extends EventTarget {

    constructor({ teacher, name }) {
        super();
        this.teacher = !!teacher;
        this.name    = name;
        this.id      = teacher ? TEACHER + code(5) : code(6);
        this.room    = teacher ? code(4) : null;
        this.links   = new Map();      // id → { id, name, pc, safe, fast, isTeacher }
        this.people  = new Map();      // maestro: id → { id, name, by, direct, ms }
        this._offers = new Map();      // invitaciones esperando respuesta
        this._routes = new Map();      // id → conexión por la que llegó
        this._below  = new Set();      // compañeros a los que hay que pasarles lo del maestro
        this._via    = null;           // compañero que me presentó
        this._up     = null;           // conexión directa con el maestro
        this.bytes   = { in: 0, out: 0 };
    }

    get inside()  { return this.teacher || !!this._road(); }
    get direct()  { return this.teacher || _open(this._up); }
    get friend()  { return this._via?.name ?? null; }

    // ── Presentarse ───────────────────────────────────────────────────────

    /** Código para que alguien nuevo lo lea */
    async invite() {
        if (!this.inside) throw new Error('fuera');
        for (const [k, o] of this._offers) if (!o.sent && !o.used) { o.pc.close(); this._offers.delete(k); }   // la invitación anterior ya no vale
        return this._offer(false);
    }

    /** Alumno nuevo: lee la invitación y devuelve su respuesta */
    async join(text) {
        const o = unpack(text);
        if (!o || o.answer) throw new Error('codigo');
        if (this.inside) throw new Error('dentro');
        this.room = o.room;
        return this._answer(o, true);
    }

    /** Quien invitó lee la respuesta. @returns {string} nombre del nuevo */
    async accept(text) {
        const a = unpack(text);
        if (!a || !a.answer) throw new Error('codigo');
        const mine = this._offers.get(a.offer);
        if (!mine || a.room !== this.room) throw new Error('ajeno');
        if (mine.used) return a.name;
        mine.used = true;
        clearTimeout(mine.timer);
        mine.timer = setTimeout(() => this._fail(mine, a.name), GIVE_UP);
        mine.id = a.id; mine.name = a.name;
        if (!mine.sent) this.expecting = a.id;                    // a quien se acaba de escanear
        await mine.pc.setRemoteDescription({ type: 'answer', sdp: a.sdp });
        return a.name;
    }

    async _offer(sent) {
        const link = this._link(new RTCPeerConnection({ iceServers: [] })), key = code(4);
        link.sent = sent;
        this._offers.set(key, link);
        link.key = key;
        await link.pc.setLocalDescription(await link.pc.createOffer());
        await gathered(link.pc);
        return pack({ sdp: link.pc.localDescription.sdp, answer: false, room: this.room, offer: key, id: this.id, name: this.name });
    }

    async _answer(o, isFriend) {
        this.links.get(o.id)?.pc.close();
        const link = this._link(new RTCPeerConnection({ iceServers: [] }));
        Object.assign(link, { id: o.id, name: o.name, isTeacher: o.id[0] === TEACHER, isFriend });
        link.timer = setTimeout(() => this._fail(link, o.name), isFriend ? 60000 : GIVE_UP);   // el amigo aún tiene que leer mi código
        await link.pc.setRemoteDescription({ type: 'offer', sdp: o.sdp });
        await link.pc.setLocalDescription(await link.pc.createAnswer());
        await gathered(link.pc);
        return pack({ sdp: link.pc.localDescription.sdp, answer: true, room: o.room, offer: o.offer, id: this.id, name: this.name });
    }

    _fail(link, name) {
        if (_open(link)) return;
        link.pc.close();
        this._offers.delete(link.key);
        if (!link.sent) this._emit('failed', { name });
    }

    // ── Conexiones ────────────────────────────────────────────────────────

    _link(pc) {
        const link = { pc, id: null, name: '', isTeacher: false };
        link.safe = pc.createDataChannel('m', { negotiated: true, id: 0 });
        link.fast = pc.createDataChannel('r', { negotiated: true, id: 1, ordered: false, maxRetransmits: 0 });
        link.fast.binaryType = 'arraybuffer';
        link.safe.onopen    = () => this._opened(link);
        link.safe.onclose   = () => this._closed(link);
        link.safe.onmessage = e => { this.bytes.in += e.data.length; try { this._read(link, JSON.parse(e.data)); } catch (err) { console.warn('[Room]', err); } };
        link.fast.onmessage = e => {
            this.bytes.in += e.data.byteLength;
            if (this.teacher || link !== this._road()) return;
            this._pass(e.data);
            this._emit('frame', { bytes: new Uint8Array(e.data) });
        };
        pc.onconnectionstatechange = () => { if (/failed|closed/.test(pc.connectionState)) this._closed(link); };
        return link;
    }

    _opened(link) {
        clearTimeout(link.timer);
        this._offers.delete(link.key);
        if (link.sent) { link.isTeacher = true; }                 // la que mandé al maestro por mensaje
        link.live = true;
        this.links.set(link.id, link);
        this._emit('linked', { id: link.id, name: link.name });
        if (this.teacher) {
            const p = this.people.get(link.id);
            this._person(link.id, { name: link.name, by: p?.by ?? null, direct: true });
            return;
        }
        if (link.isTeacher) {
            this._up = link;
            if (this._via) this._send(this._via, { k: 'direct' });
            this._emit('direct', { by: this.friend });
            if (!this._via) this._emit('in', {});
            this._say('here', { by: this.friend, direct: true });
        } else if (link.isFriend) {
            this._via = link;
            this._send(link, { k: 'below' });
            this._emit('in', {});
            this._say('here', { by: link.name, direct: false });
            this._introduce();
        }
    }

    _closed(link) {
        if (!link.live) return;
        link.live = false;
        link.pc.close();
        if (this.links.get(link.id) === link) this.links.delete(link.id);
        this._below.delete(link);
        for (const [id, l] of this._routes) if (l === link) this._routes.delete(id);
        if (this.teacher) {
            const p = this.people.get(link.id);
            if (p) { p.direct = false; p.gone = Date.now(); this._emitRoster(); }
            return;
        }
        if (link === this._via) this._via = null;
        if (link === this._up) {
            this._up = null;
            if (_open(this._via)) { this._send(this._via, { k: 'below' }); this._introduce(); }
        }
        if (!this.inside) this._emit('out', {});
    }

    /** Mandar mi presentación al maestro a través de quien ya está conectado */
    async _introduce() {
        if (this.direct || this._introducing) return;
        this._introducing = true;
        try {
            for (let i = 0; i < 3 && !this.direct && this.inside; i++) {
                this._say('offer', await this._offer(true));
                await new Promise(ok => setTimeout(ok, RETRY + i * RETRY));
            }
        } finally { this._introducing = false; }
    }

    // ── Mensajes ──────────────────────────────────────────────────────────

    /** Por dónde se llega al maestro */
    _road() { return _open(this._up) ? this._up : _open(this._via) ? this._via : null; }

    _send(link, msg) {
        if (!_open(link)) return false;
        const s = JSON.stringify(msg);
        this.bytes.out += s.length;
        link.safe.send(s);
        return true;
    }
    /** Alumno → maestro, por el camino que haya */
    _say(k, d) { return this._send(this._road(), { to: TEACHER, from: this.id, name: this.name, k, d }); }

    _read(link, m) {
        // Entre vecinos
        if (m.k === 'below')  { this._below.add(link); return; }
        if (m.k === 'direct') { this._below.delete(link); return; }

        // De paso: lo de otro hacia el maestro, o del maestro hacia otro
        if (m.to === TEACHER && !this.teacher) {
            this._routes.set(m.from, link);
            this._send(this._road(), m);
            return;
        }
        if (m.to === '*') for (const l of this._below) this._send(l, m);
        else if (m.to !== TEACHER && m.to !== this.id) {
            this._send(this.links.get(m.to) ?? this._routes.get(m.to), m);
            return;
        }

        if (this.teacher) { this._routes.set(m.from, link); this._teacherReads(link, m); }
        else if (m.k === 'ping') this._say('pong', m.d);
        else if (m.k === 'answer') this.accept(m.d).catch(e => console.warn('[Room]', e.message));
        else this._emit('message', { from: m.from, kind: m.k, data: m.d });
    }

    async _teacherReads(link, m) {
        if (m.k === 'offer') {
            const o = unpack(m.d);
            if (!o || o.answer || o.room !== this.room || o.id !== m.from) return;
            this._person(o.id, { name: o.name, by: this.people.get(o.id)?.by ?? link.name });
            this.sendTo(o.id, 'answer', await this._answer(o, false));
            return;
        }
        if (m.k === 'here') { this._person(m.from, { name: m.name, by: m.d.by }); return; }
        if (m.k === 'pong') { const p = this.people.get(m.from); if (p) { p.ms = Math.round(performance.now() - m.d); p.gone = null; p.seen = performance.now(); this._emitRoster(); } return; }
        this._emit('message', { from: m.from, name: m.name, kind: m.k, data: m.d });
    }

    // ── Para la aplicación ────────────────────────────────────────────────

    /** Maestro → un alumno */
    sendTo(id, kind, data) {
        const l = this.links.get(id);
        return this._send(_open(l) ? l : this._routes.get(id), { to: id, from: this.id, k: kind, d: data });
    }
    /** Maestro → todos */
    broadcast(kind, data) { for (const l of this.links.values()) this._send(l, { to: '*', from: this.id, k: kind, d: data }); }
    /** Alumno → maestro */
    tell(kind, data) { return this._say(kind, data); }

    /** Maestro → todos, rápido: si alguien va atrasado se salta este cuadro */
    frame(bytes) { for (const l of this.links.values()) this._fast(l, bytes); }
    _pass(buf)   { for (const l of this._below) this._fast(l, buf); }
    _fast(l, b)  {
        if (l.fast.readyState !== 'open' || l.fast.bufferedAmount > MAX_LAG) return;
        this.bytes.out += b.byteLength;
        l.fast.send(b);
    }
    /** Maestro, cada segundo: mide la respuesta y nota a quien dejó de contestar */
    ping() {
        const now = performance.now();
        for (const p of this.people.values()) if (!p.gone && p.seen && now - p.seen > SILENCE) { p.gone = Date.now(); this._emitRoster(); }
        this.broadcast('ping', now);
    }

    _person(id, more) {
        this.people.set(id, { id, ms: null, direct: false, by: null, ...this.people.get(id), ...more, gone: null });
        this._emitRoster();
    }
    _emitRoster() { this._emit('roster', { people: [...this.people.values()] }); }
    _emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

    close() { for (const l of this.links.values()) l.pc.close(); for (const o of this._offers.values()) o.pc.close(); }
}

const _open = l => l?.safe.readyState === 'open';
