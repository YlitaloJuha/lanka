// Brand assets from the brand geometry (apps/web/src/ui/brand.ts): favicons, app icons and the web manifest in
// apps/web/public, the desktop startup logo in apps/desktop-rs/ui, and the marketing assets in docs/brand.
// Run: node scripts/brand-assets.ts

import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRAND_BLUE, MARK_RADIUS, WORDMARK_VIEWBOX, markGroup, markSvg, wordmarkGroup } from '../apps/web/src/ui/brand.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sharp = createRequire(path.join(root, 'package.json'))('sharp') as (input: Buffer) => {
  resize(w: number, h?: number): { png(): { toFile(p: string): Promise<unknown> } };
  png(): { toFile(p: string): Promise<unknown> };
};
const pub = path.join(root, 'apps/web/public');
const brand = path.join(root, 'docs/brand');
await mkdir(brand, { recursive: true });

const TAGLINE = 'Plan, spec and track engineering projects on one live canvas.';
const SANS = `-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Helvetica Neue', Helvetica, Arial, sans-serif`;
const MONO = `ui-monospace, 'SF Mono', Menlo, Consolas, monospace`;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const png = (svg: string, file: string, size?: number) => {
  const img = sharp(Buffer.from(svg));
  return (size ? img.resize(size, size) : img).png().toFile(file);
};

// --- App icons ---

/** Full-bleed tile (iOS and maskable icons get their corners cut by the system); `inset` shrinks the letters. */
const squareMark = (inset = 1) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" fill="${BRAND_BLUE}"/><g transform="translate(${32 - 32 * inset} ${32 - 32 * inset}) scale(${inset})">${markGroup()}</g></svg>`;

