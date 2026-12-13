/** At most `max` characters, cut at a word with "…" (notice texts: never "…on 1014000" for "10140004-SET"). */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const word = cut.replace(/\s+\S*$/, '');
  return `${word.length > max / 2 ? word : cut}…`;
}
