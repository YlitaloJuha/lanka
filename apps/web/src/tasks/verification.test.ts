import { expect, it } from 'vitest';
import { reviewChanges, verification } from './verification.ts';

it('counts explicit checks and evidence links, ignoring examples, open questions and unrelated links', () => {
  const body = [
    '# PCB fit', '## Requirements', '- [x] Screw clearance', '### Alignment', '- [ ] No interference',
    '~~~md', '- [x] Example', '~~~', '## Evidence', '[Test report](report.pdf) and ![Photo](fit.png)',
    '## Open questions', '- [ ] Another screw?', '[Catalog](https://example.org)', '> ## Verification', '> - [x] Quoted',
  ];
  expect(verification('PCB fit', [body.join('\n')])).toMatchObject({ checked: 1, total: 2, evidence: 2 });
  expect(verification('Acceptance', ['- [X] Fits', '- [ ] Tested'])).toMatchObject({ checked: 1, total: 2, evidence: 0 });
  expect(verification('Open questions', ['- [x] Choose material', '## Acceptance criteria\n- [ ] Fit'])).toMatchObject({ checked: 0, total: 1, evidence: 0 });
  expect(verification('Design', ['## Verification\n- [ ] Verify', '- [x] Draft'])).toMatchObject({ checked: 0, total: 1, evidence: 0 });
});

it('distinguishes revisions with identical counts from unrelated edits and reordered checks', () => {
  const body = '## Requirements\nUse steel\n- [x] A\n- [ ] B\n- [x] A\n## Evidence\n[Report](a.pdf)\n## Notes\nDraft';
  const read = (page: string) => verification('Fit', [page]).snapshot;
  const recorded = read(body);
  expect(recorded).toEqual({ context: ['Use steel'], checks: [{ text: 'A', checked: true }, { text: 'B', checked: false }, { text: 'A', checked: true }], evidence: ['a.pdf'] });
  const changed = (page: string) => reviewChanges(recorded, read(page)).changed;
  expect(changed(body.replace('Draft', 'Final').replace('- [x] A\n- [ ] B', '- [ ] B\n- [x] A'))).toBe(false);
  for (const [from, to] of [['steel', 'brass'], ['a.pdf', 'b.pdf'], ['[x] A', '[x] C'], ['[ ]', '[x]'], ['- [x] A\n', '']] as const)
    expect(changed(body.replace(from, to))).toBe(true);
  expect(changed('')).toBe(true);
});
