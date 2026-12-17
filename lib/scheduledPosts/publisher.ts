/**
 * The publisher: takes due scheduled snaps one at a time and broadcasts them
 * with the scheduler account's posting key. Storage and Hive access come in
 * through `PublisherDeps` so this loop is testable without Mongo or a node.
 *
 * One run:
 *  1. Atomically claim the oldest due row (pending → publishing). Two runs
 *     that overlap can never claim the same row.
 *  2. Check the author still grants the scheduler posting authority. If not,
 *     fail it for good: retrying will not help.
 *  3. If the snap is already on chain (a previous run broadcast it, then died
 *     before recording that), mark it published without broadcasting again.
 *  4. Snaps: point at the current snaps container. Posts go out as stored.
 *     Broadcast.
 *  5. On an error, put it back to pending with a later publish time, until
 *     it has used MAX_ATTEMPTS; then mark it failed with the error. A
 *     PermanentPublishError (the signer refused it) fails it at once.
 */
import { describeRpcError } from '@/lib/hive/rpcError';
import { hasGrantedScheduler, type PostingAuthority } from './authority';
import { isSnap, withContainer, type HiveOp } from './validate';

/** Hive allows one top-level post per author every 5 minutes, so retries back
 *  off (2, 4, then 6 minutes) to outlast that window if two of a user's posts
 *  are scheduled close together. */
export const MAX_ATTEMPTS = 4;
export const RETRY_STEP_MS = 2 * 60 * 1000;
/** A row left in `publishing` this long is assumed abandoned by a crashed run. */
export const STALE_CLAIM_MS = 5 * 60 * 1000;
/** Rows handled per run, so one run never outlives the next minute's tick. */
export const MAX_PER_RUN = 20;

/** Thrown by `broadcast` when the signer refused the post for a reason a
 *  retry cannot fix (bad ops, authority revoked, account disabled). */
export class PermanentPublishError extends Error {}

export interface ClaimedPost {
  id: string;
  username: string;
  permlink: string;
  operations: HiveOp[];
  /** Attempts including the one this claim started. */
  attempts: number;
}

export interface PublisherDeps {
  scheduler: string;
  now: () => Date;
  claimNext: (now: Date, staleBefore: Date) => Promise<ClaimedPost | null>;
  markPublished: (id: string, txId: string | undefined, at: Date) => Promise<void>;
  markRetry: (id: string, error: string, retryAt: Date) => Promise<void>;
  markFailed: (id: string, error: string) => Promise<void>;
  getPostingAuthority: (username: string) => Promise<PostingAuthority | null>;
  contentExists: (author: string, permlink: string) => Promise<boolean>;
  getContainerPermlink: () => Promise<string>;
  broadcast: (username: string, operations: HiveOp[]) => Promise<string>;
}

export interface RunSummary {
  published: number;
  retried: number;
  failed: number;
}

function errorMessage(err: unknown): string {
  const msg = describeRpcError(err);
  return msg.slice(0, 500);
}

export async function runDuePosts(deps: PublisherDeps): Promise<RunSummary> {
  const summary: RunSummary = { published: 0, retried: 0, failed: 0 };
  let container: string | null = null;

  for (let i = 0; i < MAX_PER_RUN; i++) {
    const now = deps.now();
    const post = await deps.claimNext(now, new Date(now.getTime() - STALE_CLAIM_MS));
    if (!post) break;

    try {
      const posting = await deps.getPostingAuthority(post.username);
      if (!hasGrantedScheduler(posting, deps.scheduler)) {
        await deps.markFailed(post.id, 'scheduler_not_authorized');
        summary.failed++;
        continue;
      }

      if (await deps.contentExists(post.username, post.permlink)) {
        await deps.markPublished(post.id, undefined, deps.now());
        summary.published++;
        continue;
      }

      let operations = post.operations;
      if (isSnap(operations)) {
        container ??= await deps.getContainerPermlink();
        operations = withContainer(operations, container);
      }
      const txId = await deps.broadcast(post.username, operations);
      await deps.markPublished(post.id, txId, deps.now());
      summary.published++;
    } catch (err) {
      const message = errorMessage(err);
      if (err instanceof PermanentPublishError || post.attempts >= MAX_ATTEMPTS) {
        await deps.markFailed(post.id, message);
        summary.failed++;
      } else {
        await deps.markRetry(post.id, message, new Date(now.getTime() + post.attempts * RETRY_STEP_MS));
        summary.retried++;
      }
    }
  }

  return summary;
}
