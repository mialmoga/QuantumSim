/**
 * sala.js — Página de prueba del salón (Sala.html)
 *
 * Comprueba dos ideas antes de llevarlas a QSim:
 *   1. los alumnos se meten entre ellos y el maestro solo escanea a uno
 *   2. la mano del maestro viaja como 21 puntos, no como video
 * El maestro manda además 128 puntos en movimiento, lo mismo que pesa la sal en agua.
 */

import { Room }              from '../src/net/Room.js';
import { QrCamera, drawQR }  from '../src/net/QrCamera.js';
import { GestureController } from '../src/input/GestureController.js';
import { GestureOverlay }    from '../src/input/GestureOverlay.js';

const $ = id => document.getElementById(id);
const GESTURES = ['idle', 'pinch', 'point', 'peace', 'open'];
const ATOMS = 128, RATE = 15;
const A_ATOMS = 1, A_HAND = 2, A_NOHAND = 3;

let room = null, gestures = null, facing = null;
const cam = new QrCamera($('cam')), overlay = new GestureOverlay($('hand'));
const pos = new Float32Array(ATOMS * 3);
let hand = null, frames = 0, grabbed = -1, yaw = 0.5, pitch = 0.3;

$('name').value = localStorage.getItem('sala_nombre') ?? '';

// ── Entrar ──────────────────────────────────────────────────────────────────

function begin(teacher) {
    const name = $('name').value.trim() || (teacher ? 'Maestro' : 'Alumno');
    try { localStorage.setItem('sala_nombre', $('name').value.trim()); } catch { /* sin guardar */ }
    if (!globalThis.RTCPeerConnection || !navigator.mediaDevices) { $('startNote').textContent = 'Este navegador no puede: necesita cámara y conexión segura (https).'; return; }
    room = new Room({ teacher, name });
    globalThis.sala = { room, read: text => meet.read?.(text), get gestures() { return gestures; } };       // para probar sin cámara
    $('start').hidden = true;
    $('room').hidden = false;
    $('myHand').hidden = !teacher;
    listen();
    size();
    keepAwake();
    if (teacher) { teach(); bring(); } else join();
    setInterval(numbers, 1000);
}
$('beTeacher').onclick = () => begin(true);
$('beStudent').onclick = () => begin(false);

async function keepAwake() {
    const ask = async () => { try { await navigator.wakeLock?.request('screen'); } catch { /* no pasa nada */ } };
    ask();
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && ask());
}

// ── Presentarse ─────────────────────────────────────────────────────────────

function meet(title, help, { code, big, read }) {
    $('meet').hidden = false;
    $('meetTitle').textContent = title;
    $('meetHelp').textContent = help;
    $('meetNote').textContent = '';
    $('meetNote').className = '';
    $('qr').hidden = !code;
    if (code) drawQR($('qr'), code);
    $('camBox').hidden = !read;
    $('camBox').classList.toggle('big', !!big);
    $('flip').hidden = !read;
    meet.read = read;
    if (read) look();
}
function look() {
    cam.start(facing, meet.read).catch(e => {
        $('meetNote').className = 'bad';
        $('meetNote').textContent = e.name === 'NotAllowedError' ? 'Falta el permiso de cámara: actívalo en el navegador y vuelve a intentar.' : `No se pudo abrir la cámara (${e.name}).`;
    });
}
function part() { cam.stop(); $('meet').hidden = true; meet.read = null; }
$('flip').onclick = () => { facing = facing === 'user' ? 'environment' : 'user'; look(); };
$('meetCancel').onclick = () => { part(); if (!room.inside) $('rejoin').hidden = false; };

const buzz = () => navigator.vibrate?.(80);
const once = fn => { let busy = false; return text => { if (busy) return false; busy = true; Promise.resolve(fn(text)).then(ok => { busy = !!ok; }); return false; }; };

/** Quien ya está adentro: muestra su código y lee el del nuevo */
async function bring() {
    facing = 'user';
    const code = await room.invite();
    meet('Mete a alguien', 'Que lea este código. Cuando aparezca el suyo, ponlo frente a tu cámara. Teléfono con teléfono: frente a frente.', {
        code,
        read: once(async text => {
            try {
                const who = await room.accept(text);
                buzz();
                cam.stop();
                $('meetNote').textContent = `Leído. Conectando con ${who || 'tu compañero'}…`;
                bring.waiting = true;
                return true;
            } catch (e) {
                if (e.message === 'ajeno') $('meetNote').textContent = 'Ese código es de otra invitación. Que lea este de nuevo.';
                return false;
            }
        }),
    });
}
$('bring').onclick = bring;

