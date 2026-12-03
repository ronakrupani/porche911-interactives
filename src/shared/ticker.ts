/**
 * The single frame loop. src/scene owns requestAnimationFrame and calls tick() once per frame
 * BEFORE rendering. Every other module registers with onFrame() and must not start its own rAF.
 */
export type FrameFn = (dt: number, elapsed: number) => void;

const fns: FrameFn[] = [];

/** Register a per-frame callback. dt and elapsed are in seconds; dt is clamped to 0.1. Returns an unsubscribe. */
export function onFrame(fn: FrameFn): () => void {
  fns.push(fn);
  return () => {
    const i = fns.indexOf(fn);
    if (i !== -1) fns.splice(i, 1);
  };
}

/** Called only by src/scene. */
export function tick(dt: number, elapsed: number): void {
  for (let i = 0; i < fns.length; i++) fns[i](dt, elapsed);
}
