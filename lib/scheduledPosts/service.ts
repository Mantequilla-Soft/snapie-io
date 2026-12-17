import { connectDB } from '@/lib/db/mongodb';
import { ScheduledPost, type IScheduledPost } from '@/lib/db/models/ScheduledPost';
import HiveClient from '@/lib/hive/hiveclient';
import { getContentOrNull } from '@/lib/hive/getContent';
import { getSchedulerAccount, hasGrantedScheduler, type PostingAuthority } from './authority';
import { PermanentPublishError, runDuePosts, type PublisherDeps, type RunSummary } from './publisher';
import { MAX_PENDING_PER_USER, SNAPS_CONTAINER_AUTHOR, validateScheduledSnap, type HiveOp } from './validate';

export interface ScheduledPostView {
  id: string;
  kind: 'snap' | 'post';
  permlink: string;
  title: string;
  body: string;
  publishAt: string;
  status: IScheduledPost['status'];
  lastError?: string;
  publishedAt?: string;
}

function toView(doc: IScheduledPost): ScheduledPostView {
  return {
    id: String(doc._id),
    kind: doc.kind ?? 'snap',
    permlink: doc.permlink,
    title: doc.title ?? '',
    body: doc.body,
    publishAt: doc.publishAt.toISOString(),
    status: doc.status,
    ...(doc.lastError ? { lastError: doc.lastError } : {}),
    ...(doc.publishedAt ? { publishedAt: doc.publishedAt.toISOString() } : {}),
  };
}

async function getPostingAuthority(username: string): Promise<PostingAuthority | null> {
  const [account] = await HiveClient.database.getAccounts([username]);
  return account ? (account.posting as unknown as PostingAuthority) : null;
}

export type CreateResult =
  | { status: 'scheduled'; post: ScheduledPostView }
  | { status: 'invalid'; error: string }
  | { status: 'not_authorized' }
  | { status: 'too_many' };

export async function createScheduledPost(
  username: string,
  input: { operations?: unknown; publishAt?: unknown },
): Promise<CreateResult> {
  const valid = validateScheduledSnap(username, input);
  if (!valid.ok) return { status: 'invalid', error: valid.error };

  // Refuse up front rather than failing silently at publish time.
  if (!hasGrantedScheduler(await getPostingAuthority(username), getSchedulerAccount())) {
    return { status: 'not_authorized' };
  }

  await connectDB();
  const pending = await ScheduledPost.countDocuments({ username, status: 'pending' });
  if (pending >= MAX_PENDING_PER_USER) return { status: 'too_many' };

  try {
    const doc = await ScheduledPost.create({
      username,
      kind: valid.kind,
      permlink: valid.permlink,
      title: valid.title,
      operations: valid.operations,
      body: valid.body,
      publishAt: valid.publishAt,
    });
    return { status: 'scheduled', post: toView(doc) };
  } catch (err) {
    if ((err as { code?: number }).code === 11000) return { status: 'invalid', error: 'duplicate_permlink' };
    throw err;
  }
}

/** Upcoming snaps plus the last few that published or failed. */
export async function listScheduledPosts(username: string): Promise<ScheduledPostView[]> {
  await connectDB();
  const [upcoming, recent] = await Promise.all([
    ScheduledPost.find({ username, status: { $in: ['pending', 'publishing'] } }).sort({ publishAt: 1 }).limit(MAX_PENDING_PER_USER),
    ScheduledPost.find({ username, status: { $in: ['published', 'failed'] } }).sort({ publishAt: -1 }).limit(10),
  ]);
  return [...upcoming, ...recent].map(toView);
}

/** Only a still-pending snap can be cancelled: one being published right now
 *  may already be on chain. */
export async function cancelScheduledPost(username: string, id: string): Promise<boolean> {
  if (!/^[a-f0-9]{24}$/i.test(id)) return false;
  await connectDB();
  const res = await ScheduledPost.updateOne({ _id: id, username, status: 'pending' }, { $set: { status: 'cancelled' } });
  return res.modifiedCount === 1;
}

