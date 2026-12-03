/**
 * Shared API contract between the Devvit server (Hono routes) and the
 * React client. The server owns the daily market, all prices, and all
 * scoring; the client never prices a trade itself — it asks the server,
 * and the server validates coins, holdings, and trades left before any
 * trade moves the market.
 */

export type GoodId =
  | 'silk'
  | 'spice'
  | 'tea'
  | 'jade'
  | 'lanterns'
  | 'rice';

export type Difficulty = 'calm' | 'brisk' | 'wild';

export type Momentum = 'rising' | 'falling' | 'flat';

export type TradeSide = 'buy' | 'sell';

/** One good on today's board, with its seeded chart and live price. */
export type GoodMarket = {
  good: GoodId;
  name: string;
  monogram: string;
  base: number;
  /** Seven daily closes before today; the last one is today's open. */
  history: number[];
  open: number;
  /** Price change per market step, from the chart's 3-day momentum. */
  driftPerStep: number;
  momentum: Momentum;
  /** Current live price, computed from the Redis counters on read. */
  livePrice: number;
  /** Buys minus sells for this good today. */
  netBuys: number;
};

/** One day's market: the same six goods, same curves, for everyone. */
export type MarketDay = {
  date: string;
  gameNumber: number;
  dayInCycle: number;
  difficulty: Difficulty;
  /** Total trades by every player today (the market's step count). */
  steps: number;
  goods: GoodMarket[];
};

export type Holdings = Record<GoodId, number>;

export type TradeRecord = {
  good: GoodId;
  side: TradeSide;
  price: number;
  /** Unix milliseconds when the trade was made. */
  at: number;
};

/** One anonymous tape row: "Someone bought 1 Silk @ 42". */
export type TapeEntry = {
  side: TradeSide;
  good: GoodId;
  price: number;
  at: number;
};

export type Mood = {
  label: 'Buzzing' | 'Calm' | 'Nervous';
  buys: number;
  sells: number;
  net: number;
};

export type PlayerStats = {
  gamesPlayed: number;
  avgScore: number;
  bestStreak: number;
  currentStreak: number;
  perfectDays: number;
  avgWealth: number;
};

export type GameResult = {
  score: number;
  wealth: number;
  coins: number;
  holdings: Holdings;
  trades: TradeRecord[];
  timeMs: number;
  perfect: boolean;
  rank: number | undefined;
  totalPlayers: number;
  streak: number;
  bestStreak: number;
  /** Flair text earned by this game's streak milestone, if any. */
  flairEarned: string | undefined;
  /** True only when the Reddit flair API call actually succeeded. */
  flairAwarded: boolean;
  shareText: string;
};

export type LeaderboardEntry = {
  rank: number;
  username: string;
  score: number;
  wealth: number;
  snoovatar: string | undefined;
};

export type StreakLeaderboardEntry = {
  rank: number;
  username: string;
  bestStreak: number;
  snoovatar: string | undefined;
};

export type TodayResponse = {
  type: 'today';
  date: string;
  gameNumber: number;
  dayInCycle: number;
  difficulty: Difficulty;
  market: MarketDay;
  coins: number;
  holdings: Holdings;
  tradesUsed: number;
  tradesLeft: number;
  trades: TradeRecord[];
  alreadyPlayed: boolean;
  previousResult: GameResult | undefined;
  username: string | undefined;
  anonymous: boolean;
  streak: number;
  stats: PlayerStats;
  tape: TapeEntry[];
  mood: Mood;
};

export type TradeRequest = {
  good: GoodId;
  side: TradeSide;
  /** Browser-generated id for anonymous players (absent when logged in). */
  anonId: string | undefined;
  /**
   * Stateless guests report their purse + holdings so the server can
   * validate the trade (coins, holdings, trades left) without storage.
   */
  coins: number | undefined;
  holdings: Holdings | undefined;
  tradesUsed: number | undefined;
};

export type TradeResponse = {
  type: 'trade';
  good: GoodId;
  side: TradeSide;
  price: number;
  coins: number;
  holdings: Holdings;
  tradesUsed: number;
  tradesLeft: number;
  market: MarketDay;
  tape: TapeEntry[];
  mood: Mood;
};

export type RingRequest = {
  /** Anonymous, stateless players send their purse + holdings for scoring. */
  coins: number | undefined;
  holdings: Holdings | undefined;
  trades: TradeRecord[] | undefined;
  /** Milliseconds from first trade to the bell. */
  elapsedMs: number | undefined;
  anonId: string | undefined;
};

export type RingResponse = {
  type: 'ring';
  score: number;
  wealth: number;
  perfect: boolean;
  finished: boolean;
  result: GameResult | undefined;
  /**
   * Post-game stats, present only when a logged-in game finishes. The
   * client shows stats from its mount-time /today snapshot, so without
   * these the result screen would keep showing pre-game values.
   */
  stats: PlayerStats | undefined;
};

export type LeaderboardResponse = {
  type: 'leaderboard';
  date: string;
  entries: LeaderboardEntry[];
  me: LeaderboardEntry | undefined;
  totalPlayers: number;
};

export type StreakLeaderboardResponse = {
  type: 'streak-leaderboard';
  entries: StreakLeaderboardEntry[];
};

export type StatsResponse = {
  type: 'stats';
  stats: PlayerStats;
};

export type YesterdayClose = {
  good: GoodId;
  name: string;
  close: number;
};

export type YesterdayResponse = {
  type: 'yesterday';
  date: string;
  gameNumber: number;
  difficulty: Difficulty;
  /** Yesterday's closes — which are also today's opens. */
  closes: YesterdayClose[];
  myWealth: number | undefined;
  myScore: number | undefined;
  played: boolean;
};

export type ShareCommentRequest = {
  text: string;
};

export type ShareCommentResponse = {
  type: 'share-comment';
  ok: boolean;
  reason: string | undefined;
  /** Id of the posted share comment, when one was created. */
  commentId: string | undefined;
  /** True when the share landed as a reply to the pinned discussion comment. */
  pinned: boolean;
};

export type SubscribeResponse = {
  type: 'subscribe';
  ok: boolean;
  reason: string | undefined;
};

export type SplashResponse = {
  type: 'splash';
  date: string;
  gameNumber: number;
  difficulty: Difficulty;
  played: boolean;
  score: number | undefined;
  topScore: number | undefined;
  totalPlayers: number;
  /** Current consecutive-day streak (0 for anonymous players). */
  streak: number;
  moodLabel: Mood['label'];
};

export type ErrorResponse = {
  status: 'error';
  message: string;
};