await writeFile(path.join(pub, 'favicon.svg'), markSvg());
await png(markSvg(), path.join(pub, 'favicon-32.png'), 32);
await png(markSvg(), path.join(pub, 'favicon-64.png'), 64);
await png(squareMark(), path.join(pub, 'apple-touch-icon.png'), 180);
await png(markSvg(), path.join(pub, 'icon-192.png'), 192);
await png(markSvg(), path.join(pub, 'icon-512.png'), 512);
await png(squareMark(0.78), path.join(pub, 'icon-maskable-512.png'), 512);
await writeFile(
  path.join(pub, 'manifest.webmanifest'),
  JSON.stringify(
    {
      name: 'Lanka',
      short_name: 'Lanka',
      description: TAGLINE,
      start_url: '/',
      display: 'standalone',
      background_color: '#f4f6f9',
      theme_color: BRAND_BLUE,
      icons: [
        { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
        { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    },
    null,
    2,
  ) + '\n',
);

// --- Logo files ---

const w = WORDMARK_VIEWBOX;
const wordmarkSvg = (ink: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w.w * 2}" height="${w.h * 2}" viewBox="${w.x} ${w.y} ${w.w} ${w.h}">${wordmarkGroup(ink)}</svg>`;
/** Mark and wordmark side by side; the wordmark is as tall as the mark. */
const lockupSvg = (ink: string) => {
  const s = 64 / w.h;
  const width = 64 + 18 + w.w * s;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(width * 2)}" height="128" viewBox="0 0 ${width} 64"><rect width="64" height="64" rx="${MARK_RADIUS}" fill="${BRAND_BLUE}"/>${markGroup()}<g transform="translate(82 ${-w.y * s}) scale(${s})">${wordmarkGroup(ink)}</g></svg>`;
};
await writeFile(path.join(brand, 'mark.svg'), markSvg({ size: 256 }));
await png(markSvg(), path.join(brand, 'mark-512.png'), 512);
await writeFile(path.join(brand, 'wordmark.svg'), wordmarkSvg('#111723'));
await writeFile(path.join(brand, 'wordmark-white.svg'), wordmarkSvg('#ffffff'));
await writeFile(path.join(brand, 'lockup.svg'), lockupSvg('#111723'));
await writeFile(path.join(brand, 'lockup-white.svg'), lockupSvg('#ffffff'));

// Tauri's offline startup page uses the Mac title bar's 18:14 tile-to-wordmark ratio.
const scale = 50 / w.h;
await writeFile(path.join(root, 'apps/desktop-rs/ui/lanka.svg'), `<svg xmlns="http://www.w3.org/2000/svg" width="225" height="64" viewBox="0 0 225 64">
  <style>
    svg { color: #111723; }
    rect { fill: ${BRAND_BLUE}; }
    @media (prefers-color-scheme: dark) {
      svg { color: #f5f5f7; }
      rect { fill: #2d68e6; }
    }
  </style>
  <rect width="64" height="64" rx="${MARK_RADIUS}"/>
  ${markGroup()}
  <g transform="translate(82 ${7 - w.y * scale}) scale(${scale})">${wordmarkGroup('currentColor')}</g>
</svg>
`);

// --- Banner: the lockup, the tagline, and a small canvas of notes joined by threads ---

interface Theme {
  bg: string;
  dot: string;
  card: string;
  cardLine: string;
  fg: string;
  muted: string;
  bar: string;
  accent: string;
  soft: string;
  good: string;
  goodSoft: string;
  shadow: string;
}
const LIGHT: Theme = {
  bg: '#f4f6f9',
  dot: '#d3d9e3',
  card: '#ffffff',
  cardLine: '#e1e5ec',
  fg: '#111723',
  muted: '#5c6677',
  bar: '#e6eaf0',
  accent: '#1f57e0',
  soft: 'rgba(31,87,224,0.10)',
  good: '#1a8a4a',
  goodSoft: 'rgba(31,157,85,0.12)',
  shadow: 'rgba(17,23,35,0.10)',
};
const DARK: Theme = {
  bg: '#0b0f16',
  dot: '#1d2532',
  card: '#141a23',
  cardLine: '#262f3c',
  fg: '#e7ecf3',
  muted: '#8f99a9',
  bar: '#222a36',
  accent: '#4c8dff',
  soft: 'rgba(76,141,255,0.16)',
  good: '#3ecf7e',
  goodSoft: 'rgba(62,207,126,0.14)',
  shadow: 'rgba(0,0,0,0.45)',
};

const text = (x: number, y: number, s: string, o: { size?: number; weight?: number; fill: string; mono?: boolean; anchor?: string; spacing?: number }) =>
  `<text x="${x}" y="${y}" font-family="${o.mono ? MONO : SANS}" font-size="${o.size ?? 15}" font-weight="${o.weight ?? 400}" fill="${o.fill}"${o.anchor ? ` text-anchor="${o.anchor}"` : ''}${o.spacing ? ` letter-spacing="${o.spacing}"` : ''}>${esc(s)}</text>`;

const card = (t: Theme, x: number, y: number, wd: number, h: number, title: string, body: string) =>
  `<g><rect x="${x}" y="${y}" width="${wd}" height="${h}" rx="14" fill="${t.card}" stroke="${t.cardLine}" filter="url(#shadow)"/>${text(x + 20, y + 34, title, { size: 17, weight: 650, fill: t.fg })}${body}</g>`;

/** An item's state pill, right-aligned at `right`. */
const statePill = (t: Theme, right: number, y: number, label: string, done = false) => {
  const wd = label.length * 7.4 + 34;
  const x = right - wd;
  const [fill, ink] = done ? [t.goodSoft, t.good] : [t.soft, t.accent];
  const icon = done
    ? `<path d="M${x + 11} ${y + 12}l3 3l5.5 -6" fill="none" stroke="${ink}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`
    : `<circle cx="${x + 15}" cy="${y + 12}" r="5" fill="none" stroke="${ink}" stroke-width="1.6"/><path d="M${x + 15} ${y + 7}a5 5 0 0 1 0 10z" fill="${ink}"/>`;
  return `<rect x="${x}" y="${y}" width="${wd}" height="24" rx="12" fill="${fill}"/>${icon}${text(x + 26, y + 17, label, { size: 13, weight: 600, fill: ink })}`;
};

/** A flowchart shape carrying its item's state: done, in progress or planned. */
const flowBox = (t: Theme, x: number, y: number, label: string, state: 'done' | 'doing' | 'planned') => {
  const [fill, stroke, dash] = state === 'done' ? [t.goodSoft, t.good, ''] : state === 'doing' ? [t.soft, t.accent, ''] : [t.card, t.muted, ' stroke-dasharray="5 4"'];
  return `<rect x="${x}" y="${y}" width="96" height="40" rx="10" fill="${fill}" stroke="${stroke}" stroke-width="1.5"${dash}/>${text(x + 48, y + 25, label, { size: 14, weight: 600, fill: t.fg, anchor: 'middle' })}`;
};
const arrow = (t: Theme, x1: number, x2: number, y: number) =>
  `<path d="M${x1} ${y}H${x2 - 8}" stroke="${t.accent}" stroke-width="2"/><path d="M${x2 - 9} ${y - 5}L${x2} ${y}L${x2 - 9} ${y + 5}" fill="none" stroke="${t.accent}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;

const thread = (t: Theme, d: string, ends: [number, number][]) =>
  `<path d="${d}" fill="none" stroke="${t.accent}" stroke-width="2.5" stroke-linecap="round" opacity="0.85"/>${ends.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="4.5" fill="${t.card}" stroke="${t.accent}" stroke-width="2.5"/>`).join('')}`;

const cursor = (x: number, y: number, name: string, color: string) =>
  `<g transform="translate(${x} ${y})"><path d="M0 0L0 19L5.2 14.4L8.6 22L12 20.5L8.7 13.1L15.5 12.6Z" fill="${color}" stroke="#ffffff" stroke-width="1.5" stroke-linejoin="round"/><rect x="14" y="20" width="${name.length * 9 + 18}" height="24" rx="12" fill="${color}"/>${text(23, 37, name, { size: 13, weight: 600, fill: '#ffffff' })}</g>`;

const chip = (t: Theme, x: number, y: number, label: string) => {
  const wd = label.length * 8.3 + 30;
  return { svg: `<rect x="${x}" y="${y}" width="${wd}" height="34" rx="17" fill="${t.soft}"/>${text(x + wd / 2, y + 22, label, { size: 15, weight: 600, fill: t.accent, anchor: 'middle' })}`, width: wd };
};

/** The banner's content in a 1600 × 600 box. */
function bannerContent(t: Theme): string {
  const s = 86 / w.h;
  const lockup = `<g transform="translate(96 112)"><rect width="80" height="80" rx="${MARK_RADIUS * 1.25}" fill="${t === DARK ? '#2d68e6' : BRAND_BLUE}"/><g transform="scale(1.25)">${markGroup()}</g></g><g transform="translate(202 ${152 - 43 - w.y * s}) scale(${s})">${wordmarkGroup(t.fg)}</g>`;
  const line = (y: number, words: string) => text(96, y, words, { size: 46, weight: 700, fill: t.fg, spacing: -0.6 });
  const tagline = line(270, 'Plan, spec and track') + line(325, 'engineering projects') + line(380, 'on one live canvas.');
  const sub =
    text(96, 430, 'Specs, milestones and tasks on canvases your team edits', { size: 21, fill: t.muted }) +
    text(96, 460, 'together, beside your Git and your AI. On your machines.', { size: 21, fill: t.muted });
  let cx = 96;
  const chips = ['Live co-editing', 'Diagrams', 'Milestones & Kanban', 'Any Git host', 'AI assistant'].map((label) => {
    const c = chip(t, cx, 496, label);
    cx += c.width + 10;
    return c.svg;
  });

  const plan = card(
    t,
    880,
    84,
    300,
    176,
    'Frost alerts',
    statePill(t, 1160, 98, 'In progress') +
      [
        ['Alert below 2 °C', true],
        ['Push to the phone app', false],
        ['Quiet hours at night', false],
      ]
        .map(([label, done], i) => {
          const y = 84 + 76 + i * 32;
          const box = done
            ? `<rect x="900" y="${y - 14}" width="18" height="18" rx="5" fill="${t.accent}"/><path d="M904 ${y - 5}l3.5 3.5l6.5 -7" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`
            : `<rect x="900" y="${y - 14}" width="18" height="18" rx="5" fill="none" stroke="${t.muted}" stroke-width="1.5"/>`;
          return box + text(928, y, String(label), { size: 15, fill: done ? t.muted : t.fg });
        })
        .join(''),
  );
  const milestone = card(
    t,
    1236,
    150,
    280,
    164,
    'Firmware 2.4',
    text(1256, 212, 'Ships 18 Dec · 12 days left', { size: 14, fill: t.muted }) +
      `<rect x="1256" y="230" width="240" height="8" rx="4" fill="${t.bar}"/><rect x="1256" y="230" width="168" height="8" rx="4" fill="${t.accent}"/>` +
      text(1256, 266, '7 of 10 done', { size: 15, weight: 600, fill: t.fg }) +
      text(1256, 292, '2 in progress · 1 planned', { size: 14, fill: t.muted }),
  );
  const flow = card(
    t,
    930,
    352,
    420,
    132,
    'Release flow',
    flowBox(t, 950, 420, 'Build', 'done') + arrow(t, 1046, 1088, 440) + flowBox(t, 1092, 420, 'Field test', 'doing') + arrow(t, 1188, 1230, 440) + flowBox(t, 1234, 420, 'Ship', 'planned'),
  );
  const threads =
    thread(t, 'M1180 172C1210 172 1206 232 1236 232', [
      [1180, 172],
      [1236, 232],
    ]) +
    thread(t, 'M1030 260C1030 306 1140 306 1140 352', [
      [1030, 260],
      [1140, 352],
    ]) +
    thread(t, 'M1376 314C1376 380 1380 427 1350 427', [
      [1376, 314],
      [1350, 427],
    ]);
  return `${lockup}${tagline}${sub}${chips.join('')}${plan}${milestone}${flow}${threads}${cursor(1470, 360, 'Bea', '#e0583a')}${cursor(856, 296, 'Cai', '#0e9384')}`;
}

const defs = (t: Theme, wd: number, ht: number) =>
  `<defs><radialGradient id="glow2" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(${wd} ${ht}) scale(${wd * 0.6} ${ht * 0.9})"><stop offset="0" stop-color="${t.accent}" stop-opacity="${t === DARK ? 0.12 : 0.07}"/><stop offset="1" stop-color="${t.accent}" stop-opacity="0"/></radialGradient><pattern id="dots" width="26" height="26" patternUnits="userSpaceOnUse"><circle cx="13" cy="13" r="1.3" fill="${t.dot}"/></pattern><radialGradient id="glow" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(0 0) scale(1100 700)"><stop offset="0" stop-color="${t.accent}" stop-opacity="${t === DARK ? 0.16 : 0.1}"/><stop offset="1" stop-color="${t.accent}" stop-opacity="0"/></radialGradient><filter id="shadow" x="-10%" y="-10%" width="120%" height="140%"><feGaussianBlur in="SourceAlpha" stdDeviation="9"/><feOffset dy="6" result="b"/><feFlood flood-color="${t.shadow}"/><feComposite in2="b" operator="in"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>`;

const banner = (t: Theme) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="600" viewBox="0 0 1600 600">${defs(t, 1600, 600)}<rect width="1600" height="600" fill="${t.bg}"/><rect width="1600" height="600" fill="url(#dots)"/><rect width="1600" height="600" fill="url(#glow)"/><rect width="1600" height="600" fill="url(#glow2)"/>${bannerContent(t)}</svg>`;

/** GitHub's social preview: 1280 × 640. */
const social = (t: Theme) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="640" viewBox="0 0 1280 640">${defs(t, 1280, 640)}<rect width="1280" height="640" fill="${t.bg}"/><rect width="1280" height="640" fill="url(#dots)"/><rect width="1280" height="640" fill="url(#glow)"/><rect width="1280" height="640" fill="url(#glow2)"/><g transform="translate(-13 80) scale(0.8)">${bannerContent(t)}</g></svg>`;

await writeFile(path.join(brand, 'banner.svg'), banner(LIGHT));
await writeFile(path.join(brand, 'banner-dark.svg'), banner(DARK));
await png(banner(LIGHT), path.join(brand, 'banner.png'));
await png(social(LIGHT), path.join(brand, 'social-preview.png'));
console.log('Brand assets written to apps/web/public and docs/brand.');
