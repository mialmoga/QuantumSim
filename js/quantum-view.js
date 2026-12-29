/**
 * quantum-view.js
 * Lógica de QuantumView — standalone viewer de orbitales
 * Extraído de QuantumView.html para mantenibilidad
 */

import { QuantumRenderer } from '../src/renderer/QuantumRenderer.js';
import { ElementLoader }   from '../src/data/ElementLoader.js';
import { Looks, tune, withColor, withTune, withMaterial, parseLook, downloadLook, materialLayer, merge } from '../src/data/Looks.js';
import { buildLayerPanel as buildTree, lookModel } from '../src/renderer/LayerPanel.js';
import { initI18n, t, updateDOM, getLanguage } from '../src/data/i18n.js';

// ── Estado ────────────────────────────────────────────────────────────────────
let loading = false;

// Lo que se está diseñando, por elemento. No llega al simulador hasta "Guardar apariencia"
const drafts  = new Map();
const getLook = () => drafts.get(qr.currentSymbol) ?? null;
function setLook(look) {
    if (!qr.currentSymbol) return;
    drafts.set(qr.currentSymbol, look);
    qr.setLook(look);
    document.getElementById('qv-unsaved')?.toggleAttribute('hidden', look === Looks.element(qr.currentSymbol));
}

// ── DOM ───────────────────────────────────────────────────────────────────────
const isMobile   = () => window.innerWidth < 768;
const selector   = document.getElementById('qv-selector');
const handle     = document.getElementById('qv-sel-handle');
const tunePanel  = document.getElementById('tune-panel');
const tuneHeader = document.getElementById('tune-header');
const overlay    = document.getElementById('qv-overlay');
const layersList = document.getElementById('layers-list');

// ── i18n ──────────────────────────────────────────────────────────────────────
await initI18n();
updateDOM();
document.addEventListener('languageChanged', updateDOM);

// ── Renderer ──────────────────────────────────────────────────────────────────
const qr = new QuantumRenderer(document.getElementById('qv-canvas'), { eagerLoad: true });
window._qr = qr; // DEBUG — quitar antes de producción
await qr.init();

// ── Datos ─────────────────────────────────────────────────────────────────────
await ElementLoader.init();
buildSelector();

// ── Selector de elementos (bottom sheet) ─────────────────────────────────────
let sheetOpen = false, swipeStartY = 0;
const openSheet  = () => { sheetOpen = true;  selector.classList.add('open'); };
const closeSheet = () => { sheetOpen = false; selector.classList.remove('open'); };

handle.addEventListener('click', () => sheetOpen ? closeSheet() : openSheet());
handle.addEventListener('touchstart', e => { swipeStartY = e.touches[0].clientY; }, { passive: true });
handle.addEventListener('touchend',   e => {
    const dy = swipeStartY - e.changedTouches[0].clientY;
    if (dy > 20) openSheet(); else if (dy < -20) closeSheet();
}, { passive: true });

if (!isMobile()) {
    selector.classList.remove('collapsed');
}
// Collapse siempre registrado — el botón solo es visible en desktop via CSS
document.getElementById('qv-collapse-btn')
    ?.addEventListener('click', () => selector.classList.toggle('collapsed'));

window.addEventListener('resize', () => {
    if (!isMobile()) selector.classList.remove('collapsed');
});

// ── Tune panel ────────────────────────────────────────────────────────────────
const tuneSlot   = document.getElementById('qv-tune-slot');
const tuneHandle = document.getElementById('qv-tune-handle');
const tuneBody   = document.getElementById('tune-body');

function applyTuneLayout() {
    if (isMobile()) {
        if (tuneBody.parentElement !== tuneSlot) tuneSlot.appendChild(tuneBody);
        tunePanel.style.display = 'none';
    } else {
        if (tuneBody.parentElement !== tunePanel) tunePanel.appendChild(tuneBody);
        tunePanel.style.display = 'flex';
        tunePanel.classList.add('open');
    }
}
applyTuneLayout();
window.addEventListener('resize', applyTuneLayout);

const openTune  = () => { tuneSlot.classList.add('open'); };
const closeTune = () => { tuneSlot.classList.remove('open'); overlay?.classList.remove('visible'); };

if (tuneHandle) tuneHandle.addEventListener('click', () => tuneSlot.classList.toggle('open'));
document.getElementById('tune-close').addEventListener('click', closeTune);

tuneHeader.addEventListener('click', e => {
    if (isMobile()) return;
    if (e.target.id === 'tune-close') return;
    tunePanel.classList.toggle('collapsed');
});

document.getElementById('qv-group-filter').addEventListener('wheel', e => {
    e.preventDefault();
    document.getElementById('qv-group-filter').scrollLeft += e.deltaY || e.deltaX;
}, { passive: false });

