/**
 * CrystalFactory.js — Genera estructuras cristalinas en World
 *
 * Cristales disponibles:
 *   - NaCl (iónico, cúbico simple alternado)
 *   - BCC  (hierro, cúbico centrado en el cuerpo)
 *   - Diamante (red cúbica de diamante, 4 vecinos)
 *   - Hielo Ih (hexagonal, con puentes de hidrógeno)
 *
 * Todas las distancias en pm (= wu del simulador).
 * Basado en cristalografía real: lattice constants, radios covalentes,
 * posiciones de Wyckoff (hielo Ih), reglas Bernal-Fowler.
 *
 * Uso:
 *   import { CrystalFactory } from './src/structures/CrystalFactory.js';
 *   const cf = new CrystalFactory(world);
 *   const atoms = await cf.generateNaCl(3);  // 3×3×3
 */

import { SIDE, LAYERS, site, width, slabLook, cellSite } from '../physics/Redox.js';
import { CELL } from '../physics/Cell.js';
import * as THREE from 'three';

export class CrystalFactory {

    /**
     * @param {import('../core/World.js').World} world
     */
    constructor(world) {
        this._world = world;
    }

    // ═══════════════════════════════════════════════════════════════════════
    //  NaCl — red cúbica simple con Na y Cl alternados
    // ═══════════════════════════════════════════════════════════════════════

    /**
     * @param {number} size — dimensión de la red (3 = 3×3×3 = 27 átomos)
     * @returns {Promise<Atom[]>}
     */
    async generateNaCl(size = 3) {
        // d(Na-Cl) = 282 pm (lattice constant NaCl / 2)
        const spacing = 282;
        const off = -(size - 1) * spacing / 2;
        const atoms = [];

        // Desactivar auto-bonding durante la construcción
        const prevAuto = this._world.params.autoBond;
        this._world.params.autoBond = false;

        // 1. Crear átomos
        for (let x = 0; x < size; x++) {
            for (let y = 0; y < size; y++) {
                for (let z = 0; z < size; z++) {
                    const sym  = (x + y + z) % 2 === 0 ? 'Na' : 'Cl';
                    const pos  = {
                        x: off + x * spacing,
                        y: off + y * spacing,
                        z: off + z * spacing,
                    };
                    const atom = await this._world.addAtom(sym, pos, { frozen: true, charge: sym === 'Na' ? 1 : -1 });
                    atoms.push(atom);
                }
            }
        }

        // 2. Sin enlaces: son iones, el cristal se sostiene por atracción eléctrica (Engine.js)
        this._world.params.autoBond = prevAuto;
        this._freezeAll(atoms);

        console.log(`[CrystalFactory] 🧂 NaCl ${size}³ — ${atoms.length} átomos`);
        return atoms;
    }

    // ═══════════════════════════════════════════════════════════════════════
    //  BCC — Hierro (cúbico centrado en el cuerpo)
    // ═══════════════════════════════════════════════════════════════════════

    /**
     * @param {number} size
     * @param {string} element — default 'Fe'
     * @returns {Promise<Atom[]>}
     */
    async generateBCC(size = 3, element = 'Fe') {
        // spacing = 2 × r_covalent × 1.1 ≈ 290 pm para Fe
        const spacing = 290;
        const off = -(size - 1) * spacing / 2;
        const atoms   = [];
        const corners = {};
        const centers = {};

        const prevAuto = this._world.params.autoBond;
        this._world.params.autoBond = false;

        // 1. Corners + centers
        for (let x = 0; x < size; x++) {
            for (let y = 0; y < size; y++) {
                for (let z = 0; z < size; z++) {
                    const pos = {
                        x: off + x * spacing,
                        y: off + y * spacing,
                        z: off + z * spacing,
                    };
                    const ca = await this._world.addAtom(element, pos, { frozen: true });
                    atoms.push(ca);
                    corners[`${x},${y},${z}`] = ca;

                    // Centro de cada celda (excepto la última fila)
                    if (x < size - 1 && y < size - 1 && z < size - 1) {
                        const cenPos = {
                            x: pos.x + spacing / 2,
                            y: pos.y + spacing / 2,
                            z: pos.z + spacing / 2,
                        };
                        const cna = await this._world.addAtom(element, cenPos, { frozen: true });
                        atoms.push(cna);
                        centers[`${x},${y},${z}`] = cna;
                    }
                }
            }
        }

        // 2. Bonds: cada center se conecta con sus 8 corners
        for (let x = 0; x < size - 1; x++) {
            for (let y = 0; y < size - 1; y++) {
                for (let z = 0; z < size - 1; z++) {
                    const cen = centers[`${x},${y},${z}`];
                    if (!cen) continue;
                    for (const [dx, dy, dz] of [
                        [0,0,0],[1,0,0],[0,1,0],[1,1,0],
                        [0,0,1],[1,0,1],[0,1,1],[1,1,1]
                    ]) {
                        const cor = corners[`${x+dx},${y+dy},${z+dz}`];
                        if (cor) this._world.addBond(cen, cor, { type: 'metallic', lattice: true, equilibrium: cen.position.distanceTo(cor.position) });
                    }
                }
            }
        }

        this._world.params.autoBond = prevAuto;
        this._freezeAll(atoms);

        console.log(`[CrystalFactory] 🔩 BCC ${element} ${size}³ — ${atoms.length} átomos`);
        return atoms;
    }

