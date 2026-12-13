// A text box with @mentions: picking a name from the list stores `@[Name](user:id)`.

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { LIMITS, MENTION, type Person } from '@lanka/core';

let focusedAsk = 0;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** `@Name` the writer picked from the list becomes `@[Name](user:id)`. */
function toTokens(text: string, picked: Map<string, string>): string {
  let out = text;
  for (const [name, id] of [...picked].sort((a, b) => b[0].length - a[0].length)) {
    out = out.replace(new RegExp(`@${escape(name)}(?![\\p{L}\\p{N}])`, 'gu'), `@[${name}](user:${id})`);
  }
  return out;
}

/** Mention tokens back to `@Name`, for editing. */
export const fromTokens = (text: string) => text.replace(new RegExp(MENTION.source, 'g'), '@$1');

/** `initial` is stored text: its mentions stay mentions when saved again. */
export function MentionInput({
  people,
  placeholder,
  initial = '',
  submitLabel,
  rows = 2,
  actions,
  allowEmpty,
  blocked,
  onFiles,
  onSubmit,
  onCancel,
  focusKey,
}: {
  people: Person[];
  placeholder: string;
  initial?: string;
  submitLabel: string;
  rows?: number;
  /** Extra buttons at the start of the action row (e.g. attach). */
  actions?: ReactNode;
  /** Send with no text (attachments are waiting). */
  allowEmpty?: boolean;
  /** Not yet (uploads running): the submit button says so. */
  blocked?: string;
  /** Files pasted into the box. */
  onFiles?(files: File[]): void;
  onSubmit(text: string): Promise<void>;
  onCancel?(): void;
  /** Takes focus once for each new key (`askCommentFocus`). */
  focusKey?: number;
}) {
  const [text, setText] = useState(() => fromTokens(initial));
  const [picked] = useState(() => new Map([...initial.matchAll(new RegExp(MENTION.source, 'g'))].map((m) => [m[1]!, m[2]!])));
  const [query, setQuery] = useState<string>();
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!focusKey || focusKey === focusedAsk) return;
    // The window may still be opening: try until the box can take focus, unless someone started typing elsewhere
    let tries = 0;
    const timer = setInterval(() => {
      const now = document.activeElement;
      if (now !== box.current && (now instanceof HTMLInputElement || now instanceof HTMLTextAreaElement || (now instanceof HTMLElement && now.isContentEditable))) return clearInterval(timer);
      box.current?.focus({ preventScroll: true });
      if (document.activeElement === box.current) focusedAsk = focusKey;
      if (focusedAsk === focusKey || ++tries > 10) clearInterval(timer);
    }, 50);
    return () => clearInterval(timer);
  }, [focusKey]);

  const matches = useMemo(() => {
    if (query === undefined) return [];
    const q = query.toLowerCase();
    return people.filter((p) => p.name.toLowerCase().includes(q) || p.email.toLowerCase().startsWith(q)).slice(0, 6);
  }, [people, query]);

  const track = (value: string, caret: number) => {
    const m = /(^|\s)@([\p{L}\p{N}._-]{0,30})$/u.exec(value.slice(0, caret));
    setQuery(m ? m[2] : undefined);
    setActive(0);
  };

  const pick = (p: Person) => {
    const el = box.current!;
    const caret = el.selectionStart;
    const before = text.slice(0, caret).replace(/@[\p{L}\p{N}._-]{0,30}$/u, `@${p.name} `);
    const next = before + text.slice(caret);
    picked.set(p.name, p.id);
    setText(next);
    setQuery(undefined);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(before.length, before.length);
    });
  };

  const send = async () => {
    const t = text.trim();
    if ((!t && !allowEmpty) || busy || blocked) return;
    setBusy(true);
    try {
      await onSubmit(toTokens(t, picked));
      setText('');
      picked.clear();
    } catch {
      // the caller shows the error; the text stays for another try
    } finally {
      setBusy(false);
    }
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    e.stopPropagation();
    if (matches.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        pick(matches[active]!);
        return;
      }
      if (e.key === 'Escape') return setQuery(undefined);
    }
    if (e.key === 'Escape' && onCancel) return onCancel();
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };

  return (
    <div className="cm-input">
      <textarea
        ref={box}
        rows={rows}
        value={text}
        placeholder={placeholder}
        onChange={(e) => {
          setText(e.target.value);
          track(e.target.value, e.target.selectionStart);
        }}
        onPaste={(e) => {
          const files = [...e.clipboardData.files];
          if (!onFiles || !files.length) return;
          e.preventDefault();
          onFiles(files);
        }}
        onKeyDown={onKey}
        onBlur={() => setTimeout(() => setQuery(undefined), 150)}
        maxLength={LIMITS.text}
        autoFocus={!!initial || undefined}
      />
      {matches.length > 0 && (
        <ul className="cm-suggest" role="listbox">
          {matches.map((p, i) => (
            <li key={p.id}>
              <button type="button" className={i === active ? 'is-on' : ''} onMouseDown={(e) => (e.preventDefault(), pick(p))}>
                <b>{p.name}</b> <span>{p.email}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="cm-input-actions">
        {actions && <span className="cm-input-extra">{actions}</span>}
        {onCancel && (
          <button type="button" className="btn small" onClick={onCancel}>
            Cancel
          </button>
        )}
        <button data-intent="send" type="button" className="btn small primary" disabled={(!text.trim() && !allowEmpty) || busy || !!blocked} onClick={() => void send()}>
          {blocked ?? submitLabel}
        </button>
      </div>
    </div>
  );
}
