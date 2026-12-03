import './styles.css';
import gsap from 'gsap';
import credits from '../../CREDITS.md?raw';
import type { CarHandle, OverlayHandle } from '../types';
import { bus } from '../shared/bus';
import { reducedMotion } from '../shared/env';
import { revState } from '../shared/rev';
import { scrollState } from '../shared/scroll';
import { onFrame } from '../shared/ticker';
import { renderMarkdown } from './markdown';

/**
 * Switches. Flip one to false to turn that piece of the overlay off.
 * (Reduced motion already disables letter stagger, counters and the custom cursor.)
 */
const SWITCHES = {
  customCursor: true,
  splitText: true,
  counters: true,
  navDots: true,
  progressBar: true,
};

/** If fx never reports `intro:done`, unlock anyway after this long so the page is never stuck. */
const INTRO_FAILSAFE_MS = 10_000;
/** If no frame at all arrives for this long after `load:done` (ticker not running), finish the loader anyway. */
const LOADER_FAILSAFE_MS = 2_500;

// Loader sweep. Speed and acceleration limits give an eased 0-100 sweep of 1 / MAX_SPEED + MAX_SPEED / ACCEL
// = 1.87 + 0.56 = 2.4 s at the very fastest, however coarse `load:progress` is.
const LOADER_MAX_SPEED = 0.535; // of the full sweep, per second
const LOADER_ACCEL = 0.95; // per second squared
const LOADER_MAX_DT = 1 / 30; // a stalled frame advances the sweep by at most this much time (under 2 % per frame)
const LOADER_PRE_DONE_SCALE = 0.9; // before `load:done`, a real ratio of 1 is shown as 90
const LOADER_CREEP_AHEAD = 0.05; // while real progress stalls, creep towards (never past) this far above it
const LOADER_CREEP_RATE = 0.3; // fraction of the remaining creep distance covered per second
const LOADER_HOLD_S = 0.3; // rest on 100 before fading
const LOADER_FADE_S = 0.55;
const NEEDLE_STIFFNESS = 40;
const NEEDLE_DAMPING = 5.5;
const NEEDLE_MAX = 1.035; // the needle may swing this far past the last tick

// Hold-to-rev (CONTRACT Revision 4). amount(t) = UP_TARGET * (1 - e^(-UP_K t)) reaches 1 after about 2.2 s;
// on release it decays towards -DOWN_UNDER and crosses 0 after about 1.2 s.
const REV_UP_TARGET = 1.08;
const REV_UP_K = 1.18;
const REV_DOWN_UNDER = 0.05;
const REV_DOWN_K = 2.54;
const REV_LIMITER_DEPTH = 0.04; // how far the limiter cuts the revs at redline
const REV_LIMITER_HZ = 9;
const REV_IDLE_RPM = 900;
const REV_MAX_RPM = 6800;
const REV_DIAL_RPM = 7000; // rpm at the last tick of the dial
const REV_MAX_DT = 1 / 30;
const REV_NEEDLE_STIFFNESS = 180;
const REV_NEEDLE_DAMPING = 16;
const FINALE = 5;

const SVG_NS = 'http://www.w3.org/2000/svg';
const DIAL_MIN = -120;
const DIAL_SWEEP = 240;

interface Counter {
  el: HTMLElement;
  to: number;
  decimals: number;
  value: number;
  shown: string;
  tween: gsap.core.Tween | null;
}

interface Shot {
  el: HTMLElement;
  copy: HTMLElement | null;
  counters: Counter[];
  countersPlayed: boolean;
  revealed: boolean;
}

