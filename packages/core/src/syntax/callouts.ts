// Callout kinds (`> [!type] title`): Weave's kinds and their aliases, and each one's label.

export const CALLOUT_KINDS = ['note', 'tip', 'important', 'warning', 'caution', 'info', 'success', 'question', 'example', 'quote'] as const;
export type CalloutKind = (typeof CALLOUT_KINDS)[number];

const ALIASES: Record<string, CalloutKind> = {
  note: 'note',
  tip: 'tip',
  hint: 'tip',
  important: 'important',
  warning: 'warning',
  attention: 'warning',
  caution: 'caution',
  danger: 'caution',
  error: 'caution',
  bug: 'caution',
  failure: 'caution',
  fail: 'caution',
  info: 'info',
  todo: 'info',
  success: 'success',
  check: 'success',
  done: 'success',
  question: 'question',
  help: 'question',
  faq: 'question',
  example: 'example',
  quote: 'quote',
  cite: 'quote',
};

export const CALLOUT_LABELS: Record<CalloutKind, string> = {
  note: 'Note',
  tip: 'Tip',
  important: 'Important',
  warning: 'Warning',
  caution: 'Caution',
  info: 'Info',
  success: 'Success',
  question: 'Question',
  example: 'Example',
  quote: 'Quote',
};

/** Unknown aliases fall back to note. */
export const calloutKind = (raw: string): CalloutKind => ALIASES[raw.toLowerCase()] ?? 'note';

/** A callout's first line: its kind as written, then its title. */
export const CALLOUT_HEAD = /^\[!([A-Za-z]+)\][ \t]*[+-]?[ \t]*/;
