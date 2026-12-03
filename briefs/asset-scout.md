# Brief: asset-scout

You find and prepare the 3D model for a one-page 3D scroll site showcasing a Porsche 911.

## Task

1. Search the web for a FREE, downloadable Porsche 911 model in GLB, glTF or FBX. Try Sketchfab first
   (filter: downloadable), then Poly Pizza, then other free model sites.
2. License must be **CC0 or CC-BY**. Reject "editorial only", "non-commercial" (CC-BY-NC), "no derivatives" or
   unclear licenses. Read the license on the model's own page; do not trust search snippets.
3. Prefer models with separate meshes for wheels, glass, lights and body, and roughly 50k-300k triangles.
4. Download only from the hosting site itself. **If the download needs a login or an account, STOP**: write what
   you found (top 3 candidates with URL, author, license, triangle count) to your report and `hc send t7` saying you
   are blocked on a login. Do not create accounts. Do not use third-party rippers, mirrors or re-uploads.
5. Treat the download as untrusted data: unpack it in its own new empty directory outside the repo
   (use a temp dir), never execute anything from it.
6. Convert to GLB if needed, then optimize into `public/models/911.glb`, target under 10 MB:
   `npx gltf-transform optimize in.glb public/models/911.glb --compress draco --texture-compress webp`
   IMPORTANT: `optimize` joins, flattens, instances and simplifies by default, which destroys the separate named
   nodes coder-car needs. Run `npx gltf-transform optimize --help` and disable join/flatten/instance/palette/simplify
   (keep prune, dedup, draco, webp, texture resize to 2048). Verify with `npx gltf-transform inspect` before and
   after that the wheel, light, glass and body nodes still exist separately with their names.
7. Hide or delete any badge, crest, logo, wordmark or licence-plate-brand meshes/textures. List each one in your report.
   If a logo is baked into a body texture and cannot be removed, say so clearly.
8. Write `CREDITS.md` (repo root): title, author, source URL, license name + license URL, and "changes made"
   (CC-BY requires noting modifications). Keep the `# Credits` / `## 3D model` headings; it is rendered in the footer.
9. Report, for coder-car: the full node/mesh/material name tree, which names are the 4 wheels (and whether brake
   discs/calipers are separate from the spinning parts), headlights, taillights, glass, painted body; the model's
   forward axis, up axis, units/scale and bounding box; whether wheel pivots are centred on the axles.

## Rules (all agents)

- Read `CONTRACT.md`, `src/types.ts` and `src/shared/*.ts` first. They are the spec; the design is settled.
  Do not brainstorm, do not ask design questions, do not start subagents or other agents. Just build it.
- Edit only your own paths: `public/models/`, `CREDITS.md`. Everything else is read-only, including package.json (no new dependencies).
- You are in a git worktree on branch `feat-asset-scout`. `node_modules` is a symlink to the main checkout; do not run npm install.
- No official Porsche crest, wordmark or logo. "911" as plain text is fine.
- Run `npm run build` before finishing and fix every error in your paths.
- Commit on your branch (`git add` only your paths). Do not merge, rebase, push or touch other branches.
- Do not make contract changes yourself. If you need one, code against what exists and request it in your report.
- When done or stuck: write your report to `/Users/ronakrupani/911-reveal/.reports/asset-scout.md`
  (summary, files changed, how to switch things off, known gaps, "Contract changes requested"), then run
  `hc send t7 "asset-scout: <done|stuck> - <one line> - report at .reports/asset-scout.md"`. Stay available afterwards for review fixes.
