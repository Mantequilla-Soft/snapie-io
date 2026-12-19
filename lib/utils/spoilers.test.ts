// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import markdownRenderer from './MarkdownRenderer';
import { insertSpoilerBlock } from './spoilers';
import { extractHangoutUrls, extractHivePostUrls, separateContent, snapTextForMarkdown } from './snapUtils';

function render(markdown: string) {
  const root = document.createElement('div');
  root.innerHTML = markdownRenderer(markdown);
  return root;
}

describe('spoiler rendering', () => {
  it('collapses a multi-line block and leaves the text around it outside', () => {
    const root = render('before\n\n>! [My title]\n> line **one**\n>\n> line two\n\nafter');
    const details = root.querySelectorAll('details');
    expect(details).toHaveLength(1);
    expect(details[0].open).toBe(false);
    expect(details[0].querySelector('summary')!.textContent).toBe('My title');
    expect(details[0].querySelector('strong')!.textContent).toBe('one');
    expect(details[0].textContent).toContain('line two');
    expect(details[0].textContent).not.toContain('before');
    expect(details[0].textContent).not.toContain('after');
    expect(root.textContent).toContain('after');
  });

  it('renders the one-line form and back-to-back spoilers', () => {
    const root = render('>! [A] one\n>! [B] two');
    const details = Array.from(root.querySelectorAll('details'));
    expect(details.map((d) => d.querySelector('summary')!.textContent)).toEqual(['A', 'B']);
    expect(details[0].textContent).not.toContain('two');
  });

  it('keeps a title as text and still sanitizes the content', () => {
    const root = render('>! [<img src=x onerror=alert(1)>] <img src=x onerror=alert(1)>');
    expect(root.querySelector('summary img')).toBeNull();
    expect(root.querySelector('summary')!.textContent).toContain('<img');
    expect(root.querySelector('[onerror]')).toBeNull();
  });

  it('leaves quotes and fenced code alone', () => {
    expect(render('> just a quote').querySelector('details')).toBeNull();
    expect(render('```\n>! [A] b\n```').querySelector('details')).toBeNull();
  });

  it('does not lift media out of a spoiler', () => {
    const body = '>! [Ending]\n> ![x](https://images.hive.blog/x.jpg)\n\n![y](https://images.hive.blog/y.jpg)';
    const { text, media } = separateContent(body);
    expect(text).toContain('x.jpg');
    expect(media).not.toContain('x.jpg');
    expect(media).toContain('y.jpg');
  });
});

describe('spoiler boundaries', () => {
  const titles = (markdown: string) =>
    Array.from(render(markdown).querySelectorAll('summary')).map((el) => el.textContent);

  it('sees a code fence on the line that ends a spoiler', () => {
    expect(titles('>! [A] hidden\n```\n>! [B] literal\n```')).toEqual(['A']);
  });

  it('does not close a code fence on a line with an info string', () => {
    expect(titles('```\n```text\n>! [A] literal\n```')).toEqual([]);
  });

  it('finds a spoiler after a closed fence and after inline triple backticks', () => {
    expect(titles('```\ncode\n```\n>! [A] x')).toEqual(['A']);
    expect(titles('```inline```\n\n>! [A] x')).toEqual(['A']);
  });

  it('keeps a quote outside when the media line between them is lifted out', () => {
    const { text, media } = separateContent('>! [A] hidden\n![x](https://example.org/a.jpg)\n> outside quote');
    expect(media).toContain('a.jpg');
    const root = render(text);
    expect(root.querySelector('details')!.textContent).not.toContain('outside quote');
    expect(root.textContent).toContain('outside quote');
  });

  it('resolves reference links defined in another piece', () => {
    const root = render('[guide][g]\n\n>! [Secret] hidden\n\n[g]: https://example.org/guide');
    expect(root.querySelector('a')!.getAttribute('href')).toBe('https://example.org/guide');
    expect(root.querySelector('a')!.textContent).toBe('guide');
  });
});

describe('preview cards and spoilers', () => {
  const POST = 'https://peakd.com/@alice/hidden';
  const ROOM = 'https://hangout.3speak.tv/room/secret-room';

  it('makes no card for links in a spoiler and keeps them in its text', () => {
    const body = `>! [Secret] ${POST}\n> ${ROOM}`;
    expect(extractHivePostUrls(body)).toEqual([]);
    expect(extractHangoutUrls(body)).toEqual([]);
    expect(snapTextForMarkdown(body)).toBe(body);
  });

  it('still lifts the same link out of the open text only', () => {
    const body = `>! [Secret] ${POST}\n\nsee ${POST}`;
    expect(extractHivePostUrls(body)).toHaveLength(1);
    expect(snapTextForMarkdown(body)).toBe(`>! [Secret] ${POST}\n\nsee`);
  });
});

describe('insertSpoilerBlock', () => {
  it('selects the placeholder when nothing was selected', () => {
    const r = insertSpoilerBlock('hello', { start: 5, end: 5 });
    expect(r.text).toBe('hello\n>! [Spoiler] Hidden text');
    expect(r.text.slice(r.selectionStart, r.selectionEnd)).toBe('Hidden text');
  });

  it('hides every selected line and nothing after it', () => {
    const r = insertSpoilerBlock('a\nb\nc', { start: 0, end: 3 });
    expect(r.text).toBe('>! [Spoiler] a\n> b\n\nc');
    const details = render(r.text).querySelector('details')!;
    expect(details.textContent).toContain('b');
    expect(details.textContent).not.toContain('c');
  });
});
