import './styles.css';
import gsap from 'gsap';
import credits from '../../CREDITS.md?raw';
import type { CarHandle, OverlayHandle } from '../types';
import { bus } from '../shared/bus';
import { reducedMotion } from '../shared/env';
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
/** If no frames arrive after `load:done` (ticker not running), finish the loader anyway. */
const LOADER_FAILSAFE_MS = 2_500;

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

function buildDialTicks(group: SVGGElement): void {
  for (let k = 0; k <= 16; k++) {
    const major = k % 2 === 0;
    const a = ((DIAL_MIN + k * 15) * Math.PI) / 180;
    const sin = Math.sin(a);
    const cos = Math.cos(a);
    const r0 = major ? 72 : 77;
    const line = document.createElementNS(SVG_NS, 'line');
    line.setAttribute('x1', (100 + r0 * sin).toFixed(2));
    line.setAttribute('y1', (100 - r0 * cos).toFixed(2));
    line.setAttribute('x2', (100 + 84 * sin).toFixed(2));
    line.setAttribute('y2', (100 - 84 * cos).toFixed(2));
    if (k >= 14) line.setAttribute('class', 'is-red');
    group.appendChild(line);
    if (major) {
      const t = document.createElementNS(SVG_NS, 'text');
      t.setAttribute('x', (100 + 60 * sin).toFixed(2));
      t.setAttribute('y', (100 - 60 * cos).toFixed(2));
      if (k >= 14) t.setAttribute('class', 'is-red');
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
  const loader = document.querySelector<HTMLElement>('#loader');
  const pctEl = loader?.querySelector<HTMLElement>('[data-loader-pct]') ?? null;
  const needle = loader?.querySelector<SVGGElement>('.dial__needle') ?? null;
  const ticks = loader?.querySelector<SVGGElement>('.dial__ticks') ?? null;
  if (ticks) buildDialTicks(ticks);

  let loadTarget = 0;
  let loadShown = 0;
  let loadDone = false;
  let loaderFinished = false;
  let shownPct = -1;
  let loaderTimer = 0;
  let loaderTween: gsap.core.Tween | null = null;
  let offLoaderFrame: (() => void) | null = null;

  const renderLoader = (): void => {
    const pct = Math.round(loadShown * 100);
    if (pct !== shownPct) {
      shownPct = pct;
      if (pctEl) pctEl.textContent = String(pct);
    }
    if (needle) needle.style.transform = `rotate(${(DIAL_MIN + DIAL_SWEEP * loadShown).toFixed(2)}deg)`;
  };

  const afterLoader = (): void => {
    loaderTween = null;
    loader?.remove();
    if (disposed) return;
    bus.emit('loader:hidden');
    if (!introDone) introTimer = window.setTimeout(onIntroDone, INTRO_FAILSAFE_MS);
  };

  const finishLoader = (): void => {
    if (loaderFinished) return;
    loaderFinished = true;
    window.clearTimeout(loaderTimer);
    offLoaderFrame?.();
    offLoaderFrame = null;
    loadShown = 1;
    renderLoader();
    if (!loader) {
      afterLoader();
      return;
    }
    loader.classList.add('is-done');
    loaderTween = gsap.to(loader, {
      autoAlpha: 0,
      duration: reducedMotion ? 0.3 : 0.9,
      delay: reducedMotion ? 0.1 : 0.45,
      ease: 'power2.inOut',
      onComplete: afterLoader,
    });
  };

  const loaderFrame = (dt: number): void => {
    const gap = loadTarget - loadShown;
    if (gap > 0) {
      // Exponential ease plus a small floor speed, so the number never jumps and always arrives.
      const step = gap * (1 - Math.exp(-dt * 5)) + dt * 0.08;
      loadShown = step >= gap ? loadTarget : loadShown + step;
      renderLoader();
    }
    if (loadDone && loadShown >= 1) finishLoader();
  };
  renderLoader();
  offLoaderFrame = onFrame(loaderFrame);

  cleanups.push(
    bus.on('load:progress', ({ ratio }) => {
      // Hold a little back until `load:done`, so 100 always means "everything is ready".
      const r = clamp01(Number.isFinite(ratio) ? ratio : 0) * (loadDone ? 1 : 0.96);
      if (r > loadTarget) loadTarget = r;
    }),
    bus.on('load:done', () => {
      loadDone = true;
      loadTarget = 1;
      if (!loaderFinished) loaderTimer = window.setTimeout(finishLoader, LOADER_FAILSAFE_MS);
    }),
  );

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
  if (swatchWrap) {
    listen(swatchWrap, 'click', (e) => {
      const btn = (e.target as Element).closest('button[data-color]');
      const swatch = swatches.find((s) => s.el === btn);
      if (!swatch) return;
      markSwatch(swatch);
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
    const note = document.createElement('p');
    note.className = 'credits__note';
    note.textContent =
      'An independent study, not affiliated with or endorsed by any manufacturer. Figures are illustrative.';
    inner.appendChild(note);
    creditsEl.appendChild(inner);
  }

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

  const frame = (dt: number): void => {
    frameSeen = true;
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
      window.clearTimeout(loaderTimer);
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
    },
  };
}
