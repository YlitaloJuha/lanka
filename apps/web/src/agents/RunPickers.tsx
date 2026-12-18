// The model and effort of the CLI runs Lanka starts, and the canvas access of a chat message.

import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type RefObject } from 'react';
import { Check, ChevronDown, Globe, Lock, Pencil, Plus, Search, ShieldCheck, ShieldOff, SlidersHorizontal, Star, Zap } from 'lucide-react';
import { AGENT_EFFORTS, AI_MODELS, CODEX_EFFORTS, MODEL_ID, modelName, type AgentEffort, type AgentThinking, type AiCli, type AiCliId } from '@lanka/core';
import { ProviderLogo } from './ProviderLogo.tsx';
import { api } from '../api.ts';
import { Detail, DetailCard } from '../ui/Detail.tsx';
import { useMenuKeys, usePopover } from '../ui/usePopover.ts';
import './model-picker.css';

// In WKWebView a button click can focus the enclosing Assistant before click fires.
// Keep the current menu focus until its action runs. Text inputs still take focus normally.
function keepMenuFocus(event: MouseEvent) {
  if (event.target instanceof Element && event.target.closest('button')) event.preventDefault();
}

export const cliOf = (name: string | undefined): AiCliId => (/codex/i.test(name ?? '') ? 'codex' : 'claude');

/** The top layer keeps the menu out of the Assistant's clipping area, even in a scrollable dialog. */
export function usePickerPosition(anchor: RefObject<HTMLElement | null>, open: boolean, up: boolean, end = false) {
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const menu = panel.current;
    const trigger = anchor.current;
    if (!open || !trigger || !menu) return;
    menu.showPopover?.();
    const place = () => {
      const r = trigger.getBoundingClientRect();
      const edge = 8;
      const above = r.top - edge;
      const below = innerHeight - r.bottom - edge;
      menu.style.maxHeight = `${Math.min(innerHeight - 2 * edge, Math.max(190, above - edge, below - edge))}px`;
      const h = menu.offsetHeight;
      const w = menu.offsetWidth;
      const top = up ? above >= h || above >= below : below < h && above > below;
      const clamp = (n: number, max: number) => Math.max(edge, Math.min(n, max - edge));
      const x = clamp(end ? r.right - w : r.left, innerWidth - w);
      menu.style.left = `${x}px`;
      menu.style.top = `${clamp(top ? above - h : r.bottom + edge, innerHeight - h)}px`;
      menu.style.transformOrigin = `${clamp(r.left + r.width / 2 - x, w)}px ${top ? 'bottom' : 'top'}`;
    };
    place();
    const resize = new ResizeObserver(place);
    resize.observe(menu);
    resize.observe(trigger);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      resize.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, up, end, anchor]);
  return panel;
}

function EffortIcon({ value }: { value: AgentEffort }) {
  if (!value) return <SlidersHorizontal size={14} aria-hidden />;
  if (value === 'max') return <Zap size={14} aria-hidden />;
  const level = AGENT_EFFORTS.findIndex((e) => e.id === value);
  return (
    <svg aria-hidden width="14" height="14" viewBox="0 0 14 14">
      {[5, 7, 9, 11].map((h, i) => <rect key={h} x={4 * i} y={13 - h} width="2" height={h} rx="0.5" fill="currentColor" opacity={i < level ? 1 : 0.3} />)}
    </svg>
  );
}

interface Provider {
  id: AiCliId;
  name: string;
  state: string;
  connected: boolean;
  idle: boolean;
  select(startSession: boolean): Promise<void>;
}

interface RunPickerProps {
  cli?: AiCliId;
  labelled?: boolean;
  up?: boolean;
  onChanged?(command: string | null): void;
  chat?: {
    providers: Provider[];
    stateText: string;
    warn?: boolean;
    onConnect(): void;
    access: CanvasAccess;
    onAccess(value: CanvasAccess): void;
  };
}

export function RunPickers(props: RunPickerProps) {
  const [thinking, setThinking] = useState<AgentThinking>();
  const [clis, setClis] = useState<AiCli[]>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    void api.claudeLocal().then((i) => setThinking(i.thinking), (e: Error) => setError(e.message));
    void api.aiClis().then((r) => setClis(r.clis), () => {});
  }, []);
  if (error) return props.chat
    ? <button type="button" className="chat-chip is-warn" title={error} onClick={props.chat.onConnect}>Check providers</button>
    : <span className="form-error small" role="alert">{error}</span>;
  return thinking && <RunControls {...props} thinking={thinking} setThinking={setThinking} clis={clis} />;
}

