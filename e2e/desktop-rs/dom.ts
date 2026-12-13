// What a test reaches for in the app's page, as a person sees it: by role and name, label, placeholder, title or text
// (a string matches anywhere in it, any case, as with Playwright's locators);
// and what a person does: fill, press, click. Runs in the page (app.ts sends its source along); a small stand-in for
// Playwright's locators, which can't reach WKWebView.

function makeDom() {
  type Name = string | RegExp;
  const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
  /** As Playwright matches a name: a string anywhere in it, any case; a pattern as it is. */
  const matches = (text: string, name: Name) => (typeof name === 'string' ? norm(text).toLowerCase().includes(name.toLowerCase()) : name.test(norm(text)));
  const visible = (el: Element | null | undefined): boolean => {
    if (!el) return false;
    const r = (el as HTMLElement).getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const IMPLICIT: Record<string, string> = {
    button: 'button, input[type=button], input[type=submit], summary',
    link: 'a[href]',
    heading: 'h1, h2, h3, h4, h5, h6',
    dialog: 'dialog',
    navigation: 'nav',
    listitem: 'li',
    radio: 'input[type=radio]',
    checkbox: 'input[type=checkbox]',
    textbox: 'input:not([type]), input[type=text], input[type=email], input[type=password], input[type=url], textarea',
    alert: '[aria-live=assertive]',
    menuitem: '',
  };
  const labelOf = (el: Element): string => {
    const aria = el.getAttribute('aria-label');
    if (aria) return aria;
    const by = el.getAttribute('aria-labelledby');
    if (by) return by.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
    const labels = (el as HTMLInputElement).labels;
    if (labels?.length) return [...labels].map((l) => l.textContent).join(' ');
    if (el instanceof HTMLInputElement && el.type !== 'radio' && el.type !== 'checkbox') return el.placeholder || el.title;
    return el.textContent ?? '';
  };
  const all = (sel: string, within: ParentNode = document) => [...within.querySelectorAll(sel)];
  const byRole = (role: string, name?: Name, within: ParentNode = document, level?: number) => {
    const implicit = IMPLICIT[role];
    const sel = `[role="${role}"]${implicit ? `, ${implicit}` : ''}`;
    return (
      all(sel, within).find((el) => {
        const explicit = el.getAttribute('role');
        if (explicit && explicit !== role) return false;
        if (level && el.tagName !== `H${level}` && el.getAttribute('aria-level') !== String(level)) return false;
        if (role === 'dialog' && el instanceof HTMLDialogElement && !el.open) return false;
        if (role !== 'dialog' && !visible(el)) return false;
        return name === undefined || matches(labelOf(el), name);
      }) ?? null
    );
  };
  const byLabel = (name: Name, within: ParentNode = document) => {
    for (const l of all('label', within)) if (matches(l.textContent ?? '', name) && (l as HTMLLabelElement).control) return (l as HTMLLabelElement).control as HTMLElement;
    return (all('input, textarea, select, [contenteditable]', within).find((el) => matches(el.getAttribute('aria-label') ?? '', name)) as HTMLElement | undefined) ?? null;
  };
  const byPlaceholder = (text: string, within: ParentNode = document) => (all(`[placeholder="${CSS.escape(text)}"]`, within).find(visible) as HTMLInputElement | undefined) ?? null;
  const byTitle = (name: Name, within: ParentNode = document) => all('[title]', within).find((el) => visible(el) && matches(el.getAttribute('title') ?? '', name)) ?? null;
  /** The innermost visible element whose text matches. */
  const byText = (name: Name, within: ParentNode = document) => {
    const hits = all('body *', within).filter((el) => visible(el) && matches(el.textContent ?? '', name));
    return hits.find((el) => !hits.some((o) => o !== el && el.contains(o))) ?? null;
  };
  const fill = (el: Element, value: string) => {
    const input = el as HTMLInputElement;
    input.focus();
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  };
  const click = (el: Element) => {
    const at = { bubbles: true, cancelable: true, composed: true, button: 0 };
    el.dispatchEvent(new PointerEvent('pointerdown', at));
    el.dispatchEvent(new MouseEvent('mousedown', at));
    (el as HTMLElement).focus?.();
    el.dispatchEvent(new PointerEvent('pointerup', at));
    el.dispatchEvent(new MouseEvent('mouseup', at));
    (el as HTMLElement).click();
    return true;
  };
  /** A key on what has the focus, as a browser handles it: Enter submits a field's form, Escape closes a dialog. */
  const press = (combo: string, target: Element | null = document.activeElement) => {
    const parts = combo.split('+');
    const key = parts.pop()!;
    const mods = { metaKey: parts.includes('Meta'), ctrlKey: parts.includes('Control'), altKey: parts.includes('Alt'), shiftKey: parts.includes('Shift') };
    const el = target ?? document.body;
    const init = { key, bubbles: true, cancelable: true, composed: true, ...mods };
    const go = el.dispatchEvent(new KeyboardEvent('keydown', init));
    if (go && key === 'Enter') {
      if (el instanceof HTMLInputElement && el.form) el.form.requestSubmit();
      else if (el instanceof HTMLButtonElement || el.getAttribute('role') === 'radio' || el.getAttribute('role') === 'button') (el as HTMLElement).click();
    }
    if (go && key === 'Escape') {
      const dialog = el.closest('dialog[open]') ?? document.querySelector('dialog[open]');
      if (dialog instanceof HTMLDialogElement && dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
    }
    el.dispatchEvent(new KeyboardEvent('keyup', init));
    return true;
  };
  return { visible, byRole, byLabel, byPlaceholder, byTitle, byText, fill, click, press, labelOf, norm };
}

export type Dom = ReturnType<typeof makeDom>;
export const DOM = Object.assign({} as Dom, { source: makeDom.toString() });
