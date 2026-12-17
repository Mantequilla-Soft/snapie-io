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
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
  }
  const result = await createScheduledPost(username, body);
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
