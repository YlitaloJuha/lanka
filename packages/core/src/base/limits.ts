// Input limits shared by the server's request schemas, the MCP tools and the web app's inputs.

export const LIMITS = {
  /** Comments, agent chat messages, asks and replies. */
  text: 8000,
  /** Canvas and note titles. */
  title: 200,
  /** Node, thread and other ids. */
  id: 80,
  /** The words a comment quotes from its note; a longer selection ends at a word's edge within it. */
  quote: 2000,
  /** A team template's line in New canvas. */
  description: 300,
  /** A host's address in Settings → Accounts. */
  address: 300,
  email: 254,
  password: 256,
  /** A canvas or comment file that syncs through a host (the host's default cap too). */
  fileBytes: 100_000_000,
} as const;

/** Pictures and PDFs on comments (pictures in asks too): how many, how big, how they are kept. Counts take both. */
export const PICTURES = {
  perMessage: 4,
  perThread: 12,
  /** Upload size before cleaning. */
  bytes: 10_000_000,
  /** A PDF's size: kept as sent. */
  pdfBytes: 20_000_000,
  /** A PDF's text an agent gets in one call (`read_comment_files`), from a page on. */
  pdfChars: 60_000,
  /** Long edge after cleaning: Claude's high-resolution tier (it would shrink larger ones). */
  longEdge: 2576,
  /** A description for screen readers and the agent. */
  alt: 200,
  /** What `read_ask_pictures` returns in one call (Claude Code's 25,000-token cap for a tool result). */
  perCall: 4,
} as const;

/** How many canvases one `GET /api/canvas-outlines` answers for. */
export const OUTLINES_MAX = 40;
