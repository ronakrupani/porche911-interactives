/**
 * Code-built stylised 911, used until (and whenever) /models/911.glb is unavailable.
 *
 * The body is two analytic lofts: a lower body (superellipse sections swept nose to tail) and a
 * narrower greenhouse/fastback on top. Because both surfaces are closed-form, everything else
 * (glass, lamps, arch lips, light bar, intakes) is sampled straight off them and sits flush.
 * Axes: +Z forward, +Y up, +X is the car's left. 1 unit = 1 m.
 */
import * as THREE from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { BuiltCar } from './built';
import { createFlakeTexture, createGlass, createLampMaterial, createPaint, tagLamp } from './materials';

const HALF = 2.25;
const AXLE_F = 1.27;
const AXLE_R = -1.18;
const WHEEL_F = { r: 0.335, w: 0.235, x: 0.772 };
const WHEEL_R = { r: 0.35, w: 0.295, x: 0.782 };
const ARCH_GAP = 0.042;
const ARCH_INNER_X = 0.42;
const N_TOP = 4.2;
const N_BOT = 5;
const CAB_Y = 0.6;
const CAB_N = 3.6;
const SKIN = 0.006;

type Keys = readonly (readonly [number, number])[];

/** Smooth interpolant through (x, y) keys (cubic Hermite, finite-difference tangents). */
function curve(keys: Keys): (x: number) => number {
  const n = keys.length;
  const xs = keys.map((k) => k[0]);
  const ys = keys.map((k) => k[1]);
  const ms = xs.map((_, i) => {
    const i0 = Math.max(0, i - 1);
    const i1 = Math.min(n - 1, i + 1);
    return (ys[i1] - ys[i0]) / (xs[i1] - xs[i0]);
  });
  return (x) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i];
    const t = (x - xs[i]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (
      (2 * t3 - 3 * t2 + 1) * ys[i] +
      (t3 - 2 * t2 + t) * h * ms[i] +
      (-2 * t3 + 3 * t2) * ys[i + 1] +
      (t3 - t2) * h * ms[i + 1]
    );
  };
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
/** Superellipse falloff: 1 at d = 0, 0 at d = 1. */
const sup = (d: number, p: number): number => Math.pow(Math.max(0, 1 - Math.pow(Math.abs(d), p)), 1 / p);

// ---- lower body -------------------------------------------------------------------------------

/** Centreline of the bonnet / shoulder / engine lid. */
const deck = curve([
  [-2.25, 0.84], [-2.0, 0.865], [-1.6, 0.895], [-1.18, 0.915], [-0.6, 0.893], [0.2, 0.86],
  [0.9, 0.82], [1.27, 0.785], [1.6, 0.735], [2.0, 0.65], [2.25, 0.6],
]);
const floorLine = curve([
  [-2.25, 0.38], [-1.9, 0.27], [-1.4, 0.175], [1.0, 0.16], [1.9, 0.19], [2.25, 0.27],
]);
/** Plan view: waisted at the doors, widest over the rear axle. */
const halfW = curve([
  [-2.25, 0.9], [-1.9, 0.935], [-1.18, 0.96], [-0.5, 0.905], [0.2, 0.88], [0.9, 0.9],
  [1.27, 0.915], [1.8, 0.89], [2.25, 0.87],
]);
/** How far the wing tops stand above the bonnet / lid. */
const crownAmp = curve([
  [-2.25, 0], [-1.85, 0], [-1.18, 0.025], [-0.4, 0], [0.5, 0], [0.9, 0.02], [1.3, 0.055],
  [1.9, 0.055], [2.25, 0.03],
]);

interface Section {
  a: number;
  yc: number;
  b: number;
  crown: number;
}
const S: Section = { a: 0, yc: 0, b: 0, crown: 0 };

