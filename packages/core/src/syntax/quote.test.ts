import { describe, expect, it } from 'vitest';
import { displayTitle } from '../canvases/canvas.ts';
import { LIMITS } from '../base/limits.ts';
import { markedColours } from './marked-words.ts';
import { markColourAt } from './word-format.ts';
import type { MarkerColour } from '../base/marker-colours.ts';
import { capQuote, findQuote, locateQuote, quotableText, quoteAt, quoteNow, quoteOfSource, quoteSpan, setMarked, type NoteQuote } from './quote.ts';

/** A quote of `words` in a page, as the browser makes one. */
function quoteOf(md: string, words: string, page = 0, nth = 0): NoteQuote {
  const plain = quotableText(md);
  let at = -1;
  for (let i = 0; i <= nth; i++) at = plain.indexOf(words, at + 1);
  if (at < 0) throw new Error(`"${words}" not in "${plain}"`);
  return quoteAt(plain, at, at + words.length, page)!;
}

/** The highlighter as the browser drives it: the quoted words on, or off when they carry this colour (any colour when none is asked; new ones are yellow). */
function toggleMarked(markdown: string, quote: Pick<NoteQuote, 'text' | 'at'>, colour?: MarkerColour): string | undefined {
  const span = quoteSpan(markdown, quote);
  if (!span) return undefined;
  const now = markColourAt(markdown, span.start, span.end);
  return setMarked(markdown, span.start, span.end, now && (!colour || colour === now) ? null : (colour ?? 'yellow'));
}

describe('quotableText', () => {
  it('takes Markdown marks off', () => {
    expect(quotableText('# Title\n\nSome **bold** and _soft_ words, `code`, a [link](https://x.test) and ~~gone~~.')).toBe('Title Some bold and soft words, code, a link and gone.');
  });

  it('maps each repeated label back through heading marks, pictures, tags and link destinations', () => {
    const md = '## ![map][id] [map](a(b c)/d  "A title") <i>[map][id]</i> ![map](img) `` map `` ###  ';
    expect(quotableText(md)).toBe('map map map');
    for (const [nth, start] of [md.indexOf('map]('), md.indexOf('map][', md.indexOf('<i>')), md.lastIndexOf('map')].entries()) {
      const q = quoteOf(md, 'map', 0, nth);
      expect(quoteSpan(md, q)).toEqual({ start, end: start + 3 });
      expect(quoteOfSource(md, start, start + 3, 0)).toEqual(q);
    }
  });

  it('keeps auto-link addresses and leaves incomplete link and tag syntax visible', () => {
    expect(quotableText('<https://x.test> <mailto:a@b.test> <b>here</b> <br')).toBe('https://x.test mailto:a@b.test here <br');
    expect(quotableText('[x](bad title) [ok](a(b)) [y](oops [z]() [ref][open')).toBe('[x](bad title) ok [y](oops z [ref][open');
    expect(quotableText('![unfinished](abc ![hidden][] [visible]')).toBe('![unfinished](abc [visible]');
    expect(quotableText('> [!note]  +  # C# ###  \nNext #hash  ')).toBe('C# Next #hash');
  });

  it('matches code delimiters greedily and keeps literal markup in their bodies', () => {
    expect(quotableText('Use ``a ` b`` with `[c](d)` or `<b>`')).toBe('Use a ` b with [c](d) or <b>');
    expect(quotableText('Run ``a` or `b``')).toBe('Run a` or `b');
    expect(quotableText('Run ``a`')).toBe('Run `a');
    expect(quotableText('Only ``` and a space')).toBe('Only ` and a space');
    expect(quotableText('One `line\u2028next`')).toBe('One `line next`');
  });

  it('keeps list, quote and callout words', () => {
    expect(quotableText('- one\n- [x] two\n  1. three\n> said\n> [!note] Heads up\n> body')).toBe('one two three said Heads up body');
  });

  it('puts table cells apart and drops the rule', () => {
    expect(quotableText('| Name | Size |\n|---|:-:|\n| API | big |\n\nafter | pipe')).toBe('Name Size API big after | pipe');
  });

  it('leaves out diagrams, shorthand, pictures and computed values', () => {
    const md = ['Before', '```mermaid', 'graph LR', 'a --> b', '```', '{ a -> b }', '![a cat](files/cat.png)', 'Total !(2 + 3) per month', 'After'].join('\n');
    expect(quotableText(md)).toBe('Before Total per month After');
  });

  it('keeps code as written', () => {
    expect(quotableText('Run\n```sh\npnpm **dev**\n```\nthen')).toBe('Run pnpm **dev** then');
  });

  it('keeps double brackets as written and drops HTML', () => {
    expect(quotableText('See [[ Plan ]] and <b>this</b> &amp; that<!-- page -->')).toBe('See [[ Plan ]] and this & that');
  });
});

