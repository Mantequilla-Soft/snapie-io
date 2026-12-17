// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import type { Discussion } from '@hiveio/dhive';
// Imported up front (vi.mock calls are hoisted above it), not per test: the
// first load of the page and Chakra is slow under a full parallel run and
// would otherwise count against one test's 5 s timeout.
import Blog from './BlogPage';

// The blog list must not throw away the server's first page when auth and
// settings resolve after mount — that wipe-and-refetch is what made the
// default "For You" tab load slowly for every logged-in viewer.

const auth = { username: null as string | null };
const settingsState = { interestTags: [] as string[] };

vi.mock('@/hooks/useCurrentUser', () => ({ useCurrentUser: () => ({ username: auth.username }) }));
vi.mock('@/contexts/UserContext', () => ({ useHiveUser: () => ({ hiveUser: auth.username ? { name: auth.username } : null }) }));
vi.mock('@/hooks/useUserSettings', () => ({ useUserSettings: () => ({ settings: settingsState }) }));
vi.mock('@/hooks/usePersonalMuteFilter', () => ({ usePersonalMuteFilter: () => ({ mutedSet: new Set<string>() }) }));
vi.mock('@/hooks/useContentFilter', () => ({ useContentFilter: () => ({ key: '' }) }));
vi.mock('@/lib/contentFilter/store', () => ({ contentFilterStore: { getState: () => ({ filter: () => false }) } }));
vi.mock('@/lib/discovery/config', () => ({ isDiscoveryEnabledFor: (u: string | null | undefined) => !!u }));
vi.mock('next/navigation', () => ({
    useRouter: () => ({ replace: vi.fn() }),
    usePathname: () => '/blog',
    useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', () => ({ default: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));
vi.mock('@/components/blog/TopBar', () => ({
    default: ({ feedSource }: { feedSource: string }) => <div data-testid="tab">{feedSource}</div>,
}));
vi.mock('@/components/blog/PostInfiniteScroll', () => ({
    default: ({ allPosts }: { allPosts: Discussion[] }) => (
        <ul>{allPosts.map(p => <li key={p.permlink}>{p.permlink}</li>)}</ul>
    ),
}));

const findPosts = vi.fn(async () => [] as Discussion[]);
vi.mock('@/lib/hive/client-functions', () => ({
    findPosts: (...args: unknown[]) => findPosts(...(args as [])),
    findFeedPosts: vi.fn(async () => []),
    searchPosts: vi.fn(async () => []),
}));

const seed = [
    { author: 'alice', permlink: 'seed-1', parent_author: '' },
    { author: 'bob', permlink: 'seed-2', parent_author: '' },
] as unknown as Discussion[];

const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify({ items: [], hasMore: false })));

beforeEach(() => {
    auth.username = null;
    settingsState.interestTags = [];
    findPosts.mockClear();
    fetchMock.mockClear();
    vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

async function renderBlog() {
    const utils = render(<Blog initialPosts={seed} initialCursor={{ author: 'bob', permlink: 'seed-2' }} initialHasMore />);
    return { ...utils, Blog };
}

describe('Blog page first load', () => {
    it('keeps the server page when a viewer with no interests lands on For You', async () => {
        const { rerender, Blog } = await renderBlog();
        // Auth resolves after mount, as it does in the app.
        auth.username = 'meno';
        await act(async () => {
            rerender(<Blog initialPosts={seed} initialCursor={{ author: 'bob', permlink: 'seed-2' }} initialHasMore />);
        });
        expect(screen.getByTestId('tab').textContent).toBe('foryou');
        expect(screen.getAllByRole('listitem').map(li => li.textContent)).toEqual(['seed-1', 'seed-2']);
        expect(findPosts).not.toHaveBeenCalled();
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('keeps the server page for a logged-out viewer', async () => {
        await renderBlog();
        expect(screen.getAllByRole('listitem')).toHaveLength(2);
        expect(findPosts).not.toHaveBeenCalled();
    });

    it('loads the interest pool once when the viewer has interests', async () => {
        settingsState.interestTags = ['travel'];
        const { rerender, Blog } = await renderBlog();
        auth.username = 'meno';
        await act(async () => {
            rerender(<Blog initialPosts={seed} initialCursor={{ author: 'bob', permlink: 'seed-2' }} initialHasMore />);
        });
        const forYouCalls = fetchMock.mock.calls.filter(([url]) => String(url).includes('/api/discovery/blog-foryou'));
        expect(forYouCalls).toHaveLength(1);
        expect(findPosts).not.toHaveBeenCalled();
    });

    it('reloads when the viewer logs out, back on the Snapie tab', async () => {
        const { rerender, Blog } = await renderBlog();
        auth.username = 'meno';
        await act(async () => {
            rerender(<Blog initialPosts={seed} initialCursor={{ author: 'bob', permlink: 'seed-2' }} initialHasMore />);
        });
        expect(findPosts).not.toHaveBeenCalled();
        auth.username = null;
        await act(async () => {
            rerender(<Blog initialPosts={seed} initialCursor={{ author: 'bob', permlink: 'seed-2' }} initialHasMore />);
        });
        expect(screen.getByTestId('tab').textContent).toBe('snapie');
        expect(findPosts).toHaveBeenCalled();
    });

    it('reloads when the viewer switches account', async () => {
        settingsState.interestTags = ['travel'];
        const { rerender, Blog } = await renderBlog();
        auth.username = 'meno';
        await act(async () => {
            rerender(<Blog initialPosts={seed} initialCursor={{ author: 'bob', permlink: 'seed-2' }} initialHasMore />);
        });
        auth.username = 'other';
        await act(async () => {
            rerender(<Blog initialPosts={seed} initialCursor={{ author: 'bob', permlink: 'seed-2' }} initialHasMore />);
        });
        const forYouCalls = fetchMock.mock.calls.map(([url]) => String(url)).filter(url => url.includes('/api/discovery/blog-foryou'));
        expect(forYouCalls).toHaveLength(2);
        expect(forYouCalls[1]).toContain('username=other');
    });
});
