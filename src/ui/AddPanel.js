/**
 * AddPanel.js — Conecta el panel "Agregar" con MoleculeFactory y CrystalFactory
 *
 * Genera los botones de moléculas dinámicamente desde moleculas.json.
 * Conecta los botones de cristales (NaCl, Fe, Diamante, Hielo).
 * Cada botón coloca la estructura frente a la cámara del QR.
 *
 * Uso en app.js:
 *   import { AddPanel } from './src/ui/AddPanel.js';
 *   AddPanel.init(world, qr);
 */

import { RECIPES } from '../physics/Catalyst.js';
import { initCatalystCard } from './CatalystCard.js';
import { PAIRS } from '../physics/Redox.js';
import { initRedoxCard } from './RedoxCard.js';
import * as THREE from 'three';
import { MoleculeFactory }  from '../structures/MoleculeFactory.js';
import { CrystalFactory }   from '../structures/CrystalFactory.js';
import { addWater, saltWater, dissolve, catalysis, redox, battery, still, syringe, filter, rinse, jars, setSlider, setCheck, setBox, frame } from '../structures/Stage.js';
import { SnowflakeFactory }  from '../structures/SnowflakeFactory.js';
import { initStillCard }     from './StillCard.js';
import { initSyringeCard }   from './SyringeCard.js';
import { initFilterCard }    from './FilterCard.js';
import { initJarsCard }      from './JarsCard.js';
import { t, getLanguage }    from '../data/i18n.js';
import { ElementLoader }     from '../data/ElementLoader.js';

let _world    = null;
let _qr       = null;
let _factory  = null;
let _crystals = null;
let _snowflake = null;
let _clear     = () => {};
let _lastCrystalAtoms    = [];  // para freeze/unfreeze
let _lastSnowflakeAtoms  = [];  // para azul plata y export
let _silverBlueActive    = false;

export const AddPanel = {

    /**
     * Inicializar: carga moleculas.json, crea factories, genera botones.
     * @param {World} world
     * @param {QuantumRenderer} qr — para saber dónde está la cámara
     * @param {() => void} [clear] — vacía el mundo y sus vistas
     */
    async init(world, qr, clear = () => world.clear()) {
        _world     = world;
        _qr        = qr;
        _clear     = clear;
        _factory   = new MoleculeFactory(world);
        _crystals  = new CrystalFactory(world);
        _snowflake = new SnowflakeFactory(world);
        await _factory.init();

        _buildMoleculeButtons();
        _connectCrystalButtons();
        _connectCrystalControls();
        _connectSnowflakeButtons();
        _connectWater(clear);
        document.addEventListener('languageChanged', () => _buildMoleculeButtons());
        console.log('[AddPanel] ✅ Conectado (moléculas + cristales + copos)');
    },

    /** Por fórmula, nombre o símbolo: 'H2O', 'agua', 'Fe'. Así, 'Co' es cobalto y 'CO' monóxido */
    async add(name) {
        const text = String(name ?? '').trim(), q = _plain(text);
        if (ElementLoader.getMeta(text)) return _world.addAtom(text, _spawnPosition(1500));   // más lejos: a 400 quedas dentro de su nube
        const list = _factory.getList(), flat = s => (s ?? '').normalize('NFKD');
        const mol = q && (list.find(m => flat(m.formula) === flat(text)) ?? list.find(m => [m.name, m.name_en, m.formula].some(s => _plain(s ?? '') === q)));
        if (!mol) throw new Error(t('console.not_found').replace('{x}', text));
        const { atoms } = await _factory.create(mol.index, _spawnPosition(_far(mol)));
        return `${mol.icon} ${mol.formula} · ${atoms.length}`;
    },
    formulas: () => _factory.getList().map(m => m.formula).join('  '),

    /** 'out': del agua que ya hay al tardígrado · 'in': de una burbuja al agua. También los lanza una clase */
    async trip(way) {
        if (way === 'out') {
            const { zoomOut } = await import('../zoom/ZoomOut.js');
            return zoomOut(_world, _qr);
        }
        const { zoomIn } = await import('../zoom/ZoomIn.js');
        return zoomIn({ world: _world, qr: _qr, clear: _clear }, async () => {
            document.getElementById('modeDesign')?.click();
            _clear();
            if (_world.params.recipe) { _world.params.recipe = ''; document.getElementById('modeDidactic')?.click(); }
            setSlider('tempSlider', 300);
            setSlider('timeSpeedSlider', 3);           // 1 ps/s: el mismo superlento de la película
            await addWater(_world, _qr, _factory, 64);
        });
    },
};

