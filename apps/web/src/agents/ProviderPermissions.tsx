import { useEffect, useRef, useState } from 'react';
import { Check, Shield, ShieldAlert } from 'lucide-react';
import type { AiCliId } from '@lanka/core';
import { askConfirm } from '../ui/confirm.tsx';
import { useMenuKeys, usePopover } from '../ui/usePopover.ts';
import { usePickerPosition } from './RunPickers.tsx';

const modes = {
  codex: [
    ['read-only', 'Read only', 'Keep the Codex filesystem sandbox read-only.'],
    ['untrusted', 'Ask first', 'Allow workspace writes. Ask before untrusted commands.'],
    ['on-request', 'Workspace', 'Allow workspace writes. Codex decides when to ask.'],
    ['never', 'Workspace · deny prompts', 'Allow workspace writes and deny requests for more access.'],
    ['danger-full-access', 'Full access', 'Remove sandbox and approval checks for one message. Files outside the workspace may change.'],
  ],
  claude: [
    ['manual', 'Ask first', 'Ask before using tools that need permission.'],
    ['plan', 'Plan', 'Explore and plan without making file edits.'],
    ['acceptEdits', 'Accept edits', 'Automatically approve eligible file edits.'],
    ['dontAsk', 'Deny prompts', 'Decline tools that would need approval.'],
    ['auto', 'Auto', 'Use Claude’s automatic review when available.'],
    ['bypassPermissions', 'Bypass permissions', 'Skip Claude’s permission checks for one message.'],
  ],
} as const;

export const elevated = (id: string) => id === 'danger-full-access' || id === 'bypassPermissions';
export const permissionName = (cli: AiCliId, value?: string) => (modes[cli].find(([id]) => id === value) ?? modes[cli][0])[1];

export function ProviderPermissions({ cli, value, onChange }: { cli: AiCliId; value: string; onChange(mode: string): void }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const box = usePopover(open, setOpen, undefined, { grow: false });
  const panel = usePickerPosition(trigger, open, true, true);
  useMenuKeys(box, open, setOpen);
  useEffect(() => {
    if (open) panel.current?.querySelector<HTMLButtonElement>('[aria-checked=true]')?.focus();
  }, [open, panel]);
  const provider = cli === 'codex' ? 'Codex' : 'Claude Code';
  const label = provider + ' permissions';
  const current = permissionName(cli, value);
  const Icon = elevated(value) ? ShieldAlert : Shield;
  const choose = async (id: string, detail: string) => {
    setOpen(false);
    trigger.current?.focus();
    if (elevated(id) && !await askConfirm(detail + ' Canvas access stays separate.', { ok: 'Allow for one message', danger: true })) return;
    onChange(id);
  };
  return (
    <div className="chat-pick" ref={box} onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      <button type="button" ref={trigger} className={`chat-chip provider-permissions ${elevated(value) ? 'is-elevated' : ''}`}
        aria-label={`${label}, ${current}`} title={`${label} · ${current}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon size={14} aria-hidden /><span>{current}</span>
      </button>
      {open && <div ref={panel} popover="manual" className="menu provider-modes" role="menu" aria-label={label}
        onMouseDown={(e) => { if (e.target instanceof Element && e.target.closest('button')) e.preventDefault(); }}>
        <div className="chat-access-heading">{label}</div>
        {modes[cli].map(([id, name, detail]) => (
          <button type="button" role="menuitemradio" key={id} aria-label={name} aria-checked={current === name}
            tabIndex={current === name ? 0 : -1} onClick={() => void choose(id, detail)}>
            <span>{name}<small>{detail}</small></span>{current === name && <Check size={15} aria-hidden />}
          </button>
        ))}
        <p>Applies to runs Lanka starts. Shell tools stay restricted. Canvas access is separate.</p>
      </div>}
    </div>
  );
}
