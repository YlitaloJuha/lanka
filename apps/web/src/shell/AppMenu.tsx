// Fixed sidebar actions and the signed-in person's menu.

import { useRef, useState, type ReactNode } from 'react';
import { ChartNoAxesColumn, Check, CircleHelp, Download, Info, Palette, Plug, RotateCw, Settings, SunMoon, Users } from 'lucide-react';
import type { AppUser } from '@lanka/core';
import { colorFor, initials } from '../presence.ts';
import { navigate } from '../router.ts';
import { Detail } from '../ui/Detail.tsx';
import { Submenu } from '../ui/Submenu.tsx';
import { useMenuKeys, usePopover } from '../ui/usePopover.ts';
import { setTheme, THEMES, useTheme } from './theme.ts';
import { showAbout } from './AboutDialog.tsx';
import { isApp, restartToUpdate, useAppUpdate } from '../desktop.ts';

export interface MenuActions {
  me: AppUser;
  onPersonalize(): void;
  onHelp(): void;
}

const pages = [
  { path: '/settings', label: 'Settings', Icon: Settings },
  { path: '/settings/usage', label: 'Usage', Icon: ChartNoAxesColumn },
  { path: '/settings/ai', label: 'Connect AI', Icon: Plug },
];

export function AppMenu(p: MenuActions) {
  return (
    <div className="nav-tools" role="group" aria-label="Sidebar actions" data-tour="sidebar-actions">
      {pages.map(({ path: to, label, Icon }) => (
        <Detail key={to} tip={label} side="top">
          <button type="button" className="icon" aria-label={label} aria-haspopup="dialog" data-tour={to === '/settings' ? 'settings' : undefined} onClick={() => navigate(to)}>
            <Icon size={16} aria-hidden />
          </button>
        </Detail>
      ))}
      <Detail tip="Help and shortcuts (?)" side="top">
        <button type="button" className="icon" aria-label="Help" aria-haspopup="dialog" aria-keyshortcuts="?" onClick={p.onHelp}>
          <CircleHelp size={16} aria-hidden />
        </button>
      </Detail>
      <ProfileMenu {...p} />
    </div>
  );
}

function Item({ icon, label, onClick, title }: { icon: ReactNode; label: string; onClick(): void; title?: string }) {
  return (
    <button type="button" role="menuitem" onClick={onClick} title={title}>
      {icon} {label}
    </button>
  );
}

function ProfileMenu({ me, onPersonalize }: MenuActions) {
  const [open, setOpen] = useState(false);
  const box = usePopover(open, setOpen);
  const trigger = useRef<HTMLButtonElement>(null);
  useMenuKeys(box, open, setOpen);
  const item = (fn: () => void) => () => {
    // The destination dialog should return to Profile, as its menu row is about to disappear.
    trigger.current?.focus();
    setOpen(false);
    fn();
  };
  const update = useAppUpdate();
  const theme = useTheme();
  return (
    <div
      className="nav-menu"
      ref={box}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <Detail tip={`Profile · ${me.name}`} side="top">
        <button type="button" ref={trigger} className="icon" data-tour="profile" aria-label="Profile" aria-description={me.name} aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen((o) => !o)}>
          <span className="avatar" style={{ background: colorFor(me.id) }} aria-hidden>{initials(me.name)}</span>
        </button>
      </Detail>
      {open && (
        <div className="menu" role="menu" aria-label="Profile">
          <div className="menu-who">
            <b>{me.name}</b>
            <span>On this computer</span>
          </div>
          <Item icon={<Palette size={15} />} label="Personalize…" onClick={item(onPersonalize)} />
          <Submenu icon={<SunMoon size={15} />} label="Theme">
            {THEMES.map((t) => (
              <button key={t.id} type="button" role="menuitemradio" aria-checked={theme === t.id} onClick={item(() => setTheme(t.id))}>
                {t.label}
                <Check size={14} className="menu-check" aria-hidden />
              </button>
            ))}
          </Submenu>
          <Item icon={<Users size={15} />} label="Accounts" onClick={item(() => navigate('/settings/accounts'))} />
          <div className="menu-sep" />
          <Item icon={<Info size={15} />} label="About Lanka…" onClick={item(() => showAbout())} />
          {isApp() && <Item icon={<RotateCw size={15} />} label="Check for updates" onClick={item(() => showAbout(true))} />}
          {update.phase === 'ready' && <Item icon={<RotateCw size={15} />} label="Restart to update" title={`Lanka ${update.version} is ready`} onClick={item(restartToUpdate)} />}
          {update.phase === 'available' && <Item icon={<Download size={15} />} label={`Download Lanka ${update.version}`} onClick={item(() => window.open(update.url, '_blank', 'noreferrer'))} />}
        </div>
      )}
    </div>
  );
}
