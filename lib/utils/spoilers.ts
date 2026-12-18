/**
 * Hive spoiler blocks, in the form PeakD writes them:
 *
 *   >! [Title] hidden text
 *   > more hidden text
 *
 * A block runs until the first line that does not start with `>`.
 */
const SPOILER_OPEN = /^ {0,3}>!\s*\[([^\]]+)\]\s*(.*)$/;
const QUOTE_LINE = /^ {0,3}> ?(.*)$/;
// Backtick fences may not have another backtick after them (that is inline code).
const FENCE_OPEN = /^ {0,3}(`{3,}(?!.*`)|~{3,})/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})\s*$/;

/** Marks which lines belong to a spoiler, so callers can walk a body line by line. */
export function spoilerLineMask(lines: string[]): boolean[] {
  let inSpoiler = false;
  let fence: string | null = null;
  return lines.map((line) => {
    if (fence !== null) {
      if (line.match(FENCE_CLOSE)?.[1].startsWith(fence)) fence = null;
      return false;
    }
    inSpoiler = SPOILER_OPEN.test(line) || (inSpoiler && QUOTE_LINE.test(line));
    if (!inSpoiler) fence = line.match(FENCE_OPEN)?.[1] ?? null;
    return inSpoiler;
  });
}

/** The body with spoiler lines blanked, for anything that shows content in the open. */
export function withoutSpoilers(markdown: string): string {
  if (!markdown.includes('>!')) return markdown;
  const lines = markdown.split('\n');
  const mask = spoilerLineMask(lines);
  return lines.map((line, i) => (mask[i] ? '' : line)).join('\n');
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface SpoilerPiece {
  /** Null for the ordinary text around spoilers. */
  title: string | null;
  markdown: string;
}

const LINK_DEFINITION = /^ {0,3}\[([^\]]+)\]:\s*\S.*$/;

/** Splits a body into spoilers and the text around them, in order. Link
 *  definitions are copied to the pieces that use them, since each piece is
 *  rendered on its own. */
export function splitSpoilers(markdown: string): SpoilerPiece[] {
  if (!markdown.includes('>!')) return [{ title: null, markdown }];
  const lines = markdown.split(/\r?\n/);
  const mask = spoilerLineMask(lines);
  const pieces: { title: string | null; lines: string[] }[] = [{ title: null, lines: [] }];

  lines.forEach((line, i) => {
    const current = pieces[pieces.length - 1];
    const start = mask[i] ? line.match(SPOILER_OPEN) : null;
    if (start) pieces.push({ title: start[1].trim(), lines: [start[2]] });
    else if (mask[i]) current.lines.push(line.match(QUOTE_LINE)?.[1] ?? line);
    else if (current.title !== null) pieces.push({ title: null, lines: [line] });
    else current.lines.push(line);
  });
  if (pieces.length === 1) return [{ title: null, markdown }];

  const definitions = new Map<string, { line: string; piece: number }>();
  pieces.forEach((piece, index) => {
    for (const line of piece.lines) {
      const label = line.match(LINK_DEFINITION)?.[1].toLowerCase();
      if (label && !definitions.has(label)) definitions.set(label, { line, piece: index });
    }
  });

  return pieces.map(({ title, lines: own }, index) => {
    const body = own.join('\n');
    const lower = body.toLowerCase();
    const needed = Array.from(definitions)
      .filter(([label, def]) => def.piece !== index && lower.includes(`[${label}]`))
      .map(([, def]) => def.line);
    return { title, markdown: needed.length ? `${body}\n\n${needed.join('\n')}` : body };
  });
}

/**
 * Renders markdown with its spoiler blocks as collapsed <details> elements.
 * `render` must return sanitized HTML. Each piece is rendered on its own: the
 * Hive renderer drops a </details> written into the markdown, which would pull
 * everything after the spoiler into it. Titles are escaped, never rendered.
 */
export function renderWithSpoilers(markdown: string, render: (markdown: string) => string): string {
  const pieces = splitSpoilers(markdown);
  if (pieces.length === 1) return render(markdown);
  return pieces
    .map(({ title, markdown: body }) => {
      if (title === null) return body.trim() ? render(body) : '';
      const html = body.trim() ? renderWithSpoilers(body, render) : '';
      return `<details class="md-spoiler"><summary>${escapeHtml(title)}</summary>${html}</details>`;
    })
    .join('');
}

const TITLE = 'Spoiler';
const PLACEHOLDER = 'Hidden text';

/**
 * Wraps the selection in a spoiler on lines of its own. `selectionStart/End`
 * cover the placeholder when nothing was selected, so typing replaces it.
 */
export function insertSpoilerBlock(
  text: string,
  selection: { start: number; end: number },
): { text: string; selectionStart: number; selectionEnd: number } {
  const before = text.slice(0, selection.start);
  const after = text.slice(selection.end);
  const selected = text.slice(selection.start, selection.end).trim();
  const lead = before && !before.endsWith('\n') ? '\n' : '';
  // A blank line ends the block; otherwise markdown would read on into it.
  const tail = !after ? '' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
  const head = `${before}${lead}>! [${TITLE}] `;
  const content = (selected || PLACEHOLDER).split('\n').join('\n> ');
  const contentEnd = head.length + content.length;
  return {
    text: head + content + tail + after,
    selectionStart: selected ? contentEnd : head.length,
    selectionEnd: contentEnd,
  };
}
