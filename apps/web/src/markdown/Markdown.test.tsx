import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { calloutKind } from './callouts.ts';
import { MarkdownActionsContext } from './actions.ts';
import { Markdown } from './Markdown.tsx';

const html = (md: string) => renderToStaticMarkup(<Markdown source={md} />);

describe('callouts', () => {
  it('renders a callout with title and body', () => {
    const out = html('> [!warning] Heads up\n> line one\n> line two');
    expect(out).toContain('<aside class="callout callout-warning" data-kind="warning">');
    expect(out).toContain('<div class="callout-title">Heads up</div>');
    expect(out).toMatch(/<div class="callout-body">\s*<p>line one<br\/>\s*line two<\/p>\s*<\/div>/);
  });

  it('defaults the title to the kind label', () => {
    expect(html('> [!tip]\n> body')).toContain('<div class="callout-title is-label">Tip</div>');
  });

  it('folds aliases and drops the fold marker', () => {
    expect(calloutKind('danger')).toBe('caution');
    expect(calloutKind('hint')).toBe('tip');
    expect(calloutKind('unknown')).toBe('note');
    expect(html('> [!faq]- Why?')).toContain('callout-question');
    expect(html('> [!faq]- Why?')).toContain('<div class="callout-title">Why?</div>');
  });

  it('keeps inline markup in the title and nested blocks in the body', () => {
    const out = html('> [!note] **Bold** title\n>\n> - a\n> - b');
    expect(out).toContain('<div class="callout-title"><strong>Bold</strong> title</div>');
    expect(out).toContain('<ul>');
  });

  it('leaves plain blockquotes alone', () => {
    const out = html('> just a quote');
    expect(out).toContain('<blockquote>');
    expect(out).not.toContain('callout');
  });
});

describe('markdown', () => {
  it('renders GFM: tables, strikethrough, task boxes, autolinks', () => {
    const out = html('| a | b |\n|---|:-:|\n| 1 | 2 |\n\n~~gone~~\n\n- [x] done\n- [ ] todo\n\nsee https://example.com');
    expect(out).toContain('<table>');
    expect(out).toContain('<del>gone</del>');
    expect(out).toContain('type="checkbox" disabled="" checked=""');
    expect(out).toContain('<a href="https://example.com" target="_blank" rel="noopener noreferrer">');
  });

  it('keeps single newlines as line breaks', () => {
    expect(html('one\ntwo')).toMatch(/<p>one<br\/>\s*two<\/p>/);
  });

  it('treats indented text as text, not code', () => {
    expect(html('    let a = 1')).toContain('<p>let a = 1</p>');
  });

  it('still renders fenced code', () => {
    expect(html('```js\nlet a = 1\n```')).toContain('<code class="language-js">let a = 1\n</code>');
  });

  it('sends mermaid fences to the diagram block', () => {
    const out = html('```mermaid\ngraph LR\nA-->B\n```');
    expect(out).toContain('class="mermaid mermaid-loading"');
    expect(out).not.toContain('<pre>');
  });

  it('does not render raw HTML', () => {
    const out = html('<script>alert(1)</script>\n\n<b>x</b>');
    expect(out).not.toContain('<script>');
    expect(out).not.toContain('<b>');
  });

  it('resolves reference links', () => {
    expect(html('[site][1]\n\n[1]: https://example.org')).toContain('href="https://example.org"');
  });
});

describe('images', () => {
  const withAssets = (md: string) =>
    renderToStaticMarkup(
      <MarkdownActionsContext.Provider value={{ openNode() {}, assetUrl: (p) => `/api/canvases/C1/raw/${p}` }}>
        <Markdown source={md} />
      </MarkdownActionsContext.Provider>,
    );

  it('points relative image paths into the canvas folder', () => {
    expect(withAssets('![p](files/a.png)')).toContain('src="/api/canvases/C1/raw/files/a.png"');
    expect(withAssets('![p](./files/a.png)')).toContain('src="/api/canvases/C1/raw/files/a.png"');
  });

  it('fetches other sites’ pictures through Lanka, leaves its own paths alone and drops unsafe schemes', () => {
    expect(withAssets('![p](https://x.org/a.png)')).toContain('src="/api/image?u=https%3A%2F%2Fx.org%2Fa.png"');
    expect(html('![p](http://x.org/a.png)')).toContain('src="/api/image?u=http%3A%2F%2Fx.org%2Fa.png"');
    expect(withAssets('![p](/abs.png)')).toContain('src="/abs.png"');
    expect(withAssets('![p](javascript:alert(1))')).not.toContain('javascript:');
  });
});