type Column = 'Model' | 'Effort';
const alreadyOpen = () => {};

// Provider settings and the composer can both be open. Roll back to the last successful write.
const pickers = new Set<(thinking: AgentThinking) => void>();
let pending: Promise<AgentThinking> | undefined;

async function saveThinking(previous: AgentThinking, next: AgentThinking) {
  pickers.forEach((update) => update(next));
  const before = pending ?? Promise.resolve(previous);
  const save = before.then(() => api.claudeLocalThinking(next));
  const settled = save.then((r) => r.thinking, () => before);
  pending = settled;
  const stored = await settled;
  if (pending !== settled) return false;
  pending = undefined;
  pickers.forEach((update) => update(stored));
  await save;
  return true;
}

function focusChoice(column: HTMLDivElement | null) {
  const button = column?.querySelector<HTMLElement>('[aria-checked="true"]') ?? column?.querySelector<HTMLElement>('[role^="menuitem"]');
  button?.focus();
}

const FAVORITES = 'lanka.favoriteModels';
function favorites(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(FAVORITES) ?? '[]');
    return Array.isArray(saved) ? saved.filter((v) => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

function choicesFor(cli: AiCliId, thinking: AgentThinking, clis?: AiCli[]) {
  const model = cli === 'claude' ? thinking.model : (thinking.models?.codex ?? '');
  const effort = cli === 'claude' ? thinking.effort : (thinking.efforts?.codex ?? '');
  const levels = cli === 'claude' ? AGENT_EFFORTS : CODEX_EFFORTS;
  const own = clis?.find((c) => c.id === cli)?.defaultModel;
  const choices = [...AI_MODELS[cli], { id: '', name: own ? `Default (${modelName(own)})` : 'Default', blurb: 'Use the CLI’s own model' }];
  if (model && !choices.some((c) => c.id === model)) choices.push({ id: model, name: model, blurb: 'Your own model id' });
  const current = choices.find((c) => c.id === model)!;
  const level = levels.find((c) => c.id === effort) ?? levels[0]!;
  return {
    model, effort, levels, level, current,
    name: model ? current.name : own ? modelName(own) : undefined,
    choices: choices.map((c) => ({ ...c, cli })),
  };
}

export function RunControls({ cli = 'claude', labelled = false, up = false, onChanged, thinking, setThinking, clis, chat }: RunPickerProps & {
  thinking: AgentThinking;
  setThinking(next: AgentThinking): void;
  clis: AiCli[] | undefined;
}) {
  const [column, setColumn] = useState<Column>();
  const [search, setSearch] = useState('');
  const [typing, setTyping] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<AiCliId | 'favorites'>();
  const [stars, setStars] = useState<string[]>(() => chat ? favorites() : []);
  const modelButton = useRef<HTMLButtonElement>(null);
  const effortButton = useRef<HTMLButtonElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const models = useRef<HTMLDivElement>(null);
  const efforts = useRef<HTMLDivElement>(null);
  const filter = useRef<HTMLInputElement>(null);
  const open = column !== undefined;
  const close = (back = false) => {
    if (back) (column === 'Effort' && !chat ? effortButton : modelButton).current?.focus({ preventScroll: true });
    setColumn(undefined);
    setSearch('');
    setTyping(false);
    setView(undefined);
  };
  const box = usePopover(open, () => close(), undefined, { grow: false });
  const panel = usePickerPosition(box, open, up, !!chat);
  useMenuKeys(rail, open, alreadyOpen);
  useMenuKeys(models, open, alreadyOpen);
  useMenuKeys(efforts, open, alreadyOpen);
  useEffect(() => {
    if (column === 'Model') filter.current?.focus();
    if (column === 'Effort') focusChoice(efforts.current);
  }, [column]);

  useEffect(() => {
    pickers.add(setThinking);
    return () => { pickers.delete(setThinking); };
  }, [setThinking]);

  // Browsing another provider leaves the current chat alone until a model is chosen.
  const source = chat?.providers.find((p) => p.id === cli);
  const target = view && view !== 'favorites' ? view : cli;
  const provider = chat?.providers.find((p) => p.id === target);
  const active = choicesFor(cli, thinking, clis);
  const { current, choices, model, levels, level, effort } = target === cli ? active : choicesFor(target, thinking, clis);
  const list = view === 'favorites' && chat
    ? chat.providers.flatMap(({ id: cli }) => stars.filter((key) => key.startsWith(`${cli}:`)).map((key) => {
        const id = key.slice(cli.length + 1);
        const saved = AI_MODELS[cli].find((c) => c.id === id);
        return { cli, id, name: saved?.name ?? id, blurb: saved?.blurb ?? 'Your own model id' };
      })).filter((c) => MODEL_ID.test(c.id))
    : choices;
  const shown = list.filter((c) => `${c.name} ${c.id}`.toLowerCase().includes(search.trim().toLowerCase()));
  const toggleStar = (key: string) => {
    const next = stars.includes(key) ? stars.filter((k) => k !== key) : [...stars, key];
    setStars(next);
    try { localStorage.setItem(FAVORITES, JSON.stringify(next)); } catch { /* Still available for this chat. */ }
  };
  const connect = () => {
    close(true);
    chat?.onConnect();
  };
  const browse = (id: AiCliId | 'favorites') => {
    if (id !== 'favorites' && id !== cli && !chat?.providers.find((p) => p.id === id)?.connected) return connect();
    setView(id);
    setSearch('');
    setTyping(false);
    if (models.current) models.current.scrollTop = 0;
    filter.current?.focus();
  };
  const apply = async (id: AiCliId, next?: AgentThinking, command?: string, startSession = false) => {
    if (busy) return;
    const dest = chat?.providers.find((p) => p.id === id);
    const switching = !!dest && (id !== cli || startSession);
    if (switching && !dest.connected) return connect();
    if (switching) setBusy(true);
    setError(undefined);
    try {
      if (next && !await saveThinking(thinking, next)) return;
      if (switching) {
        await dest.select(startSession);
        close(true);
      } else if (next) onChanged?.(command ?? null);
    } catch (e) {
      setError((e as Error).message);
      if (!switching) close(true);
    } finally {
      if (switching) setBusy(false);
    }
  };
  const chooseModel = (id: string, owner = target) => {
    const unchanged = choicesFor(owner, thinking, clis).model === id;
    const next = owner === 'claude' ? { ...thinking, model: id } : { ...thinking, models: id ? { codex: id } : {} };
    void apply(owner, unchanged ? undefined : next, owner === 'claude' ? `/model ${id || 'default'}` : undefined);
    setSearch('');
    setTyping(false);
    if (owner === cli) focusChoice(efforts.current);
  };
  const chooseEffort = (id: AgentEffort) => {
    if (id !== effort) {
      if (target === 'claude') void apply(target, { ...thinking, effort: id }, id ? `/effort ${id}` : undefined);
      else if (id !== 'max') void apply(target, { ...thinking, efforts: id ? { codex: id } : {} });
    } else if (target !== cli) void apply(target);
    if (target === cli) close(true);
  };
  const keys = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.defaultPrevented) return;
    const digit = Number(e.key);
    if (e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && digit >= 1 && digit <= 9 && shown[digit - 1]) {
      e.preventDefault();
      e.stopPropagation();
      const choice = shown[digit - 1]!;
      chooseModel(choice.id, choice.cli);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.target instanceof HTMLInputElement) {
      if (e.target !== filter.current) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        focusChoice(models.current);
      } else if (e.key === 'ArrowLeft' && e.target.selectionStart === 0 && chat) {
        e.preventDefault();
        focusChoice(rail.current);
      } else if (e.key === 'ArrowRight' && e.target.selectionStart === search.length) {
        e.preventDefault();
        focusChoice(efforts.current);
      } else if (e.key === 'Enter' && shown[0]) {
        e.preventDefault();
        chooseModel(shown[0].id, shown[0].cli);
      }
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      if (rail.current?.contains(e.target as Node)) filter.current?.focus();
      else if (e.key === 'ArrowRight') focusChoice(efforts.current);
      else if (models.current?.contains(e.target as Node) && chat) focusChoice(rail.current);
      else focusChoice(models.current);
    }
  };
  const trigger = (name: Column) => ({
    type: 'button' as const,
    className: 'chat-chip',
    'aria-haspopup': 'dialog' as const,
    'aria-expanded': column === name,
    onClick: () => column === name ? close() : setColumn(name),
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key !== 'ArrowDown') return;
      e.preventDefault();
      setColumn(name);
    },
  });
  return (
    <div className={chat ? 'chat-pickers chat-state' : 'chat-pickers'}>
      {labelled && <span className="muted small">Lanka’s runs use</span>}
      <div className="chat-run" ref={box} onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) close(); }}>
        {chat && source ? (
          <button {...trigger('Model')} ref={modelButton} className={`chat-chip chat-provider${chat.warn ? ' is-warn' : ''}`}
            title={`${source.name}: ${chat.stateText}`} aria-label={`${source.name}, Model: ${active.current.name}, Effort: ${active.level.name}. ${chat.stateText}`}>
            <ProviderLogo cli={cli} size={16} />
            <span className="chat-choice">{active.name ?? source.name}</span>
            <span className="chat-level">{active.level.name}</span>
          </button>
        ) : (
          <>
            <Detail tip={<DetailCard title="Model" aside={current.name} sub={current.blurb} />}>
              <button {...trigger('Model')} ref={modelButton} aria-label={`Model: ${current.name}`}>
                {labelled && <ProviderLogo cli={cli} size={14} />}
                <span className="chat-choice">{active.name ?? 'Default model'}</span>
              </button>
            </Detail>
            <Detail tip={<DetailCard title="Effort" aside={level.name} sub={level.blurb} />}>
              <button {...trigger('Effort')} ref={effortButton} aria-label={`Effort: ${level.name}`}>
                <EffortIcon value={effort} />
                <span className="chat-level">{labelled && !effort ? 'Default effort' : level.name}</span>
                <ChevronDown size={12} aria-hidden />
              </button>
            </Detail>
          </>
        )}
        {open && (
          <div className="menu chat-run-menu" popover="manual" role="dialog" aria-label="Model and reasoning" ref={panel} data-esc-own onMouseDown={keepMenuFocus} onKeyDown={keys}>
            <div className="chat-run-columns">
              {chat && (
                <div className="model-rail" role="menu" aria-label="Providers" ref={rail}>
                  <button type="button" role="menuitemradio" aria-label="Favorites" title="Favorites" aria-checked={view === 'favorites'} onClick={() => browse('favorites')}>
                    <Star size={18} fill="currentColor" aria-hidden />
                  </button>
                  <span className="model-divider" />
                  {chat.providers.map((p) => {
                    const label = `${p.name} · ${p.state}${!p.connected ? ' · Connect AI…' : ''}`;
                    return (
                      <button key={p.id} data-cli={p.id} type="button" role="menuitemradio" disabled={busy}
                        aria-label={label} title={label} aria-checked={(view ?? cli) === p.id} onClick={() => browse(p.id)}>
                        <ProviderLogo cli={p.id} size={19} />
                      </button>
                    );
                  })}
                  <button type="button" role="menuitem" aria-label="Manage providers" title="Manage providers" onClick={connect}>
                    <Plus size={18} aria-hidden />
                  </button>
                </div>
              )}
              <div className="model-list">
                <label className="chat-run-heading">
                  <Search size={16} aria-hidden />
                  <input className="bare" aria-label="Search models" placeholder="Search models…" value={search} ref={filter}
                    onChange={(e) => setSearch(e.target.value)} />
                </label>
                <div role="menu" aria-label="Model" ref={models}>
                  {shown.map((c, i) => {
                    const key = `${c.cli}:${c.id}`;
                    const checked = c.id === model && c.cli === target;
                    const starred = stars.includes(key);
                    return (
                      <div key={key} className="model-option" role="none">
                        <button className="menu-item" type="button" role="menuitemradio" aria-checked={checked} disabled={busy}
                          title={c.blurb} tabIndex={checked ? 0 : -1} aria-keyshortcuts={i < 9 ? `Control+${i + 1}` : undefined}
                          onClick={() => chooseModel(c.id, c.cli)}>
                          <ProviderLogo cli={c.cli} size={16} />
                          <span className="chat-pick-words">{c.name}</span>
                          {checked && <Check size={14} aria-hidden />}
                          {i < 9 && <kbd className="menu-kbd" aria-hidden>Ctrl+{i + 1}</kbd>}
                        </button>
                        {chat && c.id && (
                          <button type="button" className="model-star" aria-label={`Favorite ${c.name}`} aria-pressed={starred} onClick={() => toggleStar(key)}>
                            <Star size={14} fill={starred ? 'currentColor' : 'none'} aria-hidden />
                          </button>
                        )}
                      </div>
                    );
                  })}
                  {!shown.length && <span className="muted small">{view === 'favorites' && !search ? 'Star a model to find it here.' : 'No matching models'}</span>}
                  {view !== 'favorites' && <button type="button" role="menuitem" className="menu-item" onClick={() => setTyping(true)}>
                    <Pencil size={14} aria-hidden /> Other model…
                  </button>}
                </div>
                {typing && <OtherModel initial={search} onPick={chooseModel} />}
              </div>
              <div className="model-effort">
                <div className="chat-run-heading">Reasoning <span>{current.name}</span></div>
                <div role="menu" aria-label={chat ? 'Reasoning' : 'Effort'} ref={efforts}>
                  {levels.map((c) => (
                    <button className="menu-item" key={c.id} type="button" role="menuitemradio" aria-checked={effort === c.id} tabIndex={effort === c.id ? 0 : -1}
                      disabled={busy} title={c.blurb} onClick={() => chooseEffort(c.id)}>
                      {c.name}
                      <Check size={14} className="menu-check" aria-hidden />
                    </button>
                  ))}
                </div>
              </div>
            </div>
            {chat && provider && (
              <div className="model-tools">
                {target !== cli || provider.idle ? (
                  <button type="button" className="btn small" disabled={busy} onClick={() => void apply(target, undefined, undefined, provider.idle)}>
                    {provider.idle ? 'Start session' : `New chat with ${provider.name}`}
                  </button>
                ) : <span>{provider.name} · {provider.state}</span>}
                <EditMode value={chat.access} onChange={chat.onAccess} />
              </div>
            )}
            {error && <span className="form-error small" role="alert">{error}</span>}
          </div>
        )}
      </div>
      {!open && error && <span className="form-error small" role="alert">{error}</span>}
    </div>
  );
}

