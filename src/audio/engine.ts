import { makeVoice, type Voice } from './synth';

/**
 * The engine sound: two layers ("idle" and "rev") crossfaded by rpm (0..1).
 * Each layer is either a looping file or a synthesised stand-in, in any combination.
 */
export interface Engine {
  /** Call every frame with the smoothed rpm, 0 = idle, 1 = flat out. Allocation-free. */
  setRpm(rpm: number): void;
  stop(fade?: number): void;
}

interface Layer {
  voice: Voice;
  /** Retune the layer. `tc` is the smoothing time constant in seconds. */
  tune(rpm: number, now: number, tc: number): void;
}

export interface EngineSources {
  idle?: AudioBuffer;
  idleGain: number;
  /** Only used as a layer when it is a loop; a one-shot rev-up is played by the caller instead. */
  revLoop?: AudioBuffer;
  revGain: number;
}

const TC = 0.06;
const IDLE_RATE = 1.25;
const IDLE_RATE_SPAN = 1.35;
/** Engine level at idle, as a fraction of its level at full revs. */
const IDLE_LEVEL = 0.45;

function bufferLayer(
  ctx: BaseAudioContext,
  dest: AudioNode,
  buffer: AudioBuffer,
  level: number,
  rateAtIdle: number,
  rateSpan: number,
): Layer {
  const out = ctx.createGain();
  out.gain.value = 0;
  out.connect(dest);
  const trim = ctx.createGain();
  trim.gain.value = level;
  trim.connect(out);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.loop = true;
  src.playbackRate.value = rateAtIdle;
  src.connect(trim);
  src.start();
  const rate = src.playbackRate;
  return {
    voice: makeVoice(ctx, out, [src]),
    tune(rpm, now, tc) {
      rate.setTargetAtTime(rateAtIdle + rpm * rateSpan, now, tc);
    },
  };
}

/**
 * Stand-in flat-six: two detuned saws and a sub an octave down, through a lowpass that opens
 * with rpm, with a lumpy tremolo whose rate is tied to rpm, plus a little exhaust noise.
 */
function synthLayer(
  ctx: BaseAudioContext,
  dest: AudioNode,
  noise: AudioBuffer,
  level: number,
  baseHz: number,
  hzSpan: number,
  cutoff: number,
  cutoffSpan: number,
): Layer {
  const out = ctx.createGain();
  out.gain.value = 0;
  out.connect(dest);
  const trim = ctx.createGain();
  trim.gain.value = level;
  trim.connect(out);

  const trem = ctx.createGain();
  trem.gain.value = 0.72;
  trem.connect(trim);
  const lfo = ctx.createOscillator();
  lfo.type = 'sine';
  lfo.frequency.value = 7;
  const lfoDepth = ctx.createGain();
  lfoDepth.gain.value = 0.28;
  lfo.connect(lfoDepth).connect(trem.gain);

  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = cutoff;
  lp.Q.value = 1.4;
  lp.connect(trem);

  const a = ctx.createOscillator();
  a.type = 'sawtooth';
  a.frequency.value = baseHz;
  const b = ctx.createOscillator();
  b.type = 'sawtooth';
  b.frequency.value = baseHz;
  b.detune.value = 14;
  const sub = ctx.createOscillator();
  sub.type = 'sawtooth';
  sub.frequency.value = baseHz / 2;
  const subGain = ctx.createGain();
  subGain.gain.value = 0.7;
  const oscGain = ctx.createGain();
  oscGain.gain.value = 0.5;
  a.connect(oscGain);
  b.connect(oscGain);
  sub.connect(subGain).connect(lp);
  oscGain.connect(lp);

  const n = ctx.createBufferSource();
  n.buffer = noise;
  n.loop = true;
  const nbp = ctx.createBiquadFilter();
  nbp.type = 'bandpass';
  nbp.frequency.value = cutoff * 1.5;
  nbp.Q.value = 0.8;
  const ng = ctx.createGain();
  ng.gain.value = 0.06;
  n.connect(nbp).connect(ng).connect(trem);

  a.start();
  b.start();
  sub.start();
  lfo.start();
  n.start();

  const fa = a.frequency;
  const fb = b.frequency;
  const fs = sub.frequency;
  const fc = lp.frequency;
  const fl = lfo.frequency;
  const fn = nbp.frequency;
  return {
    voice: makeVoice(ctx, out, [a, b, sub, lfo, n]),
    tune(rpm, now, tc) {
      const hz = baseHz + rpm * hzSpan;
      const cut = cutoff + rpm * cutoffSpan;
      fa.setTargetAtTime(hz, now, tc);
      fb.setTargetAtTime(hz, now, tc);
      fs.setTargetAtTime(hz * 0.5, now, tc);
      fc.setTargetAtTime(cut, now, tc);
      fn.setTargetAtTime(cut * 1.5, now, tc);
      // Idle lopes at about 7 Hz; the lumps blur together as the revs rise.
      fl.setTargetAtTime(7 + rpm * 16, now, tc);
    },
  };
}

