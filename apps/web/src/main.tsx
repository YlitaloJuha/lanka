import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { ConfirmHost } from './ui/confirm.tsx';
import { CrashPage, ErrorBoundary } from './ui/ErrorBoundary.tsx';
import './fonts.css';
import './styles.css';
import { applyTheme } from './shell/theme.ts';
import { applyFrost } from './desktop.ts';
import { startMotion } from './motion.ts';

applyTheme();
applyFrost();
startMotion();
// README screenshots (dev only)
if (import.meta.env.DEV) void import('./dev/capture.ts');

// After an update the server has new chunks; an open tab loads the new version once instead of breaking
window.addEventListener('vite:preloadError', () => {
  const key = 'lanka.reloadedForUpdate';
  if (Date.now() - Number(sessionStorage.getItem(key) ?? 0) < 10_000) return;
  sessionStorage.setItem(key, String(Date.now()));
  location.reload();
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary fallback={(e) => <CrashPage error={e} />}>
      <App />
    </ErrorBoundary>
    <ConfirmHost />
  </StrictMode>,
);
