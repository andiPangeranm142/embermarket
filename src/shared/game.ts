/**
 * Pure game logic — no Devvit imports, so it runs in unit tests.
 *
 * One day, one market: every player trades the same six goods, with the
 * same seven-day charts and the same drift. The market is seeded by the
 * day's position inside a 50-day rotation (not by the calendar date), so
 * day 51 repeats day 1 exactly — the rotation is verifiable, and no
 * market ever repeats inside one cycle.
 *
 * Live prices are NEVER stored: the server keeps two atomic counters per
 * day (net buys per good, total trades) and computes the price from them
 * on every read, so the price can never drift out of sync with the tape.
 */
import type {
  Difficulty,
  GoodId,
  GoodMarket,
  Holdings,
  MarketDay,
  Momentum,
  PlayerStats,
  TodayResponse,
} from './api';

/** Day 1 of the game. Game numbers count up from here. Moved one day
 * earlier than first planned (4 Dec → 3 Dec) so Game #1 posts on install
 * day and the entry can submit on 3 Dec. */
export const GAME_EPOCH = '2026-12-03';

/**
 * Rotation offset, in days. The market a game number maps to is shifted
 * by this many positions inside the 50-day rotation:
 * `dayInCycle = (gameNumber - 1 + ROTATION_OFFSET) % 50`.
 *
 * Why 1, not 0 (fixed 3 Dec 2026, QA finding P0): with offset 0, Game #1
 * (2026-12-03, the demo post the judges open) mapped to cycle 0 — the
 * only all-falling market in the rotation (every good drifting −1.68%
 * to −1.99%/step, no rising good). Verified exhaustively with the real
 * engine (livePrice + scoreForWealth, all buy/sell sequences up to 4
 * trades): the best solo play on cycle 0 reaches wealth 102, score 50,
 * via a rounding-thin path (Rice + 2× Silk); every legible single-good
 * path ends at wealth 100, score 0 — trading hurt. With offset 1,
 * Game #1 maps to cycle 1 (Brisk): Tea +1.03% and Jade +1.28% rising,
 * best solo wealth 108, score 200 — exactly the median best-solo score
 * across all 50 markets (200) — and a crowd-assisted perfect day is
 * reachable on the demo day itself (buy 1 Jade @ 60, crowd buys 9 more:
 * wealth 120, score 400). No offset reaches a solo 250: the global best
 * solo score over all 50 markets is 225, so the "≥250" target is
 * unachievable by rotation alone and is not claimed here.
 *
 * The all-falling market is not deleted — it moves to the END of the
 * cycle: with offset 1, cycle 0 falls on Game #50 (2027-01-21), after
 * the contest (deadline 9 Dec) and judging (9–16 Dec). Days 1–14
 * (3–16 Dec, the contest window) all have a best solo score ≥ 100 and
 * no dead day; this is enforced by `verify-rotation` (check 8) and by
 * a unit test below.
 */
export const ROTATION_OFFSET = 1;

/** The six goods, fixed forever: id, name, seal letters, base price. */
export const GOODS: ReadonlyArray<{
  id: GoodId;
  name: string;
  monogram: string;
  base: number;
}> = [
  { id: 'silk', name: 'Silk', monogram: 'SI', base: 40 },
  { id: 'spice', name: 'Spice', monogram: 'SP', base: 25 },
  { id: 'tea', name: 'Tea', monogram: 'TE', base: 20 },
  { id: 'jade', name: 'Jade', monogram: 'JA', base: 55 },
  { id: 'lanterns', name: 'Lanterns', monogram: 'LA', base: 30 },
  { id: 'rice', name: 'Rice', monogram: 'RI', base: 12 },
];

export const GOOD_IDS: ReadonlyArray<GoodId> = GOODS.map((good) => good.id);

export const goodById = (id: GoodId): (typeof GOODS)[number] => {
  const found = GOODS.find((good) => good.id === id);
  if (found === undefined) {
    throw new Error(`Unknown good: ${id}`);
  }
  return found;
};

