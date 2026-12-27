/**
 * PhysicsPanel.js — Conecta los paneles de UI con World.js
 *
 * Este módulo da vida a todos los controles del panel izquierdo
 * (Física, Geometría, Lab, Temperatura) y al header de stats.
 *
 * NO crea HTML — todo el HTML ya existe en index.html.
 * Solo conecta eventos de input a world.setParams() y actualiza readouts.
 *
 * Uso:
 *   import { PhysicsPanel } from './src/ui/PhysicsPanel.js';
 *   PhysicsPanel.init(world, qr);
 *
 * En el loop (cada frame):
 *   PhysicsPanel.tick(dt);
 */

import * as THREE from 'three';
import { t } from '../data/i18n.js';
import { tickCatalystCard } from './CatalystCard.js';
import { tickRedoxCard, countElectrons } from './RedoxCard.js';
import { tickStillCard } from './StillCard.js';
import { tickSyringeCard } from './SyringeCard.js';
import { tickFilterCard } from './FilterCard.js';
import { tickJarsCard } from './JarsCard.js';
import { hudSays } from './HudPanel.js';
import { CELL }    from '../physics/Cell.js';
import { acidity, basicity } from '../physics/Acids.js';

// ── Helpers ─────────────────────────────────────────────────────────────────

/** Busca un elemento, conecta input→callback, y retorna el elemento */
function _wire(id, event, cb) {
    const el = document.getElementById(id);
    if (!el) return null;
    el.addEventListener(event, cb);
    return el;
}

/** Conecta un slider + su label de valor */
function _wireSlider(sliderId, valueId, cb, fmt) {
    const slider = document.getElementById(sliderId);
    const label  = document.getElementById(valueId);
    if (!slider) return null;
    slider.addEventListener('input', () => {
        const v = parseFloat(slider.value);
        if (label) label.textContent = fmt ? fmt(v) : v;
        cb(v);
    });
    return slider;
}

/** Conecta un checkbox → callback(checked) */
function _wireCheck(id, cb) {
    const el = document.getElementById(id);
    if (!el) return null;
    el.addEventListener('change', () => cb(el.checked));
    return el;
}

// ── Estado local ────────────────────────────────────────────────────────────

let _world  = null;
let _qr     = null;
let _scene  = null;

// Elementos de stats del header
let _elAtomCount     = null;
let _elMoleculeCount = null;
let _elBondCount     = null;

// Temperatura — el estado físico vive en world.thermal
let _tempEnabled      = true;
let _tempColorEnabled = true;
const _wall = {                       // T elegida y si la pared irradia
    floor:   { T: 800, on: false },
    ceiling: { T: 300, on: false },
    sphere:  { T: [800, 300], on: false },   // [polo sur, polo norte]
};

/** Pasa las paredes activas al mundo */
function _syncWalls() {
    for (const k of ['floor', 'ceiling', 'sphere']) _world.thermal[k] = _wall[k].on ? _wall[k].T : null;
}

// Geometría — contenedores
let _floorMesh   = null;  // referencia al piso que ya existe en la escena
let _ceilingMesh = null;
let _sphereMesh  = null;
let _ceilingEnabled = false;
let _sphereEnabled  = false;

// ── Módulo público ──────────────────────────────────────────────────────────

export const PhysicsPanel = {

    /**
     * Inicializa todas las conexiones UI ↔ World.
     * Llamar una vez después de crear World y QR.
     *
     * @param {import('../core/World.js').World} world
     * @param {import('../renderer/QuantumRenderer.js').QuantumRenderer} qr
     */
    init(world, qr) {
        _world = world;
        _qr    = qr;
        _scene = qr?.scene ?? null;

        // ── Header stats ────────────────────────────────────────────────
        _elAtomCount     = document.getElementById('atomCount');
        _elMoleculeCount = document.getElementById('moleculeCount');
        _elBondCount     = document.getElementById('bondCount');

        // ── TAB FÍSICA ──────────────────────────────────────────────────
        _initPhysicsTab();

        // ── TAB GEOMETRÍA ───────────────────────────────────────────────
        _initGeometryTab();

        // ── TAB LABORATORIO ─────────────────────────────────────────────
        _initLabTab();

        // ── TAB TEMPERATURA ─────────────────────────────────────────────
        _initTemperatureTab();

        // ── Visor óptico (filtro de brillo) ─────────────────────────────
        _initVisor();

        // Nota: la consola (toggle, clear, close, run) la maneja Console.js

        console.log('[PhysicsPanel] ✅ Conectado');
    },

    /**
     * Actualizar cada frame — stats, temperatura, readouts.
     * Llamar desde el animation loop.
     * @param {number} dt — delta time en segundos
     */
    tick(dt) {
        if (!_world) return;

        // ── Stats del header ────────────────────────────────────────────
        _updateStats();
        const q = _world.params, key = `${q.boxEnabled}|${q.boxHalf}|${q.floorY}|${q.ceilingY}|${q.recipe === 'cell'}`;
        if (key !== _boxKey) { _boxKey = key; _drawBox(); }

        // ── Sistema de temperatura ──────────────────────────────────────
        if (_world._running || _world.mirror) _tickTemperature();
    },

    /** Acceso externo al estado de temperatura */
    get temperature()    { return _world?.engine.temperature ?? 0; },
    get tempEnabled()    { return _tempEnabled; },
};


