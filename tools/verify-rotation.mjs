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

import { register } from 'node:module';

register('../src/shared/test-loader.ts', import.meta.url);

const {
  DIFFICULTY_VOLATILITY,
  GOODS,
  ROTATION_DAYS,
  addDays,
  dayInCycleForDate,
  difficultyForDayInCycle,
  getDailyMarketSeed,
  livePrice,
  marketSignature,
  momentumOf,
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

if (errors.length > 0) {
  console.log(`\nFAIL — ${errors.length} error(s):`);
  for (const e of errors) {
    console.log(`  ✗ ${e}`);
  }
  process.exit(1);
}
console.log('\nPASS — all checks passed.');