const BROADCAST_TIMEOUT_MS = 20_000;

/** Snapie Auth signs scheduled posts with @snapie's posting authority, so the
 *  key lives only there (POST /api/internal/scheduled-broadcast). It re-checks
 *  that the ops are a comment (+ its options) by `username` and that the user
 *  granted @snapie. A 4xx means retrying cannot help; anything else is retried. */
async function broadcastViaSnapieAuth(
  baseUrl: string,
  internalKey: string,
  username: string,
  operations: HiveOp[],
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BROADCAST_TIMEOUT_MS);
  let res: Response;
  let data: { txId?: string; error?: string };
  try {
    res = await fetch(`${baseUrl}/api/internal/scheduled-broadcast`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${internalKey}` },
      body: JSON.stringify({ username, operations }),
      signal: controller.signal,
    });
    // The deadline covers the body too: a stalled body must not hold the worker.
    data = (await res.json().catch(() => ({}))) as { txId?: string; error?: string };
  } finally {
    clearTimeout(timer);
  }
  if (res.ok && data.txId) return data.txId;
  const error = data.error || `snapie_auth_${res.status}`;
  if (res.status >= 400 && res.status < 500 && res.status !== 429) throw new PermanentPublishError(error);
  throw new Error(error);
}

/** Wire the publisher to Mongo, Hive reads and Snapie Auth. Called once a
 *  minute by worker.ts. Throws when Snapie Auth is not configured. */
export async function publishDueScheduledPosts(): Promise<RunSummary> {
  const baseUrl = process.env.SNAPIE_AUTH_URL?.trim().replace(/\/+$/, '');
  const internalKey = process.env.SNAPIE_AUTH_INTERNAL_KEY?.trim();
  if (!baseUrl || !internalKey) throw new Error('SNAPIE_AUTH_URL and SNAPIE_AUTH_INTERNAL_KEY must be set');
  await connectDB();

  const deps: PublisherDeps = {
    scheduler: getSchedulerAccount(),
    now: () => new Date(),
    async claimNext(now, staleBefore) {
      const doc = await ScheduledPost.findOneAndUpdate(
        {
          $or: [
            { status: 'pending', publishAt: { $lte: now } },
            { status: 'publishing', claimedAt: { $lte: staleBefore } },
          ],
        },
        { $set: { status: 'publishing', claimedAt: now }, $inc: { attempts: 1 } },
        { sort: { publishAt: 1 }, returnDocument: 'after' },
      );
      if (!doc) return null;
      return {
        id: String(doc._id),
        username: doc.username,
        permlink: doc.permlink,
        operations: doc.operations as HiveOp[],
        attempts: doc.attempts,
      };
    },
    async markPublished(id, txId, at) {
      await ScheduledPost.updateOne(
        { _id: id },
        { $set: { status: 'published', publishedAt: at, ...(txId ? { txId } : {}) }, $unset: { lastError: 1 } },
      );
    },
    async markRetry(id, error, retryAt) {
      await ScheduledPost.updateOne({ _id: id }, { $set: { status: 'pending', lastError: error, publishAt: retryAt } });
    },
    async markFailed(id, error) {
      await ScheduledPost.updateOne({ _id: id }, { $set: { status: 'failed', lastError: error } });
    },
    getPostingAuthority,
    async contentExists(author, permlink) {
      return Boolean(await getContentOrNull(author, permlink));
    },
    async getContainerPermlink() {
      const beforeDate = new Date().toISOString().split('.')[0];
      const [latest] = await HiveClient.database.call('get_discussions_by_author_before_date', [
        SNAPS_CONTAINER_AUTHOR, '', beforeDate, 1,
      ]);
      if (!latest?.permlink) throw new Error('no_snaps_container');
      return latest.permlink;
    },
    broadcast: (username, operations) => broadcastViaSnapieAuth(baseUrl, internalKey, username, operations),
  };

  return runDuePosts(deps);
}
