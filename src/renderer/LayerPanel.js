import { t } from '../data/i18n.js';
import { orbitalVisible, nucleusVisible, orbitalTune, withVisible, withNucleus, withOrbital } from '../data/Looks.js';

/**
 * LayerPanel.js — Árbol de capas y orbitales, para QuantumView y para el panel de QSim
 *
 * No sabe de renderers: lee y escribe a través de un modelo.
 *   {
 *     orbitals: [{ key, layer, subshell }],  nucleus: true,
 *     visible(key, layer), nucleusVisible(), tune(orb) → { bright, size, speed, color },
 *     setVisible(keys[], bool), setNucleus(bool), setTune(key, param, valor),
 *   }
 */

// ── Colores canónicos por subcapa (igual que OrbitalBuilder.SUBSHELL_COLORS) ──
const SUBSHELL_COLORS = {
    s: '#00ffff', p: '#ff4fff', d: '#ffa500', f: '#66ff66',
};

const LAYER_ORDER = ['nucleus', 'valence', 'semi', 'core', 'inner'];

function subshellColor(subshell) {
    const m = subshell.match(/^(\d)([spdf])/);
    if (!m) return '#aaaaaa';
    const n = parseInt(m[1]), l = m[2];
    const base = SUBSHELL_COLORS[l] ?? '#aaaaaa';
    const fade = Math.max(0.3, 1 - (n - 1) * 0.12);
    const r = parseInt(base.slice(1, 3), 16);
    const g = parseInt(base.slice(3, 5), 16);
    const b = parseInt(base.slice(5, 7), 16);
    return `rgb(${Math.round(r * fade)},${Math.round(g * fade)},${Math.round(b * fade)})`;
}

function layerLabel(l) {
    const MAP = {
        valence: t('quantum.layer_valence'),
        semi:    t('quantum.layer_semi'),
        core:    t('quantum.layer_core'),
        inner:   t('quantum.layer_inner'),
        nucleus: t('quantum.nucleus_label'),
    };
    if (MAP[l]) return MAP[l];
    if (l.startsWith('shell_')) return t('quantum.layer_shell').replace('{n}', l.split('_')[1]);
    return l;
}

// ── Helpers de sincronización ─────────────────────────────────────────────────

/** Grupo y subcapa marcados solo si todos los suyos lo están */
function syncGroups(container) {
    const all = box => { const c = [...box.querySelectorAll('.orb-chk')]; return c.length > 0 && c.every(x => x.checked); };
    for (const sub of container.querySelectorAll('.lyr-subshell')) sub.querySelector('.sub-chk').checked = all(sub);
    for (const g of container.querySelectorAll('.lyr-group')) g.querySelector('.grp-chk').checked = all(g);
    syncChkAll(container);
}

function syncChkAll(container) {
    const all = [...container.querySelectorAll('.orb-chk,.single-chk')];
    const chk = container.querySelector('#chk-all');
    if (chk && all.length) chk.checked = all.every(c => c.checked);
}

// ── Fila de un orbital individual ─────────────────────────────────────────────

function makeOrbitalRow(model, container, orb, color, showDot) {
    const key = orb.key, own = model.tune(orb), on = model.visible(key, orb.layer);
    const row = (param, label, min, max, step, def) => `
            <div class="orb-trow">
                <span class="orb-tlabel">${label}</span>
                <input type="range" class="orb-sl" data-param="${param}" min="${min}" max="${max}" step="${step}" value="${own[param] ?? def}">
                <span class="orb-tval">${(own[param] ?? def).toFixed(1)}</span>
            </div>`;
    const el = document.createElement('div');
    el.className = 'lyr-orbital';
    const m     = key.match(/^(.+)_m([+-]?\d+)$/);
    const sub   = m ? m[1] : key;
    const mval  = m ? parseInt(m[2]) : null;
    const mLabel = mval !== null ? `m${mval >= 0 ? '+' : ''}${mval}` : '';

    el.innerHTML = `
        <div class="orb-main">
            <input type="checkbox" class="orb-chk" data-key="${key}" ${on ? 'checked' : ''}>
            ${showDot ? `<span class="dot" style="color:${color}">●</span>` : ''}
            <span class="orb-label">${sub}</span>
            ${mLabel ? `<span class="orb-m">${mLabel}</span>` : ''}
            <button class="orb-expand-btn" title="${t('tooltips.tune_individual')}">⋯</button>
        </div>
        <div class="orb-tune" hidden>
            ${row('bright', t('quantum.brightness'), 0, 15, 0.1, 5)}
            ${row('size', t('quantum.pt_size_short'), 0.1, 4, 0.05, 1)}
            ${row('speed', t('quantum.speed'), 0, 4, 0.05, 1)}
            <div class="orb-trow">
                <span class="orb-tlabel">${t('look.color')}</span>
                <input type="color" class="orb-color" value="${own.color ?? SUBSHELL_COLORS[sub[1]] ?? '#ffffff'}">
            </div>
        </div>`;

    el.querySelector('.orb-chk').addEventListener('change', e => {
        model.setVisible([key], e.target.checked);
        syncGroups(container);
    });
    el.querySelector('.orb-expand-btn').addEventListener('click', () => {
        const tuneDiv = el.querySelector('.orb-tune');
        tuneDiv.hidden = !tuneDiv.hidden;
        el.classList.toggle('orb-expanded', !tuneDiv.hidden);
    });
    el.querySelectorAll('.orb-sl').forEach(sl => {
        const vl = sl.nextElementSibling;
        sl.addEventListener('input', () => {
            const v = parseFloat(sl.value);
            model.setTune(key, sl.dataset.param, v);
            if (vl) vl.textContent = v.toFixed(1);
        });
    });

    el.querySelector('.orb-color').addEventListener('input', e => model.setTune(key, 'color', e.target.value));

    return el;
}

