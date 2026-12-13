// Dev only (scenes.html, served by `pnpm dev` and scripts/feature-panels.ts, never in the build): the README feature panels.
// `scenes.html?panel=<name>&theme=light|dark` draws one panel: its words over a grainy glow, and a scene made of the app's
// own components on the "Weather station" demo data (demo.ts, answered by fake-api.ts) on a frosted glass card.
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
import { PANELS, Panel } from './Panel.tsx';

const q = new URLSearchParams(location.search);
const theme = q.get('theme') === 'dark' ? 'dark' : 'light';
const panel = PANELS.find((p) => p.name === q.get('panel')) ?? PANELS[0]!;
localStorage.setItem('lanka.theme', theme);
applyTheme(theme);
installFakeApi();

createRoot(document.getElementById('root')!).render(<Panel panel={panel} />);

void (async () => {
  await document.fonts.ready;
  await settled();
  await panel.act?.();
  await settled();
  document.documentElement.dataset.ready = '1';
})();
