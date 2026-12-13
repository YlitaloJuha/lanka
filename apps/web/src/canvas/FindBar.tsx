import { useEffect, useRef } from 'react';
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';

interface Props {
  query: string;
  onQuery(q: string): void;
  index: number;
  count: number;
  onStep(delta: number): void;
  onClose(): void;
}

/** ⌘F: find text in this canvas's nodes. */
export function FindBar({ query, onQuery, index, count, onStep, onClose }: Props) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  return (
    <div className="lk-find" onKeyDown={(e) => e.stopPropagation()}>
      <Search size={14} />
      <input
        ref={input}
        className="bare"
        placeholder="Find in canvas"
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            onStep(e.shiftKey ? -1 : 1);
          }
          if (e.key === 'Escape') onClose();
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
            e.preventDefault();
            input.current?.select();
          }
        }}
        aria-label="Find in canvas"
      />
      <span className="lk-find-count">{query ? (count ? `${index + 1} / ${count}` : 'No matches') : ''}</span>
      <button className="lk-tool icon-only" title="Previous (⇧Enter)" disabled={!count} onClick={() => onStep(-1)}>
        <ChevronUp size={16} />
      </button>
      <button className="lk-tool icon-only" title="Next (Enter)" disabled={!count} onClick={() => onStep(1)}>
        <ChevronDown size={16} />
      </button>
      <button className="lk-tool icon-only" title="Close (Esc)" onClick={onClose}>
        <X size={16} />
      </button>
    </div>
  );
}
