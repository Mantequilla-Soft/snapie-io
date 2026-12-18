// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import markdownRenderer from '@/lib/utils/MarkdownRenderer';
import { bodyToSegments } from './bodySegments';

const segments = (body: string) => bodyToSegments(body, (part) => markdownRenderer(part));

describe('bodyToSegments', () => {
  it.each([
    ['speak-video', 'https://3speak.tv/watch?v=alice/hidden'],
    ['youtube', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
  ])('keeps a %s embed inside its spoiler', (type, url) => {
    const result = segments(`before\n\n>! [Secret] text\n>\n> ${url}\n\nafter`);
    expect(result.map((s) => s.type)).toEqual(['html', 'spoiler', 'html']);
    const spoiler = result[1];
    if (spoiler.type !== 'spoiler') throw new Error('expected a spoiler');
    expect(spoiler.title).toBe('Secret');
    expect(spoiler.segments.map((s) => s.type)).toContain(type);
  });

  it('keeps an X embed inside its spoiler, in either form the renderer gives it', () => {
    for (const gap of ['', '>\n']) {
      const result = segments(`>! [Secret] text\n${gap}> https://x.com/alice/status/1234567890\n\nafter`);
      expect(result.map((s) => s.type)).toEqual(['spoiler', 'html']);
      expect(JSON.stringify(result[0])).toContain('1234567890');
      expect(JSON.stringify(result[1])).not.toContain('1234567890');
    }
  });

  it('still extracts embeds outside spoilers', () => {
    expect(segments('hi\n\nhttps://3speak.tv/watch?v=alice/open').map((s) => s.type)).toContain('speak-video');
  });
});