// ── Sliders globales ──────────────────────────────────────────────────────────
const SLIDERS = { bright: 'bright', size: 'size', speed: 'speed', amp: 'amp', edge: 'edge', blink: 'blink' };
const digits  = key => key === 'edge' ? 3 : 2;

for (const key of ['bloom', 'thresh']) {                 // son de la pantalla, no del elemento
    const sl = document.getElementById(`sl-${key}`), vl = document.getElementById(`vl-${key}`);
    sl?.addEventListener('input', () => { qr.setTuning(key, +sl.value, 'all'); vl.textContent = (+sl.value).toFixed(2); });
}
for (const key of Object.keys(SLIDERS)) {
    const sl = document.getElementById(`sl-${key}`), vl = document.getElementById(`vl-${key}`);
    sl?.addEventListener('input', () => { setLook(withTune(getLook(), key, +sl.value)); vl.textContent = (+sl.value).toFixed(digits(key)); });
}
const colorInput = document.getElementById('look-color');
colorInput.addEventListener('input', () => setLook(withColor(getLook(), colorInput.value)));

/** Lleva la apariencia actual a todos los controles */
function syncControls() {
    const look = getLook();
    for (const key of Object.keys(SLIDERS)) {
        const v = tune(look, key);
        document.getElementById(`sl-${key}`).value = v;
        document.getElementById(`vl-${key}`).textContent = v.toFixed(digits(key));
    }
    colorInput.value = look?.color ?? '#' + parseInt(String(qr._meta?.identity?.color ?? '0xaaaaaa').replace('0x', ''), 16).toString(16).padStart(6, '0');
    for (const sel of document.querySelectorAll('.mat-select')) _showMaterial(sel.dataset.layer, look?.materials?.[sel.dataset.layer] ?? null);
    buildLayerPanel();
}

function flash(id, text) {
    const btn = document.getElementById(id), old = btn.innerHTML;
    if (btn._flash) return;
    btn.textContent = text;
    btn._flash = setTimeout(() => { btn.innerHTML = old; btn._flash = null; }, 1500);
}

document.getElementById('btn-save-look').addEventListener('click', () => {
    const sym = qr.currentSymbol;
    if (!sym) { alert(t('messages.load_element_first')); return; }
    const ok = Looks.setElement(sym, getLook());
    drafts.set(sym, Looks.element(sym));
    setLook(Looks.element(sym));
    flash('btn-save-look', ok ? t('look.saved').replace('{el}', sym) : t('look.not_saved'));
});
document.getElementById('btn-reset-look').addEventListener('click', () => { setLook(null); if (qr.currentSymbol) syncControls(); });
document.getElementById('btn-export-look').addEventListener('click', () => {
    if (!qr.currentSymbol) { alert(t('messages.load_element_first')); return; }
    downloadLook(qr.currentSymbol, getLook() ?? {});
});
const lookFile = document.getElementById('look-file');
document.getElementById('btn-import-look').addEventListener('click', () => lookFile.click());
lookFile.addEventListener('change', async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file || !qr.currentSymbol) return;
    try {
        const { shader, look } = parseLook(await file.text());
        setLook(shader ? withMaterial(getLook(), materialLayer(shader), shader) : merge({}, look));
        syncControls();
    } catch { alert(t('look.bad_file')); }
});

// ── Modal de materiales ───────────────────────────────────────────────────────

// Materiales base — cargados desde /src/materials/index.json
let BASE_MATERIAL_IDS = [];
try {
    const res = await fetch('./src/materials/index.json');
    if (res.ok) {
        const idx = await res.json();
        BASE_MATERIAL_IDS = idx.materials ?? [];
        console.log(`[QV] ${BASE_MATERIAL_IDS.length} materiales disponibles`);
    }
} catch (e) {
    console.warn('[QV] No se pudo cargar materials/index.json:', e);
}

const matOverlay = document.getElementById('mat-modal-overlay');
const matModal   = document.getElementById('mat-modal');

document.getElementById('btn-materials')?.addEventListener('click', () => {
    matOverlay.classList.add('open');
});
document.getElementById('mat-modal-close')?.addEventListener('click', () => {
    matOverlay.classList.remove('open');
});
matOverlay.addEventListener('click', e => {
    if (e.target === matOverlay) matOverlay.classList.remove('open');
});

// Poblar desplegables con materiales base
async function populateMatSelects() {
    const presets = await Promise.all(BASE_MATERIAL_IDS.map(async id => {
        try { const r = await fetch(`./src/materials/${id}.json`); return r.ok ? { id, preset: await r.json() } : null; }
        catch { return null; }
    }));
    for (const sel of document.querySelectorAll('.mat-select')) {
        const sphere = sel.dataset.layer === 'sphere';
        for (const p of presets) {
            // La esfera solo acepta target=sphere; las capas, solo target=orbital
            if (!p || (sphere ? p.preset.target !== 'sphere' : p.preset.target && p.preset.target !== 'orbital')) continue;
            sel.appendChild(Object.assign(document.createElement('option'), { value: p.id, textContent: p.preset.name ?? p.id }));
        }
        if (qr.currentSymbol) _showMaterial(sel.dataset.layer, getLook()?.materials?.[sel.dataset.layer] ?? null);
    }
}
populateMatSelects();

