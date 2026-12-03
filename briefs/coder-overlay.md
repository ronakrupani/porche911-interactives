# Brief: coder-overlay (`src/overlay/`, `index.html`)

Build `initOverlay()` returning `OverlayHandle`: all the DOM, typography and CSS over a full-screen WebGL canvas
showing a 911 in a dark studio. It should read like a premium car-launch page: restrained, confident, lots of air,
large display type, small uppercase labels, fine hairlines. Dark theme. No webfont downloads from third parties;
use a refined system font stack (or self-contained CSS only).

## Task

- Keep the fixed DOM hooks in CONTRACT.md (`canvas#stage`, `#loader`, `main#scroll-root` with the six
  `section.shot#shot-<id>[data-shot]`, `footer#credits`). Each section is at least `100vh` (taller is fine, e.g.
  150vh, for more scroll room per shot); the canvas must stay visible behind them (transparent sections, text set to
  one side so it does not cover the car). Empty overlay areas must not block pointer events to the page.
- Loading screen (`#loader`): progress percentage driven by bus `load:progress` (ease the displayed number so it never
  jumps), and an SVG rev-counter dial whose needle sweeps with progress (redline at the top end). On `load:done`,
  finish to 100, fade out, remove, then emit `loader:hidden`. Must also work if `load:progress` jumps straight to 1.
- Lock scrolling (`html.is-locked`) and keep hero copy hidden until bus `intro:done`; then reveal the hero.
  Start at scroll top on load (`history.scrollRestoration = 'manual'`).
- Six sections matching the camera shots, with short original copy:
  hero ("911" + a line), profile (the silhouette), wheel (chassis/brakes), rear (ducktail/aero), top (flat-six,
  specs), finale (configurator + closing line).
- Split-text letter animations for headings (write your own splitter: spans per char, `aria-label` on the heading,
  spans `aria-hidden`), triggered when a section becomes active (bus `section:enter`, with an IntersectionObserver
  fallback so it works even if that event never fires).
- Number counters for specs that count up when their section enters: flat-six displacement/power, 0-60 mph, top speed
  (use plausible 911 Carrera figures and label them as illustrative).
- Paint configurator: 5 swatches (buttons, keyboard accessible, `aria-pressed`) that call `car.setPaint(color)` on the
  car given to `bindCar(car)`; show the colour name; clicks before `bindCar` are queued. Invent neutral colour names;
  do not use trademarked paint names.
- Shot navigation dots (optional but nice) emitting `nav:goto`.
- Custom cursor (small dot + lagging ring that grows over interactive elements; hidden on touch / coarse pointers,
  native cursor kept when reduced motion is on) and a scroll progress bar (read `scrollState.progress` in an `onFrame`
  callback, with a scroll-listener fallback).
- Credits footer in `#credits` rendered from the repo-root `CREDITS.md`: `import credits from '../../CREDITS.md?raw'`,
  with a tiny safe markdown-to-DOM renderer (headings, paragraphs, lists, links; build nodes with
  `textContent`, never `innerHTML` with file content; only http(s) links).
- Respect `prefers-reduced-motion` (use `reducedMotion` from `src/shared/env` plus a CSS media query): no letter
  stagger, no counters animation (show final values), no custom cursor lag.
- Animations with GSAP or CSS; cursor/progress updates via `onFrame`, no own rAF loops, no per-frame allocations,
  transform/opacity only. `dispose()` removes listeners, observers, tweens and subscriptions.
- Responsive from 360 px wide to ultrawide. No brand logos or crests; "911" as text only.

## Rules (all agents)

- Read `CONTRACT.md`, `src/types.ts` and `src/shared/*.ts` first. They are the spec; the design is settled.
  Do not brainstorm, do not ask design questions, do not start subagents or other agents. Just build it.
- Edit only your own paths: `src/overlay/`, `index.html`. Everything else is read-only, including package.json (no new dependencies).
- You are in a git worktree on branch `feat-coder-overlay`. `node_modules` is a symlink to the main checkout; do not run npm install.
- No official Porsche crest, wordmark or logo. "911" as plain text is fine.
- Run `npm run build` before finishing and fix every error in your paths.
- Commit on your branch (`git add` only your paths). Do not merge, rebase, push or touch other branches.
- Do not make contract changes yourself. If you need one, code against what exists and request it in your report.
- When done or stuck: write your report to `/Users/ronakrupani/911-reveal/.reports/coder-overlay.md`
  (summary, files changed, how to switch things off, known gaps, "Contract changes requested"), then run
  `hc send t7 "coder-overlay: <done|stuck> - <one line> - report at .reports/coder-overlay.md"`. Stay available afterwards for review fixes.
