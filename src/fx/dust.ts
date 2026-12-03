import * as THREE from 'three';
import type { SceneContext, StudioLight } from '../types';
import { isMobile } from '../shared/env';

export interface Dust {
  update(elapsed: number): void;
  setEnabled(on: boolean): void;
  dispose(): void;
}

const MAX_BEAMS = 3;
const COUNT = isMobile ? 60 : 150;
const MAX_BEAM_LENGTH = 12;
/** Beam radius at the light and how much it widens per unit travelled. */
const R0 = 0.2;
const SPREAD = 0.065;
/** Beams and motes stop this far above the floor. */
const FLOOR_CLEARANCE = 0.08;
const DRIFT = 0.16;
/** Motes live only where a beam is within this distance of what it lights (the car). */
const NEAR = 2.6;

const VERT = /* glsl */ `
attribute vec4 aSeed; // phase x3, size/twinkle
uniform float uTime;
uniform float uViewH; // drawing buffer height in px
uniform float uSize;
uniform vec3 uBeamPos[${MAX_BEAMS}];
uniform vec3 uBeamDir[${MAX_BEAMS}];
uniform vec3 uBeamInfo[${MAX_BEAMS}]; // x: length, y: how lit the beam is 0..1, z: distance to target
varying float vAlpha;
void main() {
  // Slow bounded drift: no wrapping, no CPU work.
  vec3 drift = vec3(
    sin(uTime * (0.07 + aSeed.x * 0.06) + aSeed.y * 6.283),
    sin(uTime * (0.05 + aSeed.y * 0.05) + aSeed.z * 6.283) * 0.6,
    cos(uTime * (0.06 + aSeed.z * 0.06) + aSeed.x * 6.283)
  ) * ${DRIFT.toFixed(2)};
  vec3 world = position + drift;

  // Lit only inside a beam: soft cone around each light's axis.
  float lit = 0.0;
  for (int i = 0; i < ${MAX_BEAMS}; i++) {
    vec3 rel = world - uBeamPos[i];
    float along = dot(rel, uBeamDir[i]);
    float radial = length(rel - uBeamDir[i] * along);
    float radius = ${R0.toFixed(2)} + max(along, 0.0) * ${SPREAD.toFixed(2)};
    float inside = 1.0 - smoothstep(radius * 0.35, radius, radial);
    float span = smoothstep(0.0, 0.6, along) * (1.0 - smoothstep(uBeamInfo[i].x * 0.8, uBeamInfo[i].x, along));
    // Only the stretch of beam around the car: no specks out in the dark of the studio.
    float nearCar = 1.0 - smoothstep(${(NEAR * 0.6).toFixed(2)}, ${NEAR.toFixed(2)}, abs(along - uBeamInfo[i].z));
    lit = max(lit, inside * span * nearCar * uBeamInfo[i].y);
  }

  vec4 mv = viewMatrix * vec4(world, 1.0);
  gl_Position = projectionMatrix * mv;
  float dist = max(-mv.z, 0.001);
  float px = uSize * (0.5 + aSeed.w) * projectionMatrix[1][1] * uViewH * 0.5 / dist;
  gl_PointSize = clamp(px, 1.0, 24.0);

  float twinkle = 0.65 + 0.35 * sin(uTime * (0.6 + aSeed.w * 1.4) + aSeed.x * 40.0);
  float near = smoothstep(0.4, 1.6, dist);
  float floorFade = smoothstep(0.03, 0.3, world.y);
  // Motes smaller than a pixel dim instead of popping.
  vAlpha = lit * twinkle * near * floorFade * min(1.0, px);
}
`;

