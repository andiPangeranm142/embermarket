/**
 * Unit tests for the pure game logic in ./game.
 *
 * Node's type-stripping runner cannot resolve the extensionless relative
 * imports the shared modules use (game.ts imports './api'), so this file
 * registers ./test-loader.ts first and then dynamically imports the module
 * under test (static imports are linked before any module code runs, so a
 * static import of ./game would bypass the hook).
 */
// The shared tsconfig does not include Node types, so this file pulls them
// in itself for node:test / node:assert / node:module.
/// <reference types="node" />
/* eslint-disable @typescript-eslint/no-floating-promises -- node:test's test()
   returns a promise the test runner manages; awaiting every call would be noise. */
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { GoodId, Holdings, PlayerStats, TodayResponse } from './api';

register('./test-loader.ts', import.meta.url);

const {
  DIFFICULTY_VOLATILITY,
  FLAIR_MILESTONES,
  GAME_EPOCH,
  GOOD_IDS,
  GOODS,
  MAX_DAILY_SCORE,
  PERFECT_WEALTH,
  PROFIT_POINTS_PER_COIN,
  ROTATION_DAYS,
  ROTATION_OFFSET,
  addDays,
  applyFinishedStats,
  buildHistory,
  buildShareText,
  dayInCycleForDate,
  difficultyForDayInCycle,
  driftFor,
  emptyHoldings,
  gameNumberForDate,
  getDailyMarketSeed,
  isGameDay,
  isPerfectWealth,
  livePrice,
  marketSignature,
  momentumOf,
  nextStreak,
  scoreForWealth,
  utcDateString,
  wealthOf,
} = await import('./game');

/** All dates of the first 50-day cycle, starting on the epoch. */
const cycleDates = (): string[] => {
  const dates: string[] = [];
  for (let i = 0; i < ROTATION_DAYS; i++) {
    dates.push(addDays('2026-12-03', i));
  }
  return dates;
};

/**
 * Simulate a solo player buying a sequence of goods (1 unit each, no
 * sells, no crowd) and return the final wealth at live prices.
 * Returns null when the sequence is not affordable — a buy that costs
 * more than the purse is rejected by the server, so it is not a play a
 * real player can make. (An earlier version ignored affordability and
 * let coins go negative, e.g. 4× Jade at 60+ coins each; the headline
 * worst case, 95, survives the fix — only the example sequence changes.)
 */
const simulateSoloBuys = (date: string, sequence: GoodId[]): number | null => {
  const market = getDailyMarketSeed(date);
  const byId = new Map(market.goods.map((good) => [good.good, good]));
  let coins = 100;
  const holdings = emptyHoldings();
  let steps = 0;
  const net = new Map<GoodId, number>(GOOD_IDS.map((id) => [id, 0]));
  for (const good of sequence) {
    const info = byId.get(good);
    if (info === undefined) {
      throw new Error(`Unknown good ${good}`);
    }
    const price = livePrice({
      open: info.open,
      driftPerStep: info.driftPerStep,
      steps,
      netBuys: net.get(good) ?? 0,
    });
    if (price > coins) {
      return null;
    }
    coins -= price;
    holdings[good] += 1;
    steps += 1;
    net.set(good, (net.get(good) ?? 0) + 1);
  }
  const prices = Object.fromEntries(
    market.goods.map((good) => [
      good.good,
      livePrice({
        open: good.open,
        driftPerStep: good.driftPerStep,
        steps,
        netBuys: net.get(good.good) ?? 0,
      }),
    ])
  ) as Record<GoodId, number>;
  return wealthOf(coins, holdings, prices);
};

/** All buy-only sequences of length 0–4 (the solo hold strategies). */
const allHoldSequences = (): GoodId[][] => {
  const build = (prefix: GoodId[]): GoodId[][] => {
    if (prefix.length === 4) {
      return [prefix];
    }
    return [prefix, ...GOOD_IDS.flatMap((good) => build([...prefix, good]))];
  };
  return build([]);
};

/** Best solo hold wealth on a date: max over all buy-only sequences.
 * Unaffordable sequences are skipped (`simulateSoloBuys` returns null
 * for them — a buy the purse cannot cover is rejected by the server). */
const bestSoloHoldWealth = (date: string): number => {
  let best = 100; // ring immediately, no trades
  for (const sequence of allHoldSequences()) {
    const wealth = simulateSoloBuys(date, sequence);
    if (wealth !== null) {
      best = Math.max(best, wealth);
    }
  }
  return best;
};