// ── Generar botones de moléculas ────────────────────────────────────────

function _buildMoleculeButtons() {
    const container = document.getElementById('moleculeButtons');
    if (!container) return;
    container.innerHTML = '';

    const list = _factory.getList();
    for (const mol of list) {
        const btn = document.createElement('button');
        btn.className   = 'btn btn--panel';
        btn.textContent = `${mol.icon} ${mol.formula}`;
        const molName   = getLanguage() === 'en' ? (mol.name_en ?? mol.name) : mol.name;
        btn.title       = molName;
        btn.dataset.find = _plain(`${mol.name} ${mol.name_en} ${mol.formula}`);
        btn.style.cssText = 'font-size:11px;padding:8px;';

        btn.addEventListener('click', async () => {
            const pos    = _spawnPosition(_far(mol));
            const result = await _factory.create(mol.index, pos);
            if (result.atoms.length > 0) {
                const name = getLanguage() === 'en' ? (mol.name_en ?? mol.name) : mol.name;
                _showHint(t('messages.molecule_added').replace('{name}', `${mol.icon} ${name}`));
            }
        });

        container.appendChild(btn);
    }
    const find = document.getElementById('moleculeFind');
    const show = () => { const q = _plain(find.value.trim()); for (const b of container.children) b.hidden = !b.dataset.find.includes(q); };
    if (find) { find.oninput = show; show(); }
}

/** 'Ácido H₂O' → 'acido h2o': para buscar sin acentos ni subíndices */
const _plain = s => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// ── Cristales ─────────────────────────────────────────────────────────

function _getCrystalSize() {
    return parseInt(document.getElementById('crystalSizeSlider')?.value ?? 3);
}

function _connectCrystalButtons() {
    const btn = (id, fn, label) => {
        document.getElementById(id)?.addEventListener('click', async () => {
            _showHint(t('messages.generating'));
            await new Promise(r => requestAnimationFrame(r));
            try {
                const atoms = await fn();
                _lastCrystalAtoms = atoms;
                const cb = document.getElementById('freezeCrystalToggle');
                if (cb) cb.checked = true;
                _showHint(t('messages.structure_generated').replace('{name}', label).replace('{n}', atoms.length));
            } catch (err) {
                _showHint(t('messages.load_error').replace('{msg}', err.message));
                console.error('[AddPanel]', err);
            }
        });
    };

    btn('crystalNaCl',    () => _crystals.generateNaCl(_getCrystalSize()),    `🧂 ${t('add.crystal_nacl')}`);
    btn('crystalFe',      () => _crystals.generateBCC(_getCrystalSize()),     `🔩 ${t('add.crystal_iron')}`);
    btn('crystalDiamond', () => _crystals.generateDiamond(_getCrystalSize()),`💎 ${t('add.crystal_diamond')}`);
    btn('crystalIce',     () => _crystals.generateIce(_getCrystalSize()),     `❄️ ${t('add.crystal_ice')}`);
}

function _connectCrystalControls() {
    // Slider de tamaño — actualiza los 3 labels
    const slider = document.getElementById('crystalSizeSlider');
    if (slider) {
        slider.addEventListener('input', () => {
            ['crystalSizeValue', 'crystalSizeValue2', 'crystalSizeValue3'].forEach(id => {
                const el = document.getElementById(id);
                if (el) el.textContent = slider.value;
            });
        });
    }

    // Toggle congelar/descongelar
    document.getElementById('freezeCrystalToggle')?.addEventListener('change', e => {
        if (_lastCrystalAtoms.length === 0) return;
        if (e.target.checked) {
            _crystals._freezeAll(_lastCrystalAtoms);
            _showHint(t('messages.crystal_frozen'));
        } else {
            _crystals.unfreezeAll(_lastCrystalAtoms);
            _showHint(t('messages.crystal_unfrozen'));
        }
    });
}

// ── Agua ──────────────────────────────────────────────────────────────

