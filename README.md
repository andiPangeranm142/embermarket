# Embermarket — The Daily Night Market

A daily trading game on Devvit Web for the Reddit Game of the Day Hackathon 2026.

**The game:** six goods. Four trades. One bell. Every day a new market opens at
midnight UTC: six stalls (Silk, Spice, Tea, Jade, Lanterns, Rice) with prices set
by a 50-day seeded rotation. You start with 100 coins and 4 trades. Every trade
anyone makes moves the price for everyone — buy and the price climbs, sell and it
falls. When you are done, ring the bell to settle: your wealth is your coins plus
your holdings at live prices. Reach 120 coins for a perfect day (score 181+ of
400). Come back tomorrow — streaks earn lantern flair, and the daily leaderboard
crowns the best merchant.

- **App:** Embermarket — https://developers.reddit.com/apps/embermarket
- **Home:** r/EmbermarketDaily — https://www.reddit.com/r/EmbermarketDaily/
- **Epoch:** 2026-12-04 (Day #1). New post every day at 00:00 UTC.
- **Stack:** Devvit Web, React 19 + Tailwind 4 + Vite, Hono REST, Redis,
  @devvit/analytics (Journeys). No external APIs, no LLM.

## How to play

1. Read the board: each stall shows its opening price, a 7-day chart, a trend
   arrow (Rising / Falling / Flat), and the live price.
2. Buy low, sell high. Each trade moves that good's price ±2% (net buys) plus a
   drift step set by the 3-day momentum. You have 4 trades a day.
3. Ring the bell any time to settle. Score = `clamp(round((wealth − 100) × 3), 0, 300) + (wealth ≥ 120 ? 100 : 0)`, max 400.
4. Share your result as a reply to the pinned discussion comment, subscribe for
   daily reminders, and defend your streak tomorrow.

Streak flair (best-effort): 3 days → 🏮 Stall Keeper · 7 days → 🏮 Master Merchant ·
30 days → 🏮 Ember Tycoon.

## Screenshots (pending live playtest 3 Dec)

Live Reddit screenshots will be added after the live playtest on 3 Dec 2026.
The images below are from the **local browser playtest** (headless Chromium,
390px, simulated day 2027-01-05, game #33, Wild) — real client + real API
server, not mockups. They live in `../playtest/shots/`:

| Shot | Shows |
|---|---|
| `01-splash-390.png` | Feed (splash) view: game # / date / difficulty / mood |
| `02-board-390.png` | The market board: 6 stalls, sparklines, trend arrows, purse + trades left |
| `03-after-trade-390.png` | After selling Jade at the crowd-pushed price |
| `04-result-390.png` | Result: 181/400, 127 coins, PERFECT DAY, today's ledger, share buttons |
| `05-result-shared-390.png` | After sharing to comments + subscribing |
| `06-leaderboard-390.png` | Daily + streak leaderboards |

## Proof table

Every claim below was produced by running the command shown, on 3 Dec 2026.
Re-run them yourself: `npm run test`, `npm run test:types`, `npm run lint`,
`npm run build`, `npm run test:stub`, `npm run verify:rotation`.

| Gate | Command | Result |
|---|---|---|
| Unit tests (engine) | `npm run test:unit` | **25/25 pass** — prices (bounds all 50 days, drift matches 3-day momentum, ±2% per net trade, caps), rotation (50 unique, split 17/17/16), scoring (perfect reachable, single-good hold never < 100, max 400 only at wealth ≥ 200), streaks, share text |
| Rotation | `npm run verify:rotation` | **PASS** — 50 unique markets, calm 17 / brisk 17 / wild 16, day 51 repeats day 1 |
| Stub test (all API routes) | `npm run test:stub` | **46/46 assertions pass** — anonymous play (stateless + browser-id), pre-epoch guard, trade valid/rejected (no coins, no holding, no trades left), ring + settle, flair milestone day 3, scheduler exactly 1 post, menu + install trigger, share-comment + pinned comment, subscribe |
| Types | `npm run test:types` | **clean** (tsc, 0 errors) |
| Lint | `npm run lint` | **clean** (eslint, 0 errors) |
| Build | `npm run build` | **complete** (vite, ~2s) |
| Browser playtest | headless Chromium 390px (see `../playtest/`) | **28/28 checks pass** — splash → board → 4 trades → ring → result → share → subscribe → leaderboards; 0 console errors, 0 page errors, 0 failed requests, no horizontal overflow at any step |
| Played result | simulated day #33 (Wild), 2027-01-05 | Bought Jade @ 72 → crowd bought 9 more → sold @ 99 → bought Rice @ 10 + Tea @ 13 → rang the bell: **wealth 127, score 181/400, PERFECT DAY** |

## Judging Highlights

| Criterion | Where it lives in the product |
|---|---|
| **Delightful UX** | One screen, one decision at a time: 6 stall cards with a monogram seal, a 7-day sparkline, a trend word, and one big Buy / Sell pair each. The purse and the 4 trade dots are always visible; the bell shows the live settlement wealth *before* you ring it, so the end state is never a surprise. |
| **Polish** | Paper-ledger night-market art direction (cream paper, vermilion + teal + amber ink, Zilla Slab display type, self-hosted fonts, zero external requests). Price-flash animation on every move, a stamp-in result, reduced-motion support. 390px mobile-first, no overflow, 0 console errors. |
| **Reddity** | Built from the community outward: a live market tape (last 20 trades, anonymous), a mood meter from real buy/sell data, results shared as replies to one pinned discussion comment per post, daily + all-time streak leaderboards, streak flair, a subscribe button, and a human welcome post before any automated post. |
| **Daily Content** | A true 50-day rotation seeded by day-in-cycle (never by wall-clock date, so day 51 repeats day 1 exactly): difficulty cycles Calm/Brisk/Wild 17/17/16, each day's history is a seeded walk, today's open is yesterday's close. A new post every day at 00:00 UTC, a yesterday panel, and a countdown to the next market. |

## Architecture

```mermaid
flowchart TB
    subgraph reddit["Reddit"]
        feed["splash.html (feed)"]
        game["game.html (expanded)"]
    end
    subgraph client["Client (React 19 + Tailwind 4)"]
        app["App.tsx"]
        board["MarketBoard · TapePanel · MoodMeter"]
        result["ResultScreen · LeaderboardPanel · YesterdayPanel"]
        lib["lib/api · telemetry · format · clipboard · notify"]
    end
    subgraph server["Server (Hono REST)"]
        routes["routes/api · scheduler · menu · triggers · telemetry"]
        core["core/store · pin · flair · post"]
    end
    subgraph redis["Redis"]
        counters["trade counters (price truth)"]
        tape["tape:{date} (last 20 trades)"]
        plays["play:{user}:{date} · streak · stats · leaderboards"]
    end
    feed --> app
    game --> app
    app --> board
    app --> result
    app --> lib
    lib --> routes
    routes --> core
    core --> redis
```

Prices are **never stored** — they are computed from Redis counters on every
read (`livePrice = round(open × (1 + drift × min(steps, 10) + 0.02 × netBuys))`,
clamped to `[0.7×, 1.6×]` of open). The market is the same for everyone because
the counters are the market.

## Feature status

| Feature | Status |
|---|---|
| Daily market (6 goods, 50-day rotation, 3 difficulties) | Done |
| Live prices from crowd trades (±2% per net trade + momentum drift) | Done |
| 4 trades/day, purse 100, ring-the-bell settlement, score /400, perfect day | Done |
| Market tape (last 20), mood meter (real data), trend arrows + sparklines | Done |
| Daily + streak leaderboards, yesterday panel, stats, countdown | Done |
| Streak flair (3 / 7 / 30 days, best-effort) | Done |
| Pinned discussion comment per post; shares post as its children | Done |
| Subscribe button (daily reminders) | Done |
| Anonymous play (leaderboard as "Anonymous", no streak/flair) | Done |
| Devvit Journeys (appReady / start / progress / end, once-guards) | Done |
| Scheduler: daily post 00:00 UTC; on-install trigger (pre-epoch guarded) | Done |
| Sound (coin chime + bell) | **Cut** — removed for the 3 Dec same-day schedule (see Limits) |
| "How to play" overlay | **Cut to 3 static lines** under the board (see Limits) |

## Demo data

First 5 days of the rotation (from `npm run verify:rotation`):

| Day | Date | Difficulty | Opens (SI / SP / TE / JA / LA / RI) |
|---|---|---|---|
| #1 | 2026-12-04 | calm | 37 / 21 / 24 / 40 / 28 / 9 |
| #2 | 2026-12-05 | brisk | 40 / 17 / 21 / 60 / 31 / 8 |
| #3 | 2026-12-06 | wild | 38 / 20 / 25 / 62 / 33 / 12 |
| #4 | 2026-12-07 | calm | 39 / 25 / 15 / 62 / 32 / 10 |
| #5 | 2026-12-08 | brisk | 33 / 23 / 27 / 50 / 24 / 12 |

Base prices: Silk 40, Spice 25, Tea 20, Jade 55, Lanterns 30, Rice 12.
Day #50 is 2027-01-22 (brisk); day #51 repeats day #1 exactly.

Simulated browser playtest (day #33, 2027-01-05, Wild): Jade open 72, drift
+1.78%/step → after the demo buy + 9 crowd buys (10 steps, net +10) the live
price reached 99; sold @ 99 (+27). Rice @ 10, Tea @ 13. Closing wealth 127,
score 181/400, PERFECT DAY, streak 1.

## Limits (honest)

- **Sound was cut.** No coin chime, no bell sound — the 3 Dec same-day
  schedule (build → submit in one day, direct order from the developer) left
  no room to record and QA audio. The bell is visual only.
- **"How to play" is 3 static lines**, not an overlay — same reason.
- **The tape is read-modify-write.** Devvit's Redis client has no list
  commands, so the last-20 tape is a JSON string; under simultaneous trades a
  row can rarely be dropped. Cosmetic only — prices come from atomic counters
  and are never affected.
- **Diversified holding can lose up to 5 coins.** Single-good buy-and-hold
  never falls below wealth 100 (proven exhaustively over all 50 days × 6
  goods × 1–4 units); holding a spread can dip to 95 in the worst brute-forced
  case (day 21: Jade, Spice, Spice, Tea). The market is not risk-free.
- **Anonymous stateless trades move the market without purse persistence.**
  A visitor with no browser id still moves prices and gets a correct ring
  score from client-reported state (validated, not stored); nothing persists
  for them.
- **Telemetry is best-effort in the stub.** Without a Devvit runtime the
  analytics client throws "Devvit config is not available"; the telemetry
  router answers 200 with an UNSPECIFIED receipt (logged server-side) instead
  of a 500, so a local run stays at 0 console errors. In the real Reddit
  runtime the client succeeds and returns real receipts.
- **Elapsed time is client-reported.** The result screen shows the time from
  first trade to the bell as reported by the client; it is display-only and
  never affects score, rank, or streak.

## Develop

```bash
npm install
npm run build          # vite build (client + server)
npm run test           # unit tests + rotation check
npm run test:stub      # API routes vs the Devvit stub
npm run test:types     # tsc
npm run lint           # eslint
node tools/playtest-server.mjs   # local playtest: web :8937, api :8938
# EMBERMARKET_FAKE_DATE=2027-01-05 node tools/playtest-server.mjs
#   — run the server as if it were that date (for representative playtests)
```

Upload + install (after all gates pass):

```bash
npx devvit@0.15.6 upload   # app: embermarket
# then install to r/EmbermarketDaily from the Devvit portal
```

Do **not** submit the app for publishing — upload + playtest only.

## License

BSD-3-Clause — see [LICENSE](LICENSE).
