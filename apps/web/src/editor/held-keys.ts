import { dialogOpen } from '../ui/Modal.tsx';

/** Keys typed while a note's editor is still loading, handed to the editor when it mounts. */
let held: { node: string; text: string; until: number } | undefined;

function onKey(e: KeyboardEvent) {
  if (!held || e.metaKey || e.ctrlKey || e.altKey || e.isComposing || dialogOpen()) return;
  if ((e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
  if (e.key.length === 1) held.text += e.key;
  else if (e.key === 'Enter') held.text += '\n';
  else if (e.key === 'Tab') held.text += '  ';
  else if (e.key === 'Backspace') held.text = held.text.slice(0, -1);
  else return;
  e.preventDefault();
  e.stopPropagation();
}

/** Starts holding keys for `node`; the returned stop keeps what was typed for the editor about to mount. */
export function holdKeys(node: string): () => void {
  held = { node, text: '', until: Infinity };
  window.addEventListener('keydown', onKey, true);
  return () => {
    window.removeEventListener('keydown', onKey, true);
    if (held?.node === node) held.until = Date.now() + 1000;
  };
}

/** What was typed into `node` before its editor was there (once). */
export function takeHeldKeys(node: string): string {
  const h = held;
  if (!h || h.node !== node || Date.now() > h.until) return '';
  held = undefined;
  return h.text;
}
