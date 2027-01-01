import { describe, expect, it } from 'vitest';
import { LIMITS } from '../base/limits.ts';
import { inlinePairs } from './marked-words.ts';
import { clearWords, indentItems, linesKind, linkWords, markColourAt, markWords, renumberList, styleCaret, styleWords, tickTasks, toggleLines, turnLines, wordStylesAt } from './word-format.ts';

const on = (md: string, words: string) => {
  const start = md.indexOf(words);
  return [start, start + words.length] as const;
};

describe('styleWords', () => {
  it('wraps words and takes the style off again', () => {
    const md = 'A big word here';
    const bold = styleWords(md, ...on(md, 'big word'), 'bold');
    expect(bold).toBe('A **big word** here');
    expect(styleWords(bold, ...on(bold, 'big word'), 'bold')).toBe(md);
  });

  it('takes it off when the marks are in the selection too', () => {
    const md = 'A **big** word';
    expect(styleWords(md, ...on(md, '**big**'), 'bold')).toBe('A big word');
  });

  it('keeps the spaces at the ends outside the marks', () => {
    const md = 'A big word';
    expect(styleWords(md, ...on(md, ' big '), 'italic')).toBe('A *big* word');
  });

  it('tells italic from bold', () => {
    const bold = 'A **big** word';
    expect(styleWords(bold, ...on(bold, 'big'), 'italic')).toBe('A ***big*** word');
    const both = 'A ***big*** word';
    expect(styleWords(both, ...on(both, 'big'), 'italic')).toBe('A **big** word');
    expect(styleWords(both, ...on(both, 'big'), 'bold')).toBe('A *big* word');
    const italic = 'A *big* word';
    expect(styleWords(italic, ...on(italic, 'big'), 'bold')).toBe('A ***big*** word');
    expect(styleWords(bold, ...on(bold, '**big**'), 'italic')).toBe('A ***big*** word');
  });

  it('covers strikethrough and code', () => {
    const md = 'A big word';
    expect(styleWords(md, ...on(md, 'big'), 'strike')).toBe('A ~~big~~ word');
    expect(styleWords(md, ...on(md, 'big'), 'code')).toBe('A `big` word');
  });

  it('keeps words with other formatting inside whole', () => {
    const md = 'the **hard** limit here';
    expect(styleWords(md, ...on(md, 'the **hard** limit'), 'italic')).toBe('*the **hard** limit* here');
    expect(styleWords(md, ...on(md, 'the **hard** limit'), 'bold')).toBe('**the hard limit** here');
    expect(styleWords(md, ...on(md, 'the **hard** limit'), 'code')).toBe('`the hard limit` here');
    const two = '**a** and **b**';
    expect(styleWords(two, ...on(two, 'a** and **b'), 'bold')).toBe('**a and b**');
  });

  it('takes bold off all of it when the words are part of it', () => {
    const md = 'A **big strong** word';
    expect(styleWords(md, ...on(md, 'big'), 'bold')).toBe('A big strong word');
  });

  it('styles each line across lines, past list marks', () => {
    const md = '- one\n- two\n\nthree';
    expect(styleWords(md, 0, md.length, 'bold')).toBe('- **one**\n- **two**\n\n**three**');
  });

  it('leaves nothing but spaces alone', () => {
    expect(styleWords('a   b', 1, 4, 'bold')).toBe('a   b');
  });
});