function OtherModel({ initial, onPick }: { initial: string; onPick(id: string): void }) {
  const [text, setText] = useState(initial);
  const id = text.trim();
  const valid = MODEL_ID.test(id);
  return (
    <form className="chat-pick-other" onSubmit={(e) => { e.preventDefault(); if (valid) onPick(id); }}>
      <input aria-label="Model id" placeholder="Model id" value={text} maxLength={100} aria-invalid={!!id && !valid} onChange={(e) => setText(e.target.value)} autoFocus />
      <button type="submit" className="btn small primary" disabled={!valid}>Use</button>
    </form>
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

const ACCESS = [
  { id: 'read-only', name: 'Read only', icon: Lock, note: 'Answer questions without proposing or applying canvas changes.' },
  { id: 'suggest', name: 'Suggest edits', icon: ShieldCheck, note: 'Keep changes private until you review and apply them.' },
  { id: 'direct', name: 'Direct edit', icon: ShieldOff, note: 'Allow live canvas changes for the next message only.' },
] as const;
export type CanvasAccess = (typeof ACCESS)[number]['id'];

export function EditMode({ value, onChange }: { value: CanvasAccess; onChange(value: CanvasAccess): void }) {
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<CanvasAccess>();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const box = usePopover(open, setOpen, undefined, { grow: false });
  const panel = usePickerPosition(trigger, open, true, true);
  useMenuKeys(box, open, setOpen);
  useEffect(() => {
    if (open) focusChoice(panel.current);
    else setPreview(undefined);
  }, [open, panel]);
  const { name, icon: Icon, note } = ACCESS.find((a) => a.id === value)!;
  const shown = ACCESS.find((a) => a.id === (preview ?? value))!;
  return (
    <div className="chat-pick" ref={box} onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      <Detail tip={<DetailCard title="Canvas access" aside={name} sub={note}>Shift+Tab switches modes</DetailCard>}>
        <button type="button" className={`chat-chip edit-mode is-${value}`} aria-label={name} aria-keyshortcuts="Shift+Tab" aria-haspopup="menu" ref={trigger}
          aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon size={14} aria-hidden /><span>{name}</span>
        </button>
      </Detail>
      {open && (
        <div className="menu chat-access-menu" ref={panel} popover="manual" role="menu" aria-label="Canvas access" aria-orientation="horizontal" data-esc-own onMouseDown={keepMenuFocus}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
              trigger.current?.focus();
              return;
            }
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            e.preventDefault();
            const row = e.target as HTMLElement;
            const next = e.key === 'ArrowLeft' ? row.previousElementSibling : row.nextElementSibling;
            if (next instanceof HTMLButtonElement) next.focus();
          }}>
          <div className="chat-access-heading">Canvas access <kbd className="menu-kbd">Shift+Tab</kbd></div>
          <div className="chat-access-options" onPointerLeave={() => setPreview(undefined)}>
            {ACCESS.map((a) => (
              <button type="button" key={a.id} aria-label={a.name} aria-describedby={id + a.id} role="menuitemradio" aria-checked={a.id === value} tabIndex={a.id === value ? 0 : -1}
                onFocus={() => setPreview(a.id)} onPointerEnter={() => setPreview(a.id)}
                onClick={() => { onChange(a.id); setOpen(false); trigger.current?.focus(); }}>
                <a.icon size={15} aria-hidden />
                <span className="sr-only" id={id + a.id}>{a.note}</span>
              </button>
            ))}
          </div>
          <div className="chat-access-preview" aria-hidden="true">
            <b>{shown.name}</b>
            <span>{shown.note}</span>
          </div>
        </div>
      )}
    </div>
  );
}