// Aplicar material seleccionado desde desplegable
document.querySelectorAll('.mat-select').forEach(sel => {
    sel.addEventListener('change', async () => {
        const layer = sel.dataset.layer;
        const id    = sel.value;
        if (!id) {
            setLook(withMaterial(getLook(), layer, null));
            _showMaterial(layer, null);
            return;
        }
        try {
            const res    = await fetch(`./src/materials/${id}.json`);
            const preset = await res.json();
            _applyMaterialPreset(layer, preset);
        } catch (e) {
            console.error('Error cargando material:', e);
        }
    });
});

// Cargar material desde archivo
document.querySelectorAll('.mat-load-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        const layer = btn.dataset.layer;
        document.querySelector(`.mat-file-input[data-layer="${layer}"]`)?.click();
    });
});

document.querySelectorAll('.mat-file-input').forEach(input => {
    input.addEventListener('change', async e => {
        const file  = e.target.files[0];
        const layer = input.dataset.layer;
        if (!file) return;
        try {
            const preset = JSON.parse(await file.text());
            _applyMaterialPreset(layer, preset);
        } catch (e) {
            alert(t('messages.file_load_error') + ': ' + e.message);
        }
        e.target.value = '';
    });
});

function _applyMaterialPreset(layer, preset) {
    if (!preset.compiled?.vert || !preset.compiled?.frag) {
        alert(t('messages.preset_no_shaders').replace('{name}', preset.name ?? '?'));
        return;
    }
    if (!qr.currentSymbol) { alert(t('messages.load_element_first')); return; }
    setLook(withMaterial(getLook(), layer, preset));
    _showMaterial(layer, preset);
}

/** Refleja en el menú el material de una capa; los que no son de la lista van como 📂 */
function _showMaterial(layer, preset) {
    const sel = document.querySelector(`.mat-select[data-layer="${layer}"]`), name = preset?.name ?? layer;
    document.getElementById(`mat-active-${layer}`).textContent = preset ? name : '—';
    const known = [...sel.options].find(o => o.value && o.value !== '__custom__' && o.textContent === name);
    if (!preset || known) { sel.value = preset ? known.value : ''; return; }
    let custom = sel.querySelector('option[value="__custom__"]');
    if (!custom) { custom = document.createElement('option'); custom.value = '__custom__'; sel.appendChild(custom); }
    custom.textContent = `📂 ${name}`;
    sel.value = '__custom__';
}

// ── Panel de capas ────────────────────────────────────────────────────────────
function buildLayerPanel() {
    const wasOn = document.getElementById('chk-sphere')?.checked ?? true;
    buildTree(lookModel(qr._orbMeta?.orbitals ?? [], getLook, setLook), layersList);

    // Esfera: solo para esta vista previa, no se guarda
    const row = document.createElement('div');
    row.className = 'lyr lyr-sphere';
    row.innerHTML = `
        <div class="orb-main">
            <input type="checkbox" id="chk-sphere" ${wasOn ? 'checked' : ''}>
            <span class="dot" style="color:#64c8ff">◉</span>
            <span class="orb-label">${t('quantum.sphere_lod')}</span>
        </div>`;
    row.querySelector('input').addEventListener('change', e => qr.setSphereVisible(e.target.checked));
    layersList.firstChild.after(row);
}

// ── Selector de elementos ─────────────────────────────────────────────────────
function buildSelector() {
    const grid    = document.getElementById('qv-grid');
    const search  = document.getElementById('qv-search');
    const grpBtns = document.querySelectorAll('.grp-btn');
    const all     = ElementLoader.getAllMeta();
    let   group   = 'all';

    function render(list) {
        grid.innerHTML = '';
        list.forEach(el => {
            const hex = parseInt((el.color ?? '0xaaaaaa').replace('0x',''), 16);
            const btn = document.createElement('button');
            btn.className   = 'el-btn';
            btn.dataset.sym = el.symbol;
            btn.innerHTML   = `<span class="el-num">${el.number}</span>
                               <span class="el-sym" style="color:#${hex.toString(16).padStart(6,'0')}">${el.symbol}</span>
                               <span class="el-name-small">${getLanguage() === 'en' ? (el.name_eng ?? el.symbol) : (el.name_es ?? el.symbol)}</span>`;
            btn.addEventListener('click', () => {
                selectElement(el.symbol);
            });
            grid.appendChild(btn);
        });
    }

    function filter() {
        const q = search.value.trim().toLowerCase();
        let list = group === 'all' ? all : all.filter(e => e.group === group);
        if (q) list = list.filter(e =>
            e.symbol.toLowerCase().includes(q) ||
            (e.name_es  ?? '').toLowerCase().includes(q) ||
            (e.name_eng ?? '').toLowerCase().includes(q) ||
            String(e.number).includes(q)
        );
        render(list);
    }

    search.addEventListener('input', filter);
    grpBtns.forEach(b => b.addEventListener('click', () => {
        grpBtns.forEach(x => x.classList.remove('active'));
        b.classList.add('active');
        group = b.dataset.group;
        filter();
    }));
    render(all);
}

