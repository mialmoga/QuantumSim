/**
 * app.js — Entry point de QuantumSim
 *
 * Arquitectura:
 *   - QuantumRenderer en modo standalone es el motor gráfico completo.
 *     Tiene su propia escena, cámara, OrbitControls, bloom y escala (1wu = 1pm).
 *   - app.js añade a esa escena: piso, grid, luces del simulador.
 *   - World corre la física en la misma escala.
 *   - El loop lo controla app.js (externalLoop:true) para correr
 *     world.update() cada frame antes de qr.tick().
 *
 * Escala: 1 world unit = 1 pm  (misma que QuantumRenderer/QuantumView)
 *   H  radio = 31 wu
 *   Fe radio = 126 wu
 *   FLOOR_Y  = -500 wu
 *   LOD thresholds: 35 / 80 / 180 wu (funcionan directo, sin conversión)
 */

import { QuantumRenderer }            from './src/renderer/QuantumRenderer.js';
import { QuantumRendererPool, QUANTUM_RADIUS } from './src/renderer/QuantumRendererPool.js';
import { FPSJoystick }                from './src/ui/FPSJoystick.js';
import { World }                      from './src/core/World.js';
import { initI18n, t, updateDOM, getLanguage } from './src/data/i18n.js';
import { initTyping }                 from './src/ui/Typing.js';
import { TapOut }                     from './src/ui/TapOut.js';
import { commands }                   from './src/ui/Commands.js';
import { DevConsole as Console }      from './src/ui/Console.js';
import { initTour, firstTour }        from './src/ui/Tour.js';
import { SessionSetup }               from './src/ui/SessionSetup.js';
import { ElementSelector }            from './src/ui/ElementSelector.js';
import { GroupPanel }                 from './src/ui/GroupPanel.js';
import { PhysicsPanel }               from './src/ui/PhysicsPanel.js';
import { AddPanel }                   from './src/ui/AddPanel.js';
import { EquationPanel }              from './src/ui/EquationPanel.js';
import { SoundEngine }                from './src/audio/SoundEngine.js';
import { ClassPanel }                 from './src/ui/ClassPanel.js';
import { Window }                     from './src/ui/Window.js';
import { initClear }                  from './src/ui/Clear.js';
import { DecayPanel }                 from './src/ui/DecayPanel.js';
import { PhotoPanel }                 from './src/ui/PhotoPanel.js';
import { RoomPanel }                  from './src/ui/RoomPanel.js';
import { Smooth }                     from './src/ui/Smooth.js';
import { LookPanel }                  from './src/ui/LookPanel.js';
import { Looks, tune }                from './src/data/Looks.js';
import { BondCloudView }              from './src/renderer/BondCloudView.js';
import { SurfaceView }                from './src/renderer/SurfaceView.js';
import { ChargeMarks }                from './src/renderer/ChargeMarks.js';
import { ElectronView }               from './src/renderer/ElectronView.js';
import { MetalView }                  from './src/renderer/MetalView.js';
import { HBondView }                  from './src/renderer/HBondView.js';
import { IonView, ionicPair }         from './src/renderer/IonView.js';
import { JarsView }                   from './src/renderer/JarsView.js';
import { FilterView }                 from './src/renderer/FilterView.js';
import { SyringeView }                from './src/renderer/SyringeView.js';
import { StillView }                  from './src/renderer/StillView.js';
import { CellView }                   from './src/renderer/CellView.js';
import { initHudPanel }               from './src/ui/HudPanel.js';
import { GestureIntegration }         from './src/input/GestureIntegration.js';
import * as THREE                     from 'three';

const DevConsole = Console;

// ── Escala (1wu = 1pm) ────────────────────────────────────────────────────
const FLOOR_Y     = -500;
const SPAWN_ABOVE =   60;
const GRID_SIZE   = 8000;
const GRID_DIVS   =   80;

// Pre-allocated vectors for render loop — zero alloc per frame
const _cageDir    = new THREE.Vector3();
const _proxyDelta = new THREE.Vector3();

// ── Piso y luces ───────────────────────────────────────────────────────────

function addFloor(scene) {
    const geo = new THREE.PlaneGeometry(GRID_SIZE, GRID_SIZE);
    const mat = new THREE.MeshStandardMaterial({
        color: 0x060d1f, metalness: 0, roughness: 1.0,
        transparent: false,
    });
    const floor = new THREE.Mesh(geo, mat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = FLOOR_Y;
    floor.receiveShadow = true;
    scene.add(floor);

    const grid = new THREE.GridHelper(GRID_SIZE, GRID_DIVS, 0x1a2040, 0x1a2040);
    grid.position.y = FLOOR_Y + 5;
    scene.add(grid);
}

function addLights(scene) {
    scene.add(new THREE.AmbientLight(0x6080a0, 1.4));   // más brillante y ligeramente azulada

    const sun = new THREE.DirectionalLight(0xffffff, 1.8);
    sun.position.set(1000, 2000, 1000);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near   = 8;
    sun.shadow.camera.far    = 8000;
    sun.shadow.camera.left   = -3000;
    sun.shadow.camera.right  =  3000;
    sun.shadow.camera.top    =  3000;
    sun.shadow.camera.bottom = -3000;
    scene.add(sun);

    const fill = new THREE.DirectionalLight(0x8090ff, 0.4);
    fill.position.set(-800, -500, -1000);
    scene.add(fill);

    // Luz cenital suave — da ese look "espacio iluminado" del viejo
    const top = new THREE.DirectionalLight(0x4060ff, 0.4);
    top.position.set(0, 3000, 0);
    scene.add(top);
}

// ── Raycaster ──────────────────────────────────────────────────────────────

function _getWorldPos(event, qr) {
    const rect    = qr.renderer.domElement.getBoundingClientRect();
    const clientX = event.touches ? event.changedTouches[0].clientX : event.clientX;
    const clientY = event.touches ? event.changedTouches[0].clientY : event.clientY;
    const ndc = new THREE.Vector2(
        ((clientX - rect.left) / rect.width)  *  2 - 1,
        ((clientY - rect.top)  / rect.height) * -2 + 1,
    );
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, qr.camera);
    const target = new THREE.Vector3();
    // Colocar a distancia fija frente a la cámara en la dirección del tap
    // (no en el piso — el átomo aparece donde el usuario está mirando)
    ray.ray.at(300, target);
    target.y = Math.max(FLOOR_Y + SPAWN_ABOVE, target.y);
    return target;
}