describe('clearWords', () => {
  it('takes off the styles around and inside', () => {
    const md = 'A ***big*** word';
    expect(clearWords(md, ...on(md, 'big'))).toBe('A big word');
    const mixed = 'Say **a** and `b` and [c](https://x.test) now';
    expect(clearWords(mixed, 0, mixed.length)).toBe('Say a and b and c now');
  });

  it('takes a highlight off, in any colour, with what is inside it', () => {
    const md = 'A ==pink:big **strong** word== here';
    expect(clearWords(md, ...on(md, 'big **strong** word'))).toBe('A big strong word here');
    expect(clearWords(md, ...on(md, 'big'))).toBe('A big **strong** word here');
  });

  it('leaves real asterisks and snake_case alone', () => {
    const md = 'Use 2 * 3 and snake_case_name now';
    expect(clearWords(md, 0, md.length)).toBe(md);
  });

  it('keeps the bold it only half covers', () => {
    const md = '**hard limit** of 40';
    expect(clearWords(md, ...on(md, 'limit** of 40'))).toBe('**hard** limit of 40');
  });

  it('clears each line across lines', () => {
    const md = '- **one**\n- ==pink:two==';
    expect(clearWords(md, 0, md.length)).toBe('- one\n- two');
  });
});

describe('markWords', () => {
  it('writes each colour, and yellow as plain marks', () => {
    const md = 'A big word';
    expect(markWords(md, ...on(md, 'big'), 'yellow')).toBe('A ==big== word');
    for (const c of ['green', 'pink', 'blue'] as const) expect(markWords(md, ...on(md, 'big'), c)).toBe(`A ==${c}:big== word`);
  });

  it('says yellow when the words would read as a colour', () => {
    const md = 'See pink:rose here';
    expect(markWords(md, ...on(md, 'pink:rose'), 'yellow')).toBe('See ==yellow:pink:rose== here');
    const spaced = 'See pink: rose here';
    expect(markWords(spaced, ...on(spaced, 'pink: rose'), 'yellow')).toBe('See ==pink: rose== here');
  });

  it('changes and clears a highlight, all of it from any part', () => {
    const md = 'A ==long marked stretch== here';
    expect(markWords(md, ...on(md, 'marked'), 'blue')).toBe('A ==blue:long marked stretch== here');
    expect(markWords(md, ...on(md, 'marked'), 'yellow')).toBe(md);
    expect(markWords(md, ...on(md, 'marked'), null)).toBe('A long marked stretch here');
    const blue = 'A ==blue:long stretch== here';
    expect(markWords(blue, ...on(blue, 'stretch'), 'yellow')).toBe('A ==long stretch== here');
    expect(markWords(blue, ...on(blue, 'stretch'), null)).toBe('A long stretch here');
  });

  it('goes around each kind of formatting and keeps it', () => {
    for (const inner of ['**hard**', '__hard__', '*hard*', '_hard_', '~~hard~~', '[hard](https://x.test/a_b)', '`hard`', '***hard***', '[**hard**](https://x.test)', '**[hard](https://x.test)**', '![hard](files/a.png)']) {
      const md = `Stop at the ${inner} limit of 40`;
      expect(markWords(md, ...on(md, `the ${inner} limit`), 'pink')).toBe(`Stop at ==pink:the ${inner} limit== of 40`);
    }
  });

  it('takes in the marks of formatting it starts or ends with', () => {
    const md = 'Stop **hard** limit *now* please';
    expect(markWords(md, ...on(md, 'hard** limit'), 'yellow')).toBe('Stop ==**hard** limit== *now* please');
    expect(markWords(md, ...on(md, 'limit *now'), 'yellow')).toBe('Stop **hard** ==limit *now*== please');
    expect(markWords(md, ...on(md, 'hard** limit *now'), 'yellow')).toBe('Stop ==**hard** limit *now*== please');
  });

  it('stays inside formatting that holds all the words', () => {
    const md = 'A **big strong** word';
    expect(markWords(md, ...on(md, 'strong'), 'pink')).toBe('A **big ==pink:strong==** word');
    const link = 'A [big strong](https://x.test) word';
    expect(markWords(link, ...on(link, 'strong'), 'yellow')).toBe('A [big ==strong==](https://x.test) word');
  });

  it('closes and opens again what it only half covers', () => {
    const left = '**hard limit** of 40';
    expect(markWords(left, ...on(left, 'limit** of 40'), 'yellow')).toBe('**hard** ==**limit** of 40==');
    const right = 'Stop *at hard* limit';
    expect(markWords(right, ...on(right, 'Stop *at'), 'pink')).toBe('==pink:Stop *at*== *hard* limit');
    const strike = '~~old words~~ stay';
    expect(markWords(strike, ...on(strike, 'words~~ stay'), 'green')).toBe('~~old~~ ==green:~~words~~ stay==');
  });

  it('takes all of what can’t be split', () => {
    const code = 'Run `pnpm test` now';
    expect(markWords(code, ...on(code, 'test` now'), 'yellow')).toBe('Run ==`pnpm test` now==');
    expect(markWords(code, ...on(code, 'pnpm'), 'yellow')).toBe('Run ==`pnpm test`== now');
    const link = 'See [the docs](https://x.test) now';
    expect(markWords(link, ...on(link, 'docs](https://x.test) now'), 'blue')).toBe('See ==blue:[the docs](https://x.test) now==');
    const wiki = 'See [[The plan]] now';
    expect(markWords(wiki, ...on(wiki, 'plan'), 'yellow')).toBe('See ==[[The plan]]== now');
  });

  it('joins a highlight of the same colour, and cuts one of another', () => {
    const md = '==two teams== in March';
    expect(markWords(md, ...on(md, 'teams== in March'), 'yellow')).toBe('==two teams in March==');
    expect(markWords(md, ...on(md, 'teams== in March'), 'pink')).toBe('==two== ==pink:teams in March==');
    const both = '==a== and ==pink:b== end';
    expect(markWords(both, ...on(both, 'a== and ==pink:b'), 'blue')).toBe('==blue:a and b== end');
    expect(markWords(both, ...on(both, 'a== and ==pink:b'), null)).toBe('a and b end');
  });

  it('marks whole words where the words run on', () => {
    const md = 'A bigger word, x=1';
    expect(markWords(md, ...on(md, 'gge'), 'yellow')).toBe('A ==bigger== word, x=1');
    expect(markWords(md, md.indexOf('x'), md.indexOf('x') + 1, 'pink')).toBe('A bigger word, ==pink:x=1==');
  });

  it('goes around bold right against a word, which a mark inside would break', () => {
    const md = 'See **bold**word now';
    expect(markWords(md, ...on(md, 'bold'), 'yellow')).toBe('See ==**bold**word== now');
    const before = 'See word**bold** now';
    expect(markWords(before, ...on(before, 'bold'), 'pink')).toBe('See ==pink:word**bold**== now');
  });

  it('keeps a bare link clear of the closing marks', () => {
    const md = 'See https://x.test/a_b now';
    expect(markWords(md, ...on(md, 'test/a'), 'yellow')).toBe('See ==<https://x.test/a_b>== now');
    expect(markWords(md, ...on(md, 'See https://x.test/a_b'), 'pink')).toBe('==pink:See <https://x.test/a_b>== now');
    expect(markWords(md, ...on(md, 'https://x.test/a_b now'), 'blue')).toBe('See ==blue:https://x.test/a_b now==');
  });

  it('marks each line across lines, past list marks', () => {
    const md = '- one\n- two';
    expect(markWords(md, 0, md.length, 'pink')).toBe('- ==pink:one==\n- ==pink:two==');
    expect(markWords('- ==pink:one==\n- ==pink:two==', 0, 29, null)).toBe(md);
  });

  it('leaves nothing but spaces alone', () => {
    expect(markWords('a   b', 1, 4, 'pink')).toBe('a   b');
  });
});

