/**
 * Creates the daily game post: a dated custom post whose postData carries
 * the UTC date and game number, so the client always knows which day's game
 * a post belongs to.
 */
import { reddit } from '@devvit/web/server';
import { gameNumberForDate, isGameDay, utcDateString } from '../../shared/game';
import { ensurePinnedComment, PINNED_COMMENT_TEXT } from './pin';

export const createPost = async () => {
  const date = utcDateString();
  if (!isGameDay(date)) {
    // Defense in depth: the scheduler and install trigger skip pre-epoch
    // days before claiming the marker, but no caller may ever create a
    // "Game #0" post (entry #2's 29 Nov 2026 install did exactly that).
    throw new Error(
      `Cannot create a daily post before the epoch (${date} has no game)`
    );
  }
  const gameNumber = gameNumberForDate(date);
  const post = await reddit.submitCustomPost({
    title: `🏮 Embermarket #${gameNumber} — The Daily Night Market`,
    entry: 'default',
    postData: { date, gameNumber },
  });
  // Best-effort: the discussion comment is pinned after the post exists.
  // ensurePinnedComment never throws, and this try/catch is belt and
  // braces — a pinning failure must never fail post creation.
  try {
    await ensurePinnedComment(post.id, PINNED_COMMENT_TEXT);
  } catch (error) {
    console.error(
      `Failed to pin discussion comment for post ${post.id}:`,
      error
    );
  }
  return post;
};
