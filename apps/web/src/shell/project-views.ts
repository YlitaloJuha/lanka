// A project's views in tab order: the project page's tabs and the rows under a project in the sidebar. Stats opens
// from the project's settings.

import { GitBranch, SquareKanban, type LucideIcon } from 'lucide-react';
import type { ProjectInfo } from '@lanka/core';
import type { ProjectView } from '../router.ts';

export const PROJECT_VIEWS: { view: ProjectView; label: string; icon: LucideIcon }[] = [
  { view: 'features', label: 'Overview', icon: SquareKanban },
  { view: 'git', label: 'Git', icon: GitBranch },
];

/** Git shows once an owner links a repository (project settings). */
export const viewsFor = (project: Pick<ProjectInfo, 'repo'>) => PROJECT_VIEWS.filter((v) => v.view !== 'git' || !!project.repo);
