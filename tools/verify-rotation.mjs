// verify-rotation.mjs — validates the Embermarket 50-day market rotation.
// Plain node, no dependencies. Exits 0 on pass, 1 on any failure, printing
// a report.
//
// Checks:
//   1. The rotation holds exactly 50 distinct market signatures, all goods valid.
//   2. No market repeats inside one 50-day cycle; day 51 repeats day 1.
//   3. Difficulty split across the cycle is 17 calm / 17 brisk / 16 wild.
//   4. History is 7 closes, all >= 1 coin, open is the last close, and each
//      step stays inside its day's volatility band.
//   5. Drift sign matches the chart's 3-day momentum every day, every good;
//      magnitude is 1-2% per step when trending, 0 when flat.
//   6. Live prices stay inside 70%-160% of open for steps 0-10 and net
//      buys -20..+20, every day, every good.
//   7. The daily market is deterministic (same date, same market).
//   8. Playability (QA P0, 3 Dec 2026): Game #1 has at least one rising
//      good, and every day in the cycle has a best solo hold score above
//      0 — no dead day. The best solo hold is the max over all affordable
//      buy-only sequences (up to 4 trades), computed with the real engine
//      (livePrice + scoreForWealth). The rotation offset (ROTATION_OFFSET
//      = 1) is what puts the all-falling market on Game #50 instead of
//      Game #1. Scoring rebalance (v0.0.4, 3 Dec 2026): 25 points per
//      coin of profit, perfect at wealth 112 — so a good solo day scores
//      200–225 and perfect needs the crowd (best solo wealth 109 < 112);
//      the check also asserts the crowd model (buy 1 unit, 9 crowd buys)
//      reaches 112 on Game #1 and on most days.

import { register } from 'node:module';

register('../src/shared/test-loader.ts', import.meta.url);

const {
  DIFFICULTY_VOLATILITY,
  GOOD_IDS,
  GOODS,
  PERFECT_WEALTH,
  ROTATION_DAYS,
  ROTATION_OFFSET,
  addDays,
  dayInCycleForDate,
  difficultyForDayInCycle,
  emptyHoldings,
  getDailyMarketSeed,
  livePrice,
  marketSignature,
  momentumOf,
  scoreForWealth,
  wealthOf,
} = await import('../src/shared/game.ts');

const errors = [];
const fail = (msg) => errors.push(msg);

const dates = [];
for (let i = 0; i < ROTATION_DAYS; i++) {
  dates.push(addDays('2026-12-03', i));
}

// --- 1-2. Rotation size, uniqueness, cycle repeat ---------------------------
const signatures = new Set();
for (const date of dates) {
  const market = getDailyMarketSeed(date);
  if (market.goods.length !== 6) {
    fail(`${date}: market has ${market.goods.length} goods, expected 6`);
  }
  for (const good of market.goods) {
    if (!GOODS.some((entry) => entry.id === good.good)) {
      fail(`${date}: unknown good ${good.good}`);
    }
  }
  const signature = marketSignature(market);
  if (signatures.has(signature)) {
    fail(`${date}: market repeats inside the cycle (${signature})`);
  }
  signatures.add(signature);
}
if (signatures.size !== ROTATION_DAYS) {
  fail(`Rotation has ${signatures.size} unique markets, expected ${ROTATION_DAYS}`);
}
const day51 = getDailyMarketSeed(addDays('2026-12-03', ROTATION_DAYS));
if (marketSignature(day51) !== marketSignature(getDailyMarketSeed('2026-12-03'))) {
  fail('Day 51 does not repeat the day 1 market');
}

