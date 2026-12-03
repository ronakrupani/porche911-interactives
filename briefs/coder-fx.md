# Brief: coder-fx (`src/fx/`)

Build `initFx(ctx, car)` returning `FxHandle`: the effects layer of a premium 911 reveal. Tasteful, cinematic,
cheap. The car is at the origin facing +Z, ~4.5 long, tyres on y = 0.

## Effects (each behind its `FxSwitches` flag, togglable at runtime via `set()`)

1. `intro`: starts on bus `loader:hidden`. Black: all `ctx.lights[*].light.intensity` at 0 (and their `panel`
   emissive off), then the studio lights snap on one by one with a short fluorescent flicker each (GSAP timeline,
   ~2.5 s total), then headlights and taillights fade up to `userData.baseEmissive`. Then emit `intro:done`.
   Set the dark state synchronously inside `initFx` so there is no lit flash before the intro.
   If `intro` is off or `reducedMotion` is true: set the final lit state and emit `intro:done` immediately on `loader:hidden`.
2. `lightSweep`: a soft bright streak that travels along the paint, nose to tail, on each `section:enter` and every
   several seconds while idle. Your own additive object(s) near the body (e.g. a moving thin area/spot light or a
   camera-facing additive streak mesh hugging the car bounds); do not modify the car's materials.
3. `speedLines`: streak particles that flow past the car along Z, with count/length/opacity ramping with
   `Math.abs(scrollState.velocity)` and direction following its sign. One `InstancedMesh` or one `Points`/`LineSegments`
   with preallocated typed arrays; a fixed pool, recycled.
4. `floorRipple`: drive `ctx.floorUniforms` (`uRippleAmp`, `uRippleTime`, `uRippleOrigin`): a pulse on each
   `section:enter` that decays, plus a little amplitude proportional to scroll speed. The floor shader belongs to
   another module; you only write these three uniforms.
5. `dust`: slow drifting dust motes that are visible only inside the light beams (soft additive points, size
   attenuation, fade by distance to a few beam volumes derived from `ctx.lights` positions). Pooled, shader-animated
   where possible so the CPU does nothing per mote.
6. `headlightPulse`: on each `section:enter`, pulse headlight (and subtly taillight) `emissiveIntensity` above base
   and settle back. Never before `intro:done`.

## Requirements

- Every effect has an off switch that really stops its work (hidden + skipped in the frame callback) and can be
  turned back on. Sensible defaults: all on; with `reducedMotion` only static lit state (no sweep, lines, ripple, pulse).
- **No per-frame allocation**: pools and scratch objects created once; no `new`, no literals, no closures inside
  `onFrame` callbacks. Use `onFrame` from `src/shared/ticker`, never your own rAF.
- `isMobile`: halve (or more) particle counts; skip dust if needed.
- `dispose()` releases geometries, materials, textures, timelines, bus and ticker subscriptions, and removes your objects.
- You may animate only: your own objects, `ctx.lights[*].light.intensity` and their `panel` material,
  `ctx.floorUniforms`, and `emissiveIntensity` of `car.headlights` / `car.taillights` materials.
  Today's scene and car are stubs (one light, a box car with 4 lamp spheres); code against the types, not the stubs:
  any number of lights, `panel` may be undefined, light arrays may be empty.

## Rules (all agents)

- Read `CONTRACT.md`, `src/types.ts` and `src/shared/*.ts` first. They are the spec; the design is settled.
  Do not brainstorm, do not ask design questions, do not start subagents or other agents. Just build it.
- Edit only your own paths: `src/fx/`. Everything else is read-only, including package.json (no new dependencies).
- You are in a git worktree on branch `feat-coder-fx`. `node_modules` is a symlink to the main checkout; do not run npm install.
- No official Porsche crest, wordmark or logo. "911" as plain text is fine.
- Run `npm run build` before finishing and fix every error in your paths.
- Commit on your branch (`git add` only your paths). Do not merge, rebase, push or touch other branches.
- Do not make contract changes yourself. If you need one, code against what exists and request it in your report.
- When done or stuck: write your report to `/Users/ronakrupani/911-reveal/.reports/coder-fx.md`
  (summary, files changed, how to switch things off, known gaps, "Contract changes requested"), then run
  `hc send t7 "coder-fx: <done|stuck> - <one line> - report at .reports/coder-fx.md"`. Stay available afterwards for review fixes.
