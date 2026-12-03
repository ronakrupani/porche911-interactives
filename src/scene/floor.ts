import * as THREE from 'three';
import type { FloorUniforms } from '../types';
import { BACKGROUND, PANELS } from './studio';

const vertexShader = /* glsl */ `
uniform mat4 uTextureMatrix;
varying vec4 vMirrorCoord;
varying vec3 vWorldPos;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vMirrorCoord = uTextureMatrix * wp;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const fragmentShader = /* glsl */ `
uniform sampler2D tMirror;
uniform float uRippleAmp;
uniform float uRippleTime;
uniform vec2 uRippleOrigin;
uniform vec3 uBase;
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;
uniform float uStudioLevel;
uniform vec4 uPanelLevel; // overhead, key-left, key-right, rim (radiance incl. on-ratio)
uniform vec3 uPanelA; // overhead: half width (x), half length (z), height
uniform vec3 uPanelB; // side strips: |x|, centre y, half length (z)
uniform float uPanelBHalfH;
uniform vec4 uPanelC; // rim: z, centre y, half width (x), half height
uniform vec3 uColRim;
uniform vec3 uColLeft;
uniform vec3 uColRight;
uniform vec3 uColOverhead;

varying vec4 vMirrorCoord;
varying vec3 vWorldPos;

float softBox(vec2 p, vec2 halfSize, float soft) {
  vec2 q = 1.0 - smoothstep(halfSize - soft, halfSize + soft, abs(p));
  return q.x * q.y;
}

