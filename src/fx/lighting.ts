import type * as THREE from 'three';
import gsap from 'gsap';
import type { CarHandle, SceneContext } from '../types';
import { bus } from '../shared/bus';

interface Lamp {
  mat: THREE.MeshStandardMaterial;
  base: number;
}

export interface Lighting {
  /** Everything off: studio lights and car lamps. */
  setDark(): void;
  /** Final lit state, exact base values. Kills the intro if it is running. */
  setLit(): void;
  /** Plays the lights-on sequence; `onDone` runs once when it has finished. */
  playIntro(onDone: () => void): void;
  /** Headlight / taillight flash above base, settling back. */
  pulse(): void;
  /** Stops a running pulse and returns the lamps to base. */
  cancelPulse(): void;
  /** Hold-to-rev flare, 0..1: lamps glow above base. Cheap to call every frame; allocation-free. */
  setFlare(amount: number): void;
  dispose(): void;
}

const HEAD_PULSE = 0.35;
const TAIL_PULSE = 0.15;
const HEAD_FLARE = 0.45;
const TAIL_FLARE = 0.3;

// Sound cues for the audio module (CONTRACT rev 3, item 4).
function cueLightSnap(): void {
  bus.emit('fx:cue', { name: 'lightSnap' });
}
function cueLampsOn(): void {
  bus.emit('fx:cue', { name: 'lampsOn' });
}

function materialsOf(mesh: THREE.Mesh): THREE.Material[] {
  return Array.isArray(mesh.material) ? mesh.material : [mesh.material];
}

function collectLamps(meshes: THREE.Mesh[]): Lamp[] {
  const out: Lamp[] = [];
  for (const mesh of meshes) {
    const stored: unknown = mesh.userData.baseEmissive;
    const base = typeof stored === 'number' ? stored : 2;
    for (const m of materialsOf(mesh)) {
      const mat = m as THREE.MeshStandardMaterial;
      if (typeof mat.emissiveIntensity === 'number') out.push({ mat, base });
    }
  }
  return out;
}

/**
 * Owns the on/off state of the studio lights and the car's lamps:
 * the intro sequence and the headlight pulse both go through here.
 */
export function createLighting(ctx: SceneContext, car: CarHandle): Lighting {
  const lights = ctx.lights;
  // One tween target per studio light, 0 = off, 1 = baseIntensity.
  const levels: { v: number }[] = lights.map(() => ({ v: 1 }));
  const heads = collectLamps(car.headlights);
  const tails = collectLamps(car.taillights);
  /** level: 0 = off, 1 = base. pulse: extra on top, 0..1. */
  const lamp = { level: 1, pulse: 0 };
  let flare = 0;

  let introTl: gsap.core.Timeline | null = null;
  let pulseTl: gsap.core.Timeline | null = null;

  // Intensity only: the scene derives panels, environment, shadows and floor from it.
  function applyLights(): void {
    for (let i = 0; i < lights.length; i++) {
      lights[i].light.intensity = lights[i].baseIntensity * levels[i].v;
    }
  }

  function applyLamps(): void {
    const h = lamp.level * (1 + lamp.pulse * HEAD_PULSE + flare * HEAD_FLARE);
    const t = lamp.level * (1 + lamp.pulse * TAIL_PULSE + flare * TAIL_FLARE);
    for (let i = 0; i < heads.length; i++) heads[i].mat.emissiveIntensity = heads[i].base * h;
    for (let i = 0; i < tails.length; i++) tails[i].mat.emissiveIntensity = tails[i].base * t;
  }

  function applyAll(): void {
    applyLights();
    applyLamps();
  }

  function setAll(v: number): void {
    for (let i = 0; i < levels.length; i++) levels[i].v = v;
    lamp.level = v;
    applyAll();
  }

  function killIntro(): void {
    if (introTl) {
      introTl.kill();
      introTl = null;
    }
  }

  function cancelPulse(): void {
    if (pulseTl) {
      pulseTl.kill();
      pulseTl = null;
    }
    lamp.pulse = 0;
    applyLamps();
  }

  return {
    setDark() {
      killIntro();
      lamp.pulse = 0;
      setAll(0);
    },

    setLit() {
      killIntro();
      setAll(1);
    },

    playIntro(onDone) {
      killIntro();
      lamp.pulse = 0;
      setAll(0);

      const n = lights.length;
      const hold = 0.3; // a beat of black first
      const flicker = 0.5;
      const stagger = n > 1 ? Math.min(0.4, 1.1 / (n - 1)) : 0;
      const tl = gsap.timeline({
        paused: true,
        onUpdate: applyAll,
        onComplete: () => {
          introTl = null;
          setAll(1);
          onDone();
        },
      });

      // Fluorescent strike: two false starts, then it catches and warms up to full.
      for (let i = 0; i < n; i++) {
        const t = hold + i * stagger;
        const j = ((i * 7) % 5) * 0.008; // small deterministic variation per tube
        const lv = levels[i];
        tl.call(cueLightSnap, undefined, t)
          .set(lv, { v: 0.55, immediateRender: false }, t)
          .set(lv, { v: 0.0, immediateRender: false }, t + 0.05 + j)
          .set(lv, { v: 0.8, immediateRender: false }, t + 0.12 + j)
          .set(lv, { v: 0.12, immediateRender: false }, t + 0.17 + j * 2)
          .set(lv, { v: 0.88, immediateRender: false }, t + 0.26 + j * 2)
          .to(lv, { v: 1, duration: flicker - 0.3, ease: 'power1.out' }, t + 0.3);
      }

      const lampsAt = hold + Math.max(0, n - 1) * stagger + (n > 0 ? flicker : 0) + 0.1;
      tl.call(cueLampsOn, undefined, lampsAt);
      tl.to(lamp, { level: 1, duration: 0.7, ease: 'power2.inOut' }, lampsAt);

      introTl = tl;
      tl.play(0);
    },

    pulse() {
      if (introTl) return;
      if (pulseTl) pulseTl.kill();
      pulseTl = gsap
        .timeline({ onUpdate: applyLamps })
        .to(lamp, { pulse: 1, duration: 0.12, ease: 'power2.out' })
        .to(lamp, { pulse: 0, duration: 0.9, ease: 'power2.out' });
    },

    cancelPulse,

    setFlare(amount) {
      const a = amount < 0 ? 0 : amount > 1 ? 1 : amount;
      const d = a - flare;
      if (d < 0.002 && d > -0.002 && !(a === 0 && flare !== 0)) return;
      flare = a;
      // While a timeline runs it applies the lamps itself each tick.
      if (!introTl) applyLamps();
    },

    dispose() {
      killIntro();
      if (pulseTl) pulseTl.kill();
      pulseTl = null;
      gsap.killTweensOf(lamp);
      for (let i = 0; i < levels.length; i++) gsap.killTweensOf(levels[i]);
      // Leave the scene lit rather than stuck half-way through a flicker.
      lamp.pulse = 0;
      flare = 0;
      setAll(1);
    },
  };
}
