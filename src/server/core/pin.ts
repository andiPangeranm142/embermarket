/**
 * Pinned discussion comment for the daily game post.
 *
 * Each day's post gets one app-authored comment, pinned (distinguished +
 * sticky) by the app as moderator, that invites players to share their
 * result as a reply. Shares posted through /api/share-comment land as
 * replies to this comment when it exists, and fall back to a top-level
 * comment on the post when it does not.
 *
 * Redis key:
 * - pincomment:{postId}  the pinned comment id (T1), TTL 30 days
 *
 * Every helper here is failure-proof by design: a pinned-comment failure
 * must never break post creation or sharing, so ensurePinnedComment logs
 * and returns undefined on ANY failure instead of throwing.
 */
import { redis, reddit } from '@devvit/web/server';
import { isT1, type T1, type T3 } from '@devvit/shared-types/tid.js';

/** The invitation text pinned to every daily post. */
export const PINNED_COMMENT_TEXT =
  '🏮 Share your market day here! Reply to this comment with your result — what did you buy, what did you sell, and did the bell treat you well?';

/** Pinned-comment ids outlive the daily keys: a post stays discussable. */
export const PIN_COMMENT_TTL_SECONDS = 30 * 24 * 60 * 60;

export const pinCommentKey = (postId: string): string =>
  `pincomment:${postId}`;

/** Stored pinned comment id for a post, or undefined when none is known. */
export const getPinnedCommentId = async (
  postId: T3
): Promise<T1 | undefined> => {
  try {
    const raw = await redis.get(pinCommentKey(postId));
    if (raw === undefined || !isT1(raw)) {
      return undefined;
    }
    return raw;
  } catch (error) {
    console.error(
      `Failed to read pinned comment id for post ${postId}:`,
      error
    );
    return undefined;
  }
};

/** Remember a pinned comment id for a post (best-effort, never throws). */
export const savePinnedCommentId = async (
  postId: T3,
  commentId: T1
): Promise<void> => {
  try {
    await redis.set(pinCommentKey(postId), commentId);
    await redis.expire(pinCommentKey(postId), PIN_COMMENT_TTL_SECONDS);
  } catch (error) {
    console.error(
      `Failed to save pinned comment id for post ${postId}:`,
      error
    );
  }
};

/**
 * Return the pinned comment id for a post, creating + pinning the comment
 * when it does not exist yet. Returns undefined (never throws) on any
 * failure — including a stub or runtime where Comment.distinguish is
 * unavailable — so callers can fall back to a top-level comment.
 */
export const ensurePinnedComment = async (
  postId: T3,
  text: string
): Promise<T1 | undefined> => {
  try {
    const stored = await getPinnedCommentId(postId);
    if (stored !== undefined) {
      return stored;
    }
    const comment = await reddit.submitComment({
      id: postId,
      text,
      runAs: 'APP',
    });
    // Distinguish as moderator + sticky: this is what pins the comment.
    await comment.distinguish(true);
    await savePinnedCommentId(postId, comment.id);
    return comment.id;
  } catch (error) {
    console.error(
      `Failed to ensure pinned comment for post ${postId}:`,
      error
    );
    return undefined;
  }
};
