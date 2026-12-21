// Package the finished, signed app. The Finder view travels in the disk image, including on headless builders.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readlinkSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { BRAND_BLUE, WORDMARK_VIEWBOX, wordmarkGroup } from '../apps/web/src/ui/brand.ts';

const root = path.resolve(import.meta.dirname, '..');
const width = 600;
const height = 366;
const iconY = 192;

export function installerLayout(app: string, background: string) {
  return {
    title: path.basename(app, '.app'),
    icon: path.join(root, 'apps/desktop-rs/icons/icon.icns'),
    background,
    'icon-size': 106,
    'text-size': 14,
    window: { position: { x: 180, y: 145 }, size: { width, height } },
    contents: [
      { x: 145, y: iconY, type: 'file', path: app },
      { x: width - 145, y: iconY, type: 'link', path: '/Applications' },
    ],
  };
}

export function installerArt(scale: number, product = 'Lanka') {
  const name = product === 'Lanka Dev' ? product : 'Lanka';
  const box = WORDMARK_VIEWBOX;
  const zoom = 30 / box.h;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width * scale}" height="${height * scale}" viewBox="0 0 ${width} ${height}">
    <defs>
      <linearGradient id="wash" x1="0" x2="1" y1="0" y2="1">
        <stop stop-color="#e1edff"/><stop offset="0.5" stop-color="#fbfcff"/><stop offset="1" stop-color="#e9e9ff"/>
      </linearGradient>
      <pattern id="dots" width="19" height="19" patternUnits="userSpaceOnUse"><circle cx="6" cy="6" r="1" fill="#4662a1" opacity=".14"/></pattern>
    </defs>
    <rect width="100%" height="100%" fill="url(#wash)"/>
    <rect width="100%" height="100%" fill="url(#dots)"/>
    <g transform="translate(${(width - box.w * zoom) / 2} 37) scale(${zoom}) translate(${-box.x} ${-box.y})">${wordmarkGroup(BRAND_BLUE)}</g>
    <g font-family="Helvetica Neue, sans-serif" text-anchor="middle" fill="#27375b">
      <text x="300" y="103" font-size="17" font-weight="500">Drag ${name} to Applications</text>
      <text x="300" y="327" font-size="14">Open ${name} from Applications, then eject this disk.</text>
    </g>
    <g transform="translate(300 ${iconY})" stroke="${BRAND_BLUE}" stroke-linecap="round" stroke-linejoin="round" stroke-width="3.5" fill="none">
      <circle cx="-49" cy="0" r="5" fill="white"/><path d="M-44 0H52m-13-13 13 13-13 13"/>
    </g>
  </svg>`;
}

export async function buildDmg(app: string, architecture: string) {
  execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' });
  const product = path.basename(app, '.app');
  const version = execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', path.join(app, 'Contents/Info.plist')], { encoding: 'utf8' }).trim();
  const out = path.resolve(app, '../../dmg');
  mkdirSync(out, { recursive: true });
  const dir = mkdtempSync(path.join(out, '.layout-'));
  const sharp = createRequire(import.meta.url)('sharp') as (input: Buffer) => { png(): { toFile(p: string): Promise<unknown> } };
  const python = process.env.PYTHON ?? 'python3';
  const tools = path.join(dir, 'tools');
  const image = path.join(dir, 'installer.dmg');
  const target = path.join(out, `${product}_${version}_${architecture}.dmg`);
  try {
    const art = path.join(dir, 'install.png');
    await sharp(Buffer.from(installerArt(1, product))).png().toFile(art);
    await sharp(Buffer.from(installerArt(2, product))).png().toFile(path.join(dir, 'install@2x.png'));
    const layout = path.join(dir, 'layout.json');
    writeFileSync(layout, JSON.stringify(installerLayout(app, art)));
    execFileSync(python, ['-m', 'pip', 'install', '--disable-pip-version-check', '--no-input', '--only-binary=:all:', '--require-hashes', '--target', tools, '-r', path.join(import.meta.dirname, 'dmg-requirements.txt')], { stdio: 'inherit' });
    execFileSync(python, ['-m', 'dmgbuild', '-s', layout, product, image], { stdio: 'inherit', cwd: tools, env: { ...process.env, PYTHONNOUSERSITE: '1', PYTHONPATH: tools } });
    execFileSync('hdiutil', ['verify', image], { stdio: 'inherit' });
    const mount = path.join(dir, 'volume');
    mkdirSync(mount);
    execFileSync('hdiutil', ['attach', '-nobrowse', '-readonly', '-mountpoint', mount, image], { stdio: 'inherit' });
    try {
      const mounted = path.join(mount, path.basename(app));
      execFileSync('codesign', ['--verify', '--deep', '--strict', mounted], { stdio: 'inherit' });
      if (architecture === 'aarch64') {
        for (const binary of ['Lanka', 'lanka-engine']) {
          execFileSync('lipo', ['-verify_arch', 'arm64', path.join(mounted, 'Contents/MacOS', binary)], { stdio: 'inherit' });
        }
      }
      if (readlinkSync(path.join(mount, 'Applications')) !== '/Applications') throw new Error('Missing Applications shortcut');
    } finally {
      execFileSync('hdiutil', ['detach', mount], { stdio: 'inherit' });
    }
    renameSync(image, target);
    console.log(`Built ${target}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
