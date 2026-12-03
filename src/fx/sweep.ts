import * as THREE from 'three';
import type { CarHandle } from '../types';
import { bus } from '../shared/bus';

export interface Sweep {
  /** Start a pass, nose to tail, and emit the `sweep` sound cue. Ignored while one is already running. */
  trigger(): void;
  update(dt: number): void;
  setEnabled(on: boolean): void;
  dispose(): void;
}

const DURATION = 1.5;
const IDLE_INTERVAL = 7;
const MAX_MESHES = 96;
/** How far the band leans back with height (world z per world y). */
const SLANT = 0.3;
/** Layer 1 = not drawn in the floor mirror (CONTRACT rev 2, item 7). */
const NO_MIRROR_LAYER = 1;

const VERT = /* glsl */ `
varying vec3 vWorld;
varying vec3 vNormalW;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  vNormalW = mat3(modelMatrix) * normal;
  // Same expression as three's built-in materials, so depth matches the paint underneath.
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FRAG = /* glsl */ `
uniform float uZ;
uniform float uWidth;
uniform float uStrength;
uniform vec3 uColor;
varying vec3 vWorld;
varying vec3 vNormalW;
void main() {
  vec3 n = normalize(vNormalW);
  vec3 v = normalize(cameraPosition - vWorld);
  float d = (vWorld.z + vWorld.y * ${SLANT.toFixed(2)} - uZ) / uWidth;
  float d2 = d * d;
  // Tight core plus a wide soft halo.
  float band = 0.75 * exp(-d2) + 0.25 * exp(-d2 / 9.0);
  // An overhead light bar: strongest on upward surfaces and at grazing angles.
  float up = mix(0.2, 1.0, smoothstep(-0.25, 0.8, n.y));
  float fres = pow(1.0 - abs(dot(n, v)), 2.0);
  float a = band * up * (0.3 + 0.7 * fres) * uStrength;
  gl_FragColor = vec4(uColor * a, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/**
 * A soft streak of light that travels along the paint. It is drawn as an additive shell that
 * reuses the body's geometry (read-only) with our own material, so the band follows the real
 * surface. The car's own meshes and materials are never touched.
 */
export function createSweep(scene: THREE.Scene, car: CarHandle): Sweep {
  const group = new THREE.Group();
  group.name = 'fx-light-sweep';
  group.visible = false;
  scene.add(group);

  const uniforms = {
    uZ: { value: 0 },
    uWidth: { value: 0.32 },
    uStrength: { value: 0 },
    uColor: { value: new THREE.Color(1.0, 0.96, 0.9) },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: VERT,
    fragmentShader: FRAG,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  // Shells: our meshes, the body's geometry. Geometry is shared, so it is NOT ours to dispose.
  const sources: THREE.Mesh[] = [];
  const shells: THREE.Mesh[] = [];
  // car.body holds only the paint meshes (CONTRACT rev 2, item 1). Skip anything flagged
  // noSweep, anything transparent, and any material patched with onBeforeCompile: our shader
  // would not reproduce what the patch does (e.g. the placeholder's wheel-arch discard).
  const stockCompile = THREE.Material.prototype.onBeforeCompile;
  car.body.traverse((o) => {
    const src = o as THREE.Mesh;
    if (!src.isMesh || sources.length >= MAX_MESHES) return;
    if (src.userData.noSweep) return;
    const mats = Array.isArray(src.material) ? src.material : [src.material];
    for (const m of mats) {
      if (!m || m.transparent || m.onBeforeCompile !== stockCompile) return;
    }
    const attrs = src.geometry.attributes;
    if (!attrs.position || !attrs.normal) return;
    const shell = new THREE.Mesh(src.geometry, material);
    shell.matrixAutoUpdate = false;
    shell.frustumCulled = src.frustumCulled;
    shell.renderOrder = 2;
    shell.layers.set(NO_MIRROR_LAYER);
    sources.push(src);
    shells.push(shell);
    group.add(shell);
  });

  // Range from the paint meshes, not car.root: stray parts and the antenna distort the root box.
  car.body.updateWorldMatrix(true, true);
  const box = new THREE.Box3().setFromObject(car.body);
  if (box.isEmpty()) box.set(new THREE.Vector3(-1, 0, -2.15), new THREE.Vector3(1, 1.3, 2.15));
  // Band coordinate is z + y * SLANT, so pad for the slant and for the halo.
  const zFrom = box.max.z + box.max.y * SLANT + 1.0;
  const zTo = box.min.z - 1.0;

  let enabled = true;
  let active = false;
  let t = 0;
  let idle = 0;

  function syncShells(): void {
    for (let i = 0; i < shells.length; i++) {
      shells[i].matrix.copy(sources[i].matrixWorld);
      shells[i].matrixWorldNeedsUpdate = true;
    }
  }

  function stop(): void {
    active = false;
    group.visible = false;
    uniforms.uStrength.value = 0;
  }

  /** Returns true if a pass actually started. */
  function begin(): boolean {
    if (!enabled || active || shells.length === 0) return false;
    active = true;
    t = 0;
    idle = 0;
    syncShells();
    group.visible = true;
    return true;
  }

  // Requested passes (section change, end of intro) carry a sound cue. The idle passes that
  // repeat every few seconds stay silent: a whoosh on a timer would be wearing.
  function trigger(): void {
    if (begin()) bus.emit('fx:cue', { name: 'sweep' });
  }

  return {
    trigger,

    update(dt) {
      if (!enabled) return;
      if (!active) {
        idle += dt;
        if (idle >= IDLE_INTERVAL) begin();
        return;
      }
      t += dt / DURATION;
      if (t >= 1) {
        stop();
        return;
      }
      // Ease in-out along the car; fade in and out at the ends.
      const e = t * t * (3 - 2 * t);
      uniforms.uZ.value = zFrom + (zTo - zFrom) * e;
      uniforms.uStrength.value = Math.min(1, 4 * t * (1 - t) * 1.6) * 0.45;
    },

    setEnabled(on) {
      enabled = on;
      idle = 0;
      if (!on) stop();
    },

    dispose() {
      stop();
      scene.remove(group);
      group.clear();
      material.dispose();
      sources.length = 0;
      shells.length = 0;
    },
  };
}