// --- 3-6. Per-day checks across the cycle ------------------------------------
const difficultyCounts = { calm: 0, brisk: 0, wild: 0 };
const rows = [];
for (const date of dates) {
  const first = getDailyMarketSeed(date);
  const second = getDailyMarketSeed(date);
  if (JSON.stringify(first) !== JSON.stringify(second)) {
    fail(`${date}: market is not deterministic`);
  }
  difficultyCounts[first.difficulty] += 1;

  for (const good of first.goods) {
    // History
    if (good.history.length !== 7) {
      fail(`${date} ${good.good}: history has ${good.history.length} closes, expected 7`);
    }
    if (good.open !== good.history[6]) {
      fail(`${date} ${good.good}: open ${good.open} != last close ${good.history[6]}`);
    }
    if (good.history.some((price) => price < 1)) {
      fail(`${date} ${good.good}: history has a price below 1`);
    }
    // Volatility bands
    const dayInCycle = dayInCycleForDate(date);
    const base = GOODS.find((entry) => entry.id === good.good).base;
    let previous = base;
    for (let i = 0; i < 7; i++) {
      const historyDayInCycle =
        (((dayInCycle - 7 + i) % ROTATION_DAYS) + ROTATION_DAYS) % ROTATION_DAYS;
      const band =
        DIFFICULTY_VOLATILITY[difficultyForDayInCycle(historyDayInCycle)];
      const change = Math.abs(good.history[i] - previous) / previous;
      if (change > band + 1 / previous) {
        fail(
          `${date} ${good.good} day ${i}: move ${(change * 100).toFixed(1)}% exceeds ${(band * 100).toFixed(0)}% band`
        );
      }
      previous = good.history[i];
    }
    // Drift vs momentum
    const momentum = momentumOf(good.history);
    if (good.momentum !== momentum) {
      fail(`${date} ${good.good}: momentum ${good.momentum} != chart ${momentum}`);
    }
    const magnitude = Math.abs(good.driftPerStep);
    if (momentum === 'flat' && magnitude !== 0) {
      fail(`${date} ${good.good}: flat chart but drift ${good.driftPerStep}`);
    }
    if (momentum !== 'flat' && (magnitude < 0.01 || magnitude > 0.02)) {
      fail(`${date} ${good.good}: drift magnitude ${magnitude} outside 1-2%`);
    }
    if (momentum === 'rising' && good.driftPerStep <= 0) {
      fail(`${date} ${good.good}: rising chart but drift ${good.driftPerStep}`);
    }
    if (momentum === 'falling' && good.driftPerStep >= 0) {
      fail(`${date} ${good.good}: falling chart but drift ${good.driftPerStep}`);
    }
    // Live price bounds
    for (let steps = 0; steps <= 10; steps++) {
      for (const netBuys of [-20, -5, 0, 5, 20]) {
        const price = livePrice({
          open: good.open,
          driftPerStep: good.driftPerStep,
          steps,
          netBuys,
        });
        if (price < 1) {
          fail(`${date} ${good.good}: price ${price} below 1`);
        }
        if (price < Math.round(good.open * 0.7)) {
          fail(`${date} ${good.good}: price ${price} below floor ${Math.round(good.open * 0.7)}`);
        }
        if (price > Math.round(good.open * 1.6)) {
          fail(`${date} ${good.good}: price ${price} above cap ${Math.round(good.open * 1.6)}`);
        }
      }
    }
  }
  rows.push({ date, ...first });
}

// --- 3. Difficulty split ------------------------------------------------------
const EXPECTED_SPLIT = { calm: 17, brisk: 17, wild: 16 };
for (const [difficulty, expected] of Object.entries(EXPECTED_SPLIT)) {
  if (difficultyCounts[difficulty] !== expected) {
    fail(
      `Difficulty "${difficulty}" count is ${difficultyCounts[difficulty]}, expected ${expected}`
    );
  }
}

// --- 8. Playability: no dead day in the contest window -------------------
// Best solo hold score for a market: max over all affordable buy-only
// sequences of length 0-4, valued at live prices with the real engine.
const bestSoloHoldScore = (market) => {
  const byId = new Map(market.goods.map((good) => [good.good, good]));
  const sequences = [];
  const build = (prefix) => {
    if (prefix.length === 4) {
      sequences.push(prefix);
      return;
    }
    sequences.push(prefix);
    for (const id of GOOD_IDS) {
      build([...prefix, id]);
    }
  };
  build([]);
  let best = 100;
  for (const sequence of sequences) {
    let coins = 100;
    const holdings = emptyHoldings();
    let steps = 0;
    const net = new Map(GOOD_IDS.map((id) => [id, 0]));
    let affordable = true;
    for (const good of sequence) {
      const info = byId.get(good);
      const price = livePrice({
        open: info.open,
        driftPerStep: info.driftPerStep,
        steps,
        netBuys: net.get(good) ?? 0,
      });
      if (price > coins) {
        affordable = false;
        break;
      }
      coins -= price;
      holdings[good] += 1;
      steps += 1;
      net.set(good, (net.get(good) ?? 0) + 1);
    }
    if (!affordable) {
      continue;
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
    );
    best = Math.max(best, wealthOf(coins, holdings, prices));
  }
  return scoreForWealth(best);
};