    /**
     * Placa (100) de un metal cúbico centrado en las caras, en el suelo. Sin dibujar enlaces:
     * los átomos se tocan. @returns {Promise<{atoms: Atom[], side: number, top: number}>} pm
     */
    async generatePlate(element = 'Pt', n = 4, layers = 2) {
        const a = { Pt: 392.4, Pd: 389.1, Ni: 352.4 }[element], d = a / Math.SQRT2, atoms = [];
        // Treinta esferas de metal juntas se suman hasta deslumbrar: con menos brillo se ven los átomos
        const look = { color: element === 'Ni' ? '#b9b39a' : '#a9b4c6', tuning: { global: { bright: 0.5 } } };
        const y0 = this._world.params.floorY + d / 2;
        for (let k = 0; k < layers; k++) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
            const s = (layers - 1 - k) % 2 ? 0.25 : -0.25;          // capas alternadas, centradas
            atoms.push(await this._world.addAtom(element, { x: (i - (n - 1) / 2 + s) * d, y: y0 + k * a / 2, z: (j - (n - 1) / 2 + s) * d }, { frozen: true, look: structuredClone(look) }));
        }
        return { atoms, side: n * d, top: y0 + (layers - 1) * a / 2 + d / 2 };
    }

    /** Pieza de metal que sí se gasta (Redox.js), en el suelo */
    async generateSlab(metal) {
        const floor = this._world.params.floorY;
        let top = 0;
        for (let k = 0; k < LAYERS[metal]; k++) for (let i = 0; i < SIDE; i++) for (let j = 0; j < SIDE; j++) {
            const p = site(metal, floor, i, j, k), a = await this._world.addAtom(metal, p, { frozen: true, look: slabLook(metal) });
            a.slab = true;
            top = Math.max(top, p.y + a.radius);
        }
        return { side: width(metal), top };
    }

    /** Las dos piezas de la pila: zinc en un vaso, cobre en el otro */
    async generateCell() {
        for (const metal of ['Zn', 'Cu']) for (let k = 0; k < CELL.layers; k++) for (let i = 0; i < CELL.side; i++) for (let j = 0; j < CELL.side; j++) {
            const a = await this._world.addAtom(metal, cellSite(metal, this._world.params.floorY, i, j, k), { frozen: true, look: slabLook(metal) });
            a.slab = true;
        }
    }

    // ═══════════════════════════════════════════════════════════════════════
    //  Diamante
    // ═══════════════════════════════════════════════════════════════════════

    /**
     * Diamante: red cúbica de diamante. Cada carbono con 4 vecinos a 154 pm y
     * 109.5° — por eso es tan duro. (Una FCC pondría 12 vecinos.)
     * @param {number} size — lado en medias celdas de 357 pm
     */
    async generateDiamond(size = 3) {
        const a = 356.7, q = a / 4, N = size * 2;         // todo cae en múltiplos de a/4
        const off = N * q / 2;
        const prevAuto = this._world.params.autoBond;
        this._world.params.autoBond = false;
        const base = [[0,0,0],[2,2,0],[2,0,2],[0,2,2],[1,1,1],[3,3,1],[3,1,3],[1,3,3]];
        const atoms = [], at = new Map();
        for (let x = 0; x <= N; x += 4) for (let y = 0; y <= N; y += 4) for (let z = 0; z <= N; z += 4)
            for (const [i, j, k] of base) {
                const p = [x + i, y + j, z + k];
                if (Math.max(...p) > N) continue;
                const atom = await this._world.addAtom('C', {
                    x: p[0] * q - off, y: p[1] * q - off, z: p[2] * q - off,
                }, { frozen: true });
                atoms.push(atom); at.set(p.join(), { atom, p });
            }
        for (const { atom, p } of at.values())
            for (const d of [[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]]) {
                const o = at.get([p[0] + d[0], p[1] + d[1], p[2] + d[2]].join());
                if (o && !(p[0] & 1))                      // cada enlace una vez: de la red par a la impar
                    this._world.addBond(atom, o.atom, { lattice: true, equilibrium: atom.position.distanceTo(o.atom.position) });
            }
        this._world.params.autoBond = prevAuto;
        this._freezeAll(atoms);
        console.log(`[CrystalFactory] 💎 Diamante ${size} — ${atoms.length} átomos`);
        return atoms;
    }

    async generateIce(size = 2) {
        const d_OH = 96;     // pm — enlace covalente O-H
        const d_OO = 276;    // pm — distancia O···O total

        // Celda unitaria real del hielo Ih
        const a   = 452;     // pm
        const c   = 736;     // pm
        const sq3 = Math.sqrt(3);
        const z0  = 0.0623 * c;  // parámetro interno z

        // 4 posiciones base de O en la celda
        const unitCell = [
            [0,       a * sq3 / 3,   z0          ],
            [a / 2,   a * sq3 / 6,   c / 2 + z0  ],
            [0,       a * sq3 / 3,   c / 2 - z0  ],
            [a / 2,   a * sq3 / 6,  -z0          ],
        ];

        const nx = Math.max(1, size);
        const ny = Math.max(1, size);
        const nz = Math.max(1, Math.ceil(size * 0.6));

        const cx = (nx - 1) * a * 0.5;
        const cy = (ny - 1) * a * sq3 / 2 * 0.5;
        const cz = (nz - 1) * c * 0.5;

        const prevAuto = this._world.params.autoBond;
        this._world.params.autoBond = false;

        const allAtoms = [];
        const oList    = [];

        // 1. Crear todos los O
        for (let ix = 0; ix < nx; ix++) {
            for (let iy = 0; iy < ny; iy++) {
                for (let iz = 0; iz < nz; iz++) {
                    const tx = ix * a + iy * (-a / 2) - cx;
                    const ty = iy * (a * sq3 / 2)     - cy;
                    const tz = iz * c                  - cz;

                    for (const [bx, by, bz] of unitCell) {
                        const o = await this._world.addAtom('O', {
                            x: tx + bx, y: ty + by, z: tz + bz,
                        }, { frozen: true });
                        allAtoms.push(o);
                        oList.push(o);
                    }
                }
            }
        }

        // 2. Puentes entre O vecinos, cada uno con sentido: quién pone el H y quién lo recibe
        const links = [];
        for (let i = 0; i < oList.length; i++) for (let j = i + 1; j < oList.length; j++)
            if (oList[i].position.distanceTo(oList[j].position) < d_OO * 1.15)
                links.push(Math.random() < 0.5 ? [i, j] : [j, i]);
        const at = oList.map(() => []);
        links.forEach((l, k) => { at[l[0]].push(k); at[l[1]].push(k); });

        // 3. Regla del hielo (Bernal-Fowler): cada O pone 2 H y recibe 2. Se voltean
        //    puentes al azar donde sobra hasta que se cumple en todos
        for (let turn = 0; turn < 200; turn++) {
            let wrong = 0;
            for (let o = 0; o < oList.length; o++) for (const side of [0, 1]) {
                const mine = at[o].filter(k => links[k][side] === o);
                if (mine.length > 2) { links[mine[Math.floor(Math.random() * mine.length)]].reverse(); wrong++; }
            }
            if (!wrong) break;
        }

        // 4. Colocar los H. En la orilla, los que faltan apuntan hacia el hueco: un O con
        //    menos de 2 H es un radical y reaccionaría en cuanto se suelte el cristal
        const addH = async (o, dir, to) => {
            const h = await this._world.addAtom('H', o.position.clone().addScaledVector(dir, d_OH), { frozen: true });
            allAtoms.push(h);
            this._world.addBond(o, h);                             // O-H covalente
            if (to) this._world.addBond(h, to, { type: 'vdw' });   // H···O puente H
        };
        for (let o = 0; o < oList.length; o++) {
            const O = oList[o], used = [];
            let n = 0;
            for (const k of at[o]) {
                const to = oList[links[k][0] === o ? links[k][1] : links[k][0]];
                const dir = to.position.clone().sub(O.position).normalize();
                used.push(dir);
                if (links[k][0] === o && n < 2) { n++; await addH(O, dir, to); }
            }
            for (; n < 2; n++) {
                let best = null, score = Infinity;
                for (let t = 0; t < 300; t++) {
                    const d = new THREE.Vector3().randomDirection(), near = Math.max(-1, ...used.map(u => u.dot(d)));
                    if (Math.abs(near + 0.33) < score) { score = Math.abs(near + 0.33); best = d; }
                }
                used.push(best);
                await addH(O, best);
            }
        }

        this._world.params.autoBond = prevAuto;
        this._freezeAll(allAtoms);

        console.log(`[CrystalFactory] ❄️ Ice Ih ${size}×${size} — ${allAtoms.length} átomos (${oList.length} O)`);
        return allAtoms;
    }

    // ═══════════════════════════════════════════════════════════════════════
    //  Helpers
    // ═══════════════════════════════════════════════════════════════════════

    /** Un cristal grande no debe nacer atravesando el piso */
    _liftAboveFloor(atoms) {
        const floor = (this._world.params.floorY ?? -500) + 20;
        let low = Infinity;
        for (const a of atoms) low = Math.min(low, a.position.y - a.radius);
        if (low < floor) for (const a of atoms) a.position.y += floor - low;
    }

    /** Congelar todos los átomos del cristal */
    _freezeAll(atoms) {
        this._liftAboveFloor(atoms);
        for (const atom of atoms) {
            atom.frozen = true;
            atom.velocity.set(0, 0, 0);
            atom.force.set(0, 0, 0);
        }
    }

    /** Descongelar un cristal */
    unfreezeAll(atoms) {
        for (const atom of atoms) {
            atom.frozen = false;
        }
        this._world.relax(300);          // que no arranque con energía de más
    }
}