describe('markColourAt', () => {
  it('says the colour of the highlight the words are in', () => {
    const md = 'Plain ==first words== and ==blue:the **hard** limit== end';
    expect(markColourAt(md, ...on(md, 'Plain'))).toBeUndefined();
    expect(markColourAt(md, ...on(md, 'first'))).toBe('yellow');
    expect(markColourAt(md, ...on(md, 'hard'))).toBe('blue');
    expect(markColourAt(md, ...on(md, '==blue:the **hard** limit=='))).toBe('blue');
    expect(markColourAt(md, ...on(md, 'first words== and'))).toBeUndefined();
  });

  it('doesn’t see a highlight in code', () => {
    const md = 'Run `==a==` now';
    expect(markColourAt(md, ...on(md, 'a'))).toBeUndefined();
  });
});

describe('linkWords', () => {
  it('makes the words a link', () => {
    const md = 'See the spec here';
    expect(linkWords(md, ...on(md, 'the spec'), 'https://x.test')).toBe('See [the spec](https://x.test) here');
  });

  it('keeps formatting inside and replaces a link inside', () => {
    const md = 'See the **big** [spec](https://old.test) here';
    expect(linkWords(md, ...on(md, 'the **big** [spec](https://old.test)'), 'https://x.test')).toBe('See [the **big** spec](https://x.test) here');
  });
});

