import { SOUND_KEYS, type AudioHandle, type SoundEntry, type SoundKey, type SoundManifest } from '../types';
import { bus } from '../shared/bus';
import { onFrame } from '../shared/ticker';
import { scrollState } from '../shared/scroll';
import { revState } from '../shared/rev';
import { createEngine, type Engine } from './engine';
import {
  SYNTH_IGNITION_SECONDS,
  makeNoiseBuffer,
  makeVoice,
  synthHum,
  synthIgnition,
  synthLampsOn,
  synthSnap,
  synthTick,
  synthWhoosh,
  type Voice,
} from './synth';

const MANIFEST_URL = '/audio/sounds.json';
/** About -12 dB. */
const MASTER = 0.25;
const FADE_ON = 0.35;
const FADE_OFF = 0.25;
/** Level of the hum against everything else: it should sit under the room, not in front of it. */
const HUM_LEVEL = 0.05;
const WHOOSH_GAP = 0.5;
/** A one-shot rev-up file is fired when rpm climbs through this, at most once per cooldown. */
const REV_SHOT_AT = 0.6;
const REV_SHOT_COOLDOWN = 4;
/** Shortest gap between two presses of the rev control that each get their own rev-up. */
const REV_SHOT_GAP = 0.5;
const REV_SHOT_LEVEL = 0.7;

type Ctor = typeof AudioContext;

function contextCtor(): Ctor | undefined {
  const w = window as unknown as { AudioContext?: Ctor; webkitAudioContext?: Ctor };
  return w.AudioContext ?? w.webkitAudioContext;
}

function isEntry(v: unknown): v is SoundEntry {
  if (typeof v !== 'object' || v === null) return false;
  const src = (v as { src?: unknown }).src;
  // Same-origin files under /audio/ only.
  return typeof src === 'string' && src.startsWith('/audio/') && !src.includes('..');
}

/** Reads the manifest. A missing file (404, or the dev server's index.html) is an empty manifest. */
async function loadManifest(): Promise<SoundManifest> {
  const manifest: SoundManifest = {};
  try {
    const res = await fetch(MANIFEST_URL);
    if (!res.ok) return manifest;
    const data: unknown = JSON.parse(await res.text());
    if (typeof data !== 'object' || data === null) return manifest;
    for (const key of SOUND_KEYS) {
      const entry = (data as Record<string, unknown>)[key];
      if (isEntry(entry)) manifest[key] = entry;
    }
  } catch {
    /* not JSON, offline, blocked: every key falls back to its synth */
  }
  return manifest;
}

async function loadBuffer(ctx: AudioContext, src: string): Promise<AudioBuffer | undefined> {
  try {
    const res = await fetch(src);
    if (!res.ok) return undefined;
    // The dev server answers unknown paths with index.html.
    if ((res.headers.get('content-type') ?? '').includes('text/html')) return undefined;
    return await ctx.decodeAudioData(await res.arrayBuffer());
  } catch {
    return undefined;
  }
}

/**
 * Sound for the reveal. Web Audio only. Nothing is created, resumed or downloaded until sound is
 * switched on (bus `audio:toggle { on: true }`, emitted inside a click handler). Every key has a
 * synthesised stand-in, so the module works with any subset of the real files, including none.
 */
