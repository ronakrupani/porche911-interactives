import type * as THREE from 'three';
import type { CarHandle, FxHandle, FxSwitches, SceneContext } from '../types';
import { bus } from '../shared/bus';

/** STUB. coder-fx replaces the body; the signature is fixed by CONTRACT.md. */
export function initFx(ctx: SceneContext, car: CarHandle): FxHandle {
  void ctx;
  const switches: FxSwitches = {
    intro: false, lightSweep: false, speedLines: false, floorRipple: false, dust: false, headlightPulse: false,
  };
  for (const l of [...car.headlights, ...car.taillights]) {
    (l.material as THREE.MeshStandardMaterial).emissiveIntensity = 2;
  }
  const off = bus.on('loader:hidden', () => bus.emit('intro:done'));
  return { set(name, on) { switches[name] = on; }, switches, dispose: off };
}