function initRaycaster(qr, world, state, pool, joystick) {
    const ray  = new THREE.Raycaster();
    const ptr  = new THREE.Vector2();

    // ── Selection Brackets — esquinas tipo visor en cada átomo seleccionado ─
    const _boxes = new Map();   // atom.id → { mesh, mat }
    const BRACKET_COLOR_ATOM     = 0x44aaff;  // cyan para átomos individuales
    const BRACKET_COLOR_MOLECULE = 0x44ffaa;  // verde para moléculas

    function addBox(atom) {
        if (_boxes.has(atom.id)) return;
        const r = (atom.radius || 40) * 1.3;
        const L = r * 0.38;

        const corners = [
            [-1,-1,-1], [ 1,-1,-1], [-1, 1,-1], [ 1, 1,-1],
            [-1,-1, 1], [ 1,-1, 1], [-1, 1, 1], [ 1, 1, 1],
        ];

        const positions = [];
        for (const [sx, sy, sz] of corners) {
            const cx = sx * r, cy = sy * r, cz = sz * r;
            positions.push(cx, cy, cz, cx - sx * L, cy, cz);
            positions.push(cx, cy, cz, cx, cy - sy * L, cz);
            positions.push(cx, cy, cz, cx, cy, cz - sz * L);
        }

        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));

        const isMolMode = state.selectMode === 'molecule';
        const mat = new THREE.LineBasicMaterial({
            color: isMolMode ? BRACKET_COLOR_MOLECULE : BRACKET_COLOR_ATOM,
            transparent: true,
            opacity: 0.8,
            depthTest: false,
        });
        const brackets = new THREE.LineSegments(geo, mat);
        brackets.renderOrder = 999;
        brackets.position.copy(atom.position);
        qr.scene.add(brackets);
        _boxes.set(atom.id, { mesh: brackets, mat });
    }

    function removeBox(atomId) {
        const entry = _boxes.get(atomId);
        if (!entry) return;
        qr.scene.remove(entry.mesh);
        entry.mesh.geometry?.dispose();
        entry.mat?.dispose();
        _boxes.delete(atomId);
    }

    function clearBoxes() {
        for (const [id] of _boxes) removeBox(id);
    }

    // Actualizar brackets cada frame — posición + pulso suave
    const _origTick = qr.tick.bind(qr);
    qr.tick = (t, dt) => {
        const pulse = 0.6 + 0.4 * Math.sin(t * 3.0);  // pulso suave 0.6–1.0
        for (const [id, entry] of _boxes) {
            const a = world.atoms.get(id);
            if (a) entry.mesh.position.copy(a.position);
            entry.mesh.visible = !_clouds?.active;   // no tapar los orbitales de enlace
            entry.mat.opacity = pulse * 0.8;
        }
        _origTick(t, dt);
    };

    // ── Raycasting ────────────────────────────────────────────────────────
    function atomAt(event) {
        const rect    = qr.renderer.domElement.getBoundingClientRect();
        const touch   = event.touches?.[0] ?? event.changedTouches?.[0];   // al soltar, touches viene vacío
        const clientX = touch ? touch.clientX : event.clientX;
        const clientY = touch ? touch.clientY : event.clientY;
        ptr.x = ((clientX - rect.left) / rect.width)  *  2 - 1;
        ptr.y = ((clientY - rect.top)  / rect.height) * -2 + 1;
        ray.setFromCamera(ptr, qr.camera);
        const meshes = [...world.atoms.values()].map(a => a._hitMesh || a.mesh).filter(Boolean);
        const hits   = ray.intersectObjects(meshes, false);
        return hits[0]?.object.userData.atomRef ?? null;
    }

    // ── Selección ─────────────────────────────────────────────────────────
    // Modo libre: coloca el target frente a la cámara (look-around sin orbitar)
    const LOOK_DIST = 300;  // wu — distancia fija del target en modo libre
    function _setFreeTarget() {
        const dir = new THREE.Vector3();
        qr.camera.getWorldDirection(dir);
        qr.controls.target.copy(qr.camera.position).addScaledVector(dir, LOOK_DIST);
        qr.controls.update();
    }

    function selectAtom(atom) {
        // ── Modo molécula: seleccionar todo el cluster ─────────────────
        if (state.selectMode === 'molecule') {
            const molAtoms = world.getMoleculeAtoms(atom);

            // Limpiar selección anterior
            for (const a of world.atoms.values()) a.setSelected(false);
            clearBoxes();
            state.selection.clear();

            // Seleccionar todo el cluster
            for (const a of molAtoms) {
                state.selection.add(a.id);
                a.setSelected(true);
                addBox(a);
            }
            state.focusedAtom = atom;

            // Cámara al centro de masa
            const com = new THREE.Vector3();
            for (const a of molAtoms) com.add(a.position);
            com.divideScalar(molAtoms.length);
            qr.controls.target.copy(com);
            qr.controls.update();

            // Joystick mueve todo el grupo via proxy
            const moleculeProxy = {
                position: com.clone(),
                velocity: null,
                _isMoleculeProxy: true,
                _atoms: molAtoms,
                _lastPos: com.clone(),
            };
            joystick?.setAtom(moleculeProxy);

            hideQuantumPanel();  // modo molécula — QV no aplica
            showToolPanel(state, world);
            return;
        }

        // ── Modo átomo: selección individual (como antes) ──────────────
        if (state.multiSelect) {
            if (state.selection.has(atom.id)) {
                state.selection.delete(atom.id);
                atom.setSelected(false);
                removeBox(atom.id);
            } else {
                state.selection.add(atom.id);
                atom.setSelected(true);
                addBox(atom);
            }
            state.focusedAtom = state.selection.size > 0 ? atom : null;
        } else {
            // Selección simple — limpiar anterior
            for (const a of world.atoms.values()) a.setSelected(false);
            clearBoxes();
            state.selection.clear();
            state.selection.add(atom.id);
            atom.setSelected(true);
            addBox(atom);
            state.focusedAtom = atom;
            // Cámara orbita alrededor del átomo seleccionado
            qr.controls.target.copy(atom.position);
            qr.controls.update();
            showQuantumPanel(atom);
        }
        // Joystick entra en modo átomo (en un salón, solo quien está en el pizarrón)
        joystick?.setAtom(world.mirror && !world.mirror.atBoard ? null : state.focusedAtom);
        showToolPanel(state, world);
    }

    function clearSel() {
        for (const a of world.atoms.values()) a.setSelected(false);
        clearBoxes();
        state.selection.clear();
        state.focusedAtom = null;
        // Modo libre: target frente a la cámara a la misma distancia que tenía al átomo
        // → no hay salto, la cámara queda exactamente donde estaba
        _setFreeTarget();
        joystick?.setAtom(null);
        hideQuantumPanel();
        hideToolPanel();
    }

    function deleteSelected() {
        for (const id of [...state.selection]) {
            removeBox(id);
            const atom = world.atoms.get(id);
            if (atom) { pool.onAtomRemoved(id); world.removeAtom(id); }
        }
        state.selection.clear();
        state.focusedAtom = null;
        joystick?.setAtom(null);
        hideQuantumPanel();
        hideToolPanel();
    }

    /** El átomo elegido decayó: la selección pasa al nuevo, sin mover la cámara */
    state._became = (old, atom) => {
        pool.onAtomBecame(old);
        if (_boxes.has(old.id)) { removeBox(old.id); addBox(atom); }
        if (state.selection.delete(old.id)) { state.selection.add(atom.id); atom.selected = true; }
        if (state.focusedAtom !== old) return;
        state.focusedAtom = atom;
        if (joystick?._atom === old) joystick.setAtom(atom);
        showQuantumPanel(atom);
        showToolPanel(state, world);
    };

    state._clearSel       = clearSel;
    state._selectAtom     = selectAtom;
    state._deleteSelected = deleteSelected;
    state._world          = world;

    // ── Fantasma de colocación ────────────────────────────────────────────
    let _ghost = null;

    function showGhost(symbol) {
        removeGhost();
        const geo = new THREE.SphereGeometry(40, 12, 8);
        const mat = new THREE.MeshBasicMaterial({
            color: 0x44aaff, transparent: true, opacity: 0.35,
            wireframe: false, depthWrite: false,
        });
        _ghost = new THREE.Mesh(geo, mat);
        // Posición inicial: frente a la cámara respetando su dirección real
        // (sin aplanar dir.y — el fantasma aparece donde el usuario está mirando)
        const dir = new THREE.Vector3();
        qr.camera.getWorldDirection(dir);
        _ghost.position.copy(qr.camera.position).addScaledVector(dir, 300);
        _ghost.position.y = Math.max(FLOOR_Y + SPAWN_ABOVE, _ghost.position.y);
        qr.scene.add(_ghost);
        // Joystick mueve el fantasma, no la cámara
        joystick?.setAtom({ position: _ghost.position, velocity: null });
    }

    function removeGhost() {
        if (!_ghost) return;
        qr.scene.remove(_ghost);
        _ghost.geometry.dispose();
        _ghost.material.dispose();
        _ghost = null;
        joystick?.setAtom(state.focusedAtom ?? null);
    }

    function confirmGhost() {
        if (!_ghost || !world._pendingSymbol) return;
        const p = _ghost.position.clone();
        removeGhost();
        world.addAtom(world._pendingSymbol, p)
            .then(a => DevConsole.log(`+ ${a.symbol} @ (${p.x.toFixed(0)}, ${p.y.toFixed(0)}, ${p.z.toFixed(0)}) wu`))
            .catch(err => DevConsole.error(err.message));
        world._pendingSymbol = null;
        document.getElementById('canvas-wrap')?.classList.remove('placing');
        hideGhostUI();
    }

    function showGhostUI(symbol) {
        let bar = document.getElementById('ghost-bar');
        if (!bar) {
            bar = document.createElement('div');
            bar.id = 'ghost-bar';
            bar.style.cssText = `
                position:fixed; bottom:72px; left:50%; transform:translateX(-50%);
                background:rgba(8,14,30,0.88); border:1px solid rgba(100,180,255,0.3);
                border-radius:12px; padding:8px 16px; display:flex; align-items:center;
                gap:12px; z-index:25; backdrop-filter:blur(8px); color:rgba(255,255,255,0.8);
                font-size:13px;
            `;
            document.body.appendChild(bar);
        }
        bar.innerHTML = `
            <span>${t('messages.placing_atom').replace('{symbol}', symbol)}</span>
            <button id="ghost-confirm" style="
                background:rgba(100,200,100,0.2); border:1px solid rgba(100,200,100,0.4);
                color:#8f8; border-radius:8px; padding:4px 12px; cursor:pointer; font-size:12px;
            ">✓ ${t('controls.confirm')}</button>
            <button id="ghost-cancel" style="
                background:rgba(200,60,60,0.15); border:1px solid rgba(200,60,60,0.3);
                color:#f88; border-radius:8px; padding:4px 12px; cursor:pointer; font-size:12px;
            ">✕ ${t('controls.cancel')}</button>
        `;
        bar.style.display = 'flex';
        document.getElementById('ghost-confirm')?.addEventListener('click', confirmGhost);
        document.getElementById('ghost-cancel')?.addEventListener('click', () => {
            removeGhost();
            world._pendingSymbol = null;
            document.getElementById('canvas-wrap')?.classList.remove('placing');
            hideGhostUI();
        });
    }

    function hideGhostUI() {
        const bar = document.getElementById('ghost-bar');
        if (bar) bar.style.display = 'none';
    }

    // Exponer showGhost para que initUI lo llame al elegir elemento
    state._showGhost  = showGhost;
    state._showGhostUI = showGhostUI;

    // ── Eventos ───────────────────────────────────────────────────────────
    const canvas = qr.renderer.domElement;

    // Solo es un toque si fue un dedo, sin arrastrar. Un pellizco suelta dos dedos
    // casi a la vez y sin esto se leía como doble toque: borraba el átomo.
    const tap = { ok: false, x: 0, y: 0 };
    canvas.addEventListener('pointerdown', e => {
        tap.ok = e.isPrimary;                 // un segundo dedo lo descarta
        if (e.isPrimary) { tap.x = e.clientX; tap.y = e.clientY; }
    }, true);
    canvas.addEventListener('pointermove', e => {
        if (tap.ok && e.buttons && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 10) tap.ok = false;
    }, true);
    canvas.addEventListener('pointercancel', () => { tap.ok = false; }, true);

    function removeTapped(atom) {
        removeBox(atom.id);
        state.selection.delete(atom.id);
        pool.onAtomRemoved(atom.id);
        world.removeAtom(atom.id);
        if (state.focusedAtom?.id === atom.id) {
            state.focusedAtom = null;
            joystick?.setAtom(null);
            hideQuantumPanel(); hideToolPanel();
        }
    }

    state._removeAtom = removeTapped;

    canvas.addEventListener('click', e => {
        if (!tap.ok) return;
        const atom = atomAt(e);
        if ((_ghost || !world._pendingSymbol) && TapOut.take(!!atom)) return;   // fuera de un panel: solo lo cierra
        if (_ghost) return;              // en modo fantasma no seleccionar
        if (atom) {
            if (!state.multiSelect && state.focusedAtom?.id === atom.id) clearSel();
            else selectAtom(atom);
        } else if (world._pendingSymbol) {
            // Fallback tap directo si no hay fantasma activo
            const p = _getWorldPos(e, qr);
            world.addAtom(world._pendingSymbol, p)
                .then(a => DevConsole.log(`+ ${a.symbol} @ (${p.x.toFixed(0)},${p.y.toFixed(0)},${p.z.toFixed(0)}) wu`))
                .catch(err => DevConsole.error(err.message));
            world._pendingSymbol = null;
            document.getElementById('canvas-wrap')?.classList.remove('placing');
        } else {
            clearSel();
        }
    });

    let lastTap = 0, lastAtom = null;
    canvas.addEventListener('dblclick', e => {
        // Con el dedo ya lo resolvió touchend
        if (world.mirror || !tap.ok || TapOut.just() || Date.now() - lastTap < 600) return;
        const atom = atomAt(e);
        if (atom) removeTapped(atom);
    });

    canvas.addEventListener('touchend', e => {
        if (world.mirror) return;
        if (!tap.ok || e.touches.length) { lastAtom = null; return; }
        const now  = Date.now();
        const atom = atomAt(e);
        if ((_ghost || !world._pendingSymbol) && (TapOut.wants(!!atom) || TapOut.just())) { lastAtom = null; return; }
        if (atom && atom === lastAtom && now - lastTap < 300) {
            removeTapped(atom);
            lastAtom = null;
        } else {
            lastAtom = atom ?? null;
            if (!atom && world._pendingSymbol && !_ghost) {
                const p = _getWorldPos(e, qr);
                world.addAtom(world._pendingSymbol, p).catch(err => DevConsole.error(err.message));
                world._pendingSymbol = null;
                document.getElementById('canvas-wrap')?.classList.remove('placing');
                e.preventDefault();
            }
        }
        lastTap = now;
    });
}