describe('turnLines', () => {
  const md = 'First\nSecond\n\nThird';
  it('turns every line the selection touches', () => {
    expect(turnLines(md, ...on(md, 'irst\nSec'), 'bullet')).toBe('- First\n- Second\n\nThird');
    expect(turnLines(md, 0, md.length, 'number')).toBe('1. First\n2. Second\n\n3. Third');
  });

  it('works from a bare cursor', () => {
    expect(turnLines(md, 7, 7, 'h2')).toBe('First\n## Second\n\nThird');
  });

  it('swaps one kind for another, and back to text', () => {
    expect(turnLines('# Head', 2, 2, 'quote')).toBe('> Head');
    expect(turnLines('- item', 2, 2, 'text')).toBe('item');
    expect(turnLines('1. item', 3, 3, 'h1')).toBe('# item');
  });

  it('stops at the line a selection ends on', () => {
    const one = 'First\nSecond';
    expect(turnLines(one, 0, 5, 'quote')).toBe('> First\nSecond');
  });

  it('makes tasks, and other kinds from tasks', () => {
    expect(turnLines('Buy milk', 0, 0, 'task')).toBe('- [ ] Buy milk');
    expect(turnLines('- Buy milk', 0, 0, 'task')).toBe('- [ ] Buy milk');
    expect(turnLines('- [x] Buy milk', 0, 0, 'bullet')).toBe('- Buy milk');
    expect(turnLines('- [ ] Buy milk', 0, 0, 'number')).toBe('1. Buy milk');
    expect(turnLines('- [ ] Buy milk', 0, 0, 'text')).toBe('Buy milk');
  });

  it('keeps a nested item where it is, and counts each level on its own', () => {
    const md = 'a\n  b\n  c\nd';
    expect(turnLines(md, 0, md.length, 'number')).toBe('1. a\n  1. b\n  2. c\n2. d');
    expect(turnLines('  - sub', 3, 3, 'task')).toBe('  - [ ] sub');
  });
});

describe('linesKind', () => {
  it('names the kind every touched line shares', () => {
    expect(linesKind('# A', 0, 0)).toBe('h1');
    expect(linesKind('- [ ] a\n- [x] b', 0, 12)).toBe('task');
    expect(linesKind('- a\n\n- b', 0, 8)).toBe('bullet');
    expect(linesKind('- a\n1. b', 0, 8)).toBeUndefined();
    expect(linesKind('plain', 0, 0)).toBe('text');
    expect(linesKind('  3) deep', 0, 0)).toBe('number');
    expect(linesKind('> quoted', 0, 0)).toBe('quote');
    expect(linesKind('#### four', 0, 0)).toBe('text');
  });
});

