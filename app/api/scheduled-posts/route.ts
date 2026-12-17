import { NextResponse } from 'next/server';
import { withChatAuth } from '@/lib/chat/auth';
import { createScheduledPost, listScheduledPosts } from '@/lib/scheduledPosts/service';

export const dynamic = 'force-dynamic';

export const GET = withChatAuth(async (_req, { username }) => {
  return NextResponse.json({ posts: await listScheduledPosts(username) });
});

export const POST = withChatAuth(async (req, { username }) => {
  let body: { operations?: unknown; publishAt?: unknown };
  try {
    body = await req.json();
  } catch {
    console.warn('[scheduled-posts] POST rejected: invalid_json', { username });
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    console.warn('[scheduled-posts] POST rejected: invalid_body', { username });
    return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
  }
  const result = await createScheduledPost(username, body);
  if (result.status !== 'scheduled') {
    const ops = Array.isArray(body.operations) ? (body.operations as unknown[][]) : [];
    const c = (ops[0]?.[1] ?? {}) as Record<string, unknown>;
    console.warn('[scheduled-posts] POST rejected:', {
      username,
      status: result.status,
      error: result.status === 'invalid' ? result.error : undefined,
      publishAt: body.publishAt,
      opCount: ops.length,
      opNames: ops.map(o => o?.[0]),
      author: c.author,
      parent_author: c.parent_author,
      parent_permlink: c.parent_permlink,
      permlink: c.permlink,
      jsonMetadataType: typeof c.json_metadata,
    });
  }
  switch (result.status) {
    case 'scheduled':
      return NextResponse.json({ post: result.post }, { status: 201 });
    case 'not_authorized':
      return NextResponse.json({ error: 'scheduler_not_authorized' }, { status: 403 });
    case 'too_many':
      return NextResponse.json({ error: 'too_many_scheduled' }, { status: 429 });
    default:
      return NextResponse.json({ error: result.error }, { status: 400 });
  }
});
