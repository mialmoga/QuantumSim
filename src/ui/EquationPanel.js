/**
 * EquationPanel.js — Teclado de ecuaciones
 *
 * Escribe con subíndices automáticos, revisa el balance mientras escribes,
 * balancea, estima el calor de reacción y pone los reactivos en el recipiente.
 *
 * El mismo botón de número sirve para todo: después de un elemento es subíndice,
 * al inicio de una sustancia es coeficiente (ver prettify en Equation.js).
 */

import * as THREE from 'three';
import { parseEquation, countAtoms, isBalanced, balance, format, prettify, atomsKey, parseFormula }
    from '../chemistry/Equation.js';
import { MoleculeFactory } from '../structures/MoleculeFactory.js';
import { ElementLoader }   from '../data/ElementLoader.js';
import { tableEnergy }     from '../physics/BondData.js';
import { t }               from '../data/i18n.js';

const KEYS = [
    'H', 'C', 'N', 'O', 'S', 'P', 'Cl', 'Br',
    'Na', 'K', 'Li', 'Mg', 'Ca', 'Al', 'Fe', 'Cu',
    '1', '2', '3', '4', '5', '6', '7', '8',
    '9', '0', '(', ')', '+', '→', '⇌', 'Δ',
];
const SPACED    = new Set(['+', '→', '⇌']);
const MAX_ATOMS = 240;
const SPACING   = 330;      // pm entre moléculas al ponerlas
const HEAT_K    = 1500;     // lo que significa Δ

let _ctx = null, _factory = null, _byAtoms = new Map(), _input, _status, _times = 4, _heated = false;
const $ = id => document.getElementById(id);

export const EquationPanel = {

    /** @param {{world, qr, clear: () => void}} ctx */
    async init(ctx) {
        _ctx     = ctx;
        _input   = $('eqInput');
        _status  = $('eqStatus');
        if (!_input) return;
        _factory = new MoleculeFactory(ctx.world);
        await _factory.init();
        for (const m of _factory.getList()) {
            const key = atomsKey(parseFormula(m.formula));
            if (!_byAtoms.has(key)) _byAtoms.set(key, m);
        }

        const pad = $('eqKeys');
        for (const k of KEYS) pad.append(_key(k, () => _insert(SPACED.has(k) ? ` ${k} ` : k)));
        _hold($('eqBack'), _backspace);
        _hold($('eqClear'), () => { _input.value = ''; _refresh(); });
        _hold($('eqNative'), () => {
            const on = _input.inputMode === 'none';
            _input.inputMode = on ? 'text' : 'none';
            $('eqNative').classList.toggle('active', on);
            _input.blur(); _input.focus();
        });
        _input.addEventListener('input', () => _set(_input.value, _input.selectionStart));
        $('eqBalance').addEventListener('click', _balance);
        $('eqPlace').addEventListener('click', _place);
        $('eqLess').addEventListener('click', () => _setTimes(_times - 1));
        $('eqMore').addEventListener('click', () => _setTimes(_times + 1));
        document.addEventListener('languageChanged', _refresh);
        _setTimes(4);
    },
};

// ── Escritura ───────────────────────────────────────────────────────────────

/** Botón que no le quita el foco al texto */
function _hold(btn, fn) {
    btn.addEventListener('pointerdown', e => e.preventDefault());
    btn.addEventListener('click', fn);
    return btn;
}
function _key(label, fn) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = /[A-Z]/.test(label) ? 'eq-key' : 'eq-key eq-key--sym';
    b.textContent = label;
    return _hold(b, fn);
}

function _set(text, caret) {
    const head = prettify(text.slice(0, caret));
    _input.value = prettify(text);
    _input.setSelectionRange(head.length, head.length);
    _input.scrollLeft = head.length > 20 ? _input.scrollWidth : _input.scrollLeft;
    _refresh();
}
const _caret = () => document.activeElement === _input ? _input.selectionStart : _input.value.length;

function _insert(s) {
    const c = _caret(), v = _input.value;
    const end = document.activeElement === _input ? _input.selectionEnd : c;
    _set(v.slice(0, c) + s + v.slice(end), c + s.length);
}
function _backspace() {
    const c = _caret(), v = _input.value;
    // Un signo se borra con sus espacios
    const n = /\s[+→⇌]\s$/.exec(v.slice(0, c)) ? 3 : 1;
    if (c) _set(v.slice(0, c - n) + v.slice(c), c - n);
}

// ── Revisión en vivo ────────────────────────────────────────────────────────

function _parse() {
    if (!_input.value.trim()) return null;
    try { return parseEquation(_input.value); }
    catch (e) { return { error: e }; }
}

function _refresh() {
    const eq = _parse();
    _status.replaceChildren();
    $('eqBalance').disabled = !eq || !!eq.error || !eq.right.length;
    $('eqPlace').disabled   = !eq || !!eq.error;
    if (!eq) return _say(t('equation.empty'));
    if (eq.error) return _say(t(`equation.err_${eq.error.code ?? 'formula'}`).replace('{x}', eq.error.what ?? ''), 'bad');
    if (!eq.right.length) return _say(t('equation.no_products'));

    const ok = isBalanced(eq);
    _say(t(ok ? 'equation.balanced' : 'equation.unbalanced'), ok ? 'good' : 'bad');
    const row = document.createElement('div');
    row.className = 'eq-counts';
    for (const c of countAtoms(eq)) {
        const s = document.createElement('span');
        s.className = c.left === c.right ? 'good' : 'bad';
        s.textContent = `${c.symbol} ${c.left} ${c.left === c.right ? '=' : '≠'} ${c.right}`;
        row.append(s);
    }
    _status.append(row);
    const dH = ok ? _heatOf(eq) : null;
    if (dH !== null) _say(t(dH < 0 ? 'equation.releases' : 'equation.absorbs').replace('{x}', Math.round(Math.abs(dH))));
}
function _say(text, cls = '') {
    const p = document.createElement('p');
    p.className = cls;
    p.textContent = text;
    _status.append(p);
}

