// What a page in the app's window may ask of the app (app.rs answers; capabilities/ allow these commands only). Pages get
// no Tauri API of their own: only `window.lankaApp`. The app's own page (the
// starting page) gets a little more than a Lanka page does.
(() => {
  if (window.lankaApp) return;
  const internals = window.__TAURI_INTERNALS__;
  const invoke = (cmd, args) => (internals ? internals.invoke(cmd, args) : Promise.reject(new Error('no app')));
  const own = location.protocol === 'tauri:' || location.hostname === 'tauri.localhost';
  const frost = '__FROST__';
  const mac = navigator.platform.startsWith('Mac');

  // Not Lanka's own page (its API's answers, like the guide a link opened in the window): the browser's keys lead back,
  // since those pages have no Back button. Lanka's pages keep these keys for themselves.
  if (/^\/(api|mcp)(\/|$)/.test(location.pathname)) {
    window.addEventListener('keydown', (e) => {
      const back = mac ? e.metaKey && (e.key === '[' || e.key === 'ArrowLeft') : e.altKey && e.key === 'ArrowLeft';
      if (back || e.key === 'Backspace') {
        e.preventDefault();
        history.back();
      }
    });
  }

  // A Mac window without a title bar of its own: the top strip moves it (the web app's `.lk-titlebar`, the starting
  // page's `.titlebar`; the webview has no `app-region`). Controls there keep their clicks.
  if (mac && frost === 'mac') {
    window.addEventListener('mousedown', (e) => {
      const height = own ? 28 : document.querySelector('.lk-titlebar')?.clientHeight;
      if (e.button !== 0 || !height || e.clientY >= height) return;
      if (e.target instanceof Element && e.target.closest('button, a, input, textarea, select, [role="button"], [role="menuitem"], [contenteditable], [draggable="true"]')) return;
      e.preventDefault();
      void invoke('drag', { double: e.detail === 2 }).catch(() => {});
    });
  }

  const listeners = [];
  Object.defineProperty(window, '__lankaUpdate', { value: (state) => listeners.forEach((l) => l(state)) });

  // The system's notifications: the webview has none of its own
  if (typeof window.Notification === 'undefined' && !own) {
    class AppNotification {
      static permission = 'granted';
      static requestPermission() {
        return Promise.resolve('granted');
      }
      constructor(title, options = {}) {
        this.title = String(title);
        this.body = String(options.body ?? '');
        this.onclick = null;
        void invoke('notify', { title: this.title, body: this.body }).catch(() => {});
      }
      close() {}
    }
    Object.defineProperty(window, 'Notification', { value: AppNotification, configurable: true });
  }

  const app = {
    isApp: true,
    ...(frost === 'mac' || frost === 'win' ? { frost } : {}),
    setTheme: (value) => void invoke('plugin:window|set_theme', { value }).catch(() => {}),
    /** After a click on this page's notification: the window, in front. */
    showMe: () => void invoke('show_me').catch(() => {}),
    /** The app's own update: its state now and as it changes, and Restart to update once one is ready. */
    update: {
      state: () => invoke('update_state'),
      on: (listener) => void listeners.push(listener),
      restart: () => void invoke('update_restart').catch(() => {}),
    },
    ...(own ? { retry: () => void invoke('retry').catch(() => {}) } : {}),
  };
  Object.defineProperty(window, 'lankaApp', { value: Object.freeze(app) });
})();