function showToolPanel(state, world) {
    window._showToolPanel = () => showToolPanel(state, world);
    let panel = document.getElementById('tool-panel');
    if (!panel) {
        panel = document.createElement('div');
        panel.id = 'tool-panel';
        panel.style.cssText = `
            position:fixed; left:0; top:50%; transform:translateY(-50%);
            background:rgba(8,14,30,0.88); border:1px solid rgba(255,255,255,0.1);
            border-radius:0 12px 12px 0; padding:8px 6px;
            display:flex; flex-direction:column; gap:6px;
            z-index:20; backdrop-filter:blur(8px); -webkit-backdrop-filter:blur(8px);
        `;
        document.body.appendChild(panel);
    }

    panel.innerHTML = '';
    const count = state.selection.size;

    const mkBtn = (icon, label, id, danger = false) => {
        const b = document.createElement('button');
        b.id = id; b.title = label;
        b.style.cssText = `
            width:40px; height:40px; border-radius:8px; border:none; cursor:pointer;
            background:${danger ? 'rgba(220,60,60,0.15)' : 'rgba(255,255,255,0.06)'};
            color:${danger ? '#f87' : 'rgba(255,255,255,0.7)'};
            font-size:18px; display:flex; align-items:center; justify-content:center;
            transition:background 0.15s;
        `;
        b.textContent = icon;
        b.addEventListener('pointerover', () => b.style.background = danger ? 'rgba(220,60,60,0.3)' : 'rgba(255,255,255,0.14)');
        b.addEventListener('pointerout',  () => b.style.background = danger ? 'rgba(220,60,60,0.15)' : 'rgba(255,255,255,0.06)');
        return b;
    };

    // Sensores de enlace toggle — punto verde encendido/apagado
    // Controla _cageSensorsEnabled independiente de design/sim mode
    if (world._cageSensorsEnabled === undefined) world._cageSensorsEnabled = world._designMode ?? true;
    const cageOn = world._cageSensorsEnabled;
    const btnCage = mkBtn(cageOn ? '🟢' : '⚫', 'Sensores de enlace', 'tool-cage');
    if (cageOn) btnCage.style.background = 'rgba(0,220,120,0.12)';
    btnCage.addEventListener('click', () => {
        world._cageSensorsEnabled = !world._cageSensorsEnabled;
        // En diseño: toggle visibilidad directa de todas las cages
        if (world._designMode) {
            for (const a of world.atoms.values()) {
                a.setCageVisible(world._cageSensorsEnabled);
            }
        }
        showToolPanel(state, world); // re-render para actualizar el ícono
    });

    // Multiselect toggle
    const btnMulti = mkBtn('⊕', 'Selección múltiple', 'tool-multi');
    if (state.multiSelect) btnMulti.style.background = 'rgba(100,180,255,0.2)';
    btnMulti.addEventListener('click', () => {
        state.multiSelect = !state.multiSelect;
        showToolPanel(state, world);
    });

    // Borrar
    const btnDel = mkBtn('🗑', 'Borrar', 'tool-del', true);
    btnDel.addEventListener('click', () => state._deleteSelected?.());

    // Enlazar — solo si hay exactamente 2 seleccionados
    if (count === 2) {
        const btnBond = mkBtn('🔗', 'Enlazar', 'tool-bond');
        btnBond.addEventListener('click', () => {
            const [id1, id2] = [...state.selection];
            const a1 = world?.atoms.get(id1);
            const a2 = world?.atoms.get(id2);
            if (a1 && a2 && world.addBond) {
                world.addBond(a1, a2);
                DevConsole.log(`Bond: ${a1.symbol}–${a2.symbol}`);
            }
        });
        panel.appendChild(btnBond);
    }

    // ⚛ Calcular MO — solo en modo molécula con selección activa
    if (state.selectMode === 'molecule' && count > 0) {
        const btnMO = mkBtn('⚛', t('mo.open'), 'tool-mo');
        btnMO.style.color   = '#00ffff';
        btnMO.style.fontSize = '16px';
        btnMO.addEventListener('click', () => {
            if (_clouds?.active) { _clouds.close(); return; }
            const atoms = [...state.selection].map(id => world.atoms.get(id)).filter(Boolean);
            if (!_clouds?.open(atoms)) DevConsole.warn(t('mo.no_bonds'));
        });
        panel.appendChild(btnMO);
    }

    panel.appendChild(btnCage);
    panel.appendChild(btnMulti);
    panel.appendChild(btnDel);

    // ⏳ Decaimiento — átomos de la cadena del uranio
    if (count === 1 && DecayPanel.knows(state.focusedAtom)) {
        const btnDecay = mkBtn('⏳', t('decay.open'), 'tool-decay');
        btnDecay.addEventListener('click', () => DecayPanel.toggle(state.focusedAtom));
        panel.appendChild(btnDecay);
    }
    DecayPanel.follow(state.focusedAtom);

    // ☢ Nuclear Tuner — solo visible en LOD nuclear
    if (_mainQR?._lodState === 'nuclear') {
        const btnNuclear = mkBtn('☢', 'Nuclear Tuner', 'tool-nuclear');
        btnNuclear.style.cssText += 'color:#0ff;';
        btnNuclear.addEventListener('click', () => {
            const p = document.getElementById('nuclear-tuner-panel');
            DecayPanel.close();
            if (p) p.classList.toggle('hidden');
        });
        panel.appendChild(btnNuclear);
    }

    panel.style.display = 'flex';
}

