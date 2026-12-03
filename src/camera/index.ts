import * as THREE from 'three';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { ScrollToPlugin } from 'gsap/ScrollToPlugin';
import { SHOTS } from '../types';
import type { CameraRig, CarHandle } from '../types';
import { bus } from '../shared/bus';
import { scrollState } from '../shared/scroll';
import { onFrame } from '../shared/ticker';
import { isMobile, reducedMotion } from '../shared/env';

gsap.registerPlugin(ScrollTrigger, ScrollToPlugin);

/* ------------------------------------------------------------------ switches & tuning */

/** Flip any of these to false to switch a layer off. */
const FEATURES = {
  /** Slow breathing sway on top of the timeline pose. */
  idleDrift: true,
  /** Damped mouse parallax (mouse pointers only). */
  parallax: true,
  /** Wheels roll with scroll velocity. */
  wheelSpin: true,
  /** Slow push-in on the hero pose while the loader/intro runs. */
  introPush: true,
  /** Constant slow orbit added to every shot so held beats never go fully static. */
  orbitCreep: true,
};

const DEG = Math.PI / 180;
const SHOT_COUNT = SHOTS.length;
const LAST = SHOT_COUNT - 1;

/** Half-length of the held beat around each shot, in shot units (1 unit = one section of scroll). */
const HOLD = 0.2;
/** Timeline runs past the last shot so a finale section taller than 100vh keeps pulling back. */
const TAIL = 0.5;
const TL_END = LAST + TAIL;

const SCRUB_SMOOTHING = 0.9; // seconds of catch-up
const ORBIT_CREEP = 5 * DEG; // radians per shot unit
const VELOCITY_NORM = 2800; // px/s that maps to |velocity| = 1
const VELOCITY_DAMP = 7; // 1/s
const WHEEL_MAX_SPIN = 16; // rad/s at |velocity| = 1
const WHEEL_INERTIA = 2.2; // 1/s, lower = heavier
const REF_ASPECT = 1.5; // poses are composed for a clear window of this aspect or wider
const MAX_FIT_SCALE = 2.2;
/** CONTRACT rev 2 item 8: wide landscape viewports keep copy in the left 38 %, car centred at 69 % of the width. */
const WIDE_MIN_WIDTH = 900;
const WIDE_CAR_REGION = 0.62; // fraction of the width the car owns
const WIDE_VIEW_SHIFT_X = -0.19; // view offset, fraction of width (0.5 -> 0.69)
/** Otherwise copy takes the bottom 40 % and the car is centred in the top 60 %. */
const NARROW_CAR_REGION = 0.6; // fraction of the height the car owns
const NARROW_VIEW_SHIFT_Y = 0.2; // view offset, fraction of height (0.5 -> 0.3)
/** A shot counts as entered once the smoothed camera is this far (in shot units) from the previous one. */
const SECTION_ARRIVE = 0.7;
const DRIFT_X = 0.012; // fraction of camera distance
const DRIFT_Y = 0.008;
const PARALLAX_X = 0.05;
const PARALLAX_Y = 0.03;
const PARALLAX_DAMP = 3; // 1/s
const MIN_CAMERA_Y = 0.12;

/* ------------------------------------------------------------------ pose model */

/**
 * Orbital pose: the camera sits on a sphere around a look-at target.
 * az = 0 looks at the car's nose from +Z; positive az swings towards +X (the car's left side).
 */
interface Pose {
  az: number;
  el: number;
  r: number;
  tx: number;
  ty: number;
  tz: number;
  fov: number;
  /** 0..1: how much of the narrow-viewport pull-back this shot takes. */
  fit: number;
}

function pose(azDeg: number, elDeg: number, r: number, tx: number, ty: number, tz: number, fov: number, fit: number): Pose {
  return { az: azDeg * DEG, el: elDeg * DEG, r, tx, ty, tz, fov, fit };
}

