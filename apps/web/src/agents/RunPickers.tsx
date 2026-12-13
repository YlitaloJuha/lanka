// The composer's quiet row of controls: the model of Lanka's own runs of the connected CLI (every model it offers, its own
// default first, any other id typed in) and, for Claude Code, the effort (saved for each run it starts; a session you have open
// keeps its own until /model or /effort in its window), and Plan first.

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, ChevronDown, ClipboardList, Pencil } from 'lucide-react';
import { AGENT_EFFORTS, AI_MODELS, MODEL_ID, modelName, type AgentThinking, type AiCli, type AiCliId } from '@lanka/core';
import { api } from '../api.ts';
import { Detail, DetailCard } from '../ui/Detail.tsx';
import { useMenuKeys, usePopover } from '../ui/usePopover.ts';

interface Choice {
  id: string;
  name: string;
  blurb: string;
}

export const cliOf = (name: string | undefined): AiCliId => (/codex/i.test(name ?? '') ? 'codex' : 'claude');

function Picker({ label, value, choices, onPick, up, other }: { label: string; value: string; choices: readonly Choice[]; onPick(id: string): void; up?: boolean; other?: boolean }) {
  const [open, setOpen] = useState(false);
  const [typing, setTyping] = useState(false);
  const [text, setText] = useState('');
  const box = usePopover(open, (o) => {
    setOpen(o);
    if (!o) setTyping(false);
  });
  useMenuKeys(box, open, setOpen);
  const field = useRef<HTMLInputElement>(null);
  const now = choices.find((c) => c.id === value);
  const name = now?.name ?? value;
  const chip = name === 'Default' ? `Default ${label.toLowerCase()}` : name;
  const bad = text.trim() !== '' && !MODEL_ID.test(text.trim());
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const id = text.trim();
    if (!id || bad) return;
    setOpen(false);
    setTyping(false);
    onPick(id);
  };
  return (
    <div className="chat-pick" ref={box}>
      <Detail tip={open ? undefined : <DetailCard title={label} aside={name} sub={now?.blurb} />}>
        <button type="button" className="chat-chip" aria-haspopup="menu" aria-expanded={open} aria-label={`${label}: ${name}`} onClick={() => setOpen((o) => !o)}>
          {chip}
          <ChevronDown size={12} aria-hidden />
        </button>
      </Detail>
      {open && (
        <div className={`menu chat-pick-menu ${up ? 'is-up' : ''}`} role="menu" aria-label={label}>
          <div className="menu-group">{label}</div>
          {choices.map((c) => (
            <button
              key={c.id}
              type="button"
              role="menuitemradio"
              aria-checked={c.id === value}
              onClick={() => {
                setOpen(false);
                onPick(c.id);
              }}
            >
              <span className="chat-pick-words">
                <span>{c.name}</span>
                <small>{c.blurb}</small>
              </span>
              <Check size={14} className="menu-check" aria-hidden />
            </button>
          ))}
          {other && !choices.some((c) => c.id === value) && (
            <button type="button" role="menuitemradio" aria-checked onClick={() => setOpen(false)}>
              <span className="chat-pick-words">
                <span>{value}</span>
                <small>Your own model id</small>
              </span>
              <Check size={14} className="menu-check" aria-hidden />
            </button>
          )}
          {other &&
            (typing ? (
              <form className="chat-pick-other" onSubmit={submit}>
                <input
                  ref={field}
                  aria-label="Model id"
                  placeholder="Model id"
                  value={text}
                  maxLength={100}
                  aria-invalid={bad || undefined}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setTyping(false))}
                  autoFocus
                />
                <button type="submit" className="btn small primary" disabled={!text.trim() || bad}>
                  Use
                </button>
              </form>
            ) : (
              <button type="button" role="menuitem" onClick={() => (setTyping(true), setTimeout(() => field.current?.focus()))}>
                <Pencil size={13} aria-hidden /> <span>Other model…</span>
              </button>
            ))}
        </div>
      )}
    </div>
  );
}

/** Model (every CLI) and effort (Claude Code) for Lanka's own runs. `onChanged`: the slash command that changes an open session the same way. */
export function RunPickers({ cli = 'claude', labelled = false, up = false, onChanged }: { cli?: AiCliId; labelled?: boolean; up?: boolean; onChanged?(command: string): void }) {
  const [thinking, setThinking] = useState<AgentThinking>();
  const [clis, setClis] = useState<AiCli[]>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    void api.claudeLocal().then((i) => setThinking(i.thinking), () => {});
    void api.aiClis().then((r) => setClis(r.clis), () => {});
  }, []);
  if (!thinking) return null;
  const save = (next: AgentThinking, command?: string) => {
    const was = thinking;
    setThinking(next);
    setError(undefined);
    void api.claudeLocalThinking(next).then(
      () => command && onChanged?.(command),
      (e: Error) => {
        setThinking(was);
        setError(e.message);
      },
    );
  };
  const model = cli === 'claude' ? thinking.model : (thinking.models?.[cli] ?? '');
  const chooseModel = (id: string) => {
    if (id === model) return;
    if (cli === 'claude') return save({ ...thinking, model: id }, `/model ${id || 'default'}`);
    const { [cli]: _, ...rest } = thinking.models ?? {};
    save({ ...thinking, models: { ...rest, ...(id ? { [cli]: id } : {}) } });
  };
  const own = clis?.find((c) => c.id === cli)?.defaultModel;
  const choices: Choice[] = [{ id: '', name: own ? `Default (${modelName(own)})` : 'Default', blurb: 'What the CLI picks itself: nothing is passed' }, ...AI_MODELS[cli]];
  return (
    <div className="chat-pickers">
      {labelled && <span className="muted small">Lanka’s runs use</span>}
      <Picker label="Model" value={model} choices={choices} up={up} other onPick={chooseModel} />
      {cli === 'claude' && (
        <Picker
          label="Effort"
          value={thinking.effort}
          choices={AGENT_EFFORTS}
          up={up}
          onPick={(id) => id !== thinking.effort && save({ ...thinking, effort: id as AgentThinking['effort'] }, id ? `/effort ${id}` : undefined)}
        />
      )}
      {error && (
        <span className="form-error small" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

/** Plan first: the next message asks for a plan, and nothing changes before you agree. Shift-Tab in the composer too. */
export function PlanFirst({ on, onChange }: { on: boolean; onChange(on: boolean): void }) {
  return (
    <Detail tip={<DetailCard title="Plan first" sub="The agent plans first and asks before changing anything">Shift-Tab turns it on or off</DetailCard>}>
      <button type="button" className={`chat-chip ${on ? 'is-on' : ''}`} aria-pressed={on} onClick={() => onChange(!on)}>
        <ClipboardList size={13} aria-hidden /> Plan first
      </button>
    </Detail>
  );
}
