import type { AudioHandle } from '../types';

/** STUB. coder-fx replaces the body; the signature is fixed by CONTRACT.md (Revision 3). */
export function initAudio(): AudioHandle {
  return { setEnabled() {}, enabled: false, dispose() {} };
}