function hideToolPanel() {
    const p = document.getElementById('tool-panel');
    if (p) p.style.display = 'none';
}

// ── QR embebido en el panel quantum ──────────────────────────────────────────
// Singleton lazy — se crea la primera vez que se abre el panel
let _panelSym        = null;  // símbolo actualmente mostrado en el panel
let _mainQR          = null;
let _pool            = null;  // referencia al pool — se asigna en init()
let _clouds          = null;  // BondCloudView — orbitales de enlace

// ── Cargar SVG de Bohr en el panel ───────────────────────────────────────────
const BOHR_VIEWS  = ['', '_classic', '_orbital'];
const BOHR_LABELS = ['Subshells', 'Clásico', 'Orbitales'];
let _bohrViewIdx  = 0;
let _bohrPath     = '';   // último SVG pedido — descarta respuestas viejas
let _bohrUrl      = null;

async function _loadBohrSvg(sym) {
    const obj   = document.getElementById('qvBohrSvg');
    const ph    = document.getElementById('qvBohrPlaceholder');
    const nav   = document.getElementById('qvBohrNav');
    const label = document.getElementById('qvBohrLabel');
    if (!obj) return;
    const suffix = BOHR_VIEWS[_bohrViewIdx];
    obj.style.display = 'block';
    if (ph)    ph.style.display    = 'none';
    if (nav)   nav.style.display   = 'flex';
    if (label) label.textContent   = BOHR_LABELS[_bohrViewIdx];

    // <object> se salta el service worker: con fetch + blob también carga sin internet
    const path = _bohrPath = `src/bohr/${sym}${suffix}.svg`;
    let url = null;
    try {
        const res = await fetch(path);
        if (res.ok) url = URL.createObjectURL(new Blob([await res.text()], { type: 'image/svg+xml' }));
    } catch { /* cae a la ruta directa */ }
    if (path !== _bohrPath) { if (url) URL.revokeObjectURL(url); return; }
    if (_bohrUrl) URL.revokeObjectURL(_bohrUrl);
    _bohrUrl = url;
    obj.data = url ?? path;
}

function _initBohrNav() {
    const prev = document.getElementById('qvBohrPrev');
    const next = document.getElementById('qvBohrNext');
    if (!prev || next?._navInit) return;
    next._navInit = true;
    prev.addEventListener('click', () => {
        _bohrViewIdx = (_bohrViewIdx - 1 + BOHR_VIEWS.length) % BOHR_VIEWS.length;
        if (_panelSym) _loadBohrSvg(_panelSym);
    });
    next.addEventListener('click', () => {
        _bohrViewIdx = (_bohrViewIdx + 1) % BOHR_VIEWS.length;
        if (_panelSym) _loadBohrSvg(_panelSym);
    });
}

// ── Resaltar shell en el SVG de Bohr ─────────────────────────────────────────
function _highlightBohrShell(shellIndex, visible) {
    const obj = document.getElementById('qvBohrSvg');
    if (!obj) return;
    try {
        const svgDoc = obj.contentDocument;
        if (!svgDoc) return;
        const shell = svgDoc.getElementById(`shell-${shellIndex}`);
        if (!shell) return;
        shell.style.opacity = visible ? '1' : '0.1';
    } catch (e) { /* cross-origin o no cargado aún */ }
}

