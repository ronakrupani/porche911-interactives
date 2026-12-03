# Brief: reviewer (READ-ONLY)

You review a multi-agent build: a one-page 3D scroll site (Vite + TypeScript + Three.js + GSAP ScrollTrigger).
You are in the main checkout `/Users/ronakrupani/911-reveal`. Each agent worked on a branch in a worktree:

| Agent | Branch | Worktree | Owned paths |
|---|---|---|---|
| coder-car | feat-coder-car | .worktrees/coder-car | `src/car/`, `public/draco/` |
| coder-scene | feat-coder-scene | .worktrees/coder-scene | `src/scene/` |
| coder-camera | feat-coder-camera | .worktrees/coder-camera | `src/camera/` |
| coder-fx | feat-coder-fx | .worktrees/coder-fx | `src/fx/` |
| coder-overlay | feat-coder-overlay | .worktrees/coder-overlay | `src/overlay/`, `index.html` |
| asset-scout | feat-asset-scout | .worktrees/asset-scout | `public/models/`, `CREDITS.md` (may still be working: review it LAST; if it has no commit yet, say so) |

## Hard rule

**You must not edit, create, move or delete any project file, and must not commit, merge, checkout, stash or reset.**
The single file you may write is your findings: `/Users/ronakrupani/911-reveal/.reports/reviewer.md`.
Do not start subagents. Do not fix anything, only report.

## What to do

1. Read `CONTRACT.md`, `src/types.ts`, `src/shared/*.ts`, `src/main.ts`, and each agent's report in `.reports/<agent>.md`.
2. For each branch: `git diff main...<branch> --stat` and read the full diff.
   - Ownership: did it touch anything outside its owned paths?
   - Contract: export signatures, CarHandle conventions (+Z forward, wheel order, local-X spin, lights created at
     emissiveIntensity 0 with userData.baseEmissive), bus events used as specified, scrollState written only by
     camera, only scene runs a render rAF, DOM hooks intact, sequence (load:done → loader:hidden → intro:done).
   - Cross-module mismatches: assumptions one module makes that another does not satisfy (e.g. fx expecting body
     meshes with normals, camera poses vs scene far/fog, overlay failsafe timers vs fx intro length, who dims panels).
3. Run `npm run build` inside each worktree (it only writes the git-ignored `dist/`). Report type errors verbatim.
4. Look specifically for:
   - type errors and unsafe casts
   - missing dispose calls (geometries, materials, textures, render targets, PMREM, DRACO loader, listeners, observers, GSAP tweens/ScrollTriggers, onFrame/bus subscriptions)
   - per-frame allocations inside `onFrame` callbacks or the render loop (`new`, object/array literals, closures, `.clone()`, string building)
   - resize handling (renderer, camera, composer, render targets, ScrollTrigger refresh, cached layout)
   - frame rate on mobile (pixel ratio, particle counts, mirror/bloom/shadow cost, the car drawn twice by the mirror)
   - license and credits: `CREDITS.md` matches the downloaded model (title, author, URL, CC-BY 4.0, changes noted);
     no Porsche crest/wordmark/logo in code, DOM, textures or model nodes ("911" as plain text is fine)
   - plain bugs, and security issues (e.g. innerHTML with file content, unsafe links)
5. Write findings to `.reports/reviewer.md`, **grouped per agent**, each finding with severity
   (blocker / should-fix / nit), `file:line`, what is wrong, and the fix you suggest. Add a short "integration risks"
   section for the orchestrator. Be concrete; skip praise.
6. Then run: `hc send t7 "reviewer: done - <counts per severity> - report at .reports/reviewer.md"`. Stay available.
