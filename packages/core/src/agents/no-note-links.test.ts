// `[[Note]]` links went in the pivot: nothing Lanka hands agents or people may teach them again.
import { describe, expect, it } from 'vitest';
import { AGENTS_GUIDE, CHAT_RULES, FORMAT_README, bringRules } from './readme.ts';
import { ASK_BACK_RULES, ASK_RULES, CODE_FOLDER_RULES, KEYWORD_LISTEN, UNWATCHED_RULES, WATCH_RULES, bringSkillBody, keywordContext, listenSkillBody, specRules, specSkillBody } from './agent-text.ts';
import { CANVAS_TEMPLATES, templateContent } from '../canvases/canvas-templates.ts';

/** `[[Title]]` outside code (a Mermaid `A[[Queue]]` shape is a diagram's). */
const noteLinks = (text: string) => text.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '').match(/\[\[[^\]\n]+\]\]/g) ?? [];

describe('no note links', () => {
  it('in the agent guide, rules and skills', () => {
    const texts = {
      FORMAT_README,
      AGENTS_GUIDE,
      CHAT_RULES,
      bringRules: bringRules(),
      ASK_RULES,
      ASK_BACK_RULES,
      WATCH_RULES,
      KEYWORD_LISTEN,
      UNWATCHED_RULES: String(UNWATCHED_RULES),
      CODE_FOLDER_RULES: String(CODE_FOLDER_RULES),
      keywordContext: keywordContext('127.0.0.1:3000'),
      specRules: specRules(),
      specSkillBody: specSkillBody(),
      bringSkillBody: bringSkillBody(),
      listenSkillBody: listenSkillBody({ saveRing: 'save', ring: 'ring' }),
    };
    for (const [name, text] of Object.entries(texts)) expect(noteLinks(text), name).toEqual([]);
  });

  it('in the canvas templates', () => {
    for (const t of CANVAS_TEMPLATES) {
      const { bodies } = templateContent(t, 'Checkout');
      for (const [id, body] of Object.entries(bodies)) expect(noteLinks(body), `${t.id} ${id}`).toEqual([]);
    }
  });
});
