import { describe, expect, it } from 'vitest';
import nextConfig from './next.config.mjs';

// deviceSizes was capped at 1280 to stop feed photos asking the optimizer
// for w=1920. Feed photos no longer use it, so the cap only held back other
// next/image callers (see the comment in next.config.mjs).
describe('next.config images', () => {
  it('does not cap the optimizer widths below the Next defaults', () => {
    const images = (nextConfig as { images?: { deviceSizes?: number[] } }).images;
    const sizes = images?.deviceSizes;
    // Unset means the Next default (640 … 3840). If it is ever set, it must reach 1920.
    if (sizes) expect(Math.max(...sizes)).toBeGreaterThanOrEqual(1920);
    else expect(sizes).toBeUndefined();
  });
});
