// The host's admin page, served by `lanka-host admin` on this machine (apps/host-rs/src/admin/page.rs).

import '../../web/src/styles.css';
import './admin.css';
import { createRoot } from 'react-dom/client';
import { startMotion } from '../../web/src/motion.ts';
import { ConfirmHost } from '../../web/src/ui/confirm.tsx';
import { App } from './App.tsx';

startMotion();
createRoot(document.getElementById('root')!).render(
  <>
    <App />
    <ConfirmHost />
  </>,
);
