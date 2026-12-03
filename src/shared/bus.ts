import type { ShotId } from '../types';

/** Every cross-module event. Add one only via a contract change request. */
export interface BusEvents {
  /** car -> overlay: model download progress, ratio 0..1. */
  'load:progress': { ratio: number };
  /** main -> all: every module is initialised. */
  'load:done': undefined;
  /** overlay -> fx: the loading screen has finished fading out; the intro may start. */
  'loader:hidden': undefined;
  /** fx -> overlay, camera: intro finished (emitted immediately if the intro is off or reduced motion is on). */
  'intro:done': undefined;
  /** camera -> fx, overlay: the active shot changed. */
  'section:enter': { index: number; id: ShotId };
  /** overlay -> camera: user asked to jump to a shot. */
  'nav:goto': { index: number };
  /** car -> overlay, fx: paint tween started towards this colour (hex number). */
  'paint:change': { color: number };
  /** overlay -> audio: the user switched sound on or off. Emitted synchronously inside the click handler. */
  'audio:toggle': { on: boolean };
  /** fx -> audio: a visual beat happened that wants a sound. */
  'fx:cue': { name: 'lightSnap' | 'lampsOn' | 'sweep' | 'pulse' };
}

type Handler<K extends keyof BusEvents> = (payload: BusEvents[K]) => void;

const handlers = new Map<keyof BusEvents, Set<Handler<never>>>();

export const bus = {
  on<K extends keyof BusEvents>(type: K, fn: Handler<K>): () => void {
    let set = handlers.get(type);
    if (!set) handlers.set(type, (set = new Set()));
    set.add(fn as Handler<never>);
    return () => set.delete(fn as Handler<never>);
  },
  emit<K extends keyof BusEvents>(type: K, ...payload: BusEvents[K] extends undefined ? [] : [BusEvents[K]]): void {
    const set = handlers.get(type);
    if (!set) return;
    for (const fn of set) (fn as (p: unknown) => void)(payload[0]);
  },
};
