import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { announce } from './announce.ts';

/** Copies with the Clipboard API, else the older copy command (plain HTTP, some browsers); false when neither works. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    (document.querySelector('dialog[open]') ?? document.body).append(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}

/** `name`: an accessible name when several Copy buttons sit together (it starts with the visible "Copy"). */
export function CopyButton({ text, label = 'Copy', name }: { text: string; label?: string; name?: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');
  const copy = async () => {
    const ok = await copyText(text);
    setState(ok ? 'done' : 'failed');
    announce(ok ? 'Copied' : 'Couldn’t copy: select the text and press ⌘C or Ctrl+C');
    setTimeout(() => setState('idle'), ok ? 1500 : 4000);
  };
  return (
    <button type="button" className="btn small" onClick={() => void copy()} aria-label={state === 'idle' ? name : undefined} title={state === 'failed' ? 'Select the text and press ⌘C or Ctrl+C' : undefined}>
      {state === 'done' ? <Check size={13} /> : <Copy size={13} />}
      {state === 'done' ? 'Copied' : state === 'failed' ? 'Select and copy' : label}
    </button>
  );
}
