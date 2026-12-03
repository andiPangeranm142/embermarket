/**
 * Redis persistence layer for Embermarket.
 *
 * Keys:
 * - play:{userId}:{date}  JSON PlayRecord (purse, holdings, trades, result)
 * - lb:{date}             sorted set userId -> composite score (see below)
 * - lbmeta:{date}         hash userId -> JSON LeaderboardMeta
 * - streak:{userId}       JSON StreakRecord (persists, no TTL)
 * - stats:{userId}        JSON StatsRecord (persists, no TTL)
 * - streaklb              sorted set userId -> best streak (all time)
 * - streakmeta            hash userId -> username
 * - posted:{date}         marker set by the scheduler once the daily post exists
 * - market:{date}:{good}:net   integer net buys for a good (INCRBY)
 * - market:{date}:steps   integer total trades today (INCRBY)
 * - market:{date}:buys / :sells  integers for the mood meter (INCRBY)
 * - tape:{date}           JSON array of the last 20 TapeEntry rows
 *
 * Daily keys expire after 48h. Streak/stats keys persist indefinitely.
 *
 * Leaderboard ordering is score desc, finish time asc. The sorted-set score
 * is a composite: `score * 1e13 - finishedAtMs`. The scale (1e13) exceeds any
 * realistic finish timestamp in ms (~1.8e12 in 2026), so the game score
 * always dominates the ordering and the earlier finisher wins ties. The
 * composite stays below 2^53 (max 400 * 1e13 = 4e15), so it is exact in a
 * double. The true score is also stored in lbmeta and is authoritative; the
 * composite is only ever decoded as a fallback if the meta entry is missing.
 *
 * The market counters are the only live-price state: the price is computed
 * from them on every read and never stored. The tape is a JSON string
 * (the Devvit Redis client has no list commands); a read-modify-write can
 * rarely drop a row when two trades land at the same instant — the tape is
 * a display, never the price, so a dropped row is cosmetic only.
 */
import { redis } from '@devvit/web/server';
import type { GoodId, Holdings, Mood, PlayerStats, TapeEntry, TradeRecord, TradeSide } from '../../shared/api';
import { GOOD_IDS, emptyHoldings } from '../../shared/game';

/** A player's day: in-progress state plus the finished result. */
export type PlayRecord = {
  finished: boolean;
  /** Final score (0 until the bell is rung). */
  score: number;
  /** Final wealth at the bell (0 until rung). */
  wealth: number;
  /** Coins in the purse right now. */
  coins: number;
  holdings: Holdings;
  tradesUsed: number;
  trades: TradeRecord[];
  timeMs: number;
  finishedAt: number | undefined;
  /** Streak after this game — stored at finish so /today can rebuild the result exactly. */
  streak: number;
  flairEarned: string | undefined;
  flairAwarded: boolean;
};

export type StreakRecord = {
  current: number;
  best: number;
  /** UTC date (YYYY-MM-DD) of the last finished game, if any. */
  lastPlayed: string | undefined;
};

export type StatsRecord = {
  games: number;
  totalScore: number;
  totalWealth: number;
  perfectDays: number;
};

export type LeaderboardMeta = {
  username: string;
  finishedAt: number;
  score: number;
  wealth: number;
};

export type TopEntry = {
  userId: string;
  score: number;
  wealth: number;
  username: string;
  finishedAt: number;
};

export type StreakTopEntry = {
  userId: string;
  username: string;
  bestStreak: number;
};

/** The live market counters for one day, read straight from Redis. */
export type MarketState = {
  net: Record<GoodId, number>;
  steps: number;
  buys: number;
  sells: number;
};

/** Daily keys live 48h — long enough for the next day's "yesterday" view. */
export const DAY_TTL_SECONDS = 48 * 60 * 60;

/** Composite-score scale for lb:{date}. See the header comment. */
const LEADERBOARD_SCALE = 10_000_000_000_000;

export const STREAK_LEADERBOARD_KEY = 'streaklb';
export const STREAK_META_KEY = 'streakmeta';

export const playKey = (userId: string, date: string): string =>
  `play:${userId}:${date}`;

export const leaderboardKey = (date: string): string => `lb:${date}`;

export const leaderboardMetaKey = (date: string): string => `lbmeta:${date}`;

