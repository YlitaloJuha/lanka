import type { Extension } from 'micromark-util-types';
import type { Processor } from 'unified';

/** Weave rule: indented text stays text, never an indented code block. */
export function remarkNoIndentedCode(this: Processor) {
  const data = this.data() as { micromarkExtensions?: Extension[] };
  (data.micromarkExtensions ??= []).push({ disable: { null: ['codeIndented'] } });
}
