// The sidebar's top: one menu for Lanka and you (the mark and the name), and the bell.

import { useState, type ReactNode } from 'react';
import { Check, ChevronDown, CircleHelp, Download, Info, Palette, Plug, RotateCw, Settings, SunMoon } from 'lucide-react';
import type { AppUser } from '@lanka/core';
import { navigate } from '../router.ts';
import { Logo, Wordmark } from '../ui/Logo.tsx';
import { Submenu } from '../ui/Submenu.tsx';
import { useMenuKeys, usePopover } from '../ui/usePopover.ts';
import { setTheme, THEMES, useTheme } from './theme.ts';
import { useTourMenu } from './onboarding.ts';
import { restartToUpdate, useAppUpdate } from '../desktop.ts';

export interface MenuActions {
  siteName: string;
  me: AppUser;
  onAbout(): void;
  onPersonalize(): void;
  onHelp(): void;
  /** Connect AI: the subscription CLIs. */
  onClaude(): void;
}

function Item({ icon, label, kbd, pointed, onClick, title }: { icon: ReactNode; label: string; kbd?: string; pointed?: boolean; onClick(): void; title?: string }) {
  return (
    <button role="menuitem" className={pointed ? 'is-pointed' : undefined} onClick={onClick} title={title}>
      {icon} {label}
      {kbd && <kbd className="menu-kbd">{kbd}</kbd>}
    </button>
  );
}

export function AppMenu(p: MenuActions) {
  const [own, setOpen] = useState(false);
  const box = usePopover(own, setOpen);
  const tour = useTourMenu();
  const held = tour?.menu === 'lanka';
  const open = own || held;
  useMenuKeys(box, own, setOpen);
  const pointAt = held ? tour?.item : undefined;
  /** Closes the menu, then runs the item. */
  const item = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };
  const { me } = p;
  const update = useAppUpdate();
  const theme = useTheme();
  return (
    <div className="nav-menu" ref={box}>
      <button className="nav-mark" data-tour="lanka-menu" title={`${p.siteName} · ${me.name}`} aria-label="Lanka menu" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen((o) => !o)}>
        <Logo size={20} />
        <span className="nav-site">{p.siteName === 'Lanka' ? <Wordmark height={18} /> : p.siteName}</span>
        <ChevronDown size={13} aria-hidden />
      </button>
      {open && (
        <div className="menu" role="menu" data-tour-menu="lanka">
          <div className="menu-who">
            <b>{me.name}</b>
            <span>On this computer</span>
          </div>
          <Item icon={<Palette size={15} />} label="Personalize…" onClick={item(p.onPersonalize)} />
          <Submenu icon={<SunMoon size={15} />} label="Theme">
            {THEMES.map((t) => (
              <button key={t.id} type="button" role="menuitemradio" aria-checked={theme === t.id} onClick={item(() => setTheme(t.id))}>
                {t.label}
                <Check size={14} className="menu-check" aria-hidden />
              </button>
            ))}
          </Submenu>
          <Item icon={<CircleHelp size={15} />} label="Help and shortcuts" kbd="?" onClick={item(p.onHelp)} />
          <Item icon={<Info size={15} />} label="About Lanka…" onClick={item(p.onAbout)} />
          {update.phase === 'ready' && <Item icon={<RotateCw size={15} />} label="Restart to update" title={`Lanka ${update.version} is ready`} onClick={item(restartToUpdate)} />}
          {update.phase === 'available' && <Item icon={<Download size={15} />} label={`Download Lanka ${update.version}`} onClick={item(() => window.open(update.url, '_blank', 'noreferrer'))} />}
          <div className="menu-sep" />
          <Item icon={<Plug size={15} />} label="Connect AI…" onClick={item(p.onClaude)} />
          <div className="menu-sep" />
          <Item icon={<Settings size={15} />} label="Settings…" pointed={pointAt === 'hosting'} onClick={item(() => navigate('/settings'))} />
        </div>
      )}
    </div>
  );
}
