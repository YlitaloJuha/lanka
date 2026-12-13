// Diagrams without Mermaid: a sequence diagram draws in Lanka's look, a flowchart with Mermaid's own styling draws in
// Lanka's renderer (and stays editable), and any other Mermaid type shows as its text with a line saying why.

import { expect, test } from './test.ts';
import { newCanvas, stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

const SEQUENCE = [
  '# Checkout',
  '```mermaid',
  'sequenceDiagram',
  '  autonumber',
  '  actor U as Shopper',
  '  participant W as Web',
  '  participant D@{ "type": "database" } as Orders',
  '  U->>+W: Pay',
  '  loop Every item',
  '    W->>D: reserve',
  '  end',
  '  alt in stock',
  '    D-->>W: ok',
  '  else out of stock',
  '    D--xW: none',
  '  end',
  '  Note over W,D: Retries twice',
  '  W-->>-U: Receipt',
  '```',
].join('\n');

const STYLED = [
  '# Styled',
  '```mermaid',
  '---',
  'title: Order flow',
  '---',
  'flowchart LR',
  '  classDef hot fill:#fde68a,stroke:#b45309',
  '  A([Start]) --> B[[Pack]]:::hot',
  '  B --o C(((Stop)))',
  '  subgraph Shipping by road',
  '    C',
  '  end',
  '  linkStyle 0 stroke:#16a34a',
  '  click A "https://example.com" "Open the docs"',
  '```',
].join('\n');

test('sequence diagrams and styled flowcharts draw without Mermaid; other types show as text', async ({ page, request }) => {
  await page.goto('/');
  const token = await page.evaluate(async () => {
    const res = await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'E2E sequence diagrams' }) });
    return ((await res.json()) as { token: string }).token;
  });
  const auth = { authorization: `Bearer ${token}` };
  await newCanvas(page, 'E2E Sequence diagrams');
  const canvasId = /\/c\/([^/?#]+)/.exec(page.url())![1]!;
  for (const [text, x, y] of [
    [SEQUENCE, 0, 0],
    [STYLED, 700, 0],
    ['# Classes\n```mermaid\nclassDiagram\n  Animal <|-- Duck\n```', 700, 500],
  ] as const)
    await request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: auth, data: { text, x, y, w: 600 } });

  // The sequence diagram: participants, numbered messages, a block and a note, in Lanka's look
  const checkout = page.getByRole('group', { name: /^Note: Checkout/ });
  const seq = checkout.locator('.mermaid svg.lk-seq');
  await expect(seq).toBeVisible();
  await expect(seq.locator('.lk-seq-actor')).toHaveCount(6);
  await expect(seq.locator('.lk-seq-message')).toHaveCount(5);
  await expect(seq.locator('.lk-seq-number')).toHaveCount(5);
  await expect(seq.locator('.lk-seq-frame')).toHaveCount(2);
  await expect(seq.locator('.lk-seq-bar')).toHaveCount(1);
  await expect(seq).toContainText('Retries twice');
  await expect(seq).toContainText('[Every item]');
  // Theme tokens, not fixed colours: the message line takes the muted colour
  const stroke = await seq.locator('.lk-seq-message').first().evaluate((el) => getComputedStyle(el).stroke);
  const muted = await page.evaluate(() => {
    const probe = document.createElement('div');
    probe.style.color = 'var(--muted)';
    document.body.append(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    return c;
  });
  expect(stroke).toBe(muted);

  // A flowchart with classDef, :::, linkStyle, click, front matter and a title-only subgraph: Lanka's own picture
  const styled = page.getByRole('group', { name: /^Note: Styled/ });
  const flow = styled.locator('.mermaid svg.lk-flow');
  await expect(flow).toBeVisible();
  await expect(flow).toContainText('Order flow');
  const pack = flow.locator('g.node').filter({ hasText: 'Pack' });
  await expect(pack.locator('.label-container')).toHaveCSS('fill', 'rgb(253, 230, 138)');
  await expect(flow.locator('path[data-edge]').first()).toHaveCSS('stroke', 'rgb(22, 163, 74)');
  await expect(flow.locator('g.node').filter({ hasText: 'Start' }).locator('title')).toHaveText('Open the docs');
  await expect(flow.locator('g.cluster')).toContainText('Shipping by road');
  // Still editable: a click on a shape opens its popover
  await pack.click();
  await expect(page.locator('.dg-pop').first()).toBeVisible();
  await page.keyboard.press('Escape');

  // Any other type: its text, and a line that says what Lanka draws
  const classes = page.getByRole('group', { name: /^Note: Classes/ });
  await expect(classes.getByText('Lanka draws flowcharts and sequence diagrams, so this diagram shows as text.')).toBeVisible();
  await expect(classes.getByText('Animal <|-- Duck')).toBeVisible();
  await expect(classes.locator('.mermaid svg')).toHaveCount(0);
});