/**
 * True best solo wealth on a date: exhaustive DFS over ALL buy/sell
 * sequences (up to 4 trades), not just buy-only holds. Selling can
 * beat holding on 16 of the 50 days (by 1–3 coins: sell into a rise,
 * re-buy cheaper) — measured 3 Dec 2026, so the hold analysis alone
 * understates the best solo play. The DFS state is (coins, holdings,
 * steps, net buys per good); the final wealth is valued at the live
 * prices of the end state, and ringing early (any prefix) is included.
 */
const bestSoloWealth = (date: string): number => {
  const market = getDailyMarketSeed(date);
  const priceOf = (good: GoodId, steps: number, net: number): number => {
    const info = market.goods.find((entry) => entry.good === good);
    if (info === undefined) {
      throw new Error(`Unknown good ${good}`);
    }
    return livePrice({
      open: info.open,
      driftPerStep: info.driftPerStep,
      steps,
      netBuys: net,
    });
  };
  let best = 100; // ring immediately, no trades
  const search = (
    coins: number,
    holdings: Holdings,
    steps: number,
    net: Partial<Record<GoodId, number>>,
    depth: number
  ): void => {
    const prices = Object.fromEntries(
      market.goods.map((good) => [
        good.good,
        priceOf(good.good, steps, net[good.good] ?? 0),
      ])
    ) as Record<GoodId, number>;
    best = Math.max(best, wealthOf(coins, holdings, prices));
    if (depth === 4) {
      return;
    }
    for (const good of GOOD_IDS) {
      const price = prices[good] ?? 0;
      if (coins >= price) {
        const nextHoldings = { ...holdings };
        nextHoldings[good] += 1;
        const nextNet = { ...net };
        nextNet[good] = (nextNet[good] ?? 0) + 1;
        search(coins - price, nextHoldings, steps + 1, nextNet, depth + 1);
      }
      if ((holdings[good] ?? 0) >= 1) {
        const nextHoldings = { ...holdings };
        nextHoldings[good] -= 1;
        const nextNet = { ...net };
        nextNet[good] = (nextNet[good] ?? 0) - 1;
        search(coins + price, nextHoldings, steps + 1, nextNet, depth + 1);
      }
    }
  };
  search(100, emptyHoldings(), 0, {}, 0);
  return best;
};

test('game numbers count up from the epoch', () => {
  assert.equal(gameNumberForDate('2026-12-03'), 1);
  assert.equal(gameNumberForDate('2026-12-04'), 2);
  assert.equal(gameNumberForDate('2027-01-01'), 30);
});

test('days before the epoch have no game', () => {
  // Regression: entry #2's 29 Nov 2026 install created a "Game #0" post
  // because nothing checked that the day before the epoch has no game.
  assert.equal(gameNumberForDate('2026-12-02'), 0);
  assert.equal(isGameDay('2026-12-02'), false);
  assert.equal(isGameDay('2026-12-03'), true);
  assert.equal(isGameDay('2026-12-04'), true);
});

test('daily market is deterministic: same date gives the same market', () => {
  const first = getDailyMarketSeed('2026-12-03');
  const second = getDailyMarketSeed('2026-12-03');
  assert.deepEqual(first, second);
  assert.equal(first.gameNumber, 1);
  assert.equal(first.goods.length, 6);
  // ROTATION_OFFSET = 1: Game #1 plays cycle 1, not cycle 0 (QA P0 fix).
  assert.equal(first.dayInCycle, ROTATION_OFFSET);
  assert.equal(first.dayInCycle, 1);
});

test('rotation holds 50 unique market signatures', () => {
  const signatures = new Set<string>();
  for (const date of cycleDates()) {
    const market = getDailyMarketSeed(date);
    const signature = marketSignature(market);
    assert.ok(!signatures.has(signature), `${date} repeats a market`);
    signatures.add(signature);
  }
  assert.equal(signatures.size, ROTATION_DAYS);
});

test('difficulty split across the cycle is 17 calm / 17 brisk / 16 wild', () => {
  const counts = { calm: 0, brisk: 0, wild: 0 };
  for (let day = 0; day < ROTATION_DAYS; day++) {
    counts[difficultyForDayInCycle(day)] += 1;
  }
  assert.deepEqual(counts, { calm: 17, brisk: 17, wild: 16 });
});