/** Alumno nuevo: lee a alguien de adentro y muestra su respuesta */
function join() {
    facing = 'environment';
    $('rejoin').hidden = true;
    meet('Lee el código', 'Apunta al código del maestro o de cualquier compañero que ya esté adentro.', {
        big: true,
        read: once(async text => {
            try {
                const answer = await room.join(text);
                buzz();
                cam.stop();
                meet('Ahora enseña el tuyo', 'Ponlo frente a la cámara de quien te invitó.', { code: answer });
                $('meetNote').textContent = 'Esperando a que lo lea…';
                return true;
            } catch (e) { if (e.message !== 'codigo') console.warn(e); return false; }
        }),
    });
}
$('rejoin').onclick = join;

// ── Lo que pasa en el salón ─────────────────────────────────────────────────

function listen() {
    room.addEventListener('in', () => { part(); buzz(); say('¡Adentro! Ya puedes meter a un compañero.'); state(); });
    room.addEventListener('direct', state);
    room.addEventListener('out', () => { state(); say('Se perdió la conexión. Vuelve a entrar con cualquiera que siga adentro.', true); $('rejoin').hidden = false; });
    room.addEventListener('failed', e => {
        const text = `No se pudo conectar con ${e.detail.name || 'el otro dispositivo'}. ¿Están en el mismo WiFi? Algunas redes no dejan que los dispositivos se hablen.`;
        // Ese código ya se gastó: volver a empezar con uno nuevo
        const again = async () => {
            if (bring.waiting) { bring.waiting = false; await bring(); } else if (!room.inside) join(); else return;
            $('meetNote').className = 'bad'; $('meetNote').textContent = text;
        };
        again();
        say(text, true);
    });
    room.addEventListener('roster', e => people(e.detail.people));
    room.addEventListener('message', e => {
        const { from, name, kind } = e.detail;
        if (kind === 'wave') { say(`👋 ${name} saluda`); document.querySelector(`[data-id="${from}"]`)?.classList.add('hi'); setTimeout(() => document.querySelector(`[data-id="${from}"]`)?.classList.remove('hi'), 1300); }
        if (kind === 'thanks') say('El maestro te vio 👋');
    });
    room.addEventListener('message', e => { if (room.teacher && e.detail.kind === 'wave') room.sendTo(e.detail.from, 'thanks'); });
    room.addEventListener('frame', e => receive(e.detail.bytes));
    // Un compañero que metí ya quedó conectado conmigo
    setInterval(() => {
        const n = room.links.size;
        if (bring.waiting && n > (bring.had ?? 0)) { bring.waiting = false; part(); buzz(); say('Listo, ya entró. Puedes meter a otro.'); }
        if (!bring.waiting) bring.had = n;
    }, 250);
}
$('wave').onclick = () => room.tell('wave');
function say(text, bad) { $('note').textContent = text; $('note').className = bad ? 'bad' : 'dim'; }

function state() {
    $('bring').disabled = !room.inside;
    $('wave').hidden = room.teacher || !room.inside;
    $('rejoin').hidden = room.inside;
    $('who').textContent = room.teacher ? `Salón de ${room.name}`
        : !room.inside ? 'Afuera'
        : room.direct ? `Directo con el maestro${room.friend ? ` · te presentó ${room.friend}` : ''}`
        : `Conectado a través de ${room.friend}`;
}

function people(list) {
    $('people').replaceChildren(...list.map(p => {
        const li = document.createElement('li'), a = document.createElement('span'), b = document.createElement('span');
        li.dataset.id = p.id;
        a.textContent = p.name || 'Sin nombre';
        b.className = 'how';
        b.textContent = p.gone ? 'desconectado' : `${p.direct ? 'directo' : 'por un compañero'}${p.by ? ` · lo metió ${p.by}` : ' · lo escaneaste tú'}${p.ms !== null ? ` · ${p.ms} ms` : ''}`;
        li.classList.toggle('gone', !!p.gone);
        li.append(a, b);
        return li;
    }));
    $('who').textContent = `Salón de ${room.name} · ${list.filter(p => !p.gone).length} adentro, escaneaste a ${list.filter(p => !p.by).length}`;
}