// ═══════════════════════════════════════════════════════════════════════════
//  TAB: FÍSICA
// ═══════════════════════════════════════════════════════════════════════════

const _sliderToRate = v => Number((10 ** v).toPrecision(2));
const _rateText     = r => r >= 1000 ? `${(r / 1000).toFixed(r < 9950 ? 1 : 0)} ps/s` : `${Math.round(r)} fs/s`;

// Gravedad: el slider va al cubo. Abajo se puede dosificar para que compita con el
// calor (los átomos pesados se asientan); arriba, todo cae en ~1 s.
const _sliderToGravity = v => v ** 3 * 1e-13;
const _gravityToSlider = m => Math.cbrt(m / 1e-13);

function _initPhysicsTab() {

    // Gravedad — toggle + slider
    // La gravedad real (9.807e12 wu/s²) es imperceptible a escala atómica.
    // El toggle la enciende, el slider controla el multiplicador de exageración.
    const gravCheck = document.getElementById('gravityToggle');
    if (gravCheck) {
        gravCheck.checked = _world.params.gravityEnabled;
        gravCheck.addEventListener('change', () => {
            _world.setParams({ gravityEnabled: gravCheck.checked });
        });
    }

    // Slider de multiplicador — rango 0 a 10 (UI), mapeado a 0..1e-10 (real)
    // x1 en slider = 1e-11 de multiplicador → caída suave en ~3s
    // x10 en slider = 1e-10 → caída rápida en ~1s
    _wireSlider('gravitySlider', 'gravityValue', v => {
        const mult = _sliderToGravity(v);
        _world.setParams({ gravityMultiplier: mult });
    }, v => v > 0 ? `x${v}` : 'OFF');

    // Sincronizar slider con el valor actual
    const gs = document.getElementById('gravitySlider');
    if (gs) {
        // Valor inverso: multiplier → slider
        const sliderVal = _world.params.gravityMultiplier / 1e-11;
        gs.value = sliderVal;
        const gv = document.getElementById('gravityValue');
        if (gv) gv.textContent = sliderVal > 0 ? `x${sliderVal}` : 'OFF';
    }

    // Repulsión atómica (Pauli)
    const pauliCheck = document.getElementById('repulsionToggle');
    if (pauliCheck) {
        pauliCheck.checked = _world.params.pauliEnabled;
        pauliCheck.addEventListener('change', () => {
            _world.setParams({ pauliEnabled: pauliCheck.checked });
        });
    }

    // Mostrar enlaces
    const bondsCheck = document.getElementById('bondsToggle');
    if (bondsCheck) {
        bondsCheck.checked = _world.params.bondsVisible;
        bondsCheck.addEventListener('change', () => {
            _world.setBondsVisible(bondsCheck.checked);
        });
    }

    // Ángulos de enlace — XPBD angular post-integración
    const anglesCheck = document.getElementById('bondAnglesToggle');
    if (anglesCheck) {
        anglesCheck.checked = _world.params.bondAnglesEnabled;
        anglesCheck.addEventListener('change', () => {
            _world.setParams({ bondAnglesEnabled: anglesCheck.checked });
        });
    }

    // Lennard-Jones toggle
    _wireCheck('lennardJonesToggle', checked => {
        _world.setParams({ ljEnabled: checked });
    });

    // Modo de física estricto (valencia)
    _wireCheck('strictBondingToggle', checked => {
        _world.setParams({ strictBonding: checked });
    });

    // Modo realista vs pedagógico
    _wireCheck('physicsModeToggle', checked => {
        _world.setParams({ realisticMode: checked });
    });

    // Colores CPK — alterna entre color del material (ShaderLab) y CPK estándar
    _wireCheck('cpkColorToggle', checked => {
        _world.setParams({ cpkColors: checked });
        _qr.cpk = checked;
        for (const atom of _world.atoms.values()) _qr.styleAtomSphere(atom);
    });

    // Nubes electrónicas / Mostrar electrones
    _wireCheck('toggleVisualization', checked => {
        _world.setParams({ electronClouds: checked });
    });
    _wireCheck('toggleElectrons', checked => {
        _world.setParams({ showElectrons: checked });
    });
}


// ═══════════════════════════════════════════════════════════════════════════
//  TAB: GEOMETRÍA
// ═══════════════════════════════════════════════════════════════════════════

