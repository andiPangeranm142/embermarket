/**
 * Post-create menu action (moderator: "Create a new post").
 *
 * Guarded by the same posted:{date} marker as the daily scheduler, so a
 * manual post cannot duplicate the scheduled one: if today's post already
 * exists the menu answers with a toast instead of creating. The marker is
 * claimed BEFORE createPost (and released if the create fails), so a
 * failure between the two can never leave the day unmarked for a second
 * post.
 */
import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { context } from '@devvit/web/server';
import { utcDateString } from '../../shared/game';
import { createPost } from '../core/post';
import { isPosted, markPosted, unmarkPosted } from '../core/store';

export const menu = new Hono();

menu.post('/post-create', async (c) => {
  try {
    const date = utcDateString();
    if (await isPosted(date)) {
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