function showQuantumPanel(atom) {
    // ── Solo actualiza la pestaña y los datos del panel-right ─────────────
    // El panel NUNCA se abre automáticamente — solo con click en la pestaña

    // Pestaña discreta (siempre visible al seleccionar un átomo)
    let tab = document.getElementById('qv-tab');
    if (!tab) {
        tab = document.createElement('div');
        tab.id = 'qv-tab';
        tab.style.cssText = `
            position:fixed; top:56px; right:8px;
            background:rgba(8,14,30,0.82); border:1px solid rgba(255,255,255,0.12);
            border-radius:10px; padding:5px 10px; min-width:60px;
            z-index:160; backdrop-filter:blur(8px); -webkit-backdrop-filter:blur(8px);
            font-size:12px; color:rgba(255,255,255,0.75); line-height:1.5;
            cursor:pointer; user-select:none; -webkit-user-select:none;
            transition:border-color 0.2s, background 0.2s;
        `;
        tab.title = t('tooltips.quantum_view');
        tab.addEventListener('click', () => {
            const panel = document.getElementById('panel-right');
            if (!panel) return;
            panel.classList.toggle('hidden');
            const open = !panel.classList.contains('hidden');
            tab.style.borderColor = open ? 'rgba(79,195,247,0.5)' : 'rgba(255,255,255,0.12)';
            tab.style.background  = open ? 'rgba(79,195,247,0.12)' : 'rgba(8,14,30,0.82)';
            const arr = tab.querySelector('.qv-tab-arr');
            if (arr) arr.textContent = open ? '◀' : '▶';

            // Cargar SVG de Bohr y layers al abrir
            if (open && tab._atom) {
                const sym = tab._atom.symbol;
                _panelSym    = sym;
                _bohrViewIdx = 0;
                _loadBohrSvg(sym);
                _initBohrNav();
                LookPanel.show(tab._atom);
            }
        });
        document.body.appendChild(tab);
    }

    const nameStr = getLanguage() === 'en'
        ? (atom.meta?.name_eng || atom.elementData?.identity?.name_eng || atom.symbol)
        : (atom.meta?.name_es  || atom.elementData?.identity?.name_es  || atom.symbol);

    tab.innerHTML = `
        <div style="display:flex;align-items:center;gap:5px">
            <span style="font-size:15px;font-weight:bold;color:var(--accent,#4fc3f7)">${atom.symbol}</span>
            <span class="qv-tab-arr" style="font-size:9px;color:rgba(255,255,255,0.35)">▶</span>
        </div>
        <div style="font-size:10px;color:rgba(255,255,255,0.4)">${nameStr}</div>
    `;
    tab.style.display = 'block';
    tab._atom = atom; // guardar ref para el click

    // Con el panel abierto, seguir al átomo seleccionado
    const panel = document.getElementById('panel-right');
    if (panel && !panel.classList.contains('hidden')) {
        LookPanel.show(atom);
        if (_panelSym !== atom.symbol) { _panelSym = atom.symbol; _loadBohrSvg(atom.symbol); }
    }

    // Actualizar los campos del panel-right existente (el QuantumView real del HTML)
    const sym  = document.getElementById('qvSymbol');
    const name = document.getElementById('qvName');
    const cfg  = document.getElementById('qvConfig');
    if (sym)  sym.textContent  = atom.symbol || '—';
    if (name) name.textContent = nameStr;
    if (cfg)  cfg.textContent  = atom.elementData?.atomic_structure?.electron_configuration_text || '';

    // El panel-right permanece en su estado actual (abierto o cerrado) — no se toca
}

function hideQuantumPanel() {
    // Al deseleccionar: cerrar panel-right si estaba abierto, y ocultar pestaña
    document.getElementById('panel-right')?.classList.add('hidden');
    const tab = document.getElementById('qv-tab');
    if (tab) {
        tab.style.display = 'none';
        tab.style.borderColor = 'rgba(255,255,255,0.12)';
        tab.style.background  = 'rgba(8,14,30,0.82)';
    }
}

function initUI(world, state, joystick) {
    const panelLeft = document.getElementById('panel-left');
    const elemSel   = document.getElementById('elementSelector');
    const addPanel  = document.getElementById('addPanel');
    const eqPanel   = document.getElementById('equationPanel');
    document.getElementById('openEquation')?.addEventListener('click', () => {
        addPanel?.classList.add('hidden');
        eqPanel?.classList.remove('hidden');
    });
    document.getElementById('eqClose')?.addEventListener('click', () => eqPanel?.classList.add('hidden'));

    function togglePanel(el, btn) {
        const open = !el.classList.contains('hidden');
        [panelLeft, elemSel, addPanel, eqPanel].forEach(p => p?.classList.add('hidden'));
        ClassPanel.hide();
        document.querySelectorAll('.dock-btn').forEach(b => b.classList.remove('active'));
        if (!open) { el.classList.remove('hidden'); btn?.classList.add('active'); }
    }

    document.getElementById('dockPhysics')?.  addEventListener('click', e => togglePanel(panelLeft, e.currentTarget));
    document.getElementById('dockElements')?.  addEventListener('click', e => togglePanel(elemSel,   e.currentTarget));
    document.getElementById('dockAdd')?.       addEventListener('click', e => togglePanel(addPanel,  e.currentTarget));

    document.querySelectorAll('.sptab').forEach(tab => {
        tab.addEventListener('click', () => {
            document.querySelectorAll('.sptab').forEach(t => t.classList.remove('sptab--active'));
            document.querySelectorAll('.tab-content').forEach(c => c.classList.add('tab-content--hidden'));
            tab.classList.add('sptab--active');
            document.getElementById(`tab-${tab.dataset.tab}`)?.classList.remove('tab-content--hidden');
        });
    });

    document.querySelectorAll('.mode-toggle__btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const newMode = btn.dataset.mode;
            document.body.dataset.mode = newMode;
            document.querySelectorAll('.mode-toggle__btn').forEach(b =>
                b.classList.toggle('mode-toggle__btn--active', b.dataset.mode === newMode));

            const isDesign = newMode === 'design';
            if (newMode === 'sim') {
                world.setRunning(true);
                world.setDesignMode(false);
                DevConsole.sys('▶️ Modo Simulación — física activa');
            } else {
                world.setRunning(false);
                world.setDesignMode(true);
                DevConsole.sys('🔧 Modo Diseño — física pausada');
            }
            // El joystick NO se toca — sigue la selección, no el modo
        });
    });

    // Cierra el panel; la pestaña vuelve, porque el átomo sigue elegido
    document.getElementById('closeQV')?.addEventListener('click', () => {
        if (!document.getElementById('panel-right')?.classList.contains('hidden')) document.getElementById('qv-tab')?.click();
    });

    document.getElementById('fullscreenBtn')?.addEventListener('click', () => {
        if (!document.fullscreenElement)
            (document.documentElement.requestFullscreen?.() || document.documentElement.webkitRequestFullscreen?.())?.catch(() => {});
        else
            document.exitFullscreen?.();
    });

    document.getElementById('collapseGroups')?.addEventListener('click', () =>
        document.getElementById('groupPanel')?.classList.toggle('hidden'));

    ['showMolecules','showCrystals','showSnowflake'].forEach((id, i) => {
        const keys = ['molecules','crystals','snowflake'];
        document.getElementById(id)?.addEventListener('click', e => {
            ['moleculesSection','crystalsSection','snowflakeSection'].forEach(s =>
                document.getElementById(s)?.classList.add('hidden'));
            document.getElementById(keys[i] + 'Section')?.classList.remove('hidden');
            document.querySelectorAll('#addPanel .seg-btn').forEach(b => b.classList.remove('seg-btn--active'));
            e.currentTarget.classList.add('seg-btn--active');
        });
    });

    ElementSelector.init();
    GroupPanel.init();

    document.addEventListener('element:selected', e => {
        world._pendingSymbol = e.detail.symbol;
        document.getElementById('canvas-wrap')?.classList.add('placing');
        DevConsole.log(`Elemento: ${e.detail.symbol} — posiciona con el joystick y confirma`);
        // Activar fantasma de colocación si está disponible
        if (state._showGhost) {
            state._showGhost(e.detail.symbol);
            state._showGhostUI?.(e.detail.symbol);
        }
    });

    document.getElementById('forceReloadBtn')?.addEventListener('click', () => location.reload());

    // Botón copiar consola — se inyecta en .dev-console__actions
    requestAnimationFrame(() => {
        const actions = document.querySelector('.dev-console__actions');
        if (actions && !actions.querySelector('.dev-console__copy-btn')) {
            const btn = document.createElement('button');
            btn.className = 'dev-console__copy-btn';
            btn.textContent = '⎘ ' + t('console.copy');
            btn.addEventListener('click', () => {
                const log = document.querySelector('.dev-console__log');
                if (!log) return;
                navigator.clipboard?.writeText(log.innerText || log.textContent)
                    .then(() => { btn.textContent = '✓'; setTimeout(() => btn.textContent = '⎘ ' + t('console.copy'), 1500); });
            });
            actions.prepend(btn);
        }
    });
    DevConsole.sys('UI ✅');
}

// ── Init ────────────────────────────────────────────────────────────────────