const day1 = getDailyMarketSeed(dates[0]);
const day1Rising = day1.goods.filter((good) => good.momentum === 'rising');
if (day1Rising.length < 1) {
  fail(`Game #1 (${dates[0]}): no rising good — dead demo day`);
}
const windowScores = [];
for (let i = 0; i < 14; i++) {
  const market = getDailyMarketSeed(dates[i]);
  const score = bestSoloHoldScore(market);
  windowScores.push(score);
  if (score === 0) {
    fail(`Game #${i + 1} (${dates[i]}): best solo hold score 0 — dead day in the contest window`);
  }
}
// All 50 days, not just the contest window: no dead day anywhere in the
// cycle (v0.0.4 scoring fix — every day must score above 0 solo).
let allDaysMinScore = Infinity;
for (let i = 0; i < ROTATION_DAYS; i++) {
  const score = bestSoloHoldScore(getDailyMarketSeed(dates[i]));
  allDaysMinScore = Math.min(allDaysMinScore, score);
  if (score === 0) {
    fail(`Game #${i + 1} (${dates[i]}): best solo hold score 0 — dead day in the cycle`);
  }
}
// Perfect needs the crowd: buy 1 unit at the open, the crowd buys 9 more
// of the same good (10 steps, net +10). Game #1 must reach the perfect
// threshold this way, and most days must too.
const crowdBestFor = (market) => {
  let best = 0;
  for (const good of market.goods) {
    const finalPrice = livePrice({
      open: good.open,
      driftPerStep: good.driftPerStep,
      steps: 10,
      netBuys: 10,
    });
    best = Math.max(best, 100 - good.open + finalPrice);
  }
  return best;
};
const day1CrowdBest = crowdBestFor(day1);
if (day1CrowdBest < PERFECT_WEALTH) {
  fail(`Game #1 (${dates[0]}): crowd-assisted best wealth ${day1CrowdBest} below perfect ${PERFECT_WEALTH}`);
}
let crowdReachingDays = 0;
for (let i = 0; i < ROTATION_DAYS; i++) {
  if (crowdBestFor(getDailyMarketSeed(dates[i])) >= PERFECT_WEALTH) {
    crowdReachingDays += 1;
  }
}
if (crowdReachingDays < 40) {
  fail(`Only ${crowdReachingDays}/50 days reach perfect with the crowd — expected at least 40`);
}
// The all-falling market (cycle 0) must sit at the end of the cycle,
// Game #50, not on the demo day: it has no rising good by construction.
const deadDay = getDailyMarketSeed(dates[49]);
if (deadDay.dayInCycle !== 0 || dayInCycleForDate(dates[49]) !== 0) {
  fail(`Game #50 (${dates[49]}): expected the all-falling cycle-0 market, got dayInCycle ${deadDay.dayInCycle}`);
}
if (deadDay.goods.some((good) => good.momentum === 'rising')) {
  fail(`Game #50 (${dates[49]}): the cycle-0 market should have no rising good`);
}
if (ROTATION_OFFSET !== 1) {
  fail(`ROTATION_OFFSET is ${ROTATION_OFFSET}, expected 1 (see game.ts)`);
}

// --- Report -------------------------------------------------------------------
console.log('=== Embermarket — market rotation verification ===');
console.log(`Unique markets: ${signatures.size} / ${ROTATION_DAYS}`);
console.log(
  `Difficulty: calm ${difficultyCounts.calm} / brisk ${difficultyCounts.brisk} / wild ${difficultyCounts.wild}`
);
console.log(`Cycle days checked: ${dates.length}`);
console.log('');
console.log('First 5 days:');
for (const row of rows.slice(0, 5)) {
  const opens = row.goods.map((g) => `${g.monogram}:${g.open}`).join(' ');
  console.log(
    `  #${String(row.gameNumber).padStart(2, '0')} ${row.date} ${row.difficulty.padEnd(6)} ${opens}`
  );
}
console.log(
  `  ... day 50: #50 ${rows[49].date} ${rows[49].difficulty}`
);
console.log(`Day 51 repeats day 1: ${marketSignature(day51) === marketSignature(getDailyMarketSeed('2026-12-03'))}`);
console.log('');
console.log('Playability (best solo hold score, games 1–14):');
console.log(`  Day #1 rising goods: ${day1Rising.map((g) => `${g.name} +${(g.driftPerStep * 100).toFixed(2)}%`).join(', ')}`);
for (let i = 0; i < 14; i++) {
  console.log(`  #${String(i + 1).padStart(2, '0')} ${dates[i]} best solo ${windowScores[i]}`);
}
console.log(`  All-falling market sits on Game #50 (${dates[49]}), best solo ${bestSoloHoldScore(deadDay)}`);
console.log(`  Best solo hold score across all 50 days: min ${allDaysMinScore} (no dead day)`);
console.log(`  Crowd-assisted perfect (buy 1, crowd buys 9): Game #1 reaches wealth ${day1CrowdBest} (perfect ≥ ${PERFECT_WEALTH}); ${crowdReachingDays}/50 days reach it`);

if (errors.length > 0) {
  console.log(`\nFAIL — ${errors.length} error(s):`);
  for (const e of errors) {
    console.log(`  ✗ ${e}`);
  }
  process.exit(1);
}
console.log('\nPASS — all checks passed.');