function _initGeometryTab() {

    // ── Piso ────────────────────────────────────────────────────────────
    const floorCheck = document.getElementById('floorToggle');
    if (floorCheck) {
        floorCheck.checked = _world.params.floorEnabled;
        floorCheck.addEventListener('change', () => {
            _world.setParams({ floorEnabled: floorCheck.checked });
        });
    }

    // Visibilidad del piso (visual, no física)
    _wire('floorVisibilityBtn', 'click', () => {
        _world.params.floorVisible = !_world.params.floorVisible;
        const vis = _world.params.floorVisible;
        // Buscar el piso en la escena y togglear
        _scene?.traverse(obj => {
            if (obj.isMesh && obj.geometry?.type === 'PlaneGeometry' &&
                Math.abs(obj.position.y - _world.params.floorY) < 10) {
                obj.visible = vis;
            }
        });
        // También el grid
        _scene?.traverse(obj => {
            if (obj.isGridHelper) obj.visible = vis;
        });
        const btn = document.getElementById('floorVisibilityBtn');
        if (btn) btn.textContent = vis ? '👁 Visible' : '🚫 Oculto';
    });

    // Rebote del piso
    _wireSlider('bounceSlider', 'bounceValue', v => {
        _world.setParams({ restitution: v });
    }, v => v.toFixed(1));

    // ── Techo ───────────────────────────────────────────────────────────
    _wireCheck('ceilingToggle', checked => {
        _ceilingEnabled = checked;
        _world.setParams({ ceilingEnabled: checked });
        if (checked && !_ceilingMesh && _scene) {
            _createCeiling();
        }
        if (_ceilingMesh) _ceilingMesh.visible = checked;
    });

    _wire('ceilingVisibilityBtn', 'click', () => {
        if (!_ceilingMesh) return;
        _ceilingMesh.visible = !_ceilingMesh.visible;
        const btn = document.getElementById('ceilingVisibilityBtn');
        if (btn) btn.textContent = _ceilingMesh.visible ? '👁 Visible' : '🚫 Oculto';
    });

    _wireSlider('ceilingYSlider', 'ceilingYValue', v => {
        _world.setParams({ ceilingY: v * 100 }); // slider en unidades "visuales", convertir a wu
        if (_ceilingMesh) _ceilingMesh.position.y = v * 100;
        _drawBox();
    });

    _wireSlider('ceilingBounceSlider', 'ceilingBounceValue', v => {
        _world.setParams({ ceilingRestitution: v });
    }, v => v.toFixed(1));

    _wireSlider('ceilingOpacitySlider', 'ceilingOpacityValue', v => {
        if (_ceilingMesh?.material) _ceilingMesh.material.opacity = v;
    }, v => v.toFixed(2));

    // Opacidad del piso
    _wireSlider('floorOpacitySlider', 'floorOpacityValue', v => {
        _scene?.traverse(obj => {
            if ((obj.isMesh && obj.geometry?.type === 'PlaneGeometry' && obj !== _ceilingMesh &&
                 Math.abs(obj.position.y - _world.params.floorY) < 10) || obj.isGridHelper) {
                obj.material.transparent = true;
                obj.material.opacity = v;
            }
        });
    }, v => v.toFixed(2));

    // ── Caja: recipiente cerrado (paredes + piso + techo) ───────────────
    _wireCheck('boxToggle', checked => {
        _world.setParams({ boxEnabled: checked });
        for (const id of ['floorToggle', 'ceilingToggle']) {
            const el = document.getElementById(id);
            if (checked && el && !el.checked) { el.checked = true; el.dispatchEvent(new Event('change')); }
        }
        _drawBox();
    });
    _wireSlider('boxWidthSlider', 'boxWidthValue', v => {
        _world.setParams({ boxHalf: v * 50 });
        _drawBox();
    }, v => `${(v / 10).toFixed(1)} nm`);

    // ── Esfera recipiente ───────────────────────────────────────────────
    _wireSlider('sphereBounceSlider', 'sphereBounceValue', v => {
        _world.setParams({ sphereRestitution: v });
    }, v => v.toFixed(1));
    _wireCheck('sphereToggle', checked => {
        _sphereEnabled = checked;
        _world.setParams({ sphereEnabled: checked });
        if (checked && !_sphereMesh && _scene) {
            _createSphere();
        }
        if (_sphereMesh) _sphereMesh.visible = checked;
    });

    _wire('sphereVisibilityBtn', 'click', () => {
        if (!_sphereMesh) return;
        _sphereMesh.visible = !_sphereMesh.visible;
        const btn = document.getElementById('sphereVisibilityBtn');
        if (btn) btn.textContent = _sphereMesh.visible ? '👁 Visible' : '🚫 Oculto';
    });

    _wireSlider('sphereRadiusSlider', 'sphereRadiusValue', v => {
        const r = v * 100; // convertir a wu
        _world.setParams({ sphereRadius: r });
        if (_sphereMesh) {
            _sphereMesh.geometry.dispose();
            _sphereMesh.geometry = new THREE.SphereGeometry(r, 32, 24);
        }
    });

    _wireSlider('sphereOpacitySlider', 'sphereOpacityValue', v => {
        if (_sphereMesh?.material) _sphereMesh.material.opacity = v;
    }, v => v.toFixed(2));

    _wireSlider('sphereCenterYSlider', 'sphereCenterYValue', v => {
        const y = v * 100;
        _world.setParams({ sphereCenterY: y });
        if (_sphereMesh) _sphereMesh.position.y = y;
    });

    // Polos térmicos de la esfera
    _wireSlider('sphereBottomTempSlider', 'sphereBottomTempValue', v => {
        _wall.sphere.T[0] = v;
    }, v => `${v} K`);

    _wireSlider('sphereTopTempSlider', 'sphereTopTempValue', v => {
        _wall.sphere.T[1] = v;
    }, v => `${v} K`);
}