function _balance() {
    const eq = _parse();
    if (!eq || eq.error) return;
    const x = balance(eq);
    if (!x) { _status.replaceChildren(); return _say(t('equation.impossible'), 'bad'); }
    _set(format(eq, x), Infinity);
}

/** kJ por ecuación, sumando enlaces rotos y formados. null si falta algún dato */
function _heatOf(eq) {
    const energy = term => {
        const mol = _byAtoms.get(atomsKey(term.atoms));
        if (!mol) return null;
        let sum = 0;
        for (const b of _factory._molecules[mol.index].bonds) {
            const at = _factory._molecules[mol.index].atoms, e = tableEnergy(at[b.from].element, at[b.to].element, b.order ?? 1);
            if (e === null) return null;
            sum += e;
        }
        return sum * term.n;
    };
    let total = 0;
    for (const [terms, sign] of [[eq.left, 1], [eq.right, -1]]) for (const term of terms) {
        const e = energy(term);
        if (e === null) return null;
        total += sign * e;
    }
    return total;
}

// ── Al recipiente ───────────────────────────────────────────────────────────

function _setTimes(n) {
    _times = Math.max(1, Math.min(12, n));
    $('eqTimes').textContent = `×${_times}`;
}

/** Cómo construir un término: molécula de la biblioteca o átomos sueltos */
function _recipe(term) {
    const mol = _byAtoms.get(atomsKey(term.atoms));
    if (mol) return { mol };
    const syms = Object.keys(term.atoms);
    if (syms.length === 1 && ElementLoader.getMeta(syms[0])) return { atom: syms[0], count: term.atoms[syms[0]] };
    return null;
}

const _slider = (id, v) => { const e = $(id); if (e) { e.value = v; e.dispatchEvent(new Event('input')); } };
const _check  = (id, v) => { const e = $(id); if (e && e.checked !== v) { e.checked = v; e.dispatchEvent(new Event('change')); } };

async function _place() {
    const eq = _parse();
    if (!eq || eq.error) return;
    const missing = eq.left.filter(x => !_recipe(x)).map(x => x.formula);
    _status.replaceChildren();
    if (missing.length) return _say(t('equation.unknown').replace('{x}', missing.join(', ')), 'bad');

    const perSet = eq.left.reduce((s, x) => s + x.n * Object.values(x.atoms).reduce((a, b) => a + b, 0), 0);
    const times  = Math.min(_times, Math.floor(MAX_ATOMS / perSet));
    if (times < 1) return _say(t('equation.too_many').replace('{x}', MAX_ATOMS), 'bad');

    const items = [];
    for (let k = 0; k < times; k++) for (const term of eq.left) {
        const r = _recipe(term);
        for (let i = 0; i < term.n * (r.count ?? 1); i++) items.push(r);
    }
    for (let i = items.length - 1; i > 0; i--) {           // mezclar
        const j = Math.floor(Math.random() * (i + 1));
        [items[i], items[j]] = [items[j], items[i]];
    }

    $('eqPlace').disabled = true;
    try {
        $('modeDesign')?.click();
        if ($('eqEmpty').checked) _ctx.clear();
        // Moléculas grandes necesitan más lugar
        const size = Math.max(...items.map(r => r.mol ? _reach(r.mol.index) : 0));
        const gap  = Math.max(SPACING, size * 2 + 240), side = Math.ceil(Math.cbrt(items.length));
        const layers = Math.ceil(items.length / side ** 2);
        const L = Math.max(1000, side * gap + 160), H = Math.max(1000, layers * gap + 200);
        const floor = _ctx.world.params.floorY;
        _slider('boxWidthSlider', Math.ceil(L / 100));
        _slider('ceilingYSlider', Math.ceil((floor + H) / 100));
        _check('boxToggle', true);

        for (let i = 0; i < items.length; i++) {
            const pos = new THREE.Vector3(
                (i % side - (side - 1) / 2) * gap,
                floor + H / 2 + (Math.floor(i / side ** 2) - (layers - 1) / 2) * gap,
                (Math.floor(i / side) % side - (side - 1) / 2) * gap);
            const r = items[i];
            if (r.atom) { await _ctx.world.addAtom(r.atom, pos); continue; }
            const { atoms } = await _factory.create(r.mol.index, pos);
            const q = new THREE.Quaternion().random();
            for (const a of atoms) a.position.sub(pos).applyQuaternion(q).add(pos);
        }
        if (eq.heat) { _slider('tempSlider', HEAT_K); _check('tempEnabledToggle', true); }
        else if (_heated) _slider('tempSlider', 300);         // quitar el calor de la Δ anterior
        _heated = eq.heat;

        const { camera, controls } = _ctx.qr, far = Math.max(L, H) / 2 / Math.tan(camera.fov * Math.PI / 360);
        controls.target.set(0, floor + H / 2, 0);
        camera.position.set(far * 0.35, floor + H * 0.75, far * 1.15 / Math.min(1, camera.aspect) + L / 2);
        controls.update();
        _say(t(eq.heat ? 'equation.placed_hot' : 'equation.placed').replace('{x}', items.length), 'good');
    } catch (err) {
        console.error('[EquationPanel]', err);
        _say(err.message, 'bad');
    } finally { $('eqPlace').disabled = false; }
}

function _reach(index) {
    return Math.max(..._factory._molecules[index].atoms.map(a => Math.hypot(...a.position)));
}
