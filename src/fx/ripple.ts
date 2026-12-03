import type { FloorUniforms } from '../types';
import { scrollState } from '../shared/scroll';
import { revState } from '../shared/rev';

export interface Ripple {
  /** Fire a pulse centred on world (x, z). */
  pulse(x: number, z: number): void;
  update(dt: number): void;
  setEnabled(on: boolean): void;
  dispose(): void;
}

const PULSE_AMP = 0.4;
/** The floor reads well at 0.3-0.5; 1 is very strong. */
const MAX_AMP = 0.45;
const DECAY = 1.6; // per second
const ATTACK = 14; // per second
const SCROLL_AMP = 0.08;
/** At redline the floor shivers harder than scrolling ever makes it. */
const REV_AMP = 0.22;

/**
 * Drives the floor's three ripple uniforms and nothing else.
 * uRippleTime is a free-running clock: advanced every frame, never reset (CONTRACT rev 2, item 6).
 * The pulse's attack ramp uses its own local timer.
 */
export function createRipple(u: FloorUniforms): Ripple {
  let enabled = true;
  let energy = 0;
  let scrollAmp = 0;
  /** Seconds since the last pulse; drives the attack ramp only. */
  let sincePulse = 0;

  return {
    pulse(x, z) {
      if (!enabled) return;
      energy = 1;
      sincePulse = 0;
      u.uRippleOrigin.value.set(x, z);
    },

    update(dt) {
      if (!enabled) return;
      u.uRippleTime.value += dt;
      sincePulse += dt;
      energy *= Math.exp(-DECAY * dt);
      if (energy < 0.001) energy = 0;
      // Smooth the scroll contribution so it never steps.
      let target = Math.min(1, Math.abs(scrollState.velocity)) * SCROLL_AMP;
      const rev = Math.min(1, revState.amount) * REV_AMP;
      if (rev > target) target = rev;
      scrollAmp += (target - scrollAmp) * Math.min(1, dt * 6);
      const amp = energy * PULSE_AMP * (1 - Math.exp(-ATTACK * sincePulse)) + scrollAmp;
      u.uRippleAmp.value = amp > MAX_AMP ? MAX_AMP : amp;
    },

    setEnabled(on) {
      enabled = on;
      if (!on) {
        energy = 0;
        scrollAmp = 0;
        u.uRippleAmp.value = 0;
      }
    },

    dispose() {
      energy = 0;
      u.uRippleAmp.value = 0;
    },
  };
}