void main() {
  vec3 toCam = cameraPosition - vWorldPos;
  float dist = length(toCam);
  vec3 V = toCam / dist;

  // Radial travelling wave around uRippleOrigin. slope = d(height)/d(xz); exactly zero at uRippleAmp = 0.
  vec2 rel = vWorldPos.xz - uRippleOrigin;
  float d = length(rel);
  vec2 dir = rel / max(d, 1e-4);
  float phase = d * 7.0 - uRippleTime * 9.0;
  float atten = uRippleAmp * exp(-d * 0.22) * smoothstep(0.0, 0.35, d);
  vec2 slope = dir * cos(phase) * atten;

  vec3 N = normalize(vec3(-slope.x * 0.35, 1.0, -slope.y * 0.35));
  float ndv = max(dot(N, V), 0.0);
  float fres = pow(1.0 - ndv, 3.0);
  float reflectivity = mix(0.08, 0.45, fres);
  float fade = 1.0 - smoothstep(7.0, 26.0, length(vWorldPos.xz));

  vec3 col = uBase * uStudioLevel;

#ifdef USE_MIRROR
  vec4 mc = vMirrorCoord;
  mc.xy += slope * 0.05 * clamp(4.0 / dist, 0.0, 1.5) * mc.w;
  // Three taps spread along screen-vertical: a glossy floor stretches reflections towards the viewer.
  float spread = (0.0025 + 0.004 * (1.0 - fres)) * mc.w;
  vec3 refl = texture2DProj(tMirror, mc).rgb * 0.5;
  refl += texture2DProj(tMirror, vec4(mc.x, mc.y + spread, mc.zw)).rgb * 0.25;
  refl += texture2DProj(tMirror, vec4(mc.x, mc.y - spread, mc.zw)).rgb * 0.25;
  col += refl * reflectivity * fade;
#else
  // Cheap fallback: analytic reflections of the four softboxes, no car in the floor.
  vec3 R = reflect(-V, N);
  vec3 glow = vec3(0.0);
  float tA = uPanelA.z / max(R.y, 1e-3);
  vec3 pA = vWorldPos + R * tA;
  glow += uColOverhead * uPanelLevel.x * softBox(pA.xz, uPanelA.xy, 0.5);
  float tL = (-uPanelB.x - vWorldPos.x) / min(R.x, -1e-3);
  vec3 pL = vWorldPos + R * tL;
  glow += uColLeft * uPanelLevel.y * softBox(vec2(pL.z, pL.y - uPanelB.y), vec2(uPanelB.z, uPanelBHalfH), 0.35) * step(R.x, 0.0);
  float tR = (uPanelB.x - vWorldPos.x) / max(R.x, 1e-3);
  vec3 pR = vWorldPos + R * tR;
  glow += uColRight * uPanelLevel.z * softBox(vec2(pR.z, pR.y - uPanelB.y), vec2(uPanelB.z, uPanelBHalfH), 0.35) * step(0.0, R.x);
  float tC = (uPanelC.x - vWorldPos.z) / min(R.z, -1e-3);
  vec3 pC = vWorldPos + R * tC;
  glow += uColRim * uPanelLevel.w * softBox(vec2(pC.x, pC.y - uPanelC.y), uPanelC.zw, 0.3) * step(R.z, 0.0);
  // Contact shadow blob under the car (4.5 x 1.9 m footprint).
  float occ = 1.0 - 0.9 * (1.0 - smoothstep(0.55, 1.35, length(vWorldPos.xz / vec2(1.2, 2.55))));
  col += glow * 0.3 * reflectivity * fade * occ;
#endif

  float fog = smoothstep(uFogNear, uFogFar, dist);
  col = mix(col, uFogColor, fog);
  gl_FragColor = vec4(col, 1.0);
}
`;

export interface Floor {
  mesh: THREE.Mesh;
  uniforms: FloorUniforms;
  /** Per-frame: studio on-ratio and the radiance of the overhead / left / right / rim panels. */
  setLevels(studio: number, overhead: number, left: number, right: number, rim: number): void;
  /**
   * Mirror pass. No-op on the non-mirror fallback. Renders layer 0 only (contract rev 2: layer 1 is
   * "not in the mirror"). May be called less often than once per frame: the floor keeps using the
   * matrix of the last call, so a stale reflection stays locked to the world.
   */
  renderMirror(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera): void;
  /** Mirror target size in physical pixels, and its MSAA sample count. */
  setSize(width: number, height: number, samples: number): void;
  dispose(): void;
}

export function createFloor(scene: THREE.Scene, opts: { mirror: boolean; fogNear: number; fogFar: number }): Floor {
  const target = opts.mirror
    ? new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: true, samples: 0 })
    : null;
  if (target) {
    target.texture.name = 'floor.mirror';
    target.texture.generateMipmaps = false;
  }

  const rippleUniforms: FloorUniforms = {
    uRippleAmp: { value: 0 },
    uRippleTime: { value: 0 },
    uRippleOrigin: { value: new THREE.Vector2() },
  };
  const textureMatrix = new THREE.Matrix4();
  const panelLevel = new THREE.Vector4(1, 1, 1, 1);
  const studioLevel = { value: 1 };

  const o = PANELS.overhead;
  const s = PANELS.keyRight;
  const r = PANELS.rim;
  const material = new THREE.ShaderMaterial({
    name: 'studio-floor',
    defines: opts.mirror ? { USE_MIRROR: '' } : {},
    uniforms: {
      ...rippleUniforms,
      tMirror: { value: target ? target.texture : null },
      uTextureMatrix: { value: textureMatrix },
      uBase: { value: new THREE.Color(0x0a0a0c) },
      uFogColor: { value: new THREE.Color(BACKGROUND) },
      uFogNear: { value: opts.fogNear },
      uFogFar: { value: opts.fogFar },
      uStudioLevel: studioLevel,
      uPanelLevel: { value: panelLevel },
      uPanelA: { value: new THREE.Vector3(o.size[0] / 2, o.size[1] / 2, o.position[1]) },
      uPanelB: { value: new THREE.Vector3(s.position[0], s.position[1], s.size[0] / 2) },
      uPanelBHalfH: { value: s.size[1] / 2 },
      uPanelC: { value: new THREE.Vector4(r.position[2], r.position[1], r.size[0] / 2, r.size[1] / 2) },
      uColRim: { value: new THREE.Color(r.color) },
      uColOverhead: { value: new THREE.Color(o.color) },
      uColLeft: { value: new THREE.Color(PANELS.keyLeft.color) },
      uColRight: { value: new THREE.Color(PANELS.keyRight.color) },
    },
    vertexShader,
    fragmentShader,
  });

  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(240, 240), material);
  mesh.name = 'floor';
  mesh.rotation.x = -Math.PI / 2;
  scene.add(mesh);

  // Scratch for the mirror pass: nothing below allocates per frame.
  const virtualCamera = new THREE.PerspectiveCamera();
  virtualCamera.layers.set(0);
  const camPos = new THREE.Vector3();
  const rot = new THREE.Matrix4();
  const fwd = new THREE.Vector3();
  const up = new THREE.Vector3();
  const lookTarget = new THREE.Vector3();

  return {
    mesh,
    uniforms: rippleUniforms,
    setLevels(studio, overhead, left, right, rim) {
      studioLevel.value = studio;
      panelLevel.set(overhead, left, right, rim);
    },
    renderMirror(renderer, scene, camera) {
      if (!target) return;
      camera.updateWorldMatrix(true, false);
      camPos.setFromMatrixPosition(camera.matrixWorld);
      if (camPos.y < 0.01) return; // camera under the floor: keep the last reflection

      // Mirror the camera about y = 0 (same construction as three's Reflector).
      rot.extractRotation(camera.matrixWorld);
      fwd.set(0, 0, -1).applyMatrix4(rot);
      up.set(0, 1, 0).applyMatrix4(rot);
      virtualCamera.position.set(camPos.x, -camPos.y, camPos.z);
      virtualCamera.up.set(up.x, -up.y, up.z);
      lookTarget.set(camPos.x + fwd.x, -camPos.y - fwd.y, camPos.z + fwd.z);
      virtualCamera.lookAt(lookTarget);
      virtualCamera.projectionMatrix.copy(camera.projectionMatrix);
      virtualCamera.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
      virtualCamera.updateMatrixWorld();

      textureMatrix
        .set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
        .multiply(virtualCamera.projectionMatrix)
        .multiply(virtualCamera.matrixWorldInverse);

      mesh.visible = false;
      const prevTarget = renderer.getRenderTarget();
      renderer.setRenderTarget(target);
      renderer.render(scene, virtualCamera);
      renderer.setRenderTarget(prevTarget);
      mesh.visible = true;
    },
    setSize(width, height, samples) {
      if (!target) return;
      if (target.samples !== samples) {
        target.samples = samples;
        target.dispose();
      }
      target.setSize(Math.max(2, Math.round(width)), Math.max(2, Math.round(height)));
    },
    dispose() {
      scene.remove(mesh);
      mesh.geometry.dispose();
      material.dispose();
      if (target) target.dispose();
    },
  };
}