function sectionAt(z: number, out: Section): Section {
  const dF = clamp01((z - 1.5) / 0.75);
  const dR = clamp01((-z - 1.7) / 0.55);
  const fw = dF > 0 ? sup(dF, 2.3) : sup(dR, 3.2);
  const fh = dF > 0 ? sup(dF, 3) : sup(dR, 6);
  const top = deck(z);
  const bot = floorLine(z);
  out.a = halfW(z) * fw;
  out.yc = (top + bot) / 2;
  out.b = ((top - bot) / 2) * fh;
  out.crown = crownAmp(z) * fh;
  return out;
}

const topAt = (s: Section, t: number): number =>
  s.yc +
  s.b * Math.pow(Math.max(0, 1 - Math.pow(t, N_TOP)), 1 / N_TOP) +
  s.crown * Math.exp(-(((t - 0.76) / 0.2) ** 2)) * (1 - Math.pow(t, 8));
const botAt = (s: Section, t: number): number =>
  s.yc - s.b * Math.pow(Math.max(0, 1 - Math.pow(t, N_BOT)), 1 / N_BOT);

/** Height of the body's upper surface at (z, x); -Infinity outside the plan outline. */
function bodyTopY(z: number, x: number): number {
  sectionAt(z, S);
  const t = Math.abs(x) / S.a;
  return t < 1 ? topAt(S, t) : -Infinity;
}

/** Half-width of the body skin at (z, y), i.e. x of the side surface. */
function bodyX(z: number, y: number): number {
  sectionAt(z, S);
  if (y < S.yc) {
    const r = (S.yc - y) / S.b;
    return r < 1 ? S.a * Math.pow(1 - Math.pow(r, N_BOT), 1 / N_BOT) : 0;
  }
  let lo = 0.8;
  let hi = 1;
  if (topAt(S, lo) < y) return S.a * lo;
  for (let i = 0; i < 22; i++) {
    const mid = (lo + hi) / 2;
    if (topAt(S, mid) > y) lo = mid;
    else hi = mid;
  }
  return S.a * lo;
}

function insideBody(z: number, x: number, y: number): boolean {
  sectionAt(z, S);
  const t = Math.abs(x) / S.a;
  return t < 1 && y < topAt(S, t) && y > botAt(S, t);
}

/** z of the nose (sign = 1) or tail (sign = -1) surface at (x, y). */
function faceZ(sign: number, x: number, y: number): number {
  let lo = sign * 1.45;
  let hi = sign * (HALF + 0.001);
  for (let i = 0; i < 26; i++) {
    const mid = (lo + hi) / 2;
    if (insideBody(mid, x, y)) lo = mid;
    else hi = mid;
  }
  return lo;
}

// ---- greenhouse -------------------------------------------------------------------------------

/** Roofline: raked screen, peak just behind the header, long fastback into the lid. */
const cabTop = curve([
  [-2.2, 0.8], [-2.05, 0.895], [-1.8, 0.95], [-1.4, 1.048], [-0.9, 1.178], [-0.4, 1.268], [-0.05, 1.292],
  [0.25, 1.25], [0.55, 1.1], [0.98, 0.8],
]);
const cabW = curve([
  [-2.2, 0.47], [-1.6, 0.6], [-1.0, 0.705], [-0.3, 0.772], [0.3, 0.78], [0.98, 0.74],
]);

function cabinY(z: number, x: number): number {
  const t = Math.abs(x) / cabW(z);
  if (t >= 1) return CAB_Y;
  return CAB_Y + (cabTop(z) - CAB_Y) * Math.pow(1 - Math.pow(t, CAB_N), 1 / CAB_N);
}
function cabinX(z: number, y: number): number {
  const r = clamp01((y - CAB_Y) / (cabTop(z) - CAB_Y));
  return cabW(z) * Math.pow(1 - Math.pow(r, CAB_N), 1 / CAB_N);
}
/** Writes the cabin-surface point (x, y, z) pushed outwards by `eps`. */
function cabinPoint(z: number, x: number, y: number, eps: number, out: THREE.Vector3): void {
  const a = cabW(z);
  const b = cabTop(z) - CAB_Y;
  const gx = (Math.sign(x) * Math.pow(Math.abs(x) / a, CAB_N - 1)) / a;
  const gy = Math.pow(Math.max(0, (y - CAB_Y) / b), CAB_N - 1) / b;
  const len = Math.hypot(gx, gy) || 1;
  out.set(x + (gx / len) * eps, y + (gy / len) * eps, z);
}

