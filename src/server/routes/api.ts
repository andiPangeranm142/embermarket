/**
 * Game API (plain Hono REST + shared types from ../../shared/api).
 *
 * The server owns the daily market and all scoring. Prices are computed
 * from the Redis counters on read — never stored, never trusted from the
 * client. Every trade is validated server-side (coins, holdings, trades
 * left) before it moves the market for everyone.
 *
 * Logged-in users (context.userId set) get full persistence: a finished
 * game lands on the leaderboard and updates streaks and stats. Anonymous
 * players with a browser id (header `x-embermarket-anon` or body
 * `anonId`) get a play record and a leaderboard row as "Anonymous", but
 * no streak, no stats, no flair. Anonymous players without any id play
 * stateless: the server still moves the market for their trades and
 * scores their ring from the purse + holdings they report, but nothing
 * persists — exactly like entry #2's anonymous solve.
 */
import { Hono } from 'hono';
import type { Context } from 'hono';
import { context, reddit } from '@devvit/web/server';
import type {
  ErrorResponse,
  GameResult,
  GoodId,
  Holdings,
  LeaderboardEntry,
  LeaderboardResponse,
  MarketDay,
  RingRequest,
  RingResponse,
  ShareCommentResponse,
  SplashResponse,
  StatsResponse,
  StreakLeaderboardResponse,
  SubscribeResponse,
  TodayResponse,
  TradeRequest,
  TradeResponse,
  YesterdayResponse,
} from '../../shared/api';
import {
  GOOD_IDS,
  TRADES_PER_DAY,
  addDays,
  buildShareText,
  emptyHoldings,
  gameNumberForDate,
  getDailyMarketSeed,
  goodById,
  isPerfectWealth,
  livePrice,
  nextStreak,
  scoreForWealth,
  utcDateString,
  wealthOf,
} from '../../shared/game';
import { awardStreakFlair } from '../core/flair';
import { ensurePinnedComment, PINNED_COMMENT_TEXT } from '../core/pin';
import {
  addLeaderboardEntry,
  applyMarketTrade,
  emptyPlayerStats,
  getLeaderboardMeta,
  getLeaderboardRank,
  getLeaderboardSize,
  getMarketState,
  getPlay,
  getStats,
  getStreak,
  getTape,
  getTopEntries,
  getTopScore,
  getTopStreaks,
  moodFromCounts,
  newPlayRecord,
  savePlay,
  saveStats,
  saveStreak,
  toPlayerStats,
  updateStreakLeaderboard,
  type MarketState,
  type PlayRecord,
  type StatsRecord,
  type StreakRecord,
} from '../core/store';

export const api = new Hono();

api.onError((error, c) => {
  console.error('API error:', error);
  return c.json<ErrorResponse>(
    { status: 'error', message: 'Internal server error' },
    500
  );
});

