// The host's admin page, served locally by `lanka-host admin` or at /admin/ on an enabled host.

import '../../web/src/styles.css';
import './admin.css';
import { createRoot } from 'react-dom/client';
import { startMotion } from '../../web/src/motion.ts';
import { App } from './App.tsx';

startMotion();
createRoot(document.getElementById('root')!).render(<App />);