// ---- geometry helpers -------------------------------------------------------------------------

type SurfaceFn = (u: number, v: number, out: THREE.Vector3) => void;

/** A (nu x nv) quad grid sampled from `fn(u, v)`, u and v in 0..1. */
function grid(nu: number, nv: number, fn: SurfaceFn, flip = false): THREE.BufferGeometry {
  const count = (nu + 1) * (nv + 1);
  const pos = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const p = new THREE.Vector3();
  let k = 0;
  for (let i = 0; i <= nu; i++) {
    for (let j = 0; j <= nv; j++, k++) {
      fn(i / nu, j / nv, p);
      pos[k * 3] = p.x;
      pos[k * 3 + 1] = p.y;
      pos[k * 3 + 2] = p.z;
      uv[k * 2] = i / nu;
      uv[k * 2 + 1] = j / nv;
    }
  }
  const idx: number[] = [];
  for (let i = 0; i < nu; i++) {
    for (let j = 0; j < nv; j++) {
      const a = i * (nv + 1) + j;
      const b = a + nv + 1;
      if (flip) idx.push(a, a + 1, b, a + 1, b + 1, b);
      else idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/** For a ring-closed grid (v = 0 and v = 1 coincide): make the normals agree along the seam. */
function weldSeam(geo: THREE.BufferGeometry, nu: number, nv: number): void {
  const n = geo.getAttribute('normal') as THREE.BufferAttribute;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  for (let i = 0; i <= nu; i++) {
    const i0 = i * (nv + 1);
    const i1 = i0 + nv;
    a.fromBufferAttribute(n, i0).add(b.fromBufferAttribute(n, i1)).normalize();
    n.setXYZ(i0, a.x, a.y, a.z);
    n.setXYZ(i1, a.x, a.y, a.z);
  }
}

function bodyGeometry(): THREE.BufferGeometry {
  const nu = 100;
  const nv = 60;
  const s: Section = { a: 0, yc: 0, b: 0, crown: 0 };
  const geo = grid(
    nu,
    nv,
    (u, v, out) => {
      const z = -HALF * Math.cos(Math.PI * u);
      sectionAt(z, s);
      const phi = -Math.PI / 2 + 2 * Math.PI * v;
      const c = Math.cos(phi);
      const sn = Math.sin(phi);
      const t = Math.pow(Math.abs(c), 2 / (sn >= 0 ? N_TOP : N_BOT));
      out.set(Math.sign(c) * s.a * t, sn >= 0 ? topAt(s, t) : botAt(s, t), z);
    },
    true,
  );
  weldSeam(geo, nu, nv);
  return geo;
}

function cabinGeometry(): THREE.BufferGeometry {
  return grid(
    54,
    40,
    (u, v, out) => {
      const z = lerp(-2.2, 0.98, u);
      const phi = Math.PI * v;
      const c = Math.cos(phi);
      const t = Math.pow(Math.abs(c), 2 / CAB_N);
      out.set(Math.sign(c) * cabW(z) * t, CAB_Y + (cabTop(z) - CAB_Y) * Math.pow(Math.sin(phi), 2 / CAB_N), z);
    },
    true,
  );
}

// Side glass: the classic teardrop daylight opening, split by a B-pillar.
const DLO_REAR = -1.06;
const DLO_FRONT = 0.75;
const sideLo = (z: number): number => 0.838 + 0.018 * ((DLO_FRONT - z) / (DLO_FRONT - DLO_REAR));
function sideHi(z: number): number {
  const s = (z - DLO_REAR) / (DLO_FRONT - DLO_REAR);
  const lo = sideLo(z);
  const full = CAB_Y + 0.86 * (cabTop(z) - CAB_Y);
  const kFront = Math.sqrt(clamp01((1 - s) / 0.1));
  const kRear = Math.pow(clamp01(s / 0.45), 0.8);
  return lo + Math.max(0, full - lo) * kFront * kRear;
}
function sideGlass(side: number, z0: number, z1: number): THREE.BufferGeometry {
  return grid(Math.max(8, Math.round((z1 - z0) * 26)), 8, (u, v, out) => {
    const z = lerp(z0, z1, u);
    const y = lerp(sideLo(z), sideHi(z), v);
    cabinPoint(z, side * cabinX(z, y), y, SKIN, out);
  });
}

/** A rounded panel lying on the roof surface between two stations (screen, backlight, grille). */
function roofPanel(zA: number, zB: number, tMax: number, bow: number, eps = SKIN): THREE.BufferGeometry {
  return grid(20, 16, (u, v, out) => {
    const vv = 0.5 - 0.5 * Math.cos(Math.PI * v);
    const xs = (2 * u - 1) * sup(2 * vv - 1, 6);
    const z = lerp(zA, zB, vv) - bow * xs * xs * (1 - vv);
    const x = xs * tMax * cabW(z);
    cabinPoint(z, x, cabinY(z, x), eps, out);
  });
}

/** A panel lying on the nose (sign = 1) or tail (sign = -1) face. */
function facePanel(sign: number, xHalf: number, y0: number, y1: number, eps: number): THREE.BufferGeometry {
  return grid(40, 6, (u, v, out) => {
    const x = (2 * u - 1) * xHalf * sup(2 * v - 1, 3);
    const y = lerp(y0, y1, v);
    out.set(x, y, faceZ(sign, x, y) + sign * eps);
  });
}

function tailBarGeometry(): THREE.BufferGeometry {
  const xMax = 0.83;
  return grid(64, 4, (u, v, out) => {
    const x = (2 * u - 1) * xMax;
    const k = sup(2 * u - 1, 8);
    const y = 0.772 + (v - 0.5) * 0.05 * k;
    const bulge = 0.003 + 0.013 * Math.sin(Math.PI * v) * k;
    const side = x / 0.95;
    const len = Math.hypot(side, 1);
    out.set(x + (side / len) * bulge, y, faceZ(-1, x, y) - bulge / len);
  });
}

function ducktailGeometry(): THREE.BufferGeometry {
  const width = 1.24;
  const shape = new THREE.Shape();
  shape.moveTo(0, -0.02);
  shape.quadraticCurveTo(0.2, -0.004, 0.31, 0.074);
  shape.lineTo(0.324, 0.058);
  shape.lineTo(0.29, -0.04);
  shape.closePath();
  const raw = new THREE.ExtrudeGeometry(shape, { depth: width, steps: 26, bevelEnabled: false, curveSegments: 10 });
  raw.rotateY(Math.PI / 2); // shape X (rearwards) -> -Z, extrusion -> +X
  const pos = raw.getAttribute('position') as THREE.BufferAttribute;
  const z0 = -1.89;
  const yRef = 0.8;
  const tailCentre = faceZ(-1, 0, yRef);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) - width / 2;
    const ys = pos.getY(i);
    const xr = x / (width / 2);
    const k = 1 - Math.pow(Math.abs(xr), 5);
    const wrap = faceZ(-1, x * 0.97, yRef) - tailCentre;
    const z = z0 + pos.getZ(i) * (0.8 + 0.2 * k) + wrap;
    const zr = Math.max(z, -1.98);
    const base = Math.max(bodyTopY(zr, x), cabinY(zr, x));
    pos.setXYZ(i, x, base + (ys > 0 ? ys * k : ys), z);
  }
  const geo = toCreasedNormals(raw, Math.PI / 5);
  raw.dispose();
  return geo;
}

/** The black tub behind a wheel opening, cut to the body skin. */
function archLinerGeometry(side: number, zAxle: number, radius: number): THREE.BufferGeometry {
  const r = radius + 0.006;
  return grid(40, 3, (u, v, out) => {
    const phi = lerp(-0.3, Math.PI + 0.3, u);
    const z = zAxle + r * Math.cos(phi);
    const y = radius - ARCH_GAP + r * Math.sin(phi);
    const outer = Math.max(ARCH_INNER_X + 0.05, bodyX(z, y) - 0.002);
    out.set(side * lerp(outer, ARCH_INNER_X, v), y, z);
  });
}

function archLipGeometry(side: number, zAxle: number, radius: number): THREE.BufferGeometry {
  const r = radius + 0.006;
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 36; i++) {
    const phi = lerp(-0.28, Math.PI + 0.28, i / 36);
    const z = zAxle + r * Math.cos(phi);
    const y = radius - ARCH_GAP + r * Math.sin(phi);
    pts.push(new THREE.Vector3(side * (bodyX(z, y) + 0.002), y, z));
  }
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, 0.011, 5, false);
}

