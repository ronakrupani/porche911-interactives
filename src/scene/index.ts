import * as THREE from 'three';
import type { SceneContext } from '../types';
import { tick } from '../shared/ticker';
import { isMobile } from '../shared/env';
import { BACKGROUND, PANELS, createStudio } from './studio';
import { createFloor } from './floor';
import { createPost } from './post';

/**
 * Quality switches. Query flags, for debugging and measuring:
 *   ?nomirror  cheap floor   ?nobloom  no bloom   ?noshadow  no shadow map
 *   ?nomsaa    no MSAA       ?noscale  no adaptive resolution   ?perf  window.__sceneStats + window.__scene
 */
const query = new URLSearchParams(window.location.search);
const Q = {
  mirror: !isMobile && !query.has('nomirror'),
  bloom: !isMobile && !query.has('nobloom'),
  shadows: !isMobile && !query.has('noshadow'),
  msaa: !isMobile && !query.has('nomsaa'),
  adaptive: !query.has('noscale'),
  perf: query.has('perf'),
};

const MAX_PIXEL_RATIO = isMobile ? 1.5 : 2;
/** Cap on drawing-buffer pixels, so big or hi-DPI windows do not blow the fill-rate budget. */
const MAX_PIXELS = isMobile ? 1.6e6 : 4.1e6;
const MIN_PIXEL_RATIO = 0.5;
/** Mirror target size relative to the drawing buffer. */
const MIRROR_SCALE = 0.5;
/** The shadow map is static apart from wheel spin: refresh it every N frames instead of every frame. */
const SHADOW_INTERVAL = 20;
/** Camera pulls back to ~15 m (portrait finale) and ~9 m up: fog must start well beyond the car from there. */
const FOG_NEAR = 26;
const FOG_FAR = 80;

/** Adaptive resolution: if more than SLOW_LIMIT of WINDOW frames miss ~52 fps, drop the scale one step. */
const WINDOW = 90;
const SLOW_LIMIT = 60;
const SLOW_FRAME = 0.0192;
const SCALE_STEP = 0.85;
const MIN_SCALE = 0.6;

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
  renderer.toneMappingExposure = 1;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = Q.shadows;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BACKGROUND);
  scene.fog = new THREE.Fog(BACKGROUND, FOG_NEAR, FOG_FAR);

  const camera = new THREE.PerspectiveCamera(35, window.innerWidth / Math.max(1, window.innerHeight), 0.1, 200);
  camera.position.set(4.6, 1.5, 6.4);
  camera.lookAt(0, 0.55, 0);

  const studio = createStudio(scene, renderer, { shadows: Q.shadows, shadowMapSize: 1024 });
  const floor = createFloor(scene, { mirror: Q.mirror, fogNear: FOG_NEAR, fogFar: FOG_FAR });
  if (studio.shadowCatcher) floor.hideInMirror.push(studio.shadowCatcher);
  const post = createPost(renderer, scene, camera, { bloom: Q.bloom, msaa: Q.msaa });

  const stats = { fps: 0, ms: 0, pixelRatio: 1, scale: 1, calls: 0, triangles: 0, width: 0, height: 0 };
  if (Q.perf) (window as unknown as { __sceneStats: typeof stats }).__sceneStats = stats;

  // ---- size -------------------------------------------------------------------------------------
  let needsResize = true;
  let lastDpr = 0;
  let scale = 1;

  const applySize = (): void => {
    needsResize = false;
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    lastDpr = window.devicePixelRatio || 1;
    const budget = Math.sqrt(MAX_PIXELS / (w * h));
    const pr = Math.max(MIN_PIXEL_RATIO, Math.min(lastDpr, MAX_PIXEL_RATIO, budget) * scale);
    renderer.setPixelRatio(pr);
    renderer.setSize(w, h, true);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    post.setSize(w, h, pr);
    floor.setSize(w * pr * MIRROR_SCALE, h * pr * MIRROR_SCALE);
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

  // ---- loop -------------------------------------------------------------------------------------
  let running = false;
  let rafId = 0;
  let last = -1;
  let elapsed = 0;
  let frameCount = 0;
  let windowFrames = 0;
  let slowFrames = 0;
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
    if (Q.shadows && frameCount % SHADOW_INTERVAL === 0) renderer.shadowMap.needsUpdate = true;
    frameCount++;

    if (Q.perf) renderer.info.reset();
    floor.renderMirror(renderer, scene, camera);
    post.render(dt);

    // Adaptive resolution (downwards only). Hitches (dt > 0.1) and the first second are ignored.
    if (Q.adaptive && raw < 0.1 && elapsed > 1) {
      windowFrames++;
      if (raw > SLOW_FRAME) slowFrames++;
      if (windowFrames >= WINDOW) {
        if (slowFrames > SLOW_LIMIT && scale > MIN_SCALE) {
          scale = Math.max(MIN_SCALE, scale * SCALE_STEP);
          needsResize = true;
        }
        windowFrames = 0;
        slowFrames = 0;
      }
    }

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
    windowFrames = 0;
    slowFrames = 0;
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
    needsResize = true;
    renderer.shadowMap.needsUpdate = true;
    resume();
  };
  canvas.addEventListener('webglcontextlost', onContextLost);
  canvas.addEventListener('webglcontextrestored', onContextRestored);

  renderer.info.autoReset = !Q.perf;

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
    },
  };
  if (Q.perf) (window as unknown as { __scene: SceneContext }).__scene = ctx;
  return ctx;
}
