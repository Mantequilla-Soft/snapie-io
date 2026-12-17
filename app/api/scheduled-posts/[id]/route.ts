import { NextResponse } from 'next/server';
import { withChatAuth } from '@/lib/chat/auth';
import { cancelScheduledPost } from '@/lib/scheduledPosts/service';

export const DELETE = withChatAuth(async (_req, { username, params }) => {
  const cancelled = await cancelScheduledPost(username, params?.id ?? '');
  return cancelled
    ? NextResponse.json({ status: 'cancelled' })
    : NextResponse.json({ error: 'not_cancellable' }, { status: 409 });
});
