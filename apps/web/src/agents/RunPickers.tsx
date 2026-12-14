// The composer's quiet row of controls: the model of Lanka's own runs of the connected CLI (suggested models, its own
// default first, any other id typed in) and, for Claude Code, the effort (saved for each run it starts; a session you have open
// keeps its own until /model or /effort in its window), and edit mode.

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, ChevronDown, FilePenLine, Globe, Pencil } from 'lucide-react';
import { AGENT_EFFORTS, AI_MODELS, MODEL_ID, modelName, type AgentThinking, type AiCli, type AiCliId } from '@lanka/core';
import { ProviderLogo } from './ProviderLogo.tsx';
import { api } from '../api.ts';
import { Detail, DetailCard } from '../ui/Detail.tsx';
import { useMenuKeys, usePopover } from '../ui/usePopover.ts';

interface Choice {
  id: string;
  name: string;
  blurb: string;
}

export const cliOf = (name: string | undefined): AiCliId => (/codex/i.test(name ?? '') ? 'codex' : 'claude');

function Picker({ label, value, choices, onPick, up, other, cli }: { cli?: AiCliId; label: string; value: string; choices: readonly Choice[]; onPick(id: string): void; up?: boolean; other?: boolean }) {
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
          {cli && <ProviderLogo cli={cli} size={14} />}
          <span className="chat-choice">{chip}</span>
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
              {cli && <ProviderLogo cli={cli} size={16} />}
              <span className="chat-pick-words">
                <span>{c.name}</span>
                <small>{c.blurb}</small>
              </span>
              <Check size={14} className="menu-check" aria-hidden />
            </button>
          ))}
          {other && !choices.some((c) => c.id === value) && (
            <button type="button" role="menuitemradio" aria-checked onClick={() => setOpen(false)}>
              {cli && <ProviderLogo cli={cli} size={16} />}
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
interface RunPickerProps {
  cli?: AiCliId;
  labelled?: boolean;
  up?: boolean;
  onChanged?(command: string): void;
}

export function RunPickers(props: RunPickerProps) {
  const [thinking, setThinking] = useState<AgentThinking>();
  const [clis, setClis] = useState<AiCli[]>();
  useEffect(() => {
    void api.claudeLocal().then((i) => setThinking(i.thinking), () => {});
    void api.aiClis().then((r) => setClis(r.clis), () => {});
  }, []);
  return thinking && <RunControls {...props} thinking={thinking} setThinking={setThinking} clis={clis} />;
}

export function RunControls({ cli = 'claude', labelled = false, up = false, onChanged, thinking, setThinking, clis }: RunPickerProps & {
  thinking: AgentThinking;
  setThinking(next: AgentThinking): void;
  clis: AiCli[] | undefined;
}) {
  const [error, setError] = useState<string>();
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
  const choices: Choice[] = [{ id: '', name: own ? `Default (${modelName(own)})` : 'Default', blurb: 'Use the CLI’s own choice' }, ...AI_MODELS[cli]];
  return (
    <div className="chat-pickers">
      {labelled && <span className="muted small">Lanka’s runs use</span>}
      <Picker label="Model" cli={cli} value={model} choices={choices} up={up} other onPick={chooseModel} />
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

export function WebSearch({ on, onChange }: { on: boolean; onChange(on: boolean): void }) {
  return (
    <Detail tip={<DetailCard title="Web search" sub="Ask the agent to search the web and link its sources for this message.">Search queries go to the provider. Availability depends on your agent.</DetailCard>}>
      <button type="button" className={`chat-chip ${on ? 'is-on' : ''}`} aria-label="Web search" aria-pressed={on} onClick={() => onChange(!on)}>
        <Globe size={14} aria-hidden /><span>Web</span>
      </button>
    </Detail>
  );
}

export function EditMode({ on, onChange }: { on: boolean; onChange(on: boolean): void }) {
  const title = on ? 'Direct edit' : 'Suggest edits';
  const Icon = on ? Pencil : FilePenLine;
  const sub = on ? 'The next message can change the live canvas immediately.' : 'Review private suggestions before the team sees them.';
  return (
    <Detail tip={<DetailCard title={title} sub={sub}>Shift+Tab switches modes</DetailCard>}>
      <button type="button" className={`chat-chip edit-mode ${on ? 'is-direct' : 'is-on'}`} aria-label={title} aria-keyshortcuts="Shift+Tab" onClick={() => onChange(!on)}>
        <Icon size={13} aria-hidden /><span>{title}</span>
      </button>
    </Detail>
  );
}