async function init() {
    try {
        DevConsole.init();
        DevConsole.interceptConsole();

        await initI18n();
        updateDOM();
        SessionSetup.set(t('app.loading'), '', 10);

        // ── QuantumRenderer standalone — motor gráfico completo ──────────────
        SessionSetup.set(t('app.loading'), 'Renderer y escena', 20);
        const container = document.getElementById('canvas-wrap') ?? document.body;
        const qr = new QuantumRenderer(container, {
            externalLoop: true,
            enablePan:    true,
            background:   0x0a1628,
        });
        await qr.init();
        _mainQR = qr;  // referencia global para el panel QV embebido
        
        window._mainQR = qr;  // exponer para Nuclear Tuner (index2)

        // Ajustar cámara inicial para el workspace del simulador
        qr.camera.position.set(0, 800, 2000);
        qr.camera.lookAt(0, FLOOR_Y + 200, 0);
        // Target frente a la cámara para que girar sea look-around
        { const d=new THREE.Vector3(); qr.camera.getWorldDirection(d);
          qr.controls.target.copy(qr.camera.position).addScaledVector(d,1);
          qr.controls.update(); }
        DevConsole.sys('QuantumRenderer ✅');

        // ── Piso + luces en la escena del QR ─────────────────────────────────
        SessionSetup.set(t('app.loading'), 'Escena', 40);
        addFloor(qr.scene);
        addLights(qr.scene);
        qr.scene.fog = new THREE.FogExp2(0x0a1628, 0.00028); // mismo tono que background — horizonte se disuelve suave

        // ── World ─────────────────────────────────────────────────────────────
        SessionSetup.set(t('app.loading'), 'elements-index.json', 55);
        const world = new World(qr.scene, qr);
        await world.init();
        world.setRunning(false);  // Modo Diseño por defecto — física pausada hasta ▶️
        world.setDesignMode(true);
        DevConsole.sys(`World ✅ — ${world.elements?.size ?? '?'} elementos`);

        // ── UI ────────────────────────────────────────────────────────────────
        SessionSetup.set(t('app.loading'), 'UI', 75);
        const state = { focusedAtom: null, selection: new Set(), multiSelect: false, selectMode: 'atom' };

        // ── Pool de instancias QR por símbolo ─────────────────────────────────
        const pool = new QuantumRendererPool(qr);
        _pool = pool;  // exponer al scope de módulo para funciones del panel QV
        pool.initSecondary().catch(err => DevConsole.warn('Pool QR2: ' + err.message));
        pool.initTertiary().catch(err => DevConsole.warn('Pool QR3: ' + err.message));

        // ── Joystick FPS — crear antes de initRaycaster para pasarlo ──────────
        const joystick = new FPSJoystick(qr.camera, qr.controls);

        // Modo look-around: re-anclar target frente a la cámara al soltar el drag.
        // SOLO en rotación (1 dedo / botón izq) — nunca en pinch, pan o rueda.
        // Sin este guard, OrbitControls reposicionaba el target a 1wu en cualquier
        // gesto, causando zoom involuntario al soltar el touch.
        let _wasRotating = false;
        qr.controls.addEventListener('start', () => {
            // OrbitControls.state: 0=ROTATE, 1=DOLLY, 2=PAN
            _wasRotating = (qr.controls.state === 0);
        });
        qr.controls.addEventListener('end', () => {
            if (!state.focusedAtom && _wasRotating) {
                const dir = new THREE.Vector3();
                qr.camera.getWorldDirection(dir);
                qr.controls.target.copy(qr.camera.position).addScaledVector(dir, 1);
                qr.controls.update();
            }
            _wasRotating = false;
        });

        _clouds = new BondCloudView({ scene: qr.scene, world, pool });
        const surfaces = new SurfaceView({ scene: qr.scene, world, camera: qr.camera });
        const marks = new ChargeMarks({ scene: qr.scene, world, camera: qr.camera });
        const markBtns = [...document.querySelectorAll('#marksSeg [data-marks]')];
        const markMode = mode => { marks.setMode(mode); for (const b of markBtns) { b.classList.toggle('seg-btn--active', b.dataset.marks === mode); b.setAttribute('aria-pressed', String(b.dataset.marks === mode)); } };
        for (const b of markBtns) b.addEventListener('click', () => markMode(b.dataset.marks));
        markMode(marks.mode);
        initHudPanel();
        const electrons = new ElectronView(qr.scene);
        const metals = new MetalView({ scene: qr.scene, world, camera: qr.camera });
        const hbonds = new HBondView({ scene: qr.scene, world });
        const ions = new IonView({ scene: qr.scene, world });
        const hbondBox = document.getElementById('hbondsToggle');
        if (hbondBox) { hbondBox.checked = hbonds.enabled; hbondBox.addEventListener('change', () => hbonds.setEnabled(hbondBox.checked)); }
        const cellView = new CellView({ scene: qr.scene, world });
        const stillView = new StillView({ scene: qr.scene, world });
        const jarsView = new JarsView({ scene: qr.scene, world, remove: atom => state._removeAtom?.(atom) });
        const filterView = new FilterView({ scene: qr.scene, world });
        const syringeView = new SyringeView({ scene: qr.scene, world, camera: qr.camera, canvas: qr.renderer.domElement });
        document.addEventListener('electrons', e => electrons.add(e.detail.map(p => cellView.route(p))));
        const grains = world.reactions.grains;
        let grainsAt = 0;
        initRaycaster(qr, world, state, pool, joystick);
        initUI(world, state, joystick);
        PhysicsPanel.init(world, qr);
        const clearAll = () => {
            _clouds.close();
            state._clearSel();
            if (['cell', 'still', 'syringe', 'filter', 'jars'].includes(world.params.recipe)) { world.params.recipe = ''; document.getElementById('modeDidactic')?.click(); }
            for (const id of [...world.atoms.keys()]) { pool.onAtomRemoved(id); world.removeAtom(id); }
        };
        Window.init(qr);
        initClear({ world, qr, clear: clearAll });
        AddPanel.init(world, qr, clearAll).catch(err => DevConsole.warn('AddPanel: ' + err.message));
        EquationPanel.init({ world, qr, clear: clearAll }).catch(err => DevConsole.warn('EquationPanel: ' + err.message));

        // ── Mode toggle: ⚛ átomos / ⬡ moléculas ─────────────────────────────
        const modeAtomBtn = document.getElementById('modeAtom');
        const modeMolBtn  = document.getElementById('modeMolecule');

        function setSelectMode(mode) {
            state.selectMode = mode;
            modeAtomBtn?.classList.toggle('hstat--active', mode === 'atom');
            modeMolBtn?.classList.toggle('hstat--active', mode === 'molecule');
            // Estilo visual del modo activo
            if (modeAtomBtn) modeAtomBtn.style.borderBottom = mode === 'atom' ? '2px solid #29b6f6' : 'none';
            if (modeMolBtn)  modeMolBtn.style.borderBottom  = mode === 'molecule' ? '2px solid #29b6f6' : 'none';
            DevConsole.sys(`Modo: ${mode === 'atom' ? '⚛ Átomos' : '⬡ Moléculas'}`);
        }

        modeAtomBtn?.addEventListener('click', () => setSelectMode('atom'));
        modeMolBtn?.addEventListener('click', () => setSelectMode('molecule'));

        // Hacer clickeables con cursor pointer
        if (modeAtomBtn) modeAtomBtn.style.cursor = 'pointer';
        if (modeMolBtn)  modeMolBtn.style.cursor = 'pointer';
        setSelectMode('atom'); // default

        // ── SoundEngine — Lenguaje Sonoro de Materia ─────────────────────────
        SoundEngine.init(world, qr.camera, { radius: pool.activeRadius });
        // Bond flash sonoro — callback desde World.addBond
        world._onBondCreated = (a, b) => {
            SoundEngine.bondFlash(a, b);
            // Se acaba de formar un enlace iónico: el electrón pasa del metal al otro
            const bond = [...a.bonds].find(k => k.atomA === b || k.atomB === b);
            if (!bond || bond.lattice || (bond.designed && !world.mirror) || !ionicPair(bond)) return;
            const [m, n] = a.electronegativity < b.electronegativity ? [a, b] : [b, a];
            electrons.add(Array.from({ length: bond.order }, () => [...m.position.toArray(), ...n.position.toArray()]));
        };
        // Activar con primer gesto (requerido por navegadores)
        const _activateAudio = () => {
            SoundEngine.enable();
            document.removeEventListener('touchstart', _activateAudio);
            document.removeEventListener('click', _activateAudio);
        };
        document.addEventListener('touchstart', _activateAudio, { once: true });
        document.addEventListener('click', _activateAudio, { once: true });
        // Botón mute
        const soundBtn = document.getElementById('soundBtn');
        soundBtn?.addEventListener('click', () => {
            const muted = SoundEngine.toggleMute();
            soundBtn.querySelector('.settings-opt__icon').textContent = muted ? '🔇' : '🎧';
        });

        // Botón Raw Mode — shader puro sin bloom
        const rawBtn = document.getElementById('rawModeBtn');
        rawBtn?.addEventListener('click', () => {
            const raw = !qr.rawMode;
            qr.setRawMode(raw);
            rawBtn.querySelector('.settings-opt__icon').textContent = raw ? '✨' : '💎';
            DevConsole.sys(`Modo ${raw ? '💎 Raw (shader puro)' : '✨ Bloom ON'}`);
        });

        // ── Tutorial hint — solo primera sesión, fade out a los 30s ──────────
        const hint = document.getElementById('canvasHint');
        if (hint) {
            if (localStorage.getItem('qcs_hint_shown')) {
                hint.style.display = 'none';
            } else {
                setTimeout(() => {
                    hint.classList.add('faded');
                    setTimeout(() => {
                        hint.style.display = 'none';
                        localStorage.setItem('qcs_hint_shown', '1');
                    }, 1500);
                }, 30000);
            }
        }

        // ── Gesture Control — 🖐️ mano vía webcam ─────────────────────────
        const gesture = new GestureIntegration(qr, world, state);
        const gestureBtn = document.getElementById('gestureBtn');
        gestureBtn?.addEventListener('click', async () => {
            const active = await gesture.toggle();
            gestureBtn.querySelector('.settings-opt__icon').textContent = active ? '🖐️' : '✋';
            DevConsole.sys(`Gestos ${active ? '✅ ON' : '⏹ OFF'}`);
        });

        // ── LOD Toggle — activa/desactiva orbitales en escena ─────────────
        const lodBtn = document.getElementById('lodBtn');
        if (lodBtn) {
            lodBtn.classList.add('active'); // ON por defecto
            lodBtn.addEventListener('click', () => {
                pool.enabled = !pool.enabled;
                lodBtn.classList.toggle('active', pool.enabled);
                DevConsole.sys(`LOD Orbitales ${pool.enabled ? '✅ ON' : '⏹ OFF'}`);
            });
        }

        // ── Superficie lejana — moléculas como una sola forma lisa ────────
        const surfBtn = document.getElementById('surfaceBtn');
        surfBtn?.classList.toggle('active', surfaces.enabled);
        surfBtn?.addEventListener('click', () => {
            surfaces.setEnabled(!surfaces.enabled);
            surfBtn.classList.toggle('active', surfaces.enabled);
        });

        // ── Apariencias: por elemento y por átomo (src/data/Looks.js) ─────
        LookPanel.init(world, _highlightBohrShell);
        ClassPanel.init({ world, qr, clear: clearAll, close() {
            for (const id of ['panel-left', 'elementSelector', 'addPanel', 'equationPanel']) document.getElementById(id)?.classList.add('hidden');
            document.querySelectorAll('.dock-btn').forEach(b => b.classList.remove('active'));
        } });
        RoomPanel.init({ world, qr, clear: clearAll, classes: ClassPanel, gesture });
        initTyping();
        initTour({ world, qr, clear: clearAll, close() {
            for (const id of ['panel-left', 'elementSelector', 'addPanel', 'equationPanel']) document.getElementById(id)?.classList.add('hidden');
            document.querySelectorAll('.dock-btn').forEach(b => b.classList.remove('active'));
            ClassPanel.hide();
        } });
        gesture.onHand = (points, atom) => RoomPanel.hand(points, atom);
        const lowEls = ['nuclear-tuner-panel', 'decayPanel', 'photoPanel'].map(id => document.getElementById(id));
        Smooth.init(qr, () => RoomPanel.meeting || !world.atoms.size || pool._busy
            || lowEls.some(el => !el.classList.contains('hidden')));
        world._onAtomBecame = (old, atom) => { qr.transmuting = pool.primaryAtom === old; state._became(old, atom); };
        PhotoPanel.init({ world, qr, pool });
        DecayPanel.init({ world, qr, pool, clear: clearAll, tell: d => RoomPanel.decay(d) })
            .catch(err => DevConsole.warn('DecayPanel: ' + err.message));
        // Con el panel abierto, la vista se centra en lo que queda libre de pantalla
        const lookEl = document.getElementById('panel-right');
        const recenter = () => {
            // La medida del lienzo, no la de la ventana: setViewOffset también fija la proporción de la cámara
            const w = container.clientWidth || window.innerWidth, h = container.clientHeight || window.innerHeight, x = lookEl.classList.contains('hidden') ? 0 : lookEl.offsetWidth / 2;
            const low = lowEls.find(el => !el.classList.contains('hidden'));
            const y = w <= 600 && low ? (h - low.getBoundingClientRect().top) / 2 - 24 : 0;
            x || y ? qr.camera.setViewOffset(w, h, x, y, w, h) : qr.camera.clearViewOffset();
        };
        for (const el of [lookEl, ...lowEls]) new MutationObserver(recenter).observe(el, { attributes: true, attributeFilter: ['class'] });
        for (const el of lowEls) new ResizeObserver(recenter).observe(el);
        window.addEventListener('resize', recenter);
        let blinkers = [];                       // átomos que parpadean: casi siempre ninguno
        const restyle = symbol => {
            for (const atom of world.atoms.values()) if (!symbol || atom.symbol === symbol) qr.styleAtomSphere(atom);
            findBlinkers();
        };
        const findBlinkers = () => { blinkers = [...world.atoms.values()].filter(a => tune(Looks.of(a), 'blink') > 0); };
        Looks.onChange(restyle);
        world._onAtomAdded = atom => { if (tune(Looks.of(atom), 'blink') > 0) blinkers.push(atom); };

        // ── La cámara acompaña a lo seleccionado mientras corre la física ──
        // De cerca va pegada (el núcleo mide unos pm y se saldría de cuadro);
        // de lejos va suave, para que la vibración no sacuda toda la escena.
        const _followA = new THREE.Vector3(), _followB = new THREE.Vector3(), _lag = new THREE.Vector3();
        let _followed = null;
        const _anchor = out => {
            const atom = state.focusedAtom;
            if (atom !== _followed) { _followed = atom; _lag.set(0, 0, 0); }
            if (!atom || !world.atoms.has(atom.id)) return null;
            if (state.selectMode !== 'molecule') return out.copy(atom.position);
            out.set(0, 0, 0);
            let n = 0;
            for (const id of state.selection) { const a = world.atoms.get(id); if (a) { out.add(a.position); n++; } }
            return n ? out.divideScalar(n) : null;
        };
        const _follow = (delta, dt) => {
            const cam = qr.camera.position, target = qr.controls.target;
            const far = THREE.MathUtils.smoothstep(cam.distanceTo(target), 60, 300);
            _lag.add(delta);
            const step = _lag.clone().multiplyScalar(1 - far * Math.exp(-dt * 5));
            _lag.sub(step);
            cam.add(step);
            target.add(step);
        };

        window.QSim = { surfaces, world, qr, pool, joystick, DevConsole, SoundEngine, gesture, ...commands({ world }) };
        DevConsole.sys('window.QSim ✅');
        SessionSetup.set(t('app.ready'), '', 100);

        // ── Viñeta cuántica — shader en overlay canvas 2D ─────────────────────
        const vigCanvas = document.createElement('canvas');
        vigCanvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:10;';
        document.body.appendChild(vigCanvas);
        const vigCtx = vigCanvas.getContext('2d');
        let vigAlpha = 0.0;   // 0 = invisible, 1 = máximo
        let vigTarget = 0.0;

        function resizeVig() {
            vigCanvas.width  = window.innerWidth;
            vigCanvas.height = window.innerHeight;
        }
        resizeVig();
        window.addEventListener('resize', resizeVig);

        function drawVignette(alpha) {
            if (alpha < 0.005) { vigCtx.clearRect(0, 0, vigCanvas.width, vigCanvas.height); return; }
            const w = vigCanvas.width, h = vigCanvas.height;
            const view = qr.camera.view;                // con un panel abajo, la vista se recorre
            const cx = w / 2, cy = h / 2 - (view?.enabled ? view.offsetY * h / view.height : 0);
            const r  = Math.max(w, h) * 0.5;
            vigCtx.clearRect(0, 0, w, h);
            const grad = vigCtx.createRadialGradient(cx, cy, r * (0.3 - alpha * 0.15), cx, cy, r);
            grad.addColorStop(0,   `rgba(0,0,0,0)`);
            grad.addColorStop(0.5, `rgba(0,4,16,${alpha * 0.55})`);
            grad.addColorStop(1,   `rgba(0,2,10,${alpha * 0.92})`);
            vigCtx.fillStyle = grad;
            vigCtx.fillRect(0, 0, w, h);
        }

        // ── Loop externo ──────────────────────────────────────────────────────
        const timer = new THREE.Timer();
        qr.renderer.setAnimationLoop(() => {
            if (qr.covered) return;                       // ZoomOut.js: otra escena tapa todo
            timer.update();
            const elapsed = timer.getElapsed();
            const real    = timer.getDelta?.() ?? (1 / 60);
            const dt      = Math.min(real, 0.05);

            // Física solo en modo Simulación
            if (world.mirror) {
                world.mirror.tick(dt);            // en un salón: el maestro calcula, aquí solo se ve
            } else if (document.body.dataset.mode === 'sim') {
                const from = _anchor(_followA);
                world.update(dt);
                if (from && _anchor(_followB)) _follow(_followB.sub(_followA), dt);
            } else {
                // En Diseño: sincronizar meshes + rebuildar grid para cage detection
                world.syncMeshes();
                world._rebuildGrid();
            }

            // ── Cage detection — corre en AMBOS modos ────────────────────
            // Usa SpatialHashGrid para O(N) en vez de O(N²)
            if (world._cageSensorsEnabled) {
                for (const atom of world.atoms.values()) {
                    if (!atom._cagePts) continue;
                    const nearby = world.grid.getNearby(atom.position);
                    let closestDist = Infinity;
                    let cx = 0, cy = 0, cz = 0;
                    for (const other of nearby) {
                        if (other === atom) continue;
                        const dx = other.position.x - atom.position.x;
                        const dy = other.position.y - atom.position.y;
                        const dz = other.position.z - atom.position.z;
                        const dist = Math.sqrt(dx*dx + dy*dy + dz*dz);
                        if (dist < closestDist) {
                            closestDist = dist;
                            cx = dx; cy = dy; cz = dz;
                        }
                    }
                    const detecting = closestDist < atom.radius * 8 && closestDist < Infinity;
                    if (detecting) {
                        const len = Math.sqrt(cx*cx + cy*cy + cz*cz);
                        _cageDir.set(cx/len, cy/len, cz/len);
                        atom.setActiveCagePoint(_cageDir);
                        if (!world._designMode) atom._cagePts.visible = true;
                    } else {
                        atom.clearActiveCagePoint();
                        if (!world._designMode) atom._cagePts.visible = false;
                    }
                }
            } else if (!world._designMode) {
                for (const atom of world.atoms.values()) {
                    if (atom._cagePts) atom._cagePts.visible = false;
                }
            }
            PhysicsPanel.tick(dt);
            joystick.update(dt);
            RoomPanel.tick(dt);
            Smooth.tick(real);
            // Alumno en el pizarrón: lo que mueve el joystick también se manda
            if (world.mirror && joystick.moving && joystick._atom && !joystick._atom._isMoleculeProxy) world.mirror.nudge(joystick._atom);

            // ── Sync proxy molecular — mover grupo completo ─────────────
            if (joystick._atom?._isMoleculeProxy) {
                const proxy = joystick._atom;
                _proxyDelta.subVectors(proxy.position, proxy._lastPos);
                if (_proxyDelta.lengthSq() > 0.001) {
                    for (const a of proxy._atoms) {
                        a.position.add(_proxyDelta);
                        a.velocity.set(0, 0, 0);
                    }
                    proxy._lastPos.copy(proxy.position);
                }
            }

            // ── LOD por proximidad de cámara — sin click ───────────────────
            const camPos  = qr.camera.position;
            const nearby  = world.getAtomsInRadius(camPos, pool.activeRadius)
                .filter(n => !surfaces.covers(n.atom) && !metals.covers(n.atom));   // esos ya se ven como superficie
            pool.tick(nearby, elapsed, dt).catch(err => DevConsole.warn('Pool: ' + err.message));
            surfaces.tick(dt, _clouds.active);
            metals.tick(dt, qr.renderer.domElement.height, _clouds.active);
            ions.tick(dt, _clouds.active);
            stillView.tick(dt);
            syringeView.tick(dt);
            filterView.tick();
            jarsView.tick(dt);
            cellView.tick(dt, !cellView.group || world.reactions.redox.bridged);
            hbonds.tick(dt, qr.renderer.domElement.height, _clouds.active);
            marks.tick(dt, world._running || (!!world.mirror && document.body.dataset.mode === 'sim'));
            electrons.tick(dt, qr.renderer.domElement.height);
            // En pausa, o si mueve otro (alumno en un salón), nadie más revisa qué se hizo sólido
            if (!world._running && performance.now() - grainsAt > 400) { grainsAt = performance.now(); grains.scan(true); }
            if (grains.changed.size) { for (const a of grains.changed) if (world.atoms.has(a.id)) qr.styleAtomSphere(a); grains.changed.clear(); }
            for (const atom of blinkers) qr.blinkAtom(atom, elapsed);
            _clouds.tick(elapsed);
            DecayPanel.tick(dt);
            PhotoPanel.tick(dt);

            // ── Sonido atómico — LOD sonoro con mismos nearby ────────────
            SoundEngine.tick(nearby);

            // ── Viñeta cuántica ───────────────────────────────────────────
            // Se activa suavemente cuando la cámara entra en el radio cuántico
            vigTarget = nearby.length > 0
                ? Math.min(1.0, nearby[0].dist < 80 ? 1.0 : (QUANTUM_RADIUS - nearby[0].dist) / QUANTUM_RADIUS)
                : 0.0;
            vigAlpha += (vigTarget - vigAlpha) * Math.min(dt * 1.5, 1);
            drawVignette(vigAlpha);

            qr.tick(elapsed, dt);

            // Panel QV tiene su propio loop interno — solo cargar elemento
            
        });

        DevConsole.sys('▶ Loop activo');

        // ── Config ────────────────────────────────────────────────────────────
        const { lang, quality } = await SessionSetup.show();
        DevConsole.sys(`lang=${lang} quality=${quality}`);
        try {
            const { OrbitalCache } = await import('./src/renderer/OrbitalCache.js');
            OrbitalCache.setResolution(quality);
        } catch { /* opcional */ }
        SessionSetup.done();
        setTimeout(firstTour, 1300);                       // ya que se fue la pantalla de inicio
        // El usuario ya hizo un gesto (botón Iniciar) — activar audio ahora
        SoundEngine.enable();

    } catch (err) {
        console.error('[App] ❌', err);
        SessionSetup.set('❌ Error al iniciar', err.message, 0);
    }
}

init();
