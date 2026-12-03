import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { scrollState } from '../shared/scroll';
import { reducedMotion } from '../shared/env';

/** Vignette + radial chromatic aberration in one pass. Works on linear HDR, before the OutputPass. */
const FinalShader = {
  name: 'StudioFinalShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uAberration: { value: 0 },
    uVignette: { value: 0.55 },
    uExposure: { value: 1 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uAberration;
    uniform float uVignette;
    uniform float uExposure;
    varying vec2 vUv;
    void main() {
      vec2 c = vUv - 0.5;
      float r2 = dot(c, c);
      vec2 off = c * r2 * uAberration;
      vec4 mid = texture2D(tDiffuse, vUv);
      vec3 col = vec3(texture2D(tDiffuse, vUv + off).r, mid.g, texture2D(tDiffuse, vUv - off).b);
      // Hue-preserving highlight roll-off ahead of ACES. Saturated lights (taillights) are capped near 1.0 so
      // they stay red instead of skewing to pale orange; neutral lights keep most of their headroom.
      float hi = max(col.r, max(col.g, col.b));
      float lo = min(col.r, min(col.g, col.b));
      float sat = (hi - lo) / max(hi, 1e-4);
      // The saturated cap is in display terms, so it is divided by the exposure the OutputPass applies.
      float knee = mix(0.8, 0.5 / uExposure, sat);
      float cap = mix(1.8, 0.85 / uExposure, sat);
      float rolled = hi < knee ? hi : knee + (cap - knee) * (1.0 - exp(-(hi - knee) / (cap - knee)));
      col *= rolled / max(hi, 1e-4);
      col *= 1.0 - uVignette * smoothstep(0.25, 0.9, length(c));
      gl_FragColor = vec4(col, mid.a);
    }
  `,
};

const ABERRATION_REST = 0.004;
const ABERRATION_SPEED = 0.03;
/** Bloom chain runs at this fraction of the frame (the pass halves it again internally). */
const BLOOM_SCALE = 0.5;
const BLOOM_SCALE_MOBILE = 0.25;
/**
 * Bloom input is clamped to this radiance. A punctual light mirrored in the clearcoat is a few pixels at
 * several hundred; unclamped, that becomes a flare the size of the roof.
 */
const BLOOM_INPUT_CLAMP = 3;
/** Threshold is in linear HDR and sits above the brightest paint reflection: only softboxes and lamps pass. */
const BLOOM_THRESHOLD = 1.25;
const BLOOM_STRENGTH = 0.14;
const BLOOM_RADIUS = 0.4;

export interface Post {
  render(dt: number): void;
  /** CSS size plus the renderer's current pixel ratio. */
  setSize(width: number, height: number, pixelRatio: number): void;
  dispose(): void;
}

export function createPost(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  opts: { bloom: boolean; msaa: boolean; mobile: boolean },
): Post {
  const sceneTarget = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: opts.msaa ? 2 : 0 });
  const composer = new EffectComposer(renderer, sceneTarget);
  // Sizes are always handed over in physical pixels, so one setSize() call is one reallocation.
  composer.setPixelRatio(1);
  // renderTarget2 (the clone) receives the scene: keep MSAA + depth there only.
  // renderTarget1 is only ever written by fullscreen passes.
  // NOTE: this relies on EffectComposer internals (renderTarget1/2, readBuffer/writeBuffer) as of three r187.
  // Recheck on a three upgrade; the fallback is to drop the two `samples`/`depthBuffer` lines and the pinning
  // in render(), which costs a second MSAA target but uses only the public API.
  const sceneBuffer = composer.renderTarget2;
  const quadBuffer = composer.renderTarget1;
  quadBuffer.samples = 0;
  quadBuffer.depthBuffer = false;

  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  let bloom: UnrealBloomPass | null = null;
  if (opts.bloom) {
    bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), BLOOM_STRENGTH, BLOOM_RADIUS, BLOOM_THRESHOLD);
    // The composer resizes every pass to the full frame; scale here so the bloom chain is allocated once.
    const fullSize = bloom.setSize.bind(bloom);
    const bloomScale = opts.mobile ? BLOOM_SCALE_MOBILE : BLOOM_SCALE;
    bloom.setSize = (w: number, h: number): void => fullSize(w * bloomScale, h * bloomScale);
    // Patches three's LuminosityHighPassShader (r187). If the line is ever renamed the replace is a no-op
    // and bloom simply runs unclamped.
    const highPass = bloom.materialHighPassFilter;
    highPass.fragmentShader = highPass.fragmentShader.replace(
      'float v = luminance( texel.xyz );',
      `texel.rgb = min( texel.rgb, vec3( ${BLOOM_INPUT_CLAMP.toFixed(1)} ) );\n\t\t\tfloat v = luminance( texel.xyz );`,
    );
    highPass.needsUpdate = true;
    composer.addPass(bloom);
  }

  const finalPass = new ShaderPass(FinalShader);
  composer.addPass(finalPass);
  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  const aberration = finalPass.uniforms.uAberration as { value: number };
  aberration.value = ABERRATION_REST;
  const exposure = finalPass.uniforms.uExposure as { value: number };
  let speed = 0;

  return {
    render(dt) {
      if (!reducedMotion) {
        const v = Math.min(1, Math.abs(scrollState.velocity));
        speed += (v - speed) * (1 - Math.exp(-dt * 7));
        aberration.value = ABERRATION_REST + speed * ABERRATION_SPEED;
      }
      exposure.value = renderer.toneMappingExposure;
      // Pin the buffer roles so the scene always lands in the MSAA target, whatever the swap parity.
      composer.readBuffer = sceneBuffer;
      composer.writeBuffer = quadBuffer;
      composer.render(dt);
    },
    setSize(width, height, pixelRatio) {
      if (opts.msaa) {
        // Hi-DPI frames are already dense, and phones cannot afford more: 2 samples there, 4 at low DPR on desktop.
        const samples = opts.mobile || pixelRatio >= 1.5 ? 2 : 4;
        if (sceneBuffer.samples !== samples) {
          sceneBuffer.samples = samples;
          sceneBuffer.dispose();
        }
      }
      composer.setSize(Math.round(width * pixelRatio), Math.round(height * pixelRatio));
    },
    dispose() {
      renderPass.dispose();
      if (bloom) bloom.dispose();
      finalPass.dispose();
      outputPass.dispose();
      composer.dispose();
    },
  };
}
