// Icons in diagrams: `prefix:name` from icon packs (Iconify format). Lanka bundles open packs and admins add team packs;
// flowcharts use them as icon shapes (`A@{ icon: "logos:aws-lambda" }`).

/** A full icon name, `prefix:name`. */
export const ICON_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*:[a-z0-9]+(?:[-_][a-z0-9]+)*$/;

export const ICON_FORMS = ['square', 'circle', 'rounded'] as const;
export type IconForm = (typeof ICON_FORMS)[number];

export interface IconPackInfo {
  prefix: string;
  title: string;
  /** Bundled packs: their SPDX licence. */
  licence?: string;
  about?: string;
  total: number;
  /** Added by an admin of this server. */
  team: boolean;
}

/** One icon in a pack, Iconify style: SVG body markup and its box. */
export interface IconData {
  body: string;
  width?: number;
  height?: number;
}

/** A pack, or a part of one, in Iconify's JSON format. */
export interface IconSet {
  prefix: string;
  icons: Record<string, IconData>;
  width?: number;
  height?: number;
}

/** Every `prefix:name` a flowchart's icon shapes use. */
export function iconNamesIn(code: string): string[] {
  const out = new Set<string>();
  for (const m of code.matchAll(/\bicon\s*:\s*"([^"\n]+)"/g)) if (ICON_NAME.test(m[1]!)) out.add(m[1]!);
  return [...out];
}

/** The icons a diagram uses, by pack prefix. */
export function iconsByPack(names: string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const n of names) {
    const i = n.indexOf(':');
    const list = out.get(n.slice(0, i)) ?? [];
    list.push(n.slice(i + 1));
    out.set(n.slice(0, i), list);
  }
  return out;
}

/** Image shapes with a frame (`form`) in a flowchart's text: shape id → frame. Mermaid draws none; Lanka paints it. */
export function pictureFrames(code: string): Map<string, IconForm> {
  const out = new Map<string, IconForm>();
  for (const m of code.matchAll(/(?<![\w-])([\w-]+)@\{([^}\n]*)\}/g)) {
    const body = m[2]!;
    const form = /\bform\s*:\s*"?(square|circle|rounded)"?/.exec(body)?.[1] as IconForm | undefined;
    if (form && /\bimg\s*:/.test(body)) out.set(m[1]!, form);
  }
  return out;
}

/** A canvas picture an image shape may show: a file in the canvas's own `files/` folder. */
export const isCanvasPicture = (path: string) => /^files\/[^"\n\\]+\.(png|jpe?g|webp|gif|svg)$/i.test(path) && !path.includes('..');
