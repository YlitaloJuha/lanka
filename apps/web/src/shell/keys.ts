// Shell keys: ⌘K opens the command palette, ⌘. opens or closes the right panel, ⌘J the Assistant, Esc in the panel goes back to the page,
// ⇧Esc closes it. All of them are reachable on a Finnish Mac keyboard (no ⌥, no \).

import { useEffect } from 'react';
import type { ShellApi } from './context.tsx';
import { dialogOpen } from '../ui/Modal.tsx';

const editable = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || !!t.closest('input, textarea, select, [contenteditable], .cm-editor'));

export const PANEL_KEY = '.';
export const ASSISTANT_KEY = 'j';

export function useShellKeys(shell: ShellApi) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || dialogOpen()) return;
      const mod = (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey;
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        shell.setPalette(true);
        return;
      }
      if (mod && e.key === PANEL_KEY) {
        e.preventDefault();
        if (shell.tab) shell.togglePanel(true);
        return;
      }
      if (mod && e.key.toLowerCase() === ASSISTANT_KEY) {
        e.preventDefault();
        shell.toggleAssistant(true);
        return;
      }
      if (e.key !== 'Escape') return;
      const inPanel = (e.target instanceof Element ? e.target : null)?.closest('[data-panel]');
      if (!inPanel) return;
      if (e.shiftKey) {
        e.preventDefault();
        if (inPanel.getAttribute('data-panel') === 'assistant') shell.closeAssistant();
        else shell.closePanel();
        shell.focusMain();
      } else if (!editable(e.target)) {
        e.preventDefault();
        shell.focusMain();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shell]);
}
