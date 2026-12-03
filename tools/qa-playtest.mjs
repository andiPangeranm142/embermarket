/**
 * Independent QA browser playtest for Embermarket (entry #3).
 * Written from scratch by the QA reviewer — NOT the author's script.
 * Runs against tools/playtest-server.mjs on FAKE_DATE=2026-12-03 (Game #1).
 *
 * Adapted 3 Dec 2026 for v0.0.3 (ROTATION_OFFSET = 1) by the fix agent:
 * Game #1 is now cycle 1 (Brisk — Tea +1.03%, Jade +1.28% rising),
 * not cycle 0 (Calm, all-falling). The trade flow below is tuned to the
 * cycle-1 opens (Silk 40, Spice 17, Tea 21, Jade 60, Lanterns 31,
 * Rice 8): buy Jade @ 60 → purse 40, second Jade unaffordable, buy
 * Tea @ 21 → 19, buy Rice @ 8 → 11, sell Jade @ ~64 → 75, ring at
 * wealth 105, score 125 (v0.0.4 scoring: 25 points per coin of
 * profit). Playwright is resolved from the `playwright` package first,
 * then the QA reviewer's recorded path, then $PLAYWRIGHT_MODULE.
 * Shots + results go to ../playtest/shots-qa/
 * (override with $EMBERMARKET_QA_SHOTS).
 *
 * Usage:
 *   npm run build
 *   EMBERMARKET_FAKE_DATE=2026-12-03 \
 *   EMBERMARKET_FAKE_DATE_FILE=/tmp/embermarket-qa-date.txt \
 *   node tools/playtest-server.mjs &
 *   node tools/qa-playtest.mjs
 *
 * The server reads the fake date from EMBERMARKET_FAKE_DATE_FILE on every
 * clock read, so this script can advance the date between scenarios:
 * scenario A plays Game #1 (2026-12-03) as the stub's DemoPlayer;
 * scenario B then moves to Game #2 (2026-12-04), a fresh day for the
 * same player, to ring with 0 trades. Without the file the server uses
 * its fixed EMBERMARKET_FAKE_DATE and scenario B finds an already-played
 * day (no bell button) — the script aborts with a clear message.
 * Set EMBERMARKET_FAKE_DATE_FILE to the same path when starting the
 * server; the script writes the scenario dates into that file.
 *
 * Known local-only artifact (NOT an app bug — see polish.md): clicking
 * "Open the market" on the splash calls requestExpandedMode, which needs
 * the Reddit runtime; outside Reddit it throws
 * `ReferenceError: devvit is not defined`. Checks A6/A38 tolerate
 * exactly that one error and record it; anything else still fails.
 * The live Reddit playtest (parent, browser) must confirm the button
 * works there.
 */
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const FAKE_DATE_FILE = process.env.EMBERMARKET_FAKE_DATE_FILE ?? '';
const setFakeDate = (date) => {
  if (FAKE_DATE_FILE === '') {
    throw new Error(
      'EMBERMARKET_FAKE_DATE_FILE is not set — start tools/playtest-server.mjs with EMBERMARKET_FAKE_DATE_FILE=<path> so this script can advance the fake date between scenarios.'
    );
  }
  writeFileSync(FAKE_DATE_FILE, `${date}\n`);
};

const KNOWN_LOCAL_ONLY_PAGE_ERROR = 'ReferenceError: devvit is not defined';
const isKnownLocalOnly = (message) => message.includes(KNOWN_LOCAL_ONLY_PAGE_ERROR);

const require = createRequire(import.meta.url);
const PLAYWRIGHT_CANDIDATES = [
  process.env.PLAYWRIGHT_MODULE,
  'playwright',
  '/home/hatch/workspace/codegeist/video-recorder/node_modules/playwright',
].filter((candidate) => candidate !== undefined && candidate !== '');
let chromium = null;
let playwrightError = null;
for (const candidate of PLAYWRIGHT_CANDIDATES) {
  try {
    ({ chromium } = require(candidate));
    break;
  } catch (error) {
    playwrightError = error;
  }
}
if (chromium === null) {
  throw new Error(
    `Playwright not found (tried ${PLAYWRIGHT_CANDIDATES.join(', ')}). Install it or set PLAYWRIGHT_MODULE. Last error: ${String(playwrightError?.message ?? playwrightError)}`
  );
}