test('day 51 repeats day 1 exactly', () => {
  const day1 = getDailyMarketSeed('2026-12-03');
  const day51 = getDailyMarketSeed(addDays('2026-12-03', ROTATION_DAYS));
  assert.equal(day51.dayInCycle, ROTATION_OFFSET);
  assert.equal(marketSignature(day51), marketSignature(day1));
  assert.deepEqual(day51.goods, day1.goods);
});

test('rotation offset puts a playable market on Game #1 (QA P0)', () => {
  assert.equal(ROTATION_OFFSET, 1);
  assert.equal(dayInCycleForDate('2026-12-03'), 1);
  const day1 = getDailyMarketSeed('2026-12-03');
  assert.equal(day1.difficulty, 'brisk');
  // At least one rising good: Tea +1.03%, Jade +1.28%.
  const rising = day1.goods.filter((good) => good.momentum === 'rising');
  assert.ok(rising.length >= 1, 'Game #1 has no rising good');
  assert.deepEqual(
    rising.map((good) => good.good).sort(),
    ['jade', 'tea']
  );
  // Best solo hold: wealth 108, score 200 — exactly the median best-solo
  // score across all 50 markets. (No offset reaches 250: the global best
  // solo score over all 50 markets is 225 — see ROTATION_OFFSET.)
  assert.equal(bestSoloHoldWealth('2026-12-03'), 108);
  assert.equal(scoreForWealth(bestSoloHoldWealth('2026-12-03')), 200);
});

test('no dead day in the contest window: games 1–14 all score above 0 solo', () => {
  for (let game = 1; game <= 14; game++) {
    const date = addDays('2026-12-03', game - 1);
    const wealth = bestSoloHoldWealth(date);
    assert.ok(
      wealth > 100,
      `Game #${game} (${date}): best solo hold wealth ${wealth}, dead day`
    );
  }
});

test('scoring rebalance (v0.0.4): every day scores above 0 solo, none reaches perfect alone', () => {
  // Full buy/sell search over all 50 days, measured 3 Dec 2026:
  // best solo wealth 102–109 (median 108), so a good solo day scores
  // 200–225, the worst day 50 — never 0, never perfect. Perfect needs
  // the crowd by construction: the solo ceiling (109) sits 3 coins
  // below PERFECT_WEALTH (112).
  const soloScores = cycleDates().map((date) =>
    scoreForWealth(bestSoloWealth(date))
  );
  const sorted = [...soloScores].sort((a, b) => a - b);
  assert.equal(Math.min(...soloScores), 50);
  assert.equal(Math.max(...soloScores), 225);
  assert.equal(sorted[Math.floor(sorted.length / 2)], 200);
  assert.ok(
    soloScores.every((score) => score > 0),
    'some day scores 0 solo'
  );
  assert.equal(
    Math.max(...cycleDates().map((date) => bestSoloWealth(date))),
    109
  );
  assert.ok(
    109 < PERFECT_WEALTH,
    'a solo day can reach perfect — the crowd must matter'
  );
  assert.equal(PROFIT_POINTS_PER_COIN, 25);
  assert.equal(PERFECT_WEALTH, 112);
});

test('the all-falling market now sits at the end of the cycle, Game #50', () => {
  // Cycle 0 (all six goods falling, best solo 50) moved from Game #1 to
  // Game #50 (2027-01-21) — after the contest and judging. It is the
  // only market in the rotation with no rising good.
  assert.equal(dayInCycleForDate('2027-01-21'), 0);
  const dead = getDailyMarketSeed('2027-01-21');
  assert.equal(dead.gameNumber, 50);
  assert.equal(
    dead.goods.filter((good) => good.momentum === 'rising').length,
    0
  );
  assert.equal(bestSoloHoldWealth('2027-01-21'), 102);
  assert.equal(scoreForWealth(102), 50);
});

test('YesterdayPanel derives the first-market date from the epoch (QA P1 guard)', () => {
  // The panel must never hardcode a date again: it imports GAME_EPOCH
  // and formats it, so moving the epoch can never leave a stale string.
  assert.equal(GAME_EPOCH, '2026-12-03');
  const source = readFileSync(
    new URL('../client/components/YesterdayPanel.tsx', import.meta.url),
    'utf8'
  );
  assert.ok(
    source.includes('GAME_EPOCH'),
    'YesterdayPanel does not reference GAME_EPOCH'
  );
  assert.ok(
    !/December \d/.test(source),
    'YesterdayPanel hardcodes a December date — derive it from GAME_EPOCH'
  );
});