// ── Aristas de la caja ──────────────────────────────────────────────────
let _boxLines = null, _boxKey = '';
function _drawBox() {
    const q = _world.params;
    if (_boxLines) { _scene.remove(_boxLines); _boxLines.geometry.dispose(); _boxLines.material.dispose(); _boxLines = null; }
    if (!q.boxEnabled || !_scene) return;
    const h = q.ceilingY - q.floorY, box = new THREE.BoxGeometry(q.boxHalf * 2, h, (q.recipe === 'cell' ? CELL.depth : q.boxHalf) * 2);
    _boxLines = new THREE.LineSegments(new THREE.EdgesGeometry(box),
        new THREE.LineBasicMaterial({ color: 0x4fc3f7, transparent: true, opacity: 0.45 }));
    box.dispose();
    _boxLines.position.y = q.floorY + h / 2;
    _boxLines.name = 'waterBox';
    _scene.add(_boxLines);
}

// ── Contenedores geométricos — lazy creation ────────────────────────────

function _createCeiling() {
    if (_ceilingMesh) return;
    const size = 8000; // mismo que GRID_SIZE en app.js
    const geo  = new THREE.PlaneGeometry(size, size);
    const mat  = new THREE.MeshBasicMaterial({
        color: 0x1a2040,
        transparent: true,
        opacity: 0.15,
        side: THREE.DoubleSide,
        depthWrite: false,
    });
    _ceilingMesh = new THREE.Mesh(geo, mat);
    _ceilingMesh.rotation.x = Math.PI / 2;
    _ceilingMesh.position.y = 1500; // default: 15 * 100 wu
    _ceilingMesh.visible = _ceilingEnabled;
    _ceilingMesh.renderOrder = -1; // detrás de átomos
    _scene.add(_ceilingMesh);
}

function _createSphere() {
    if (_sphereMesh) return;
    const r   = 2000; // default: 20 * 100 wu
    const geo = new THREE.SphereGeometry(r, 32, 24);
    const mat = new THREE.MeshStandardMaterial({
        color: 0x4488ff,
        transparent: true,
        opacity: 0.08,
        side: THREE.BackSide,
        metalness: 0.2,
        roughness: 0.7,
        depthWrite: false,
    });
    _sphereMesh = new THREE.Mesh(geo, mat);
    _sphereMesh.position.y = 0;
    _sphereMesh.visible = _sphereEnabled;
    _scene.add(_sphereMesh);
}


// ═══════════════════════════════════════════════════════════════════════════
//  TAB: LABORATORIO
// ═══════════════════════════════════════════════════════════════════════════

