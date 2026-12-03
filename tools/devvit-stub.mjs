/**
 * Devvit stub for the local playtest server.
 *
 * Stands in for '@devvit/web/server' so the REAL api router + store run
 * locally with no Reddit login. In-memory redis; state dies with the process.
 * The demo user is a logged-in player, so streaks, stats, and the
 * leaderboard all persist in memory for the session.
 *
 * Set EMBERMARKET_STUB_ANON=1 to simulate a logged-out visitor (no
 * userId): the anonymous + stateless paths run instead.
 *
 * Test-only identity override: a request carrying the header
 * `x-embermarket-stub-user: <name>` is treated as a different logged-in
 * player (userId `stub:<name>`, username `<name>`), so a playtest can
 * simulate a crowd of buyers without extra browsers. The override is
 * scoped to that request via AsyncLocalStorage; requests without the
 * header see the default demo player. This header is a stub-only test
 * hook — the real Devvit runtime never reads it.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { createServer as createHttpServer } from 'node:http';
import { readFileSync } from 'node:fs';

const identityStore = new AsyncLocalStorage();

export const createServer = (optionsOrHandler, maybeHandler) => {
  // @hono/node-server calls createServer(serverOptions, listener); accept
  // a bare listener too, for direct node:http-style callers.
  const handler =
    typeof optionsOrHandler === 'function' ? optionsOrHandler : maybeHandler;
  const options = typeof optionsOrHandler === 'function' ? {} : optionsOrHandler;
  return createHttpServer(options, (req, res) => {
    const stubUser = req.headers['x-embermarket-stub-user'];
    const identity =
      typeof stubUser === 'string' &&
      /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(stubUser)
        ? { userId: `stub:${stubUser}`, username: stubUser }
        : undefined;
    if (identity === undefined) {
      handler(req, res);
      return;
    }
    identityStore.run(identity, () => handler(req, res));
  });
};

export const getServerPort = () =>
  Number(process.env.EMBERMARKET_API_PORT ?? 8938);

const loggedIn = process.env.EMBERMARKET_STUB_ANON !== '1';

export const context = {
  get userId() {
    return identityStore.getStore()?.userId ?? (loggedIn ? 'demo-player' : undefined);
  },
  get username() {
    return identityStore.getStore()?.username ?? (loggedIn ? 'DemoPlayer' : undefined);
  },
  subredditName: 'EmbermarketDaily',
  postId: 'demo-post-1',
};

// --- in-memory redis -------------------------------------------------------

const strings = new Map(); // key -> string
const zsets = new Map(); // key -> Map<member, score>
const hashes = new Map(); // key -> Map<field, value>

const sortedZSet = (key, reverse) => {
  const set = zsets.get(key);
  if (!set) return [];
  const rows = [...set.entries()].map(([member, score]) => ({ member, score }));
  rows.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score;
    return a.member < b.member ? -1 : a.member > b.member ? 1 : 0;
  });
  return reverse ? rows.reverse() : rows;
};

/** Resolve a Redis-style inclusive range (negative = from the end). */
const sliceRange = (rows, start, stop) => {
  const len = rows.length;
  const from = start < 0 ? Math.max(0, len + start) : start;
  const to = stop < 0 ? len + stop : stop;
  if (from > to || from >= len) return [];
  return rows.slice(from, Math.min(to, len - 1) + 1);
};

export const redis = {
  get: async (key) => strings.get(key),
  set: async (key, value) => {
    strings.set(key, value);
  },
  del: async (...keys) => {
    for (const key of keys) {
      strings.delete(key);
    }
  },
  expire: async (_key, _seconds) => {
    // No-op in playtest: process lifetime is short.
  },
  incrBy: async (key, value) => {
    const current = Number.parseInt(strings.get(key) ?? '0', 10) || 0;
    const next = current + value;
    strings.set(key, String(next));
    return next;
  },
  zAdd: async (key, ...entries) => {
    let set = zsets.get(key);
    if (!set) {
      set = new Map();
      zsets.set(key, set);
    }
    const flat = entries.flat();
    for (const entry of flat) {
      set.set(entry.member, entry.score);
    }
  },
  zRange: async (key, start, stop, options) => {
    const reverse = options?.reverse === true;
    return sliceRange(sortedZSet(key, reverse), start, stop);
  },
  zRank: async (key, member) => {
    const rows = sortedZSet(key, false);
    const index = rows.findIndex((row) => row.member === member);
    return index === -1 ? undefined : index;
  },
  zCard: async (key) => zsets.get(key)?.size ?? 0,
  hSet: async (key, fields) => {
    let hash = hashes.get(key);
    if (!hash) {
      hash = new Map();
      hashes.set(key, hash);
    }
    for (const [field, value] of Object.entries(fields)) {
      hash.set(field, value);
    }
  },
  hGet: async (key, field) => hashes.get(key)?.get(field),
  hGetAll: async (key) => {
    const hash = hashes.get(key);
    return hash ? Object.fromEntries(hash) : {};
  },
};

// --- reddit -----------------------------------------------------------------

let commentCounter = 0;
let postCounter = 0;
/** Posts this stub process "created" (submitCustomPost calls), newest first. */
const createdPosts = [];
/** Post ids deleted via getPostById().delete() — gone from listings. */
const deletedPostIds = new Set();

/**
 * Posts seeded from a file (EMBERMARKET_STUB_POSTS_FILE, JSON array of
 * {id, title}) — the stub-test uses this to pretend a post already
 * exists on Reddit, e.g. to simulate a reinstall after a Redis wipe.
 * Missing/unreadable file = no seeded posts.
 */
const readSeededPosts = () => {
  const file = process.env.EMBERMARKET_STUB_POSTS_FILE ?? '';
  if (!file) {
    return [];
  }
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return Array.isArray(parsed)
      ? parsed.filter(
          (entry) =>
            entry !== null &&
            typeof entry === 'object' &&
            typeof entry.id === 'string' &&
            typeof entry.title === 'string'
        )
      : [];
  } catch {
    return [];
  }
};

export const reddit = {
  getCurrentUsername: async () => 'DemoPlayer',
  getSnoovatarUrl: async () => undefined,
  setUserFlair: async (args) => {
    console.log(`[stub] setUserFlair u/${args.username} -> "${args.text}"`);
  },
  submitComment: async (args) => {
    commentCounter += 1;
    console.log(`[stub] submitComment on ${args.id}: ${args.text}`);
    return {
      id: `demo-comment-${commentCounter}`,
      distinguish: async () => undefined,
    };
  },
  submitCustomPost: async (args) => {
    postCounter += 1;
    const id = `demo-post-${postCounter}`;
    console.log(`[stub] submitCustomPost: ${args.title}`);
    createdPosts.unshift({ id, title: args.title });
    return { id };
  },
  subscribeToCurrentSubreddit: async () => {
    console.log('[stub] subscribeToCurrentSubreddit');
  },
  /**
   * Newest posts in the subreddit: file-seeded posts first, then the
   * posts this process created. Only the id + title the server reads.
   * Deleted posts no longer appear, like on Reddit. Sync like the real
   * SDK (getNewPosts returns a Listing; only .all() is async).
   */
  getNewPosts: () => {
    const posts = [...readSeededPosts(), ...createdPosts].filter(
      (post) => !deletedPostIds.has(post.id)
    );
    return { all: async () => posts };
  },
  getPostById: async (id) => ({
    id,
    delete: async () => {
      console.log(`[stub] deletePost ${id}`);
      deletedPostIds.add(id);
    },
  }),
};