type CurrentUser = {
  userId: string;
  username: string | undefined;
  /** True for anonymous players (browser id or stateless). */
  anonymous: boolean;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A browser-generated anonymous id: a UUID-shaped token, 1–64 chars. */
const isAnonId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(value);

/**
 * Logged-in user, anonymous player with a browser id, or undefined for a
 * fully stateless guest. `bodyAnonId` is the `anonId` field of a POST
 * body; GET requests carry the same id in the `x-embermarket-anon`
 * header instead.
 */
const getCurrentUser = async (
  c: Context,
  bodyAnonId?: unknown
): Promise<CurrentUser | undefined> => {
  const userId = context.userId;
  if (userId) {
    let username = context.username;
    if (!username) {
      try {
        username = await reddit.getCurrentUsername();
      } catch (error) {
        console.error('Failed to resolve current username:', error);
        username = undefined;
      }
    }
    return { userId, username, anonymous: false };
  }
  const headerAnonId = c.req.header('x-embermarket-anon');
  const anonId = isAnonId(bodyAnonId)
    ? bodyAnonId
    : isAnonId(headerAnonId)
      ? headerAnonId
      : undefined;
  if (anonId === undefined) {
    return undefined;
  }
  return { userId: `anon:${anonId}`, username: 'Anonymous', anonymous: true };
};

/** Snoovatar URL, best-effort — falls back to undefined on any failure. */
const getSnoovatar = async (
  username: string
): Promise<string | undefined> => {
  if (username === 'Anonymous') {
    return undefined;
  }
  try {
    return await reddit.getSnoovatarUrl(username);
  } catch (error) {
    console.error(`Failed to fetch snoovatar for u/${username}:`, error);
    return undefined;
  }
};

/** Today's market with live prices, from the seeded chart + counters. */
const buildMarketDay = (date: string, state: MarketState): MarketDay => {
  const seed = getDailyMarketSeed(date);
  return {
    ...seed,
    steps: state.steps,
    goods: seed.goods.map((good) => ({
      ...good,
      livePrice: livePrice({
        open: good.open,
        driftPerStep: good.driftPerStep,
        steps: state.steps,
        netBuys: state.net[good.good] ?? 0,
      }),
      netBuys: state.net[good.good] ?? 0,
    })),
  };
};

/** Live prices as a lookup, for wealth math. */
const livePricesOf = (market: MarketDay): Record<GoodId, number> => {
  const prices = emptyHoldings();
  for (const good of market.goods) {
    prices[good.good] = good.livePrice;
  }
  return prices;
};

/** Rebuild a full GameResult from a finished play record + live standings. */
const buildResult = (args: {
  record: PlayRecord;
  date: string;
  rank: number | undefined;
  totalPlayers: number;
  bestStreak: number;
}): GameResult => ({
  score: args.record.score,
  wealth: args.record.wealth,
  coins: args.record.coins,
  holdings: args.record.holdings,
  trades: args.record.trades,
  timeMs: args.record.timeMs,
  perfect: isPerfectWealth(args.record.wealth),
  rank: args.rank,
  totalPlayers: args.totalPlayers,
  streak: args.record.streak,
  bestStreak: args.bestStreak,
  flairEarned: args.record.flairEarned,
  flairAwarded: args.record.flairAwarded,
  shareText: buildShareText({
    gameNumber: gameNumberForDate(args.date),
    score: args.record.score,
    wealth: args.record.wealth,
    streak: args.record.streak,
    difficulty: getDailyMarketSeed(args.date).difficulty,
    perfect: isPerfectWealth(args.record.wealth),
  }),
});

const badRequest = (message: string): ErrorResponse => ({
  status: 'error',
  message,
});

const parseHoldings = (value: unknown): Holdings | undefined => {
  if (!isRecord(value)) {
    return undefined;
  }
  const holdings = emptyHoldings();
  for (const good of GOOD_IDS) {
    const count = value[good];
    if (
      typeof count !== 'number' ||
      !Number.isInteger(count) ||
      count < 0
    ) {
      return undefined;
    }
    holdings[good] = count;
  }
  return holdings;
};

const parseTradeRequest = (body: unknown): TradeRequest | undefined => {
  if (!isRecord(body)) {
    return undefined;
  }
  const good =
    typeof body.good === 'string'
      ? GOOD_IDS.find((id) => id === body.good)
      : undefined;
  const side =
    body.side === 'buy' || body.side === 'sell' ? body.side : undefined;
  if (good === undefined || side === undefined) {
    return undefined;
  }
  const coins =
    typeof body.coins === 'number' &&
    Number.isInteger(body.coins) &&
    body.coins >= 0
      ? body.coins
      : undefined;
  const holdings =
    body.holdings === undefined ? undefined : parseHoldings(body.holdings);
  if (body.holdings !== undefined && holdings === undefined) {
    return undefined;
  }
  const tradesUsed =
    typeof body.tradesUsed === 'number' &&
    Number.isInteger(body.tradesUsed) &&
    body.tradesUsed >= 0 &&
    body.tradesUsed <= TRADES_PER_DAY
      ? body.tradesUsed
      : undefined;
  return {
    good,
    side,
    anonId: isAnonId(body.anonId) ? body.anonId : undefined,
    coins,
    holdings,
    tradesUsed,
  };
};

const parseRingRequest = (body: unknown): RingRequest | undefined => {
  if (!isRecord(body)) {
    return undefined;
  }
  const coins =
    typeof body.coins === 'number' && Number.isInteger(body.coins) && body.coins >= 0
      ? body.coins
      : undefined;
  const holdings =
    body.holdings === undefined ? undefined : parseHoldings(body.holdings);
  if (body.holdings !== undefined && holdings === undefined) {
    return undefined;
  }
  const elapsedMs =
    typeof body.elapsedMs === 'number' &&
    Number.isFinite(body.elapsedMs) &&
    body.elapsedMs >= 0
      ? body.elapsedMs
      : undefined;
  return {
    coins,
    holdings,
    trades: undefined,
    elapsedMs,
    anonId: isAnonId(body.anonId) ? body.anonId : undefined,
  };
};

const readJsonBody = async (c: Context): Promise<unknown> => {
  try {
    return await c.req.json();
  } catch {
    return undefined;
  }
};

// ---------------------------------------------------------------------------
// GET /api/today — today's market, live prices, purse, and player snapshot
// ---------------------------------------------------------------------------

api.get('/today', async (c) => {
  const date = utcDateString();
  const user = await getCurrentUser(c);
  const state = await getMarketState(date);
  const market = buildMarketDay(date, state);
  const tape = await getTape(date);
  const mood = moodFromCounts(state.buys, state.sells);
  const seed = getDailyMarketSeed(date);
  if (!user) {
    // Stateless guest: fresh purse, nothing persisted.
    return c.json<TodayResponse>({
      type: 'today',
      date,
      gameNumber: seed.gameNumber,
      dayInCycle: seed.dayInCycle,
      difficulty: seed.difficulty,
      market,
      coins: 100,
      holdings: emptyHoldings(),
      tradesUsed: 0,
      tradesLeft: TRADES_PER_DAY,
      trades: [],
      alreadyPlayed: false,
      previousResult: undefined,
      username: undefined,
      anonymous: true,
      streak: 0,
      stats: emptyPlayerStats,
      tape,
      mood,
    });
  }
  const record = await getPlay(user.userId, date);
  const loggedIn = !user.anonymous;
  const [streak, stats] = loggedIn
    ? await Promise.all([getStreak(user.userId), getStats(user.userId)])
    : [undefined, undefined];
  const playerStats =
    streak !== undefined && stats !== undefined
      ? toPlayerStats(streak, stats)
      : emptyPlayerStats;
  const currentStreak = streak?.current ?? 0;
  if (!record || !record.finished) {
    return c.json<TodayResponse>({
      type: 'today',
      date,
      gameNumber: seed.gameNumber,
      dayInCycle: seed.dayInCycle,
      difficulty: seed.difficulty,
      market,
      coins: record?.coins ?? 100,
      holdings: record?.holdings ?? emptyHoldings(),
      tradesUsed: record?.tradesUsed ?? 0,
      tradesLeft: TRADES_PER_DAY - (record?.tradesUsed ?? 0),
      trades: record?.trades ?? [],
      alreadyPlayed: false,
      previousResult: undefined,
      username: user.username,
      anonymous: user.anonymous,
      streak: currentStreak,
      stats: playerStats,
      tape,
      mood,
    });
  }
  const [rank, totalPlayers] = await Promise.all([
    getLeaderboardRank(date, user.userId),
    getLeaderboardSize(date),
  ]);
  return c.json<TodayResponse>({
    type: 'today',
    date,
    gameNumber: seed.gameNumber,
    dayInCycle: seed.dayInCycle,
    difficulty: seed.difficulty,
    market,
    coins: record.coins,
    holdings: record.holdings,
    tradesUsed: record.tradesUsed,
    tradesLeft: 0,
    trades: record.trades,
    alreadyPlayed: true,
    previousResult: buildResult({
      record,
      date,
      rank,
      totalPlayers,
      bestStreak: streak?.best ?? record.streak,
    }),
    username: user.username,
    anonymous: user.anonymous,
    streak: currentStreak,
    stats: playerStats,
    tape,
    mood,
  });
});

// ---------------------------------------------------------------------------
// POST /api/trade — buy or sell 1 unit at the live price
// ---------------------------------------------------------------------------

api.post('/trade', async (c) => {
  const body = await readJsonBody(c);
  const parsed = parseTradeRequest(body);
  if (!parsed) {
    return c.json<ErrorResponse>(
      badRequest('Invalid trade request: expected {good, side}'),
      400
    );
  }
  const date = utcDateString();
  const user = await getCurrentUser(c, parsed.anonId);
  const state = await getMarketState(date);
  const market = buildMarketDay(date, state);
  const good = market.goods.find((entry) => entry.good === parsed.good);
  if (good === undefined) {
    return c.json<ErrorResponse>(badRequest('Unknown good'), 400);
  }
  const price = good.livePrice;

  // Persistent players (logged-in or anonymous with a browser id) are
  // validated against their stored record. Stateless guests are
  // validated against the purse + holdings they report — the server
  // never trusts a price, only the state the client claims, and the
  // trade still moves the market either way.
  let coins: number;
  let holdings: Holdings;
  let tradesUsed: number;
  let record: PlayRecord | undefined;
  if (user) {
    record = (await getPlay(user.userId, date)) ?? newPlayRecord();
    if (record.finished) {
      return c.json<ErrorResponse>(
        badRequest('You already rang the bell today'),
        400
      );
    }
    coins = record.coins;
    holdings = record.holdings;
    tradesUsed = record.tradesUsed;
  } else {
    coins = parsed.coins ?? 100;
    holdings = parsed.holdings ?? emptyHoldings();
    tradesUsed = parsed.tradesUsed ?? 0;
  }

  if (tradesUsed >= TRADES_PER_DAY) {
    return c.json<ErrorResponse>(
      badRequest('No trades left today — ring the bell to settle'),
      400
    );
  }
  if (parsed.side === 'buy' && coins < price) {
    return c.json<ErrorResponse>(
      badRequest(
        `Not enough coins for that — ${goodById(parsed.good).name} costs ${price} and your purse holds ${coins}`
      ),
      400
    );
  }
  if (parsed.side === 'sell' && (holdings[parsed.good] ?? 0) < 1) {
    return c.json<ErrorResponse>(
      badRequest(`You hold no ${goodById(parsed.good).name} to sell`),
      400
    );
  }

  // The trade happens at the pre-trade price; the counters move after.
  const at = Date.now();
  const newState = await applyMarketTrade({
    date,
    good: parsed.good,
    side: parsed.side,
    price,
    at,
  });
  const newMarket = buildMarketDay(date, newState);
  const newTape = await getTape(date);
  const newMood = moodFromCounts(newState.buys, newState.sells);

  const newCoins = parsed.side === 'buy' ? coins - price : coins + price;
  const newHoldings: Holdings = { ...holdings };
  newHoldings[parsed.good] =
    (newHoldings[parsed.good] ?? 0) + (parsed.side === 'buy' ? 1 : -1);
  const newTradesUsed = tradesUsed + 1;

  if (user && record) {
    record.coins = newCoins;
    record.holdings = newHoldings;
    record.tradesUsed = newTradesUsed;
    record.trades = [
      ...record.trades,
      { good: parsed.good, side: parsed.side, price, at },
    ];
    await savePlay(user.userId, date, record);
  }

  return c.json<TradeResponse>({
    type: 'trade',
    good: parsed.good,
    side: parsed.side,
    price,
    coins: newCoins,
    holdings: newHoldings,
    tradesUsed: newTradesUsed,
    tradesLeft: TRADES_PER_DAY - newTradesUsed,
    market: newMarket,
    tape: newTape,
    mood: newMood,
  });
});

// ---------------------------------------------------------------------------
// POST /api/ring — settle at live prices: wealth, score, rank, streak
// ---------------------------------------------------------------------------

api.post('/ring', async (c) => {
  const body = await readJsonBody(c);
  const parsed = parseRingRequest(body);
  if (!parsed) {
    return c.json<ErrorResponse>(
      badRequest('Invalid ring request'),
      400
    );
  }
  const date = utcDateString();
  const user = await getCurrentUser(c, parsed.anonId);
  const state = await getMarketState(date);
  const market = buildMarketDay(date, state);
  const prices = livePricesOf(market);
  const elapsedMs = parsed.elapsedMs ?? 0;

  if (!user) {
    // Stateless guest: scored from the reported purse + holdings.
    const coins = parsed.coins ?? 100;
    const holdings = parsed.holdings ?? emptyHoldings();
    const wealth = wealthOf(coins, holdings, prices);
    const score = scoreForWealth(wealth);
    const perfect = isPerfectWealth(wealth);
    return c.json<RingResponse>({
      type: 'ring',
      score,
      wealth,
      perfect,
      finished: true,
      result: {
        score,
        wealth,
        coins,
        holdings,
        trades: [],
        timeMs: elapsedMs,
        perfect,
        rank: undefined,
        totalPlayers: await getLeaderboardSize(date),
        streak: 0,
        bestStreak: 0,
        flairEarned: undefined,
        flairAwarded: false,
        shareText: buildShareText({
          gameNumber: gameNumberForDate(date),
          score,
          wealth,
          streak: 0,
          difficulty: getDailyMarketSeed(date).difficulty,
          perfect,
        }),
      },
      stats: undefined,
    });
  }

  const record = (await getPlay(user.userId, date)) ?? newPlayRecord();
  if (record.finished) {
    return c.json<ErrorResponse>(
      badRequest("You have already rung the bell today"),
      400
    );
  }
  const wealth = wealthOf(record.coins, record.holdings, prices);
  const score = scoreForWealth(wealth);
  const perfect = isPerfectWealth(wealth);
  const finishedAt = Date.now();
  const username = user.username ?? 'unknown';
  const loggedIn = !user.anonymous;

  let newStreak: StreakRecord | undefined;
  let newStats: StatsRecord | undefined;
  let newBest = record.streak;
  if (loggedIn) {
    const [streak, stats] = await Promise.all([
      getStreak(user.userId),
      getStats(user.userId),
    ]);
    const current = nextStreak({
      lastPlayed: streak.lastPlayed,
      current: streak.current,
      date,
    });
    newBest = Math.max(streak.best, current);
    newStreak = { current, best: newBest, lastPlayed: date };
    newStats = {
      games: stats.games + 1,
      totalScore: stats.totalScore + score,
      totalWealth: stats.totalWealth + wealth,
      perfectDays: stats.perfectDays + (perfect ? 1 : 0),
    };
  }

  const flair = loggedIn
    ? await awardStreakFlair({
        subredditName: context.subredditName,
        username: user.username,
        streak: newStreak?.current ?? 0,
      })
    : { flairEarned: undefined, flairAwarded: false };

  record.finished = true;
  record.score = score;
  record.wealth = wealth;
  record.timeMs = elapsedMs;
  record.finishedAt = finishedAt;
  record.streak = newStreak?.current ?? 0;
  record.flairEarned = flair.flairEarned;
  record.flairAwarded = flair.flairAwarded;
  await Promise.all([
    savePlay(user.userId, date, record),
    addLeaderboardEntry(
      date,
      user.userId,
      score,
      wealth,
      finishedAt,
      username
    ),
    ...(loggedIn && newStreak && newStats
      ? [
          saveStreak(user.userId, newStreak),
          saveStats(user.userId, newStats),
          updateStreakLeaderboard(user.userId, newBest, username),
        ]
      : []),
  ]);
  const [rank, totalPlayers] = await Promise.all([
    getLeaderboardRank(date, user.userId),
    getLeaderboardSize(date),
  ]);
  return c.json<RingResponse>({
    type: 'ring',
    score,
    wealth,
    perfect,
    finished: true,
    result: buildResult({
      record,
      date,
      rank,
      totalPlayers,
      bestStreak: newBest,
    }),
    // The client shows stats from its mount-time /today snapshot, so the
    // finish response must carry the post-game stats — otherwise the result
    // screen keeps showing the pre-game (all-zero, for a first game) values.
    stats:
      loggedIn && newStreak && newStats
        ? toPlayerStats(newStreak, newStats)
        : undefined,
  });
});

// ---------------------------------------------------------------------------
// GET /api/leaderboard — today's top 10 + the caller's own entry
// ---------------------------------------------------------------------------

api.get('/leaderboard', async (c) => {
  const date = utcDateString();
  const [top, totalPlayers, user] = await Promise.all([
    getTopEntries(date, 10),
    getLeaderboardSize(date),
    getCurrentUser(c),
  ]);
  const entries: LeaderboardEntry[] = await Promise.all(
    top.map(async (entry, index) => ({
      rank: index + 1,
      username: entry.username,
      score: entry.score,
      wealth: entry.wealth,
      snoovatar: await getSnoovatar(entry.username),
    }))
  );
  let me: LeaderboardEntry | undefined;
  if (user && !top.some((entry) => entry.userId === user.userId)) {
    const [meta, rank] = await Promise.all([
      getLeaderboardMeta(date, user.userId),
      getLeaderboardRank(date, user.userId),
    ]);
    if (meta && rank !== undefined) {
      me = {
        rank,
        username: meta.username,
        score: meta.score,
        wealth: meta.wealth,
        snoovatar: await getSnoovatar(meta.username),
      };
    }
  }
  return c.json<LeaderboardResponse>({
    type: 'leaderboard',
    date,
    entries,
    me,
    totalPlayers,
  });
});

// ---------------------------------------------------------------------------
// GET /api/leaderboard/streaks — all-time top 10 by best streak
// ---------------------------------------------------------------------------

api.get('/leaderboard/streaks', async (c) => {
  const top = await getTopStreaks(10);
  const entries = await Promise.all(
    top.map(async (entry, index) => ({
      rank: index + 1,
      username: entry.username,
      bestStreak: entry.bestStreak,
      snoovatar: await getSnoovatar(entry.username),
    }))
  );
  return c.json<StreakLeaderboardResponse>({
    type: 'streak-leaderboard',
    entries,
  });
});

// ---------------------------------------------------------------------------
// GET /api/stats — the caller's stats (zeros for anonymous users)
// ---------------------------------------------------------------------------

api.get('/stats', async (c) => {
  const user = await getCurrentUser(c);
  if (!user || user.anonymous) {
    return c.json<StatsResponse>({ type: 'stats', stats: emptyPlayerStats });
  }
  const [streak, stats] = await Promise.all([
    getStreak(user.userId),
    getStats(user.userId),
  ]);
  return c.json<StatsResponse>({
    type: 'stats',
    stats: toPlayerStats(streak, stats),
  });
});

// ---------------------------------------------------------------------------
// GET /api/yesterday — yesterday's closes + the caller's yesterday wealth
// ---------------------------------------------------------------------------

api.get('/yesterday', async (c) => {
  const today = utcDateString();
  const date = addDays(today, -1);
  const seed = getDailyMarketSeed(date);
  const todaySeed = getDailyMarketSeed(today);
  // Yesterday's closes are today's opens: the last close of the 7-day
  // history is the day's open by construction.
  const closes = todaySeed.goods.map((good) => ({
    good: good.good,
    name: good.name,
    close: good.open,
  }));
  const user = await getCurrentUser(c);
  let myWealth: number | undefined;
  let myScore: number | undefined;
  let played = false;
  if (user) {
    const record = await getPlay(user.userId, date);
    if (record?.finished) {
      myWealth = record.wealth;
      myScore = record.score;
      played = true;
    }
  }
  return c.json<YesterdayResponse>({
    type: 'yesterday',
    date,
    gameNumber: seed.gameNumber,
    difficulty: seed.difficulty,
    closes,
    myWealth,
    myScore,
    played,
  });
});

// ---------------------------------------------------------------------------
// POST /api/share-comment — post the result as a comment on the current post
// ---------------------------------------------------------------------------

api.post('/share-comment', async (c) => {
  const postId = context.postId;
  if (!postId) {
    return c.json<ErrorResponse>(
      badRequest('This action requires opening the game from a post'),
      400
    );
  }
  const body = await readJsonBody(c);
  if (
    !isRecord(body) ||
    typeof body.text !== 'string' ||
    body.text.trim().length === 0
  ) {
    return c.json<ErrorResponse>(
      badRequest('Share text must be a non-empty string'),
      400
    );
  }
  const text = body.text.trim();
  if (!context.userId) {
    return c.json<ShareCommentResponse>({
      type: 'share-comment',
      ok: false,
      reason: 'Log in to Reddit to share your result as a comment.',
      commentId: undefined,
      pinned: false,
    });
  }
  try {
    // Best-effort: the share lands as a reply to the pinned discussion
    // comment when one exists, and falls back to a top-level comment on
    // the post when pinning failed — the share must never break.
    const pinnedId = await ensurePinnedComment(postId, PINNED_COMMENT_TEXT);
    const comment = await reddit.submitComment({
      id: pinnedId ?? postId,
      text,
      runAs: 'USER',
    });
    return c.json<ShareCommentResponse>({
      type: 'share-comment',
      ok: true,
      reason: undefined,
      commentId: comment.id,
      pinned: pinnedId !== undefined,
    });
  } catch (error) {
    // Never a 500: the client falls back to clipboard copy on ok:false.
    console.error('Failed to post share comment:', error);
    const reason =
      error instanceof Error
        ? error.message
        : 'Could not post the comment.';
    return c.json<ShareCommentResponse>({
      type: 'share-comment',
      ok: false,
      reason,
      commentId: undefined,
      pinned: false,
    });
  }
});

// ---------------------------------------------------------------------------
// POST /api/subscribe — subscribe the caller to this subreddit
// ---------------------------------------------------------------------------

api.post('/subscribe', async (c) => {
  if (!context.userId) {
    return c.json<SubscribeResponse>({
      type: 'subscribe',
      ok: false,
      reason: 'Log in to Reddit to subscribe.',
    });
  }
  try {
    await reddit.subscribeToCurrentSubreddit();
    return c.json<SubscribeResponse>({
      type: 'subscribe',
      ok: true,
      reason: undefined,
    });
  } catch (error) {
    console.error('Failed to subscribe to subreddit:', error);
    const reason =
      error instanceof Error ? error.message : 'Could not subscribe.';
    return c.json<SubscribeResponse>({
      type: 'subscribe',
      ok: false,
      reason,
    });
  }
});

// ---------------------------------------------------------------------------
// GET /api/splash — light payload for the inline (feed) view
// ---------------------------------------------------------------------------

api.get('/splash', async (c) => {
  const date = utcDateString();
  const user = await getCurrentUser(c);
  const [state, topScore, totalPlayers] = await Promise.all([
    getMarketState(date),
    getTopScore(date),
    getLeaderboardSize(date),
  ]);
  const seed = getDailyMarketSeed(date);
  const mood = moodFromCounts(state.buys, state.sells);
  if (!user) {
    return c.json<SplashResponse>({
      type: 'splash',
      date,
      gameNumber: gameNumberForDate(date),
      difficulty: seed.difficulty,
      played: false,
      score: undefined,
      topScore,
      totalPlayers,
      streak: 0,
      moodLabel: mood.label,
    });
  }
  const record = await getPlay(user.userId, date);
  const played = record?.finished ?? false;
  const streak = user.anonymous
    ? 0
    : (await getStreak(user.userId)).current;
  return c.json<SplashResponse>({
    type: 'splash',
    date,
    gameNumber: gameNumberForDate(date),
    difficulty: seed.difficulty,
    played,
    score: played ? record?.score : undefined,
    topScore,
    totalPlayers,
    streak,
    moodLabel: mood.label,
  });
});
