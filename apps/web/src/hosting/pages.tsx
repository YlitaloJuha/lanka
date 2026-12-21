// The Settings pages in navigation order. Search includes the controls on each page.

import type { ReactNode } from 'react';
import { ChartNoAxesColumn, CircleUserRound, Palette, SlidersHorizontal, GitBranch, HardDriveDownload, Plug, Wrench, type LucideIcon } from 'lucide-react';
import type { EngineSettings, SettingsPatch } from '@lanka/core';
import type { Crumb } from '../ui/PageHeader.tsx';
import { ConnectAi } from '../agents/ConnectAi.tsx';
import { UsageSection } from './UsageSection.tsx';
import { AccountsSection } from './AccountsSection.tsx';
import { BackupsSection } from './BackupsSection.tsx';
import { GitSection } from './GitSection.tsx';
import { RebuildIndexesSection } from './IndexesSection.tsx';
import { GeneralSection } from './GeneralSection.tsx';
import { AppearanceSettings } from '../shell/LookDialog.tsx';
import { AdvancedSection, AiAccessSection, StorageSection } from './sections.tsx';

export interface SettingsPageProps {
  settings: EngineSettings;
  save(patch: SettingsPatch): Promise<void>;
  crumbs: Crumb[];
  onClose(): void;
}

export interface SettingsPageSpec {
  id: string;
  title: string;
  group: '' | 'Workspace' | 'Assistant' | 'This computer';
  icon: LucideIcon;
  keywords: string;
  intro?: string;
  wide?: true;
  render(p: SettingsPageProps): ReactNode;
}

export const SETTINGS_PAGES: SettingsPageSpec[] = [
  {
    id: 'general',
    title: 'General',
    group: '',
    icon: SlidersHorizontal,
    keywords: 'notifications digest system sounds sidebar canvas order dates wheel',
    render: () => <GeneralSection />,
  },
  {
    id: 'appearance',
    title: 'Appearance',
    group: '',
    icon: Palette,
    keywords: 'personalize theme light dark accent colours patterns surfaces diagrams icons',
    render: (p) => <AppearanceSettings onClose={p.onClose} />,
  },
  {
    id: 'accounts',
    title: 'Accounts',
    group: 'Workspace',
    icon: CircleUserRound,
    keywords: 'team host invite devices sign in out join workspace invitation link',
    intro: 'Join a workspace with an invitation link or manage your accounts and devices.',
    render: () => <AccountsSection />,
  },
  {
    id: 'git',
    title: 'Git',
    group: 'Workspace',
    icon: GitBranch,
    keywords: 'repositories links hosts github gitlab gitea forgejo certificates',
    wide: true,
    render: (p) => <GitSection crumbs={p.crumbs} />,
  },
  {
    id: 'ai',
    title: 'Providers',
    group: 'Assistant',
    icon: Plug,
    keywords: 'ai connect install sign in claude code codex openai cli model effort mcp server http api',
    render: (p) => <><ConnectAi onChat={p.onClose} /><AiAccessSection /></>,
  },
  {
    id: 'usage',
    title: 'Usage',
    group: 'Assistant',
    icon: ChartNoAxesColumn,
    keywords: 'ai tokens cost activity limits runs providers claude codex input output',
    wide: true,
    render: () => <UsageSection />,
  },
  {
    id: 'backups',
    title: 'Backups',
    group: 'This computer',
    icon: HardDriveDownload,
    keywords: 'storage snapshots upload files folder polling indexes rebuild',
    render: (p) => (
      <>
        <BackupsSection settings={p.settings} save={p.save} />
        <StorageSection settings={p.settings} save={p.save} />
        <RebuildIndexesSection />
      </>
    ),
  },
  {
    id: 'advanced',
    title: 'Advanced',
    group: 'This computer',
    icon: Wrench,
    keywords: 'api tokens scripts agents access',
    render: () => <AdvancedSection />,
  },
];

const MOVED_PAGES: Record<string, string> = { github: 'git', health: 'backups', storage: 'backups', providers: 'ai' };

export const settingsPage = (id: string | undefined) => SETTINGS_PAGES.find((p) => p.id === (MOVED_PAGES[id ?? ''] ?? id)) ?? (id ? undefined : SETTINGS_PAGES[0]);