const WEB = process.env.EMBERMARKET_QA_WEB ?? 'http://127.0.0.1:8937';
const API_ORIGIN =
  process.env.EMBERMARKET_QA_API ?? 'http://127.0.0.1:8938';
const SHOTS =
  process.env.EMBERMARKET_QA_SHOTS ??
  join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'playtest', 'shots-qa');
mkdirSync(SHOTS, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const newTrackedContext = async (browser, width, height) => {
  const context = await browser.newContext({ viewport: { width, height } });
  const errors = { console: [], page: [], failedReq: [], externalReq: [] };
  const page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.console.push(m.text()); });
  page.on('pageerror', (e) => errors.page.push(String(e)));
  page.on('requestfailed', (r) => errors.failedReq.push(`${r.url()} :: ${r.failure()?.errorText}`));
  page.on('request', (r) => {
    const u = r.url();
    if (!u.startsWith(WEB) && !u.startsWith(API_ORIGIN) && !u.startsWith('data:') && !u.startsWith('blob:')) {
      errors.externalReq.push(u);
    }
  });
  return { context, page, errors };
};

const overflow = async (page) => {
  return page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    clientW: document.documentElement.clientWidth,
    bodyScrollW: document.body ? document.body.scrollWidth : 0,
  }));
};

const browser = await chromium.launch({ args: ['--no-sandbox'] });

