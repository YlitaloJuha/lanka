// Links in note text: web links (http(s) only) and `@` mentions in comments.

/** The link if it's http(s), so a `javascript:` or other scheme in canvas.json is never opened or exported as a link. */
export function webUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return ['http:', 'https:'].includes(new URL(url).protocol) ? url : undefined;
  } catch {
    return undefined;
  }
}

/** `@[Name](user:<id>)` in comment text. */
export const MENTION = /@\[([^\]\n]{1,80})\]\(user:([^)\s]{1,80})\)/g;

export const mentionedIds = (text: string): string[] => [...new Set([...text.matchAll(MENTION)].map((m) => m[2]!))];
