// Pick a person: type a name or email.

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { Person } from '@lanka/core';
import { PersonAvatar } from './PersonAvatar.tsx';

const MAX_PEOPLE = 8;

/** Scrolls the list, and only it, so this row shows. */
function keepInList(list: HTMLElement, row: HTMLElement) {
  if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop;
  else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight;
}

/** Pick one person (an owner): type a name or email; Enter or a click picks. */
export function PersonPicker({ people, onPick, label = 'Pick a person', autoFocus }: { people: Person[]; onPick(p: Person): void; label?: string; autoFocus?: boolean }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const q = query.trim().toLowerCase();
  const options = people.filter((p) => !q || p.name.toLowerCase().includes(q) || p.email.toLowerCase().includes(q)).slice(0, MAX_PEOPLE);
  const shown = open && options.length > 0;
  /** Open with no one to show says so, rather than nothing. */
  const floating = open && (shown || !!q);
  const at = Math.min(active, options.length - 1);
  const pick = (p: Person) => {
    setQuery('');
    setOpen(false);
    onPick(p);
  };
  // The list floats over what's below, so typing moves nothing; it opens upwards when there's no room under the field
  const field = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const place = useCallback(() => {
    const [f, l] = [field.current, list.current];
    if (!f || !l) return;
    const r = f.getBoundingClientRect();
    l.style.maxHeight = `${Math.min(220, window.innerHeight - 16)}px`;
    const up = r.bottom + l.offsetHeight + 8 > window.innerHeight && r.top > l.offsetHeight + 8;
    l.style.left = `${r.left}px`;
    l.style.width = `${r.width}px`;
    l.style.top = `${Math.max(8, Math.min(up ? r.top - l.offsetHeight - 4 : r.bottom + 4, window.innerHeight - l.offsetHeight - 8))}px`;
  }, []);
  useLayoutEffect(place);
  // Follows its field when what's around it scrolls
  useEffect(() => {
    if (!floating) return;
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [floating, place]);
  useLayoutEffect(() => {
    const row = list.current?.children[at] as HTMLElement | undefined;
    if (shown && row) keepInList(list.current!, row);
  }, [at, shown]);
  return (
    <div className="pk pk-single">
      <div className="pk-field" ref={field}>
        <input
          className="bare"
          role="combobox"
          aria-label={label}
          aria-expanded={shown}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={shown ? `${listId}-${at}` : undefined}
          placeholder="Type a name or email…"
          value={query}
          autoFocus={autoFocus}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setActive(0);
          }}
          onFocus={(e) => {
            if (e.target.dataset.quiet) delete e.target.dataset.quiet;
            else setOpen(true);
          }}
          onClick={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setOpen(true);
              if (options.length) setActive((a) => (Math.min(a, options.length - 1) + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length);
            } else if (e.key === 'Enter' && shown) {
              e.preventDefault();
              pick(options[at]!);
            } else if (e.key === 'Escape' && floating) {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
            }
          }}
        />
      </div>
      {floating && (
        <ul ref={list} id={listId} role="listbox" className="pk-list pk-float" aria-label="People" onMouseDown={(e) => e.preventDefault()}>
          {!shown && <li className="pk-none" role="presentation">No one by that name</li>}
          {options.map((p, i) => (
            <li
              key={p.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === at}
              className={i === at ? 'is-on' : ''}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(p);
              }}
              onMouseEnter={() => setActive(i)}
            >
              <PersonAvatar id={p.id} name={p.name} size={20} />
              <b>{p.name}</b>
              <span className="pk-email">{p.email}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