function _initLabTab() {

    // Gravedad fina — multiplicador directo sobre g_real
    // Rango 0 a 1e-10 (a 1e-10 → ~980 wu/s² efectivos → caída ~1s)
    _wireSlider('gravityLabSlider', 'gravityLabValue', v => {
        _world.setParams({ gravityMultiplier: v });
        // Sincronizar el slider del panel Física
        const gs = document.getElementById('gravitySlider');
        if (gs) {
            gs.value = _gravityToSlider(v);
            const gv = document.getElementById('gravityValue');
            if (gv) gv.textContent = v > 0 ? `x${_gravityToSlider(v).toFixed(1)}` : 'OFF';
        }
    }, v => v.toExponential(1));

    // Pauli
    _wireSlider('pauliStrengthSlider', 'pauliStrengthValue', v => {
        _world.setParams({ pauliStrength: v });
    }, v => v.toFixed(2));

    // Fricción (damping)
    _wireSlider('frictionSlider', 'frictionValue', v => {
        _world.setParams({ damping: v });
    }, v => v.toFixed(2));

    // Spring de enlace — multiplica stiffness de todos los bonds
    _wireSlider('bondSpringSlider', 'bondSpringValue', v => {
        _world.setParams({ bondStiffnessMultiplier: v });
    }, v => v.toFixed(1));

    // Fuerza de ángulos de enlace
    _wireSlider('bondAnglesSlider', 'bondAnglesValue', v => {
        _world.setParams({ bondAngleStrength: v });
    }, v => v.toFixed(2));

    // Lennard-Jones strength
    _wireSlider('lennardJonesSlider', 'lennardJonesValue', v => {
        _world.setParams({ ljStrength: v });
    }, v => v.toFixed(2));

    // Cámara lenta: el slider va en potencias de 10 (10 fs/s … 50 ps/s)
    _wireSlider('timeSpeedSlider', 'timeSpeedValue', v => {
        _world.setParams({ fsPerSecond: _sliderToRate(v) });
    }, v => _rateText(_sliderToRate(v)));

    // Botones Reset y Random
    _wire('resetPhysicsDefaults', 'click', () => {
        _world.setParams({
            gravity:          9.807e12,    // valor real — no tocar
            gravityMultiplier: 0,          // OFF — honesto
            gravityEnabled:    false,
            damping:           1.0,
            restitution:       1.0,
            ceilingRestitution: 1.0,
            sphereRestitution: 1.0,
            pauliEnabled:      true,
            pauliStrength:     500.0,
            ljStrength:        1.0,
            bondStiffnessMultiplier: 1.0,
            bondAngleStrength: 0.5,
            fsPerSecond:       100,
            floorEnabled:      true,
            autoBond:          true,
            bondsVisible:      true,
        });
        _syncLabSliders();
        console.log('[PhysicsPanel] ♻️ Parámetros reseteados');
    });

    _wire('randomizePhysics', 'click', () => {
        _world.setParams({
            gravityMultiplier: Math.random() ** 3 * 1e-10,
            gravityEnabled:    true,
            damping:           1 - Math.random() * 0.05,
            pauliStrength:     100 + Math.random() * 900,
            ljStrength:        Math.random() * 3,
            bondStiffnessMultiplier: 0.3 + Math.random() * 1.7,
            restitution:       0.3 + Math.random() * 0.7,
        });
        _syncLabSliders();
        console.log('[PhysicsPanel] 🎲 Parámetros randomizados');
    });
}

/** Sincroniza los sliders del Lab con los valores actuales de world.params */
function _syncLabSliders() {
    const p = _world.params;

    _setSlider('gravityLabSlider',       'gravityLabValue',       p.gravityMultiplier,      v => v.toExponential(1));
    _setSlider('pauliStrengthSlider',    'pauliStrengthValue',    p.pauliStrength,          v => v.toFixed(2));
    _setSlider('lennardJonesSlider',     'lennardJonesValue',     p.ljStrength,             v => v.toFixed(1));
    _setSlider('bondSpringSlider',       'bondSpringValue',       p.bondStiffnessMultiplier, v => v.toFixed(1));
    _setSlider('bondAnglesSlider',       'bondAnglesValue',       p.bondAngleStrength,      v => v.toFixed(2));
    _setSlider('timeSpeedSlider',        'timeSpeedValue',        Math.log10(p.fsPerSecond), v => _rateText(_sliderToRate(v)));
    _setSlider('ceilingBounceSlider',    'ceilingBounceValue',    p.ceilingRestitution,     v => v.toFixed(1));
    _setSlider('sphereBounceSlider',     'sphereBounceValue',     p.sphereRestitution,      v => v.toFixed(1));
    _setSlider('frictionSlider',         'frictionValue',         p.damping,                v => v.toFixed(2));
    _setSlider('bounceSlider',           'bounceValue',           p.restitution,            v => v.toFixed(1));

    // Slider de gravedad del panel Física — mapear multiplier a 0-10
    const sv = _gravityToSlider(p.gravityMultiplier);
    _setSlider('gravitySlider',          'gravityValue',          sv,                       v => v > 0 ? `x${v.toFixed(1)}` : 'OFF');

    // Checkboxes
    _setCheck('gravityToggle',    p.gravityEnabled);
    _setCheck('repulsionToggle',  p.pauliEnabled);
    _setCheck('bondsToggle',      p.bondsVisible);
    _setCheck('floorToggle',      p.floorEnabled);
    _setCheck('bondAnglesToggle', p.autoBond);
}

function _setSlider(sliderId, valueId, val, fmt) {
    const s = document.getElementById(sliderId);
    const l = document.getElementById(valueId);
    if (s) s.value = val;
    if (l) l.textContent = fmt ? fmt(val) : val;
}

function _setCheck(id, val) {
    const el = document.getElementById(id);
    if (el) el.checked = !!val;
}


// ═══════════════════════════════════════════════════════════════════════════
//  TAB: TEMPERATURA
// ═══════════════════════════════════════════════════════════════════════════