const WATERS = 40, MAX_ATOMS = 400;

function _connectWater(clear) {
    const run = (id, fn) => document.getElementById(id)?.addEventListener('click', e => go(e.currentTarget, fn));
    const go  = async (btn, fn) => {
        btn.disabled = true;
        document.getElementById('modeDesign')?.click();
        // Las de catalizador ponen su temperatura y barreras reales: que no se queden para la siguiente
        if (_world.params.recipe) { _world.params.recipe = ''; setSlider('tempSlider', 300); document.getElementById('modeDidactic')?.click(); }
        try { _showHint(t('solution.ready').replace('{n}', await fn())); }
        catch (err) { console.error('[AddPanel]', err); _showHint(t('messages.load_error').replace('{msg}', err.message)); }
        finally { btn.disabled = false; }
        const cb = document.getElementById('freezeCrystalToggle');
        if (cb) cb.checked = false;
        document.getElementById('addPanel')?.classList.add('hidden');
    };
    run('saltWater', () => { clear(); setSlider('timeSpeedSlider', 3.7); /* 5 ps/s: a 100 fs/s tardaría media hora */ return saltWater(_world, _qr, _factory, _crystals, WATERS); });
    for (const [id, mix] of [['acidWater', { HCl: 4 }], ['baseWater', { NaOH: 4 }], ['weakWater', { 'CH₃COOH': 3 }], ['acidBase', { HCl: 3, NaOH: 3 }],
        ['solidAgCl', { 'AgNO₃': 4, NaCl: 4 }], ['solidPbI2', { 'Pb(NO₃)₂': 3, KI: 6 }], ['solidCuOH', { 'CuSO₄': 3, NaOH: 6 }], ['solidCaCO3', { 'CaCl₂': 4, 'Na₂CO₃': 4 }]])
        run(id, () => { clear(); setSlider('timeSpeedSlider', 3.7); return dissolve(_world, _qr, _factory, mix, WATERS); });
    run('volcano', () => { clear(); setSlider('timeSpeedSlider', 3.7); return dissolve(_world, _qr, _factory, { 'NaHCO₃': 4, 'CH₃COOH': 4 }, WATERS); });
    const catalyst = (id, on) => {
        clear();
        _world.params.recipe = id;
        setSlider('timeSpeedSlider', 3.7);
        setSlider('tempSlider', RECIPES[id].T);
        document.getElementById('modeRealistic')?.click();
        return catalysis(_world, _qr, _factory, _crystals, id, on);
    };
    for (const [btn, id] of [['catH2O2', 'h2o2'], ['catNox', 'nox'], ['catEthene', 'c2h4']]) run(btn, () => catalyst(id, true));
    initCatalystCard(_world, async (id, on) => {
        await go(document.getElementById(on ? 'catWith' : 'catWithout'), () => catalyst(id, on));
        document.getElementById('modeSim')?.click();
    });
    const electro = (id, metal) => {
        clear();
        _world.params.recipe = id;
        setSlider('timeSpeedSlider', 3.7);
        document.getElementById('modeRealistic')?.click();
        return id === 'cell' ? battery(_world, _qr, _factory, _crystals) : redox(_world, _qr, _factory, _crystals, id, metal);
    };
    for (const [btn, id] of [['rxNail', 'nail'], ['rxTree', 'tree'], ['rxAcid', 'acid'], ['rxRust', 'rust'], ['rxCell', 'cell']]) run(btn, () => electro(id, PAIRS[id].metals[0]));
    initRedoxCard(_world, async (id, metal) => {
        await go(document.getElementById(`rxMetal${PAIRS[id].metals.indexOf(metal)}`), () => electro(id, metal));
        document.getElementById('modeSim')?.click();
    });
    run('stillWater', () => {
        clear();
        _world.params.recipe = 'still';
        setSlider('timeSpeedSlider', 3.7);
        document.getElementById('modeRealistic')?.click();
        return still(_world, _qr, _factory);
    });
    initStillCard(_world);
    run('syringeAir', () => {
        clear();
        _world.params.recipe = 'syringe';
        setSlider('timeSpeedSlider', 4);
        document.getElementById('modeRealistic')?.click();
        return syringe(_world, _qr, _factory);
    });
    initSyringeCard(_world);
    run('filterMud', () => {
        clear();
        _world.params.recipe = 'filter';
        setSlider('timeSpeedSlider', 3.7);
        document.getElementById('modeRealistic')?.click();
        return filter(_world, _qr, _factory);
    });
    initFilterCard(_world, () => rinse(_world, _factory));
    run('twoJars', () => {
        clear();
        _world.params.recipe = 'jars';
        setSlider('timeSpeedSlider', 3.7);
        document.getElementById('modeRealistic')?.click();
        return jars(_world, _qr, _factory);
    });
    initJarsCard(_world);
    run('zoomOut', async () => {
        clear();
        await addWater(_world, _qr, _factory, WATERS);
        AddPanel.trip('out');
    });
    // Sin run(): lo que haya en pantalla se guarda tal cual, y solo se toca si de verdad entran al agua
    document.getElementById('zoomIn')?.addEventListener('click', () => {
        document.getElementById('addPanel')?.classList.add('hidden');
        AddPanel.trip('in');
    });
    run('addWater',  () => {
        if (_world.atoms.size > MAX_ATOMS) throw new Error(t('equation.too_many').replace('{x}', MAX_ATOMS));
        return addWater(_world, _qr, _factory, WATERS);
    });
}