// ---- wheels -----------------------------------------------------------------------------------

interface WheelGeo {
  tyre: THREE.BufferGeometry;
  barrel: THREE.BufferGeometry;
  spokes: THREE.BufferGeometry;
  cap: THREE.BufferGeometry;
  disc: THREE.BufferGeometry;
  rimR: number;
}

/** All wheel parts are built around the X axis, outer face towards +X. */
function wheelGeometry(radius: number, width: number): WheelGeo {
  const w = width / 2;
  const rimR = radius * 0.735;
  const v2 = (x: number, y: number): THREE.Vector2 => new THREE.Vector2(x, y);
  const tyre = new THREE.LatheGeometry(
    [
      v2(rimR - 0.004, -w * 0.9), v2(rimR + 0.012, -w * 0.98), v2(radius - 0.04, -w), v2(radius - 0.014, -w * 0.9),
      v2(radius - 0.003, -w * 0.72), v2(radius, -w * 0.4), v2(radius, w * 0.4), v2(radius - 0.003, w * 0.72),
      v2(radius - 0.014, w * 0.9), v2(radius - 0.04, w), v2(rimR + 0.012, w * 0.98), v2(rimR - 0.004, w * 0.9),
    ],
    36,
  ).rotateZ(-Math.PI / 2);
  const barrel = new THREE.LatheGeometry(
    [
      v2(rimR - 0.03, -w * 0.9), v2(rimR, -w * 0.92), v2(rimR - 0.014, -w * 0.7), v2(rimR - 0.026, 0),
      v2(rimR - 0.014, w * 0.7), v2(rimR, w * 0.92), v2(rimR + 0.008, w * 0.97), v2(rimR - 0.006, w * 1.0),
      v2(rimR - 0.022, w * 0.9),
    ],
    36,
  ).rotateZ(-Math.PI / 2);

  // Five tapered spokes with scalloped webs between them.
  const star = new THREE.Shape();
  const hubR = rimR * 0.36;
  const tipR = rimR - 0.012;
  for (let k = 0; k < 5; k++) {
    const al = Math.PI / 2 + (k * 2 * Math.PI) / 5;
    const dx = Math.cos(al);
    const dy = Math.sin(al);
    const h0 = rimR * 0.16;
    const h1 = rimR * 0.085;
    const rx = hubR * dx + h0 * dy;
    const ry = hubR * dy - h0 * dx;
    if (k === 0) star.moveTo(rx, ry);
    star.lineTo(tipR * dx + h1 * dy, tipR * dy - h1 * dx);
    star.lineTo(tipR * dx - h1 * dy, tipR * dy + h1 * dx);
    star.lineTo(hubR * dx - h0 * dy, hubR * dy + h0 * dx);
    const an = al + (2 * Math.PI) / 5;
    const am = al + Math.PI / 5;
    star.quadraticCurveTo(
      hubR * 0.62 * Math.cos(am),
      hubR * 0.62 * Math.sin(am),
      hubR * Math.cos(an) + h0 * Math.sin(an),
      hubR * Math.sin(an) - h0 * Math.cos(an),
    );
  }
  const spokes = new THREE.ExtrudeGeometry(star, {
    depth: 0.022,
    bevelEnabled: true,
    bevelThickness: 0.007,
    bevelSize: 0.006,
    bevelSegments: 2,
    curveSegments: 6,
  })
    .rotateY(Math.PI / 2)
    .translate(w * 0.5, 0, 0);
  const cap = new THREE.LatheGeometry(
    [v2(0.0001, 0.032), v2(0.03, 0.03), v2(0.044, 0.022), v2(0.05, 0)],
    24,
  )
    .rotateZ(-Math.PI / 2)
    .translate(w * 0.5 + 0.024, 0, 0);
  const disc = new THREE.CylinderGeometry(rimR * 0.76, rimR * 0.76, 0.024, 36).rotateZ(-Math.PI / 2).translate(w * 0.18, 0, 0);
  return { tyre, barrel, spokes, cap, disc, rimR };
}

