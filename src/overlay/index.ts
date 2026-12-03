import './styles.css';
import type { OverlayHandle } from '../types';
import { bus } from '../shared/bus';

/** STUB. coder-overlay replaces the body; the signature is fixed by CONTRACT.md. */
export function initOverlay(): OverlayHandle {
  const loader = document.querySelector<HTMLElement>('#loader');
  const off = bus.on('load:done', () => {
    loader?.remove();
    bus.emit('loader:hidden');
  });
  return { bindCar() {}, dispose: off };
}