function makeNucleusRow(model, container, label, color) {
    const el = document.createElement('div');
    el.className = 'lyr lyr-single';
    el.innerHTML = `
        <input type="checkbox" class="single-chk" ${model.nucleusVisible() ? 'checked' : ''}>
        <span class="dot" style="color:${color}">●</span>
        <span>${label}</span>`;
    el.querySelector('.single-chk').addEventListener('change', e => {
        model.setNucleus(e.target.checked);
        syncChkAll(container);
    });
    return el;
}

// ── API pública ───────────────────────────────────────────────────────────────

/**
 * @param {Object}      model     — ver arriba
 * @param {HTMLElement} container
 * @param {(shell: number, visible: boolean) => void} [onBohr] — resalta la capa en el dibujo de Bohr
 */
export function buildLayerPanel(model, container, onBohr = null) {
    container.innerHTML = '';
    const tree = {};
    for (const o of model.orbitals) ((tree[o.layer] ??= {})[o.subshell] ??= []).push(o);
    const layers = Object.keys(tree).sort((a, b) => {
        const ai = LAYER_ORDER.indexOf(a), bi = LAYER_ORDER.indexOf(b);
        return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
    });

    const allRow = document.createElement('div');
    allRow.className = 'lyr lyr-all';
    allRow.innerHTML = `<label>
        <input type="checkbox" id="chk-all">
        <span class="dot" style="color:#fff">◈</span>
        <span>${t('controls.all')}</span>
    </label>`;
    container.appendChild(allRow);
    if (model.nucleus) container.appendChild(makeNucleusRow(model, container, t('quantum.nucleus_label'), '#ffffff'));

    const mark = (box, vis) => { for (const c of box.querySelectorAll('.orb-chk')) c.checked = vis; };

    layers.forEach((layer, i) => {
        const subs = Object.keys(tree[layer]).sort(), keys = subs.flatMap(s => tree[layer][s].map(o => o.key));
        const group = document.createElement('div');
        group.className = 'lyr-group';
        group.innerHTML = `
            <div class="lyr-group-header">
                <input type="checkbox" class="grp-chk">
                <span class="lyr-group-toggle">▾</span>
                <span class="lyr-group-label">${layerLabel(layer)}</span>
                <span class="lyr-group-count">${keys.length}</span>
            </div>
            <div class="lyr-group-body"></div>`;
        const body = group.querySelector('.lyr-group-body');
        group.querySelector('.lyr-group-toggle').addEventListener('click', () => group.classList.toggle('collapsed'));
        group.querySelector('.grp-chk').addEventListener('change', e => {
            mark(body, e.target.checked);
            model.setVisible(keys, e.target.checked);
            onBohr?.(layers.length - 1 - i, e.target.checked);
            syncGroups(container);
        });

        for (const subshell of subs) {
            const orbs = tree[layer][subshell], color = subshellColor(subshell);
            if (orbs.length === 1) { body.appendChild(makeOrbitalRow(model, container, orbs[0], color, true)); continue; }
            const sub = document.createElement('div');
            sub.className = 'lyr-subshell collapsed';
            sub.innerHTML = `
                <div class="lyr-sub-header">
                    <input type="checkbox" class="sub-chk">
                    <span class="dot" style="color:${color}">●</span>
                    <span class="lyr-sub-label">${subshell}</span>
                    <span class="lyr-group-toggle sub-toggle">▾</span>
                </div>
                <div class="lyr-sub-body"></div>`;
            const list = sub.querySelector('.lyr-sub-body');
            for (const o of orbs) list.appendChild(makeOrbitalRow(model, container, o, color, false));
            sub.querySelector('.sub-toggle').addEventListener('click', () => sub.classList.toggle('collapsed'));
            sub.querySelector('.sub-chk').addEventListener('change', e => {
                mark(list, e.target.checked);
                model.setVisible(orbs.map(o => o.key), e.target.checked);
                syncGroups(container);
            });
            body.appendChild(sub);
        }
        container.appendChild(group);
    });

    allRow.querySelector('input').addEventListener('change', e => {
        const vis = e.target.checked;
        mark(container, vis);
        container.querySelectorAll('.single-chk').forEach(c => { c.checked = vis; });
        model.setVisible(model.orbitals.map(o => o.key), vis);
        if (model.nucleus) model.setNucleus(vis);
        layers.forEach((_, i) => onBohr?.(layers.length - 1 - i, vis));
        syncGroups(container);
    });
    syncGroups(container);
}

/**
 * Modelo sobre una apariencia de Looks.js
 * @param {Object[]} orbitals — orbMeta.orbitals
 * @param {() => Object|null} get
 * @param {(look: Object) => void} set
 */
export function lookModel(orbitals, get, set) {
    return {
        nucleus:  true,
        orbitals: orbitals.map(o => {
            const l = 'spdf'[o.l] ?? 's';
            return { key: o.orbital_key ?? `${o.n}${l}_m${o.m >= 0 ? '+' : ''}${o.m}`, layer: o.layer ?? 'inner', subshell: o.subshell ?? `${o.n}${l}` };
        }),
        visible:        (key, layer) => orbitalVisible(get(), key, layer),
        nucleusVisible: () => nucleusVisible(get()),
        tune:           o => orbitalTune(get(), { orbKey: o.key, subshell: o.subshell, layer: o.layer }),
        setVisible:     (keys, v) => set(withVisible(get(), keys, v)),
        setNucleus:     v => set(withNucleus(get(), v)),
        setTune:        (key, param, v) => set(withOrbital(get(), key, param, v)),
    };
}
