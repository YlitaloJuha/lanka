// Screen-reader announcements: one polite and one assertive live region, made on first use.

const regions = new Map<'polite' | 'assertive', HTMLElement>();

function region(kind: 'polite' | 'assertive'): HTMLElement {
  let el = regions.get(kind);
  if (!el) {
    el = document.createElement('div');
    el.className = 'sr-only';
    el.setAttribute('aria-live', kind);
    el.setAttribute('aria-atomic', 'true');
    document.body.append(el);
    regions.set(kind, el);
  }
  return el;
}

/** Says `text` once; repeating the same text is announced again. */
export function announce(text: string, kind: 'polite' | 'assertive' = 'polite'): void {
  const el = region(kind);
  el.textContent = '';
  setTimeout(() => {
    el.textContent = text;
  }, 50);
}