function _initTemperatureTab() {

    // Toggle principal
    _wireCheck('tempEnabledToggle', checked => {
        _tempEnabled = _world.thermal.bath = checked;
        // Mostrar/ocultar temp HUD
        document.getElementById('temp-hud')?.classList.toggle('hidden', !checked);
    });

    // Slider de temperatura objetivo
    _wireSlider('tempSlider', 'tempTargetValue', v => {
        _world.thermal.T = v;
    }, v => `${v} K`);

    // Velocidad del termostato
    _wireSlider('tempTauSlider', 'tempTauValue', v => {
        _world.thermal.tau = v;
    });

    // Color de ambiente por temperatura
    _wireCheck('tempColorToggle', checked => {
        _tempColorEnabled = checked;
        if (!checked) {
            // Restaurar color por defecto
            document.documentElement.style.setProperty('--ambient-temp-rgb', '5, 7, 14');
        }
    });

    // ⚗️ Reacciones y su modo
    _wireCheck('reactionsToggle', checked => {
        _world.setParams({ reactionsEnabled: checked });
    });
    const setMode = mode => {
        _world.setParams({ reactionMode: mode });
        document.getElementById('modeDidactic')?.classList.toggle('seg-btn--active', mode === 'didactic');
        document.getElementById('modeRealistic')?.classList.toggle('seg-btn--active', mode === 'realistic');
        const desc = document.getElementById('reactionModeDesc');
        if (desc) { desc.dataset.i18n = `reactions.${mode}_desc`; desc.textContent = t(`reactions.${mode}_desc`); }
        document.getElementById('hudMode')?.classList.toggle('hidden', mode !== 'didactic');
    };
    _wire('modeDidactic',  'click', () => setMode('didactic'));
    _wire('modeRealistic', 'click', () => setMode('realistic'));
    _world.reactions.onReaction = _showReaction;
    for (const k of ['acid', 'solid']) document.getElementById(`${k}More`)?.addEventListener('click', e => {
        const shut = document.getElementById(`${k}Why`).classList.toggle('hidden');
        e.currentTarget.setAttribute('aria-expanded', String(!shut));
    });

    // Temperatura del suelo
    _wireSlider('floorTempSlider', 'floorTempValue', v => {
        _wall.floor.T = v; _syncWalls();
    }, v => `${v} K`);

    // Toggle independiente — el slider define la T, pero el toggle decide si irradia
    // Encender una pared enciende también su superficie: sin ella no hay contacto
    for (const [key, surface] of [['floor', 'floorToggle'], ['ceiling', 'ceilingToggle'], ['sphere', 'sphereToggle']])
        _wireCheck(`${key}TempToggle`, checked => {
            _wall[key].on = checked;
            const el = document.getElementById(surface);
            if (checked && el && !el.checked) { el.checked = true; el.dispatchEvent(new Event('change')); }
            _syncWalls();
        });

    // Temperatura del techo
    _wireSlider('ceilingTempSlider', 'ceilingTempValue', v => {
        _wall.ceiling.T = v; _syncWalls();
    }, v => `${v} K`);

    document.getElementById('temp-hud')?.classList.toggle('hidden', !_tempEnabled);
}


// ── Sistema de temperatura — tick cada frame ────────────────────────────

// La física del calor está en Engine.js; aquí solo se muestra.
const TOGETHER = 360;                 // pm: más cerca que esto, dos iones siguen pegados
function* _ions() { for (const a of _world.atoms.values()) if (a.ionCharge && !a.slab) yield a; }
let _uiTick = 0;
function _tickTemperature() {
    if (_uiTick++ % 6) return;          // ~10 veces por segundo basta para leer
    _updateTempReadouts();
    if (_tempColorEnabled) _updateAmbientColor(_world.engine.temperature);
}

// ── Letrero de reacciones ───────────────────────────────────────────────
const _feed = [];
let _firstAtom = null, _lastSaid = -Infinity;
function _showReaction(r) {
    const { before, after, dH } = r;
    countElectrons(r);
    if (r.e) document.dispatchEvent(new CustomEvent('electrons', { detail: r.e }));
    const el = document.getElementById('reactionFeed');
    if (!el) return;
    const sum  = list => { const n = {}; for (const f of list) n[f] = (n[f] ?? 0) + 1; return Object.entries(n).map(([f, k]) => (k > 1 ? k : '') + f).join(' + '); };
    const text = `${sum(before)} → ${sum(after)}`, heat = dH === null ? null : Math.round(Math.abs(dH));
    hudSays(text);
    _lastSaid = performance.now();
    const last = _feed[0];
    if (last?.text === text) last.times++;
    else _feed.unshift({ text, heat, out: dH < 0, times: 1 });
    _feed.length = Math.min(_feed.length, 3);
    el.replaceChildren(..._feed.map(r => {
        const row = document.createElement('div');
        row.className = 'reaction-row';
        row.append(r.text + (r.times > 1 ? `  ×${r.times}` : ''));
        if (r.heat === null) return row;
        const h = document.createElement('span');
        h.className = r.out ? 'reaction-out' : 'reaction-in';
        h.textContent = `${t(r.out ? 'reactions.releases' : 'reactions.absorbs')} ${r.heat} kJ/mol`;
        row.append(h);
        return row;
    }));
    el.classList.remove('hidden');
    clearTimeout(_showReaction._t);
    _showReaction._t = setTimeout(() => { el.classList.add('hidden'); _feed.length = 0; }, 12000);
}

// ── Medidor de ácido y base ─────────────────────────────────────────────

