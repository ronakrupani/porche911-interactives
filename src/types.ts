import type * as THREE from 'three';

/** The car, as every other module sees it. Built by src/car. */
export interface CarHandle {
  /** Whole car. Faces +Z, up +Y, tyres rest on y = 0, centred on the origin, ~4.5 units long (1 unit = 1 m). */
  root: THREE.Group;
  /** A group holding ONLY the meshes that use the paint material. Measure the car from this, not from root. */
  body: THREE.Object3D;
  /** Order: front-left (+X), front-right (-X), rear-left, rear-right. Each spins about its LOCAL X axis (rotation.x). */
  wheels: THREE.Object3D[];
  /** Meshes whose material is a MeshStandardMaterial (or subclass) with an emissive colour. */
  headlights: THREE.Mesh[];
  taillights: THREE.Mesh[];
  /** Tweens the paint to a new colour. Emits `paint:change` on the bus. */
  setPaint(color: THREE.ColorRepresentation): void;
  dispose?(): void;
}

/** One studio softbox. fx animates `light.intensity` between 0 and `baseIntensity`. */
export interface StudioLight {
  name: string;
  light: THREE.Light;
  /** Intensity when fully on. The scene module creates lights already at this value. */
  baseIntensity: number;
  /** Optional visible emissive panel; fx may animate its material opacity / emissiveIntensity. */
  panel?: THREE.Mesh;
}

/** Uniforms of the reflective floor that fx is allowed to drive. */
export interface FloorUniforms {
  /** 0 = flat mirror, 1 = strongest ripple. */
  uRippleAmp: { value: number };
  /** Seconds; fx advances it. */
  uRippleTime: { value: number };
  /** Ripple centre in world XZ. */
  uRippleOrigin: { value: THREE.Vector2 };
}

/** Returned by initScene(). */
export interface SceneContext {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  canvas: HTMLCanvasElement;
  lights: StudioLight[];
  floor: THREE.Mesh;
  floorUniforms: FloorUniforms;
  /** Starts the render loop. The loop calls `tick()` from src/shared/ticker once per frame, then renders. */
  start(): void;
  dispose(): void;
}

export interface CameraRig {
  /** Jump/tween to a shot index 0..5 (used by overlay nav via the bus, and for debugging). */
  goTo(shot: number): void;
  dispose(): void;
}

export interface FxSwitches {
  intro: boolean;
  lightSweep: boolean;
  speedLines: boolean;
  floorRipple: boolean;
  dust: boolean;
  headlightPulse: boolean;
}

export interface FxHandle {
  /** Turn any effect on or off at runtime. */
  set(name: keyof FxSwitches, on: boolean): void;
  readonly switches: Readonly<FxSwitches>;
  dispose(): void;
}

export interface AudioHandle {
  /** Must be called from inside a user gesture the first time (browsers block audio otherwise). */
  setEnabled(on: boolean): void;
  readonly enabled: boolean;
  dispose(): void;
}

/** Sound keys in public/audio/sounds.json. Any of them may be missing; audio then synthesises a stand-in or stays silent. */
export const SOUND_KEYS = ['engineIdle', 'engineRev', 'ignition', 'lightSnap', 'studioHum', 'lampsOn', 'whoosh', 'uiTick'] as const;
export type SoundKey = (typeof SOUND_KEYS)[number];
export interface SoundEntry { src: string; loop?: boolean; gain?: number }
export type SoundManifest = Partial<Record<SoundKey, SoundEntry>>;

export interface OverlayHandle {
  /** Called by main.ts once the car exists, so the paint configurator can call car.setPaint(). */
  bindCar(car: CarHandle): void;
  dispose(): void;
}

/** The six shots, in scroll order. Section elements are `#shot-<id>` with `data-shot="<index>"`. */
export const SHOTS = ['hero', 'profile', 'wheel', 'rear', 'top', 'finale'] as const;
export type ShotId = (typeof SHOTS)[number];
