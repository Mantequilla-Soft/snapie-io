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
const CODE_FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** Marks which lines belong to a spoiler, so callers can walk a body line by line. */
export function spoilerLineMask(lines: string[]): boolean[] {
  let inSpoiler = false;
  let fence: string | null = null;
  return lines.map((line) => {
    if (!inSpoiler) {
      const marker = line.match(CODE_FENCE)?.[1];
      if (marker && (fence === null || marker.startsWith(fence))) {
        fence = fence === null ? marker : null;
        return false;
      }
      if (fence !== null) return false;
    }
    inSpoiler = SPOILER_OPEN.test(line) || (inSpoiler && QUOTE_LINE.test(line));
    return inSpoiler;
  });
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Renders markdown with its spoiler blocks as collapsed <details> elements.
 * `render` must return sanitized HTML. Each piece is rendered on its own: the
 * Hive renderer drops a </details> written into the markdown, which would pull
 * everything after the spoiler into it. Titles are escaped, never rendered.
 */
export function renderWithSpoilers(markdown: string, render: (markdown: string) => string): string {
  if (!markdown.includes('>!')) return render(markdown);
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
  if (pieces.length === 1) return render(markdown);

  return pieces
    .map(({ title, lines: own }) => {
      const body = own.join('\n');
      const html = body.trim() ? render(body) : '';
      if (title === null) return html;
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
