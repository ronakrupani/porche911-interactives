import * as THREE from 'three';
import type { CarHandle } from '../types';
import { bus } from '../shared/bus';

/** STUB. coder-car replaces the body; the signature is fixed by CONTRACT.md. */
export async function loadCar(scene: THREE.Scene): Promise<CarHandle> {
  await Promise.resolve();
  const root = new THREE.Group();
  const paint = new THREE.MeshPhysicalMaterial({ color: 0xc0c4c8, metalness: 0.6, roughness: 0.35, clearcoat: 1 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.9, 4.5), paint);
  body.position.y = 0.75;
  root.add(body);

  const lamp = (color: number, x: number, z: number) => {
    const m = new THREE.Mesh(
      new THREE.SphereGeometry(0.12, 16, 12),
      new THREE.MeshStandardMaterial({ color: 0x111111, emissive: color, emissiveIntensity: 0 }),
    );
    m.position.set(x, 0.8, z);
    root.add(m);
    return m;
  };
  const wheels = [
    [-0.85, 1.35], [0.85, 1.35], [-0.85, -1.35], [0.85, -1.35],
  ].map(([x, z]) => {
    const w = new THREE.Mesh(
      new THREE.CylinderGeometry(0.34, 0.34, 0.25, 24).rotateZ(Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.8 }),
    );
    w.position.set(x, 0.34, z);
    root.add(w);
    return w;
  });

  scene.add(root);
  bus.emit('load:progress', { ratio: 1 });
  return {
    root,
    body,
    wheels,
    headlights: [lamp(0xffffff, -0.6, 2.25), lamp(0xffffff, 0.6, 2.25)],
    taillights: [lamp(0xff1a1a, -0.6, -2.25), lamp(0xff1a1a, 0.6, -2.25)],
    setPaint(color) {
      paint.color.set(color);
      bus.emit('paint:change', { color: paint.color.getHex() });
    },
  };
}
