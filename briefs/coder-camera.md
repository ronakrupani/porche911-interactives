# Brief: coder-camera (`src/camera/`)

Build `initCameraRig(camera, car)` returning `CameraRig`: a GSAP ScrollTrigger camera rig that makes scrolling feel
like a directed car commercial. The car sits at the origin facing +Z, ~4.5 long, ~1.85 wide, ~1.3 tall, tyres on y = 0.

## Task

- One master GSAP timeline scrubbed by a single ScrollTrigger over `#scroll-root` (start `top top`, end
  `bottom bottom`, smoothed scrub). Six shots, one per `section.shot` (`data-shot` 0..5):
  1. hero: 3/4 front
  2. profile: side profile with a dolly track along the car's length
  3. wheel: low close-up on a front wheel
  4. rear: rear 3/4 on the ducktail
  5. top: top-down orbit
  6. finale: hero pull-back, wide
- Drive camera position AND look-at target (and fov where it helps) from the timeline, with eased transitions between
  shots and a held/slow-moving beat inside each shot. Derive poses from the car's bounding box
  (`Box3().setFromObject(car.root)`, computed once) so they survive a model swap. Portrait/mobile aspect: pull back
  so the car stays in frame; recompute on resize.
- You are the ONLY writer of `scrollState` (`src/shared/scroll`): `progress`, `section`, and `velocity`
  (ScrollTrigger `getVelocity()`, normalised to about -1..1, smoothed, decaying to 0 when idle).
  Emit `section:enter` on the bus when the active shot changes (and once for shot 0 at start).
- Layered on top, in an `onFrame` callback (`src/shared/ticker`), without fighting the timeline (apply as offsets to
  a base pose the timeline writes): idle drift (slow breathing sway), mouse-parallax tilt (damped; skip on touch).
- Wheel spin tied to scroll velocity: integrate `rotation.x` on `car.wheels` from the smoothed velocity, with inertia.
- Listen for `nav:goto` and implement `goTo(index)` by scrolling to that section (GSAP ScrollToPlugin ships with
  gsap, or `window.scrollTo` with smooth behaviour).
- Before `intro:done` hold the hero pose (a slow push-in is welcome) and ignore scroll input for the camera.
- `reducedMotion`: no drift, no parallax, scrub without smoothing; shots still change with scroll.
- No per-frame allocations: preallocated Vector3 scratch objects only. `dispose()` kills the ScrollTrigger,
  timeline, listeners, and subscriptions. Call `ScrollTrigger.refresh()` after `load:done`/fonts so heights are right.
- The section DOM is built by another agent; today's `index.html` has the six empty sections, which is all you need.

## Rules (all agents)

- Read `CONTRACT.md`, `src/types.ts` and `src/shared/*.ts` first. They are the spec; the design is settled.
  Do not brainstorm, do not ask design questions, do not start subagents or other agents. Just build it.
- Edit only your own paths: `src/camera/`. Everything else is read-only, including package.json (no new dependencies).
- You are in a git worktree on branch `feat-coder-camera`. `node_modules` is a symlink to the main checkout; do not run npm install.
- No official Porsche crest, wordmark or logo. "911" as plain text is fine.
- Run `npm run build` before finishing and fix every error in your paths.
- Commit on your branch (`git add` only your paths). Do not merge, rebase, push or touch other branches.
- Do not make contract changes yourself. If you need one, code against what exists and request it in your report.
- When done or stuck: write your report to `/Users/ronakrupani/911-reveal/.reports/coder-camera.md`
  (summary, files changed, how to switch things off, known gaps, "Contract changes requested"), then run
  `hc send t7 "coder-camera: <done|stuck> - <one line> - report at .reports/coder-camera.md"`. Stay available afterwards for review fixes.
