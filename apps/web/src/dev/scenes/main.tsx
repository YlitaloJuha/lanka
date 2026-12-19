// Dev only (scenes.html, served by `pnpm dev` and scripts/feature-panels.ts, never in the build): the README feature panels.
// `scenes.html?panel=<name>&theme=light|dark` draws one panel: its words over a glow, and a scene made of the app's
// own components on the "City bike share" demo data (demo.ts, answered by fake-api.ts) on a frosted glass card.
// `<html data-ready>` once it has settled.

import { createRoot } from 'react-dom/client';
import '../../fonts.css';
import '../../shell/shell.css';
import '../../agents/spec-rules.css';
import '../../projects/git.css';
import '../../projects/templates.css';
import '../../hosting/hosting.css';
import '../../onboarding/onboarding.css';
import '../../tasks/tasks.css';
import '../../projects/project-page.css';
import '../../agents/conversation.css';
import '../../agents/agents.css';
import '../../styles.css';
import { applyTheme } from '../../shell/theme.ts';
import { installFakeApi, settled } from './fake-api.ts';
import { BikeShareCanvas, BikeShareOverview } from './scenes.tsx';
import { PANELS, Panel } from './Panel.tsx';

const q = new URLSearchParams(location.search);
const theme = q.get('theme') === 'dark' ? 'dark' : 'light';
const name = q.get('panel');
const panel = name === 'canvas' || name === 'overview' || name === 'assistant' ? null : PANELS.find((p) => p.name === name) ?? PANELS[0]!;
localStorage.setItem('lanka.theme', theme);
applyTheme(theme);
if (!panel) document.documentElement.dataset.titlebar = 'mac';
installFakeApi();

createRoot(document.getElementById('root')!).render(panel ? <Panel panel={panel} /> : name === 'overview' ? <BikeShareOverview /> : <BikeShareCanvas review={name === 'assistant'} />);

void (async () => {
  await document.fonts.ready;
  await settled();
  await panel?.act?.();
  await settled();
  document.documentElement.dataset.ready = '1';
})();
