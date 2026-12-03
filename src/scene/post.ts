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
    varying vec2 vUv;
    void main() {
      vec2 c = vUv - 0.5;
      float r2 = dot(c, c);
      vec2 off = c * r2 * uAberration;
      vec4 mid = texture2D(tDiffuse, vUv);
      vec3 col = vec3(texture2D(tDiffuse, vUv + off).r, mid.g, texture2D(tDiffuse, vUv - off).b);
      col *= 1.0 - uVignette * smoothstep(0.25, 0.9, length(c));
      gl_FragColor = vec4(col, mid.a);
    }
  `,
};

const ABERRATION_REST = 0.004;
const ABERRATION_SPEED = 0.03;
/** Bloom chain runs at this fraction of the frame (the pass halves it again internally). */
const BLOOM_SCALE = 0.5;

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
  opts: { bloom: boolean; msaa: boolean },
): Post {
  const sceneTarget = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: opts.msaa ? 4 : 0 });
  const composer = new EffectComposer(renderer, sceneTarget);
  // renderTarget2 (the clone) receives the scene: keep MSAA + depth there only.
  // renderTarget1 is only ever written by fullscreen passes.
  const sceneBuffer = composer.renderTarget2;
  const quadBuffer = composer.renderTarget1;
  quadBuffer.samples = 0;
  quadBuffer.depthBuffer = false;

  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  let bloom: UnrealBloomPass | null = null;
  if (opts.bloom) {
    // Threshold is in linear HDR: only emissive panels, lamps and their hottest speculars pass.
    bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.16, 0.4, 1.0);
    composer.addPass(bloom);
  }

  const finalPass = new ShaderPass(FinalShader);
  composer.addPass(finalPass);
  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  const aberration = finalPass.uniforms.uAberration as { value: number };
  aberration.value = ABERRATION_REST;
  let speed = 0;

  return {
    render(dt) {
      if (!reducedMotion) {
        const v = Math.min(1, Math.abs(scrollState.velocity));
        speed += (v - speed) * (1 - Math.exp(-dt * 7));
        aberration.value = ABERRATION_REST + speed * ABERRATION_SPEED;
      }
      // Pin the buffer roles so the scene always lands in the MSAA target, whatever the swap parity.
      composer.readBuffer = sceneBuffer;
      composer.writeBuffer = quadBuffer;
      composer.render(dt);
    },
    setSize(width, height, pixelRatio) {
      if (opts.msaa) {
        // Hi-DPI frames are already dense: 2 samples are enough there.
        const samples = pixelRatio >= 1.5 ? 2 : 4;
        if (sceneBuffer.samples !== samples) {
          sceneBuffer.samples = samples;
          sceneBuffer.dispose();
        }
      }
      composer.setPixelRatio(pixelRatio);
      composer.setSize(width, height);
      if (bloom) bloom.setSize(width * pixelRatio * BLOOM_SCALE, height * pixelRatio * BLOOM_SCALE);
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
