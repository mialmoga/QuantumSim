/**
 * QrCamera.js — Dibujar y leer códigos QR sin internet
 *
 * Lee con el detector del navegador si lo trae; si no, con jsQR (lib/qr).
 */

import qrcode from '../../lib/qr/qrcode.js';

/** Dibuja `text` en un canvas, con puntos enteros para que salga nítido */
export function drawQR(canvas, text, size = 900) {
    const q = qrcode(0, 'L');
    q.addData(text, 'Byte');
    q.make();
    const n = q.getModuleCount(), margin = 3, k = Math.max(2, Math.floor(size / (n + margin * 2)));
    canvas.width = canvas.height = (n + margin * 2) * k;
    const c = canvas.getContext('2d');
    c.fillStyle = '#fff'; c.fillRect(0, 0, canvas.width, canvas.height);
    c.fillStyle = '#000';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) c.fillRect((x + margin) * k, (y + margin) * k, k, k);
}

let _jsQR = null;
const loadJsQR = () => _jsQR ??= new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = new URL('../../lib/qr/jsQR.js', import.meta.url);
    s.onload = () => ok(globalThis.jsQR);
    s.onerror = no;
    document.head.append(s);
});

export class QrCamera {

    constructor(video) { this.video = video; this._run = 0; }

    /**
     * @param {'user'|'environment'} facing
     * @param {(text: string) => boolean} onRead — true: ya era el que se buscaba, dejar de leer
     */
    async start(facing, onRead) {
        this.stop();
        const run = this._run;
        const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } } });
        if (run !== this._run) { stream.getTracks().forEach(t => t.stop()); return; }
        this.video.srcObject = stream;
        this.video.style.transform = facing === 'user' ? 'scaleX(-1)' : '';      // solo la vista previa
        await this.video.play();

        let native = null;
        try { if ((await globalThis.BarcodeDetector?.getSupportedFormats())?.includes('qr_code')) native = new BarcodeDetector({ formats: ['qr_code'] }); } catch { /* jsQR */ }
        const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
        const read = async () => {
            if (native) try { return (await native.detect(this.video)).map(b => b.rawValue); } catch { native = null; }
            const jsQR = await loadJsQR(), w = this.video.videoWidth, h = this.video.videoHeight, k = Math.min(1, 800 / Math.max(w, h));
            canvas.width = w * k; canvas.height = h * k;
            ctx.drawImage(this.video, 0, 0, canvas.width, canvas.height);
            const r = jsQR(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, { inversionAttempts: 'dontInvert' });
            return r ? [r.data] : [];
        };
        (async () => {
            while (run === this._run) {
                if (this.video.readyState >= 2) for (const text of await read()) if (run === this._run && onRead(text)) { this.stop(); return; }
                await new Promise(ok => setTimeout(ok, 90));
            }
        })().catch(e => console.warn('[QrCamera]', e));
    }

    stop() {
        this._run++;
        this.video.srcObject?.getTracks().forEach(t => t.stop());
        this.video.srcObject = null;
    }
}