// ── Cargar elemento ───────────────────────────────────────────────────────────
async function selectElement(symbol) {
    if (loading) return;
    loading = true;
    document.getElementById('qv-load-sym').textContent = symbol;
    document.getElementById('qv-loading').classList.add('visible');
    document.querySelectorAll('.el-btn').forEach(b =>
        b.classList.toggle('active', b.dataset.sym === symbol)
    );
    try {
        await qr.loadElement(symbol);
        if (!drafts.has(symbol)) drafts.set(symbol, Looks.element(symbol));
        setLook(getLook());
        const sphere = document.getElementById('chk-sphere')?.checked ?? true;
        syncControls();
        if (sphere) qr.showSphere(); else qr.setSphereVisible(false);
        fit.copy(qr.camera.position);
        // Panel: no se abre automáticamente — el usuario decide
    } finally {
        document.getElementById('qv-loading').classList.remove('visible');
        loading = false;
    }
}

// ── Fullscreen ────────────────────────────────────────────────────────────────
const fsBtn = document.getElementById('qv-fullscreen-btn');
if (fsBtn) {
    const updateFsIcon = () => {
        const isFull = !!(document.fullscreenElement || document.webkitFullscreenElement);
        fsBtn.textContent = isFull ? '✕' : '⛶';
        fsBtn.title = isFull ? t('tooltips.fullscreen_exit') : t('tooltips.fullscreen');
    };
    fsBtn.addEventListener('click', () => {
        const el = document.documentElement;
        if (document.fullscreenElement || document.webkitFullscreenElement) {
            (document.exitFullscreen || document.webkitExitFullscreen).call(document);
        } else {
            (el.requestFullscreen || el.webkitRequestFullscreen).call(el);
        }
    });
    document.addEventListener('fullscreenchange',       updateFsIcon);
    document.addEventListener('webkitfullscreenchange', updateFsIcon);
}

// ── Centrar ───────────────────────────────────────────────────────────────────
// Arrastrar con dos dedos mueve en el plano de la pantalla, y nunca tan lejos que el átomo se pierda
qr.controls.screenSpacePanning = true;
const centerBtn = document.getElementById('qv-center-btn'), target = qr.controls.target;
let fit = qr.camera.position.clone(), flight = 0;
qr.controls.addEventListener('change', () => {
    const far = qr.camera.position.distanceTo(target) * 0.45, d = target.length();
    if (d > far && !flight) { const k = far / d - 1; qr.camera.position.addScaledVector(target, k); target.multiplyScalar(1 + k); }
    centerBtn.classList.toggle('off', target.length() > 1);
});
qr.controls.addEventListener('start', () => { cancelAnimationFrame(flight); flight = 0; });
/** El átomo al centro. Si ya estaba, vuelve además a la distancia inicial */
function center() {
    cancelAnimationFrame(flight);
    const from = target.clone(), eye = qr.camera.position.clone().sub(target), d0 = eye.length(), d1 = from.length() > 1 ? d0 : fit.length(), t0 = performance.now();
    eye.normalize();
    const step = now => {
        const k = Math.min(1, (now - t0) / 450), s = k * k * (3 - 2 * k);
        target.copy(from).multiplyScalar(1 - s);
        qr.camera.position.copy(target).addScaledVector(eye, d0 * Math.pow(d1 / d0, s));
        flight = k < 1 ? requestAnimationFrame(step) : 0;
        qr.controls.update();
    };
    flight = requestAnimationFrame(step);
}
centerBtn.addEventListener('click', center);
let tapped = 0, tapAt = [0, 0];
document.getElementById('qv-canvas').addEventListener('pointerup', e => {
    const now = performance.now(), near = Math.hypot(e.clientX - tapAt[0], e.clientY - tapAt[1]) < 30;
    if (e.isPrimary && near && now - tapped < 320) { tapped = 0; center(); } else { tapped = now; tapAt = [e.clientX, e.clientY]; }
});

// Abierto desde el simulador: QuantumView.html?el=Na
const asked = new URLSearchParams(location.search).get('el');
if (asked && ElementLoader.getMeta(asked)) selectElement(asked);
