/**
 * Synthesised stand-ins for every sound key, built from oscillators and noise.
 * Used whenever the real file for a key is missing or failed to decode.
 * Nothing here runs per frame; each call builds a small graph that frees itself when it ends.
 */

/** A running, stoppable sound with its own output gain. */
export interface Voice {
  out: GainNode;
  /** Fade out over `fade` seconds, then stop and disconnect. Safe to call twice. */
  stop(fade?: number): void;
}

export function makeNoiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * 2);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
  return buffer;
}

/** Wraps sources + an output gain into a Voice that cleans up after itself. */
export function makeVoice(ctx: BaseAudioContext, out: GainNode, sources: AudioScheduledSourceNode[]): Voice {
  let stopped = false;
  return {
    out,
    stop(fade = 0.15) {
      if (stopped) return;
      stopped = true;
      const now = ctx.currentTime;
      try {
        out.gain.cancelScheduledValues(now);
        out.gain.setValueAtTime(out.gain.value, now);
        out.gain.linearRampToValueAtTime(0, now + fade);
        for (const s of sources) s.stop(now + fade + 0.05);
      } catch {
        /* already stopped */
      }
      const last = sources[sources.length - 1];
      if (last) last.onended = () => out.disconnect();
      else out.disconnect();
    },
  };
}

/** One-shot envelope: silent, up to `peak` in `attack`, exponential fall to silence by `end`. */
function envelope(g: AudioParam, t: number, peak: number, attack: number, end: number): void {
  g.setValueAtTime(0.0001, t);
  g.linearRampToValueAtTime(peak, t + attack);
  g.exponentialRampToValueAtTime(0.0001, t + end);
}

function noiseSource(ctx: BaseAudioContext, noise: AudioBuffer, t: number, dur: number): AudioBufferSourceNode {
  const src = ctx.createBufferSource();
  src.buffer = noise;
  src.loop = true;
  // Random start so repeated hits do not sound identical.
  src.start(t, Math.random() * (noise.duration - 0.1));
  src.stop(t + dur);
  return src;
}

/** Disconnects `tail` when `src` ends, so finished one-shots leave nothing connected. */
function autoRelease(src: AudioScheduledSourceNode, tail: AudioNode): void {
  src.onended = () => tail.disconnect();
}

/** Studio light / breaker: a bright filtered noise burst plus a low thump. */
export function synthSnap(ctx: BaseAudioContext, dest: AudioNode, noise: AudioBuffer, level: number): void {
  const t = ctx.currentTime + 0.005;
  const out = ctx.createGain();
  out.gain.value = level;
  out.connect(dest);

  const n = noiseSource(ctx, noise, t, 0.14);
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 1700 + Math.random() * 500;
  bp.Q.value = 1.1;
  const ng = ctx.createGain();
  envelope(ng.gain, t, 0.7, 0.002, 0.11);
  n.connect(bp).connect(ng).connect(out);

  const o = ctx.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(120, t);
  o.frequency.exponentialRampToValueAtTime(42, t + 0.14);
  const og = ctx.createGain();
  envelope(og.gain, t, 0.8, 0.004, 0.2);
  o.connect(og).connect(out);
  o.start(t);
  o.stop(t + 0.22);
  autoRelease(o, out);
}

/** Headlamps coming on: a soft relay click and a short warm swell. */
export function synthLampsOn(ctx: BaseAudioContext, dest: AudioNode, noise: AudioBuffer, level: number): void {
  const t = ctx.currentTime + 0.005;
  const out = ctx.createGain();
  out.gain.value = level;
  out.connect(dest);

  const n = noiseSource(ctx, noise, t, 0.05);
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 2500;
  const ng = ctx.createGain();
  envelope(ng.gain, t, 0.35, 0.001, 0.04);
  n.connect(hp).connect(ng).connect(out);

  const o = ctx.createOscillator();
  o.type = 'triangle';
  o.frequency.setValueAtTime(196, t);
  o.frequency.linearRampToValueAtTime(247, t + 0.5);
  const og = ctx.createGain();
  envelope(og.gain, t, 0.3, 0.18, 0.7);
  o.connect(og).connect(out);
  o.start(t);
  o.stop(t + 0.72);
  autoRelease(o, out);
}

