// Bug: a shape that holds a canvas comes out solid black in an exported picture, hiding its name.

import { readFileSync } from 'node:fs';
import { expect, test } from './test.ts';
import { stateOf } from './people.ts';
import { addInside, canvasWith } from './break-glass-helpers.ts';

test.use({ storageState: stateOf('ann') });

test('the glass in an exported PNG is not black', async ({ page, request }) => {
  await page.addInitScript(() => {
    Object.assign(window, { lankaApp: { isApp: true, frost: 'win' } });
    localStorage.setItem('lanka.look', JSON.stringify({ opacity: 30 }));
  });
  await canvasWith(page, request, 'Glass export');
  await addInside(page);
  await page.getByRole('banner').getByRole('button', { name: 'Export' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: /PNG/ }).click();
  const file = await (await download).path();
  const { blackShare, alpha } = await page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas');
    [c.width, c.height] = [img.width, img.height];
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let dark = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i]! < 40 && d[i + 1]! < 40 && d[i + 2]! < 40 && d[i + 3]! > 200) dark++;
    return { blackShare: dark / (d.length / 4), alpha: d[3] };
  }, readFileSync(file).toString('base64'));
  expect(alpha).toBe(255);
  expect(blackShare).toBeLessThan(0.03);
});