export const streakKey = (userId: string): string => `streak:${userId}`;

export const statsKey = (userId: string): string => `stats:${userId}`;

export const postedKey = (date: string): string => `posted:${date}`;

export const marketNetKey = (date: string, good: GoodId): string =>
  `market:${date}:${good}:net`;

export const marketStepsKey = (date: string): string =>
  `market:${date}:steps`;

export const marketBuysKey = (date: string): string =>
  `market:${date}:buys`;

export const marketSellsKey = (date: string): string =>
  `market:${date}:sells`;

export const tapeKey = (date: string): string => `tape:${date}`;

// ---------------------------------------------------------------------------
// Stored-JSON parsing (defensive: corrupt data logs and falls back, never throws)
// ---------------------------------------------------------------------------

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const parseStoredJson = (raw: string | undefined, label: string): unknown => {
  if (raw === undefined) {
    return undefined;
  }
  try {
    // JSON.parse returns any; the declared unknown return type keeps it
    // untrusted until the per-type validators below narrow it.
    return JSON.parse(raw);
  } catch (error) {
    console.error(`Corrupt stored JSON for ${label}:`, error);
    return undefined;
  }
};

const parseHoldings = (value: unknown): Holdings => {
  const holdings = emptyHoldings();
  if (!isRecord(value)) {
    return holdings;
  }
  for (const good of GOOD_IDS) {
    const count = value[good];
    if (typeof count === 'number' && Number.isInteger(count) && count >= 0) {
      holdings[good] = count;
    }
  }
  return holdings;
};

const parseTrades = (value: unknown): TradeRecord[] => {
  if (!Array.isArray(value)) {
    return [];
  }
  const trades: TradeRecord[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) {
      continue;
    }
    const { side, price, at } = entry;
    const good =
      typeof entry.good === 'string'
        ? GOOD_IDS.find((id) => id === entry.good)
        : undefined;
    if (
      good === undefined ||
      (side !== 'buy' && side !== 'sell') ||
      typeof price !== 'number' ||
      typeof at !== 'number'
    ) {
      continue;
    }
    trades.push({ good, side, price, at });
  }
  return trades;
};

const parsePlayRecord = (raw: string | undefined): PlayRecord | undefined => {
  const parsed = parseStoredJson(raw, 'play record');
  if (parsed === undefined || !isRecord(parsed)) {
    return undefined;
  }
  const { finished, score, wealth, coins, tradesUsed, timeMs, finishedAt, streak } =
    parsed;
  if (
    typeof finished !== 'boolean' ||
    typeof score !== 'number' ||
    typeof wealth !== 'number' ||
    typeof coins !== 'number' ||
    typeof tradesUsed !== 'number' ||
    typeof timeMs !== 'number' ||
    typeof streak !== 'number'
  ) {
    return undefined;
  }
  if (finishedAt !== undefined && typeof finishedAt !== 'number') {
    return undefined;
  }
  const flairEarned =
    typeof parsed.flairEarned === 'string' ? parsed.flairEarned : undefined;
  return {
    finished,
    score,
    wealth,
    coins,
    holdings: parseHoldings(parsed.holdings),
    tradesUsed,
    trades: parseTrades(parsed.trades),
    timeMs,
    finishedAt: typeof finishedAt === 'number' ? finishedAt : undefined,
    streak,
    flairEarned,
    flairAwarded: parsed.flairAwarded === true,
  };
};

const parseStreakRecord = (raw: string | undefined): StreakRecord => {
  const parsed = parseStoredJson(raw, 'streak record');
  if (!isRecord(parsed)) {
    return emptyStreakRecord();
  }
  const { current, best, lastPlayed } = parsed;
  if (typeof current !== 'number' || typeof best !== 'number') {
    return emptyStreakRecord();
  }
  return {
    current,
    best,
    lastPlayed: typeof lastPlayed === 'string' ? lastPlayed : undefined,
  };
};

const parseStatsRecord = (raw: string | undefined): StatsRecord => {
  const parsed = parseStoredJson(raw, 'stats record');
  if (!isRecord(parsed)) {
    return emptyStatsRecord();
  }
  const { games, totalScore, totalWealth, perfectDays } = parsed;
  if (
    typeof games !== 'number' ||
    typeof totalScore !== 'number' ||
    typeof totalWealth !== 'number' ||
    typeof perfectDays !== 'number'
  ) {
    return emptyStatsRecord();
  }
  return { games, totalScore, totalWealth, perfectDays };
};

