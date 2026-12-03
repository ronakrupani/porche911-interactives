import * as THREE from 'three';
import type { StudioLight } from '../types';

/** Background and fog colour: the studio falls off to this. */
export const BACKGROUND = 0x050506;

/** scene.environmentIntensity when every light is at its base intensity. Global trim for paint reflections. */
const ENV_INTENSITY = 0.5;

/**
 * Contract rev 4: a warm, tungsten-leaning studio. These are the look of a 3600-4000 K source on a display
 * balanced a little cooler than the lamps (a full 3800 K blackbody in sRGB is orange and turns silver paint
 * yellow). The rim stays cool for contrast; room and floor stay neutral so blacks do not tint.
 */
const WARM_WHITE = 0xffead2;
const WARM_KEY = 0xffe2c0;

const scratchColor = new THREE.Color();
/** Gain that gives back half of the luminance a tint costs, so warming the lights does not dim the frame. */
function tintGain(hex: number): number {
  const c = scratchColor.set(hex);
  return 1 / Math.sqrt(0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b);
}

/** Height the environment probe is captured at (roughly the car's waistline). */
const PROBE_Y = 0.7;

interface PanelSpec {
  name: string;
  /** Width (local X) and height (local Y) in metres. */
  size: [number, number];
  position: [number, number, number];
  /** Euler, order YXZ (yaw, then tilt about the panel's own X; positive tilts it down). Unrotated faces +Z. */
  rotation: [number, number, number];
  color: number;
  /** HDR radiance of the visible panel (centre): drives bloom and the floor reflection. */
  emissive: number;
  /** HDR radiance of the same softbox in the baked environment (what the paint reflects). */
  envRadiance: number;
  /** false = only in the baked environment, never drawn in the visible scene. */
  visible: boolean;
}

/** Softbox layout. The car sits at the origin, nose towards +Z. Exported for the mobile floor's fake reflections. */
export const PANELS: Record<'overhead' | 'keyLeft' | 'keyRight' | 'rim' | 'fill', PanelSpec> = {
  overhead: {
    name: 'overhead',
    size: [3.2, 10],
    position: [0, 5.2, 0],
    rotation: [Math.PI / 2, 0, 0],
    color: WARM_WHITE,
    emissive: 2.2,
    envRadiance: 2.4,
    visible: true,
  },
  keyLeft: {
    name: 'key-left',
    size: [9, 1.2],
    position: [-7.5, 4.5, 0],
    rotation: [0.4, Math.PI / 2, 0],
    color: WARM_KEY,
    emissive: 1.5,
    envRadiance: 3,
    visible: true,
  },
  keyRight: {
    name: 'key-right',
    size: [9, 1.2],
    position: [7.5, 4.5, 0],
    rotation: [0.4, -Math.PI / 2, 0],
    color: WARM_WHITE,
    emissive: 1.5,
    envRadiance: 3,
    visible: true,
  },
  rim: {
    name: 'rim',
    size: [7, 0.9],
    position: [0, 3, -9.5],
    rotation: [0.2, 0, 0],
    color: 0xdfe8ff,
    emissive: 2,
    envRadiance: 3,
    visible: true,
  },
  fill: {
    name: 'fill',
    size: [9, 3],
    position: [0, 3.2, 11],
    rotation: [0, Math.PI, 0],
    color: 0xc2b6a8,
    emissive: 0.5,
    envRadiance: 0.5,
    visible: false,
  },
};

export interface Studio {
  lights: StudioLight[];
  /** Per-light on-ratio (intensity / baseIntensity), same order as `lights`. Refreshed by update(). */
  levels: { value: number }[];
  /** Weighted mean of `levels`: how "on" the studio is as a whole. Refreshed by update(). */
  level: number;
  /** Shadow-only plane just above the floor (undefined when shadows are off). */
  shadowCatcher?: THREE.Mesh;
  /** Call once per frame after tick(): ties panels, environment and shadow strength to the light intensities. */
  update(): void;
  /** Re-bake the environment map (its contents are lost with the WebGL context). */
  rebuildEnvironment(): void;
  dispose(): void;
}