// ── Copos de nieve ────────────────────────────────────────────────────

function _connectSnowflakeButtons() {

    // Sliders labels
    ['Complexity', 'Humidity', 'Chaos'].forEach(name => {
        const sl = document.getElementById('sf' + name + 'Slider');
        const vl = document.getElementById('sf' + name + 'Value');
        if (sl && vl) sl.addEventListener('input', () => { vl.textContent = sl.value; });
    });

    // ❄️ Generar
    document.getElementById('sfGenerate')?.addEventListener('click', async e => {
        const btn = e.currentTarget;
        _showHint(t('messages.generating'));
        await new Promise(r => requestAnimationFrame(r));

        _removeSnowflakeAtoms();
        _silverBlueActive = false;

        const iter  = parseInt(document.getElementById('sfComplexitySlider')?.value ?? 2);
        const humid = parseFloat(document.getElementById('sfHumiditySlider')?.value ?? 0.7);
        const chaos = parseFloat(document.getElementById('sfChaosSlider')?.value ?? 0.4);

        try {
            btn.disabled = true;
            _clear();                                          // un copo solo, sin nada que lo atraviese
            document.getElementById('modeDesign')?.click();
            setCheck('boxToggle', false);
            const place = R => {                               // de frente y completo, también con el teléfono parado
                const y = _world.params.floorY + R + 150, cam = _qr.camera;
                frame(_world, _qr, 2 * R);                     // aleja la neblina
                const d = R / Math.min(1, cam.aspect) / Math.tan(cam.fov * Math.PI / 360) * 1.12;
                _qr.controls.maxDistance = Math.max(_qr.controls.maxDistance, d * 1.2);
                _qr.controls.target.set(0, y, 0);
                cam.position.set(d * 0.1, y + d * 0.06, d);
                _qr.controls.update();
                return { x: 0, y, z: 0 };
            };
            _lastSnowflakeAtoms = await _snowflake.generate(iter, humid, chaos, place, () => new Promise(r => setTimeout(r, 420)));
            _showHint(t('messages.snowflake_generated').replace('{n}', _lastSnowflakeAtoms.length));
        } catch (err) {
            _showHint(t('messages.load_error').replace('{msg}', err.message));
            console.error('[AddPanel] Snowflake error:', err);
        } finally { btn.disabled = false; }
    });

    // 💧 Derretir: lo suelta en una caja a temperatura ambiente
    document.getElementById('sfMelt')?.addEventListener('click', () => {
        if (!_lastSnowflakeAtoms.some(a => _world.atoms.has(a.id))) { _showHint(t('messages.snowflake_first')); return; }
        let R = 0;
        for (const a of _world.atoms.values()) R = Math.max(R, Math.abs(a.position.x), Math.abs(a.position.z), (a.position.y - _world.params.floorY) / 2);
        setBox(_world, Math.min(6000, 2 * R + 300));
        setSlider('timeSpeedSlider', 3.7);
        for (const a of _lastSnowflakeAtoms) a.setFrozen(false);
        document.getElementById('modeSim')?.click();
        document.getElementById('addPanel')?.classList.add('hidden');
    });

    // 💾 Guardar
    document.getElementById('sfSave')?.addEventListener('click', () => {
        if (_lastSnowflakeAtoms.length === 0) { _showHint(t('messages.snowflake_first')); return; }
        const json = _snowflake.exportJSON(_lastSnowflakeAtoms);
        const blob = new Blob([json], { type: 'application/json' });
        const url  = URL.createObjectURL(blob);
        const a    = document.createElement('a');
        a.href = url;
        a.download = `snowflake_${Date.now()}.json`;
        a.click();
        URL.revokeObjectURL(url);
        _showHint(t('messages.snowflake_saved'));
    });

    // 📂 Cargar
    const fileInput = document.getElementById('sfFileInput');
    document.getElementById('sfLoad')?.addEventListener('click', () => fileInput?.click());
    fileInput?.addEventListener('change', async e => {
        const file = e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = async ev => {
            try {
                const data = JSON.parse(ev.target.result);
                _removeSnowflakeAtoms();
                _silverBlueActive = false;
                _lastSnowflakeAtoms = await _snowflake.loadJSON(data);
                _showHint(t('messages.snowflake_loaded').replace('{n}', _lastSnowflakeAtoms.length));
            } catch (err) {
                _showHint(t('messages.load_error').replace('{msg}', err.message));
            }
            fileInput.value = '';
        };
        reader.readAsText(file);
    });

    // ✨ Azul Plata
    document.getElementById('sfSilverBlue')?.addEventListener('click', () => {
        if (_lastSnowflakeAtoms.length === 0) { _showHint(t('messages.snowflake_first')); return; }

        _silverBlueActive = !_silverBlueActive;

        for (const atom of _lastSnowflakeAtoms) {
            atom.silver = _silverBlueActive;                   // para la superficie (SurfaceView.js)
            const u = atom.sphereMesh?.material?.uniforms?.uColor;
            if (!u) continue;

            if (_silverBlueActive) {
                // Azul hielo para O, blanco puro para H
                u.value.setHex(atom.symbol === 'O' ? 0xd9e4ec : 0xffffff);
            } else {
                // Restaurar color original del elemento
                u.value.setHex(atom._color);
            }
        }

        const btn = document.getElementById('sfSilverBlue');
        if (btn) {
            btn.style.borderColor = _silverBlueActive ? 'rgba(160,200,220,0.7)' : 'rgba(160,200,220,0.4)';
            btn.style.background  = _silverBlueActive ? 'rgba(160,200,220,0.2)' : 'rgba(160,200,220,0.08)';
        }
        _showHint(_silverBlueActive ? t('messages.ice_style') : t('messages.original_colors'));
    });
}

