// A fake MCP Apps host for the browser tests (spec 2026-01-26): a host page on one made-up origin with the view in a
// sandboxed iframe on another, under the spec's default content policy. The view's HTML comes from the engine's
// `resources/read`, its data from a real `tools/call`, and the view's own tool calls go to the engine with the test's
// token. Everything the view says is kept in `log`; any request that isn't the two pages fails the test.

import type { APIRequestContext, Page } from '@playwright/test';
import { ENGINE_URL } from './ports.ts';

const HOST = 'http://mcp-host.test';
const VIEW = 'http://mcp-view.test';
/** The spec's content policy for a view that declares no `csp`. */
export const DEFAULT_CSP = "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' data:; connect-src 'none'";
const UI_CAPS = { 'io.modelcontextprotocol/clientCapabilities': { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } } };

export interface ToolResult {
  content: { type: string; text: string }[];
  structuredContent?: unknown;
  isError?: boolean;
}

/** One JSON-RPC call to the engine's `/mcp` with a token, as a client that takes MCP App views (per-request `_meta`). */
export async function rpc(request: APIRequestContext, token: string, method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const res = await request.post(`${ENGINE_URL.ann}/mcp`, {
    headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' },
    data: { jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: UI_CAPS } },
  });
  const body = (await res.json()) as { result?: Record<string, unknown>; error?: { message: string } };
  if (!body.result) throw new Error(`${method}: ${body.error?.message ?? res.status()}`);
  return body.result;
}

export const call = async (request: APIRequestContext, token: string, name: string, args: Record<string, unknown>) => (await rpc(request, token, 'tools/call', { name, arguments: args })) as unknown as ToolResult;

/** A tool's answer read as JSON (its text). */
export async function tool<T = Record<string, unknown>>(request: APIRequestContext, token: string, name: string, args: Record<string, unknown>): Promise<T> {
  const r = await call(request, token, name, args);
  if (r.isError) throw new Error(`${name}: ${r.content[0]?.text}`);
  return JSON.parse(r.content[0]!.text) as T;
}

/** The token a page's view calls with: the latest `openView`'s. */
const tokens = new WeakMap<Page, string>();

export interface Logged {
  method?: string;
  id?: number;
  params?: Record<string, unknown>;
}

export interface FakeHost {
  /** The view's frame. */
  view: ReturnType<Page['frameLocator']>;
  /** What the view sent, in order. */
  log(): Promise<Logged[]>;
  /** Sends the view a notification, as the host would. */
  notify(method: string, params: Record<string, unknown>): Promise<void>;
  /** Requests that left the two pages and console errors (content policy refusals among them). */
  problems: string[];
}

/** Opens the view that `name` names in `_meta.ui.resourceUri`, fed with that tool's result for `args`. */
export async function openView(page: Page, request: APIRequestContext, token: string, name: string, args: Record<string, unknown>, theme: 'light' | 'dark' = 'light'): Promise<FakeHost> {
  const tools = (await rpc(request, token, 'tools/list')).tools as { name: string; _meta?: { ui?: { resourceUri?: string } } }[];
  const uri = tools.find((t) => t.name === name)?._meta?.ui?.resourceUri;
  if (!uri) throw new Error(`${name} names no view`);
  const read = (await rpc(request, token, 'resources/read', { uri })) as { contents: { text: string; mimeType: string }[] };
  const html = read.contents[0]!.text;
  // Off Lanka's own page first: its late requests (a slow runner's) aren't the view's
  await page.goto('about:blank');
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`console: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`error: ${e.message}`));
  page.on('request', (r) => {
    const { origin } = new URL(r.url());
    if (origin !== HOST && origin !== VIEW) problems.push(`request: ${r.url()}`);
  });
  const first = !tokens.has(page);
  tokens.set(page, token);
  if (first) await page.exposeFunction('lankaCall', (tool: string, a: Record<string, unknown>) => call(request, tokens.get(page)!, tool, a));
  const context = { theme, styles: { variables: { '--color-background-primary': theme === 'dark' ? '#101010' : '#fafafa', '--font-sans': 'system-ui' } }, containerDimensions: { maxHeight: 900 }, locale: 'en-GB', platform: 'web' };
  await page.route(`${VIEW}/**`, (route) => route.fulfill({ contentType: 'text/html', headers: { 'content-security-policy': DEFAULT_CSP }, body: html }));
  await page.route(`${HOST}/**`, (route) => route.fulfill({ contentType: 'text/html', body: hostPage(name, args, context) }));
  await page.goto(`${HOST}/`);
  const view = page.frameLocator('#view');
  await page.waitForFunction(() => (window as unknown as { delivered?: boolean }).delivered === true);
  return {
    view,
    problems,
    log: () => page.evaluate(() => (window as unknown as { log: Logged[] }).log),
    notify: (method, params) => page.evaluate(([m, p]) => (window as unknown as { send: (x: unknown) => void }).send({ jsonrpc: '2.0', method: m, params: p }), [method, params] as const),
  };
}

function hostPage(tool: string, args: Record<string, unknown>, context: Record<string, unknown>): string {
  const setup = JSON.stringify({ tool, args, context });
  return `<!doctype html><html><body style="margin:0"><iframe id="view" src="${VIEW}/view.html" sandbox="allow-scripts allow-same-origin" style="width:900px;height:700px;border:0"></iframe>
<script>
const { tool, args, context } = ${setup};
const frame = document.getElementById('view');
window.log = [];
window.send = (m) => frame.contentWindow.postMessage(m, '*');
const reply = (id, result) => send({ jsonrpc: '2.0', id, result });
window.addEventListener('message', async (e) => {
  if (e.source !== frame.contentWindow) return;
  const m = e.data;
  log.push(m);
  if (m.method === 'ui/initialize') reply(m.id, { protocolVersion: '2026-01-26', hostInfo: { name: 'fake-host', version: '1' }, hostCapabilities: { openLinks: {}, serverTools: {} }, hostContext: context });
  else if (m.method === 'ui/notifications/initialized') {
    send({ jsonrpc: '2.0', method: 'ui/notifications/tool-input', params: { arguments: args } });
    send({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: await window.lankaCall(tool, args) });
    window.delivered = true;
  } else if (m.method === 'tools/call') reply(m.id, await window.lankaCall(m.params.name, m.params.arguments));
  else if (m.method === 'ui/open-link') reply(m.id, {});
  else if (m.method && m.id !== undefined) send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Not here' } });
});
</script></body></html>`;
}