const FRAG = /* glsl */ `
uniform float uOpacity;
uniform vec3 uColor;
varying float vAlpha;
void main() {
  if (vAlpha <= 0.003) discard;
  vec2 c = gl_PointCoord - 0.5;
  float soft = 1.0 - smoothstep(0.0, 0.5, length(c));
  gl_FragColor = vec4(uColor * (soft * soft * vAlpha * uOpacity), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

interface TargetedLight extends THREE.Light {
  target?: THREE.Object3D;
}

/**
 * Dust motes that only show up inside the studio light beams. Positions are scattered once
 * inside each beam's cone; drift, twinkle and beam masking all happen in the vertex shader.
 */
export function createDust(ctx: SceneContext): Dust {
  const scene = ctx.scene;
  const beamPos: THREE.Vector3[] = [];
  const beamDir: THREE.Vector3[] = [];
  const beamInfo: THREE.Vector3[] = [];
  const beamLights: StudioLight[] = [];
  for (let i = 0; i < MAX_BEAMS; i++) {
    beamPos.push(new THREE.Vector3(0, 100, 0));
    beamDir.push(new THREE.Vector3(0, -1, 0));
    beamInfo.push(new THREE.Vector3(1, 0, 0));
  }

  // A beam per light that has a real position, aimed at its target (or at the car).
  const aim = new THREE.Vector3();
  const origin = new THREE.Vector3();
  for (const sl of ctx.lights) {
    if (beamLights.length >= MAX_BEAMS) break;
    const light = sl.light as TargetedLight;
    light.updateWorldMatrix(true, false);
    origin.setFromMatrixPosition(light.matrixWorld);
    if (light.target) {
      light.target.updateWorldMatrix(true, false);
      aim.setFromMatrixPosition(light.target.matrixWorld);
    } else {
      aim.set(0, 0.6, 0);
    }
    const dist = origin.distanceTo(aim);
    if (dist < 0.5) continue; // ambient / hemisphere style light sitting at the origin
    const b = beamLights.length;
    beamPos[b].copy(origin);
    beamDir[b].copy(aim).sub(origin).normalize();
    // The beam ends at its target or just above the floor, whichever comes first.
    let len = Math.min(dist * 1.1, MAX_BEAM_LENGTH);
    const dy = beamDir[b].y;
    if (dy < -1e-3) len = Math.min(len, (origin.y - FLOOR_CLEARANCE) / -dy);
    if (len < 1) continue; // light at or under the floor: no beam worth showing
    beamInfo[b].set(len, 0, dist);
    beamLights.push(sl);
  }

  const beams = beamLights.length;
  const count = beams > 0 ? COUNT : 0;
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 4);
  const u = new THREE.Vector3();
  const w = new THREE.Vector3();
  const p = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    const b = i % beams;
    const dir = beamDir[b];
    // Any two axes perpendicular to the beam.
    u.set(Math.abs(dir.y) > 0.9 ? 1 : 0, Math.abs(dir.y) > 0.9 ? 0 : 1, 0).cross(dir).normalize();
    w.copy(dir).cross(u);
    // Scatter only along the stretch near the target.
    const lo = Math.max(0.3, beamInfo[b].z - NEAR);
    const hi = Math.max(lo, Math.min(beamInfo[b].x * 0.95, beamInfo[b].z + NEAR));
    const along = lo + Math.random() * (hi - lo);
    const radius = (R0 + along * SPREAD) * Math.sqrt(Math.random());
    const ang = Math.random() * Math.PI * 2;
    p.copy(beamPos[b])
      .addScaledVector(dir, along)
      .addScaledVector(u, Math.cos(ang) * radius)
      .addScaledVector(w, Math.sin(ang) * radius);
    // Nothing is spawned in or under the floor (drift is covered by the shader's floor fade).
    if (p.y < FLOOR_CLEARANCE + DRIFT) p.y = FLOOR_CLEARANCE + DRIFT + Math.random() * 0.3;
    positions[i * 3] = p.x;
    positions[i * 3 + 1] = p.y;
    positions[i * 3 + 2] = p.z;
    seeds[i * 4] = Math.random();
    seeds[i * 4 + 1] = Math.random();
    seeds[i * 4 + 2] = Math.random();
    seeds[i * 4 + 3] = Math.random();
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));

  const uniforms = {
    uTime: { value: 0 },
    uViewH: { value: ctx.renderer.domElement.height },
    uSize: { value: 0.026 },
    uOpacity: { value: 0.26 },
    uColor: { value: new THREE.Color(1.0, 0.95, 0.86) },
    uBeamPos: { value: beamPos },
    uBeamDir: { value: beamDir },
    uBeamInfo: { value: beamInfo },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: VERT,
    fragmentShader: FRAG,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });

  const points = new THREE.Points(geometry, material);
  points.name = 'fx-dust';
  points.frustumCulled = false;
  points.renderOrder = 3;
  points.layers.set(1); // not in the floor mirror (CONTRACT rev 2, item 7)
  let enabled = true;
  points.visible = count > 0;
  scene.add(points);

  return {
    update(elapsed) {
      if (!enabled || count === 0) return;
      uniforms.uTime.value = elapsed;
      uniforms.uViewH.value = ctx.renderer.domElement.height;
      // Beams follow the real lights, so the dust appears as each light strikes in the intro.
      for (let i = 0; i < beams; i++) {
        const sl = beamLights[i];
        const lit = sl.baseIntensity > 0 ? sl.light.intensity / sl.baseIntensity : 0;
        beamInfo[i].y = lit < 0 ? 0 : lit > 1 ? 1 : lit;
      }
    },

    setEnabled(on) {
      enabled = on;
      points.visible = on && count > 0;
    },

    dispose() {
      scene.remove(points);
      geometry.dispose();
      material.dispose();
      beamLights.length = 0;
    },
  };
}