/** Start (a) and end (b) pose of each shot's held beat, derived from the car's bounding box. */
function buildPoses(car: CarHandle): { a: Pose[]; b: Pose[] } {
  car.root.updateWorldMatrix(true, true);
  // Measure the paint meshes only (CONTRACT rev 2 item 1): antenna and stray parts distort the root box.
  const box = new THREE.Box3().setFromObject(car.body);
  if (box.isEmpty()) box.setFromObject(car.root);
  const dims = new THREE.Vector3(1.85, 1.3, 4.5);
  const c = new THREE.Vector3(0, 0.65, 0);
  if (!box.isEmpty()) {
    box.getSize(dims);
    box.getCenter(c);
  }
  // Tyres rest on y = 0 by contract; the bodywork does not reach the floor, so height is taken to the roof.
  const floor = 0;
  const L = Math.max(dims.z, 0.5);
  const W = Math.max(dims.x, 0.2);
  const H = Math.max(box.isEmpty() ? dims.y : box.max.y, 0.2);

  // Front-left wheel (+X, the side the camera travels down). Fall back to a proportional guess.
  const wheel = new THREE.Vector3(c.x + W * 0.43, floor + H * 0.26, c.z + L * 0.3);
  let wheelDia = H * 0.5;
  const wBox = new THREE.Box3();
  const wCentre = new THREE.Vector3();
  for (let i = 0; i < 2 && i < car.wheels.length; i++) {
    wBox.setFromObject(car.wheels[i]);
    if (wBox.isEmpty()) continue;
    wBox.getCenter(wCentre);
    if (wCentre.x >= c.x) {
      wheel.copy(wCentre);
      wheelDia = Math.max(wBox.max.y - wBox.min.y, 0.2);
    }
  }

  const midY = floor + H * 0.45;
  const a: Pose[] = [
    pose(30, 8, L * 1.4, c.x, midY, c.z, 34, 1), // hero: 3/4 front
    pose(90, 4, L * 1.15, c.x, floor + H * 0.42, c.z - L * 0.18, 30, 1), // profile: dolly start, whole car in frame
    pose(60, 5, wheelDia * 2.9, wheel.x, wheel.y, wheel.z, 28, 0.3), // wheel: low close-up
    pose(150, 20, L * 0.86, c.x, floor + H * 0.62, c.z - L * 0.34, 32, 0.8), // rear 3/4 down onto the deck and spoiler
    pose(200, 78, L * 2.0, c.x, floor + H * 0.5, c.z, 36, 0.5), // top-down orbit
    pose(326, 10, L * 2.0, c.x, midY, c.z, 36, 0.6), // finale: wide
  ];
  const b: Pose[] = [
    pose(36, 8, L * 1.32, c.x, midY, c.z, 34, 1),
    pose(90, 4, L * 1.15, c.x, floor + H * 0.42, c.z - L * 0.04, 30, 1), // dolly end: tail just inside the frame edge
    pose(68, 5, wheelDia * 2.65, wheel.x, wheel.y, wheel.z, 28, 0.3),
    pose(158, 20, L * 0.8, c.x, floor + H * 0.62, c.z - L * 0.34, 32, 0.8),
    pose(230, 78, L * 2.0, c.x, floor + H * 0.5, c.z, 36, 0.5),
    pose(334, 12, L * 2.4, c.x, midY, c.z, 36, 0.6), // pull-back
  ];

  // The orbit creep is added at render time as ORBIT_CREEP * u; take it out here so poses land where authored.
  if (FEATURES.orbitCreep && !reducedMotion) {
    for (let k = 0; k < SHOT_COUNT; k++) {
      a[k].az -= ORBIT_CREEP * k;
      b[k].az -= ORBIT_CREEP * k;
    }
  }
  return { a, b };
}

/* ------------------------------------------------------------------ rig */