// ---- assembly ---------------------------------------------------------------------------------

export function buildPlaceholder(): BuiltCar {
  const root = new THREE.Group();
  root.name = 'car';
  // `body` holds only the painted panels (what fx sweeps light across); everything else is detail.
  const body = new THREE.Group();
  body.name = 'car-body';
  const details = new THREE.Group();
  details.name = 'car-details';
  root.add(body, details);

  const flakes = createFlakeTexture();
  const paint = createPaint(flakes);
  // Same paint, but with the four wheel openings punched out per fragment (pixel-exact arches).
  const paintCut = paint.clone();
  paintCut.name = 'car-paint-skin';
  paintCut.color = paint.color;
  const f = (n: number): string => n.toFixed(4);
  const archF = WHEEL_F.r + ARCH_GAP;
  const archR = WHEEL_R.r + ARCH_GAP;
  paintCut.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCarPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCarPos = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCarPos;')
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
        if (abs(vCarPos.x) > ${f(ARCH_INNER_X)}) {
          vec2 dF = vCarPos.zy - vec2(${f(AXLE_F)}, ${f(WHEEL_F.r)});
          vec2 dR = vCarPos.zy - vec2(${f(AXLE_R)}, ${f(WHEEL_R.r)});
          if (dot(dF, dF) < ${f(archF * archF)} || dot(dR, dR) < ${f(archR * archR)}) discard;
        }`,
      );
  };
  paintCut.customProgramCacheKey = () => 'car-paint-skin';

  const glass = createGlass(false);
  const trim = new THREE.MeshStandardMaterial({ color: 0x0b0b0c, roughness: 0.82, metalness: 0.1, side: THREE.DoubleSide });
  trim.name = 'car-trim';
  const chrome = new THREE.MeshStandardMaterial({ color: 0xd9dce0, roughness: 0.14, metalness: 1 });
  chrome.name = 'car-chrome';
  const rubber = new THREE.MeshStandardMaterial({ color: 0x0d0d0e, roughness: 0.88, metalness: 0 });
  rubber.name = 'car-tyre';
  const alloy = new THREE.MeshStandardMaterial({ color: 0xb4b8be, roughness: 0.26, metalness: 1, side: THREE.DoubleSide });
  alloy.name = 'car-alloy';
  const iron = new THREE.MeshStandardMaterial({ color: 0x4b4e53, roughness: 0.5, metalness: 0.9 });
  iron.name = 'car-brake-disc';
  const caliperMat = new THREE.MeshStandardMaterial({ color: 0xd4a900, roughness: 0.4, metalness: 0.3 });
  caliperMat.name = 'car-caliper';

  const add = (name: string, geo: THREE.BufferGeometry, mat: THREE.Material, shadow = false): THREE.Mesh => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.castShadow = shadow;
    (mat === paint || mat === paintCut ? body : details).add(mesh);
    return mesh;
  };

  // The arches exist only in this material's shader, so any other material drawn on this geometry
  // (fx's sweep shell) would paint across the wheel openings. fx skips meshes flagged noSweep.
  add('body-skin', bodyGeometry(), paintCut, true).userData.noSweep = true;
  add('greenhouse', cabinGeometry(), paint, true);
  add('ducktail', ducktailGeometry(), paint, true);

  add('windscreen', roofPanel(0.9, 0.345, 0.7, 0.1), glass);
  add('backlight', roofPanel(-0.56, -1.36, 0.66, 0), glass);
  add('engine-grille', roofPanel(-1.47, -1.72, 0.62, 0, 0.004), trim);
  for (const side of [1, -1]) {
    add('door-glass', sideGlass(side, -0.36, DLO_FRONT), glass);
    add('quarter-glass', sideGlass(side, DLO_REAR, -0.43), glass);
  }
  add('front-intake', facePanel(1, 0.6, 0.31, 0.405, 0.004), trim);
  add('rear-valance', facePanel(-1, 0.64, 0.385, 0.475, 0.004), trim);

  // Wheel openings: liner tub, back plate and a painted lip around each.
  for (const [zAxle, spec] of [[AXLE_F, WHEEL_F], [AXLE_R, WHEEL_R]] as const) {
    const archRadius = spec.r + ARCH_GAP;
    for (const side of [1, -1]) {
      add('arch-liner', archLinerGeometry(side, zAxle, archRadius), trim);
      const plate = add('arch-plate', new THREE.CircleGeometry(archRadius + 0.02, 24, -0.3, Math.PI + 0.6), trim);
      plate.rotation.y = Math.PI / 2;
      plate.position.set(side * ARCH_INNER_X, spec.r, zAxle);
      add('arch-lip', archLipGeometry(side, zAxle, archRadius), paint, true);
    }
  }

  // Lamps: round lenses let into the front wings; one full-width bar across the tail.
  const headlights: THREE.Mesh[] = [];
  const lensGeo = new THREE.SphereGeometry(1, 22, 12);
  const bezelGeo = new THREE.TorusGeometry(1, 0.07, 6, 32);
  const nrm = new THREE.Vector3();
  const xAxis = new THREE.Vector3();
  const yAxis = new THREE.Vector3();
  const basis = new THREE.Matrix4();
  for (const side of [1, -1]) {
    const x = side * 0.615;
    const z = 1.97;
    const e = 0.01;
    const y = bodyTopY(z, x);
    nrm
      .set(-(bodyTopY(z, x + e) - bodyTopY(z, x - e)) / (2 * e), 1, -(bodyTopY(z + e, x) - bodyTopY(z - e, x)) / (2 * e))
      .normalize();
    xAxis.set(1, 0, 0).addScaledVector(nrm, -nrm.x).normalize();
    yAxis.crossVectors(nrm, xAxis);
    basis.makeBasis(xAxis, yAxis, nrm);

    const lens = new THREE.Mesh(lensGeo, createLampMaterial('head'));
    lens.name = side > 0 ? 'headlight-left' : 'headlight-right';
    lens.quaternion.setFromRotationMatrix(basis);
    lens.scale.set(0.128, 0.152, 0.055);
    lens.position.set(x, y, z).addScaledVector(nrm, -0.024);
    tagLamp(lens, 'head');
    details.add(lens);
    headlights.push(lens);

    const bezel = add('headlight-bezel', bezelGeo, chrome);
    bezel.quaternion.copy(lens.quaternion);
    bezel.scale.set(0.124, 0.147, 0.124);
    bezel.position.set(x, y, z).addScaledVector(nrm, 0.002);
  }

  const tailBar = new THREE.Mesh(tailBarGeometry(), createLampMaterial('tail'));
  tailBar.name = 'taillight-bar';
  tailBar.material.side = THREE.DoubleSide;
  tagLamp(tailBar, 'tail');
  details.add(tailBar);

  // Door mirrors and tailpipes.
  const mirrorGeo = new THREE.SphereGeometry(1, 16, 10);
  const stalkGeo = new THREE.CylinderGeometry(0.012, 0.018, 1, 8);
  const pipeGeo = new THREE.CylinderGeometry(0.046, 0.046, 0.12, 20, 1, true).rotateX(Math.PI / 2);
  const up = new THREE.Vector3(0, 1, 0);
  const from = new THREE.Vector3();
  const to = new THREE.Vector3();
  for (const side of [1, -1]) {
    const head = add('mirror', mirrorGeo, paint, true);
    head.scale.set(0.1, 0.06, 0.05);
    head.position.set(side * 0.945, 0.935, 0.6);
    from.set(side * (cabinX(0.62, 0.87) - 0.02), 0.87, 0.62);
    to.set(side * 0.9, 0.925, 0.605);
    const stalk = add('mirror-stalk', stalkGeo, trim);
    stalk.position.copy(from).add(to).multiplyScalar(0.5);
    stalk.scale.y = from.distanceTo(to);
    stalk.quaternion.setFromUnitVectors(up, to.sub(from).normalize());

    const pipe = add('tailpipe', pipeGeo, chrome);
    pipe.material = chrome;
    pipe.position.set(side * 0.33, 0.425, faceZ(-1, 0.33, 0.425) + 0.03);
  }
  chrome.side = THREE.DoubleSide;

  // Wheels: pivot at the axle, aligned with the car, so rotation.x rolls the wheel.
  const wheels: THREE.Object3D[] = [];
  const caliperGeo = new THREE.BoxGeometry(0.06, 0.14, 0.06);
  for (const [zAxle, spec] of [[AXLE_F, WHEEL_F], [AXLE_R, WHEEL_R]] as const) {
    const g = wheelGeometry(spec.r, spec.w);
    for (const side of [1, -1]) {
      const pivot = new THREE.Group();
      pivot.name = `wheel-${zAxle > 0 ? 'front' : 'rear'}-${side > 0 ? 'left' : 'right'}`;
      pivot.position.set(side * spec.x, spec.r, zAxle);
      const face = new THREE.Group();
      face.rotation.y = side > 0 ? 0 : Math.PI; // outer face away from the car
      pivot.add(face);
      const part = (geo: THREE.BufferGeometry, mat: THREE.Material, shadow: boolean): void => {
        const mesh = new THREE.Mesh(geo, mat);
        mesh.castShadow = shadow;
        face.add(mesh);
      };
      part(g.tyre, rubber, true);
      part(g.barrel, alloy, true);
      part(g.spokes, alloy, true);
      part(g.cap, chrome, true);
      part(g.disc, iron, true);
      root.add(pivot);
      wheels.push(pivot);

      // The caliper does not turn with the wheel, so it lives on the body.
      const caliper = add('caliper', caliperGeo, caliperMat);
      const lead = zAxle > 0 ? -1 : 1;
      caliper.position.set(side * (spec.x + spec.w * 0.2), spec.r + 0.03, zAxle + lead * g.rimR * 0.6);
      caliper.rotation.x = lead * -0.18;
    }
  }

  return { root, body, wheels, headlights, taillights: [tailBar], paintColor: paint.color, extras: new Set() };
}
