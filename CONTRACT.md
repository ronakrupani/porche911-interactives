# CONTRACT

One-page 3D scroll site: a premium reveal of a 911. Vite + TypeScript + Three.js + GSAP ScrollTrigger. No React.
Target: 60 fps on a laptop. No official Porsche crest, wordmark or logo anywhere ("911" in plain text is fine).

## The rule

**You edit only the paths you own.** Everything else is read-only for you, including this file,
`src/main.ts`, `src/types.ts`, `src/shared/`, `package.json`, `vite.config.ts` and `tsconfig.json`.
If you need a change outside your paths (a new field, event, dependency, DOM id), do NOT make it:
put it in your report under "Contract changes requested" and code against what exists today.
Modules never import each other. They meet only in `src/main.ts`, `src/types.ts` and `src/shared/`.

## Ownership

| Agent | Branch | Owns |
|---|---|---|
| orchestrator | main | `src/main.ts`, `src/types.ts`, `src/shared/`, `CONTRACT.md`, `briefs/`, config files |
| asset-scout | feat-asset-scout | `public/models/`, `public/audio/`, `CREDITS.md` |
| coder-car | feat-coder-car | `src/car/`, `public/draco/` |
| coder-scene | feat-coder-scene | `src/scene/` |
| coder-camera | feat-coder-camera | `src/camera/` |
| coder-fx | feat-coder-fx | `src/fx/`, `src/audio/` |
| coder-overlay | feat-coder-overlay | `src/overlay/`, `index.html` |

## Module exports (signatures are fixed; types live in `src/types.ts`)

| Module | Export | Notes |
|---|---|---|
| `src/scene` | `initScene(): SceneContext` | Creates renderer on `canvas#stage`, scene, camera, studio, floor, post. Owns the one rAF loop: `start()` calls `tick(dt, elapsed)` from `src/shared/ticker` then renders. Owns resize. |
| `src/car` | `loadCar(scene: THREE.Scene): Promise<CarHandle>` | Adds the car to `scene`. Emits `load:progress`. Falls back to the code-built placeholder if `/models/911.glb` is missing or fails. Never rejects. |
| `src/camera` | `initCameraRig(camera: THREE.PerspectiveCamera, car: CarHandle): CameraRig` | The ONLY writer of `scrollState`, of the camera transform and of wheel rotation. Emits `section:enter`. |
| `src/fx` | `initFx(ctx: SceneContext, car: CarHandle): FxHandle` | Adds its own objects to `ctx.scene`. May animate `ctx.lights[*].light.intensity`, `ctx.floorUniforms`, and `emissiveIntensity` of the car's light materials. Emits `intro:done`. |
| `src/overlay` | `initOverlay(): OverlayHandle` | All DOM and CSS. Emits `loader:hidden`, `nav:goto`. `bindCar(car)` wires the paint swatches. |

`main.ts` call order: `initScene()` → `loadCar(scene)` (not awaited yet) → `initOverlay()` → `ctx.start()` →
await car → `initCameraRig(camera, car)` → `initFx(ctx, car)` → `overlay.bindCar(car)` → emit `load:done`.

## Car interface

`CarHandle { root, body, wheels[], headlights[], taillights[], setPaint(color) }`

- `root` faces **+Z**, up +Y, tyres on y = 0, centred on the origin, about 4.5 units long (1 unit = 1 m).
- `wheels` order: front-left, front-right, rear-left, rear-right. Consumers rely only on indices 0-1 being front and 2-3 rear.
  Each spins about its **local X** axis via `rotation.x`; positive = rolling forward (towards +Z).
- `headlights` / `taillights`: meshes whose material is a `MeshStandardMaterial` with an emissive colour,
  **created at `emissiveIntensity = 0`**, with the full-on value stored in `mesh.userData.baseEmissive` (number).
  fx tweens `emissiveIntensity` between 0 and that value. Light materials are not shared with other meshes.
- `setPaint(color)` tweens (~0.8 s) a clearcoat `MeshPhysicalMaterial` and emits `paint:change`.

## Shared runtime (`src/shared/`, read the files, they are short)

- `bus.ts`: typed events. `load:progress` (car), `load:done` (main), `loader:hidden` (overlay),
  `intro:done` (fx), `section:enter` (camera), `nav:goto` (overlay), `paint:change` (car).
- `scroll.ts`: `scrollState { progress 0..1, velocity ~-1..1 smoothed signed, section 0..5 }`. Camera writes; all read.
- `ticker.ts`: `onFrame((dt, elapsed) => ...)`. No module except scene may call `requestAnimationFrame`
  for rendering work. GSAP's own ticker is fine for tweens.
