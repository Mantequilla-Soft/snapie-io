import { describe, it, expect, vi } from 'vitest';
import { getSchedulerAccount, hasGrantedScheduler } from './authority';
import { validateScheduledSnap, withContainer, MIN_LEAD_MS, MAX_LEAD_MS, type HiveOp } from './validate';
import { runDuePosts, MAX_ATTEMPTS, RETRY_STEP_MS, PermanentPublishError, type ClaimedPost, type PublisherDeps } from './publisher';

const NOW = new Date('2026-12-16T12:00:00Z');
const inOneHour = new Date(NOW.getTime() + 60 * 60 * 1000).toISOString();

function snapOps(overrides: Record<string, unknown> = {}, options?: Record<string, unknown>): HiveOp[] {
  const comment: HiveOp = ['comment', {
    parent_author: 'peak.snaps',
    parent_permlink: 'snaps-old',
    author: 'alice',
    permlink: 'abc123',
    title: '',
    body: 'hello later',
    json_metadata: '{"app":"snapie"}',
    ...overrides,
  }];
  return options ? [comment, ['comment_options', { author: 'alice', permlink: 'abc123', ...options }]] : [comment];
}

function postOps(overrides: Record<string, unknown> = {}): HiveOp[] {
  return snapOps({ parent_author: '', parent_permlink: 'hive-123456', title: 'My long post', ...overrides });
}

describe('getSchedulerAccount', () => {
  it('is the posting-authority account, defaulting to snapie', () => {
    expect(getSchedulerAccount('Other')).toBe('other');
    expect(getSchedulerAccount('')).toBe('snapie');
  });
});

describe('hasGrantedScheduler', () => {
  it('is true only when the scheduler clears the posting threshold on its own', () => {
    expect(hasGrantedScheduler({ weight_threshold: 1, account_auths: [['snapie', 1]] }, 'snapie')).toBe(true);
    expect(hasGrantedScheduler({ weight_threshold: 2, account_auths: [['snapie', 1]] }, 'snapie')).toBe(false);
    expect(hasGrantedScheduler({ weight_threshold: 1, account_auths: [['ecency.app', 1]] }, 'snapie')).toBe(false);
    expect(hasGrantedScheduler(null, 'snapie')).toBe(false);
  });
});

describe('validateScheduledSnap', () => {
  it('accepts a snap with comment_options', () => {
    const res = validateScheduledSnap('alice', { operations: snapOps({}, { percent_hbd: 0 }), publishAt: inOneHour }, NOW);
    expect(res).toMatchObject({ ok: true, permlink: 'abc123', body: 'hello later' });
  });

  it.each([
    ['another author', snapOps({ author: 'bob' }), 'author_mismatch'],
    ['a reply to something other than the container', snapOps({ parent_author: 'bob' }), 'replies_not_supported'],
    ['a post without a title', postOps({ title: ' ' }), 'invalid_title'],
    ['a post with a bad category', postOps({ parent_permlink: 'Hive 123' }), 'invalid_category'],
    ['an empty body', snapOps({ body: '  ' }), 'invalid_body'],
    ['a bad permlink', snapOps({ permlink: 'Bad Permlink' }), 'invalid_permlink'],
    ['a transfer', [['transfer', { from: 'alice', to: 'bob', amount: '1.000 HIVE' }]], 'first_op_must_be_comment'],
    ['a second op that is not comment_options', [...snapOps(), ['vote', { voter: 'alice' }]], 'second_op_must_be_comment_options'],
    ['options for a different post', snapOps({}, { permlink: 'other' }), 'options_mismatch'],
    ['three ops', [...snapOps({}, {}), ['comment_options', {}]], 'invalid_operations'],
  ])('rejects %s', (_label, operations, error) => {
    expect(validateScheduledSnap('alice', { operations, publishAt: inOneHour }, NOW)).toEqual({ ok: false, error });
  });

  it('accepts a top-level post in a community', () => {
    const res = validateScheduledSnap('alice', { operations: postOps(), publishAt: inOneHour }, NOW);
    expect(res).toMatchObject({ ok: true, kind: 'post', title: 'My long post' });
  });

  it('enforces the scheduling window', () => {
    const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString();
    expect(validateScheduledSnap('alice', { operations: snapOps(), publishAt: at(MIN_LEAD_MS - 1) }, NOW)).toEqual({ ok: false, error: 'too_soon' });
    expect(validateScheduledSnap('alice', { operations: snapOps(), publishAt: at(MAX_LEAD_MS + 1) }, NOW)).toEqual({ ok: false, error: 'too_far' });
    expect(validateScheduledSnap('alice', { operations: snapOps(), publishAt: 'nope' }, NOW)).toEqual({ ok: false, error: 'invalid_publish_at' });
  });
});

describe('withContainer', () => {
  it('re-points only the comment at the current container, without mutating the input', () => {
    const ops = snapOps({}, { percent_hbd: 0 });
    const out = withContainer(ops, 'snaps-new');
    expect(out[0][1].parent_permlink).toBe('snaps-new');
    expect(out[1][1]).not.toHaveProperty('parent_permlink');
    expect(ops[0][1].parent_permlink).toBe('snaps-old');
  });
});

