// Bugs found by trying to break Git files on shapes (REPORT.md). Each test fails until its finding is fixed.

import { expect, test, type Page } from './test.ts';
import { stateOf } from './people.ts';
import { ownRepo, type OwnRepo } from './git-kit.ts';
import { apiCanvas, apiNote, tokenOf } from './web-kit.ts';

test.use({ storageState: stateOf('ann'), viewport: { width: 1400, height: 900 } });

const openFiles = async (page: Page, name: string) => {
  await page.locator('.mermaid g.node', { hasText: name }).first().click();
  const pop = page.locator('.dg-pop');
  if (!(await pop.getByText('Priority, estimate and more').isVisible())) await pop.getByText('State, dates').click();
  if (!(await pop.locator('details.lk-plan[open]').count())) await pop.getByText('Priority, estimate and more').click();
  return pop;
};

// Each test's canvases go in a project of its own, with a repo of its own (git-kit.ts)
let own: OwnRepo;
test.beforeEach(async ({ page, request }) => {
  await page.goto('/');
  own = await ownRepo(page, request, 'Break files');
});
const linkRepo = () => own.link('github_pat_full');

for (const path of ['app/(shop)/[id]/page.tsx', 'docs/päivä.md', 'docs/a&b.md']) {
  test(`#8 the suggested repo path ${path} can be linked`, async ({ page, request }) => {
    await own.fake('file', { path, push: 1 }, 'x\n');
    await page.goto('/');
    const auth = await tokenOf(page, `E2E files ${path}`);
    const id = await apiCanvas(request, auth, `Break path ${path}`, 'project', own.project);
    await apiNote(request, auth, id, 'Flow\n\n```mermaid\nflowchart LR\n  a[Pay] --> b[Ship]\n```\n', { x: 40, y: 160, w: 520 });
    await linkRepo();
    await page.goto(`/c/${id}`);
    await expect(page.locator('.mermaid svg')).toBeVisible();
    const pop = await openFiles(page, 'Pay');
    await pop.getByRole('combobox', { name: 'Add a file or folder' }).fill(path);
    await page.getByRole('listbox', { name: 'Paths in the repository' }).getByRole('option', { name: path }).click();
    await expect(pop.getByRole('status').filter({ hasText: "That isn't a path" })).toHaveCount(0);
    await expect(pop.locator('.lk-plan-file')).toHaveCount(1);
  });
}

test('#9 marks sit at a shape’s own corners on every kind of shape', async ({ page, request }) => {
  await page.goto('/');
  await linkRepo();
  const auth = await tokenOf(page, 'E2E marks');
  const id = await apiCanvas(request, auth, 'Break marks', 'project', own.project);
  const forms = ['a[Box]', 'd{Diamond}', 'h{{Hexagon}}', 'p[/Parallelogram/]', 't[/Trapezoid\\]', 's[[Subroutine]]', 'j[(Database)]', 'o@{ shape: cloud, label: "Cloud" }', 'k@{ shape: das, label: "Disk" }'];
  const lines = forms.map((f) => `  ${f}`).join('\n');
  const tracks = forms.map((f) => `  %% lanka ${f[0]}: owner Ann Admin, file x.ts, file y.ts`).join('\n');
  await apiNote(request, auth, id, `Flow\n\n\`\`\`mermaid\nflowchart TD\n${lines}\n${tracks}\n\`\`\`\n`, { x: 40, y: 160, w: 1000 });
  await page.goto(`/c/${id}`);
  await expect(page.locator('.lk-files-badge')).toHaveCount(forms.length);
  const rows = await page.evaluate(() =>
    [...document.querySelectorAll('.mermaid g.node')].map((g) => {
      const main = g.querySelector(':scope > .label-container, :scope > polygon, :scope > path, :scope > rect, :scope > circle, :scope > g')!.getBoundingClientRect();
      const mid = (s: string) => {
        const r = g.querySelector(s)!.getBoundingClientRect();
        return { x: (r.left + r.width / 2 - main.left) / main.width, y: (r.top + r.height / 2 - main.top) / main.height };
      };
      return { name: g.querySelector('.nodeLabel')?.textContent, files: mid('.lk-files-badge'), owner: mid('.lk-track-owner') };
    }),
  );
  for (const r of rows) {
    expect.soft(r.files.y, `${r.name}: the files mark at the foot`).toBeGreaterThan(0.8);
    expect.soft(r.files.y, `${r.name}: the files mark at the foot`).toBeLessThan(1.2);
    expect.soft(r.owner.x, `${r.name}: the owner mark at the right edge`).toBeLessThan(1.2);
  }
});

test('#9 the files mark doesn’t run into the owner on a small shape', async ({ page, request }) => {
  await page.goto('/');
  await linkRepo();
  const auth = await tokenOf(page, 'E2E small marks');
  const id = await apiCanvas(request, auth, 'Break small marks', 'project', own.project);
  await apiNote(request, auth, id, 'Flow\n\n```mermaid\nflowchart LR\n  a[Pay] --> b((B))\n  %% lanka b: owner Ann Admin, file x.ts, file y.ts, file z.ts\n```\n', { x: 40, y: 160, w: 720 });
  await page.goto(`/c/${id}`);
  await expect(page.locator('.lk-files-badge')).toBeVisible();
  const overlap = await page.evaluate(() => {
    const g = document.querySelector('.lk-files-badge')!.closest('g.node')!;
    const files = g.querySelector('.lk-files-badge')!.getBoundingClientRect();
    const owner = g.querySelector('.lk-track-owner')!.getBoundingClientRect();
    return Math.min(files.right, owner.right) - Math.max(files.left, owner.left);
  });
  expect(overlap, 'px the two marks share').toBeLessThanOrEqual(0);
});

test('#11 with no repo linked a shape shows no files mark, as a note’s header doesn’t', async ({ page, request }) => {
  await page.goto('/');
  const auth = await tokenOf(page, 'E2E no repo files');
  const id = await apiCanvas(request, auth, 'Break no repo', 'project', own.project);
  const note = await apiNote(request, auth, id, '# Head\n\nFlow\n\n```mermaid\nflowchart LR\n  a[Pay] --> b[Ship]\n  %% lanka a: planned, file src/gone.ts\n```\n', { x: 40, y: 160, w: 520 });
  await request.patch(`/api/v1/canvases/${id}/notes/${note}`, { headers: auth, data: { files: ['src/also-gone.ts'] } });
  await page.goto(`/c/${id}`);
  await expect(page.locator('.mermaid svg')).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.locator('.lk-files-chip'), 'the control: no chip on the note').toHaveCount(0);
  await expect(page.locator('.lk-files-badge')).toHaveCount(0);
});

test('#17 Esc with suggestions open closes the suggestions, not the whole popover', async ({ page, request }) => {
  await page.goto('/');
  const auth = await tokenOf(page, 'E2E esc files');
  const id = await apiCanvas(request, auth, 'Break esc', 'project', own.project);
  await apiNote(request, auth, id, 'Flow\n\n```mermaid\nflowchart LR\n  a[Pay] --> b[Ship]\n```\n', { x: 40, y: 160, w: 520 });
  await linkRepo();
  await page.goto(`/c/${id}`);
  await expect(page.locator('.mermaid svg')).toBeVisible();
  const pop = await openFiles(page, 'Pay');
  await pop.getByRole('combobox', { name: 'Add a file or folder' }).fill('board');
  const list = page.getByRole('listbox', { name: 'Paths in the repository' });
  await expect(list.getByRole('option').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(pop).toBeVisible();
});