let _acidSeen = false;
/** Cuenta H₃O⁺ y OH⁻. Un número de pH engañaría: ver el texto acid.why */
function _updateAcid() {
    const row = document.getElementById('hudAcid');
    if (!row) return;
    let h = 0, oh = 0, water = 0, weakAcid = 0, weakBase = 0;
    for (const a of _world.atoms.values()) {
        const give = acidity(a), take = basicity(a);
        if (give === -1.7) h++;                                       // H₃O⁺
        else if (give === 15.7) water++;
        else if (give !== null && give < 9) { weakAcid++; }
        if (take === 15.7) { if (!a.solid) oh++; }                                     // OH⁻
        else if (take === 9.25) weakBase++;
    }
    if (!_world.atoms.size) _acidSeen = false;
    if (h || oh || ((weakAcid || weakBase) && water > 9)) _acidSeen = true;
    row.classList.toggle('hidden', !_acidSeen);
    if (!_acidSeen) return;
    const is = h > oh ? 'acid' : oh > h ? 'base' : weakAcid > weakBase ? 'weak_acid' : weakBase > weakAcid ? 'weak_base' : 'even';
    row.dataset.is = is.replace('weak_', '');
    document.getElementById('acidWord').textContent  = t('acid.' + is);
    document.getElementById('acidCount').textContent = `H₃O⁺ ${h} · OH⁻ ${oh}`;
}

// ── Sólidos que se forman en el agua ────────────────────────────────────

let _solidKey = '';
function _updateSolid() {
    const row = document.getElementById('hudSolid'), { solids, free } = _world.reactions.grains;
    if (!row) return;
    row.classList.toggle('hidden', !solids.length);
    const key = JSON.stringify([solids, free, t('solid.ionic')]);
    if (!solids.length || key === _solidKey) return;
    _solidKey = key;
    document.getElementById('solidList').replaceChildren(...solids.map(s => {
        const one = Object.assign(document.createElement('span'), { className: 'solid-one' }), dot = Object.assign(document.createElement('span'), { className: 'solid-dot' });
        dot.style.background = s.color;
        one.append(dot, `${s.name}↓ ×${s.units}`);
        return one;
    }));
    document.getElementById('solidIonic').textContent = `${t('solid.ionic')}: ${solids.map(s => s.ionic).join(' · ')}`;
    document.getElementById('solidFree').textContent  = free.length ? `${t('solid.spectators')}: ${free.join(', ')}` : '';
}

function _updateTempReadouts() {
    const set = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };
    const { temperature: T, pressure: P, time } = _world.engine;
    set('tempCurrentValue', `${T.toFixed(0)} K`);
    set('hudAmbientTemp',   `${T.toFixed(0)} K`);
    for (const [id, w] of [['hudFloorTemp', _wall.floor], ['hudCeilingTemp', _wall.ceiling]]) document.getElementById(id)?.parentElement.classList.toggle('hidden', !w.on);
    set('hudTemp',          `${T.toFixed(0)} K`);
    const first = _world.atoms.keys().next().value ?? null;          // otra escena: lo de la anterior ya no aplica
    if (first !== _firstAtom) { _firstAtom = first; if (performance.now() - _lastSaid > 1500) hudSays(''); }
    set('hudFloorTemp',     _wall.floor.on   ? `${_wall.floor.T} K`   : '—');
    const ions = [..._ions()], row = document.getElementById('hudIons');
    row?.classList.toggle('hidden', !ions.length);
    document.getElementById('hudMarks')?.classList.toggle('hidden', !ions.length);
    if (ions.length) set('hudIonsValue', `${ions.filter(i => !ions.some(j => j.charge * i.charge < 0 && i.position.distanceTo(j.position) < TOGETHER)).length} / ${ions.length}`);
    _updateAcid();
    _updateSolid();
    tickCatalystCard();
    tickRedoxCard();
    tickStillCard();
    tickSyringeCard();
    tickFilterCard();
    tickJarsCard();
    const gas = Object.entries(_world.reactions.grains.gas ?? {});
    document.getElementById('hudGas')?.classList.toggle('hidden', !gas.length);
    set('gasList', gas.map(([g, n]) => `${g}↑ ×${n}`).join('  '));
    set('hudCeilingTemp',   _wall.ceiling.on ? `${_wall.ceiling.T} K` : '—');
    set('pressureValue',    P > 0 ? `${P >= 100 ? P.toFixed(0) : P.toFixed(1)} atm` : '—');
    const asked = _world.params.fsPerSecond, got = _world.timeRate;
    set('timeRateNote', got < asked * 0.85 ? t('lab.time_limited').replace('{x}', _rateText(got)) : '');
    set('simTimeValue',     time >= 1e6 ? `${(time / 1e6).toFixed(2)} ns` : time >= 1000 ? `${(time / 1000).toFixed(1)} ps` : `${time.toFixed(0)} fs`);

    // La fase solo se sabe de un elemento puro: el oxígeno del agua no es gas
    let sym = null, pure = _world.atoms.size > 0;
    for (const a of _world.atoms.values()) { sym ??= a; if (a.symbol !== sym.symbol) { pure = false; break; } }
    const phase = pure ? (sym.phaseAt?.(T) ?? '—') : '—';
    set('tempPhaseValue', phase);
    set('hudPhase', phase);
    const colors = { solid: '#88ccff', liquid: '#4fc3f7', gas: '#ff9933', plasma: '#ff4444' };
    const el = document.getElementById('tempPhaseValue');
    if (el) el.style.color = colors[phase] ?? 'var(--text-dim)';
}