export function initCameraRig(camera: THREE.PerspectiveCamera, car: CarHandle): CameraRig {
  const { a, b } = buildPoses(car);

  /** Base pose. Written ONLY by the master timeline; the frame callback layers offsets on top. */
  const base: Pose = { ...a[0] };

  // Master timeline, in shot units: time k = section k's top at the top of the viewport.
  const master = gsap.timeline({ paused: true });
  for (let k = 0; k < SHOT_COUNT; k++) {
    const beatStart = Math.max(0, k - HOLD);
    const beatEnd = k === LAST ? TL_END : k + HOLD;
    master.fromTo(
      base,
      { ...a[k] },
      { ...b[k], duration: beatEnd - beatStart, ease: 'sine.inOut', immediateRender: false },
      beatStart,
    );
    if (k < LAST) {
      master.fromTo(
        base,
        { ...b[k] },
        { ...a[k + 1], duration: 1 - 2 * HOLD, ease: 'power2.inOut', immediateRender: false },
        beatEnd,
      );
    }
  }

  // The one ScrollTrigger scrubs `driver.p` (smoothed 0..1 scroll progress). Each frame that is mapped
  // through the measured section offsets to a master-timeline time, so shot k always lines up with
  // section k even if the sections are not all the same height.
  const driver = { p: 0 };
  const driverTween = gsap.fromTo(driver, { p: 0 }, { p: 1, duration: 1, ease: 'none', paused: true });

  /** Normalised scroll progress at which each section's top reaches the top of the viewport. */
  const tops: number[] = [];
  for (let k = 0; k < SHOT_COUNT; k++) tops.push(k / LAST);

  const root = document.querySelector<HTMLElement>('#scroll-root');
  let trigger: ScrollTrigger | null = null;

  function measure(): void {
    for (let k = 0; k < SHOT_COUNT; k++) tops[k] = k / LAST;
    if (!trigger || !root) return;
    const range = trigger.end - trigger.start;
    const sections = root.querySelectorAll<HTMLElement>('section.shot');
    if (range <= 0 || sections.length < SHOT_COUNT) return;
    let prev = 0;
    for (let k = 0; k < SHOT_COUNT; k++) {
      const y = sections[k].getBoundingClientRect().top + window.scrollY - trigger.start;
      prev = Math.max(prev, Math.min(1, y / range));
      tops[k] = k === 0 ? 0 : prev;
    }
  }

  /** Scroll progress 0..1 -> master timeline time 0..TL_END. */
  function warp(p: number): number {
    if (p <= 0) return 0;
    const lastTop = tops[LAST];
    if (p >= lastTop) {
      const rest = 1 - lastTop;
      return rest > 1e-4 ? LAST + (TAIL * Math.min(p - lastTop, rest)) / rest : LAST;
    }
    for (let k = LAST - 1; k >= 0; k--) {
      if (p >= tops[k]) {
        const span = tops[k + 1] - tops[k];
        return span > 1e-6 ? k + (p - tops[k]) / span : k + 1;
      }
    }
    return 0;
  }

  let ready = false; // load:done seen: every module is listening
  let introDone = false;
  let disposed = false;
  let lastSection = -1;

  /**
   * Active shot from the SMOOTHED timeline time (CONTRACT rev 2 item 9), with hysteresis so the event fires
   * as the camera arrives rather than half-way through the move.
   */
  function updateSection(u: number): void {
    let index = lastSection;
    if (index < 0) index = Math.floor(u + 0.5);
    else if (u > index + SECTION_ARRIVE) index = Math.floor(u + 1 - SECTION_ARRIVE);
    else if (u < index - SECTION_ARRIVE) index = Math.ceil(u - 1 + SECTION_ARRIVE);
    if (index < 0) index = 0;
    else if (index > LAST) index = LAST;
    scrollState.section = index;
    if (ready && index !== lastSection) {
      lastSection = index;
      bus.emit('section:enter', { index, id: SHOTS[index] });
    }
  }

  if (root) {
    trigger = ScrollTrigger.create({
      trigger: root,
      start: 'top top',
      end: 'bottom bottom',
      scrub: reducedMotion ? true : SCRUB_SMOOTHING,
      animation: driverTween,
      onRefresh: (self) => {
        measure();
        scrollState.progress = self.progress;
      },
      onUpdate: (self) => {
        scrollState.progress = self.progress;
      },
    });
    measure();
  }

  /* ---- intro: hold the hero pose, slow push-in, scroll ignored until intro:done ---- */

  const intro = { push: 1, gate: 0 };
  const pushOn = FEATURES.introPush && !reducedMotion;
  if (pushOn) intro.push = 1.12;

  /* ---- mouse parallax ---- */

  let mouseX = 0;
  let mouseY = 0;
  let parX = 0;
  let parY = 0;
  const parallaxOn = FEATURES.parallax && !reducedMotion;
  function onPointerMove(e: PointerEvent): void {
    if (e.pointerType !== 'mouse') return;
    mouseX = (e.clientX / window.innerWidth) * 2 - 1;
    mouseY = (e.clientY / window.innerHeight) * 2 - 1;
  }
  if (parallaxOn) window.addEventListener('pointermove', onPointerMove, { passive: true });

  /* ---- per-frame layer ---- */

  const pos = new THREE.Vector3();
  const target = new THREE.Vector3();
  const driftOn = FEATURES.idleDrift && !reducedMotion;
  const creep = FEATURES.orbitCreep && !reducedMotion ? ORBIT_CREEP : 0;
  const wheels = car.wheels;
  let lastScrollY = window.scrollY;
  let wheelSpeed = 0;
  let lastU = -1;
  let viewX = 0;
  let viewY = 0;

  function frame(dt: number, elapsed: number): void {
    // Scroll velocity: normalised, smoothed, decays to 0 when the page stops moving.
    const y = window.scrollY;
    let vTarget = 0;
    if (trigger && y !== lastScrollY) {
      vTarget = trigger.getVelocity() / VELOCITY_NORM;
      if (vTarget > 1) vTarget = 1;
      else if (vTarget < -1) vTarget = -1;
    }
    lastScrollY = y;
    let v = scrollState.velocity + (vTarget - scrollState.velocity) * (1 - Math.exp(-dt * VELOCITY_DAMP));
    if (v > -1e-4 && v < 1e-4) v = 0;
    scrollState.velocity = v;

    // Wheels: heavier than the camera, so they spin up and coast down.
    if (FEATURES.wheelSpin) {
      wheelSpeed += (v * WHEEL_MAX_SPIN - wheelSpeed) * (1 - Math.exp(-dt * WHEEL_INERTIA));
      if (wheelSpeed > 1e-4 || wheelSpeed < -1e-4) {
        const step = wheelSpeed * dt;
        for (let i = 0; i < wheels.length; i++) wheels[i].rotation.x += step;
      }
    }

    // Timeline -> base pose. Held at 0 (hero) until the intro is over.
    const u = warp(driver.p) * intro.gate;
    if (u !== lastU) {
      master.time(u);
      lastU = u;
    }

    updateSection(u);

    // Framing rule: shift the projection so the car sits clear of the copy block, then pull back along the
    // view axis so it still fits the part of the viewport it owns. Read every frame, so resize needs no listener.
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const wide = vw >= WIDE_MIN_WIDTH && vw >= vh;
    const shiftX = wide ? WIDE_VIEW_SHIFT_X : 0;
    const shiftY = wide ? 0 : NARROW_VIEW_SHIFT_Y;
    if (shiftX !== viewX || shiftY !== viewY) {
      viewX = shiftX;
      viewY = shiftY;
      camera.setViewOffset(1, 1, shiftX, shiftY, 1, 1); // normalised, so it survives the scene's own resize
    }
    const aspect = camera.aspect > 0 ? camera.aspect : REF_ASPECT;
    let fitScale = REF_ASPECT / (aspect * (wide ? WIDE_CAR_REGION : 1));
    if (!wide && fitScale < 1 / NARROW_CAR_REGION) fitScale = 1 / NARROW_CAR_REGION;
    if (fitScale < 1) fitScale = 1;
    else if (fitScale > MAX_FIT_SCALE) fitScale = MAX_FIT_SCALE;
    fitScale = 1 + (fitScale - 1) * base.fit;

    const az = base.az + creep * u;
    const el = base.el;
    const r = base.r * fitScale * intro.push;
    const sinAz = Math.sin(az);
    const cosAz = Math.cos(az);
    const sinEl = Math.sin(el);
    const cosEl = Math.cos(el);

    // Offsets in the camera's own right/up plane, so they never fight the timeline.
    let ox = 0;
    let oy = 0;
    if (driftOn) {
      ox += Math.sin(elapsed * 0.31) * DRIFT_X * r;
      oy += Math.sin(elapsed * 0.23 + 1.3) * DRIFT_Y * r;
    }
    if (parallaxOn) {
      const k = 1 - Math.exp(-dt * PARALLAX_DAMP);
      parX += (mouseX - parX) * k;
      parY += (mouseY - parY) * k;
      ox += parX * PARALLAX_X * r;
      oy -= parY * PARALLAX_Y * r;
    }

    target.set(base.tx, base.ty, base.tz);
    pos.set(
      target.x + r * cosEl * sinAz + cosAz * ox - sinEl * sinAz * oy,
      target.y + r * sinEl + cosEl * oy,
      target.z + r * cosEl * cosAz - sinAz * ox - sinEl * cosAz * oy,
    );
    if (pos.y < MIN_CAMERA_Y) pos.y = MIN_CAMERA_Y;

    camera.position.copy(pos);
    camera.lookAt(target);
    if (camera.fov !== base.fov) {
      camera.fov = base.fov;
      camera.updateProjectionMatrix();
    }
  }

  const offFrame = onFrame(frame);
  frame(0, 0); // place the camera on the hero pose straight away

  /* ---- navigation ---- */

  function goTo(shot: number): void {
    if (disposed || !root) return;
    const index = Math.max(0, Math.min(LAST, Math.round(shot)));
    const el = root.querySelectorAll<HTMLElement>('section.shot')[index];
    if (!el) return;
    const max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    const y = Math.min(max, Math.max(0, el.getBoundingClientRect().top + window.scrollY));
    gsap.killTweensOf(window);
    if (reducedMotion) {
      window.scrollTo(0, y);
      return;
    }
    const screens = Math.abs(y - window.scrollY) / Math.max(1, window.innerHeight);
    gsap.to(window, {
      scrollTo: { y, autoKill: !isMobile }, // momentum scrolling on touch would cancel the jump
      duration: Math.min(2.4, 0.7 + screens * 0.45),
      ease: 'power2.inOut',
      overwrite: true,
    });
  }

  /* ---- bus ---- */

  const offNav = bus.on('nav:goto', ({ index }) => goTo(index));
  const offIntro = bus.on('intro:done', () => {
    if (introDone) return;
    introDone = true;
    gsap.killTweensOf(intro);
    if (reducedMotion) {
      intro.push = 1;
      intro.gate = 1;
    } else {
      gsap.to(intro, { push: 1, duration: 1.6, ease: 'power2.out' });
      // If the page was restored part-way down, travel to that shot instead of cutting to it.
      gsap.to(intro, { gate: 1, duration: 1.2, ease: 'power2.inOut' });
    }
  });
  // The push-in starts when the loader is gone, so none of it is spent out of sight.
  const offLoader = bus.on('loader:hidden', () => {
    if (pushOn && !introDone) gsap.to(intro, { push: 1.04, duration: 9, ease: 'power1.out' });
  });
  const offLoad = bus.on('load:done', () => {
    ScrollTrigger.refresh();
    ready = true; // the next frame emits section:enter for the starting shot
  });
  if (document.fonts) {
    void document.fonts.ready.then(() => {
      if (!disposed) ScrollTrigger.refresh();
    });
  }

  return {
    goTo,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      offFrame();
      offNav();
      offIntro();
      offLoad();
      offLoader();
      camera.clearViewOffset();
      if (parallaxOn) window.removeEventListener('pointermove', onPointerMove);
      gsap.killTweensOf(window);
      gsap.killTweensOf(intro);
      trigger?.kill();
      trigger = null;
      driverTween.kill();
      master.kill();
      scrollState.velocity = 0;
    },
  };
}
