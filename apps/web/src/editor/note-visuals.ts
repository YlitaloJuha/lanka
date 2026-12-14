import { markdown, markdownLanguage } from '@codemirror/lang-markdown';

const parser = markdown({ base: markdownLanguage, extensions: [{ remove: ['IndentedCode'] }] }).language.parser;

/** An explicit, standalone first image. The prefix lives in the alt text so the file still works in other readers. */
export function leadingImage(line: string) {
  if (!line.startsWith('![')) return;
  const image = parser.parse(line).topNode.firstChild?.firstChild;
  if (image?.name !== 'Image' || image.to !== line.trimEnd().length) return;
  const url = image.getChild('URL');
  const end = image.getChildren('LinkMark')[1];
  if (!url || !end) return;
  const alt = line.slice(2, end.from);
  const marker = /^cover:\s*/i.exec(alt)?.[0] ?? '';
  return { url: line.slice(url.from, url.to), alt: alt.slice(marker.length), marker };
}

/** Count actual task markers across a note's pages, skipping examples and quoted checklists. */
export function checklist(pages: string[]) {
  let total = 0;
  let done = 0;
  for (const page of pages) {
    if (!/\[[ xX]\]/.test(page)) continue;
    parser.parse(page).iterate({
      enter({ name, from }) {
        if (name === 'Blockquote' || name === 'FencedCode' || name === 'CodeBlock') return false;
        if (name !== 'TaskMarker') return;
        total++;
        if (page[from + 1]?.toLowerCase() === 'x') done++;
      },
    });
  }
  return { done, total };
}
