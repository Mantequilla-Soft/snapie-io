import { describe, expect, it } from 'vitest';
import { blogCardImageUrls, blogEffectiveSource, blogFeedKey, nextBlogViewerEpoch, firstBlogCardImage, parseBlogMetadata, shouldKeepBlogSeed } from './cardImages';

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

describe('blogFeedKey', () => {
  it('treats For You with no interests as the Snapie feed', () => {
    expect(blogFeedKey({ feedSource: 'foryou', interestTags: [] })).toBe('snapie');
    expect(blogFeedKey({ feedSource: 'snapie', interestTags: [] })).toBe('snapie');
    expect(blogEffectiveSource('foryou', [])).toBe('snapie');
  });

  it('keys a warm For You by its interest tags only', () => {
    expect(blogFeedKey({ feedSource: 'foryou', interestTags: ['travel', 'food'], viewer: 'a' }))
      .toBe(blogFeedKey({ feedSource: 'foryou', interestTags: ['travel', 'food'], viewer: 'b' }));
    expect(blogFeedKey({ feedSource: 'foryou', interestTags: ['travel'] }))
      .not.toBe(blogFeedKey({ feedSource: 'foryou', interestTags: ['food'] }));
  });

  it('ignores the viewer and interests outside Following and warm For You', () => {
    expect(blogFeedKey({ feedSource: 'snapie', interestTags: ['travel'], viewer: 'meno' })).toBe('snapie');
    expect(blogFeedKey({ feedSource: 'trending', interestTags: [], viewer: 'meno' })).toBe('trending');
  });

  it('keys Following by viewer', () => {
    expect(blogFeedKey({ feedSource: 'following', interestTags: [], viewer: 'meno' })).toBe('following:meno');
    expect(blogFeedKey({ feedSource: 'following', interestTags: [] })).toBe('following:');
  });
});

describe('nextBlogViewerEpoch', () => {
  const start = { viewer: null, epoch: 0 };

  it('does not bump when auth first resolves', () => {
    expect(nextBlogViewerEpoch(start, 'meno')).toEqual({ viewer: 'meno', epoch: 0 });
    expect(nextBlogViewerEpoch(start, undefined)).toBe(start);
  });

  it('bumps on logout and on an account switch', () => {
    const meno = { viewer: 'meno', epoch: 0 };
    expect(nextBlogViewerEpoch(meno, null)).toEqual({ viewer: null, epoch: 1 });
    expect(nextBlogViewerEpoch(meno, 'other')).toEqual({ viewer: 'other', epoch: 1 });
  });

  it('keeps the same object when nothing changed', () => {
    const meno = { viewer: 'meno', epoch: 2 };
    expect(nextBlogViewerEpoch(meno, 'meno')).toBe(meno);
  });
});
