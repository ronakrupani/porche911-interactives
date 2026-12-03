import * as THREE from 'three';

/** What both builders (real model, placeholder) hand back to `loadCar`. */
export interface BuiltCar {
  root: THREE.Group;
  body: THREE.Object3D;
  /** front-left, front-right, rear-left, rear-right. Left is +X (the car faces +Z). */
  wheels: THREE.Object3D[];
  headlights: THREE.Mesh[];
  taillights: THREE.Mesh[];
  /** The one Color instance shared by every paint material; `setPaint` tweens it. */
  paintColor: THREE.Color;
  /** Things that are not reachable by walking `root` (replaced source materials, shared textures). */
  extras: Set<{ dispose(): void }>;
}

function disposeTexture(tex: THREE.Texture): void {
  const data = tex.source?.data as { close?: () => void } | null | undefined;
  if (data && typeof data.close === 'function') data.close();
  tex.dispose();
}

export function disposeMaterial(mat: THREE.Material): void {
  for (const value of Object.values(mat)) {
    if (value && (value as THREE.Texture).isTexture) disposeTexture(value as THREE.Texture);
  }
  mat.dispose();
}

/** Adds every geometry / material / texture under `obj` to `into`. */
export function collectResources(obj: THREE.Object3D, into: Set<{ dispose(): void }>): void {
  obj.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.geometry) return;
    into.add(mesh.geometry);
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) if (m) into.add(m);
  });
}

/** Releases everything a built car owns. */
export function disposeBuilt(car: BuiltCar): void {
  const all = new Set(car.extras);
  collectResources(car.root, all);
  car.root.removeFromParent();
  for (const res of all) {
    if ((res as THREE.Material).isMaterial) disposeMaterial(res as THREE.Material);
    else if ((res as THREE.Texture).isTexture) disposeTexture(res as THREE.Texture);
    else res.dispose();
  }
  car.extras.clear();
}