- `env.ts`: `reducedMotion`, `isMobile`.

## Sequence

1. Page loads: overlay shows the loading screen, driven by `load:progress`.
2. `load:done`: overlay fades the loader, then emits `loader:hidden`.
3. `loader:hidden`: fx runs the intro (black, lights snap on, headlights fade up), then emits `intro:done`.
   If the intro switch is off or `reducedMotion` is true, fx sets the final lit state and emits `intro:done` at once.
4. Until `intro:done`, overlay keeps scrolling locked (`html.is-locked`) and hero text hidden.
5. Scrolling: camera updates `scrollState` and emits `section:enter` when the active shot changes.

## DOM (overlay owns `index.html`, but these hooks are fixed)

- `canvas#stage`: fixed, full viewport, behind everything. Overlay must not intercept pointer events over empty areas.
- `#loader`: the loading screen.
- `main#scroll-root`: contains exactly six `section.shot`, each at least `100vh`, in this order:
  `#shot-hero`, `#shot-profile`, `#shot-wheel`, `#shot-rear`, `#shot-top`, `#shot-finale`, with `data-shot="0".."5"`.
  Camera scrubs one ScrollTrigger over `#scroll-root` (top top → bottom bottom).
- `footer#credits`: rendered from `CREDITS.md` (import it with `?raw`).

## Quality bar (reviewer checks these)

- `npm run build` passes (strict TS, no unused locals).
- No per-frame allocations in `onFrame` callbacks: no `new`, no array/object literals, no closures. Reuse scratch objects.
- Everything you create is released in your `dispose()`: geometries, materials, textures, render targets, listeners, GSAP tweens/ScrollTriggers, `onFrame` and `bus` subscriptions.
- Resize is handled (scene owns renderer/camera/composer size; others must not assume a fixed viewport).
- Mobile: use `isMobile` to cut pixel ratio, particle counts and post cost.
- `reducedMotion`: no large automatic motion; content still reachable.

## Revision 2 (after review) — these override anything above

1. **`CarHandle.body` contains only the paint meshes** (meshes using the paint material), parented in one group.
   Trim, glass, interior, lamps, plates and wheels live elsewhere under `root`. Consumers that need the car's size
   (camera poses, fx ranges) measure `Box3().setFromObject(car.body)`, NOT `car.root` (antenna/stray parts distort it).
2. **Left is +X** (car faces +Z). `wheels` = FL(+X), FR(-X), RL(+X), RR(-X).
3. `CarHandle.dispose?(): void` exists (optional in the type; car implements it).
4. Car sets `castShadow = true` on body and wheel meshes. Launch paint is `#b9bdc2` (overlay's first swatch, which
   starts pressed). The real model is true scale (4.29 m long): do not rescale it to 4.5.
5. **Lights: fx animates `light.intensity` only.** Scene derives panel brightness, `scene.environmentIntensity`,
   shadow strength and floor from `intensity / baseIntensity` every frame. Nobody else touches panels.
6. **`uRippleTime` is a free-running clock** that fx advances every frame and never resets.
7. **Layers.** Layer 0 = everything real. **Layer 1 = "not in the mirror"**: scene enables layer 1 on the main camera
   and renders the floor mirror with layer 0 only. fx puts dust, speed lines and sweep shells on layer 1.
8. **Framing rule (camera + overlay).** Viewport ≥ 900 px wide and landscape: every shot's copy block sits in the
   **left 38 %** of the viewport, vertically centred or lower; the camera frames the car centred in the **right 62 %**
   (its visual centre at 69 % of the width; use `camera.setViewOffset` or an equivalent look-at shift). Otherwise
   (narrow or portrait): copy occupies the **bottom 40 %**, the car is framed in the **top 60 %**. The profile dolly
   may let the car extend under the copy, but the copy then needs a soft scrim. Recompute on resize.
9. **`section:enter` is emitted when the camera's smoothed position arrives at the shot**, not on raw scroll.
10. **Intro failsafe lives in fx**: if `loader:hidden` has not arrived 6 s after `load:done`, fx finishes the intro
    (lit state + `intro:done`) itself. Overlay's own 10 s unlock stays as a last resort.
11. The model is a **1975 911 (930) Turbo**: copy must describe that car (whale-tail spoiler, turbocharged air-cooled
    3.0 l flat-six), with spec figures labelled illustrative. The shot ids stay as they are.

## Revision 3 — sound, and a smoother loader