const parseLeaderboardMeta = (
  raw: string | undefined
): LeaderboardMeta | undefined => {
  const parsed = parseStoredJson(raw, 'leaderboard meta');
  if (!isRecord(parsed)) {
    return undefined;
  }
  const { username, finishedAt, score, wealth } = parsed;
  if (
    typeof username !== 'string' ||
    typeof finishedAt !== 'number' ||
    typeof score !== 'number' ||
    typeof wealth !== 'number'
  ) {
    return undefined;
  }
  return { username, finishedAt, score, wealth };
};

const parseTape = (raw: string | undefined): TapeEntry[] => {
  const parsed = parseStoredJson(raw, 'tape');
  if (!Array.isArray(parsed)) {
    return [];
  }
  const tape: TapeEntry[] = [];
  for (const entry of parsed) {
    if (!isRecord(entry)) {
      continue;
    }
    const { side, price, at } = entry;
    const good =
      typeof entry.good === 'string'
        ? GOOD_IDS.find((id) => id === entry.good)
        : undefined;
    if (
      good === undefined ||
      (side !== 'buy' && side !== 'sell') ||
      typeof price !== 'number' ||
      typeof at !== 'number'
    ) {
      continue;
    }
    tape.push({ side, good, price, at });
  }
  return tape;
};

// ---------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------

export const newPlayRecord = (): PlayRecord => ({
  finished: false,
  score: 0,
  wealth: 0,
  coins: 100,
  holdings: emptyHoldings(),
  tradesUsed: 0,
  trades: [],
  timeMs: 0,
  finishedAt: undefined,
  streak: 0,
  flairEarned: undefined,
  flairAwarded: false,
});

export const emptyStreakRecord = (): StreakRecord => ({
  current: 0,
  best: 0,
  lastPlayed: undefined,
});

export const emptyStatsRecord = (): StatsRecord => ({
  games: 0,
  totalScore: 0,
  totalWealth: 0,
  perfectDays: 0,
});

export const emptyPlayerStats: PlayerStats = {
  gamesPlayed: 0,
  avgScore: 0,
  bestStreak: 0,
  currentStreak: 0,
  perfectDays: 0,
  avgWealth: 0,
};

export const toPlayerStats = (
  streak: StreakRecord,
  stats: StatsRecord
): PlayerStats => ({
  gamesPlayed: stats.games,
  avgScore:
    stats.games > 0
      ? Math.round((stats.totalScore / stats.games) * 10) / 10
      : 0,
  bestStreak: streak.best,
  currentStreak: streak.current,
  perfectDays: stats.perfectDays,
  avgWealth:
    stats.games > 0
      ? Math.round((stats.totalWealth / stats.games) * 10) / 10
      : 0,
});

// ---------------------------------------------------------------------------
// Play records
// ---------------------------------------------------------------------------

export const getPlay = async (
  userId: string,
  date: string
): Promise<PlayRecord | undefined> =>
  parsePlayRecord(await redis.get(playKey(userId, date)));

export const savePlay = async (
  userId: string,
  date: string,
  record: PlayRecord
): Promise<void> => {
  const key = playKey(userId, date);
  await redis.set(key, JSON.stringify(record));
  await redis.expire(key, DAY_TTL_SECONDS);
};

// ---------------------------------------------------------------------------
// Streaks and stats (persist, no TTL)
// ---------------------------------------------------------------------------

export const getStreak = async (userId: string): Promise<StreakRecord> =>
  parseStreakRecord(await redis.get(streakKey(userId)));

export const saveStreak = async (
  userId: string,
  record: StreakRecord
): Promise<void> => {
  await redis.set(streakKey(userId), JSON.stringify(record));
};

export const getStats = async (userId: string): Promise<StatsRecord> =>
  parseStatsRecord(await redis.get(statsKey(userId)));

export const saveStats = async (
  userId: string,
  record: StatsRecord
): Promise<void> => {
  await redis.set(statsKey(userId), JSON.stringify(record));
};

