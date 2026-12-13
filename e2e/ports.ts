// Where the browser tests' servers listen (e2e/server.ts starts them all). E2E_PORT moves the lot: the ready signal on
// it, Ann's engine 1000 above, Bea's 2000 above, the host 3000 above, Bea's line to the host 3001 above (and its
// switch 3002 above). E2E_GITHUB_PORT moves the fake GitHub, E2E_GITLAB_PORT the fake GitLab (2 below the ready port).

export type Who = 'ann' | 'bea';

const port = (v: string | undefined, fallback: number) => Number(v ?? fallback);

export const PORT = port(process.env.E2E_PORT, 3199);
export const PORTS = {
  ready: PORT,
  ann: port(process.env.E2E_ANN_PORT, PORT + 1000),
  bea: port(process.env.E2E_BEA_PORT, PORT + 2000),
  host: port(process.env.E2E_HOST_PORT, PORT + 3000),
  line: PORT + 3001,
  lineSwitch: PORT + 3002,
  github: port(process.env.E2E_GITHUB_PORT, 3198),
  gitlab: port(process.env.E2E_GITLAB_PORT, PORT - 2),
};

export const ENGINE_URL: Record<Who, string> = { ann: `http://127.0.0.1:${PORTS.ann}`, bea: `http://127.0.0.1:${PORTS.bea}` };
export const HOST_URL = `http://127.0.0.1:${PORTS.host}`;
/** Bea's engine reaches the host through a line the specs can cut (`line` in people.ts), to take her offline. */
export const LINE_URL = `http://127.0.0.1:${PORTS.line}`;
export const LINE_SWITCH = `http://127.0.0.1:${PORTS.lineSwitch}`;
/** The host's address as each person's engine knows it. */
export const HOST_VIA: Record<Who, string> = { ann: HOST_URL, bea: LINE_URL };

/** The engines' key (`LANKA_ENGINE_KEY`): the desktop app sets it per start as the window's `lanka-engine` cookie; e2e/test.ts
 *  gives it to every browser context. One for both engines: they share the name 127.0.0.1, so they share its cookies. */
export const ENGINE_KEY = 'e2e-engine-key-for-the-browser-tests';
