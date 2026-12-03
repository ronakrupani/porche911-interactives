import * as THREE from 'three';
import type { SceneContext } from '../types';
import { tick } from '../shared/ticker';
import { isMobile } from '../shared/env';
import { BACKGROUND, PANELS, createStudio } from './studio';
import { createFloor } from './floor';
import { createPost } from './post';

interface SceneStats {
  fps: number;
  ms: number;
  pixelRatio: number;
  scale: number;
  refreshMs: number;
  calls: number;
  triangles: number;
  width: number;
  height: number;
}

declare global {
  interface Window {
    /** Debug only, behind `?perf`. */
    __sceneStats?: SceneStats;
    __scene?: SceneContext;
  }
}

/**
 * Quality switches. Query flags, for debugging and measuring:
 *   ?nomirror  cheap floor   ?nobloom  no bloom   ?noshadow  no shadow map
 *   ?nomsaa    no MSAA       ?noscale  no adaptive resolution   ?perf  window.__sceneStats + window.__scene
 */
const query = new URLSearchParams(window.location.search);
const Q = {
  mirror: !isMobile && !query.has('nomirror'),
  bloom: !query.has('nobloom'),
  shadows: !isMobile && !query.has('noshadow'),
  msaa: !query.has('nomsaa'),
  adaptive: !query.has('noscale'),
  perf: query.has('perf'),
};

/** Contract rev 2: layer 1 = "not in the mirror". The main camera sees it, the mirror camera does not. */
const LAYER_NO_MIRROR = 1;

const MAX_PIXEL_RATIO = isMobile ? 1.5 : 2;
/** Cap on drawing-buffer pixels, so big or hi-DPI windows do not blow the fill-rate budget. */
const MAX_PIXELS = isMobile ? 1.6e6 : 4.1e6;
const MIN_PIXEL_RATIO = 0.5;
/** Mirror target size relative to the drawing buffer, but never below one CSS pixel (see applySize()). */
const MIRROR_SCALE = 0.5;
/**
 * Mirror pass cadence in frames. 1 = every frame (review P3: at 2 the reflection trails the camera by a frame).
 * At a higher value the floor keeps projecting the last reflection with the matrix it was rendered with.
 */
const MIRROR_INTERVAL = 1;
/** The shadow map is static apart from wheel spin: refresh it every N frames. */
const SHADOW_INTERVAL = 20;
/** Camera pulls back to ~19 m (portrait finale) and ~9 m up: fog must start well beyond the car from there. */
const FOG_NEAR = 26;
const FOG_FAR = 80;
/** Phones: ignore height-only resizes below this fraction (URL bar showing/hiding while scrolling). */
const MOBILE_HEIGHT_SLACK = 0.15;

/**
 * Adaptive resolution. "Slow" is relative to the display's measured frame interval, not to 60 Hz.
 * More than SLOW_LIMIT slow frames in a WINDOW: one step down. CLEAN_WINDOWS clean windows in a row: one step up;
 * if that step up fails, the wait before the next attempt is multiplied by 4.
 */
const CAL_FRAMES = 60;
const WINDOW = 90;
const SLOW_LIMIT = 60;
const CLEAN_LIMIT = 4;
const SLOW_FACTOR = 1.2;
const SCALE_STEP = 0.85;
const MIN_SCALE = 0.6;
const CLEAN_WINDOWS = 4;
/** A measured interval above this is either a capped browser (30 fps low-power) or an overloaded GPU: probe it. */
const SUSPECT_INTERVAL = 0.022;
const PROBE_SCALE = 0.7;

