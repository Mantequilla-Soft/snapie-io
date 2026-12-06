import { describe, expect, it } from 'vitest';
import { blogCardImageUrls, firstBlogCardImage, parseBlogMetadata, shouldKeepBlogSeed } from './cardImages';

describe('shouldKeepBlogSeed', () => {
  it('keeps the logged-out default feed', () => {
    expect(shouldKeepBlogSeed({
      seedCount: 20,
      feedSource: 'snapie',
      query: 'created',
      activeSearchTerm: '',
    })).toBe(true);
  });

  it('drops the seed for a search, another tab, or an empty page', () => {
    expect(shouldKeepBlogSeed({
      seedCount: 20,
      feedSource: 'snapie',
      query: 'created',
      activeSearchTerm: 'hive',
    })).toBe(false);
    expect(shouldKeepBlogSeed({
      seedCount: 20,
      feedSource: 'trending',
      query: 'created',
      activeSearchTerm: '  ',
    })).toBe(false);
    expect(shouldKeepBlogSeed({
      seedCount: 0,
      feedSource: 'snapie',
      query: 'created',
      activeSearchTerm: '',
    })).toBe(false);
  });
});

describe('blogCardImageUrls', () => {
  it('prefers a markdown image over json_metadata', () => {
    expect(blogCardImageUrls(
      'hello ![alt](https://images.hive.blog/a.jpg)',
      { image: ['https://images.hive.blog/meta.jpg'] },
    )).toEqual(['https://images.hive.blog/a.jpg']);
  });

  it('uses json_metadata.image when the body has no image', () => {
    expect(blogCardImageUrls('just text', parseBlogMetadata('{"image":["https://images.hive.blog/meta.jpg"]}'))).toEqual([
      'https://images.hive.blog/meta.jpg',
    ]);
  });

  it('skips a text card and returns the first photo', () => {
    expect(firstBlogCardImage([
      { body: 'no photo here' },
      { body: '![a](https://images.hive.blog/a.jpg)' },
    ])).toBe('https://images.hive.blog/a.jpg');
  });

  it('returns nothing for a bad metadata string', () => {
    expect(parseBlogMetadata('not-json')).toEqual({});
    expect(blogCardImageUrls('', parseBlogMetadata(null))).toEqual([]);
  });
});
