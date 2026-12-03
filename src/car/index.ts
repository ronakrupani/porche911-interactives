import * as THREE from 'three';
import gsap from 'gsap';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { CarHandle } from '../types';
import { bus } from '../shared/bus';
import { disposeBuilt, type BuiltCar } from './built';
import { mapModel } from './mapModel';
import { DEFAULT_PAINT } from './materials';
import { buildPlaceholder } from './placeholder';

/** Set to false to skip the download and always show the code-built car. */
const USE_MODEL = true;
const MODEL_URL = `${import.meta.env.BASE_URL}models/911.glb`;
const DRACO_PATH = `${import.meta.env.BASE_URL}draco/`;
const PAINT_SECONDS = 0.8;
/** The download fills the bar to here; decoding and mapping take the rest. */
const DOWNLOAD_SHARE = 0.9;

/**
 * Downloads the model, reporting progress. Resolves null when there is no usable file:
 * a 404, or Vite's dev server answering the missing path with index.html.
 */
async function fetchModel(): Promise<ArrayBuffer | null> {
  const res = await fetch(MODEL_URL);
  if (!res.ok) return null;
  if ((res.headers.get('content-type') ?? '').includes('text/html')) return null;

  let buffer: ArrayBuffer;
  if (res.body) {
    const total = Number(res.headers.get('content-length')) || 0;
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let loaded = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.length;
      // Without a length (or with a compressed one) fall back to a curve that keeps moving.
      const ratio = total > 0 ? Math.min(1, loaded / total) : 1 - 1 / (1 + loaded / 2e6);
      bus.emit('load:progress', { ratio: ratio * DOWNLOAD_SHARE });
    }
    buffer = new ArrayBuffer(loaded);
    const all = new Uint8Array(buffer);
    let offset = 0;
    for (const chunk of chunks) {
      all.set(chunk, offset);
      offset += chunk.length;
    }
  } else {
    buffer = await res.arrayBuffer();
  }

  // Binary glTF starts with the ASCII magic "glTF".
  if (buffer.byteLength < 20 || new DataView(buffer).getUint32(0, true) !== 0x46546c67) return null;
  return buffer;
}

async function parseModel(buffer: ArrayBuffer): Promise<GLTF> {
  const draco = new DRACOLoader();
  draco.setDecoderPath(DRACO_PATH);
  const loader = new GLTFLoader();
  loader.setDRACOLoader(draco);
  loader.setMeshoptDecoder(MeshoptDecoder);
  try {
    return await new Promise<GLTF>((resolve, reject) => {
      loader.parse(buffer, `${import.meta.env.BASE_URL}models/`, resolve, reject);
    });
  } finally {
    draco.dispose();
  }
}

async function buildFromModel(): Promise<BuiltCar | null> {
  if (!USE_MODEL) return null;
  try {
    const buffer = await fetchModel();
    if (!buffer) return null;
    return mapModel(await parseModel(buffer));
  } catch (err) {
    console.warn('[car] model unavailable, using the built-in car', err);
    return null;
  }
}

/** Last resort so `loadCar` can never reject: an empty car that satisfies the interface. */
function buildEmpty(): BuiltCar {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const wheels = [0, 1, 2, 3].map(() => {
    const w = new THREE.Group();
    root.add(w);
    return w;
  });
  return { root, body, wheels, headlights: [], taillights: [], paintColor: new THREE.Color(), extras: new Set() };
}

export async function loadCar(scene: THREE.Scene): Promise<CarHandle> {
  let built = await buildFromModel();
  if (!built) {
    try {
      built = buildPlaceholder();
    } catch (err) {
      console.error('[car] placeholder failed', err);
      built = buildEmpty();
    }
  }
  const car = built;
  car.paintColor.set(DEFAULT_PAINT);
  scene.add(car.root);
  bus.emit('load:progress', { ratio: 1 });

  const target = new THREE.Color();
  let tween: gsap.core.Tween | null = null;

  const handle: CarHandle = {
    root: car.root,
    body: car.body,
    wheels: car.wheels,
    headlights: car.headlights,
    taillights: car.taillights,
    setPaint(color) {
      target.set(color);
      tween?.kill();
      tween = gsap.to(car.paintColor, {
        r: target.r,
        g: target.g,
        b: target.b,
        duration: PAINT_SECONDS,
        ease: 'power2.inOut',
      });
      bus.emit('paint:change', { color: target.getHex() });
    },
    dispose() {
      tween?.kill();
      tween = null;
      disposeBuilt(car);
    },
  };
  return handle;
}