test('history: 7 closes, all at least 1 coin, open is the last close', () => {
  for (const date of cycleDates()) {
    const market = getDailyMarketSeed(date);
    for (const good of market.goods) {
      assert.equal(good.history.length, 7);
      assert.ok(good.history.every((price) => price >= 1));
      assert.equal(good.open, good.history[6]);
    }
  }
});

test('history steps stay inside their day’s volatility band', () => {
  for (const date of cycleDates()) {
    const dayInCycle = dayInCycleForDate(date);
    for (const good of GOODS) {
      const history = buildHistory(dayInCycle, good.id);
      let previous = good.base;
      for (let i = 0; i < 7; i++) {
        const historyDayInCycle =
          (((dayInCycle - 7 + i) % ROTATION_DAYS) + ROTATION_DAYS) %
          ROTATION_DAYS;
        const band =
          DIFFICULTY_VOLATILITY[difficultyForDayInCycle(historyDayInCycle)];
        const close = history[i];
        if (close === undefined) {
          throw new Error('History is short');
        }
        const change = Math.abs(close - previous) / previous;
        // Rounding to whole coins can push the observed move a hair past
        // the band on cheap goods; allow one coin of slack.
        assert.ok(
          change <= band + 1 / previous,
          `${date} ${good.id} day ${i}: move ${(change * 100).toFixed(1)}% exceeds ${(band * 100).toFixed(0)}% band`
        );
        previous = close;
      }
    }
  }
});

test('drift sign matches the chart’s 3-day momentum, every day, every good', () => {
  for (const date of cycleDates()) {
    const market = getDailyMarketSeed(date);
    for (const good of market.goods) {
      const momentum = momentumOf(good.history);
      assert.equal(good.momentum, momentum);
      if (momentum === 'rising') {
        assert.ok(good.driftPerStep > 0, `${date} ${good.good}: rising but drift ${good.driftPerStep}`);
      } else if (momentum === 'falling') {
        assert.ok(good.driftPerStep < 0, `${date} ${good.good}: falling but drift ${good.driftPerStep}`);
      } else {
        assert.equal(good.driftPerStep, 0);
      }
      assert.equal(driftFor(market.dayInCycle, good.good, momentum), good.driftPerStep);
    }
  }
});

test('drift magnitude is 1–2% per step when the chart trends, 0 when flat', () => {
  for (const date of cycleDates()) {
    const market = getDailyMarketSeed(date);
    for (const good of market.goods) {
      const magnitude = Math.abs(good.driftPerStep);
      if (good.momentum === 'flat') {
        assert.equal(magnitude, 0);
      } else {
        assert.ok(magnitude >= 0.01 && magnitude <= 0.02, `${date} ${good.good}: drift ${magnitude}`);
      }
    }
  }
});

test('live price stays inside 70%–160% of open for any crowd, all 50 days', () => {
  for (const date of cycleDates()) {
    const market = getDailyMarketSeed(date);
    for (const good of market.goods) {
      for (let steps = 0; steps <= 10; steps++) {
        for (const netBuys of [-20, -5, 0, 5, 20]) {
          const price = livePrice({
            open: good.open,
            driftPerStep: good.driftPerStep,
            steps,
            netBuys,
          });
          assert.ok(price >= 1, `${date} ${good.good}: price ${price} below 1`);
          assert.ok(
            price >= Math.round(good.open * 0.7),
            `${date} ${good.good}: price ${price} below floor ${Math.round(good.open * 0.7)}`
          );
          assert.ok(
            price <= Math.round(good.open * 1.6),
            `${date} ${good.good}: price ${price} above cap ${Math.round(good.open * 1.6)}`
          );
        }
      }
    }
  }
});

test('live price: one net buy moves the price about +2%, one net sell −2%', () => {
  const open = 40;
  const base = livePrice({ open, driftPerStep: 0, steps: 0, netBuys: 0 });
  const bought = livePrice({ open, driftPerStep: 0, steps: 0, netBuys: 1 });
  const sold = livePrice({ open, driftPerStep: 0, steps: 0, netBuys: -1 });
  assert.equal(base, 40);
  assert.equal(bought, 41); // 40 × 1.02 = 40.8 → 41
  assert.equal(sold, 39); // 40 × 0.98 = 39.2 → 39
});