function bakeEnvironment(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const envScene = new THREE.Scene();
  const root = new THREE.Group();
  root.position.y = -PROBE_Y; // PMREM captures from the origin
  envScene.add(root);

  const disposables: { dispose(): void }[] = [];
  const roomGeo = new THREE.BoxGeometry(44, 22, 44);
  const roomMat = new THREE.MeshBasicMaterial({ color: 0x020203, side: THREE.BackSide });
  const room = new THREE.Mesh(roomGeo, roomMat);
  room.position.y = 11;
  root.add(room);
  disposables.push(roomGeo, roomMat);

  for (const spec of Object.values(PANELS)) {
    const geo = new THREE.PlaneGeometry(spec.size[0], spec.size[1]);
    const mat = new THREE.MeshBasicMaterial({ color: spec.color, side: THREE.DoubleSide });
    mat.color.multiplyScalar(spec.envRadiance * tintGain(spec.color));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.fromArray(spec.position);
    mesh.rotation.set(spec.rotation[0], spec.rotation[1], spec.rotation[2], 'YXZ');
    root.add(mesh);
    disposables.push(geo, mat);
  }

  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(envScene, 0.035, 0.1, 100);
  pmrem.dispose();
  for (const d of disposables) d.dispose();
  return target;
}

/** Soft-edged mask so the panels read as diffused softboxes, not hard rectangles. */
function makeSoftboxMask(): THREE.DataTexture {
  const n = 64;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const ex = Math.min(x, n - 1 - x) / (n * 0.5);
      const ey = Math.min(y, n - 1 - y) / (n * 0.5);
      const sx = Math.min(1, ex / 0.3);
      const sy = Math.min(1, ey / 0.55);
      const m = sx * sx * (3 - 2 * sx) * (sy * sy * (3 - 2 * sy));
      const v = Math.round(255 * m);
      const i = (y * n + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function makePanel(spec: PanelSpec, level: { value: number }, mask: THREE.Texture): THREE.Mesh {
  const mat = new THREE.MeshStandardMaterial({
    color: 0x000000,
    emissive: spec.color,
    emissiveMap: mask,
    emissiveIntensity: spec.emissive * tintGain(spec.color),
    roughness: 1,
    metalness: 0,
    envMapIntensity: 0,
    fog: false,
  });
  // The visible radiance is emissiveIntensity (fx may animate it) times the owning light's on-ratio.
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uLevel = level;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uLevel;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= uLevel;');
  };
  mat.customProgramCacheKey = () => 'studio-panel';
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(spec.size[0], spec.size[1]), mat);
  mesh.name = `panel:${spec.name}`;
  mesh.position.fromArray(spec.position);
  mesh.rotation.set(spec.rotation[0], spec.rotation[1], spec.rotation[2], 'YXZ');
  mesh.userData.baseEmissive = mat.emissiveIntensity;
  return mesh;
}

