// The landing page on GitHub Pages (.github/workflows/pages.yml): site/ plus Lanka's fonts from the fontsource packages, the brand
// files and the README's pictures, in one folder that loads nothing from anywhere else.
//   node scripts/site.ts [<out>]   (default site/dist)

import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const REPO = path.resolve(import.meta.dirname, '..');
const FONTS = path.join(REPO, 'apps/web/node_modules/@fontsource-variable');

export const REPO_URL = 'https://github.com/YlitaloJuha/lanka';
export const FEATURES = ['architecture', 'live', 'diagrams', 'plan', 'git', 'ai'];
/** The feature panels are 2240 px wide; phones and narrow windows get this width. */
export const SMALL = 1120;

/** Builds the page into `out` (emptied first). */
export async function buildSite(out = path.join(REPO, 'site/dist')): Promise<void> {
  rmSync(out, { recursive: true, force: true });
  const source = (name: string) => readFileSync(path.join(REPO, 'site', name), 'utf8');
  const html = source('index.html')
    .replaceAll('../docs/images/', 'img/')
    .replaceAll(/srcset="(img\/feature-[\w-]+)\.jpg /g, `srcset="$1-${SMALL}.jpg ${SMALL}w, $1.jpg `)
    .replaceAll('../docs/brand/lockup', 'brand/lockup')
    .replace('../docs/brand/mark.svg', 'favicon.svg')
    .replace('../docs/brand/mark-512.png', 'icon-512.png')
    .replace('<link rel="stylesheet"', '<link rel="preload" href="fonts/inter-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>\n  $&');

  const copy = (from: string, to: string) => {
    if (!existsSync(from)) throw new Error(`${path.relative(REPO, from)} is missing${from.startsWith(FONTS) ? ': run pnpm install' : ''}`);
    mkdirSync(path.dirname(path.join(out, to)), { recursive: true });
    copyFileSync(from, path.join(out, to));
  };

  for (const font of ['inter', 'jetbrains-mono']) {
    for (const range of ['latin', 'latin-ext']) copy(path.join(FONTS, font, 'files', `${font}-${range}-wght-normal.woff2`), `fonts/${font}-${range}-wght-normal.woff2`);
    copy(path.join(FONTS, font, 'LICENSE'), `fonts/${font}-LICENSE.txt`);
  }

  const brand = path.join(REPO, 'docs/brand');
  copy(path.join(brand, 'lockup.svg'), 'brand/lockup.svg');
  copy(path.join(brand, 'lockup-white.svg'), 'brand/lockup-white.svg');
  copy(path.join(brand, 'mark.svg'), 'favicon.svg');
  copy(path.join(brand, 'mark-512.png'), 'icon-512.png');
  copy(path.join(brand, 'social-preview.png'), 'social-preview.png');

  const images = path.join(REPO, 'docs/images');
  for (const name of ['canvas-light.png', 'canvas-dark.png']) copy(path.join(images, name), `img/${name}`);
  await Promise.all(FEATURES.flatMap((feature) => ['', '-dark'].map(async (theme) => {
    const name = `feature-${feature}${theme}`;
    copy(path.join(images, `${name}.jpg`), `img/${name}.jpg`);
    await sharp(path.join(images, `${name}.jpg`)).resize({ width: SMALL }).jpeg({ quality: 80, mozjpeg: true }).toFile(path.join(out, `img/${name}-${SMALL}.jpg`));
  })));
  writeFileSync(path.join(out, 'index.html'), html);
  writeFileSync(path.join(out, 'site.css'), source('fonts.css') + '\n' + source('site.css'));
}

if (import.meta.main) {
  const out = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
  await buildSite(out);
  console.log(`Built the landing page in ${path.relative(process.cwd(), out ?? path.join(REPO, 'site/dist')) || '.'}`);
}
