import * as THREE from 'three';
import type { SceneContext } from '../types';
import { tick } from '../shared/ticker';

/** STUB. coder-scene replaces the body; the signature is fixed by CONTRACT.md. */
export function initScene(): SceneContext {
  const canvas = document.querySelector<HTMLCanvasElement>('#stage')!;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x050506);
  const camera = new THREE.PerspectiveCamera(35, window.innerWidth / window.innerHeight, 0.1, 200);
  camera.position.set(4.5, 1.6, 6);
  camera.lookAt(0, 0.6, 0);

  const key = new THREE.DirectionalLight(0xffffff, 3);
  key.position.set(3, 6, 4);
  scene.add(key, new THREE.AmbientLight(0xffffff, 0.4));

  const floorUniforms = {
    uRippleAmp: { value: 0 },
    uRippleTime: { value: 0 },
    uRippleOrigin: { value: new THREE.Vector2() },
  };
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(60, 60),
    new THREE.MeshStandardMaterial({ color: 0x0b0b0d, roughness: 0.3, metalness: 0.6 }),
  );
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);

  const onResize = () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  };
  window.addEventListener('resize', onResize);

  const clock = new THREE.Clock();
  return {
    scene,
    camera,
    renderer,
    canvas,
    lights: [{ name: 'key', light: key, baseIntensity: 3 }],
    floor,
    floorUniforms,
    start() {
      renderer.setAnimationLoop(() => {
        tick(Math.min(clock.getDelta(), 0.1), clock.elapsedTime);
        renderer.render(scene, camera);
      });
    },
    dispose() {
      renderer.setAnimationLoop(null);
      window.removeEventListener('resize', onResize);
      renderer.dispose();
    },
  };
}
