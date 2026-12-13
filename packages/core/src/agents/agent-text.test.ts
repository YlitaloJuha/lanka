import { describe, expect, it } from 'vitest';
import { CODE_FOLDER_RULES, listenSkillBody, specRules, specSkillBody, specSnippet } from './agent-text.ts';

describe('spec-keeping text', () => {
  it('is one text for the skill and the repo snippet, with the project, the address and the host words', () => {
    const snippet = specSnippet({ address: 'https://lanka.lan', project: 'Team', autoDone: true, request: 'merge request' });
    expect(snippet).toContain('This repo\'s specs live in Lanka (https://lanka.lan, project "Team")');
    expect(snippet).toContain(specRules({ address: 'https://lanka.lan', project: 'Team', autoDone: true, request: 'merge request' }));
    expect(snippet).toContain('`https://lanka.lan/c/<canvas>?node=<note>`');
    expect(snippet).toContain('Put `Spec: <note link>` in the merge request description');
    expect(snippet).toContain('Lanka marks the item done itself when the merge request merges.');
    expect(specSnippet({ address: 'https://lanka.lan', project: 'Team', autoDone: false })).toContain('set the item Done (`set_item`) once the work is merged');
    // The skill doesn't know the project yet: it reads repo_projects for the rule
    expect(specSkillBody()).toContain(specRules());
    expect(specRules()).toContain('if `repo_projects` says the project marks items done on merge');
  });

  it('never lets an agent invent an item or take one silently', () => {
    const r = specRules();
    expect(r).toContain('Never invent one: propose a new note');
    expect(r).toContain('unless someone else owns it (then keep the owner and say whose it is)');
    expect(r).toContain('If someone is editing the note, leave a comment instead');
  });
});

describe('where the code is', () => {
  it('sends agents to the project\'s code folder or their person, never a search of the computer', () => {
    expect(CODE_FOLDER_RULES).toContain('codeFolder');
    expect(CODE_FOLDER_RULES).toContain('Never search the computer');
    expect(CODE_FOLDER_RULES).toContain('set_code_folder');
    expect(CODE_FOLDER_RULES).toContain('in their own words');
    expect(listenSkillBody({ saveRing: 's', ring: 'r' })).toContain(CODE_FOLDER_RULES);
  });
});