describe('findQuote', () => {
  const md = 'The API returns JSON over HTTP. Clients retry three times before giving up.';

  it('finds the words where they are', () => {
    const q = quoteOf(md, 'returns JSON over HTTP');
    const plain = quotableText(md);
    expect(findQuote(plain, q)).toEqual({ start: plain.indexOf('returns'), end: plain.indexOf('returns') + 'returns JSON over HTTP'.length, exact: true });
  });

  it('finds the words after edits around them', () => {
    const q = quoteOf(md, 'Clients retry three times');
    const now = `Intro first. ${md} More at the end.`;
    expect(locateQuote([now], q)).toMatchObject({ state: 'same', text: 'Clients retry three times' });
  });

  it('follows an edit inside the quote', () => {
    const q = quoteOf(md, 'returns JSON over HTTP');
    expect(locateQuote([md.replace('JSON', 'XML')], q)).toMatchObject({ state: 'changed', text: 'returns XML over HTTP' });
  });

  it('follows a quote rewritten word for word, by the words around it', () => {
    const q = quoteOf(md, 'three');
    expect(locateQuote([md.replace('three', 'five')], q)).toMatchObject({ state: 'changed', text: 'five' });
  });

  it('follows a quote that lost its end', () => {
    const q = quoteOf(md, 'The API returns JSON over HTTP.');
    expect(locateQuote(['The API returns JSON. Clients retry three times before giving up.'], q)).toMatchObject({ state: 'changed', text: 'The API returns JSON.' });
  });

  it('says removed when the words are gone', () => {
    const q = quoteOf(md, 'Clients retry three times before giving up.');
    expect(locateQuote(['The API returns JSON over HTTP.'], q)).toBeUndefined();
    expect(locateQuote(['Something else entirely, nothing alike.'], q)).toBeUndefined();
    expect(quoteNow(['The API returns JSON over HTTP.'], q)).toEqual({ state: 'removed' });
    expect(quoteNow(undefined, q)).toEqual({ state: 'removed' });
  });

  it('picks the repeat with the same context, then the nearest', () => {
    const twice = 'Retry on errors. Log the error. Retry on errors. Alert someone.';
    const second = quoteOf(twice, 'Retry on errors', 0, 1);
    expect(findQuote(quotableText(twice), second)!.start).toBe(quotableText(twice).lastIndexOf('Retry on errors'));
    const same = 'ok ok ok ok';
    const third = quoteOf(same, 'ok', 0, 2);
    expect(findQuote(same, { ...third, prefix: '', suffix: '' })!.start).toBe(6);
  });

  it('keeps an edited short quote in its place, not a repeat elsewhere', () => {
    const text = 'Send JSON to the queue. The worker reads JSON. Errors go to JSON logs.';
    const q = quoteOf(text, 'JSON', 0, 1);
    expect(locateQuote([text.replace('worker reads JSON', 'worker reads YAML')], q)).toMatchObject({ state: 'changed', text: 'YAML' });
  });

  it('finds a quote moved to another page, word for word', () => {
    const q = quoteOf('First page words.', 'page words', 0);
    expect(locateQuote(['Something new here.', 'The first page words moved.'], q)).toMatchObject({ state: 'same', page: 1, text: 'page words' });
  });

  it('finds a quote at the very start or end of a page after edits', () => {
    const q = quoteOf('Alpha beta gamma.', 'Alpha beta');
    expect(locateQuote(['Alpha delta gamma.'], q)).toMatchObject({ state: 'changed' });
    const end = quoteOf('Alpha beta gamma.', 'gamma.');
    expect(locateQuote(['Alpha beta omega.'], end)).toMatchObject({ state: 'changed', text: 'omega.' });
  });

  it('finds words through Markdown edits that keep them', () => {
    const q = quoteOf('Ship the beta on Friday.', 'beta on Friday');
    expect(locateQuote(['Ship the **beta** on _Friday_.'], q)).toMatchObject({ state: 'same' });
    expect(locateQuote(['- Ship the beta on Friday.'], q)).toMatchObject({ state: 'same' });
  });
});

