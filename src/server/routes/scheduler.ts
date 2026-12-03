/**
 * Scheduled tasks (see the "scheduler" section in devvit.json).
 *
 * `daily-post` runs on a cron (00:00 UTC) and creates the day's game post.
 * It is idempotent: a posted:{date} marker in Redis makes a second run for
 * the same day a no-op, so retries and overlapping runs cannot double-post.
 * The marker is claimed BEFORE createPost: marking after the post meant a
 * failure between the two left the day unmarked, and the next run posted
 * a second time. A failed create releases the claim (unmarkPosted), so a
 * later run can still post that day. The marker is backed by a live
 * listing check (`dailyPostAlreadyExists`): a reinstall wipes Redis, so
 * the listing is what stops a second post for the same day after one.
 *
 * The handler always answers 200 with an empty TaskResponse — a failed post
 * creation is logged, not retried by the scheduler.
 */
import { Hono } from 'hono';
import {
  context,
  type TaskRequest,
  type TaskResponse,
} from '@devvit/web/server';
import { isGameDay, utcDateString } from '../../shared/game';
import { createPost, dailyPostAlreadyExists } from '../core/post';
import { markPosted, unmarkPosted } from '../core/store';

export const scheduler = new Hono();

/** Attempts to create the daily post (transient Reddit failures retried). */
const CREATE_ATTEMPTS = 3;
const RETRY_DELAY_MS = 2000;

const sleep = (ms: number): Promise<void> =>
  new Promise((resolvePromise) => setTimeout(resolvePromise, ms));

scheduler.post('/daily-post', async (c) => {
  let name: string | undefined;
  try {
    const input = await c.req.json<TaskRequest>();
    name = input.name;
  } catch {
    // The scheduler always POSTs JSON, but proceed anyway: this endpoint is
    // only wired to the daily-post task in devvit.json.
    name = undefined;
  }
  if (name !== undefined && name !== 'daily-post') {
    console.error(
      `Scheduler: unexpected task "${name}" hit /daily-post; ignoring`
    );
    return c.json<TaskResponse>({});
  }
  const date = utcDateString();
  if (!isGameDay(date)) {
    // Before the epoch there is no game: skip without claiming the marker,
    // so the first real game day posts normally. (Entry #2's 29 Nov 2026
    // install created a "Game #0" post because nothing checked this.)
    console.log(`Scheduler: ${date} is before the epoch; no game, skipping`);
    return c.json<TaskResponse>({});
  }
  try {
    if (await dailyPostAlreadyExists(context.subredditName, date)) {
      console.log(`Scheduler: daily post for ${date} already exists; skipping`);
      return c.json<TaskResponse>({});
    }
    await markPosted(date);
    let post;
    let lastError: unknown;
    // A single transient Reddit failure at 00:00 UTC used to mean no post
    // that day at all (the handler logged and returned 200 with no retry
    // until the next cron run). Retry a few times while the marker stays
    // claimed; the claim is released only if every attempt fails.
    for (let attempt = 1; attempt <= CREATE_ATTEMPTS; attempt += 1) {
      try {
        post = await createPost();
        break;
      } catch (error) {
        lastError = error;
        console.error(
          `Scheduler: createPost attempt ${attempt}/${CREATE_ATTEMPTS} failed for ${date}:`,
          error
        );
        if (attempt < CREATE_ATTEMPTS) {
          await sleep(RETRY_DELAY_MS);
        }
      }
    }
    if (!post) {
      await unmarkPosted(date);
      throw lastError;
    }
    console.log(`Scheduler: created daily post ${post.id} for ${date}`);
  } catch (error) {
    console.error(
      `Scheduler: failed to create daily post for ${date}:`,
      error
    );
  }
  return c.json<TaskResponse>({});
});