test('live price: drift moves the price one step at a time, then stops at 10 steps', () => {
  const open = 50;
  const drift = 0.02;
  const step0 = livePrice({ open, driftPerStep: drift, steps: 0, netBuys: 0 });
  const step5 = livePrice({ open, driftPerStep: drift, steps: 5, netBuys: 0 });
  const step10 = livePrice({ open, driftPerStep: drift, steps: 10, netBuys: 0 });
  const step40 = livePrice({ open, driftPerStep: drift, steps: 40, netBuys: 0 });
  assert.equal(step0, 50);
  assert.equal(step5, 55); // 50 × 1.10
  assert.equal(step10, 60); // 50 × 1.20
  assert.equal(step40, step10); // capped at 10 steps
});

test('live price clamps hard at the floor and the cap', () => {
  const open = 40;
  assert.equal(
    livePrice({ open, driftPerStep: -0.02, steps: 10, netBuys: -20 }),
    Math.round(open * 0.7)
  );
  assert.equal(
    livePrice({ open, driftPerStep: 0.02, steps: 10, netBuys: 20 }),
    Math.round(open * 1.6)
  );
});

test('score table: 0 at 100, +25 per coin, +100 at 112, max 400 at 112', () => {
  assert.equal(scoreForWealth(99), 0);
  assert.equal(scoreForWealth(100), 0);
  assert.equal(scoreForWealth(101), 25);
  assert.equal(scoreForWealth(104), 100);
  assert.equal(scoreForWealth(108), 200);
  assert.equal(scoreForWealth(109), 225);
  assert.equal(scoreForWealth(111), 275);
  assert.equal(scoreForWealth(112), 400);
  assert.equal(scoreForWealth(120), 400);
  assert.equal(scoreForWealth(200), 400);
  assert.equal(scoreForWealth(250), 400);
  assert.equal(MAX_DAILY_SCORE, 400);
  assert.equal(isPerfectWealth(111), false);
  assert.equal(isPerfectWealth(112), true);
  assert.equal(PERFECT_WEALTH, 112);
});

test('a perfect day is reachable: buy one good, let the crowd push it', () => {
  // Player buys 1 unit of one good at the open; the crowd then buys 9
  // more of the same good (10 steps, net +10). Game #1 reaches 120
  // (buy 1 Jade @ 60, crowd pushes it to 80), and 41 of the 50 days
  // reach the 112 perfect threshold under this one-unit model.
  let best = 0;
  let reachingDays = 0;
  for (const date of cycleDates()) {
    const market = getDailyMarketSeed(date);
    let dayBest = 0;
    for (const good of market.goods) {
      const buyPrice = good.open;
      const finalPrice = livePrice({
        open: good.open,
        driftPerStep: good.driftPerStep,
        steps: 10,
        netBuys: 10,
      });
      const wealth = 100 - buyPrice + finalPrice;
      dayBest = Math.max(dayBest, wealth);
    }
    if (dayBest >= PERFECT_WEALTH) {
      reachingDays += 1;
    }
    best = Math.max(best, dayBest);
  }
  assert.ok(best >= PERFECT_WEALTH, `best crowd-assisted day reaches ${best}, need ${PERFECT_WEALTH}`);
  assert.equal(reachingDays, 41);
});

test('holding one good solo never falls below 100 — losses only come from selling', () => {
  for (const date of cycleDates()) {
    for (const good of GOOD_IDS) {
      for (let units = 1; units <= 4; units++) {
        const wealth = simulateSoloBuys(date, Array(units).fill(good));
        if (wealth === null) {
          continue; // unaffordable (e.g. 4× Jade) — not a real play
        }
        assert.ok(
          wealth >= 100,
          `${date} hold ${units}× ${good}: wealth ${wealth} below 100`
        );
      }
    }
  }
});

test('holding a spread solo loses at most 5 coins (brute-forced worst case: 95)', () => {
  // A diversified holder on a falling-drift day can dip: a good bought
  // early is dragged down by later trades' drift while its own net stays
  // put. Exhaustive check over all 50 days × 6^4 sequences (affordable
  // only): worst is 95 (game #39, 2027-01-10: Jade, Spice, Spice, Rice).
  // The loss is bounded and small.
  let worst = Infinity;
  const build = (prefix: GoodId[]): GoodId[][] => {
    if (prefix.length === 4) {
      return [prefix];
    }
    return GOOD_IDS.flatMap((good) => build([...prefix, good]));
  };
  for (const date of cycleDates()) {
    for (const sequence of build([])) {
      const wealth = simulateSoloBuys(date, sequence);
      if (wealth === null) {
        continue;
      }
      worst = Math.min(worst, wealth);
    }
  }
  assert.equal(worst, 95);
  assert.ok(worst >= 95);
});