/**
 * Cambia el color de fondo del body según la temperatura.
 * Azul profundo → naranja cálido → ámbar plasma
 */
function _updateAmbientColor(tempK) {
    let r, g, b;
    if (tempK < 300) {
        // Frío: azul profundo
        const t = tempK / 300;
        r = Math.round(5 + t * 5);
        g = Math.round(7 + t * 10);
        b = Math.round(14 + t * 20);
    } else if (tempK < 1500) {
        // Cálido: hacia naranja
        const t = (tempK - 300) / 1200;
        r = Math.round(10 + t * 60);
        g = Math.round(17 + t * 20);
        b = Math.round(34 - t * 20);
    } else {
        // Plasma: ámbar/rojo
        const t = Math.min((tempK - 1500) / 1500, 1);
        r = Math.round(70 + t * 50);
        g = Math.round(37 - t * 15);
        b = Math.round(14 - t * 10);
    }
    document.documentElement.style.setProperty('--ambient-temp-rgb', `${r}, ${g}, ${b}`);
}


// ═══════════════════════════════════════════════════════════════════════════
//  VISOR ÓPTICO — filtro de brillo para observar átomos brillantes
// ═══════════════════════════════════════════════════════════════════════════

let _visorActive     = false;
let _visorLevel      = 0.25;   // 0.05 = muy oscuro, 1.0 = sin filtro
let _savedBloom      = null;   // bloom original

function _initVisor() {
    const btn    = document.getElementById('visorBtn');
    const slider = document.getElementById('visorSlider');
    const label  = document.getElementById('visorValue');
    const sliderWrap = document.getElementById('visorSliderWrap');
    if (!btn) return;

    btn.addEventListener('click', () => {
        _visorActive = !_visorActive;

        if (_visorActive) {
            _savedBloom  = _qr?.bloomPass?.strength ?? 0.066;
            _applyVisor(_visorLevel);
            btn.classList.add('active');
            sliderWrap?.classList.add('visible');
        } else {
            _restoreVisor();
            btn.classList.remove('active');
            sliderWrap?.classList.remove('visible');
        }
    });

    if (slider) {
        slider.addEventListener('input', () => {
            _visorLevel = parseFloat(slider.value);
            if (label) label.textContent = Math.round(_visorLevel * 100) + '%';
            if (_visorActive) _applyVisor(_visorLevel);
        });
    }
}

function _applyVisor(level) {
    if (!_world || !_qr) return;

    // 1. Bajar el brillo de todas las esferas
    _qr.setVisor(_world.atoms.values(), level);

    // 2. Bajar bloom
    if (_qr.bloomPass) {
        _qr.bloomPass.strength = (_savedBloom ?? 0.066) * level;
    }

    // 3. A niveles muy bajos, cambiar blending a Normal para ver estructura
    for (const atom of _world.atoms.values()) {
        if (!atom.sphereMesh?.material) continue;
        if (level < 0.3) {
            atom.sphereMesh.material.blending = THREE.NormalBlending;
        } else {
            atom.sphereMesh.material.blending = THREE.AdditiveBlending;
        }
    }
}

function _restoreVisor() {
    if (!_world || !_qr) return;

    _qr.setVisor(_world.atoms.values(), 1);
    for (const atom of _world.atoms.values())
        if (atom.sphereMesh?.material) atom.sphereMesh.material.blending = THREE.AdditiveBlending;

    // Restaurar bloom
    if (_qr.bloomPass) {
        _qr.bloomPass.strength = _savedBloom ?? 0.066;
    }
}


// ═══════════════════════════════════════════════════════════════════════════
//  STATS
// ═══════════════════════════════════════════════════════════════════════════

function _updateStats() {
    if (_elAtomCount)     _elAtomCount.textContent = _world.atoms.size;
    if (_elBondCount)     _elBondCount.textContent  = _world.bonds.size;
    // Contador reactivo — World lo mantiene actualizado en addBond/removeBond/removeAtom.
    // Sin BFS en el hot path.
    if (_elMoleculeCount) _elMoleculeCount.textContent = _world._moleculeCount ?? 0;
}


// ═══════════════════════════════════════════════════════════════════════════
//  CONSOLA toggle
// ═══════════════════════════════════════════════════════════════════════════

// Nota: la consola (toggle, clear, close, run, historial, autocomplete)
// la maneja completamente Console.js — no duplicar listeners aquí.
