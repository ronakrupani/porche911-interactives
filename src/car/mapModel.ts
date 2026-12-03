/**
 * Turns a loaded glTF into the same shape the placeholder produces.
 * To adapt to a new model, edit MODEL_MAP only.
 */
import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { collectResources, type BuiltCar } from './built';
import { HEAD_EMISSIVE, TAIL_EMISSIVE, createGlass, createLampMaterial, createPaint, tagLamp } from './materials';

export interface ModelMap {
  /**
   * Each list is tested against "<ancestor names>/<mesh name> | <material names>", so a pattern can
   * target a node, any parent group, or a material.
   */
  wheels: RegExp[];
  /** Meshes under a wheel node that must not spin (calipers). */
  wheelExclude: RegExp[];
  headlights: RegExp[];
  taillights: RegExp[];
  paint: RegExp[];
  glass: RegExp[];
  /** Nodes to drop entirely (baked ground planes, shadow cards, logos). Tested against node names. */
  hide: RegExp[];
  /** Extra rotation about Y (degrees) that makes the model face +Z, or 'auto' to work it out. */
  yawDeg: number | 'auto';
  /** Target overall length in metres. */
  length: number;
  headEmissive: number;
  tailEmissive: number;
  /** Swap matched glass for our tinted glass (true) or keep the model's own material (false). */
  replaceGlass: boolean;
}

/** THE table. Generic guesses until the orchestrator sends the real node names. */
export const MODEL_MAP: ModelMap = {
  wheels: [/wheel|tyre|tire|(^|[^a-z])rim/i],
  wheelExclude: [/caliper|brake.?pad/i],
  headlights: [/head.?(light|lamp)|front.?light/i],
  taillights: [/tail.?(light|lamp)|rear.?light|brake.?light/i],
  paint: [/paint|body.?colou?r|bodywork|car.?body/i],
  glass: [/glass|window|windshield|windscreen/i],
  hide: [],
  yawDeg: 'auto',
  length: 4.5,
  headEmissive: HEAD_EMISSIVE,
  tailEmissive: TAIL_EMISSIVE,
  replaceGlass: true,
};

const matches = (patterns: RegExp[], text: string): boolean => patterns.some((p) => p.test(text));

function meshKey(mesh: THREE.Mesh, stop: THREE.Object3D): string {
  const names: string[] = [];
  for (let o: THREE.Object3D | null = mesh; o && o !== stop; o = o.parent) names.unshift(o.name);
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  return `${names.join('/')} | ${mats.map((m) => m?.name ?? '').join(',')}`;
}