function numbers() {
    const { in: i, out: o } = room.bytes;
    room.bytes.in = room.bytes.out = 0;
    $('nums').textContent = room.teacher ? `Enviando ${(o / 1024).toFixed(0)} KB/s` : `${frames} cuadros/s · recibiendo ${(i / 1024).toFixed(0)} KB/s`;
    frames = 0;
    if (room.teacher) room.ping();
}

// ── Maestro: mover y mandar ─────────────────────────────────────────────────

function teach() {
    state();
    const home = Array.from({ length: ATOMS }, (_, i) => {
        const y = 1 - 2 * (i + 0.5) / ATOMS, r = Math.sqrt(1 - y * y), a = i * 2.39996;
        return [Math.cos(a) * r, y, Math.sin(a) * r, 0.55 + 0.4 * Math.random(), Math.random() * 6.28];
    });
    setInterval(() => {
        const t = performance.now() / 1000;
        home.forEach(([x, y, z, r, f], i) => {
            const k = r + 0.12 * Math.sin(t * 1.3 + f);
            if (i !== grabbed) { pos[i * 3] += (x * k - pos[i * 3]) * 0.15; pos[i * 3 + 1] += (y * k - pos[i * 3 + 1]) * 0.15; pos[i * 3 + 2] += (z * k - pos[i * 3 + 2]) * 0.15; }
        });
        grab();
        room.frame(atomsFrame());
        room.frame(handFrame());
    }, 1000 / RATE);

    $('myHand').onclick = async () => {
        if (gestures?.isActive) { gestures.stop(); hand = null; $('myHand').textContent = '🖐 Mi mano'; return; }
        cam.stop();
        $('myHand').disabled = true;
        $('myHand').textContent = 'Cargando…';
        try {
            if (!gestures) {
                gestures = new GestureController($('handCam'));
                gestures.addEventListener('gesture', e => { hand = { lm: e.detail.smoothed, g: e.detail.type }; });
                gestures.addEventListener('lost', () => { hand = null; });
            }
            await gestures.start();
            $('myHand').textContent = '🖐 Ocultar mano';
            say('Junta pulgar e índice para agarrar un punto.');
        } catch (e) { say(`No se pudo abrir la mano: ${e.message ?? e.type}`, true); $('myHand').textContent = '🖐 Mi mano'; }
        $('myHand').disabled = false;
    };
}

/** Pulgar e índice juntos: el punto más cercano sigue a la mano */
function grab() {
    if (hand?.g !== 'pinch') { grabbed = -1; return; }
    const w = $('stage').clientWidth, h = $('stage').clientHeight;
    const x = (1 - (hand.lm[4].x + hand.lm[8].x) / 2) * w, y = (hand.lm[4].y + hand.lm[8].y) / 2 * h;
    if (grabbed < 0) {
        let best = 70;
        for (let i = 0; i < ATOMS; i++) { const p = project(i, w, h), d = Math.hypot(p[0] - x, p[1] - y); if (d < best) { best = d; grabbed = i; } }
    }
    if (grabbed < 0) return;
    // Deshacer el giro de la vista: el punto se queda en su profundidad
    const s = Math.min(w, h) * 0.38, X = (x - w / 2) / s, Y = -(y - h / 2) / s, Z = project(grabbed, w, h)[2];
    const y1 = Y * Math.cos(pitch) + Z * Math.sin(pitch), z1 = -Y * Math.sin(pitch) + Z * Math.cos(pitch);
    pos[grabbed * 3] = X * Math.cos(yaw) - z1 * Math.sin(yaw);
    pos[grabbed * 3 + 1] = y1;
    pos[grabbed * 3 + 2] = X * Math.sin(yaw) + z1 * Math.cos(yaw);
}

