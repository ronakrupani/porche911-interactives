# Brief: coder-car (`src/car/`, `public/draco/`)

Build `loadCar(scene)` returning the `CarHandle` in `src/types.ts`, for a premium 911 reveal site.

## Task

- Load `/models/911.glb` with `GLTFLoader` + `DRACOLoader`. Copy the decoder from
  `node_modules/three/examples/jsm/libs/draco/gltf/` into `public/draco/` and point `setDecoderPath('/draco/')` at it.
  Emit `load:progress` on the bus as it downloads; emit ratio 1 when finished either way.
- The real model is being sourced by another agent and is NOT there yet. Until it arrives, and whenever the file is
  missing or fails to parse (note: Vite's dev server answers a missing file with index.html, so check the response /
  catch the parse error), use a **code-built stylized 911 placeholder**: fastback roofline, round headlights,
  wide rear haunches, ducktail spoiler, spoked wheels, glass, tail-light bar. Make it look intentional and handsome
  (lathe/extrude/bezier-profile geometry, not boxes), since it may ship. Keep it under ~40k triangles.
  `loadCar` never rejects.
- Structure the code so mapping a real model is one small table: a `mapModel(gltf)` step that takes lists of node-name
  patterns for wheels / headlights / taillights / body paint / glass and produces the same `CarHandle`. The orchestrator
  will send you the real node names later; then fill in the table. Normalise the model there too: face +Z, tyres on
  y = 0, centred, ~4.5 units long, and wrap each wheel in a pivot so `rotation.x` spins it about its axle.
- Paint: `MeshPhysicalMaterial` with clearcoat (clearcoatRoughness low, some metalness/flake feel).
  `setPaint(color)` tweens the colour with GSAP (~0.8 s, kill the previous tween) and emits `paint:change`.
- Headlights and taillights: own emissive `MeshStandardMaterial` per group, created at `emissiveIntensity = 0`,
  full-on value in `mesh.userData.baseEmissive`. Another module animates them.
- Shadows: set `castShadow` on the body/wheels; cheap is fine.
- Export nothing else that other modules must call; honour the CarHandle conventions in CONTRACT.md exactly
  (axes, wheel order, local-X spin).
- Provide an internal `dispose` path for geometries/materials/textures and the DRACO loader (call
  `dracoLoader.dispose()` after load).

## Rules (all agents)

- Read `CONTRACT.md`, `src/types.ts` and `src/shared/*.ts` first. They are the spec; the design is settled.
  Do not brainstorm, do not ask design questions, do not start subagents or other agents. Just build it.
- Edit only your own paths: `src/car/`, `public/draco/`. Everything else is read-only, including package.json (no new dependencies).
- You are in a git worktree on branch `feat-coder-car`. `node_modules` is a symlink to the main checkout; do not run npm install.
- No official Porsche crest, wordmark or logo. "911" as plain text is fine.
- Run `npm run build` before finishing and fix every error in your paths.
- Commit on your branch (`git add` only your paths). Do not merge, rebase, push or touch other branches.
- Do not make contract changes yourself. If you need one, code against what exists and request it in your report.
- When done or stuck: write your report to `/Users/ronakrupani/911-reveal/.reports/coder-car.md`
  (summary, files changed, how to switch things off, known gaps, "Contract changes requested"), then run
  `hc send t7 "coder-car: <done|stuck> - <one line> - report at .reports/coder-car.md"`. Stay available afterwards for review fixes.