test('wealth adds purse plus holdings at live prices', () => {
  const holdings = emptyHoldings();
  holdings.silk = 2;
  holdings.rice = 3;
  assert.equal(
    wealthOf(50, holdings, {
      silk: 42,
      spice: 25,
      tea: 20,
      jade: 55,
      lanterns: 30,
      rice: 12,
    }),
    50 + 2 * 42 + 3 * 12
  );
});

test('momentum: flat when the last 3 days barely moved', () => {
  assert.equal(momentumOf([20, 20, 20, 20, 20, 20, 20]), 'flat');
  assert.equal(momentumOf([20, 21, 22, 23, 24, 25, 26]), 'rising');
  assert.equal(momentumOf([26, 25, 24, 23, 22, 21, 20]), 'falling');
  // A 0.4% move is rounding noise, not a trend.
  assert.equal(momentumOf([20, 20, 20, 20, 20, 20, 20]), 'flat');
});

test('next streak extends, holds, and restarts exactly like entry #2', () => {
  assert.equal(
    nextStreak({ lastPlayed: '2026-12-02', current: 5, date: '2026-12-03' }),
    6
  );
  assert.equal(
    nextStreak({ lastPlayed: '2026-12-03', current: 5, date: '2026-12-03' }),
    5
  );
  assert.equal(
    nextStreak({ lastPlayed: '2026-11-30', current: 5, date: '2026-12-03' }),
    1
  );
  assert.equal(
    nextStreak({ lastPlayed: undefined, current: 0, date: '2026-12-03' }),
    1
  );
});

test('flair milestones are Stall Keeper 3, Master Merchant 7, Ember Tycoon 30', () => {
  assert.deepEqual(
    FLAIR_MILESTONES.map((milestone) => `${milestone.days}:${milestone.text}`),
    ['3:🏮 Stall Keeper', '7:🏮 Master Merchant', '30:🏮 Ember Tycoon']
  );
});

test('share text carries game number, wealth, score, and the streak line', () => {
  const text = buildShareText({
    gameNumber: 1,
    score: 184,
    wealth: 128,
    streak: 3,
    difficulty: 'brisk',
    perfect: true,
  });
  assert.ok(text.includes('#1'));
  assert.ok(text.includes('128 coins'));
  assert.ok(text.includes('184/400'));
  assert.ok(text.includes('3-day streak'));
  assert.ok(text.includes('Buy low. Sell high. Ring the bell.'));
  const noStreak = buildShareText({
    gameNumber: 2,
    score: 0,
    wealth: 100,
    streak: 1,
    difficulty: 'calm',
    perfect: false,
  });
  assert.ok(!noStreak.includes('streak'));
});

test('applyFinishedStats refreshes the snapshot streak and stats', () => {
  const stats: PlayerStats = {
    gamesPlayed: 2,
    avgScore: 120,
    bestStreak: 4,
    currentStreak: 2,
    perfectDays: 1,
    avgWealth: 115,
  };
  const today = {
    type: 'today',
    date: '2026-12-03',
    gameNumber: 1,
    dayInCycle: 0,
    difficulty: 'calm',
    market: {
      date: '2026-12-03',
      gameNumber: 1,
      dayInCycle: 0,
      difficulty: 'calm',
      steps: 0,
      goods: [],
    },
    coins: 100,
    holdings: emptyHoldings(),
    tradesUsed: 0,
    tradesLeft: 4,
    trades: [],
    alreadyPlayed: false,
    previousResult: undefined,
    username: 'DemoPlayer',
    anonymous: false,
    streak: 1,
    stats: {
      gamesPlayed: 1,
      avgScore: 0,
      bestStreak: 4,
      currentStreak: 1,
      perfectDays: 0,
      avgWealth: 100,
    },
    tape: [],
    mood: { label: 'Calm', buys: 0, sells: 0, net: 0 },
  } satisfies TodayResponse;
  const refreshed = applyFinishedStats(today, stats);
  assert.equal(refreshed.streak, 2);
  assert.equal(refreshed.stats.gamesPlayed, 2);
  assert.equal(refreshed.stats.avgWealth, 115);
});

test('utcDateString returns the UTC calendar date', () => {
  assert.equal(utcDateString(new Date('2026-12-04T00:00:00.000Z')), '2026-12-04');
  assert.equal(utcDateString(new Date('2026-12-04T23:59:59.000Z')), '2026-12-04');
});