interface Swatch {
  el: HTMLButtonElement;
  hex: string;
  value: number;
  name: string;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Wraps every character in a span (grouped per word so lines break between words). */
function splitText(el: HTMLElement): string {
  const original = el.textContent ?? '';
  const text = original.replace(/\s+/g, ' ').trim();
  el.setAttribute('aria-label', text);
  el.textContent = '';
  const words = text.split(' ');
  let i = 0;
  words.forEach((w, wi) => {
    const word = document.createElement('span');
    word.className = 'word';
    word.setAttribute('aria-hidden', 'true');
    for (const ch of Array.from(w)) {
      const c = document.createElement('span');
      c.className = 'char';
      c.style.setProperty('--i', String(i++));
      c.textContent = ch;
      word.appendChild(c);
    }
    el.appendChild(word);
    if (wi < words.length - 1) el.appendChild(document.createTextNode(' '));
  });
  return original;
}

/** Ticks and numerals for a 240-degree dial: `steps` half-units, a numeral on every second one, red from `redFrom`. */
function buildDialTicks(group: SVGGElement, steps: number, redFrom: number): void {
  for (let k = 0; k <= steps; k++) {
    const major = k % 2 === 0;
    const a = ((DIAL_MIN + (k * DIAL_SWEEP) / steps) * Math.PI) / 180;
    const sin = Math.sin(a);
    const cos = Math.cos(a);
    const r0 = major ? 72 : 77;
    const line = document.createElementNS(SVG_NS, 'line');
    line.setAttribute('x1', (100 + r0 * sin).toFixed(2));
    line.setAttribute('y1', (100 - r0 * cos).toFixed(2));
    line.setAttribute('x2', (100 + 84 * sin).toFixed(2));
    line.setAttribute('y2', (100 - 84 * cos).toFixed(2));
    if (k >= redFrom) line.setAttribute('class', 'is-red');
    group.appendChild(line);
    if (major) {
      const t = document.createElementNS(SVG_NS, 'text');
      t.setAttribute('x', (100 + 60 * sin).toFixed(2));
      t.setAttribute('y', (100 - 60 * cos).toFixed(2));
      if (k >= redFrom) t.setAttribute('class', 'is-red');
      t.textContent = String(k / 2);
      group.appendChild(t);
    }
  }
}

export function initOverlay(): OverlayHandle {
  const root = document.documentElement;
  const cleanups: Array<() => void> = [];
  let disposed = false;

  const listen = <T extends EventTarget>(
    target: T,
    type: string,
    fn: (e: Event) => void,
    opts?: AddEventListenerOptions,
  ): void => {
    target.addEventListener(type, fn, opts);
    cleanups.push(() => target.removeEventListener(type, fn, opts));
  };

  // ---------------------------------------------------------------- page state
  const prevScrollRestoration: ScrollRestoration | null = 'scrollRestoration' in history ? history.scrollRestoration : null;
  if (prevScrollRestoration !== null) history.scrollRestoration = 'manual';
  window.scrollTo(0, 0);
  root.classList.add('is-locked');
  root.classList.toggle('is-reduced', reducedMotion);

  let introDone = false;
  let introTimer = 0;

  // `overflow: hidden` alone does not always stop touch scrolling on iOS Safari; this does.
  const blockTouch = (e: Event): void => {
    if (!introDone && e.cancelable) e.preventDefault();
  };
  window.addEventListener('touchmove', blockTouch, { passive: false });
  let touchBlocked = true;
  const releaseTouch = (): void => {
    if (!touchBlocked) return;
    touchBlocked = false;
    window.removeEventListener('touchmove', blockTouch);
  };
  cleanups.push(releaseTouch);

  // ---------------------------------------------------------------- sections
  const shots: Shot[] = [];
  const splitRestores: Array<() => void> = [];
  const sectionEls = document.querySelectorAll<HTMLElement>('#scroll-root > section.shot');
  sectionEls.forEach((el) => {
    const counters: Counter[] = [];
    el.querySelectorAll<HTMLElement>('[data-count]').forEach((n) => {
      const to = Number(n.dataset.count);
      if (!Number.isFinite(to)) return;
      const decimals = Number(n.dataset.decimals) || 0;
      counters.push({ el: n, to, decimals, value: to, shown: n.textContent ?? '', tween: null });
    });
    shots.push({
      el,
      copy: el.querySelector<HTMLElement>('.shot__copy'),
      counters,
      countersPlayed: false,
      revealed: false,
    });
  });

  if (SWITCHES.splitText) {
    document.querySelectorAll<HTMLElement>('[data-split]').forEach((el) => {
      const original = splitText(el);
      splitRestores.push(() => {
        el.textContent = original;
        el.removeAttribute('aria-label');
      });
    });
    root.classList.add('has-split');
  }

  const animateCounters = SWITCHES.counters && !reducedMotion;
  const renderCounter = (c: Counter): void => {
    const s = c.value.toFixed(c.decimals);
    if (s !== c.shown) {
      c.shown = s;
      c.el.textContent = s;
    }
  };
  if (animateCounters) {
    for (const shot of shots) {
      for (const c of shot.counters) {
        c.value = 0;
        renderCounter(c);
      }
    }
  }
  const playCounters = (shot: Shot): void => {
    if (shot.countersPlayed) return;
    shot.countersPlayed = true;
    if (!animateCounters) return;
    shot.counters.forEach((c, n) => {
      c.tween = gsap.to(c, {
        value: c.to,
        duration: 1.8,
        delay: 0.35 + n * 0.12,
        ease: 'power3.out',
        onUpdate: () => renderCounter(c),
        onComplete: () => {
          c.value = c.to;
          renderCounter(c);
          c.tween = null;
        },
      });
    });
  };

  // ---------------------------------------------------------------- nav dots
  const dotsNav = document.querySelector<HTMLElement>('.dots');
  const dots = dotsNav ? Array.from(dotsNav.querySelectorAll<HTMLButtonElement>('[data-goto]')) : [];
  let current = 0;
  let busSeen = false;
  const setCurrent = (index: number): void => {
    if (index === current) return;
    current = index;
    dots.forEach((d, i) => {
      if (i === index) d.setAttribute('aria-current', 'true');
      else d.removeAttribute('aria-current');
    });
  };
  if (dotsNav) {
    if (!SWITCHES.navDots) dotsNav.hidden = true;
    listen(dotsNav, 'click', (e) => {
      const btn = (e.target as Element).closest<HTMLElement>('[data-goto]');
      if (!btn || !introDone) return;
      bus.emit('nav:goto', { index: Number(btn.dataset.goto) });
    });
  }

  // ---------------------------------------------------------------- reveal
  const reveal = (index: number): void => {
    const shot = shots[index];
    if (!shot || shot.revealed) return;
    if (index === 0 && !introDone) return; // hero copy waits for the intro
    shot.revealed = true;
    shot.el.classList.add('is-in');
    playCounters(shot);
  };
  const conceal = (index: number): void => {
    const shot = shots[index];
    if (!shot || !shot.revealed) return;
    shot.revealed = false;
    shot.el.classList.remove('is-in');
  };
  const copyOnScreen = (shot: Shot): boolean => {
    const r = (shot.copy ?? shot.el).getBoundingClientRect();
    return r.bottom > 0 && r.top < window.innerHeight;
  };

  // Fallback trigger (and the only one that conceals): what is really on screen.
  const copyIndex = new Map<Element, number>();
  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const index = copyIndex.get(entry.target);
        if (index === undefined) continue;
        if (!entry.isIntersecting) conceal(index);
        else if (entry.intersectionRatio >= 0.35) {
          reveal(index);
          if (!busSeen) setCurrent(index);
        }
      }
    },
    { threshold: [0, 0.35] },
  );
  shots.forEach((shot, i) => {
    const target = shot.copy ?? shot.el;
    copyIndex.set(target, i);
    io.observe(target);
  });
  cleanups.push(() => io.disconnect());

  cleanups.push(
    bus.on('section:enter', ({ index }) => {
      busSeen = true;
      setCurrent(index);
      const shot = shots[index];
      if (shot && copyOnScreen(shot)) reveal(index);
    }),
  );

  // ---------------------------------------------------------------- intro gate
  const onIntroDone = (): void => {
    if (introDone || disposed) return;
    introDone = true;
    window.clearTimeout(introTimer);
    releaseTouch();
    root.classList.remove('is-locked');
    root.classList.add('is-ready');
    if (shots[0] && copyOnScreen(shots[0])) reveal(0);
  };
  cleanups.push(bus.on('intro:done', onIntroDone));

  // ---------------------------------------------------------------- loader
  // `load:progress` is coarse (a local model arrives in one or two chunks), so the display never shows it
  // directly. One value, `loadPos`, chases the real ratio under a speed and acceleration limit; the number
  // and the needle are both drawn from it (the needle through a light spring, for a little overshoot).
  const loader = document.querySelector<HTMLElement>('#loader');
  const pctEl = loader?.querySelector<HTMLElement>('[data-loader-pct]') ?? null;
  const needle = loader?.querySelector<SVGGElement>('.dial__needle') ?? null;
  const ticks = loader?.querySelector<SVGGElement>('.dial__ticks') ?? null;
  if (ticks) buildDialTicks(ticks, 16, 14);

  let loadReal = 0; // last real ratio from the bus, 0..1
  let loadDone = false;
  let loadPos = 0; // displayed progress, 0..1
  let loadVel = 0; // its speed, per second
  let needlePos = 0; // needle position, 0..1 (may overshoot slightly)
  let needleVel = 0;
  let holdLeft = LOADER_HOLD_S;
  let loaderFinished = false;
  let shownPct = -1;
  let shownDeg = NaN;
  let lastLoaderFrameAt = performance.now();
  let loaderWatchdog = 0;
  let loaderTween: gsap.core.Tween | null = null;
  let offLoaderFrame: (() => void) | null = null;

  const renderLoader = (): void => {
    // 100 is shown only once the sweep has really arrived, which can only happen after `load:done`.
    const pct = loadPos >= 1 ? 100 : Math.min(99, Math.floor(loadPos * 100));
    if (pct !== shownPct) {
      shownPct = pct;
      if (pctEl) pctEl.textContent = String(pct);
    }
    const deg = Math.round((DIAL_MIN + DIAL_SWEEP * needlePos) * 20) / 20;
    if (deg !== shownDeg) {
      shownDeg = deg;
      if (needle) needle.style.transform = `rotate(${deg}deg)`;
    }
  };

  const afterLoader = (): void => {
    loaderTween = null;
    offLoaderFrame?.();
    offLoaderFrame = null;
    window.clearInterval(loaderWatchdog);
    loader?.remove();
    if (disposed) return;
    bus.emit('loader:hidden');
    if (!introDone) introTimer = window.setTimeout(onIntroDone, INTRO_FAILSAFE_MS);
  };

  /** Starts the fade. The frame callback keeps running during it so the needle can finish settling. */
  const finishLoader = (): void => {
    if (loaderFinished) return;
    loaderFinished = true;
    loadPos = 1;
    renderLoader();
    if (!loader) {
      afterLoader();
      return;
    }
    loader.classList.add('is-done');
    loaderTween = gsap.to(loader, {
      autoAlpha: 0,
      duration: reducedMotion ? 0.3 : LOADER_FADE_S,
      ease: 'power2.inOut',
      onComplete: afterLoader,
    });
  };

  const loaderFrame = (frameDt: number): void => {
    lastLoaderFrameAt = performance.now();
    // A long frame (model parse, shader compile) must not turn into a visible jump: cap the time step.
    const dt = frameDt > LOADER_MAX_DT ? LOADER_MAX_DT : frameDt;

    if (loadPos < 1) {
      // Until `load:done` the goal stops short of the end, and past it the value only creeps towards a cap
      // just above the real ratio, so a stalled download still looks alive but never overtakes the truth.
      const goal = loadDone ? 1 : loadReal * LOADER_PRE_DONE_SCALE;
      const dist = goal - loadPos;
      // Fastest speed from which we can still brake to a stop exactly at the goal (ease-out).
      let want = dist > 0 ? Math.sqrt(2 * LOADER_ACCEL * dist) : 0;
      if (want > LOADER_MAX_SPEED) want = LOADER_MAX_SPEED;
      if (!loadDone) {
        const creep = (goal + LOADER_CREEP_AHEAD - loadPos) * LOADER_CREEP_RATE;
        if (creep > want) want = creep;
      }
      // Speed up no faster than the acceleration limit (ease-in); slowing down follows the braking curve.
      if (want > loadVel) {
        loadVel += LOADER_ACCEL * dt;
        if (loadVel > want) loadVel = want;
      } else {
        loadVel = want;
      }
      loadPos += loadVel * dt;
      if (loadDone && 1 - loadPos < 0.0005) {
        loadPos = 1;
        loadVel = 0;
      } else if (loadPos > 0.999) {
        loadPos = 0.999; // unreachable before `load:done`, kept as a guard
      }
    }

    if (reducedMotion) {
      needlePos = loadPos;
    } else {
      // Spring towards loadPos with velocity feed-forward: no lag at steady speed, a small overshoot on arrival.
      needleVel += (NEEDLE_STIFFNESS * (loadPos - needlePos) + NEEDLE_DAMPING * (loadVel - needleVel)) * dt;
      needlePos += needleVel * dt;
      if (needlePos > NEEDLE_MAX) {
        needlePos = NEEDLE_MAX;
        needleVel = 0;
      }
    }
    renderLoader();

    if (loadPos >= 1 && !loaderFinished) {
      holdLeft -= dt;
      if (holdLeft <= 0) finishLoader();
    }
  };
  renderLoader();
  offLoaderFrame = onFrame(loaderFrame);

  // Last resort only: if the frame loop is not running at all after `load:done`, do not leave the page stuck.
  loaderWatchdog = window.setInterval(() => {
    if (!loadDone || loaderFinished || document.hidden) return;
    if (performance.now() - lastLoaderFrameAt > LOADER_FAILSAFE_MS) finishLoader();
  }, 500);

  cleanups.push(
    bus.on('load:progress', ({ ratio }) => {
      const r = clamp01(Number.isFinite(ratio) ? ratio : 0);
      if (r > loadReal) loadReal = r;
    }),
    bus.on('load:done', () => {
      loadDone = true;
      loadReal = 1;
      lastLoaderFrameAt = performance.now();
    }),
  );

  // ---------------------------------------------------------------- sound toggle
  // Sound is ON by default (user request). Browsers refuse to start audio before a user gesture, so the
  // toggle shows "on" from the start and `audio:toggle { on: true }` goes out, synchronously, inside the
  // first click / key press / tap anywhere on the page. Clicking the toggle itself first switches it off instead.
  const soundBtn = document.querySelector<HTMLButtonElement>('#sound-toggle');
  let soundOn = true;
  let soundArmed = true; // "on" is wanted but audio has not been told yet
  const ARM_EVENTS = ['pointerdown', 'pointerup', 'touchend', 'keydown', 'click'] as const;
  const disarmSound = (): void => {
    if (!soundArmed) return;
    soundArmed = false;
    for (const type of ARM_EVENTS) window.removeEventListener(type, onFirstGesture, true);
  };
  function onFirstGesture(e: Event): void {
    if (!soundArmed) return;
    // A touch `pointerdown` does not count as a user activation; wait for the matching `pointerup` / `touchend`.
    if (e.type === 'pointerdown' && (e as PointerEvent).pointerType !== 'mouse') return;
    if (e.type === 'keydown') {
      const key = (e as KeyboardEvent).key;
      if (key === 'Escape' || key === 'Tab' || key === 'Shift' || key === 'Control' || key === 'Alt' || key === 'Meta') return;
    }
    if (soundBtn && e.target instanceof Node && soundBtn.contains(e.target)) return; // the toggle decides for itself
    disarmSound();
    bus.emit('audio:toggle', { on: true });
  }
  if (soundBtn) {
    soundBtn.setAttribute('aria-pressed', 'true');
    for (const type of ARM_EVENTS) window.addEventListener(type, onFirstGesture, true);
    cleanups.push(disarmSound);
    listen(soundBtn, 'click', () => {
      disarmSound();
      soundOn = !soundOn;
      soundBtn.setAttribute('aria-pressed', soundOn ? 'true' : 'false');
      // Synchronous on purpose: audio must create / resume its AudioContext inside this user gesture.
      bus.emit('audio:toggle', { on: soundOn });
    });
    cleanups.push(() => soundBtn.setAttribute('aria-pressed', 'false'));
  }

  // ---------------------------------------------------------------- paint configurator
  const swatchWrap = document.querySelector<HTMLElement>('[data-swatches]');
  const paintName = document.querySelector<HTMLElement>('[data-paint-name]');
  const swatches: Swatch[] = [];
  swatchWrap?.querySelectorAll<HTMLButtonElement>('button[data-color]').forEach((el) => {
    const hex = el.dataset.color ?? '';
    if (!/^#[0-9a-f]{6}$/i.test(hex)) return;
    swatches.push({ el, hex, value: parseInt(hex.slice(1), 16), name: el.dataset.name ?? hex });
  });
  let car: CarHandle | null = null;
  let pendingPaint: string | null = null;

  const markSwatch = (active: Swatch): void => {
    for (const s of swatches) s.el.setAttribute('aria-pressed', s === active ? 'true' : 'false');
    if (paintName && paintName.textContent !== active.name) paintName.textContent = active.name;
  };
  // On touch there is no hover: show the colour name for a moment after a pick.
  const dock = document.querySelector<HTMLElement>('#paint-dock');
  let dockTimer = 0;
  const flashPaintName = (): void => {
    if (!dock) return;
    dock.classList.add('is-named');
    window.clearTimeout(dockTimer);
    dockTimer = window.setTimeout(() => dock.classList.remove('is-named'), 1600);
  };
  cleanups.push(() => {
    window.clearTimeout(dockTimer);
    dock?.classList.remove('is-named');
  });
  if (swatchWrap) {
    listen(swatchWrap, 'click', (e) => {
      const btn = (e.target as Element).closest('button[data-color]');
      const swatch = swatches.find((s) => s.el === btn);
      if (!swatch) return;
      markSwatch(swatch);
      flashPaintName();
      if (car) car.setPaint(swatch.hex);
      else pendingPaint = swatch.hex; // queued until bindCar()
    });
  }
  cleanups.push(
    bus.on('paint:change', ({ color }) => {
      const swatch = swatches.find((s) => s.value === color);
      if (swatch) markSwatch(swatch);
    }),
  );

  // ---------------------------------------------------------------- credits
  const creditsEl = document.querySelector<HTMLElement>('#credits');
  if (creditsEl) {
    creditsEl.textContent = '';
    const inner = document.createElement('div');
    inner.className = 'credits__inner';
    renderMarkdown(credits, inner);
    // Group each sub-heading with what follows it, so a heading never ends up alone at the foot of a column.
    let group: HTMLElement | null = null;
    for (const node of Array.from(inner.children)) {
      if (node.tagName === 'H3') {
        group = document.createElement('section');
        group.className = 'credits__group';
        inner.insertBefore(group, node);
      }
      if (group) group.appendChild(node);
    }
    const note = document.createElement('p');
    note.className = 'credits__note';
    note.textContent =
      'An independent study, not affiliated with or endorsed by any manufacturer. Figures are illustrative.';
    inner.appendChild(note);
    creditsEl.appendChild(inner);
    // The fixed dock and nav dots step aside while the credits are on screen.
    const footerIo = new IntersectionObserver((entries) => {
      for (const entry of entries) root.classList.toggle('at-footer', entry.isIntersecting);
    });
    footerIo.observe(creditsEl);
    cleanups.push(() => {
      footerIo.disconnect();
      root.classList.remove('at-footer');
    });
  }

  // ---------------------------------------------------------------- hold-to-rev
  // Overlay is the only writer of revState. Everything below runs from the shared frame callback.
  const revBtn = document.querySelector<HTMLButtonElement>('#rev-control');
  const revWrap = revBtn?.closest<HTMLElement>('.rev') ?? null;
  const revNeedle = revBtn?.querySelector<SVGGElement>('[data-rev-needle]') ?? null;
  const revTicks = revBtn?.querySelector<SVGGElement>('[data-rev-ticks]') ?? null;
  const revRpmEl = revBtn?.querySelector<HTMLElement>('[data-rev-rpm]') ?? null;
  const revReadout = revBtn?.querySelector<HTMLElement>('[data-rev-readout]') ?? null;
  const revGlow = revBtn?.querySelector<HTMLElement>('.rev__glow') ?? null;
  const revPrompt = document.querySelector<HTMLElement>('[data-rev-prompt]');
  const revVignette = document.querySelector<HTMLElement>('[data-rev-vignette]');
  if (revTicks) buildDialTicks(revTicks, 14, 13);

  let revHeld = false;
  let revBase = 0; // the ramp, 0..1, before the limiter
  let revLimiter = 0; // 0..1, how hard the limiter is cutting in
  let revNeedlePos = REV_IDLE_RPM / REV_DIAL_RPM;
  let revNeedleVel = 0;
  let revShownRpm = -1;
  let revShownDeg = NaN;
  let revShownGlow = -1;
  let revShownVignette = -1;
  let revShownState = 0; // 0 idle, 1 climbing, 2 redline
  let revShaking = false;

  const setRevHeld = (on: boolean): void => {
    if (on && (!introDone || !shots[FINALE]?.revealed)) return; // only after the intro, only in the finale
    if (on === revHeld || !revBtn) return;
    revHeld = on;
    revState.held = on;
    revBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    revBtn.classList.toggle('is-held', on);
  };
  const revRelease = (): void => setRevHeld(false);
  const setRevState = (state: number): void => {
    if (state === revShownState) return;
    revShownState = state;
    if (revPrompt) revPrompt.textContent = state === 2 ? 'Redline' : state === 1 ? 'Keep holding' : 'Hold to rev';
    revWrap?.classList.toggle('is-held', state > 0);
    revWrap?.classList.toggle('is-redline', state === 2);
  };

  if (revBtn) {
    listen(revBtn, 'pointerdown', (e) => {
      const pe = e as PointerEvent;
      if (pe.button !== 0) return;
      try {
        revBtn.setPointerCapture(pe.pointerId); // so a release anywhere still ends the hold
      } catch {
        /* capture is a nicety, not a requirement */
      }
      setRevHeld(true);
    });
    listen(revBtn, 'pointerup', revRelease);
    listen(revBtn, 'pointercancel', revRelease);
    listen(revBtn, 'lostpointercapture', revRelease);
    listen(revBtn, 'contextmenu', (e) => e.preventDefault()); // long-press menu on touch
    listen(revBtn, 'keydown', (e) => {
      const ke = e as KeyboardEvent;
      if (ke.key !== ' ' && ke.key !== 'Enter') return;
      ke.preventDefault(); // Space must not scroll the page
      if (!ke.repeat) setRevHeld(true);
    });
    listen(revBtn, 'keyup', (e) => {
      const ke = e as KeyboardEvent;
      if (ke.key === ' ' || ke.key === 'Enter') {
        ke.preventDefault();
        revRelease();
      }
    });
    listen(revBtn, 'blur', revRelease);
    listen(window, 'blur', revRelease);
    listen(document, 'visibilitychange', revRelease);
  }

  const revFrame = (frameDt: number, elapsed: number): void => {
    if (!revBtn) return;
    const shown = shots[FINALE]?.revealed === true;
    if (revHeld && !shown) setRevHeld(false); // scrolled away mid-hold
    if (!shown && !revHeld && revBase === 0 && revLimiter === 0) return; // nothing to draw
    const dt = frameDt > REV_MAX_DT ? REV_MAX_DT : frameDt;

    if (revHeld) {
      // An engine does not climb evenly: the rate surges and sags a little on the way up.
      const surge = reducedMotion ? 1 : 1 + 0.35 * Math.sin(elapsed * 13) + 0.2 * Math.sin(elapsed * 7.3);
      revBase += (REV_UP_TARGET - revBase) * REV_UP_K * surge * dt;
      if (revBase > 1) revBase = 1;
    } else if (revBase > 0) {
      revBase -= (revBase + REV_DOWN_UNDER) * REV_DOWN_K * dt;
      if (revBase < 0) revBase = 0;
    }
    // At the top the limiter cuts in and the revs bounce off it.
    const limiterGoal = revHeld && revBase >= 1 ? 1 : 0;
    revLimiter += (limiterGoal - revLimiter) * (dt * 10 > 1 ? 1 : dt * 10);
    if (limiterGoal === 0 && revLimiter < 0.002) revLimiter = 0;
    let amount = revBase;
    if (!reducedMotion) {
      amount -= revLimiter * REV_LIMITER_DEPTH * (0.5 + 0.5 * Math.sin(elapsed * 6.2832 * REV_LIMITER_HZ));
    }
    if (amount < 0) amount = 0;
    revState.amount = amount;

    setRevState(revLimiter > 0.5 ? 2 : revHeld ? 1 : 0);

    const rpm = REV_IDLE_RPM + amount * (REV_MAX_RPM - REV_IDLE_RPM);
    const rpmShown = Math.round(rpm / 20) * 20;
    if (rpmShown !== revShownRpm) {
      revShownRpm = rpmShown;
      if (revRpmEl) revRpmEl.textContent = String(rpmShown);
    }

    // Needle: a spring towards the rpm, with a faint lumpy idle when nothing is held.
    let needleGoal = rpm / REV_DIAL_RPM;
    if (reducedMotion) {
      revNeedlePos = needleGoal;
    } else {
      if (amount < 0.02) needleGoal += (18 * Math.sin(elapsed * 5.1) + 8 * Math.sin(elapsed * 12.7)) / REV_DIAL_RPM;
      revNeedleVel += (REV_NEEDLE_STIFFNESS * (needleGoal - revNeedlePos) - REV_NEEDLE_DAMPING * revNeedleVel) * dt;
      revNeedlePos += revNeedleVel * dt;
    }
    const deg = Math.round((DIAL_MIN + DIAL_SWEEP * revNeedlePos) * 10) / 10;
    if (deg !== revShownDeg) {
      revShownDeg = deg;
      if (revNeedle) revNeedle.style.transform = `rotate(${deg}deg)`;
    }

    const glow = Math.round(amount * 50) / 50;
    if (glow !== revShownGlow) {
      revShownGlow = glow;
      if (revGlow) revGlow.style.opacity = String(glow);
    }
    const vignette = Math.round(amount * amount * 50) / 50;
    if (vignette !== revShownVignette) {
      revShownVignette = vignette;
      if (revVignette) revVignette.style.opacity = String(vignette);
    }

    // Redline shakes the readout, subtly.
    if (revReadout && !reducedMotion) {
      if (revLimiter > 0.05) {
        revShaking = true;
        const x = (Math.sin(elapsed * 91) * 1.4 * revLimiter).toFixed(1);
        const y = (Math.sin(elapsed * 123 + 1) * 1.1 * revLimiter).toFixed(1);
        revReadout.style.transform = `translate3d(${x}px,${y}px,0)`;
      } else if (revShaking) {
        revShaking = false;
        revReadout.style.transform = '';
      }
    }
  };

  // ---------------------------------------------------------------- progress bar + cursor (one frame callback)
  const bar = SWITCHES.progressBar ? document.querySelector<HTMLElement>('[data-progress]') : null;
  const scrollRoot = document.querySelector<HTMLElement>('#scroll-root');
  let scrollTop = 0;
  let scrollMax = 0;
  let domProgress = 0;
  let barShown = -1;
  let frameSeen = false;

  const applyBar = (p: number): void => {
    const q = Math.round(p * 2000) / 2000;
    if (q === barShown || !bar) return;
    barShown = q;
    bar.style.transform = `scaleX(${q})`;
  };
  const readScroll = (): void => {
    domProgress = scrollMax > 0 ? clamp01((window.scrollY - scrollTop) / scrollMax) : 0;
    if (!frameSeen) applyBar(domProgress); // no ticker yet: drive the bar straight from the scroll event
  };
  const measure = (): void => {
    if (!scrollRoot) return;
    scrollTop = scrollRoot.offsetTop;
    scrollMax = scrollRoot.offsetHeight - window.innerHeight;
    readScroll();
  };
  if (bar && scrollRoot) {
    const ro = new ResizeObserver(measure);
    ro.observe(scrollRoot);
    cleanups.push(() => ro.disconnect());
    listen(window, 'resize', measure, { passive: true });
    listen(window, 'scroll', readScroll, { passive: true });
    measure();
  }

  const cursorEl = document.querySelector<HTMLElement>('.cursor');
  const cursorDot = cursorEl?.querySelector<HTMLElement>('[data-cursor-dot]') ?? null;
  const cursorRing = cursorEl?.querySelector<HTMLElement>('[data-cursor-ring]') ?? null;
  const cursorOn =
    SWITCHES.customCursor &&
    !reducedMotion &&
    !!cursorEl &&
    !!cursorDot &&
    !!cursorRing &&
    window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  let mx = -100;
  let my = -100;
  let dotX = -100;
  let dotY = -100;
  let ringX = -100;
  let ringY = -100;
  let cursorSeen = false;
  let cursorHot = false;
  let ringForce = false;

  // The native cursor is hidden (html.has-cursor) only while frames are really drawing the custom one.
  let cursorLive = false;
  let lastFrameAt = 0;
  const setCursorLive = (on: boolean): void => {
    if (on === cursorLive) return;
    cursorLive = on;
    root.classList.toggle('has-cursor', on);
  };
  if (cursorOn && cursorEl) {
    const watchdog = window.setInterval(() => {
      if (cursorLive && performance.now() - lastFrameAt > 400) setCursorLive(false);
    }, 400);
    cleanups.push(() => window.clearInterval(watchdog));
    listen(
      window,
      'pointermove',
      (e) => {
        const pe = e as PointerEvent;
        if (pe.pointerType !== 'mouse') return;
        mx = pe.clientX;
        my = pe.clientY;
        if (!cursorSeen) {
          cursorSeen = true;
          ringX = mx;
          ringY = my;
          dotX = dotY = NaN; // force the first write
          ringForce = true;
          cursorEl.classList.add('is-visible');
        }
      },
      { passive: true },
    );
    listen(
      document,
      'pointerover',
      (e) => {
        const t = e.target;
        const hot = t instanceof Element && !!t.closest('a, button, [role="button"]');
        if (hot !== cursorHot) {
          cursorHot = hot;
          cursorEl.classList.toggle('is-hot', hot);
        }
      },
      { passive: true },
    );
    listen(root, 'pointerleave', () => {
      cursorSeen = false;
      cursorEl.classList.remove('is-visible');
      setCursorLive(false);
    });
    listen(window, 'pointerdown', () => cursorEl.classList.add('is-down'), { passive: true });
    listen(window, 'pointerup', () => cursorEl.classList.remove('is-down'), { passive: true });
  }

  const frame = (dt: number, elapsed: number): void => {
    frameSeen = true;
    revFrame(dt, elapsed);
    if (bar) applyBar(scrollState.progress > 0 ? scrollState.progress : domProgress);
    if (!cursorOn || !cursorSeen) return;
    lastFrameAt = performance.now();
    if (!cursorLive) setCursorLive(true);
    if (mx !== dotX || my !== dotY) {
      dotX = mx;
      dotY = my;
      cursorDot!.style.transform = `translate3d(${mx}px,${my}px,0)`;
    }
    if (ringForce || ringX !== mx || ringY !== my) {
      ringForce = false;
      const k = 1 - Math.exp(-dt * 14);
      ringX += (mx - ringX) * k;
      ringY += (my - ringY) * k;
      if (Math.abs(mx - ringX) < 0.1 && Math.abs(my - ringY) < 0.1) {
        ringX = mx;
        ringY = my;
      }
      cursorRing!.style.transform = `translate3d(${ringX.toFixed(1)}px,${ringY.toFixed(1)}px,0)`;
    }
  };
  cleanups.push(onFrame(frame));

  // ---------------------------------------------------------------- handle
  return {
    bindCar(c: CarHandle): void {
      car = c;
      if (pendingPaint !== null) {
        c.setPaint(pendingPaint);
        pendingPaint = null;
      }
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      window.clearTimeout(introTimer);
      window.clearInterval(loaderWatchdog);
      offLoaderFrame?.();
      offLoaderFrame = null;
      loaderTween?.kill();
      loaderTween = null;
      for (const shot of shots) {
        for (const c of shot.counters) {
          c.tween?.kill();
          c.tween = null;
          c.value = c.to;
          renderCounter(c);
        }
        shot.el.classList.remove('is-in');
      }
      for (const fn of cleanups) fn();
      cleanups.length = 0;
      for (const fn of splitRestores) fn();
      splitRestores.length = 0;
      cursorEl?.classList.remove('is-visible', 'is-hot', 'is-down');
      root.classList.remove('is-locked', 'is-ready', 'is-reduced', 'has-cursor', 'has-split');
      cursorLive = false;
      if (prevScrollRestoration !== null) history.scrollRestoration = prevScrollRestoration;
      car = null;
      pendingPaint = null;
      revHeld = false;
      revState.amount = 0;
      revState.held = false;
      revBtn?.setAttribute('aria-pressed', 'false');
      revBtn?.classList.remove('is-held');
      revWrap?.classList.remove('is-held', 'is-redline');
      if (revVignette) revVignette.style.opacity = '';
    },
  };
}
