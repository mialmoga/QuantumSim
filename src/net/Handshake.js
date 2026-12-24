/**
 * Handshake.js — La presentación entre dos dispositivos, tan corta que cabe en un QR
 *
 * WebRTC pide intercambiar dos textos (SDP) de ~600 letras. Casi todo es siempre igual:
 * aquí solo viaja lo que cambia (clave, huella y direcciones) y del otro lado se rearma.
 *
 *   Q1|O|sala|oferta|id|nombre|ufrag|pwd|huella|dir~puerto,dir~puerto
 *      O = invitación, A = respuesta
 */

const TAG = 'Q1';

/** Espera a que el navegador junte sus direcciones de red local */
export function gathered(pc, ms = 2000) {
    if (pc.iceGatheringState === 'complete') return Promise.resolve();
    return new Promise(ok => {
        const timer = setTimeout(ok, ms);
        pc.addEventListener('icegatheringstatechange', () => {
            if (pc.iceGatheringState === 'complete') { clearTimeout(timer); ok(); }
        });
    });
}

const b64   = hex => btoa(String.fromCharCode(...hex.split(':').map(h => parseInt(h, 16)))).replace(/=+$/, '');
const unb64 = s => [...atob(s)].map(c => c.charCodeAt(0).toString(16).padStart(2, '0').toUpperCase()).join(':');

/** @param {{ sdp: string, answer: boolean, room, offer, id, name }} o */
export function pack({ sdp, answer, room, offer, id, name }) {
    const get = re => sdp.match(re)?.[1] ?? '';
    const dirs = [...sdp.matchAll(/^a=candidate:\S+ 1 udp \S+ (\S+) (\d+) typ host/gmi)]
        // Sin permiso de cámara el navegador esconde la IP tras un nombre .local
        .map(([, ip, port]) => `${ip.endsWith('.local') ? '*' + ip.slice(0, -6).replace(/-/g, '') : ip}~${port}`)
        .sort((a, b) => a.includes(':') - b.includes(':'))          // IPv4 primero
        .slice(0, 4);
    return [TAG, answer ? 'A' : 'O', room, offer, id, encodeURIComponent(name), get(/^a=ice-ufrag:(\S+)/m), get(/^a=ice-pwd:(\S+)/m),
        b64(get(/^a=fingerprint:sha-256 (\S+)/mi)), dirs.join(',')].join('|');
}

/** @returns {{ sdp, answer, room, offer, id, name } | null} null si no es una presentación de QSim */
export function unpack(text) {
    const p = String(text).split('|');
    if (p.length !== 10 || p[0] !== TAG || !/^[OA]$/.test(p[1])) return null;
    const [, kind, room, offer, id, name, ufrag, pwd, print, dirs] = p;
    if (![room, offer, id].every(s => /^[a-z0-9]{3,12}$/i.test(s)) || !/^[\w+/]{4,64}$/.test(ufrag) || !/^[\w+/]{22,256}$/.test(pwd) || !/^[\w+/]{43}$/.test(print)) return null;
    const answer = kind === 'A';
    const cands = dirs.split(',').filter(Boolean).slice(0, 4).map((d, i) => {
        let [ip, port] = d.split('~');
        if (/^\*[0-9a-f]{32}$/i.test(ip)) ip = ip.slice(1).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5') + '.local';
        else if (!/^[0-9a-f.:]+$/i.test(ip)) return null;
        return /^\d{1,5}$/.test(port) ? `a=candidate:${i + 1} 1 udp ${2122260223 - i * 256} ${ip} ${port} typ host` : null;
    }).filter(Boolean);
    let label = '';
    try { label = decodeURIComponent(name).slice(0, 24); } catch { /* nombre dañado: sin nombre */ }
    const sdp = ['v=0', 'o=- 1 2 IN IP4 127.0.0.1', 's=-', 't=0 0', 'a=group:BUNDLE 0',
        'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0', 'a=mid:0',
        `a=ice-ufrag:${ufrag}`, `a=ice-pwd:${pwd}`, `a=fingerprint:sha-256 ${unb64(print)}`,
        `a=setup:${answer ? 'active' : 'actpass'}`, 'a=sctp-port:5000', 'a=max-message-size:262144', ...cands, ''].join('\r\n');
    return { sdp, answer, room, offer, id, name: label };
}
