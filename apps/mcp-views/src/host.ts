// The view's side of MCP Apps (spec 2026-01-26): JSON-RPC over postMessage with the host that drew it. Only the
// messages Lanka needs: ui/initialize, initialized, tool input and result, host context, tools/call, open-link, size.

export interface HostContext {
  theme?: 'light' | 'dark';
  styles?: { variables?: Record<string, string> };
  locale?: string;
  timeZone?: string;
}

export interface ToolResult {
  content?: { type: string; text?: string }[];
  structuredContent?: unknown;
  isError?: boolean;
}

export interface Host {
  /** Calls one of Lanka's tools through the host (which may ask the person first). */
  call(name: string, args: Record<string, unknown>): Promise<ToolResult>;
  /** Asks the host to open a link; the host decides. */
  openLink(url: string): void;
  /** The arguments of the tool call this view shows. */
  readonly input: Record<string, unknown>;
}

interface Handlers {
  result(r: ToolResult, host: Host): void;
  context?(c: HostContext): void;
}

const PROTOCOL = '2026-01-26';
let seq = 0;
const waiting = new Map<number, { ok: (v: unknown) => void; fail: (e: Error) => void }>();

function send(msg: Record<string, unknown>): void {
  window.parent.postMessage({ jsonrpc: '2.0', ...msg }, '*');
}

function request(method: string, params: Record<string, unknown>): Promise<unknown> {
  const id = ++seq;
  send({ id, method, params });
  return new Promise((ok, fail) => waiting.set(id, { ok, fail }));
}

const notify = (method: string, params: Record<string, unknown> = {}) => send({ method, params });

/** A tool result's data: its `structuredContent`, else its text read as JSON. */
export function dataOf(r: ToolResult): unknown {
  if (r.structuredContent !== undefined) return r.structuredContent;
  const text = r.content?.find((c) => c.type === 'text')?.text;
  try {
    return text === undefined ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The error a tool answered, if it did. */
export const errorOf = (r: ToolResult): string | undefined => (r.isError ? (r.content?.find((c) => c.type === 'text')?.text ?? 'The tool failed') : undefined);

let lastSize = '';
function reportSize(): void {
  const el = document.documentElement;
  const size = { width: Math.ceil(el.scrollWidth), height: Math.ceil(el.getBoundingClientRect().height) };
  const key = `${size.width}x${size.height}`;
  if (key === lastSize) return;
  lastSize = key;
  notify('ui/notifications/size-changed', size);
}

/** Starts the conversation with the host; `on.result` runs for each tool result it sends. */
export function connect(name: string, on: Handlers): Host {
  const host: Host = {
    input: {},
    call: async (tool, args) => (await request('tools/call', { name: tool, arguments: args })) as ToolResult,
    openLink: (url) => void request('ui/open-link', { url }).catch(() => undefined),
  };
  window.addEventListener('message', (e: MessageEvent) => {
    if (e.source !== window.parent) return;
    const m = e.data as { jsonrpc?: string; id?: number; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { message?: string } };
    if (!m || m.jsonrpc !== '2.0') return;
    if (m.method === undefined && typeof m.id === 'number') {
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      if (m.error) w?.fail(new Error(m.error.message ?? 'The host refused'));
      else w?.ok(m.result);
      return;
    }
    const p = m.params ?? {};
    switch (m.method) {
      case 'ui/notifications/tool-input':
        (host as { input: Record<string, unknown> }).input = (p.arguments as Record<string, unknown>) ?? {};
        break;
      case 'ui/notifications/tool-result':
        on.result(p as ToolResult, host);
        break;
      case 'ui/notifications/host-context-changed':
        on.context?.(p as HostContext);
        break;
      case 'ui/resource-teardown':
      case 'ping':
        if (m.id !== undefined) send({ id: m.id, result: {} });
        break;
    }
  });
  new ResizeObserver(reportSize).observe(document.documentElement);
  void request('ui/initialize', { protocolVersion: PROTOCOL, appInfo: { name, version: '1' }, clientInfo: { name, version: '1' }, appCapabilities: {} }).then((r) => {
    const ctx = (r as { hostContext?: HostContext } | undefined)?.hostContext;
    if (ctx) on.context?.(ctx);
    notify('ui/notifications/initialized');
    reportSize();
  });
  return host;
}
