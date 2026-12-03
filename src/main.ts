// The ONLY integration point. Modules never import each other; they meet here and in src/shared.
import { initScene } from './scene';
import { loadCar } from './car';
import { initCameraRig } from './camera';
import { initFx } from './fx';
import { initOverlay } from './overlay';
import { initAudio } from './audio';
import { bus } from './shared/bus';

async function boot(): Promise<void> {
  initAudio(); // silent until the user switches sound on (audio:toggle)
  const ctx = initScene();
  const carReady = loadCar(ctx.scene); // starts the download; emits load:progress
  const overlay = initOverlay(); // loading screen is live while the car downloads
  ctx.start();

  const car = await carReady;
  initCameraRig(ctx.camera, car);
  initFx(ctx, car);
  overlay.bindCar(car);
  bus.emit('load:done');
}

boot().catch((err) => {
  console.error('[911] boot failed', err);
});
