/**
 * Creates the daily game post: a dated custom post whose postData carries
 * the UTC date and game number, so the client always knows which day's game
 * a post belongs to.
 */
import { reddit } from '@devvit/web/server';
import { gameNumberForDate, isGameDay, utcDateString } from '../../shared/game';
import { ensurePinnedComment, PINNED_COMMENT_TEXT } from './pin';
import { isPosted, markPosted } from './store';

/**
 * The title fragment that identifies a daily post for a game number.
 * Game numbers are unique per day, and the fragment ends with the dash
 * so Game #1 never matches Game #10/#11 (their titles say "#10 —").
 */
export const dailyPostTitleFragment = (gameNumber: number): string =>
  `Embermarket #${gameNumber} —`;

/**
 * Find today's game post on Reddit, if it already exists. Lists the
 * subreddit's newest posts and matches the title — this is the guard
 * that survives a Redis wipe: uninstalling the app deletes its Redis
 * data (including the posted:{date} marker), so a reinstall's trigger
 * would otherwise create a second post for the same day. That is
 * exactly how Game #1 ended up posted twice on 3 Dec 2026 (14:02 and
 * 14:33 WIB, one per install). Fail-open: if the listing itself fails,
 * return undefined and let the Redis marker decide — a failed check
 * must never block the day's post.
 */
export const findExistingDailyPost = async (
  subredditName: string,
  gameNumber: number
): Promise<{ id: string; title: string } | undefined> => {
  try {
    const posts = await reddit
      .getNewPosts({ subredditName, limit: 10 })
      .all();
    const fragment = dailyPostTitleFragment(gameNumber);
    const found = posts.find((post) => post.title.includes(fragment));
    return found === undefined
      ? undefined
      : { id: found.id, title: found.title };
  } catch (error) {
    console.error(
      `Failed to list posts in r/${subredditName} while checking for an existing Game #${gameNumber} post:`,
      error
    );
    return undefined;
  }
};

/**
 * True when today's daily post already exists — by the Redis marker
 * (fast path) or by a post actually sitting in the subreddit (the
 * reinstall-proof path). When the listing finds the post but the
 * marker is gone (reinstall wiped Redis), the marker is healed so
 * the scheduler and the menu take the fast path afterwards.
 */
export const dailyPostAlreadyExists = async (
  subredditName: string,
  date: string
): Promise<boolean> => {
  if (await isPosted(date)) {
    return true;
  }
  const gameNumber = gameNumberForDate(date);
  const existing = await findExistingDailyPost(subredditName, gameNumber);
  if (existing === undefined) {
    return false;
  }
  console.log(
    `Daily post for ${date} already exists on Reddit (${existing.id}); healing the posted marker`
  );
  await markPosted(date);
  return true;
};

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