function makeDeps(queue: ClaimedPost[], overrides: Partial<PublisherDeps> = {}) {
  const calls = { published: [] as string[], retried: [] as string[], failed: [] as [string, string][], broadcasts: [] as HiveOp[][] };
  const deps: PublisherDeps = {
    scheduler: 'snapie',
    now: () => NOW,
    claimNext: vi.fn(async () => queue.shift() ?? null),
    markPublished: vi.fn(async id => { calls.published.push(id); }),
    markRetry: vi.fn(async (id: string) => { calls.retried.push(id); }),
    markFailed: vi.fn(async (id, err) => { calls.failed.push([id, err]); }),
    getPostingAuthority: vi.fn(async () => ({ weight_threshold: 1, account_auths: [['snapie', 1]] as [string, number][] })),
    contentExists: vi.fn(async () => false),
    getContainerPermlink: vi.fn(async () => 'snaps-new'),
    broadcast: vi.fn(async (_user: string, ops: HiveOp[]) => { calls.broadcasts.push(ops); return 'tx1'; }),
    ...overrides,
  };
  return { deps, calls };
}

const claimed = (id: string, attempts = 1): ClaimedPost => ({ id, username: 'alice', permlink: 'abc123', operations: snapOps(), attempts });

describe('runDuePosts', () => {
  it('publishes due snaps into the current container, looking it up once per run', async () => {
    const { deps, calls } = makeDeps([claimed('a'), claimed('b')]);
    expect(await runDuePosts(deps)).toEqual({ published: 2, retried: 0, failed: 0 });
    expect(calls.published).toEqual(['a', 'b']);
    expect(calls.broadcasts[0][0][1].parent_permlink).toBe('snaps-new');
    expect(deps.getContainerPermlink).toHaveBeenCalledTimes(1);
  });

  it('fails without broadcasting when the author removed the authority', async () => {
    const { deps, calls } = makeDeps([claimed('a')], {
      getPostingAuthority: vi.fn(async () => ({ weight_threshold: 1, account_auths: [] })),
    });
    await runDuePosts(deps);
    expect(calls.failed).toEqual([['a', 'scheduler_not_authorized']]);
    expect(calls.broadcasts).toHaveLength(0);
  });

  it('marks a snap already on chain as published without broadcasting it again', async () => {
    const { deps, calls } = makeDeps([claimed('a')], { contentExists: vi.fn(async () => true) });
    await runDuePosts(deps);
    expect(calls.published).toEqual(['a']);
    expect(calls.broadcasts).toHaveLength(0);
  });

  it('marks a snap already on chain as published even if the author has since revoked the grant', async () => {
    const { deps, calls } = makeDeps([claimed('a')], {
      contentExists: vi.fn(async () => true),
      getPostingAuthority: vi.fn(async () => ({ weight_threshold: 1, account_auths: [] })),
    });
    expect(await runDuePosts(deps)).toEqual({ published: 1, retried: 0, failed: 0 });
    expect(calls.published).toEqual(['a']);
    expect(calls.failed).toHaveLength(0);
  });

  it('does not fail or retry a post that is on chain when only recording it fails', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { deps, calls } = makeDeps([claimed('a', 4)], {
      markPublished: vi.fn(async () => { throw new Error('mongo down'); }),
    });
    expect(await runDuePosts(deps)).toEqual({ published: 0, retried: 0, failed: 0 });
    expect(calls.broadcasts).toHaveLength(1);
    expect(deps.markFailed).not.toHaveBeenCalled();
    expect(deps.markRetry).not.toHaveBeenCalled();
    err.mockRestore();
  });

  it('fails at once, without retrying, when the signer refuses the post', async () => {
    const broadcast = vi.fn(async () => { throw new PermanentPublishError('not_authorized'); });
    const { deps, calls } = makeDeps([claimed('a', 1)], { broadcast });
    expect(await runDuePosts(deps)).toEqual({ published: 0, retried: 0, failed: 1 });
    expect(calls.failed).toEqual([['a', 'not_authorized']]);
  });

  it('publishes a post exactly as stored, without a container lookup', async () => {
    const { deps, calls } = makeDeps([{ ...claimed('p'), operations: postOps() }]);
    await runDuePosts(deps);
    expect(calls.broadcasts[0][0][1].parent_permlink).toBe('hive-123456');
    expect(deps.getContainerPermlink).not.toHaveBeenCalled();
  });

  it('retries a failed broadcast later, backing off, until it has used every attempt', async () => {
    const broadcast = vi.fn(async () => { throw new Error('node down'); });
    const { deps, calls } = makeDeps([claimed('a', 2), claimed('b', MAX_ATTEMPTS)], { broadcast });
    expect(await runDuePosts(deps)).toEqual({ published: 0, retried: 1, failed: 1 });
    expect(calls.retried).toEqual(['a']);
    expect(deps.markRetry).toHaveBeenCalledWith('a', 'node down', new Date(NOW.getTime() + 2 * RETRY_STEP_MS));
    expect(calls.failed).toEqual([['b', 'node down']]);
  });
});
