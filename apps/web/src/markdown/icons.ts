// Diagram icons in the browser: before a flowchart renders, the icons its text names are fetched from Lanka (only
// those). Kept for the page's life; names a pack doesn't have are remembered and not asked again.

import { iconNamesIn, iconsByPack, type IconData, type IconSet } from '@lanka/core';

const sets = new Map<string, IconSet>();
const absent = new Set<string>();

async function fetchIcons(prefix: string, names: string[]): Promise<void> {
  const res = await fetch(`/api/icons/set/${encodeURIComponent(prefix)}?names=${names.map(encodeURIComponent).join(',')}`).catch(() => undefined);
  const got = res?.ok ? ((await res.json()) as IconSet) : undefined;
  const set = sets.get(prefix) ?? { prefix, icons: {} };
  if (got) {
    Object.assign(set.icons, got.icons);
    if (got.width) set.width = got.width;
    if (got.height) set.height = got.height;
  }
  for (const n of names) if (!set.icons[n]) absent.add(`${prefix}:${n}`);
  sets.set(prefix, set);
}

/** Fetches the icons `code` uses that aren't known yet. */
export async function loadIcons(code: string): Promise<void> {
  const wanted = iconNamesIn(code).filter((n) => !absent.has(n));
  const missing = [...iconsByPack(wanted)].map(([prefix, names]) => [prefix, names.filter((n) => !sets.get(prefix)?.icons[n])] as const).filter(([, n]) => n.length);
  await Promise.all(missing.map(([prefix, names]) => fetchIcons(prefix, names)));
}

/** A fetched icon (`pack:name`): its SVG body and size. */
export function iconData(name: string): { body: string; w: number; h: number } | undefined {
  const [prefix, local] = name.split(':') as [string, string | undefined];
  const set = sets.get(prefix);
  const icon = local ? set?.icons[local] : undefined;
  return icon ? { body: icon.body, w: icon.width ?? set?.width ?? 16, h: icon.height ?? set?.height ?? 16 } : undefined;
}

/** An icon as a stand-alone SVG image, for pickers and previews (an `<img>` never runs anything inside it). */
export function iconImage(icon: IconData, set?: Pick<IconSet, 'width' | 'height'>, colour?: string): string {
  const w = icon.width ?? set?.width ?? 16;
  const h = icon.height ?? set?.height ?? 16;
  const body = colour ? icon.body.replace(/currentColor/g, colour) : icon.body;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${body}</svg>`)}`;
}

/** The icons for these names, for a picker: fetched once, from the same store diagrams use. `colour` paints one-colour icons. */
export async function iconsFor(names: string[], colour?: string): Promise<Map<string, string>> {
  const missing = [...iconsByPack(names.filter((n) => !absent.has(n)))].map(([prefix, list]) => [prefix, list.filter((n) => !sets.get(prefix)?.icons[n])] as const).filter(([, n]) => n.length);
  await Promise.all(missing.map(([prefix, list]) => fetchIcons(prefix, list)));
  const out = new Map<string, string>();
  for (const name of names) {
    const [prefix, local] = name.split(':') as [string, string];
    const set = sets.get(prefix);
    const icon = set?.icons[local];
    if (icon) out.set(name, iconImage(icon, set, colour));
  }
  return out;
}

/** Image shapes point at the canvas's own files; the picture needs their address. */
export const withCanvasPictures = (code: string, assetUrl?: (path: string) => string) =>
  assetUrl ? code.replace(/\bimg\s*:\s*"(files\/[^"\n]+)"/g, (_m, p: string) => `img: "${assetUrl(p)}"`) : code;
