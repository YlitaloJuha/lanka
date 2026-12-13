// The format bar over selected words in a note's editor: styles, a link, headings, lists and quotes, each showing its key.
// A toolbar: ← → move along it, Esc goes back to the words. It sits at screen size, outside the zoomed canvas.

import { useEffect, useLayoutEffect, useState, type ComponentType, type KeyboardEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Bold, Code, Heading, Italic, Link2, List, ListChecks, ListOrdered, Strikethrough, TextQuote } from 'lucide-react';
import type { Command, EditorView } from '@codemirror/view';
import { linesKind, linkWords, webUrl, wordStylesAt, type WordStyle } from '@lanka/core';
import { MAC, applyText, headingCommand, linesCommand, styleCommand } from './assist.ts';

type Icon = ComponentType<{ size?: number; 'aria-hidden'?: boolean }>;

const mod = MAC ? '⌘' : 'Ctrl+';
const shift = MAC ? '⇧' : 'Shift+';
const alt = MAC ? '⌥' : 'Alt+';

interface Tool {
  label: string;
  keys: string;
  icon: Icon;
  run: Command;
  on(styles: string[], kind: string | undefined): boolean;
}

const style = (s: WordStyle, label: string, keys: string, icon: Icon): Tool => ({ label, keys, icon, run: styleCommand(s), on: (styles) => styles.includes(s) });

const WORDS: Tool[] = [
  style('bold', 'Bold', `${mod}B`, Bold),
  style('italic', 'Italic', `${mod}I`, Italic),
  style('strike', 'Strikethrough', `${mod}${shift}X`, Strikethrough),
  style('code', 'Code', `${mod}E`, Code),
];

const LINES: Tool[] = [
  { label: 'Heading', keys: `${mod}${alt}1–3`, icon: Heading, run: headingCommand, on: (_s, k) => k === 'h1' || k === 'h2' || k === 'h3' },
  { label: 'Bulleted list', keys: `${mod}${shift}8`, icon: List, run: linesCommand('bullet'), on: (_s, k) => k === 'bullet' },
  { label: 'Numbered list', keys: `${mod}${shift}7`, icon: ListOrdered, run: linesCommand('number'), on: (_s, k) => k === 'number' },
  { label: 'Task list', keys: `${mod}${shift}9`, icon: ListChecks, run: linesCommand('task'), on: (_s, k) => k === 'task' },
  { label: 'Quote', keys: '>', icon: TextQuote, run: linesCommand('quote'), on: (_s, k) => k === 'quote' },
];

/** A typed or pasted address: a whole web address, or one without its `https://`. */
const addressOf = (typed: string) => webUrl(typed) ?? (/^[\w-]+(?:\.[\w-]+)+(?:[/?#]\S*)?$/.test(typed) ? webUrl(`https://${typed}`) : undefined);

interface Props {
  view: EditorView;
  mode: 'tools' | 'link';
  /** Focus moves into the bar (Alt+F10, ⌘K); a mouse selection leaves it in the words. */
  focus: boolean;
  /** Changes with every editor update, so the bar follows the selection. */
  version: number;
  bar: RefObject<HTMLDivElement | null>;
  setMode(mode: 'tools' | 'link'): void;
  close(): void;
}

export function FormatBar({ view, mode, focus, version, bar, setMode, close }: Props) {
  const [at, setAt] = useState<{ top: number; left: number }>();
  const [address, setAddress] = useState('');
  const { from, to } = view.state.selection.main;
  const md = view.state.doc.toString();
  const styles = wordStylesAt(md, from, to);
  const kind = linesKind(md, from, to);
  const linked = styles.includes('link');

  // Over the selection's first line, or under its last when there's no room
  useLayoutEffect(() => {
    const el = bar.current;
    const start = view.coordsAtPos(from, 1);
    const end = view.coordsAtPos(to, -1) ?? start;
    if (!el || !start || !end) return;
    const { offsetWidth: w, offsetHeight: h } = el;
    const above = start.top - h - 8;
    const top = above >= 8 ? above : Math.min(end.bottom + 8, innerHeight - h - 8);
    setAt({ top, left: Math.max(8, Math.min(start.left - 12, innerWidth - w - 8)) });
  }, [view, from, to, version, mode, bar]);

  // After the popover has noted where focus was, so Esc can take it back to the words
  useEffect(() => {
    if (!focus && mode === 'tools') return;
    const t = setTimeout(() => bar.current?.querySelector<HTMLElement>(mode === 'link' ? 'input' : 'button')?.focus());
    return () => clearTimeout(t);
  }, [focus, mode, bar]);

  const run = (command: Command) => {
    command(view);
    if (!bar.current?.contains(document.activeElement)) view.focus();
  };

  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (mode !== 'tools' || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const buttons = [...bar.current!.querySelectorAll<HTMLButtonElement>('button')];
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
    e.preventDefault();
    buttons[next]?.focus();
  };

  const button = (t: Tool, i: number) => {
    const Glyph = t.icon;
    return (
      <button
        key={t.label}
        type="button"
        className="icon"
        aria-label={t.label}
        aria-pressed={t.on(styles, kind)}
        title={`${t.label} (${t.keys})`}
        tabIndex={i === 0 ? 0 : -1}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => run(t.run)}
      >
        <Glyph size={15} aria-hidden />
      </button>
    );
  };

  const body = (
    <div
      ref={bar}
      className="format-bar"
      role="toolbar"
      aria-label="Format"
      style={at ? { top: at.top, left: at.left } : { visibility: 'hidden' }}
      onKeyDown={keys}
      onMouseDown={(e) => {
        if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
      }}
    >
      {mode === 'tools' ? (
        <>
          {WORDS.map(button)}
          <button
            type="button"
            className="icon"
            aria-label="Link"
            aria-pressed={linked}
            title={`Link (${mod}K)`}
            tabIndex={-1}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setAddress('');
              setMode('link');
            }}
          >
            <Link2 size={15} aria-hidden />
          </button>
          <span className="format-bar-sep" role="separator" aria-orientation="vertical" />
          {LINES.map((t) => button(t, -1))}
        </>
      ) : (
        <form
          className="format-bar-link"
          onSubmit={(e) => {
            e.preventDefault();
            const url = addressOf(address.trim());
            if (!url) return;
            const { from: a, to: b } = view.state.selection.main;
            applyText(view, linkWords(view.state.doc.toString(), a, b, url));
            close();
            view.focus();
          }}
        >
          <input type="url" value={address} placeholder="Paste a link" aria-label="Link address" onChange={(e) => setAddress(e.target.value)} />
          <button type="submit" className="btn small" disabled={!addressOf(address.trim())}>
            Link
          </button>
        </form>
      )}
    </div>
  );
  return createPortal(body, document.body);
}
