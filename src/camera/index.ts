import type * as THREE from 'three';
import type { CameraRig, CarHandle } from '../types';

/** STUB. coder-camera replaces the body; the signature is fixed by CONTRACT.md. */
export function initCameraRig(camera: THREE.PerspectiveCamera, car: CarHandle): CameraRig {
  void camera;
  void car;
  return { goTo() {}, dispose() {} };
}
