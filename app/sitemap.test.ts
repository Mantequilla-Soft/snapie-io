import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const call = vi.fn()
const databaseCall = vi.fn()

vi.mock('@/lib/hive/hiveclient', () => ({
  default: {
    call: (...args: unknown[]) => call(...args),
    database: { call: (...args: unknown[]) => databaseCall(...args) },
  },
}))

import sitemap from './sitemap'
import { resetSitemapPostCache } from '@/lib/seo/sitemapPostCache'

const POSTS = [
  { author: 'alice', permlink: 'hello', last_update: '2026-01-02T00:00:00' },
  { author: 'bob', permlink: 'world', created: '2026-01-01T00:00:00' },
]
const asBuild = () => vi.stubEnv('NEXT_PHASE', 'phase-production-build')

const byUrl = (entries: Awaited<ReturnType<typeof sitemap>>, url: string) =>
  entries.find((e) => e.url === url)

beforeEach(() => {
  call.mockReset()
  databaseCall.mockReset()
  resetSitemapPostCache()
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('sitemap', () => {
  it('includes core static routes at build time even when Hive is down', async () => {
    asBuild()
    databaseCall.mockRejectedValue(new Error('down'))
    call.mockRejectedValue(new Error('down'))

    const entries = await sitemap()
    const urls = entries.map((e) => e.url)

    expect(urls).toContain('https://snapie.io/')
    expect(urls).toContain('https://snapie.io/blog')
    expect(urls).toContain('https://snapie.io/explore')
    expect(urls).toContain('https://snapie.io/games/snapie-blocks')
    expect(databaseCall).toHaveBeenCalled()
    expect(call).toHaveBeenCalled()
  })

  it('adds trending explore tags and recent post URLs', async () => {
    databaseCall.mockResolvedValue([{ name: 'photography' }, { name: 'hive-178315' }])
    call.mockResolvedValue(POSTS)

    const entries = await sitemap()
    const urls = entries.map((e) => e.url)

    expect(urls).toContain('https://snapie.io/explore/photography')
    expect(urls).toContain('https://snapie.io/explore/hive-178315')
    expect(urls).toContain('https://snapie.io/@alice/hello')
    expect(urls).toContain('https://snapie.io/@bob/world')
    // Hive nodes reject limit > 20; staying in range is what keeps post URLs
    // in the sitemap instead of an empty catch.
    expect(call).toHaveBeenCalledWith(
      'bridge',
      'get_ranked_posts',
      expect.objectContaining({ limit: 20 }),
    )
  })

  it('drops malformed tags and posts, and dedupes URLs', async () => {
    databaseCall.mockResolvedValue([{ name: '' }, { name: '  ' }, { name: 42 }, {}, { name: 'art' }, { name: 'art' }])
    call.mockResolvedValue([
      { author: 'alice', permlink: '' },
      { permlink: 'orphan' },
      { author: 'carol', permlink: 'dup' },
      { author: 'carol', permlink: 'dup' },
    ])

    const urls = (await sitemap()).map((e) => e.url)

    expect(urls.filter((u) => u === 'https://snapie.io/explore/art')).toHaveLength(1)
    expect(urls.filter((u) => u === 'https://snapie.io/@carol/dup')).toHaveLength(1)
    expect(urls.some((u) => u.includes('orphan') || u.endsWith('/@alice/'))).toBe(false)
    expect(urls.some((u) => u === 'https://snapie.io/explore/')).toBe(false)
  })

  it('returns only static entries at build time when Hive answers with a non-array', async () => {
    asBuild()
    databaseCall.mockResolvedValue({ error: 'nope' })
    call.mockResolvedValue(null)

    const urls = (await sitemap()).map((e) => e.url)
    expect(urls.every((u) => !u.includes('/explore/') && !u.includes('/@'))).toBe(true)
    expect(urls).toContain('https://snapie.io/')
  })

  it('reads zone-free Hive timestamps as UTC and falls back on bad dates', async () => {
    databaseCall.mockResolvedValue([])
    call.mockResolvedValue([
      { author: 'a', permlink: 'zone-free', last_update: '2026-01-02T03:04:05' },
      { author: 'a', permlink: 'offset', last_update: '2026-01-02T03:04:05+02:00' },
      { author: 'a', permlink: 'created-only', created: '2026-01-01T00:00:00' },
      { author: 'a', permlink: 'invalid', last_update: 'not-a-date' },
      { author: 'a', permlink: 'none' },
    ])

    const before = Date.now()
    const entries = await sitemap()
    const at = (p: string) => byUrl(entries, `https://snapie.io/@a/${p}`)?.lastModified as Date

    expect(at('zone-free').toISOString()).toBe('2026-01-02T03:04:05.000Z')
    expect(at('offset').toISOString()).toBe('2026-01-02T01:04:05.000Z')
    expect(at('created-only').toISOString()).toBe('2026-01-01T00:00:00.000Z')
    expect(at('invalid').getTime()).toBeGreaterThanOrEqual(before)
    expect(at('none').getTime()).toBeGreaterThanOrEqual(before)
  })

  describe('with a stalled Hive node', () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => vi.useRealTimers())

    it('times out each lookup and still returns static entries at build time', async () => {
      asBuild()
      databaseCall.mockReturnValue(new Promise(() => {}))
      call.mockReturnValue(new Promise(() => {}))

      const pending = sitemap()
      // Tags give up at 8s, the heavier posts lookup at 15s.
      await vi.advanceTimersByTimeAsync(15000)
      const urls = (await pending).map((e) => e.url)

      expect(urls).toContain('https://snapie.io/')
      expect(urls.some((u) => u.includes('/explore/') || u.includes('/@'))).toBe(false)
    })

    it('waits past 8s for a slow posts lookup', async () => {
      databaseCall.mockResolvedValue([])
      call.mockReturnValue(new Promise((resolve) => setTimeout(() => resolve(POSTS), 12000)))

      const pending = sitemap()
      await vi.advanceTimersByTimeAsync(12000)
      const urls = (await pending).map((e) => e.url)

      expect(urls).toContain('https://snapie.io/@alice/hello')
    })
  })

  describe('on an hourly rebuild after a failed posts lookup', () => {
    it('reuses the last post list Hive returned', async () => {
      databaseCall.mockResolvedValue([])
      call.mockResolvedValueOnce(POSTS)
      await sitemap()

      call.mockRejectedValueOnce(new Error('down'))
      const urls = (await sitemap()).map((e) => e.url)

      expect(urls).toContain('https://snapie.io/@alice/hello')
      expect(urls).toContain('https://snapie.io/@bob/world')
    })

    it('replaces the remembered list once Hive answers again', async () => {
      databaseCall.mockResolvedValue([])
      call.mockResolvedValueOnce(POSTS)
      await sitemap()

      call.mockResolvedValueOnce([{ author: 'carol', permlink: 'new' }])
      const urls = (await sitemap()).map((e) => e.url)

      expect(urls).toContain('https://snapie.io/@carol/new')
      expect(urls).not.toContain('https://snapie.io/@alice/hello')
    })

    it('throws when there is nothing to reuse, so Next keeps its cached copy', async () => {
      databaseCall.mockResolvedValue([{ name: 'art' }])
      call.mockRejectedValue(new Error('down'))

      await expect(sitemap()).rejects.toThrow(/no post URLs/)
    })

    it('throws on an empty post list too, not only on errors', async () => {
      databaseCall.mockResolvedValue([])
      call.mockResolvedValue([])

      await expect(sitemap()).rejects.toThrow(/no post URLs/)
    })
  })
})
