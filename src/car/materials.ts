import * as THREE from 'three';

/** Launch colour: the overlay's first swatch (Studio Silver), per contract rev. 2. */
export const DEFAULT_PAINT = 0xb9bdc2;

/** Full-on emissive values, stored in `mesh.userData.baseEmissive`. fx tweens 0 -> this. */
export const HEAD_EMISSIVE = 4;
export const TAIL_EMISSIVE = 3;

/** Tiny tiling normal map that breaks up the base coat under the clearcoat (metallic flake). */
export function createFlakeTexture(): THREE.DataTexture {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  let seed = 0x9e3779b9;
  const rand = (): number => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = 0; i < size * size; i++) {
    data[i * 4] = 128 + (rand() - 0.5) * 150;
    data[i * 4 + 1] = 128 + (rand() - 0.5) * 150;
    data[i * 4 + 2] = 255;
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(90, 60);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/** Clearcoat metallic paint. Pass a flake texture only for meshes with sane UVs. */
export function createPaint(flakes: THREE.Texture | null): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({
    color: DEFAULT_PAINT,
    metalness: 0.55,
    roughness: 0.36,
    clearcoat: 1,
    clearcoatRoughness: 0.04,
  });
  mat.name = 'car-paint';
  if (flakes) {
    mat.normalMap = flakes;
    mat.normalScale.set(0.1, 0.1);
  }
  return mat;
}

/** Tinted glass. Opaque for the placeholder (no interior to show), see-through for a real model. */
export function createGlass(seeThrough: boolean): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({
    color: 0x0b0e13,
    metalness: 0.7,
    roughness: 0.05,
    clearcoat: 1,
    clearcoatRoughness: 0.02,
    side: THREE.DoubleSide,
  });
  mat.name = 'car-glass';
  if (seeThrough) {
    mat.transparent = true;
    mat.opacity = 0.5;
    mat.depthWrite = false;
  }
  return mat;
}

/**
 * Alpha-blended lamp glass would scale its own glow by its (often near-zero) alpha, so a lit lamp
 * stayed invisible. This lifts the fragment's alpha with the emissive level: untouched at
 * emissiveIntensity 0, a solid glowing lens when fully on.
 */
function glowThroughAlpha(mat: THREE.MeshStandardMaterial): void {
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      diffuseColor.a = max(diffuseColor.a, clamp(max(totalEmissiveRadiance.r, max(totalEmissiveRadiance.g, totalEmissiveRadiance.b)), 0.0, 1.0));`,
    );
  };
  mat.customProgramCacheKey = () => 'car-lamp-glow';
}

/**
 * A lamp material: dark until fx raises `emissiveIntensity`. One per mesh, never shared.
 * `src` (a real model's material) is cloned so its maps and subclass survive.
 */
export function createLampMaterial(kind: 'head' | 'tail', src?: THREE.Material): THREE.MeshStandardMaterial {
  if (src && (src as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
    // Clone keeps the subclass (clearcoat etc.) and every map.
    const copy = (src as THREE.MeshStandardMaterial).clone();
    if (copy.emissive.getHex() === 0) copy.emissive.set(kind === 'head' ? 0xeaf2ff : 0xff1a1a);
    copy.emissiveIntensity = 0;
    if (copy.transparent) glowThroughAlpha(copy);
    return copy;
  }
  const mat = new THREE.MeshStandardMaterial();
  if (kind === 'head') {
    mat.color.set(0xdfe6ee);
    mat.metalness = 0.9;
    mat.roughness = 0.12;
    mat.emissive.set(0xeaf2ff);
  } else {
    mat.color.set(0x3a0609);
    mat.metalness = 0.2;
    mat.roughness = 0.22;
    mat.emissive.set(0xff1a1a);
  }
  mat.name = kind === 'head' ? 'car-headlight' : 'car-taillight';
  mat.emissiveIntensity = 0;
  return mat;
}

export function tagLamp(mesh: THREE.Mesh, kind: 'head' | 'tail', baseEmissive?: number): void {
  mesh.userData.baseEmissive = baseEmissive ?? (kind === 'head' ? HEAD_EMISSIVE : TAIL_EMISSIVE);
}
