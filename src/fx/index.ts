import type { CarHandle, FxHandle, FxSwitches, SceneContext } from '../types';
import { bus } from '../shared/bus';
import { onFrame } from '../shared/ticker';
import { reducedMotion } from '../shared/env';
import { revState } from '../shared/rev';
import { createLighting } from './lighting';
import { createSweep, type Sweep } from './sweep';
import { createSpeedLines, type SpeedLines } from './speedLines';
import { createDust, type Dust } from './dust';
import { createRipple } from './ripple';

/** How long after `load:done` fx waits for `loader:hidden` before finishing the intro itself. */
const FAILSAFE_MS = 15000;

/**
 * The effects layer. Each effect sits behind a switch in `FxSwitches`; switching one off hides
 * its objects and skips its per-frame work, switching it on again resumes it.
 *
 * Objects for the three mesh-based effects (sweep, speed lines, dust) are built the first time
 * the effect is on, so an effect that starts off (reduced motion) costs nothing.
 */
export function initFx(ctx: SceneContext, car: CarHandle): FxHandle {
  const motion = !reducedMotion;
  const switches: FxSwitches = {
    intro: motion,
    lightSweep: motion,
    speedLines: motion,
    floorRipple: motion,
    dust: motion,
    headlightPulse: motion,
  };

  const lighting = createLighting(ctx, car);
  const ripple = createRipple(ctx.floorUniforms);
  ripple.setEnabled(switches.floorRipple);
  let sweep: Sweep | null = null;
  let speedLines: SpeedLines | null = null;
  let dust: Dust | null = null;

  function ensureSweep(): void {
    if (!sweep) sweep = createSweep(ctx.scene, car);
  }
  function ensureSpeedLines(): void {
    if (!speedLines) speedLines = createSpeedLines(ctx.scene);
  }
  function ensureDust(): void {
    if (!dust) dust = createDust(ctx);
  }
  if (switches.lightSweep) ensureSweep();
  if (switches.speedLines) ensureSpeedLines();
  if (switches.dust) ensureDust();

  /** The loader has gone and the intro (if any) may run / has run. */
  let loaderHidden = false;
  let introDone = false;
  let disposed = false;

  // Dark before the first frame we take part in: no lit flash behind the fading loader.
  lighting.setDark();

  function finishIntro(): void {
    if (introDone || disposed) return;
    introDone = true;
    lighting.setLit();
    bus.emit('intro:done');
    if (switches.lightSweep && sweep) sweep.trigger();
  }

  // Failsafe (CONTRACT rev 2 item 10, 15 s since rev 4 item 6): if the loader never reports hidden, light up anyway.
  let failsafe: ReturnType<typeof setTimeout> | undefined;
  function clearFailsafe(): void {
    if (failsafe !== undefined) clearTimeout(failsafe);
    failsafe = undefined;
  }
  const offLoadDone = bus.on('load:done', () => {
    if (loaderHidden || disposed) return;
    clearFailsafe();
    failsafe = setTimeout(() => {
      failsafe = undefined;
      if (loaderHidden || disposed) return;
      loaderHidden = true;
      finishIntro();
    }, FAILSAFE_MS);
  });

  const offLoader = bus.on('loader:hidden', () => {
    if (loaderHidden) return;
    loaderHidden = true;
    clearFailsafe();
    if (switches.intro && !reducedMotion) lighting.playIntro(finishIntro);
    else finishIntro();
  });

  const offSection = bus.on('section:enter', () => {
    if (!introDone) return;
    if (switches.lightSweep && sweep) sweep.trigger();
    if (switches.floorRipple) ripple.pulse(0, 0);
    if (switches.headlightPulse) {
      lighting.pulse();
      bus.emit('fx:cue', { name: 'pulse' });
    }
  });

  const offFrame = onFrame((dt, elapsed) => {
    if (switches.dust && dust) dust.update(elapsed);
    if (!introDone) return;
    if (switches.lightSweep && sweep) sweep.update(dt);
    if (switches.speedLines && speedLines) speedLines.update(dt);
    if (switches.floorRipple) ripple.update(dt);
    // Hold-to-rev: lamps flare with the revs (same switch as the lamp pulse).
    if (switches.headlightPulse) lighting.setFlare(revState.amount);
  });

  return {
    switches,

    set(name, on) {
      if (disposed || switches[name] === on) return;
      switches[name] = on;
      switch (name) {
        case 'intro':
          // Switched off mid-sequence: jump straight to the lit state.
          if (!on && loaderHidden && !introDone) finishIntro();
          break;
        case 'lightSweep':
          if (on) ensureSweep();
          sweep?.setEnabled(on);
          break;
        case 'speedLines':
          if (on) ensureSpeedLines();
          speedLines?.setEnabled(on);
          break;
        case 'floorRipple':
          ripple.setEnabled(on);
          break;
        case 'dust':
          if (on) ensureDust();
          dust?.setEnabled(on);
          break;
        case 'headlightPulse':
          if (!on) {
            lighting.cancelPulse();
            lighting.setFlare(0);
          }
          break;
      }
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      clearFailsafe();
      offLoadDone();
      offLoader();
      offSection();
      offFrame();
      sweep?.dispose();
      speedLines?.dispose();
      dust?.dispose();
      ripple.dispose();
      lighting.dispose();
      sweep = speedLines = dust = null;
    },
  };
}