try {
  // ============ Scenario A: 390px full game, DemoPlayer (stub user) ====
  {
    setFakeDate('2026-12-03');
    const { context, page, errors } = await newTrackedContext(browser, 390, 844);
    await page.goto(`${WEB}/`, { waitUntil: 'domcontentloaded' });
    // The splash mounts after its JS bundle + /api/splash fetch; wait for
    // the rendered day line instead of a fixed sleep (cold first load
    // can exceed 1500ms).
    await page
      .waitForFunction(() => document.body.innerText.includes('DAY #1'), { timeout: 15000 })
      .catch(() => console.log('  (splash day line did not appear in 15s)'));
    const splashText = await page.evaluate(() => document.body.innerText);
    // innerText reflects the rendered caps ("EMBERMARKET", "BRISK").
    check('A1 splash shows Embermarket', /Embermarket/i.test(splashText));
    check('A2 splash shows Game #1 / Day #1', /#1/.test(splashText), splashText.split('\n').slice(0, 8).join(' | '));
    check('A3 splash shows Brisk difficulty', /Brisk/i.test(splashText));
    check('A4 splash shows date 2026-12-03', /2026-12-03|Dec 3|December 3/.test(splashText), splashText.split('\n').slice(0, 8).join(' | '));
    const ov1 = await overflow(page);
    check('A5 splash no horizontal overflow @390', ov1.scrollW <= ov1.clientW, JSON.stringify(ov1));
    await page.screenshot({ path: `${SHOTS}/qa-01-splash-390.png` });

    // Try the splash play button (requestExpandedMode in the Reddit runtime)
    const playBtn = page.locator('button').first();
    const btnText = (await playBtn.innerText().catch(() => '')).trim();
    await playBtn.click().catch((e) => console.log('  (splash button click threw: ' + e.message.split('\n')[0] + ')'));
    await page.waitForTimeout(1200);
    const urlAfterPlay = page.url();
    const unexpectedPageErrors = errors.page.filter((message) => !isKnownLocalOnly(message));
    if (errors.page.some(isKnownLocalOnly)) {
      console.log(`  (KNOWN LOCAL-ONLY artifact: "${KNOWN_LOCAL_ONLY_PAGE_ERROR}" — requestExpandedMode needs the Reddit runtime; must be confirmed on Reddit, see polish.md)`);
    }
    check('A6 splash play button: no unexpected page error', unexpectedPageErrors.length === 0, `url=${urlAfterPlay} btn="${btnText}" unexpected=${JSON.stringify(unexpectedPageErrors)}`);

    await page.goto(`${WEB}/game.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('section[aria-label="Market board"]', { timeout: 15000 });
    await page.waitForTimeout(800);
    const boardText = await page.evaluate(() => document.body.innerText);
    const goods = ['Silk', 'Spice', 'Tea', 'Jade', 'Lanterns', 'Rice'];
    check('A7 board shows all 6 goods', goods.every((g) => boardText.includes(g)), goods.filter((g) => !boardText.includes(g)).join(',') || 'all present');
    check('A8 purse 100 + 4 trades left', /100/.test(boardText) && /4 trades left/.test(boardText));
    check('A9 how-to lines present', /Buy low, sell high/.test(boardText));
    check('A10 mood meter present', (await page.locator('section[aria-label="Market mood"]').count()) === 1);
    check('A11 tape empty state', /No trades on the tape yet/.test(boardText));
    check('A12 trend words present', /Rising|Falling|Flat/.test(boardText));
    const ov2 = await overflow(page);
    check('A13 board no horizontal overflow @390', ov2.scrollW <= ov2.clientW, JSON.stringify(ov2));
    await page.screenshot({ path: `${SHOTS}/qa-02-board-390.png` });

    // Failure path 1: Sell with no holdings — button must be disabled
    const teaCard = page.locator('section[aria-label="Market board"] article, section[aria-label="Market board"] > div').filter({ hasText: 'Tea' }).first();
    const sellTea = teaCard.locator('button', { hasText: 'Sell 1' });
    check('A14 sell Tea disabled with 0 holdings', await sellTea.isDisabled());

    // Buy Jade @60 (Day 1 open 60, cycle 1) -> purse 40, trades 3
    const jadeCard = page.locator('section[aria-label="Market board"] article, section[aria-label="Market board"] > div').filter({ hasText: 'Jade' }).first();
    const buyJade = jadeCard.locator('button', { hasText: /^Buy 1/ });
    await buyJade.click();
    await page.waitForTimeout(800);
    let t = await page.evaluate(() => document.body.innerText);
    check('A15 buy Jade: purse drops to 40, trades 3', /40/.test(t) && /3 trades left/.test(t));
    check('A16 tape shows the Jade buy', /bought 1 Jade/.test(t));
    check('A17 holdings Jade 1', /You hold 1/.test(t));

    // Failure path 2: buy Jade again with 40 coins -> disabled (price ~62)
    const buyJade2 = jadeCard.locator('button', { hasText: /^Buy 1/ });
    check('A18 second Jade buy disabled when coins < price', await buyJade2.isDisabled());
    const jadeBtnLabel = await buyJade2.innerText().catch(() => '');
    console.log(`  (Jade buy button label when unaffordable: "${jadeBtnLabel.trim()}")`);

    // Buy Tea @21 (rising +1.03%) -> purse 19, trades 2
    const teaCardBuy = page.locator('section[aria-label="Market board"] article, section[aria-label="Market board"] > div').filter({ hasText: 'Tea' }).first();
    await teaCardBuy.locator('button', { hasText: /^Buy 1/ }).click();
    await page.waitForTimeout(800);
    t = await page.evaluate(() => document.body.innerText);
    check('A19 buy Tea: purse drops to 19, trades 2 left', /19/.test(t) && /2 trades left/.test(t));

    // Buy Rice @8 -> purse 11, trades 1
    const riceCard = page.locator('section[aria-label="Market board"] article, section[aria-label="Market board"] > div').filter({ hasText: 'Rice' }).first();
    await riceCard.locator('button', { hasText: /^Buy 1/ }).click();
    await page.waitForTimeout(800);
    t = await page.evaluate(() => document.body.innerText);
    check('A20 buy Rice: purse drops to 11, trades 1 left', /11/.test(t) && /1 trade left/.test(t));

    // Sell 1 Jade @ ~64 -> purse 75, trades 0
    await jadeCard.locator('button', { hasText: 'Sell 1' }).click();
    await page.waitForTimeout(800);
    t = await page.evaluate(() => document.body.innerText);
    check('A21 sell Jade: 0 trades left', /0 trades left/.test(t));

    // Failure path 3: 5th trade — all trade buttons disabled
    const allTradeBtns = page.locator('section[aria-label="Market board"] button');
    const enabledCount = await allTradeBtns.evaluateAll((els) => els.filter((e) => !e.disabled).length);
    check('A22 5th trade blocked: 0 enabled trade buttons', enabledCount === 0, `enabled=${enabledCount}`);
    await page.screenshot({ path: `${SHOTS}/qa-03-after-trades-390.png` });

    // Ring the bell
    const bellBtn = page.locator('button', { hasText: 'Ring the bell' });
    const bellLabel = await bellBtn.innerText();
    console.log(`  (bell label before ring: "${bellLabel.trim()}")`);
    await bellBtn.click();
    await page.waitForSelector('section[aria-label="Results"]', { timeout: 10000 });
    await page.waitForTimeout(800);
    t = await page.evaluate(() => document.body.innerText);
    check('A23 result screen appears after ring', /TODAY'S LEDGER|Today's ledger|LEDGER/i.test(t));
    check('A24 result lists all 4 trades', (t.match(/Jade|Tea|Rice/g) || []).length >= 4, `mentions=${(t.match(/Jade|Tea|Rice/g) || []).length}`);
    check('A25 result shows wealth + score', /wealth/i.test(t) && /score/i.test(t));
    // Cycle-1 flow settles at wealth 105 (75 coins + Tea 22 + Rice 8),
    // score (105 − 100) × 25 = 125 — proof the new Day #1 is playable.
    check('A25b result is wealth 105, score 125', /105/.test(t) && /125\s*\/\s*400/.test(t), t.split('\n').filter((l) => /wealth|score/i.test(l)).slice(0, 4).join(' | '));
    check('A26 result shows streak', /streak/i.test(t));
    check('A27 countdown to next market present', /Next market in/i.test(t));
    const ov3 = await overflow(page);
    check('A28 result no horizontal overflow @390', ov3.scrollW <= ov3.clientW, JSON.stringify(ov3));
    await page.screenshot({ path: `${SHOTS}/qa-04-result-390.png` });
    // Extract wealth/score numbers
    const wealthLine = t.split('\n').filter((l) => /wealth|score|coins/i.test(l)).slice(0, 6);
    console.log('  (result lines: ' + wealthLine.join(' | ') + ')');

    // Share + subscribe
    const shareBtn = page.locator('button', { hasText: /Share/i }).first();
    await shareBtn.click();
    await page.waitForTimeout(1200);
    t = await page.evaluate(() => document.body.innerText);
    check('A29 share succeeds (shared state / no error)', /Shared|shared|posted/i.test(t), 'see screenshot');
    const subBtn = page.locator('button', { hasText: /Subscribe/i }).first();
    if (await subBtn.count()) {
      await subBtn.click();
      await page.waitForTimeout(1200);
      t = await page.evaluate(() => document.body.innerText);
      check('A30 subscribe succeeds', /Subscribed|subscribed|You're in|following/i.test(t));
    } else {
      check('A30 subscribe button exists', false, 'no Subscribe button found on result');
    }
    await page.screenshot({ path: `${SHOTS}/qa-05-result-shared-390.png` });

    // Leaderboard tabs incl. re-click regression (polish finding #2)
    // The stub always logs in as DemoPlayer, so the row carries that
    // name — "Anonymous" only appears for logged-out players (covered
    // by the stub test's anonymous section, not by this browser run).
    const lb = page.locator('section[aria-label="Leaderboards"]');
    await lb.scrollIntoViewIfNeeded();
    await page.waitForTimeout(1500);
    t = await page.evaluate(() => document.body.innerText);
    check('A31 daily leaderboard shows the DemoPlayer row', /DemoPlayer/.test(t));
    const streaksTab = page.locator('button', { hasText: 'Streaks' }).first();
    await streaksTab.click();
    await page.waitForTimeout(1200);
    t = await page.evaluate(() => document.body.innerText);
    check('A32 streaks tab loads', /Streak/i.test(t) && !/Reading the ledger/.test(t));
    const dailyTab = page.locator('button', { hasText: 'Daily' }).first();
    await dailyTab.click();
    await page.waitForTimeout(1200);
    await dailyTab.click(); // re-click active tab — must NOT freeze
    await page.waitForTimeout(1500);
    t = await page.evaluate(() => document.body.innerText);
    check('A33 re-click active Daily tab does not freeze panel', !/Reading the ledger/.test(t) && /DemoPlayer/.test(t));
    await page.screenshot({ path: `${SHOTS}/qa-06-leaderboard-390.png` });

    // Yesterday + stats
    const yest = page.locator('section[aria-label="Yesterday\'s market"]');
    check('A34 yesterday panel present', (await yest.count()) > 0);
    if ((await yest.count()) > 0) {
      const yt = await yest.innerText();
      check('A35 yesterday day-1 empty state honest', /No market yesterday|first|yet/i.test(yt), yt.split('\n').slice(0, 4).join(' | '));
      // P1 fix: the empty state must name the real first market day.
      check('A35b yesterday empty state says December 3', /December 3/.test(yt), yt.split('\n').slice(0, 4).join(' | '));
    }
    const stats = page.locator('section[aria-label="Your stats"]');
    check('A36 stats panel present', (await stats.count()) > 0);

    // Error tallies for scenario A (the known local-only devvit error
    // from the splash button click is tolerated — see A6).
    check('A37 zero console errors (scenario A)', errors.console.length === 0, JSON.stringify(errors.console.slice(0, 3)));
    check(
      'A38 zero unexpected page errors (scenario A)',
      errors.page.filter((message) => !isKnownLocalOnly(message)).length === 0,
      JSON.stringify(errors.page.slice(0, 3))
    );
    check('A39 zero failed requests (scenario A)', errors.failedReq.length === 0, JSON.stringify(errors.failedReq.slice(0, 3)));
    check('A40 zero external requests (scenario A)', errors.externalReq.length === 0, JSON.stringify(errors.externalReq.slice(0, 3)));
    await context.close();
  }

  // ============ Scenario B: ring with 0 trades (fresh day) ============
  // The stub has ONE identity (DemoPlayer) for every browser context, so
  // a second scenario on the same day would find an already-played day
  // with no bell. Advance the fake date to Game #2 (2026-12-04) — a
  // fresh day for the same player — and ring with 0 trades there.
  {
    setFakeDate('2026-12-04');
    const { context, page, errors } = await newTrackedContext(browser, 390, 844);
    await page.goto(`${WEB}/game.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('section[aria-label="Market board"]', { timeout: 15000 });
    await page.waitForTimeout(600);
    const bellBtn = page.locator('button', { hasText: 'Ring the bell' });
    check('B1 bell enabled before any trade', await bellBtn.isEnabled());
    await bellBtn.click();
    await page.waitForSelector('section[aria-label="Results"]', { timeout: 10000 });
    await page.waitForTimeout(600);
    const t = await page.evaluate(() => document.body.innerText);
    check('B2 ring with 0 trades: wealth 100, score 0', /100/.test(t) && /score 0|0 \/ 400|Score[^0-9]*0\b/i.test(t), t.split('\n').filter((l) => /wealth|score/i.test(l)).slice(0, 4).join(' | '));
    check('B3 zero console errors (scenario B)', errors.console.length === 0, JSON.stringify(errors.console.slice(0, 3)));
    check('B4 zero page errors (scenario B)', errors.page.length === 0, JSON.stringify(errors.page.slice(0, 3)));
    await page.screenshot({ path: `${SHOTS}/qa-07-ring-zero-390.png` });
    await context.close();
  }

  // ============ Scenario C: 1920px desktop ============
  {
    setFakeDate('2026-12-03');
    const { context, page, errors } = await newTrackedContext(browser, 1920, 1080);
    await page.goto(`${WEB}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1200);
    const ovS = await overflow(page);
    check('C1 splash no overflow @1920', ovS.scrollW <= ovS.clientW, JSON.stringify(ovS));
    await page.goto(`${WEB}/game.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('section[aria-label="Market board"]', { timeout: 15000 });
    await page.waitForTimeout(800);
    const ovG = await overflow(page);
    check('C2 game no overflow @1920', ovG.scrollW <= ovG.clientW, JSON.stringify(ovG));
    const appWidth = await page.evaluate(() => {
      const main = document.querySelector('main') || document.body.firstElementChild;
      return main ? Math.round(main.getBoundingClientRect().width) : -1;
    });
    check('C3 game column constrained (<= ~640px) @1920', appWidth > 0 && appWidth <= 700, `main width=${appWidth}px`);
    check('C4 zero console errors @1920', errors.console.length === 0, JSON.stringify(errors.console.slice(0, 3)));
    check('C5 zero page errors @1920', errors.page.length === 0, JSON.stringify(errors.page.slice(0, 3)));
    await page.screenshot({ path: `${SHOTS}/qa-08-board-1920.png` });
    await context.close();
  }
} finally {
  await browser.close();
}

const passed = results.filter((r) => r.ok).length;
const failed = results.filter((r) => !r.ok);
console.log(`\n==== QA PLAYTEST SUMMARY: ${passed}/${results.length} pass ====`);
if (failed.length) {
  console.log('FAILED:');
  failed.forEach((f) => console.log(` - ${f.name} — ${f.detail}`));
}
writeFileSync(join(SHOTS, 'playtest-results.json'), JSON.stringify(results, null, 2));
process.exitCode = failed.length === 0 ? 0 : 1;
