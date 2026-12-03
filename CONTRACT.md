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
| asset-scout | feat-asset-scout | `public/models/`, `CREDITS.md` |
| coder-car | feat-coder-car | `src/car/`, `public/draco/` |
| coder-scene | feat-coder-scene | `src/scene/` |
| coder-camera | feat-coder-camera | `src/camera/` |
| coder-fx | feat-coder-fx | `src/fx/` |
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