// ---------------------------------------------------------------------------
// Daily leaderboard
// ---------------------------------------------------------------------------

export const addLeaderboardEntry = async (
  date: string,
  userId: string,
  score: number,
  wealth: number,
  finishedAt: number,
  username: string
): Promise<void> => {
  const composite = score * LEADERBOARD_SCALE - finishedAt;
  const key = leaderboardKey(date);
  const metaKey = leaderboardMetaKey(date);
  await redis.zAdd(key, { member: userId, score: composite });
  await redis.hSet(metaKey, {
    [userId]: JSON.stringify({
      username,
      finishedAt,
      score,
      wealth,
    } satisfies LeaderboardMeta),
  });
  await redis.expire(key, DAY_TTL_SECONDS);
  await redis.expire(metaKey, DAY_TTL_SECONDS);
};

/** Top N entries for a day, ordered score desc, finish time asc. */
export const getTopEntries = async (
  date: string,
  limit: number
): Promise<TopEntry[]> => {
  const rows = await redis.zRange(leaderboardKey(date), 0, limit - 1, {
    reverse: true,
    by: 'rank',
  });
  if (rows.length === 0) {
    return [];
  }
  const meta = await redis.hGetAll(leaderboardMetaKey(date));
  const entries: TopEntry[] = [];
  for (const row of rows) {
    const parsed = parseLeaderboardMeta(meta[row.member]);
    entries.push({
      userId: row.member,
      // Meta holds the authoritative score; the composite decode is only a
      // fallback for entries whose meta row is missing.
      score: parsed?.score ?? Math.round(row.score / LEADERBOARD_SCALE),
      wealth: parsed?.wealth ?? 0,
      username: parsed?.username ?? 'unknown',
      finishedAt: parsed?.finishedAt ?? 0,
    });
  }
  return entries;
};

/** 1-based rank for a day (score desc, finish time asc), if the user finished. */
export const getLeaderboardRank = async (
  date: string,
  userId: string
): Promise<number | undefined> => {
  const [ascendingRank, total] = await Promise.all([
    redis.zRank(leaderboardKey(date), userId),
    redis.zCard(leaderboardKey(date)),
  ]);
  if (ascendingRank === undefined) {
    return undefined;
  }
  return total - ascendingRank;
};

export const getLeaderboardSize = async (date: string): Promise<number> =>
  redis.zCard(leaderboardKey(date));

export const getTopScore = async (
  date: string
): Promise<number | undefined> => {
  const top = await getTopEntries(date, 1);
  return top[0]?.score;
};

export const getLeaderboardMeta = async (
  date: string,
  userId: string
): Promise<LeaderboardMeta | undefined> =>
  parseLeaderboardMeta(
    await redis.hGet(leaderboardMetaKey(date), userId)
  );

// ---------------------------------------------------------------------------
// All-time streak leaderboard
// ---------------------------------------------------------------------------

export const updateStreakLeaderboard = async (
  userId: string,
  bestStreak: number,
  username: string
): Promise<void> => {
  await redis.zAdd(STREAK_LEADERBOARD_KEY, {
    member: userId,
    score: bestStreak,
  });
  await redis.hSet(STREAK_META_KEY, { [userId]: username });
};

export const getTopStreaks = async (
  limit: number
): Promise<StreakTopEntry[]> => {
  const rows = await redis.zRange(STREAK_LEADERBOARD_KEY, 0, limit - 1, {
    reverse: true,
    by: 'rank',
  });
  if (rows.length === 0) {
    return [];
  }
  const meta = await redis.hGetAll(STREAK_META_KEY);
  return rows.map((row) => ({
    userId: row.member,
    username: meta[row.member] ?? 'unknown',
    bestStreak: row.score,
  }));
};

// ---------------------------------------------------------------------------
// Scheduler marker
// ---------------------------------------------------------------------------

export const isPosted = async (date: string): Promise<boolean> =>
  (await redis.get(postedKey(date))) !== undefined;

export const markPosted = async (date: string): Promise<void> => {
  const key = postedKey(date);
  await redis.set(key, '1');
  await redis.expire(key, DAY_TTL_SECONDS);
};