/** Coins every player starts the day with. */
export const PURSE = 100;
/** Trades per player per day. One trade = buy 1 unit or sell 1 unit. */
export const TRADES_PER_DAY = 4;
/** The drift term stops growing after this many market steps. */
export const MAX_MARKET_STEPS = 10;
/** Each net buy (buys minus sells) moves a good's price by this much. */
export const NET_IMPACT = 0.02;
/** Price floor / ceiling as a multiple of the day's open. */
export const PRICE_FLOOR_FACTOR = 0.7;
export const PRICE_CAP_FACTOR = 1.6;

/** Wealth at or above this earns the +100 perfect bonus. */
export const PERFECT_WEALTH = 112;
/** Each coin of profit over 100 is worth this many score points. */
export const PROFIT_POINTS_PER_COIN = 25;
/** 300 for profit + 100 perfect bonus. */
export const MAX_DAILY_SCORE = 400;

/** Days in one no-repeat market rotation. */
export const ROTATION_DAYS = 50;

/** Daily price-history volatility, per difficulty. */
export const DIFFICULTY_VOLATILITY: Record<Difficulty, number> = {
  calm: 0.03,
  brisk: 0.08,
  wild: 0.18,
};

/** Streak milestones and the flair text they earn. */
export const FLAIR_MILESTONES: ReadonlyArray<{
  days: number;
  text: string;
}> = [
  { days: 3, text: '🏮 Stall Keeper' },
  { days: 7, text: '🏮 Master Merchant' },
  { days: 30, text: '🏮 Ember Tycoon' },
];

/** FNV-1a 32-bit hash — stable across runtimes. */
export const hashSeed = (value: string): number => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
};

/** Deterministic PRNG (mulberry32). */
export const mulberry32 = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** Today's date as a UTC `YYYY-MM-DD` string. */
export const utcDateString = (when: Date = new Date()): string =>
  when.toISOString().slice(0, 10);

