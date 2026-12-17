'use client';
import HiveClient from '@/lib/hive/hiveclient';
import { authenticatedFetch } from '@/lib/points/client';
import { getSchedulerAccount, hasGrantedScheduler, type PostingAuthority } from './authority';
import type { HiveOp } from './validate';
import type { ScheduledPostView } from './service';

export type { ScheduledPostView };

export interface SchedulerGrant {
  scheduler: string;
  granted: boolean;
  /** The weight a new grant needs to clear this account's posting threshold. */
  threshold: number;
}

/** Reads the account from chain: has it granted the scheduler posting authority? */
export async function checkSchedulerGrant(username: string): Promise<SchedulerGrant> {
  const scheduler = getSchedulerAccount();
  const [account] = await HiveClient.database.getAccounts([username]);
  const posting = account?.posting as unknown as PostingAuthority | undefined;
  return {
    scheduler,
    granted: hasGrantedScheduler(posting, scheduler),
    threshold: posting?.weight_threshold ?? 1,
  };
}

/** Grant the scheduler posting authority from the user's wallet, then wait
 *  for the chain to show it (a block is ~3 s; nodes can lag a little). */
export async function grantSchedulerAuthority(username: string, grant: SchedulerGrant): Promise<boolean> {
  const { addPostingAuthorityWithAioha } = await import('@/lib/hive/aioha');
  await addPostingAuthorityWithAioha(grant.scheduler, grant.threshold);
  for (let i = 0; i < 8; i++) {
    await new Promise(r => setTimeout(r, 2000));
    if ((await checkSchedulerGrant(username)).granted) return true;
  }
  return false;
}

const ERROR_TEXT: Record<string, string> = {
  scheduler_not_authorized: 'Scheduling is not enabled on your account yet.',
  too_many_scheduled: 'You have reached the limit of scheduled snaps and posts. Cancel one or wait for it to publish.',
  invalid_title: 'Add a title before scheduling.',
  too_soon: 'Pick a time at least 2 minutes from now.',
  too_far: 'You can schedule up to 30 days ahead.',
};

export async function scheduleSnap(username: string, operations: HiveOp[], publishAt: Date): Promise<ScheduledPostView> {
  const res = await authenticatedFetch(username, '/api/scheduled-posts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ operations, publishAt: publishAt.toISOString() }),
  }, { signTitle: 'Sign in to schedule snaps' });
  if (!res) throw new Error('Could not start a session. Please try again.');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error('[scheduled-posts] schedule failed', res.status, data);
    if (!ERROR_TEXT[data.error]) {
      throw new Error(`Could not schedule this snap (${data.error ?? res.status}).`);
    }
  }
  if (!res.ok) throw new Error(ERROR_TEXT[data.error] ?? 'Could not schedule this snap. Please try again.');
  return data.post as ScheduledPostView;
}

/** The user's scheduled items, or null when they could not be loaded
 *  (no session, network or server error) — distinct from "none". */
export async function listScheduledSnaps(username: string): Promise<ScheduledPostView[] | null> {
  try {
    const res = await authenticatedFetch(username, '/api/scheduled-posts', { method: 'GET' }, { silent: true });
    if (!res?.ok) return null;
    const data = await res.json().catch(() => null);
    return Array.isArray(data?.posts) ? (data.posts as ScheduledPostView[]) : null;
  } catch {
    return null;
  }
}

/** `conflict`: the server says it can no longer be cancelled (already
 *  publishing or done). `failed`: no answer (session, network or server error),
 *  so the item may still be pending and the user can try again. */
export type CancelResult = 'cancelled' | 'conflict' | 'failed';

export async function cancelScheduledSnap(username: string, id: string): Promise<CancelResult> {
  try {
    const res = await authenticatedFetch(username, `/api/scheduled-posts/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (res?.ok) return 'cancelled';
    return res?.status === 409 ? 'conflict' : 'failed';
  } catch {
    return 'failed';
  }
}