export function createStudio(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  opts: { shadows: boolean; shadowMapSize: number },
): Studio {
  const group = new THREE.Group();
  group.name = 'studio';
  scene.add(group);

  let envTarget = bakeEnvironment(renderer);
  scene.environment = envTarget.texture;

  const mask = makeSoftboxMask();
  const lights: StudioLight[] = [];
  const levels: { value: number }[] = [];
  /** How much each light stands for in the baked environment. */
  const envWeights: number[] = [];

  const add = (spec: PanelSpec, light: THREE.Light, envWeight: number): void => {
    const level = { value: 1 };
    const entry: StudioLight = { name: spec.name, light, baseIntensity: light.intensity };
    if (spec.visible) {
      entry.panel = makePanel(spec, level, mask);
      group.add(entry.panel);
    }
    light.name = `light:${spec.name}`;
    group.add(light);
    lights.push(entry);
    levels.push(level);
    envWeights.push(envWeight);
  };

  const spot = (spec: PanelSpec, intensity: number, angle: number, targetY: number): THREE.SpotLight => {
    // decay 0: intensity is distance-independent, which keeps the rig easy to reason about.
    const l = new THREE.SpotLight(spec.color, intensity, 0, angle, 1, 0);
    l.position.fromArray(spec.position);
    l.target.position.set(0, targetY, 0);
    group.add(l.target);
    return l;
  };

  // Overhead: the one shadow caster.
  const overhead = new THREE.DirectionalLight(WARM_WHITE, 0.45);
  // Off-axis on purpose: a light straight above mirrors into a top-down camera and blows out roof and bonnet.
  overhead.position.set(2.6, 8, 2.2);
  overhead.target.position.set(0, 0, 0);
  group.add(overhead.target);
  if (opts.shadows) {
    overhead.castShadow = true;
    overhead.shadow.mapSize.set(opts.shadowMapSize, opts.shadowMapSize);
    const cam = overhead.shadow.camera;
    cam.left = -3.2;
    cam.right = 3.2;
    cam.top = 3.2;
    cam.bottom = -3.2;
    cam.near = 2;
    cam.far = 12;
    cam.updateProjectionMatrix();
    overhead.shadow.bias = -0.0004;
    overhead.shadow.normalBias = 0.02;
    overhead.shadow.radius = 5;
  }
  add(PANELS.overhead, overhead, 3);
  add(PANELS.keyLeft, spot(PANELS.keyLeft, 0.5, 0.62, 0.7), 2);
  add(PANELS.keyRight, spot(PANELS.keyRight, 0.5, 0.62, 0.7), 2);
  add(PANELS.rim, spot(PANELS.rim, 0.5, 0.5, 0.9), 1.5);
  add(PANELS.fill, new THREE.HemisphereLight(0xb4aca2, 0x08080a, 0.08), 0.5);

  let envWeightSum = 0;
  for (const w of envWeights) envWeightSum += w;

  let shadowCatcher: THREE.Mesh | undefined;
  let shadowMat: THREE.ShadowMaterial | undefined;
  const SHADOW_OPACITY = 0.55;
  if (opts.shadows) {
    shadowMat = new THREE.ShadowMaterial({ opacity: SHADOW_OPACITY, depthWrite: false });
    shadowCatcher = new THREE.Mesh(new THREE.PlaneGeometry(7, 7), shadowMat);
    shadowCatcher.name = 'shadow-catcher';
    shadowCatcher.rotation.x = -Math.PI / 2;
    shadowCatcher.position.y = 0.002;
    shadowCatcher.receiveShadow = true;
    shadowCatcher.renderOrder = 1;
    group.add(shadowCatcher);
  }

  const studio: Studio = {
    lights,
    levels,
    level: 1,
    shadowCatcher,
    update() {
      let acc = 0;
      for (let i = 0; i < lights.length; i++) {
        const l = lights[i];
        let r = l.light.intensity / l.baseIntensity;
        if (!(r > 0)) r = 0;
        levels[i].value = r;
        acc += r * envWeights[i];
      }
      const level = acc / envWeightSum;
      studio.level = level;
      scene.environmentIntensity = level * ENV_INTENSITY;
      if (shadowMat) shadowMat.opacity = SHADOW_OPACITY * Math.min(1, levels[0].value);
    },
    rebuildEnvironment() {
      const old = envTarget;
      envTarget = bakeEnvironment(renderer);
      scene.environment = envTarget.texture;
      old.dispose();
    },
    dispose() {
      scene.remove(group);
      if (scene.environment === envTarget.texture) scene.environment = null;
      envTarget.dispose();
      mask.dispose();
      for (const l of lights) {
        l.light.dispose();
        if (l.panel) {
          l.panel.geometry.dispose();
          (l.panel.material as THREE.Material).dispose();
        }
      }
      if (shadowCatcher && shadowMat) {
        shadowCatcher.geometry.dispose();
        shadowMat.dispose();
      }
      group.clear();
    },
  };
  return studio;
}
