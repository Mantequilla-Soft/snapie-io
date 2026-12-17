/**
 * Validation for scheduled content. The server will later sign these
 * operations with the scheduler's key, so it must only ever sign content the
 * logged-in user wrote as themselves: a `comment` that is either a snap (a
 * reply to the snaps container) or a top-level post (in a community or tag),
 * optionally followed by that same comment's `comment_options`. Replies to
 * anything else are refused.
 */

export const SNAPS_CONTAINER_AUTHOR = 'peak.snaps';
/** Earliest a snap or post can be scheduled for, from now. */
export const MIN_LEAD_MS = 2 * 60 * 1000;
/** Furthest ahead it can be scheduled. */
export const MAX_LEAD_MS = 30 * 24 * 60 * 60 * 1000;
/** Most snaps and posts one user can have waiting at once. */
export const MAX_PENDING_PER_USER = 25;
const MAX_BODY_CHARS = 64 * 1024;

const MAX_TITLE_CHARS = 255;
const SLUG = /^[a-z0-9-]{1,255}$/;

export type HiveOp = [string, Record<string, unknown>];
export type ScheduledKind = 'snap' | 'post';

export type ValidationResult =
  | { ok: true; kind: ScheduledKind; operations: HiveOp[]; permlink: string; title: string; body: string; publishAt: Date }
  | { ok: false; error: string };

function isOp(value: unknown): value is HiveOp {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    typeof value[0] === 'string' &&
    typeof value[1] === 'object' &&
    value[1] !== null &&
    !Array.isArray(value[1])
  );
}

export function validateScheduledSnap(
  username: string,
  input: { operations?: unknown; publishAt?: unknown },
  now: Date = new Date(),
): ValidationResult {
  const ops = input.operations;
  if (!Array.isArray(ops) || ops.length < 1 || ops.length > 2 || !ops.every(isOp)) {
    return { ok: false, error: 'invalid_operations' };
  }

  const [commentName, comment] = ops[0];
  if (commentName !== 'comment') return { ok: false, error: 'first_op_must_be_comment' };
  if (comment.author !== username) return { ok: false, error: 'author_mismatch' };

  let kind: ScheduledKind;
  if (comment.parent_author === SNAPS_CONTAINER_AUTHOR) {
    kind = 'snap';
  } else if (comment.parent_author === '') {
    kind = 'post';
    // Top-level: parent_permlink is the community (hive-123456) or first tag.
    if (typeof comment.parent_permlink !== 'string' || !SLUG.test(comment.parent_permlink)) {
      return { ok: false, error: 'invalid_category' };
    }
    if (typeof comment.title !== 'string' || !comment.title.trim() || comment.title.length > MAX_TITLE_CHARS) {
      return { ok: false, error: 'invalid_title' };
    }
  } else {
    return { ok: false, error: 'replies_not_supported' };
  }

  if (typeof comment.permlink !== 'string' || !SLUG.test(comment.permlink)) {
    return { ok: false, error: 'invalid_permlink' };
  }
  if (typeof comment.body !== 'string' || !comment.body.trim() || comment.body.length > MAX_BODY_CHARS) {
    return { ok: false, error: 'invalid_body' };
  }
  if (typeof comment.json_metadata !== 'string') return { ok: false, error: 'invalid_metadata' };

  if (ops.length === 2) {
    const [optionsName, options] = ops[1];
    if (optionsName !== 'comment_options') return { ok: false, error: 'second_op_must_be_comment_options' };
    if (options.author !== username || options.permlink !== comment.permlink) {
      return { ok: false, error: 'options_mismatch' };
    }
  }

  const publishAt = new Date(typeof input.publishAt === 'string' ? input.publishAt : NaN);
  if (Number.isNaN(publishAt.getTime())) return { ok: false, error: 'invalid_publish_at' };
  const lead = publishAt.getTime() - now.getTime();
  if (lead < MIN_LEAD_MS) return { ok: false, error: 'too_soon' };
  if (lead > MAX_LEAD_MS) return { ok: false, error: 'too_far' };

  return {
    ok: true,
    kind,
    operations: ops as HiveOp[],
    permlink: comment.permlink,
    title: typeof comment.title === 'string' ? comment.title : '',
    body: comment.body,
    publishAt,
  };
}

/** True when these operations are a snap, which must be re-pointed at the
 *  current container before publishing. Posts go out unchanged. */
export function isSnap(operations: HiveOp[]): boolean {
  const [name, body] = operations[0] ?? [];
  return name === 'comment' && body?.parent_author === SNAPS_CONTAINER_AUTHOR;
}

/** Point the snap at the container that is current at publish time — the
 *  container rolls over, and a snap scheduled days ahead must not land in an
 *  old thread. Returns new op arrays; the stored ones are left untouched. */
export function withContainer(operations: HiveOp[], containerPermlink: string): HiveOp[] {
  return operations.map(([name, body], i) =>
    i === 0 && name === 'comment' ? [name, { ...body, parent_permlink: containerPermlink }] : [name, { ...body }],
  );
}