1. **New module `src/audio/`, owned by coder-fx**: `initAudio(): AudioHandle` (see `src/types.ts`), called first in
   `main.ts`. Web Audio API only, no libraries. Silent and idle (no AudioContext running, no downloads) until bus
   `audio:toggle { on: true }`, which overlay emits **synchronously inside a click handler**; audio creates/resumes its
   AudioContext right there. Sound is OFF by default. Pauses when the tab is hidden. `reducedMotion` does not disable sound.
2. **Sound files: `public/audio/`, owned by asset-scout**, described by `public/audio/sounds.json`
   (`SoundManifest` in `src/types.ts`: key → `{ src, loop?, gain? }`, `src` like `/audio/engine-idle.mp3`).
   Keys: `engineIdle` (seamless loop), `engineRev` (a rev-up, or a higher-rpm loop), `ignition` (starter + catch),
   `lightSnap` (studio light/breaker clunk), `studioHum` (quiet room/ballast loop), `lampsOn`, `whoosh`, `uiTick`.
   Any key or file may be missing: audio must then synthesise a simple stand-in (oscillators/noise) or stay silent, never throw.
3. **What plays when** (audio module): `studioHum` loop from `loader:hidden`; `lightSnap` on each `fx:cue lightSnap`;
   `lampsOn` on `fx:cue lampsOn`; `ignition` then `engineIdle` loop at `intro:done`; engine pitch/volume follow
   `Math.abs(scrollState.velocity)` (playbackRate ramp, crossfade towards `engineRev`), smoothed in an `onFrame`
   callback with no allocations; `whoosh` on `section:enter` / `fx:cue sweep`; `uiTick` on `paint:change`.
   Master volume modest (about -12 dB), short fades on every start/stop, no clicks.
4. **New bus events**: `audio:toggle { on }` (overlay → audio), `fx:cue { name }` (fx → audio; fx emits them from its
   intro, sweep and pulse code).
5. **Overlay**: a sound toggle `button#sound-toggle` in the masthead (`aria-pressed`, label "Sound", off by default)
   that emits `audio:toggle`.
6. **Loader progress must be one smooth continuous sweep.** `load:progress` events are coarse (a 1.7 MB local file
   arrives in one or two chunks). The displayed percentage and needle never jump: they chase the real ratio with a
   rate limit (full sweep takes at least ~2.4 s, eased, needle with a little spring), reach 100 only after
   `load:done`, hold ~0.3 s, then fade. The total stays under about 3.5 s on a fast connection.

## Revision 4 — hold-to-rev finale, warmer studio, slower scroll (user requests)

1. **The finale's "Make it yours" block is replaced by a hold-to-rev control** (overlay). Press and hold
   `button#rev-control` (pointer, touch, or Space/Enter): overlay ramps `revState.amount` (new file
   `src/shared/rev.ts`, overlay is its only writer) from 0 towards 1 over ~2.2 s with a slightly uneven, engine-like
   rise, and lets it fall back over ~1.2 s on release. A large rev-counter dial (reuse the loader's dial language)
   and an rpm readout follow it; redline shakes the readout subtly. Works only after `intro:done`.
2. **Everyone reacts to `revState.amount`**, each inside its existing `onFrame` callback, no allocations:
   - camera: wheels spin up (adds to the scroll-driven spin), a slow push-in of a few percent and a tiny high-frequency
     shake that grows with `amount` (none when `reducedMotion`);
   - fx: speed lines use `max(|scrollState.velocity|, revState.amount)`, headlights/taillights flare above base with
     `amount`, floor ripple amplitude follows it;
   - audio: engine rpm/volume follow `max(|velocity|, amount)`, with a sharper response for rev than for scroll.
3. **Paint swatches move to a compact dock** `#paint-dock` fixed at the bottom-right (five small dots + the colour name
   on hover/focus), visible in every shot after `intro:done`. Same behaviour as before (`car.setPaint`, `aria-pressed`).
4. **Slower scroll**: overlay makes the page longer, hero 200vh and the other five shots 260vh each (finale may be
   taller); camera raises scrub smoothing (about 1.4 s) and keeps a clear held beat in the middle of every shot.
5. **Warmer studio** (scene): shift the softboxes/lights and baked environment from neutral white to a warm
   tungsten-leaning white (about 3600-4000 K on the keys and overhead, the rim may stay cooler for contrast). Subtle:
   silver paint should read warm silver, not yellow. Keep exposure where it is.
6. **Intro failsafe** (fx) is 15 s after `load:done`, not 6 s (slow machines reached it and skipped the intro).

## Revision 5 — user decisions given directly to coder-overlay

- Sound is **on by default**: overlay emits `audio:toggle { on: true }` on the first click or key press (browsers
  need that gesture), and `#sound-toggle` switches it off. This replaces "off by default" in Revision 3.
- The credits footer is compact, in columns.