/** Eliminar átomos del copo anterior */
function _removeSnowflakeAtoms() {
    for (const atom of _lastSnowflakeAtoms) {
        _world.removeAtom(atom.id);
    }
    _lastSnowflakeAtoms = [];
}

/** Que quepa en la vista: más cerca quedas dentro de su nube */
const _far = mol => 900 + 2.5 * mol.radius;

// ── Posición de spawn — frente a la cámara, cerca del suelo ─────────

function _spawnPosition(ahead = 400) {
    if (!_qr?.camera) return new THREE.Vector3(0, 0, 0);

    const cam = _qr.camera;
    const dir = new THREE.Vector3();
    cam.getWorldDirection(dir);

    const pos = cam.position.clone().addScaledVector(dir, ahead);

    // Añadir un poco de variación para no apilar moléculas
    pos.x += (Math.random() - 0.5) * 200;
    pos.z += (Math.random() - 0.5) * 200;

    // Elevar un poco sobre el suelo
    const floorY = _world?.params?.floorY ?? -500;
    if (pos.y < floorY + 100) pos.y = floorY + 100;

    return pos;
}

// ── Hint (usa el sistema existente si existe) ────────────────────────

function _showHint(text) {
    const hint = document.getElementById('hint');
    if (!hint) return;
    hint.textContent = text;
    hint.classList.add('visible');
    setTimeout(() => hint.classList.remove('visible'), 2000);
}
