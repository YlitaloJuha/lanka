import { expect, test } from 'vitest';
import { installerArt, installerLayout } from './mac-dmg.ts';

test('the Mac image puts the signed app and Applications on opposite ends of one arrow', () => {
  const view = installerLayout('/out/Lanka Dev.app', '/out/install.png');
  expect(view.title).toBe('Lanka Dev');
  expect(installerArt(1, view.title)).toContain('Drag Lanka Dev to Applications');
  expect(installerArt(1)).toContain('Drag Lanka to Applications');
  const [app, link] = view.contents;
  expect(app).toMatchObject({ type: 'file', path: '/out/Lanka Dev.app' });
  expect(app).not.toHaveProperty('hide_extension');
  expect(link).toMatchObject({ type: 'link', path: '/Applications', y: app!.y });
  expect(link!.x + app!.x).toBe(view.window.size.width);
  expect(link!.x - app!.x).toBeGreaterThan(2 * view['icon-size']);
  for (const scale of [1, 2]) {
    expect(installerArt(scale)).toContain(`width="${view.window.size.width * scale}" height="${view.window.size.height * scale}"`);
  }
});