/** Air moving past: band-passed noise swept up and back down. */
export function synthWhoosh(ctx: BaseAudioContext, dest: AudioNode, noise: AudioBuffer, level: number): void {
  const t = ctx.currentTime + 0.005;
  const dur = 1.1;
  const out = ctx.createGain();
  out.connect(dest);
  out.gain.setValueAtTime(0.0001, t);
  out.gain.linearRampToValueAtTime(level * 0.55, t + dur * 0.4);
  out.gain.exponentialRampToValueAtTime(0.0001, t + dur);

  const n = noiseSource(ctx, noise, t, dur + 0.05);
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.Q.value = 1.3;
  bp.frequency.setValueAtTime(260, t);
  bp.frequency.exponentialRampToValueAtTime(2200, t + dur * 0.45);
  bp.frequency.exponentialRampToValueAtTime(420, t + dur);
  n.connect(bp).connect(out);
  autoRelease(n, out);
}

/** UI tick: a very short high blip. */
export function synthTick(ctx: BaseAudioContext, dest: AudioNode, level: number): void {
  const t = ctx.currentTime + 0.005;
  const out = ctx.createGain();
  out.connect(dest);
  envelope(out.gain, t, level * 0.35, 0.002, 0.05);
  const o = ctx.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(1900, t);
  o.frequency.exponentialRampToValueAtTime(1300, t + 0.05);
  o.connect(out);
  o.start(t);
  o.stop(t + 0.07);
  autoRelease(o, out);
}

/** Length of the synthesised starter, so the engine knows when to "catch". */
export const SYNTH_IGNITION_SECONDS = 0.6;

/** Starter motor: a low saw chopped at cranking rate. The catch itself is the engine fading in. */
export function synthIgnition(ctx: BaseAudioContext, dest: AudioNode, noise: AudioBuffer, level: number): void {
  const t = ctx.currentTime + 0.005;
  const dur = SYNTH_IGNITION_SECONDS;
  const out = ctx.createGain();
  out.connect(dest);
  out.gain.setValueAtTime(0.0001, t);
  out.gain.linearRampToValueAtTime(level * 0.5, t + 0.04);
  out.gain.setValueAtTime(level * 0.5, t + dur - 0.1);
  out.gain.linearRampToValueAtTime(0.0001, t + dur + 0.1);

  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 1100;
  const chop = ctx.createGain();
  chop.gain.value = 0.55;
  const lfo = ctx.createOscillator();
  lfo.type = 'square';
  lfo.frequency.setValueAtTime(11, t);
  lfo.frequency.linearRampToValueAtTime(16, t + dur);
  const lfoDepth = ctx.createGain();
  lfoDepth.gain.value = 0.45;
  lfo.connect(lfoDepth).connect(chop.gain);

  const o = ctx.createOscillator();
  o.type = 'sawtooth';
  o.frequency.setValueAtTime(84, t);
  o.frequency.linearRampToValueAtTime(112, t + dur);
  const n = noiseSource(ctx, noise, t, dur + 0.12);
  const ng = ctx.createGain();
  ng.gain.value = 0.12;
  o.connect(lp);
  n.connect(ng).connect(lp);
  lp.connect(chop).connect(out);
  o.start(t);
  lfo.start(t);
  o.stop(t + dur + 0.12);
  lfo.stop(t + dur + 0.12);
  autoRelease(o, out);
}

/** Room / ballast hum: mains fundamental and its harmonics, very quiet. */
export function synthHum(ctx: BaseAudioContext, dest: AudioNode, level: number): Voice {
  const out = ctx.createGain();
  out.gain.value = 0;
  out.connect(dest);
  const mix = ctx.createGain();
  mix.gain.value = level;
  mix.connect(out);
  const sources: OscillatorNode[] = [];
  // 50 Hz is inaudible on laptop speakers, so the upper harmonics carry it there.
  const partials: [number, number][] = [
    [50, 0.5],
    [100, 0.34],
    [150, 0.08],
    [200, 0.05],
  ];
  for (const [freq, gain] of partials) {
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.value = gain;
    o.connect(g).connect(mix);
    o.start();
    sources.push(o);
  }
  return makeVoice(ctx, out, sources);
}
