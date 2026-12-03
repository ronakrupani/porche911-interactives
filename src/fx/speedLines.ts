import * as THREE from 'three';
import { scrollState } from '../shared/scroll';
import { revState } from '../shared/rev';
import { isMobile } from '../shared/env';

export interface SpeedLines {
  update(dt: number): void;
  setEnabled(on: boolean): void;
  dispose(): void;
}

const COUNT = isMobile ? 90 : 240;
/** Length of the tunnel along Z; lines wrap inside it. */
const TUNNEL = 18;
const FLOW_SPEED = 26; // units per second at |velocity| = 1
const MAX_STRETCH = 2.0;
const MAX_OPACITY = 0.18;

const VERT = /* glsl */ `
attribute vec4 aSeed; // x, y in the tunnel cross-section, z phase 0..1, w rank 0..1
uniform float uOffset;
uniform float uStretch; // signed trail length
uniform float uDensity; // lines with rank above this are hidden
uniform float uWidth;
varying float vAlpha;
varying float vSide;
void main() {
  float half_ = ${(TUNNEL / 2).toFixed(1)};
  float z = mod(aSeed.z * ${TUNNEL.toFixed(1)} + uOffset, ${TUNNEL.toFixed(1)}) - half_;
  // position.y: 0 = head, 1 = tail. Faster lines (low rank) are a little longer.
  float len = uStretch * (0.55 + 0.45 * (1.0 - aSeed.w));
  vec3 world = vec3(aSeed.x, aSeed.y, z + position.y * len);
  vec4 mv = viewMatrix * vec4(world, 1.0);
  // Ribbon: widen across the line, facing the camera.
  vec3 axis = normalize((viewMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz);
  vec3 side = cross(axis, normalize(mv.xyz));
  float sl = length(side);
  side = sl > 1e-4 ? side / sl : vec3(1.0, 0.0, 0.0);
  mv.xyz += side * position.x * uWidth;
  gl_Position = projectionMatrix * mv;

  float ends = smoothstep(half_, half_ * 0.55, abs(z));
  float near = smoothstep(0.6, 3.0, -mv.z);
  float shown = 1.0 - smoothstep(uDensity - 0.08, uDensity, aSeed.w);
  vAlpha = ends * near * shown * (1.0 - position.y); // fades towards the tail
  vSide = position.x * 2.0;
}
`;

const FRAG = /* glsl */ `
uniform float uOpacity;
uniform vec3 uColor;
varying float vAlpha;
varying float vSide;
void main() {
  float soft = 1.0 - vSide * vSide;
  gl_FragColor = vec4(uColor * (vAlpha * soft * soft * uOpacity), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/**
 * Streaks flowing past the car along Z. One instanced draw call, a fixed pool recycled by
 * wrapping in the vertex shader: the CPU only advances one offset per frame.
 */
export function createSpeedLines(scene: THREE.Scene): SpeedLines {
  const geometry = new THREE.InstancedBufferGeometry();
  // One quad: x = across (-0.5..0.5), y = along (0 head .. 1 tail).
  geometry.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, -0.5, 1, 0, 0.5, 1, 0]), 3),
  );
  geometry.setIndex([0, 1, 2, 2, 1, 3]);

  const seeds = new Float32Array(COUNT * 4);
  for (let i = 0; i < COUNT; i++) {
    // Upper half-ring around the car, clear of the bodywork.
    const a = Math.random() * Math.PI;
    const r = 2.2 + Math.random() * 3.6;
    seeds[i * 4] = Math.cos(a) * r;
    seeds[i * 4 + 1] = 0.08 + Math.sin(a) * r * 0.75;
    seeds[i * 4 + 2] = Math.random();
    seeds[i * 4 + 3] = i / COUNT;
  }
  geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
  geometry.instanceCount = COUNT;
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 2, 0), TUNNEL);

  const uniforms = {
    uOffset: { value: 0 },
    uStretch: { value: 0 },
    uDensity: { value: 0 },
    uWidth: { value: 0.014 },
    uOpacity: { value: 0 },
    uColor: { value: new THREE.Color(0.82, 0.88, 1.0) },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: VERT,
    fragmentShader: FRAG,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'fx-speed-lines';
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.renderOrder = 3;
  mesh.layers.set(1); // not in the floor mirror (CONTRACT rev 2, item 7)
  scene.add(mesh);

  let enabled = true;

  return {
    update(dt) {
      if (!enabled) return;
      // Driven by scroll speed or by the hold-to-rev control, whichever is stronger.
      // Revving always reads as driving forward.
      let v = scrollState.velocity;
      const rev = revState.amount;
      if (rev > (v < 0 ? -v : v)) v = rev;
      const speed = Math.min(1, Math.abs(v));
      // Ramp: nothing at rest, full by ~60 % of top scroll speed.
      let k = (speed - 0.04) / 0.56;
      k = k < 0 ? 0 : k > 1 ? 1 : k;
      k = k * k * (3 - 2 * k);
      if (k <= 0.002) {
        mesh.visible = false;
        return;
      }
      mesh.visible = true;
      // Scrolling down = the car drives forward (+Z), so the air streams towards -Z
      // and each streak trails behind its head, i.e. towards +Z.
      const dir = v < 0 ? -1 : 1;
      let off = uniforms.uOffset.value - v * FLOW_SPEED * dt;
      off %= TUNNEL;
      uniforms.uOffset.value = off;
      uniforms.uStretch.value = dir * (0.25 + k * MAX_STRETCH);
      uniforms.uDensity.value = 0.12 + 0.88 * k;
      uniforms.uOpacity.value = k * MAX_OPACITY;
    },

    setEnabled(on) {
      enabled = on;
      if (!on) mesh.visible = false;
    },

    dispose() {
      scene.remove(mesh);
      geometry.dispose();
      material.dispose();
    },
  };
}