/**
 * Release a claim made by markPosted. Used when the post creation that
 * followed the claim fails, so a later run (or a moderator) can still
 * post that day instead of the day staying blocked with no post.
 */
export const unmarkPosted = async (date: string): Promise<void> => {
  await redis.del(postedKey(date));
};

// ---------------------------------------------------------------------------
// Live market counters + tape
// ---------------------------------------------------------------------------

const readCounter = async (key: string): Promise<number> => {
  const raw = await redis.get(key);
  if (raw === undefined) {
    return 0;
  }
  const value = Number.parseInt(raw, 10);
  return Number.isFinite(value) ? value : 0;
};

/** The market counters for a day: net buys per good, steps, buys, sells. */
export const getMarketState = async (date: string): Promise<MarketState> => {
  const netEntries = await Promise.all(
    GOOD_IDS.map(async (good) => {
      const value = await readCounter(marketNetKey(date, good));
      return [good, value] as const;
    })
  );
  const [steps, buys, sells] = await Promise.all([
    readCounter(marketStepsKey(date)),
    readCounter(marketBuysKey(date)),
    readCounter(marketSellsKey(date)),
  ]);
  return {
    net: Object.fromEntries(netEntries) as Record<GoodId, number>,
    steps,
    buys,
    sells,
  };
};

/**
 * Record one trade in the market counters (atomic INCRBY) and prepend it
 * to the tape. Returns the counters AFTER the trade. The price for the
 * trade itself is computed from the counters BEFORE this call.
 */
export const applyMarketTrade = async (args: {
  date: string;
  good: GoodId;
  side: TradeSide;
  price: number;
  at: number;
}): Promise<MarketState> => {
  const { date, good, side, price, at } = args;
  const delta = side === 'buy' ? 1 : -1;
  const [net, steps, buys, sells] = await Promise.all([
    redis.incrBy(marketNetKey(date, good), delta),
    redis.incrBy(marketStepsKey(date), 1),
    redis.incrBy(marketBuysKey(date), side === 'buy' ? 1 : 0),
    redis.incrBy(marketSellsKey(date), side === 'sell' ? 1 : 0),
  ]);
  await Promise.all([
    redis.expire(marketNetKey(date, good), DAY_TTL_SECONDS),
    redis.expire(marketStepsKey(date), DAY_TTL_SECONDS),
    redis.expire(marketBuysKey(date), DAY_TTL_SECONDS),
    redis.expire(marketSellsKey(date), DAY_TTL_SECONDS),
  ]);
  // Tape: read-modify-write of a JSON string (no list commands in the
  // Devvit Redis client). A concurrent trade can rarely drop a row; the
  // tape is a display only — the counters above are the price truth.
  const entry: TapeEntry = { side, good, price, at };
  try {
    const current = parseTape(await redis.get(tapeKey(date)));
    current.unshift(entry);
    const trimmed = current.slice(0, 20);
    await redis.set(tapeKey(date), JSON.stringify(trimmed));
    await redis.expire(tapeKey(date), DAY_TTL_SECONDS);
  } catch (error) {
    console.error(`Failed to append tape entry for ${date}:`, error);
  }
  const state = await getMarketState(date);
  // getMarketState re-reads; the incrBy returns above are authoritative
  // for the traded good, so prefer them if the re-read raced.
  state.net[good] = net;
  state.steps = steps;
  state.buys = buys;
  state.sells = sells;
  return state;
};

/** The market tape for a day, newest first (max 20 rows). */
export const getTape = async (date: string): Promise<TapeEntry[]> =>
  parseTape(await redis.get(tapeKey(date)));

/**
 * The market mood, computed from real trade counts — never hardcoded.
 * No trades yet: Calm. Buying clearly dominates: Buzzing. Selling
 * clearly dominates: Nervous. Anything in between: Calm.
 */
export const moodFromCounts = (buys: number, sells: number): Mood => {
  const total = buys + sells;
  const net = buys - sells;
  if (total === 0) {
    return { label: 'Calm', buys, sells, net };
  }
  const ratio = net / total;
  if (ratio >= 0.15) {
    return { label: 'Buzzing', buys, sells, net };
  }
  if (ratio <= -0.15) {
    return { label: 'Nervous', buys, sells, net };
  }
  return { label: 'Calm', buys, sells, net };
};