// Cuadros: 1 byte de tipo y enteros de 16 bits
function atomsFrame() {
    const b = new DataView(new ArrayBuffer(2 + ATOMS * 6));
    b.setUint8(0, A_ATOMS); b.setInt8(1, grabbed);
    pos.forEach((v, i) => b.setInt16(2 + i * 2, Math.max(-32767, Math.min(32767, v * 10000))));
    return new Uint8Array(b.buffer);
}
function handFrame() {
    if (!hand) return new Uint8Array([A_NOHAND, 0]);
    const b = new DataView(new ArrayBuffer(2 + 21 * 6));
    b.setUint8(0, A_HAND); b.setUint8(1, Math.max(0, GESTURES.indexOf(hand.g)));
    // En unidades de la escena, no de la pantalla: así cae sobre el mismo átomo en cualquier teléfono
    const { w, h, s } = view();
    hand.lm.forEach((p, i) => [((1 - p.x) * w - w / 2) / s, (p.y * h - h / 2) / s, p.z].forEach((v, k) => b.setInt16(2 + (i * 3 + k) * 2, Math.max(-32767, Math.min(32767, v * 10000)))));
    return new Uint8Array(b.buffer);
}
function receive(bytes) {
    const b = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), n = v => b.getInt16(2 + v * 2) / 10000;
    if (bytes[0] === A_ATOMS && bytes.length === 2 + ATOMS * 6) { frames++; grabbed = b.getInt8(1); for (let i = 0; i < ATOMS * 3; i++) pos[i] = n(i); }
    else if (bytes[0] === A_HAND && bytes.length === 2 + 21 * 6) {
        const { w, h, s } = view();
        hand = { g: GESTURES[bytes[1]] ?? 'idle', lm: Array.from({ length: 21 }, (_, i) => ({ x: 1 - (n(i * 3) * s + w / 2) / w, y: (n(i * 3 + 1) * s + h / 2) / h, z: n(i * 3 + 2) })) };
    }
    else if (bytes[0] === A_NOHAND) hand = null;
}

// ── Dibujar ─────────────────────────────────────────────────────────────────

function view() {
    const w = $('stage').clientWidth || 1, h = $('stage').clientHeight || 1;
    return { w, h, s: Math.min(w, h) * 0.38 };
}
function project(i, w, h) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2], s = Math.min(w, h) * 0.38;
    const x1 = x * Math.cos(yaw) + z * Math.sin(yaw), z1 = -x * Math.sin(yaw) + z * Math.cos(yaw);
    const y2 = y * Math.cos(pitch) - z1 * Math.sin(pitch), z2 = y * Math.sin(pitch) + z1 * Math.cos(pitch);
    return [w / 2 + x1 * s, h / 2 - y2 * s, z2];
}
function size() {
    const c = $('stage'), k = Math.min(devicePixelRatio, 2);
    c.width = c.clientWidth * k; c.height = c.clientHeight * k;
    $('hand').width = c.clientWidth; $('hand').height = c.clientHeight;
}
new ResizeObserver(size).observe($('stageWrap'));       // también cambia cuando crece el texto de abajo
let drag = null;
$('stage').onpointerdown = e => { drag = [e.clientX, e.clientY]; $('stage').setPointerCapture(e.pointerId); };
$('stage').onpointermove = e => { if (!drag) return; yaw += (e.clientX - drag[0]) * 0.01; pitch = Math.max(-1.5, Math.min(1.5, pitch + (e.clientY - drag[1]) * 0.01)); drag = [e.clientX, e.clientY]; };
$('stage').onpointerup = $('stage').onpointercancel = () => { drag = null; };

(function draw() {
    requestAnimationFrame(draw);
    if (!room) return;
    const c = $('stage'), g = c.getContext('2d'), k = c.width / (c.clientWidth || 1), w = c.clientWidth, h = c.clientHeight;
    g.setTransform(k, 0, 0, k, 0, 0);
    g.clearRect(0, 0, w, h);
    const list = Array.from({ length: ATOMS }, (_, i) => [...project(i, w, h), i]).sort((a, b) => a[2] - b[2]);
    for (const [x, y, z, i] of list) {
        g.globalAlpha = 0.45 + 0.4 * Math.max(0, Math.min(1, (z + 1) / 2));
        g.fillStyle = i === grabbed ? '#ffd166' : i % 3 ? '#cfe3ff' : '#ff6b6b';
        g.beginPath(); g.arc(x, y, (i === grabbed ? 9 : i % 3 ? 4 : 6) * (1 + z * 0.3), 0, 7); g.fill();
    }
    g.globalAlpha = 1;
    hand ? overlay.draw(hand.lm, hand.g) : overlay.clear();
})();
