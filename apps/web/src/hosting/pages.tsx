// The Settings pages, in the order of the left list, each at `/settings/<id>`. To add one, add an entry here: its group
// decides where it lists; `render` gets this engine's settings.

import type { ReactNode } from 'react';
import { Bot, CircleUserRound, GitBranch, HardDriveDownload, Wrench, type LucideIcon } from 'lucide-react';
import type { EngineSettings, SettingsPatch } from '@lanka/core';
import type { Crumb } from '../ui/PageHeader.tsx';
import { AccountsSection } from './AccountsSection.tsx';
import { BackupsSection } from './BackupsSection.tsx';
import { GitSection } from './GitSection.tsx';
import { RebuildIndexesSection } from './IndexesSection.tsx';
import { AdvancedSection, AiAccessSection, StorageSection } from './sections.tsx';

export interface SettingsPageProps {
  settings: EngineSettings;
  save(patch: SettingsPatch): Promise<void>;
  /** For pages that draw their own header. */
  crumbs: Crumb[];
}

export interface SettingsPageSpec {
  id: string;
  title: string;
  group: 'You' | 'This computer';
  icon: LucideIcon;
  /** Under the title. */
  intro?: string;
  /** The page draws its own `PageHeader` (to put actions or tabs in it). */
  ownHeader?: true;
  render(p: SettingsPageProps): ReactNode;
}

export const SETTINGS_PAGES: SettingsPageSpec[] = [
  {
    id: 'accounts',
    title: 'Accounts',
    group: 'You',
    icon: CircleUserRound,
    intro: 'The team hosts you sign in to. Publish a project to one from its settings, or join one through an invite link.',
    render: () => <AccountsSection />,
  },
  {
    id: 'backups',
    title: 'Backups',
    group: 'This computer',
    icon: HardDriveDownload,
    render: (p) => (
      <>
        <BackupsSection settings={p.settings} save={p.save} />
        <StorageSection settings={p.settings} save={p.save} />
        <RebuildIndexesSection />
      </>
    ),
  },
  {
    id: 'ai',
    title: 'AI',
    group: 'This computer',
    icon: Bot,
    render: () => <AiAccessSection />,
  },
  { id: 'git', title: 'Git', group: 'This computer', icon: GitBranch, ownHeader: true, render: (p) => <GitSection crumbs={p.crumbs} /> },
  { id: 'advanced', title: 'Advanced', group: 'This computer', icon: Wrench, render: () => <AdvancedSection /> },
];

/** Pages that moved or went: the old address lands on Settings' first page or the one that took it over. */
const MOVED_PAGES: Record<string, string> = { github: 'git', health: 'backups', storage: 'backups' };

export const settingsPage = (id: string | undefined) => SETTINGS_PAGES.find((p) => p.id === (MOVED_PAGES[id ?? ''] ?? id)) ?? (id ? undefined : SETTINGS_PAGES[0]);