/**
 * Builds the engine, silent, connected to `dest`. `fadeAt` (context time) is when it starts
 * fading in, so an ignition sound can play first.
 */
export function createEngine(
  ctx: BaseAudioContext,
  dest: AudioNode,
  noise: AudioBuffer,
  sources: EngineSources,
  fadeAt: number,
): Engine {
  // fade: one scheduled fade-in. level: follows rpm every frame. Kept apart so they never fight.
  const fade = ctx.createGain();
  fade.gain.setValueAtTime(0, ctx.currentTime);
  fade.gain.setValueAtTime(0, fadeAt);
  fade.gain.linearRampToValueAtTime(1, fadeAt + 0.45);
  fade.connect(dest);
  const level = ctx.createGain();
  level.gain.value = IDLE_LEVEL;
  level.connect(fade);

  // A flat-six fires three times per revolution: about 45 Hz at a 900 rpm idle.
  // With a real idle loop the revs are carried mainly by its playbackRate. The supplied idle is
  // a flat-four firing at about 40 Hz: 1.25x puts it near a flat-six idle, 2.6x near the top.
  const idle = sources.idle
    ? bufferLayer(ctx, level, sources.idle, sources.idleGain, IDLE_RATE, IDLE_RATE_SPAN)
    : synthLayer(ctx, level, noise, 0.34, 45, 62, 240, 900);
  // Rev layer: a real loop if there is one; a synth only next to a synth idle. A real idle with
  // no rev loop stands alone (a synth layered on a recording sounds like two different cars).
  const rev: Layer | null = sources.revLoop
    ? bufferLayer(ctx, level, sources.revLoop, sources.revGain, 0.82, 0.4)
    : sources.idle
      ? null
      : synthLayer(ctx, level, noise, 0.3, 88, 96, 700, 2200);
  idle.voice.out.gain.value = 1;

  const idleMix = idle.voice.out.gain;
  const revMix = rev ? rev.voice.out.gain : null;
  const levelGain = level.gain;
  let last = -1;
  let stopped = false;

  return {
    setRpm(rpm) {
      if (stopped) return;
      // Skip the AudioParam calls while nothing is changing.
      const d = rpm - last;
      if (d < 0.002 && d > -0.002) return;
      last = rpm;
      const now = ctx.currentTime;
      // Crossfade to the rev layer over the upper half of the range.
      let x = (rpm - 0.4) / 0.5;
      x = x < 0 ? 0 : x > 1 ? 1 : x;
      x = x * x * (3 - 2 * x);
      idle.tune(rpm, now, TC);
      if (rev && revMix) {
        rev.tune(rpm, now, TC);
        idleMix.setTargetAtTime(1 - x * 0.85, now, TC);
        revMix.setTargetAtTime(x, now, TC);
      }
      levelGain.setTargetAtTime(IDLE_LEVEL + rpm * (1 - IDLE_LEVEL), now, TC);
    },
    stop(fadeOut = 0.25) {
      if (stopped) return;
      stopped = true;
      const now = ctx.currentTime;
      fade.gain.cancelScheduledValues(now);
      fade.gain.setValueAtTime(fade.gain.value, now);
      fade.gain.linearRampToValueAtTime(0, now + fadeOut);
      idle.voice.stop(fadeOut);
      rev?.voice.stop(fadeOut);
      setTimeout(() => {
        level.disconnect();
        fade.disconnect();
      }, (fadeOut + 0.3) * 1000);
    },
  };
}