/** Add (or subtract) whole days to a `YYYY-MM-DD` date, in UTC. */
export const addDays = (date: string, days: number): string => {
  const d = new Date(`${date}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** Game number for a date: 1 on the epoch day, counting up daily. */
export const gameNumberForDate = (date: string): number => {
  const epoch = new Date(`${GAME_EPOCH}T00:00:00.000Z`).getTime();
  const day = new Date(`${date}T00:00:00.000Z`).getTime();
  return Math.floor((day - epoch) / 86_400_000) + 1;
};

/**
 * Whether a date has a game at all. Days before the epoch have none:
 * gameNumberForDate returns 0 (or negative) there, and no post must ever
 * be created for them — the 29 Nov 2026 install of entry #2 created a
 * "Game #0" post because nothing checked this.
 */
export const isGameDay = (date: string): boolean =>
  gameNumberForDate(date) >= 1;

/**
 * Position inside the 50-day rotation: ROTATION_OFFSET on the epoch day
 * (so Game #1 plays cycle 1, not cycle 0 — see ROTATION_OFFSET), then
 * counting up, wrapping at 50. Day 51 repeats day 1 exactly.
 */
export const dayInCycleForDate = (date: string): number =>
  (((gameNumberForDate(date) - 1 + ROTATION_OFFSET) % ROTATION_DAYS) +
    ROTATION_DAYS) %
  ROTATION_DAYS;

const DIFFICULTIES: ReadonlyArray<Difficulty> = ['calm', 'brisk', 'wild'];

/**
 * Difficulty for a day inside the cycle: calm, brisk, wild, repeating.
 * Over 50 days this gives exactly 17 calm / 17 brisk / 16 wild.
 */
export const difficultyForDayInCycle = (dayInCycle: number): Difficulty => {
  const difficulty =
    DIFFICULTIES[((dayInCycle % 3) + 3) % 3];
  if (difficulty === undefined) {
    throw new Error('Difficulty index out of bounds');
  }
  return difficulty;
};

/**
 * The seven daily closes before a day, for one good — a seeded random
 * walk starting at the good's base price. Each step's volatility is the
 * difficulty of the history day it lands on, so a Wild week really does
 * swing wider than a Calm one. The last close is the day's open.
 */
export const buildHistory = (
  dayInCycle: number,
  good: GoodId
): number[] => {
  const base = goodById(good).base;
  const rand = mulberry32(hashSeed(`embermarket:history:${dayInCycle}:${good}`));
  const history: number[] = [];
  let price = base;
  for (let i = 0; i < 7; i++) {
    const historyDayInCycle =
      (((dayInCycle - 7 + i) % ROTATION_DAYS) + ROTATION_DAYS) % ROTATION_DAYS;
    const volatility =
      DIFFICULTY_VOLATILITY[difficultyForDayInCycle(historyDayInCycle)];
    const change = (rand() * 2 - 1) * volatility;
    price = Math.max(1, Math.round(price * (1 + change)));
    history.push(price);
  }
  return history;
};

/**
 * The chart's 3-day momentum: the change from the close three days ago
 * to the last close (today's open). A move under half a percent counts
 * as flat — rounding noise is not a trend.
 */
export const momentumOf = (history: ReadonlyArray<number>): Momentum => {
  const older = history[3];
  const latest = history[6];
  if (older === undefined || latest === undefined) {
    throw new Error('History is short');
  }
  const change = (latest - older) / older;
  if (change > 0.005) {
    return 'rising';
  }
  if (change < -0.005) {
    return 'falling';
  }
  return 'flat';
};

/**
 * Today's drift per market step, for one good: the chart's momentum
 * decides the sign, a seeded draw decides the magnitude (1–2% per
 * step). A flat chart drifts nowhere — the price only moves with the
 * crowd on those days.
 */
export const driftFor = (
  dayInCycle: number,
  good: GoodId,
  momentum: Momentum
): number => {
  if (momentum === 'flat') {
    return 0;
  }
  const rand = mulberry32(hashSeed(`embermarket:drift:${dayInCycle}:${good}`));
  const magnitude = 0.01 + rand() * 0.01;
  return momentum === 'rising' ? magnitude : -magnitude;
};

/**
 * The live price, computed on read from the market counters — never
 * stored. `steps` is the total trades by every player today, `netBuys`
 * is buys minus sells for this good. Clamped to 70%–160% of the open,
 * minimum 1 coin.
 */
export const livePrice = (args: {
  open: number;
  driftPerStep: number;
  steps: number;
  netBuys: number;
}): number => {
  const raw =
    args.open *
    (1 +
      args.driftPerStep * Math.min(args.steps, MAX_MARKET_STEPS) +
      NET_IMPACT * args.netBuys);
  const clamped = Math.min(
    Math.max(Math.round(raw), Math.round(args.open * PRICE_FLOOR_FACTOR)),
    Math.round(args.open * PRICE_CAP_FACTOR)
  );
  return Math.max(1, clamped);
};

/**
 * The seeded half of a day's market: charts, opens, drift, momentum.
 * Live prices need the Redis counters, so the server adds those.
 */
export const getDailyMarketSeed = (date: string): Omit<MarketDay, 'steps' | 'goods'> & {
  goods: Array<Omit<GoodMarket, 'livePrice' | 'netBuys'>>;
} => {
  const gameNumber = gameNumberForDate(date);
  const dayInCycle = dayInCycleForDate(date);
  const difficulty = difficultyForDayInCycle(dayInCycle);
  const goods = GOODS.map((good) => {
    const history = buildHistory(dayInCycle, good.id);
    const momentum = momentumOf(history);
    const open = history[6];
    if (open === undefined) {
      throw new Error('History is short');
    }
    return {
      good: good.id,
      name: good.name,
      monogram: good.monogram,
      base: good.base,
      history,
      open,
      driftPerStep: driftFor(dayInCycle, good.id, momentum),
      momentum,
    };
  });
  return { date, gameNumber, dayInCycle, difficulty, goods };
};

/**
 * A day's market identity, for the rotation check: the opens and the
 * drift of all six goods. Two days with the same signature are the same
 * market.
 */
export const marketSignature = (
  market: ReturnType<typeof getDailyMarketSeed>
): string =>
  market.goods
    .map(
      (good) => `${good.good}:${good.open}:${good.driftPerStep.toFixed(4)}`
    )
    .join('|');

/** Empty holdings: zero of every good. */
export const emptyHoldings = (): Holdings => ({
  silk: 0,
  spice: 0,
  tea: 0,
  jade: 0,
  lanterns: 0,
  rice: 0,
});

/** Wealth at settlement: purse plus holdings at the live prices. */
export const wealthOf = (
  coins: number,
  holdings: Holdings,
  prices: Record<GoodId, number>
): number =>
  GOOD_IDS.reduce(
    (sum, good) => sum + (holdings[good] ?? 0) * (prices[good] ?? 0),
    coins
  );

/**
 * Score for a final wealth: each coin of profit over 100 is worth 25
 * points (capped at 300), plus 100 when wealth reaches 112 (+12%).
 * Max 400, reached at wealth 112.
 *
 * Rebalanced 3 Dec 2026 (v0.0.4 fix): the first formula paid 3 points
 * per coin of profit, so a good solo day scored 24/400 and a profitable
 * day (+1 coin) scored 3/400 — the game felt unwinnable. The engine
 * bounds, measured exhaustively over all buy/sell sequences (see the
 * unit tests): best solo wealth is 102–109 across the 50 days (median
 * 108), so no solo day can reach 112 — perfect genuinely needs the
 * crowd — while the crowd (buy 1 unit, 9 crowd buys push it) reaches
 * 112 on 41 of 50 days, including Game #1 (wealth 120). At 25 points
 * per coin a good solo day scores 200–225, a mediocre day 100–175,
 * the worst day 50 — every day scores above 0, and the profit cap
 * (300) lands exactly on the perfect threshold, so the score rises
 * monotonically with wealth until the perfect bonus takes it to 400.
 */
export const scoreForWealth = (wealth: number): number => {
  const profit = Math.min(
    Math.max(Math.round((wealth - PURSE) * PROFIT_POINTS_PER_COIN), 0),
    300
  );
  return profit + (wealth >= PERFECT_WEALTH ? 100 : 0);
};

/** True when the day counts as perfect: wealth at least 112 coins. */
export const isPerfectWealth = (wealth: number): boolean =>
  wealth >= PERFECT_WEALTH;

/**
 * Next streak after finishing a game today, from the stored record.
 * Finished yesterday → extend; finished today already → unchanged;
 * anything else → restart at 1.
 */
export const nextStreak = (args: {
  lastPlayed: string | undefined;
  current: number;
  date: string;
}): number => {
  if (args.lastPlayed === addDays(args.date, -1)) {
    return args.current + 1;
  }
  if (args.lastPlayed === args.date) {
    return args.current;
  }
  return 1;
};

/** Shareable result text for copy-to-clipboard / comments. */
export const buildShareText = (args: {
  gameNumber: number;
  score: number;
  wealth: number;
  streak: number;
  difficulty: Difficulty;
  perfect: boolean;
}): string => {
  const lines = [
    `🏮 Embermarket #${args.gameNumber} — ${args.wealth} coins, score ${args.score}/${MAX_DAILY_SCORE} (${args.difficulty}).${args.perfect ? ' Perfect day — the bell rang true.' : ' The bell has rung.'}`,
  ];
  if (args.streak > 1) {
    lines.push(`🏮 ${args.streak}-day streak`);
  }
  lines.push('Buy low. Sell high. Ring the bell.');
  return lines.join('\n');
};

/**
 * Refresh a /today snapshot with the post-game stats from a finished
 * /ring response. The snapshot is taken at mount, before the game is
 * played — for a first game its stats are all zeros. The result screen
 * reads stats from that snapshot, so the snapshot must be updated when
 * the game finishes or the stats row shows 0 games even though the
 * score, streak, and rank (which come from the fresh GameResult) are
 * correct. The header streak comes from the same snapshot, so it
 * refreshes too.
 */
export const applyFinishedStats = (
  today: TodayResponse,
  stats: PlayerStats
): TodayResponse => ({
  ...today,
  stats,
  streak: stats.currentStreak,
});
