/**
 * compiler.js — Compilador de pipeline custom
 *
 * Contrato de variables del bus (declaradas UNA VEZ en el template):
 *   VERT: vBlink (float), vPhase (float), wpos (vec3), mvP (vec4)
 *   FRAG: col (vec3), alpha (float), d (float)
 *
 * Los nodos solo MODIFICAN estas variables — nunca las redeclaran.
 * Las plantillas de nodo usan {{param}} como token de sustitución.
 *
 * SH_CURRENT: fuente de verdad = QuantumRenderer.js
 *   — No hardcodeamos aquí, importamos las constantes del renderer.
 *   — Si el renderer cambia sus shaders, el ShaderLab refleja el cambio.
 */

// Fuente única de verdad — todos los shaders viven en shaders.js,
// el renderer los re-exporta y el compiler los consume desde ahí.
import {
    BASE_VERT, CORE_FRAG,
    SEMI_VERT, SEMI_FRAG,
    VALENCE_VERT, VALENCE_FRAG,
    SPHERE_VERT, SPHERE_FRAG,
    NUCLEUS_VERT, NUCLEUS_FRAG,
    SHADER_INTERFACE,
} from '../../src/renderer/QuantumRenderer.js';

// Re-exportar SHADER_INTERFACE para que ui.js lo consuma
export { SHADER_INTERFACE };

export const SH_CURRENT = {
  // 'current' orbital → shader de valencia del renderer (el más completo)
  // Incluye todos los uniforms de enlace — ideal para diseñar shaders reactivos
  orbital: {
    vert: VALENCE_VERT,
    frag: VALENCE_FRAG,
  },
  // Para diseñar shaders de capas internas
  orbital_core: {
    vert: BASE_VERT,
    frag: CORE_FRAG,
  },
  orbital_semi: {
    vert: SEMI_VERT,
    frag: SEMI_FRAG,
  },
  sphere: {
    // Referencia las constantes importadas — fuente de verdad única
    vert: SPHERE_VERT,
    frag: SPHERE_FRAG,
  },
};

// Re-exportar shaders del renderer para que ui.js pueda mostrarlos en modo current
export { BASE_VERT, CORE_FRAG, SEMI_VERT, SEMI_FRAG, VALENCE_VERT, VALENCE_FRAG, SPHERE_VERT, SPHERE_FRAG };

// El compilador vive aparte para que QSim pueda usarlo sin cargar ShaderLab
export { PIPELINE_MINIMAL, validatePipeline, compilePipeline } from './pipeline.js';

/**
 * Genera los uniforms por defecto para un ShaderMaterial.
 * @param {THREE.Color|number} color
 */
/**
 * Genera el set completo de uniforms compatible con QuantumRenderer v2.
 * Incluye los uniforms de enlace para que los shaders de valence funcionen
 * sin errores en el preview aunque no haya BondReactor activo.
 *
 * @param {THREE.Color|number} color
 * @param {THREE.constructor}  THREE
 * @param {string}  [layer='valence']  — 'core'|'semi'|'valence' ajusta defaults
 */
export function makeUniforms(color, THREE, layer = 'valence') {
  const c = color instanceof THREE.Color ? color : new THREE.Color(color);

  // Defaults por capa — mismos que QuantumRenderer._buildOrbitalMat
  const layerDefaults = {
    core:    { speed: 0.3,  amp: 0.04, size: 0.5,  bright: 1.0, edge: 0.20 },
    semi:    { speed: 0.6,  amp: 0.12, size: 0.8,  bright: 2.0, edge: 0.17 },
    valence: { speed: 0.9,  amp: 0.18, size: 0.9,  bright: 3.0, edge: 0.14 },
  };
  const d = layerDefaults[layer] ?? layerDefaults.valence;

  const base = {
    uTime:    { value: 0 },
    uScale:   { value: 3000 * Math.min(devicePixelRatio, 2) * 0.03 },
    uLevel:   { value: 2.0 },
    uPmScale: { value: 1.0 },
    uSpeed:   { value: d.speed },
    uAmp:     { value: d.amp },
    uSize:    { value: d.size },
    uColor:   { value: c },
    uBright:  { value: d.bright },
    uEdge:    { value: d.edge },
    uLodFade: { value: 1.0 },    // siempre visible en preview
    uAspect:  { value: 1.0 },    // aspect ratio — actualizado en resize para que point_size sea consistente
    // Semi: turbulencia
    uTurbFreq: { value: 0.005 },
    uTurbAmp:  { value: 1.5 },
  };

  // Uniforms de enlace — presentes en todos los materiales del preview
  // para que el shader de valence compile sin errores aunque no haya bond activo.
  // Controlables con preview.setBondState()
  const bondUniforms = {
    uBondState:     { value: 0 },
    uBondProgress:  { value: 0.0 },
    uBondStrength:  { value: 0.0 },
    uBondDir:       { value: new THREE.Vector3(1, 0, 0) },
    uBondColor:     { value: new THREE.Color(0xffffff) },
    uExchangePhase: { value: 0.0 },
  };

  return { ...base, ...bondUniforms };
}