describe('toggleLines', () => {
  it('turns lines into a kind, and back to text when they all are', () => {
    expect(toggleLines('Plan', 0, 0, 'h2')).toBe('## Plan');
    expect(toggleLines('## Plan', 0, 0, 'h2')).toBe('Plan');
    expect(toggleLines('## Plan', 0, 0, 'h1')).toBe('# Plan');
    expect(toggleLines('- a\nb', 0, 5, 'bullet')).toBe('- a\n- b');
    expect(toggleLines('- a\n- b', 0, 7, 'bullet')).toBe('a\nb');
    expect(toggleLines('- [ ] a', 0, 0, 'task')).toBe('a');
    expect(toggleLines('- a', 0, 0, 'task')).toBe('- [ ] a');
  });

  it('numbers a line into the list around it', () => {
    const md = '1. a\n2. b\nc';
    expect(toggleLines(md, md.length, md.length, 'number')).toBe('1. a\n2. b\n3. c');
    const mid = '1. a\nb\n2. c';
    expect(toggleLines(mid, 5, 5, 'number')).toBe('1. a\n2. b\n3. c');
  });
});

describe('wordStylesAt', () => {
  it('names the styles a stretch is in', () => {
    const md = 'A ***big*** and `code` and [link](https://x.test) ~~gone~~';
    expect(wordStylesAt(md, ...on(md, 'big')).toSorted()).toEqual(['bold', 'italic']);
    expect(wordStylesAt(md, ...on(md, 'code'))).toEqual(['code']);
    expect(wordStylesAt(md, ...on(md, 'link'))).toEqual(['link']);
    expect(wordStylesAt(md, ...on(md, 'gone'))).toEqual(['strike']);
    expect(wordStylesAt(md, ...on(md, 'and'))).toEqual([]);
    expect(wordStylesAt('a\nb', 0, 3)).toEqual([]);
  });
});

describe('styleCaret', () => {
  it('styles the word the cursor is in', () => {
    expect(styleCaret('A big word', 3, 'bold')).toEqual({ md: 'A **big** word', at: 5 });
  });

  it('opens an empty pair between words, and an empty pair closes again', () => {
    expect(styleCaret('A ', 2, 'bold')).toEqual({ md: 'A ****', at: 4 });
    expect(styleCaret('A ****', 4, 'bold')).toEqual({ md: 'A ', at: 2 });
    expect(styleCaret('', 0, 'code')).toEqual({ md: '``', at: 1 });
  });

  it('steps out at the end of the style, and takes it off from inside', () => {
    expect(styleCaret('A **big** word', 7, 'bold')).toEqual({ md: 'A **big** word', at: 9 });
    expect(styleCaret('A **big** word', 5, 'bold')).toEqual({ md: 'A big word', at: 3 });
    expect(styleCaret('A *big* word', 6, 'italic')).toEqual({ md: 'A *big* word', at: 7 });
  });
});

describe('tickTasks', () => {
  it('ticks a task and unticks it', () => {
    expect(tickTasks('- [ ] milk', 3, 3)).toBe('- [x] milk');
    expect(tickTasks('- [x] milk', 0, 0)).toBe('- [ ] milk');
    expect(tickTasks('  1. [X] deep', 0, 0)).toBe('  1. [ ] deep');
  });

  it('ticks every touched task, or unticks them when all are done', () => {
    const md = '- [x] a\n- [ ] b\ntext';
    expect(tickTasks(md, 0, md.length)).toBe('- [x] a\n- [x] b\ntext');
    expect(tickTasks('- [x] a\n- [x] b', 0, 15)).toBe('- [ ] a\n- [ ] b');
  });

  it('leaves lines without a task alone', () => {
    expect(tickTasks('- milk', 0, 0)).toBeUndefined();
    expect(tickTasks('[ ] not a list', 0, 0)).toBeUndefined();
  });
});