export function initAudio(): AudioHandle {
  let enabled = false;
  let disposed = false;
  let ctx: AudioContext | null = null;
  let master: GainNode | null = null;
  let noise: AudioBuffer | null = null;
  let loadStarted = false;
  let suspendTimer: ReturnType<typeof setTimeout> | undefined;

  const buffers: Partial<Record<SoundKey, AudioBuffer>> = {};
  let manifest: SoundManifest = {};

  // Where the page is in its sequence. Tracked even while silent, so switching sound on
  // mid-session starts in the right state.
  let loaderHidden = false;
  let introDone = false;

  let hum: Voice | null = null;
  let engine: Engine | null = null;
  let rpm = 0;
  /** Extra rpm that decays: the flare when the engine catches. */
  let blip = 0;
  /** Context time at which the engine catches after an ignition; 0 = none pending. */
  let catchAt = 0;
  let lastWhoosh = -10;
  let lastRevShot = -10;
  let revArmed = true;
  let wasHeld = false;
  let revShot: AudioBufferSourceNode | null = null;
  let revShotGain: GainNode | null = null;

  function gainOf(key: SoundKey): number {
    const g = manifest[key]?.gain;
    return typeof g === 'number' && g >= 0 && g <= 4 ? g : 1;
  }

  function running(): boolean {
    return enabled && !disposed && ctx !== null && master !== null;
  }

  /** Plays a decoded file once. Returns false when there is no file for the key. */
  function playFile(key: SoundKey, level: number): boolean {
    const buffer = buffers[key];
    if (!ctx || !master || !buffer) return false;
    const t = ctx.currentTime;
    const g = ctx.createGain();
    // 5 ms in and out: no clicks even if the file starts or ends off zero.
    const end = t + buffer.duration;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(level * gainOf(key), t + 0.005);
    g.gain.setValueAtTime(level * gainOf(key), Math.max(t + 0.006, end - 0.02));
    g.gain.linearRampToValueAtTime(0, end);
    g.connect(master);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(g);
    src.onended = () => g.disconnect();
    src.start(t);
    return true;
  }

  function play(key: 'lightSnap' | 'lampsOn' | 'whoosh' | 'uiTick', level = 1): void {
    if (!running() || !ctx || !master || !noise) return;
    try {
      if (playFile(key, level)) return;
      if (key === 'lightSnap') synthSnap(ctx, master, noise, level * 0.8);
      else if (key === 'lampsOn') synthLampsOn(ctx, master, noise, level * 0.8);
      else if (key === 'whoosh') synthWhoosh(ctx, master, noise, level);
      else synthTick(ctx, master, level);
    } catch {
      /* a sound that fails to start is just silence */
    }
  }

  function whoosh(): void {
    if (!running() || !ctx || !introDone) return;
    // section:enter and the sweep cue arrive together: one whoosh for both.
    if (ctx.currentTime - lastWhoosh < WHOOSH_GAP) return;
    lastWhoosh = ctx.currentTime;
    play('whoosh');
  }

  function startHum(): void {
    if (!ctx || !master || hum) return;
    const buffer = buffers.studioHum;
    if (buffer) {
      const out = ctx.createGain();
      out.gain.value = 0;
      out.connect(master);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      src.connect(out);
      src.start();
      hum = makeVoice(ctx, out, [src]);
      out.gain.setValueAtTime(0, ctx.currentTime);
      out.gain.linearRampToValueAtTime(0.6 * gainOf('studioHum'), ctx.currentTime + 1.2);
    } else {
      hum = synthHum(ctx, master, HUM_LEVEL);
      hum.out.gain.setValueAtTime(0, ctx.currentTime);
      hum.out.gain.linearRampToValueAtTime(1, ctx.currentTime + 1.2);
    }
  }

  /** `withIgnition`: play the starter first and let the engine catch after it. */
  function startEngine(withIgnition: boolean): void {
    if (!ctx || !master || !noise || engine) return;
    let delay = 0;
    if (withIgnition) {
      const file = buffers.ignition;
      if (file && playFile('ignition', 1)) {
        // The file holds starter + catch; bring the loop in under its tail.
        // The supplied clip fades out over its last 0.8 s; overlap the loop with that.
        delay = Math.min(Math.max(file.duration - 0.8, 0.2), 3);
      } else {
        synthIgnition(ctx, master, noise, 0.8);
        delay = SYNTH_IGNITION_SECONDS;
      }
    }
    const fadeAt = ctx.currentTime + delay;
    catchAt = withIgnition ? fadeAt : 0;
    rpm = 0;
    blip = 0;
    engine = createEngine(
      ctx,
      master,
      noise,
      {
        idle: buffers.engineIdle,
        idleGain: gainOf('engineIdle'),
        revLoop: manifest.engineRev?.loop ? buffers.engineRev : undefined,
        revGain: gainOf('engineRev'),
      },
      fadeAt,
    );
  }

  /** Brings the looping sounds in line with where the page is. Idempotent. */
  function syncLoops(): void {
    if (!running()) return;
    try {
      if (loaderHidden) startHum();
      if (introDone) startEngine(false);
    } catch {
      /* stay silent */
    }
  }

  /** Files have arrived: swap any synthesised loop that now has a real file. */
  function adoptFiles(): void {
    if (disposed || !ctx) return;
    if (hum && buffers.studioHum) {
      hum.stop(0.6);
      hum = null;
    }
    if (engine && (buffers.engineIdle || (manifest.engineRev?.loop && buffers.engineRev))) {
      engine.stop(0.4);
      engine = null;
    }
    syncLoops();
  }

  async function loadFiles(context: AudioContext): Promise<void> {
    const found = await loadManifest();
    if (disposed) return;
    const keys = SOUND_KEYS.filter((k) => found[k]);
    const decoded = await Promise.all(keys.map((k) => loadBuffer(context, (found[k] as SoundEntry).src)));
    if (disposed) return;
    manifest = found;
    let any = false;
    keys.forEach((k, i) => {
      const buffer = decoded[i];
      if (buffer) {
        buffers[k] = buffer;
        any = true;
      }
    });
    if (any) adoptFiles();
  }

  function fadeMaster(to: number, seconds: number): void {
    if (!ctx || !master) return;
    const now = ctx.currentTime;
    master.gain.cancelScheduledValues(now);
    master.gain.setValueAtTime(master.gain.value, now);
    master.gain.linearRampToValueAtTime(to, now + seconds);
  }

  function setEnabled(on: boolean): void {
    if (disposed || on === enabled) return;
    if (suspendTimer !== undefined) clearTimeout(suspendTimer);
    suspendTimer = undefined;

    if (!on) {
      enabled = false;
      fadeMaster(0, FADE_OFF);
      // Suspend once the fade has finished, unless sound came back on meanwhile.
      suspendTimer = setTimeout(() => {
        suspendTimer = undefined;
        if (!enabled && ctx && ctx.state === 'running') void ctx.suspend().catch(() => undefined);
      }, (FADE_OFF + 0.08) * 1000);
      return;
    }

    try {
      // First time: create the context here, inside the user's click.
      if (!ctx) {
        const AC = contextCtor();
        if (!AC) return; // no Web Audio: stay silent
        ctx = new AC();
        master = ctx.createGain();
        master.gain.value = 0;
        master.connect(ctx.destination);
        noise = makeNoiseBuffer(ctx);
      }
      enabled = true;
      if (!document.hidden) void ctx.resume().catch(() => undefined);
      fadeMaster(MASTER, FADE_ON);
      if (!loadStarted) {
        loadStarted = true;
        void loadFiles(ctx);
      }
      syncLoops();
    } catch {
      enabled = false;
    }
  }

  const offToggle = bus.on('audio:toggle', (p) => setEnabled(p.on));

  const offLoader = bus.on('loader:hidden', () => {
    loaderHidden = true;
    syncLoops();
  });

  const offIntro = bus.on('intro:done', () => {
    if (introDone) return;
    introDone = true;
    loaderHidden = true; // fx's failsafe can finish the intro without loader:hidden
    if (!running()) return;
    try {
      startHum();
      startEngine(true);
    } catch {
      /* stay silent */
    }
  });

  const offCue = bus.on('fx:cue', (p) => {
    if (p.name === 'lightSnap') play('lightSnap');
    else if (p.name === 'lampsOn') play('lampsOn');
    else if (p.name === 'sweep') whoosh();
    // 'pulse' lands with section:enter's whoosh; it has no sound of its own.
  });

  const offSection = bus.on('section:enter', whoosh);
  const offPaint = bus.on('paint:change', () => {
    if (introDone) play('uiTick');
  });

  /** Starts the one-shot rev-up over the idle. Kept so a release can cut it short. */
  function startRevShot(): void {
    const buffer = buffers.engineRev;
    if (!ctx || !master || !buffer || manifest.engineRev?.loop) return;
    try {
      stopRevShot(0.15);
      const t = ctx.currentTime;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(REV_SHOT_LEVEL * gainOf('engineRev'), t + 0.08);
      g.connect(master);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(g);
      src.onended = () => {
        g.disconnect();
        if (revShot === src) {
          revShot = null;
          revShotGain = null;
        }
      };
      src.start(t);
      revShot = src;
      revShotGain = g;
      lastRevShot = t;
    } catch {
      /* silence */
    }
  }

  function stopRevShot(fade: number): void {
    if (!ctx || !revShot || !revShotGain) return;
    const t = ctx.currentTime;
    try {
      revShotGain.gain.cancelScheduledValues(t);
      revShotGain.gain.setValueAtTime(revShotGain.gain.value, t);
      revShotGain.gain.linearRampToValueAtTime(0, t + fade);
      revShot.stop(t + fade + 0.05);
    } catch {
      /* already stopped */
    }
    revShot = null;
    revShotGain = null;
  }

  const offFrame = onFrame((dt) => {
    if (!enabled || !engine || !ctx) return;
    const now = ctx.currentTime;
    if (catchAt > 0 && now >= catchAt) {
      catchAt = 0;
      blip = 0.5;
    }
    let scroll = scrollState.velocity;
    if (scroll < 0) scroll = -scroll;
    if (scroll > 1) scroll = 1;
    let rev = revState.amount;
    if (rev < 0) rev = 0;
    if (rev > 1) rev = 1;
    const byRev = rev > scroll;
    const target = byRev ? rev : scroll;
    // Inertia: revs climb quickly and fall away slowly. The rev control is a throttle, so it
    // answers much more sharply than scrolling does.
    const rate = target > rpm ? (byRev ? 14 : 5) : revState.held || byRev ? 5 : 1.5;
    rpm += (target - rpm) * (1 - Math.exp(-dt * rate));
    blip *= Math.exp(-dt * 2.2);
    if (blip < 0.001) blip = 0;
    let out = rpm + blip;
    if (out > 1) out = 1;
    engine.setRpm(out);

    // The one-shot rev-up is layered over the idle on a press of the rev control and when
    // scrolling gets fast. These are edges, not per-frame work.
    const held = revState.held;
    if (held && !wasHeld && now - lastRevShot > REV_SHOT_GAP) startRevShot();
    else if (!held && wasHeld) stopRevShot(0.45);
    wasHeld = held;
    if (scroll < REV_SHOT_AT - 0.15) revArmed = true;
    else if (revArmed && !held && scroll > REV_SHOT_AT && now - lastRevShot > REV_SHOT_COOLDOWN) {
      revArmed = false;
      startRevShot();
    }
  });

  const onVisibility = (): void => {
    if (!ctx || disposed) return;
    if (document.hidden) {
      if (ctx.state === 'running') void ctx.suspend().catch(() => undefined);
    } else if (enabled) {
      void ctx.resume().catch(() => undefined);
    }
  };
  document.addEventListener('visibilitychange', onVisibility);

  return {
    setEnabled,
    get enabled() {
      return enabled;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      enabled = false;
      if (suspendTimer !== undefined) clearTimeout(suspendTimer);
      offToggle();
      offLoader();
      offIntro();
      offCue();
      offSection();
      offPaint();
      offFrame();
      document.removeEventListener('visibilitychange', onVisibility);
      try {
        stopRevShot(0);
        hum?.stop(0);
        engine?.stop(0);
        master?.disconnect();
      } catch {
        /* already gone */
      }
      hum = null;
      engine = null;
      master = null;
      noise = null;
      for (const key of SOUND_KEYS) delete buffers[key];
      if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => undefined);
      ctx = null;
    },
  };
}
