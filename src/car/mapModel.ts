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
  /**
   * Names of the model's own spin nodes, in order FL, FR, RL, RR. When all four exist they are used
   * as-is (they must sit on the axle with the axle along local X) and `wheels` is ignored.
   */
  wheelNodes: [string, string, string, string] | null;
  /** Nodes whose rotation is zeroed on load (steering yaw baked into the source pose). */
  straighten: string[];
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
  /** Move the model so it is centred in X/Z with its lowest point on y = 0. False = trust the file. */
  recentre: boolean;
  /** Target overall length in metres, or null to keep the model's own scale. */
  length: number | null;
  headEmissive: number;
  tailEmissive: number;
  /** Swap matched glass for our tinted glass (true) or keep the model's own material (false). */
  replaceGlass: boolean;
  /** Recolour the model's own paint material (true) or swap in our generic clearcoat paint (false). */
  keepPaint: boolean;
}

/**
 * THE table. Filled in for public/models/911.glb (1975 930 Turbo, see .reports/asset-scout.md):
 * already +Z forward, true scale (4.29 m), tyres on y = 0, mesh nodes named `<object>__<material>`.
 */
export const MODEL_MAP: ModelMap = {
  wheels: [],
  wheelNodes: ['wheel_FL', 'wheel_FR', 'wheel_RL', 'wheel_RR'],
  straighten: ['wheel_FL_steer', 'wheel_FR_steer'],
  wheelExclude: [],
  headlights: [/\| lights_head$/],
  taillights: [/\| lights_tail$/],
  paint: [/\| body_paint$/],
  glass: [/\| (glass|headlight_lens)$/],
  // Blank plates; the dusty lacquer shell (it greys every paint colour); a stray part reaching y = 1.64.
  // asset-scout is removing the last two from the file; the patterns keep older copies working.
  hide: [/^plate_(front|rear)$/, /^body_clearcoat_overlay$/, /^misc_small_part$/],
  yawDeg: 0,
  recentre: false,
  length: null,
  headEmissive: HEAD_EMISSIVE,
  tailEmissive: TAIL_EMISSIVE,
  replaceGlass: false,
  keepPaint: true,
};

/** Name guesses for an unknown model: pass as the second argument of `mapModel` when trying a new file. */
export const GENERIC_MAP: ModelMap = {
  wheels: [/wheel|tyre|tire|(^|[^a-z])rim/i],
  wheelNodes: null,
  straighten: [],
  wheelExclude: [/caliper|brake.?pad|steering|spare/i],
  headlights: [/head.?(light|lamp)|front.?light/i],
  taillights: [/tail.?(light|lamp)|rear.?light|brake.?light/i],
  paint: [/paint|body.?colou?r|bodywork|car.?body/i],
  glass: [/glass|window|windshield|windscreen/i],
  hide: [],
  yawDeg: 'auto',
  recentre: true,
  length: 4.5,
  headEmissive: HEAD_EMISSIVE,
  tailEmissive: TAIL_EMISSIVE,
  replaceGlass: true,
  keepPaint: false,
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
  for (const name of map.straighten) model.getObjectByName(name)?.rotation.set(0, 0, 0);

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
    mesh.castShadow = false; // only paint and wheels cast (contract rev. 2); set further down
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
  root.add(body, norm);
  norm.add(model);

  const box = new THREE.Box3();
  const full = new THREE.Box3();
  const tmpBox = new THREE.Box3();
  const size = new THREE.Vector3();
  const centre = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const measure = (): void => {
    root.updateMatrixWorld(true);
    // Precise boxes: rotated child nodes would skew loose ones. Size and centre come from the paint
    // meshes (aerials and stray parts distort the full box); the full box only finds the ground.
    full.setFromObject(norm, true);
    if (paintMeshes.length === 0) box.copy(full);
    else {
      box.makeEmpty();
      for (const m of paintMeshes) box.union(tmpBox.setFromObject(m, true));
    }
    box.getSize(size);
    box.getCenter(centre);
  };
  const meanZ = (list: THREE.Mesh[]): number | null => {
    if (list.length === 0) return null;
    let sum = 0;
    for (const m of list) sum += tmpBox.setFromObject(m, true).getCenter(tmp).z;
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
  if (map.length !== null) {
    norm.scale.setScalar(map.length / size.z);
    measure();
  }
  if (map.recentre) {
    norm.position.set(norm.position.x - centre.x, norm.position.y - full.min.y, norm.position.z - centre.z);
    measure();
  }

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
  const bucketWheels = (): THREE.Object3D[] => corners.map((list, i) => {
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
  const named = map.wheelNodes?.map((name) => model.getObjectByName(name));
  const wheels: THREE.Object3D[] =
    named && named.every((o): o is THREE.Object3D => o !== undefined) ? named : bucketWheels();

  // ---- lamps: each mesh gets its own dark-until-lit material ----
  const lamp = (mesh: THREE.Mesh, kind: 'head' | 'tail'): THREE.Mesh => {
    const src = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    mesh.material = createLampMaterial(kind, src);
    tagLamp(mesh, kind, kind === 'head' ? map.headEmissive : map.tailEmissive);
    return mesh;
  };
  const headlights = headMeshes.map((m) => lamp(m, 'head'));
  const taillights = tailMeshes.map((m) => lamp(m, 'tail'));
  if (headlights.length === 0) console.warn('[car] no headlight meshes matched; fill in MODEL_MAP.headlights');
  if (taillights.length === 0) console.warn('[car] no taillight meshes matched; fill in MODEL_MAP.taillights');

  // ---- paint and glass ----
  const own = new Set<THREE.MeshStandardMaterial>();
  let ownable = map.keepPaint && paintMeshes.length > 0;
  for (const mesh of paintMeshes) {
    const m = mesh.material as THREE.MeshStandardMaterial;
    if (Array.isArray(mesh.material) || !m.isMeshStandardMaterial) ownable = false;
    else own.add(m);
  }
  let paintColor: THREE.Color;
  if (ownable) {
    // Recolour the model's own lacquer: every paint material shares one Color instance.
    const [lead, ...rest] = own;
    paintColor = lead.color;
    for (const m of rest) m.color = paintColor;
  } else {
    const paint = createPaint(null);
    extras.add(paint);
    paintColor = paint.color;
    for (const mesh of paintMeshes) mesh.material = paint;
  }
  if (paintMeshes.length === 0) console.warn('[car] no paint meshes matched; setPaint will have no visible effect');
  if (map.replaceGlass && glassMeshes.length > 0) {
    const glass = createGlass(true);
    for (const mesh of glassMeshes) {
      mesh.material = glass;
      mesh.renderOrder = 1;
    }
  }

  // Shadow casters: the painted shell and the wheels. Interior, grille and trim stay out of the pass.
  for (const mesh of paintMeshes) mesh.castShadow = true;
  for (const wheel of wheels) {
    wheel.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = true;
    });
  }

  // `body` = the paint meshes and nothing else (contract rev. 2). They keep their world transform.
  root.updateMatrixWorld(true);
  for (const mesh of paintMeshes) body.attach(mesh);

  return { root, body, wheels, headlights, taillights, paintColor, extras };
}
