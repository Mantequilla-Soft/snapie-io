import type { Discussion } from '@hiveio/dhive';
import BlogPage from '@/components/blog/BlogPage';
import { loadBlogInitialPosts } from '@/lib/hive/blogInitialPosts';

// The logged-out first page is shared. Logged-in mutes and For You still
// load on the client.
export const revalidate = 30;

type BlogSearch = { q?: string | string[] };

function searchQuery(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  return (raw || '').trim();
}

export default async function Page({
  searchParams,
}: {
  searchParams?: Promise<BlogSearch>;
}) {
  const resolved = searchParams ? await searchParams : {};
  const query = searchQuery(resolved.q);
  // A search paints its own results. The default feed would flash first.
  const feed = query
    ? { posts: [] as Discussion[], hasMore: false, cursor: null }
    : await loadBlogInitialPosts(process.env.NEXT_PUBLIC_HIVE_SEARCH_TAG || '');
  // The hero image's own priority flag emits a srcset preload for the width
  // the viewport actually needs. A second fixed 640px preload made phones
  // download that file as well.
  return (
    <BlogPage
      initialPosts={feed.posts}
      initialCursor={feed.cursor}
      initialHasMore={feed.hasMore}
    />
  );
}
