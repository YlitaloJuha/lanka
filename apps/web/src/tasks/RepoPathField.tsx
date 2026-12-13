// Paths in the project's linked repo: the input that suggests them (an item's Files, the Tasks filter), and the
// Tasks filter built on it. Styles in styles.css: the project page loads without the canvas's.

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { FileCode, Folder, X } from 'lucide-react';
import { MAX_FILE, trackFile, type RepoFiles } from '@lanka/core';
import { api } from '../api.ts';

/** A path's last part (a folder keeps its slash), and what comes before it. */
function pathParts(path: string): { dir: string; name: string } {
  const name = `${path.replace(/\/$/, '').split('/').at(-1)!}${path.endsWith('/') ? '/' : ''}`;
  return { dir: path.slice(0, path.length - name.length), name };
}

export const PathIcon = ({ path }: { path: string }) => (path.endsWith('/') ? <Folder size={13} aria-hidden /> : <FileCode size={13} aria-hidden />);

/** A path with the folder giving way first, so the file's name stays. */
export function PathText({ path }: { path: string }) {
  const { dir, name } = pathParts(path);
  return (
    <>
      {dir && <span className="lk-plan-file-dir">{dir}</span>}
      <span className="lk-plan-file-name">{name}</span>
    </>
  );
}

/** Type a path: the repo's are suggested (any can be typed); Enter or a click picks, Tab completes one. `canvasId`: any
 *  canvas of the project, for the suggestions. `listOnFocus`: suggest before anything is typed. */
export function RepoPathInput({
  canvasId,
  label,
  placeholder,
  skip,
  icon,
  listOnFocus = true,
  onPick,
}: {
  canvasId: string | undefined;
  label: string;
  placeholder: string;
  skip?: string[];
  icon?: ReactNode;
  listOnFocus?: boolean;
  onPick(path: string): void;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [found, setFound] = useState<RepoFiles>();
  const [bad, setBad] = useState(false);
  const listId = useId();
  useEffect(() => {
    if (!open || !canvasId) return;
    let live = true;
    const t = setTimeout(() => void api.gitFiles(canvasId, query).then((r) => live && setFound(r), () => {}), 150);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [canvasId, query, open]);
  const q = query.trim().replace(/^\.?\/+/, '');
  const options = (found?.paths ?? []).filter((p) => !skip?.includes(p) && trackFile(p) === p).slice(0, 8);
  const shown = open && options.length > 0;
  const at = Math.min(active, options.length - 1);
  const pick = (raw: string) => {
    const f = trackFile(raw);
    if (!f) return setBad(true);
    setQuery('');
    setActive(0);
    setBad(false);
    onPick(f);
  };
  return (
    <>
      <div className="pk-field">
        {icon}
        <input
          className="bare"
          role="combobox"
          data-esc-own={shown ? '' : undefined}
          aria-label={label}
          aria-expanded={shown}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={shown && at >= 0 ? `${listId}-${at}` : undefined}
          aria-invalid={bad || undefined}
          placeholder={placeholder}
          maxLength={MAX_FILE + 2}
          spellCheck={false}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setActive(0);
            setBad(false);
          }}
          onFocus={() => listOnFocus && setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setOpen(true);
              if (options.length) setActive((a) => (Math.min(a, options.length - 1) + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              if (shown && options[at] && (!q || options[at]!.toLowerCase().startsWith(q.toLowerCase()) || options[at] === trackFile(q))) pick(options[at]!);
              else if (q) pick(query);
            } else if (e.key === 'Tab' && shown && options[at] && q && options[at] !== q) {
              // Tab completes the suggestion, so a folder can be opened up path by path
              e.preventDefault();
              setQuery(options[at]!);
            } else if (e.key === 'Escape' && shown) {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
            }
          }}
        />
      </div>
      {shown && (
        <ul id={listId} role="listbox" className="pk-list" aria-label="Paths in the repository">
          {options.map((p, i) => (
            <li
              key={p}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === at}
              className={i === at ? 'is-on' : ''}
              title={p}
              aria-label={p}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(p);
              }}
              onMouseEnter={() => setActive(i)}
            >
              <PathIcon path={p} />
              <span className="lk-plan-file-path">
                <PathText path={p} />
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="lk-plan-files-note muted small" role="status">
        {bad
          ? "That isn't a path in the repository: from its root, like src/cart.ts, and a folder ends in /."
          : open && found?.off
            ? "The project's token can't list the repository's files: type a path."
            : open && found?.truncated
              ? 'A big repository: not every path is suggested, so type the rest.'
              : ''}
      </p>
    </>
  );
}

/** Tasks by repo path: the input, or the path picked with a way to clear it. Focus stays on whichever takes its place. */
export function FileFilter({ canvasId, value, onChange }: { canvasId: string | undefined; value: string; onChange(path: string): void }) {
  const box = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const change = (path: string) => {
    moved.current = true;
    onChange(path);
  };
  useEffect(() => {
    if (moved.current) box.current?.querySelector<HTMLElement>('input, button')?.focus();
    moved.current = false;
  }, [value]);
  return (
    <div className="pk pk-single lk-path-filter" ref={box}>
      {value ? (
        <div className="lk-path-chip" title={`Showing items about ${value}`}>
          <PathIcon path={value} />
          <span className="lk-plan-file-path">
            <PathText path={value} />
          </span>
          <button type="button" className="icon" aria-label={`Clear the file filter: ${value}`} title="Clear the file filter" onClick={() => change('')}>
            <X size={13} />
          </button>
        </div>
      ) : (
        <RepoPathInput canvasId={canvasId} label="Filter by file or folder" placeholder="File or folder…" icon={<FileCode size={13} className="lk-path-icon" aria-hidden />} listOnFocus={false} onPick={change} />
      )}
    </div>
  );
}

/** Why a file filter left nothing, and the way out. `hidden`: items about it exist, other filters hide them. */
export function NoneForFile({ path, where, hidden, className, onClear }: { path: string; where: string; hidden: boolean; className: string; onClear(): void }) {
  return (
    <div className={`lk-path-none ${className}`} role="status">
      <p>
        {hidden ? (
          <>
            Items about <code>{path}</code> exist, but your other filters hide them.
          </>
        ) : (
          <>
            No item {where} is about <code>{path}</code> or {path.endsWith('/') ? 'anything in it' : 'a folder holding it'}.
          </>
        )}
      </p>
      <button type="button" className="btn small" onClick={onClear}>
        Clear the file filter
      </button>
    </div>
  );
}