/** Throws if the file has nothing usable; `loadCar` then falls back to the placeholder. */
export function mapModel(gltf: GLTF, map: ModelMap = MODEL_MAP): BuiltCar {
  const model = gltf.scene;
  const extras = new Set<{ dispose(): void }>();
  collectResources(model, extras); // originals, including any material we replace below

  const hidden: THREE.Object3D[] = [];
  model.traverse((o) => {
    if (o !== model && matches(map.hide, o.name)) hidden.push(o);
  });
  for (const o of hidden) o.removeFromParent();

  const wheelMeshes: THREE.Mesh[] = [];
  const headMeshes: THREE.Mesh[] = [];
  const tailMeshes: THREE.Mesh[] = [];
  const paintMeshes: THREE.Mesh[] = [];
  const glassMeshes: THREE.Mesh[] = [];
  let meshCount = 0;
  model.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    meshCount++;
    mesh.castShadow = true;
    const key = meshKey(mesh, model);
    if (matches(map.wheels, key)) {
      if (!matches(map.wheelExclude, key)) wheelMeshes.push(mesh);
    } else if (matches(map.headlights, key)) headMeshes.push(mesh);
    else if (matches(map.taillights, key)) tailMeshes.push(mesh);
    else if (matches(map.glass, key)) glassMeshes.push(mesh);
    else if (matches(map.paint, key)) paintMeshes.push(mesh);
  });
  if (meshCount === 0) throw new Error('model contains no meshes');

  // ---- normalise: face +Z, tyres on y = 0, centred, `length` long ----
  const root = new THREE.Group();
  root.name = 'car';
  const body = new THREE.Group();
  body.name = 'car-body';
  const norm = new THREE.Group();
  norm.name = 'car-model';
  root.add(body);
  body.add(norm);
  norm.add(model);

  const box = new THREE.Box3();
  const tmpBox = new THREE.Box3();
  const size = new THREE.Vector3();
  const centre = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const measure = (): void => {
    root.updateMatrixWorld(true);
    box.setFromObject(norm);
    box.getSize(size);
    box.getCenter(centre);
  };
  const meanZ = (list: THREE.Mesh[]): number | null => {
    if (list.length === 0) return null;
    let sum = 0;
    for (const m of list) sum += tmpBox.setFromObject(m).getCenter(tmp).z;
    return sum / list.length;
  };

  measure();
  if (box.isEmpty() || !(size.x > 0) || !(size.z > 0)) throw new Error('model has no extent');
  if (map.yawDeg === 'auto') {
    if (size.x > size.z) norm.rotation.y = Math.PI / 2;
    measure();
    const hz = meanZ(headMeshes);
    const tz = meanZ(tailMeshes);
    if ((hz !== null && hz < centre.z) || (hz === null && tz !== null && tz > centre.z)) norm.rotation.y += Math.PI;
  } else {
    norm.rotation.y = THREE.MathUtils.degToRad(map.yawDeg);
  }
  measure();
  norm.scale.setScalar(map.length / size.z);
  measure();
  norm.position.set(-centre.x, -box.min.y, -centre.z);
  measure();

  // ---- wheels: bucket by corner, then hang each corner from a pivot on its axle ----
  const corners: THREE.Mesh[][] = [[], [], [], []];
  const cornerBox = [new THREE.Box3(), new THREE.Box3(), new THREE.Box3(), new THREE.Box3()];
  for (const mesh of wheelMeshes) {
    tmpBox.setFromObject(mesh);
    if (tmpBox.max.x - tmpBox.min.x > size.x * 0.5) {
      console.warn(`[car] "${mesh.name}" matched a wheel pattern but spans the car; left static`);
      continue;
    }
    tmpBox.getCenter(tmp);
    const i = (tmp.z >= 0 ? 0 : 2) + (tmp.x >= 0 ? 0 : 1); // left is +X
    corners[i].push(mesh);
    cornerBox[i].union(tmpBox);
  }
  const wheels: THREE.Object3D[] = corners.map((list, i) => {
    const pivot = new THREE.Group();
    pivot.name = `wheel-${i < 2 ? 'front' : 'rear'}-${i % 2 === 0 ? 'left' : 'right'}`;
    if (list.length === 0) {
      console.warn(`[car] no wheel meshes found for ${pivot.name}; fill in MODEL_MAP.wheels`);
      pivot.position.set((i % 2 === 0 ? 1 : -1) * size.x * 0.42, size.y * 0.26, (i < 2 ? 1 : -1) * size.z * 0.28);
    } else {
      cornerBox[i].getCenter(pivot.position);
    }
    root.add(pivot);
    pivot.updateMatrixWorld(true);
    for (const mesh of list) pivot.attach(mesh);
    return pivot;
  });

  // ---- lamps: each mesh gets its own dark-until-lit material ----
  const lamp = (mesh: THREE.Mesh, kind: 'head' | 'tail'): THREE.Mesh => {
    const src = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    mesh.material = createLampMaterial(kind, src);
    mesh.castShadow = false;
    tagLamp(mesh, kind, kind === 'head' ? map.headEmissive : map.tailEmissive);
    return mesh;
  };
  const headlights = headMeshes.map((m) => lamp(m, 'head'));
  const taillights = tailMeshes.map((m) => lamp(m, 'tail'));
  if (headlights.length === 0) console.warn('[car] no headlight meshes matched; fill in MODEL_MAP.headlights');
  if (taillights.length === 0) console.warn('[car] no taillight meshes matched; fill in MODEL_MAP.taillights');

  // ---- paint and glass ----
  const paint = createPaint(null);
  extras.add(paint);
  for (const mesh of paintMeshes) mesh.material = paint;
  if (paintMeshes.length === 0) console.warn('[car] no paint meshes matched; setPaint will have no visible effect');
  if (map.replaceGlass && glassMeshes.length > 0) {
    const glass = createGlass(true);
    for (const mesh of glassMeshes) {
      mesh.material = glass;
      mesh.castShadow = false;
      mesh.renderOrder = 1;
    }
  }

  return { root, body, wheels, headlights, taillights, paintColor: paint.color, extras };
}