describe('quoteAt', () => {
  it('trims and keeps context', () => {
    expect(quoteAt('one two three four', 3, 8, 2)).toEqual({ text: 'two', prefix: 'one ', suffix: ' three four', page: 2, at: 4 });
    expect(quoteAt('one two', 3, 4, 0)).toBeUndefined();
  });

  it('ends a long selection at a word edge within the limit', () => {
    const long = Array.from({ length: 800 }, (_, i) => `word${i}`).join(' ');
    const q = quoteAt(long, 0, long.length, 0)!;
    expect(q.text.length).toBeLessThanOrEqual(LIMITS.quote);
    expect(long.startsWith(q.text)).toBe(true);
    expect(long[q.text.length]).toBe(' ');
    expect(locateQuote([long], q)).toMatchObject({ state: 'same', start: 0 });
  });
});

describe('quoteOfSource', () => {
  const md = '# Plan\n\nStop at the **hard** limit, then go.';

  it('quotes the words of a selection in the Markdown as a reader sees them', () => {
    const from = md.indexOf('the **hard');
    const to = md.indexOf(', then');
    const q = quoteOfSource(md, from, to, 2)!;
    expect(q).toMatchObject({ text: 'the hard limit', page: 2 });
    const span = quoteSpan(md, q)!;
    expect(md.slice(span.start, span.end)).toBe('the **hard** limit');
  });

  it('leaves out marks at the edges and quotes nothing for none', () => {
    expect(quoteOfSource(md, md.indexOf('*hard'), md.indexOf('** limit') + 2, 0)).toMatchObject({ text: 'hard' });
    expect(quoteOfSource(md, md.indexOf('**hard'), md.indexOf('**hard') + 2, 0)).toBeUndefined();
    expect(quoteOfSource(md, 3, 3, 0)).toBeUndefined();
  });
});

describe('capQuote', () => {
  it('keeps short quotes', () => {
    expect(capQuote('  short   one ')).toEqual({ text: 'short one', capped: false });
  });

  it('keeps the first and last words of a long one', () => {
    const long = Array.from({ length: 60 }, (_, i) => `w${i}`).join(' ');
    const c = capQuote(long, 60);
    expect(c.capped).toBe(true);
    expect(c.text.length).toBeLessThanOrEqual(64);
    expect(c.text).toMatch(/^w0 w1 .* … .* w59$/);
  });
});

