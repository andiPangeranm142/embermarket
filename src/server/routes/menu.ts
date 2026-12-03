/**
 * Post-create menu action (moderator: "Create a new post").
 *
 * Guarded by the posted:{date} marker AND a live listing check
 * (`dailyPostAlreadyExists`), so a manual post cannot duplicate the
 * scheduled one — and a reinstall (which wipes the Redis marker)
 * cannot duplicate it either. If today's post already exists the menu
 * answers with a toast instead of creating. The marker is claimed
 * BEFORE createPost (and released if the create fails), so a failure
 * between the two can never leave the day unmarked for a second post.
 *
 * Remove-duplicate menu action (moderator: "Remove duplicate Game #1
 * post"). One-time cleanup for the 3 Dec 2026 double post: Game #1 was
 * posted twice (14:02 + 14:33 WIB, one per install) because the
 * reinstall wiped the Redis marker. The action lists the subreddit's
 * newest posts, deletes every "Embermarket #1 —" post EXCEPT the played
 * one (1ybo0m8), and toasts the result. It is a no-op once the
 * duplicate is gone. The played post's id is hardcoded deliberately:
 * this action must never touch it.
 */
import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { context, reddit } from '@devvit/web/server';
import { utcDateString } from '../../shared/game';
import {
  createPost,
  dailyPostAlreadyExists,
  dailyPostTitleFragment,
} from '../core/post';
import { markPosted, unmarkPosted } from '../core/store';

export const menu = new Hono();

menu.post('/post-create', async (c) => {
  try {
    const date = utcDateString();
    if (await dailyPostAlreadyExists(context.subredditName, date)) {
      return c.json<UiResponse>(
        {
          showToast: `Today's Embermarket post already exists (${date})`,
        },
        200
      );
    }
    await markPosted(date);
    let post;
    try {
      post = await createPost();
    } catch (error) {
      await unmarkPosted(date);
      throw error;
    }

    return c.json<UiResponse>(
      {
        navigateTo: `https://reddit.com/r/${context.subredditName}/comments/${post.id}`,
      },
      200
    );
  } catch (error) {
    console.error(`Error creating post: ${error}`);
    return c.json<UiResponse>(
      {
        showToast: 'Failed to create post',
      },
      400
    );
  }
});

/** The played Game #1 post — the delete action must never touch it. */
const PLAYED_GAME1_POST_ID = '1ybo0m8';

/** Post ids arrive as `t3_<base36>`; the keep-list stores the short id. */
const shortPostId = (id: string): string => id.replace(/^t3_/, '');

menu.post('/remove-duplicate-game1', async (c) => {
  try {
    const fragment = dailyPostTitleFragment(1);
    const posts = await reddit
      .getNewPosts({ subredditName: context.subredditName, limit: 10 })
      .all();
    const duplicates = posts.filter(
      (post) =>
        post.title.includes(fragment) &&
        shortPostId(post.id) !== PLAYED_GAME1_POST_ID
    );
    if (duplicates.length === 0) {
      return c.json<UiResponse>(
        {
          showToast: 'No duplicate Game #1 post found — nothing to remove.',
        },
        200
      );
    }
    for (const duplicate of duplicates) {
      const post = await reddit.getPostById(duplicate.id);
      await post.delete();
    }
    return c.json<UiResponse>(
      {
        showToast: `Removed ${duplicates.length} duplicate Game #1 post(s). The played post was kept.`,
      },
      200
    );
  } catch (error) {
    console.error(`Error removing duplicate Game #1 post: ${error}`);
    return c.json<UiResponse>(
      {
        showToast: 'Failed to remove the duplicate post.',
      },
      400
    );
  }
});