describe('indentItems', () => {
  it('nests an item under the one above, as far in as its words', () => {
    expect(indentItems('- a\n- b', 5, 5, false)).toBe('- a\n  - b');
    expect(indentItems('1. a\n2. b\n3. c', 7, 7, false)).toBe('1. a\n   1. b\n2. c');
    expect(indentItems('- [ ] a\n- [ ] b', 9, 9, false)).toBe('- [ ] a\n  - [ ] b');
  });

  it('joins the items already nested there', () => {
    expect(indentItems('1. a\n   1. x\n2. b', 16, 16, false)).toBe('1. a\n   1. x\n   2. b');
  });

  it('takes an item back out, numbering both levels', () => {
    expect(indentItems('1. a\n   1. b\n2. c', 9, 9, true)).toBe('1. a\n2. b\n3. c');
    expect(indentItems('- a\n  - b\n    - c', 15, 15, true)).toBe('- a\n  - b\n  - c');
  });

  it('moves every touched item, and the lines under it', () => {
    const md = '- a\n- b\n  more\n- c';
    expect(indentItems(md, 4, md.length, false)).toBe('- a\n  - b\n    more\n  - c');
  });

  it('cannot nest the first item, and leaves lines outside lists to the editor', () => {
    expect(indentItems('- a', 0, 0, false)).toBe('- a');
    expect(indentItems('- a', 0, 0, true)).toBe('- a');
    expect(indentItems('plain', 0, 0, false)).toBeUndefined();
  });
});

describe('renumberList', () => {
  it('counts on from the first item, level by level', () => {
    expect(renumberList('3. a\n7. b\n   9. x\n   4. y\n1. c', 0)).toBe('3. a\n4. b\n   9. x\n   4. y\n5. c');
    expect(renumberList('3. a\n7. b\n   9. x\n   4. y\n1. c', 15)).toBe('3. a\n7. b\n   9. x\n   10. y\n1. c');
  });

  it('keeps a loose list one list, and stops at other text', () => {
    expect(renumberList('1. a\n\n1. b\ntext\n\n1. c', 0)).toBe('1. a\n\n2. b\ntext\n\n1. c');
    expect(renumberList('1) a\n5) b', 0)).toBe('1) a\n2) b');
    expect(renumberList('plain', 0)).toBe('plain');
  });
});

it('leaves oversized single lines intact during inline analysis', () => {
  expect(inlinePairs('**Title** ' + 'item '.repeat(LIMITS.text / 5))).toEqual([]);
  expect(inlinePairs('**Title**')).toHaveLength(1);
});

it('keeps edits within the inline analysis budget, including the resulting marks', () => {
  const full = 'Word '.padEnd(LIMITS.text - 1, 'x');
  expect(styleWords(full, 0, 4, 'bold') === full).toBe(true);
  expect(markWords(full, 0, 4, 'pink') === full).toBe(true);
  expect(linkWords(full, 0, 4, 'https://example.com') === full).toBe(true);
  expect(styleCaret(full, 4, 'bold')).toEqual({ md: full, at: 4 });
  const marked = '**Word** ' + full;
  expect(styleWords(marked, 2, 6, 'bold') === marked).toBe(true);
  expect(markWords(marked, 2, 6, 'yellow') === marked).toBe(true);
  const two = 'First\n' + full;
  expect(styleWords(two, 0, two.length, 'bold') === two).toBe(true);
  expect(markWords(two, 0, two.length, 'yellow') === two).toBe(true);
  expect(styleWords(two, 0, 5, 'bold')).toBe('**First**\n' + full);
});

it('can toggle marks that fit exactly at the inline limit', () => {
  const line = 'Word '.padEnd(LIMITS.text - 4, 'x');
  const bold = styleWords(line, 0, 4, 'bold');
  expect(bold.length).toBe(LIMITS.text);
  expect(styleWords(bold, 2, 6, 'bold')).toBe(line);
  const marked = markWords(line, 0, 4, 'yellow');
  expect(marked.length).toBe(LIMITS.text);
  expect(markWords(marked, 2, 6, null)).toBe(line);
});