describe('the highlighter on words', () => {
  it('takes the marks off for readers, and only real ones', () => {
    expect(quotableText('Keep ==this== here')).toBe('Keep this here');
    expect(quotableText('==one== and ==two words==')).toBe('one and two words');
    expect(quotableText('**==bold mark==**')).toBe('bold mark');
    for (const plain of ['a == b == c', 'if x==y and z==w then', '=== not a mark ===', 'x ==y z']) expect(quotableText(plain)).toBe(plain);
  });

  it('takes the colour off for readers too, and only a real one', () => {
    expect(quotableText('Keep ==pink:this== and ==blue:that one== here')).toBe('Keep this and that one here');
    expect(quotableText('==yellow:pink:rose==')).toBe('pink:rose');
    expect(quotableText('==green: a label== and ==purple:x== and ==pink:==')).toBe('green: a label and purple:x and pink:');
  });

  it('leaves the marks out of a title taken from the first line', () => {
    expect(displayTitle(undefined, '# The ==main== plan\nMore')).toBe('The main plan');
    expect(displayTitle(undefined, '# The ==pink:main== plan\nMore')).toBe('The main plan');
    expect(displayTitle('==Kept== as typed', 'Body')).toBe('==Kept== as typed');
  });

  it('tells which colours a page has, outside code', () => {
    expect(markedColours('Nothing here, a == b')).toEqual([]);
    expect(markedColours('A ==word== here')).toEqual(['yellow']);
    expect(markedColours('==pink:a== and\n- ==a **bold** b==\n\n| ==blue:c== |')).toEqual(['yellow', 'pink', 'blue']);
    expect(markedColours('`==a==`\n```\n==b==\n```\n~~~mermaid\n==c==\n~~~')).toEqual([]);
    expect(markedColours('```\n==b==\n```\n==green:after==')).toEqual(['green']);
  });

  it('marks the words the reader picked, and takes the mark off again', () => {
    const md = 'Retry three times.';
    const on = toggleMarked(md, quoteOf(md, 'three times'))!;
    expect(on).toBe('Retry ==three times==.');
    expect(toggleMarked(on, quoteOf(on, 'three times'))).toBe(md);
  });

  it('picks the right one of repeats', () => {
    const md = 'Ship it. Then ship it again, and ship it.';
    expect(toggleMarked(md.toLowerCase(), quoteOf(md.toLowerCase(), 'ship it', 0, 1))).toBe('ship it. then ==ship it== again, and ship it.');
    expect(toggleMarked(md.toLowerCase(), quoteOf(md.toLowerCase(), 'ship it', 0, 2))).toBe('ship it. then ship it again, and ==ship it==.');
  });

  it('takes the whole mark off when the words are part of it', () => {
    const md = 'A ==long marked stretch== here';
    expect(toggleMarked(md, quoteOf(md, 'marked'))).toBe('A long marked stretch here');
  });

  it('takes the mark off in any colour, unless another is asked for', () => {
    const md = 'A ==pink:long stretch== here';
    expect(toggleMarked(md, quoteOf(md, 'stretch'))).toBe('A long stretch here');
    expect(toggleMarked(md, quoteOf(md, 'stretch'), 'pink')).toBe('A long stretch here');
    expect(toggleMarked(md, quoteOf(md, 'stretch'), 'green')).toBe('A ==green:long stretch== here');
    expect(toggleMarked('A word', quoteOf('A word', 'word'), 'blue')).toBe('A ==blue:word==');
  });

  it('marks words with formatting inside, and never drops it', () => {
    const cases: [string, string, string][] = [
      ['Stop at the **hard** limit of 40', 'the hard limit', 'Stop at ==the **hard** limit== of 40'],
      ['Stop at the *hard* limit', 'at the hard', 'Stop ==at the *hard*== limit'],
      ['Stop at the ~~hard~~ limit', 'hard limit', 'Stop at the ==~~hard~~ limit=='],
      ['See [the docs](https://x.test/a_b) now', 'See the docs now', '==See [the docs](https://x.test/a_b) now=='],
      ['Run `pnpm test` now', 'Run pnpm test now', '==Run `pnpm test` now=='],
      ['Run `pnpm test` now', 'pnpm test', 'Run ==`pnpm test`== now'],
      ['Some **bold** words', 'bold words', 'Some ==**bold** words=='],
      ['**hard limit** of 40', 'limit of 40', '**hard** ==**limit** of 40=='],
      ['- item **one** &amp; \\*two\\* end', 'one & *two*', '- item ==**one** &amp; \\*two\\*== end'],
      ['> quoted **words** here', 'quoted words', '> ==quoted **words**== here'],
      ['# A **big** title', 'A big', '# ==A **big**== title'],
      ['| a **b** c | d |\n|---|---|\n| e | f |', 'a b c', '| ==a **b** c== | d |\n|---|---|\n| e | f |'],
    ];
    for (const [md, words, out] of cases) {
      const on = toggleMarked(md, quoteOf(md, words))!;
      expect(on).toBe(out);
      expect(quotableText(on)).toBe(quotableText(md));
      expect(toggleMarked(on, quoteOf(on, words))).toBeDefined();
    }
  });

  it('takes it off again and leaves the formatting as it was', () => {
    const md = 'Stop at the **hard** limit of 40';
    const on = toggleMarked(md, quoteOf(md, 'the hard limit'))!;
    expect(toggleMarked(on, quoteOf(on, 'the hard limit'))).toBe(md);
    expect(toggleMarked(on, quoteOf(on, 'hard'))).toBe(md);
    const pink = toggleMarked(md, quoteOf(md, 'the hard limit'), 'pink')!;
    expect(pink).toBe('Stop at ==pink:the **hard** limit== of 40');
    expect(toggleMarked(pink, quoteOf(pink, 'hard limit'), 'pink')).toBe(md);
  });

  it('picks the right one of repeats with formatting around', () => {
    const md = 'one **two** three, then one two three, and one *two* three';
    expect(toggleMarked(md, quoteOf(md, 'one two three', 0, 0))).toBe('==one **two** three==, then one two three, and one *two* three');
    expect(toggleMarked(md, quoteOf(md, 'one two three', 0, 1))).toBe('one **two** three, then ==one two three==, and one *two* three');
    expect(toggleMarked(md, quoteOf(md, 'one two three', 0, 2))).toBe('one **two** three, then one two three, and ==one *two* three==');
  });

  it('finds the words where they stand in the Markdown', () => {
    const md = 'Intro\n\nStop at the **hard** limit';
    const span = quoteSpan(md, quoteOf(md, 'the hard limit'))!;
    expect(md.slice(span.start, span.end)).toBe('the **hard** limit');
    const crlf = 'Intro\r\n\r\nSome *words* here';
    const crlfSpan = quoteSpan(crlf, quoteOf(crlf, 'Some words'))!;
    expect(crlf.slice(crlfSpan.start, crlfSpan.end)).toBe('Some *words');
    expect(toggleMarked(crlf, quoteOf(crlf, 'Some words'))).toBe('Intro\r\n\r\n==Some *words*== here');
  });

  it('counts emoji and entities as the text has them', () => {
    const md = 'Hi 😀 there, the **hard** limit &#128512; of 40';
    expect(toggleMarked(md, quoteOf(md, 'the hard limit'))).toBe('Hi 😀 there, ==the **hard** limit== &#128512; of 40');
    expect(toggleMarked(md, quoteOf(md, 'limit 😀 of'))).toBe('Hi 😀 there, the **hard** ==limit &#128512; of== 40');
  });

  it('refuses what would change the words a reader sees', () => {
    expect(setMarked('a= b', 0, 2, 'yellow')).toBeUndefined();
    expect(setMarked('a b', 0, 1, 'pink')).toBe('==pink:a== b');
  });

  it('anchors comment quotes on the words, marked or not', () => {
    const md = 'Stop at the **hard** limit of 40 seats.';
    const q = quoteOf(md, 'the hard limit');
    for (const now of [md, 'Stop at ==the **hard** limit== of 40 seats.', 'Stop at ==pink:the **hard** limit== of 40 seats.', '**Stop** at ==blue:the *hard* limit== of 40 seats.']) {
      expect(locateQuote([now], q)).toMatchObject({ state: 'same', text: 'the hard limit' });
      expect(quoteNow([now], q)).toEqual({ state: 'same', page: 0 });
    }
    const part = quoteOf('Stop at ==pink:the **hard** limit== of 40', 'hard limit of');
    expect(findQuote('Stop at the hard limit of 40', part)).toMatchObject({ exact: true });
  });

  it('leaves words it can’t mark as written', () => {
    const lines = 'one\ntwo';
    expect(toggleMarked(lines, quoteOf(lines, 'one two'))).toBeUndefined();
    const fenced = '```\nsome code\n```\nafter';
    expect(toggleMarked(fenced, quoteOf(fenced, 'some code'))).toBeUndefined();
    expect(toggleMarked(fenced, quoteOf(fenced, 'after'))).toBe('```\nsome code\n```\n==after==');
    expect(toggleMarked('text', { text: '', at: 0 })).toBeUndefined();
    expect(toggleMarked('text', { text: 'gone', at: 0 })).toBeUndefined();
  });
});

it('drops only complete comments and keeps quoted code literal', () => {
  expect(quotableText('One<!-- hidden --> two <!-- second -->three')).toBe('One two three');
  expect(quotableText('Still <!-- unfinished')).toBe('Still <!-- unfinished');
  expect(quotableText('`<!-- code -->`')).toBe('<!-- code -->');
});

it('keeps an oversized single line as plain text and parses the next line normally', () => {
  const line = '**Title** ' + 'item '.repeat(LIMITS.text / 5);
  expect(quotableText(line + '\n**Next**')).toBe(line + 'Next');
  expect(setMarked(line, 2, 7, 'yellow')).toBeUndefined();
});

it('keeps offsets after invalid decimal and hexadecimal entities', () => {
  const md = 'See &#1114112; &#x110000; &#xD800; &#128512; here';
  expect(quotableText(md)).toBe('See � � � 😀 here');
  const at = md.indexOf('&#128512;');
  const quote = quoteOfSource(md, at, at + 9, 0)!;
  expect(quote.text).toBe('😀');
  expect(quoteSpan(md, quote)).toEqual({ start: at, end: at + 9 });
});