export function initScene(): SceneContext {
  const canvas = document.querySelector<HTMLCanvasElement>('#stage')!;
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false, // the composer's MSAA target does the antialiasing
    alpha: false,
    stencil: false,
    powerPreference: 'high-performance',
  });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  // Phones: small screen, bright surroundings, no mirror to lift the frame.
  renderer.toneMappingExposure = isMobile ? 1.25 : 1;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = Q.shadows;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  renderer.info.autoReset = !Q.perf;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BACKGROUND);
  scene.fog = new THREE.Fog(BACKGROUND, FOG_NEAR, FOG_FAR);

  // The camera rig owns fov, transform and view offset (camera.setViewOffset). Scene only keeps `aspect` current
  // and never clears the view offset; the mirror copies camera.projectionMatrix as-is.
  const camera = new THREE.PerspectiveCamera(35, window.innerWidth / Math.max(1, window.innerHeight), 0.1, 200);
  camera.position.set(4.6, 1.5, 6.4);
  camera.lookAt(0, 0.55, 0);
  camera.layers.enable(LAYER_NO_MIRROR);

  const studio = createStudio(scene, renderer, { shadows: Q.shadows, shadowMapSize: 1024 });
  const floor = createFloor(scene, { mirror: Q.mirror, fogNear: FOG_NEAR, fogFar: FOG_FAR });
  if (studio.shadowCatcher) studio.shadowCatcher.layers.set(LAYER_NO_MIRROR);
  const post = createPost(renderer, scene, camera, { bloom: Q.bloom, msaa: Q.msaa, mobile: isMobile });

  const stats: SceneStats = {
    fps: 0,
    ms: 0,
    pixelRatio: 1,
    scale: 1,
    refreshMs: 0,
    calls: 0,
    triangles: 0,
    width: 0,
    height: 0,
  };
  if (Q.perf) window.__sceneStats = stats;

  // ---- size -------------------------------------------------------------------------------------
  let needsResize = true;
  let lastDpr = 0;
  let scale = 1;
  let appliedW = 0;
  let appliedH = 0;
  let appliedPr = 0;
  let mirrorDirty = true;

  const applySize = (): void => {
    needsResize = false;
    const w = Math.max(1, window.innerWidth);
    let h = Math.max(1, window.innerHeight);
    // Phones fire resize as the URL bar slides while scrolling. Keep the taller size: the canvas is fixed to the
    // top, so the extra rows sit under the bar instead of forcing every render target to be reallocated.
    if (isMobile && w === appliedW && Math.abs(h - appliedH) < appliedH * MOBILE_HEIGHT_SLACK) {
      h = Math.max(h, appliedH);
    }
    lastDpr = window.devicePixelRatio || 1;
    const budget = Math.sqrt(MAX_PIXELS / (w * h));
    const pr = Math.max(MIN_PIXEL_RATIO, Math.min(lastDpr, MAX_PIXEL_RATIO, budget) * scale);
    if (w === appliedW && h === appliedH && pr === appliedPr) return;
    appliedW = w;
    appliedH = h;
    appliedPr = pr;

    renderer.setPixelRatio(pr);
    renderer.setSize(w, h, true);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    post.setSize(w, h, pr);
    // Half the buffer on hi-DPI, but never coarser than one CSS pixel: at DPR 1 the mirror is full resolution.
    const mirrorScale = Math.max(MIRROR_SCALE, Math.min(1, 1 / pr));
    floor.setSize(w * pr * mirrorScale, h * pr * mirrorScale, pr < 1.5 ? 2 : 0);
    mirrorDirty = true;
    stats.pixelRatio = pr;
    stats.scale = scale;
    stats.width = Math.round(w * pr);
    stats.height = Math.round(h * pr);
  };
  applySize();

  const onResize = (): void => {
    needsResize = true; // applied at the top of the next frame: one reallocation per frame at most
  };
  window.addEventListener('resize', onResize);

  // ---- adaptive resolution ----------------------------------------------------------------------
  const calSamples = new Float32Array(CAL_FRAMES);
  let calCount = 0;
  /** Measured display frame interval in seconds; 0 until calibrated. */
  let refresh = 0;
  let probing = false;
  let windowFrames = 0;
  let slowFrames = 0;
  let windowTime = 0;
  let cleanWindows = 0;
  let cleanNeeded = CLEAN_WINDOWS;
  let lastStepWasUp = false;

  const setScale = (next: number): void => {
    scale = next;
    needsResize = true;
  };

  const resetWindow = (): void => {
    windowFrames = 0;
    slowFrames = 0;
    windowTime = 0;
  };

  const adapt = (raw: number): void => {
    if (refresh === 0) {
      // Calibrate: lower quartile of the first CAL_FRAMES intervals is the display's frame interval.
      calSamples[calCount++] = raw;
      if (calCount < CAL_FRAMES) return;
      calSamples.sort();
      refresh = Math.min(1 / 24, Math.max(1 / 240, calSamples[CAL_FRAMES >> 2]));
      stats.refreshMs = refresh * 1000;
      calCount = 0;
      resetWindow();
      if (refresh > SUSPECT_INTERVAL) {
        // 30-45 fps from the start: capped browser or overloaded GPU? Render one window much cheaper and compare.
        probing = true;
        setScale(PROBE_SCALE);
      }
      return;
    }

    windowFrames++;
    windowTime += raw;
    if (raw > refresh * SLOW_FACTOR) slowFrames++;
    if (windowFrames < WINDOW) return;

    if (probing) {
      probing = false;
      const avg = windowTime / windowFrames;
      if (avg < refresh * 0.8) {
        // Cheaper frames came faster: the GPU was the limit. Keep the lower scale and aim for 60 Hz or better.
        refresh = Math.min(avg, 1 / 60);
        stats.refreshMs = refresh * 1000;
      } else {
        setScale(1); // capped display: lowering resolution buys nothing
      }
    } else if (slowFrames > SLOW_LIMIT) {
      if (scale > MIN_SCALE) {
        setScale(Math.max(MIN_SCALE, scale * SCALE_STEP));
        if (lastStepWasUp) cleanNeeded = Math.min(256, cleanNeeded * 4);
      }
      lastStepWasUp = false;
      cleanWindows = 0;
    } else if (slowFrames <= CLEAN_LIMIT) {
      lastStepWasUp = false;
      if (scale < 1 && ++cleanWindows >= cleanNeeded) {
        setScale(Math.min(1, scale / SCALE_STEP));
        lastStepWasUp = true;
        cleanWindows = 0;
      }
    } else {
      cleanWindows = 0;
    }
    resetWindow();
  };

  // ---- loop -------------------------------------------------------------------------------------
  let running = false;
  let rafId = 0;
  let last = -1;
  let elapsed = 0;
  let frameCount = 0;
  let disposed = false;

  const overheadPanel = PANELS.overhead.emissive;
  const sidePanel = PANELS.keyLeft.emissive;
  const rimPanel = PANELS.rim.emissive;

  const frame = (now: number): void => {
    rafId = requestAnimationFrame(frame);
    const raw = last < 0 ? 0 : (now - last) / 1000;
    last = now;
    const dt = raw > 0.1 ? 0.1 : raw < 0 ? 0 : raw;
    elapsed += dt;

    if (needsResize || window.devicePixelRatio !== lastDpr) applySize();

    tick(dt, elapsed);

    studio.update();
    const lv = studio.levels;
    floor.setLevels(
      studio.level,
      lv[0].value * overheadPanel,
      lv[1].value * sidePanel,
      lv[2].value * sidePanel,
      lv[3].value * rimPanel,
    );

    if (Q.perf) renderer.info.reset();
    if (Q.shadows && frameCount % SHADOW_INTERVAL === 1) renderer.shadowMap.needsUpdate = true;
    if (mirrorDirty || frameCount % MIRROR_INTERVAL === 0) {
      mirrorDirty = false;
      floor.renderMirror(renderer, scene, camera);
    }
    frameCount++;
    post.render(dt);

    // Hitches (dt > 0.1) and the first second (shader compiles, car upload) are ignored.
    if (Q.adaptive && raw > 0 && raw < 0.1 && elapsed > 1) adapt(raw);

    if (Q.perf && raw > 0) {
      stats.ms += (raw * 1000 - stats.ms) * 0.05;
      stats.fps = 1000 / stats.ms;
      stats.calls = renderer.info.render.calls;
      stats.triangles = renderer.info.render.triangles;
    }
  };

  const resume = (): void => {
    if (!running || rafId !== 0 || document.hidden) return;
    last = -1;
    resetWindow();
    rafId = requestAnimationFrame(frame);
  };
  const pause = (): void => {
    if (rafId !== 0) cancelAnimationFrame(rafId);
    rafId = 0;
  };
  const onVisibility = (): void => {
    if (document.hidden) pause();
    else resume();
  };
  document.addEventListener('visibilitychange', onVisibility);

  const onContextLost = (e: Event): void => {
    e.preventDefault();
    pause();
  };
  const onContextRestored = (): void => {
    // Render-target contents died with the context: re-bake the environment, redraw mirror and shadow map.
    studio.rebuildEnvironment();
    renderer.shadowMap.needsUpdate = true;
    mirrorDirty = true;
    resume();
  };
  canvas.addEventListener('webglcontextlost', onContextLost);
  canvas.addEventListener('webglcontextrestored', onContextRestored);

  const ctx: SceneContext = {
    scene,
    camera,
    renderer,
    canvas,
    lights: studio.lights,
    floor: floor.mesh,
    floorUniforms: floor.uniforms,
    start() {
      if (running || disposed) return;
      running = true;
      resume();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      running = false;
      pause();
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibility);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      post.dispose();
      floor.dispose();
      studio.dispose();
      scene.fog = null;
      scene.background = null;
      renderer.renderLists.dispose();
      renderer.dispose();
      if (Q.perf) {
        window.__sceneStats = undefined;
        window.__scene = undefined;
      }
    },
  };
  if (Q.perf) window.__scene = ctx;
  return ctx;
}
