# Brief: coder-scene (`src/scene/`)

Build `initScene()` returning the `SceneContext` in `src/types.ts`: the stage for a premium car reveal.
Mood: dark photo studio, glossy black floor, long soft reflections on paint.

## Task

- Renderer on `canvas#stage`: ACES filmic tone mapping, sRGB output, pixel ratio capped (2 on desktop, 1.5 or lower
  when `isMobile`), `powerPreference: 'high-performance'`.
- Procedural studio environment, no HDR files: build a small scene of emissive softbox panels (long overhead strip,
  side strips, a faint rim) and bake it with `PMREMGenerator.fromScene` into `scene.environment`. Dispose the generator.
- Studio lights exposed as `ctx.lights: StudioLight[]` (4-6 of them, named, e.g. overhead, key-left, key-right, rim,
  fill), each created at `baseIntensity`. Give each a visible emissive `panel` mesh where it makes sense. Another
  module (fx) dims them to 0 and snaps them on during the intro, so everything bright in frame must be driven by
  these lights/panels or by a single exposure-style control it can reach through them. One shadow-casting light at most
  (1024 map on desktop, off or 512 on mobile).
- Reflective floor: `ctx.floor`. A real mirror pass (three's `Reflector`, at reduced resolution, or your own) blended
  into a dark glossy floor with distance fade, with a shader that supports `ctx.floorUniforms`
  (`uRippleAmp`, `uRippleTime`, `uRippleOrigin`): a radial ripple that distorts the reflection lookup. At
  `uRippleAmp = 0` it is a clean mirror. On mobile fall back to a cheap non-mirror glossy floor (uniforms still exist).
- Fog matching the background so the floor fades to black.
- Postprocessing with three's `EffectComposer` (in `three/examples/jsm/postprocessing`): bloom (UnrealBloomPass,
  tuned so only lights/headlights glow), then ONE combined final shader pass doing vignette + subtle chromatic
  aberration whose strength rises with `Math.abs(scrollState.velocity)` (read from `src/shared/scroll`, smooth it),
  then output/tone-map correctly (OutputPass). On mobile: half-res bloom or none.
- You own the only render loop: `start()` runs `tick(dt, elapsed)` from `src/shared/ticker` then renders through the
  composer. Pause when the tab is hidden. `dt` clamped to 0.1.
- You own resize: renderer, camera aspect, composer, bloom, reflector target. Debounce is fine; handle DPR changes.
- `dispose()` releases everything (render targets, env map, geometries, materials, passes, listeners).
- The camera you create is moved by another module; just create it (fov ~35, near 0.1, far 200) at a sane default
  pose looking at the car at the origin (car is ~4.5 long on Z, 1.3 tall, tyres on y = 0).
- Budget: 60 fps on a laptop iGPU at 1440x900. Measure, and say in your report what you cut to get there.

## Rules (all agents)

- Read `CONTRACT.md`, `src/types.ts` and `src/shared/*.ts` first. They are the spec; the design is settled.
  Do not brainstorm, do not ask design questions, do not start subagents or other agents. Just build it.
- Edit only your own paths: `src/scene/`. Everything else is read-only, including package.json (no new dependencies).
- You are in a git worktree on branch `feat-coder-scene`. `node_modules` is a symlink to the main checkout; do not run npm install.
- No official Porsche crest, wordmark or logo. "911" as plain text is fine.
- Run `npm run build` before finishing and fix every error in your paths.
- Commit on your branch (`git add` only your paths). Do not merge, rebase, push or touch other branches.
- Do not make contract changes yourself. If you need one, code against what exists and request it in your report.
- When done or stuck: write your report to `/Users/ronakrupani/911-reveal/.reports/coder-scene.md`
  (summary, files changed, how to switch things off, known gaps, "Contract changes requested"), then run
  `hc send t7 "coder-scene: <done|stuck> - <one line> - report at .reports/coder-scene.md"`. Stay available afterwards for review fixes.
