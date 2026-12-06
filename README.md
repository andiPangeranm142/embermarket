# Embermarket — The Daily Night Market

A daily trading game on Devvit Web for the Reddit Game of the Day Hackathon 2026.

**The game:** six goods. Four trades. One bell. Every day a new market opens at
midnight UTC: six stalls (Silk, Spice, Tea, Jade, Lanterns, Rice) with prices set
by a 50-day seeded rotation. You start with 100 coins and 4 trades. Every trade
anyone makes moves the price for everyone — buy and the price climbs, sell and it
falls. When you are done, ring the bell to settle: your wealth is your coins plus
your holdings at live prices. Reach 112 coins for a perfect day (score 400 of
400). Come back tomorrow — streaks earn lantern flair, and the daily leaderboard
crowns the best merchant.

- **App:** Embermarket — https://developers.reddit.com/apps/embermarket
- **Home:** r/EmbermarketDaily — https://www.reddit.com/r/EmbermarketDaily/
- **Epoch:** 2026-12-03 (Day #1). New post every day at 00:00 UTC.
- **Stack:** Devvit Web, React 19 + Tailwind 4 + Vite, Hono REST, Redis,
  @devvit/analytics (Journeys). No external APIs, no LLM.

## How to play

1. Read the board: each stall shows its opening price, a 7-day chart, a trend
   arrow (Rising / Falling / Flat), and the live price.
2. Buy low, sell high. Each trade moves that good's price ±2% (net buys) plus a
   drift step set by the 3-day momentum. You have 4 trades a day.
3. Ring the bell any time to settle. Score = `clamp(round((wealth − 100) × 25), 0, 300) + (wealth ≥ 112 ? 100 : 0)`, max 400 — a good solo day scores 200–225, perfect needs the crowd (see Scoring).
4. Share your result as a reply to the pinned discussion comment, and defend your streak tomorrow.

Streak flair (best-effort): 3 days → 🏮 Stall Keeper · 7 days → 🏮 Master Merchant ·
30 days → 🏮 Ember Tycoon.

## Scoring (rebalanced in v0.0.4, 3 Dec 2026)

Each coin of profit over 100 is worth 25 points (capped at 300), plus 100
when wealth reaches 112. Max 400, reached at wealth 112. The bounds were
measured exhaustively with the real engine (all buy/sell sequences, all 50
days): the best solo play reaches wealth 102–109 (median 108), so a good
solo day scores 200–225, a mediocre day 100–175, the worst day 50 — and
no solo day can reach 112, so a perfect day genuinely needs the crowd.
With the crowd (buy 1 unit, 9 crowd buys push it) 41 of 50 days reach
112, including Game #1 (buy 1 Jade @ 60, crowd pushes Jade to 80, ring at
wealth 120 → 400/400 PERFECT DAY). The first formula (3 points per coin,
perfect at 120) scored a good solo day 24/400 and a profitable day 3/400
— the game felt unwinnable. Andi's Game #1 record (wealth 101, 3/400)
stays as played; the rebalance applies from Game #2.

**Demo video note:** the video was recorded on v0.0.3 scoring and shows
the crowd play above as 160/400; the live game now scores the same play
400/400. The video itself is final and untouched — only the numbers
changed. The video also briefly shows the in-game subscribe button,
which was removed in v0.0.5 (see Limits).

## Screenshots (pending live playtest 3 Dec)

Live Reddit screenshots will be added after the live playtest on 3 Dec 2026.
The images below are from the **local browser playtest** (headless Chromium,
390px, simulated game #33, 2027-01-04, Wild, cycle 32) — real client + real API
server, not mockups. They live in `../playtest/shots/`. (An earlier draft of
this file said 2027-01-05; the run was cycle 32, i.e. 2027-01-04. Under the
v0.0.3 rotation offset the same market is game #32 on 2027-01-03.) The
repeatable QA playtest for the new Game #1 lives in `../playtest/shots-qa/`
(see the proof table).

| Shot | Shows |
|---|---|
| `01-splash-390.png` | Feed (splash) view: game # / date / difficulty / mood |
| `02-board-390.png` | The market board: 6 stalls, sparklines, trend arrows, purse + trades left |
| `03-after-trade-390.png` | After selling Jade at the crowd-pushed price |
| `04-result-390.png` | Result: 181/400, 127 coins, PERFECT DAY, today's ledger, share buttons — recorded under v0.0.3 scoring (the same play scores 400/400 under v0.0.4) |
| `05-result-shared-390.png` | After sharing to comments (shot predates v0.0.5 — the subscribe button visible here was removed; see Limits) |
| `06-leaderboard-390.png` | Daily + streak leaderboards |

## Proof table

Every claim below was produced by running the command shown, on 3 Dec 2026.
Re-run them yourself: `npm run test`, `npm run test:types`, `npm run lint`,
`npm run build`, `npm run test:stub`, `npm run verify:rotation`.

| Gate | Command | Result |
|---|---|---|
| Unit tests (engine) | `npm run test:unit` | **30/30 pass** — prices (bounds all 50 days, drift matches 3-day momentum, ±2% per net trade, caps), rotation (50 unique, split 17/17/16, offset 1 puts a playable market on Game #1, no dead day in games 1–14, all-falling market on Game #50), scoring (v0.0.4 rebalance: every day scores above 0 solo, none reaches perfect alone, crowd reaches 112 on 41/50 days, max 400 at wealth ≥ 112), streaks, share text, YesterdayPanel first-market date derived from the epoch |
| Rotation | `npm run verify:rotation` | **PASS** — 50 unique markets, calm 17 / brisk 17 / wild 16, day 51 repeats day 1, playability: Game #1 has 2 rising goods (Tea +1.03%, Jade +1.28%), best solo hold 200/200/200/175/225/225/175/200/175/175/100/150/175/200 for games 1–14, min 50 across all 50 days, no dead day; crowd-assisted perfect on Game #1 at wealth 120, 41/50 days reach 112 |
| Stub test (all API routes) | `npm run test:stub` | **73/73 assertions pass** — anonymous play (stateless + browser-id), pre-epoch guard, trade valid/rejected (no coins, no holding, no trades left), ring + settle, flair milestone day 3, scheduler exactly 1 post, menu + install trigger, share-comment + pinned comment, subscribe API route (the UI button was removed in v0.0.5; the route stays, unused by the client), reinstall guard (post on Reddit + marker wiped → no second post; fresh day → exactly one post), remove-duplicate menu action (deletes only the duplicate, no-op afterwards) |
| Types | `npm run test:types` | **clean** (tsc, 0 errors) |
| Lint | `npm run lint` | **clean** (eslint, 0 errors) |
| Build | `npm run build` | **complete** (vite, ~2s) |
| Browser playtest | `node tools/qa-playtest.mjs` (QA script, see `tools/qa-playtest.mjs`) | **51/51 checks pass** — splash → board → 4 trades → ring → result → share → leaderboards (390px) + ring-with-0-trades (Game #2) + 1920px desktop; 0 console errors, 0 failed requests, 0 external requests, no horizontal overflow at any step. Check A30 asserts the Subscribe button is ABSENT from the result screen (removed in v0.0.5). The only page error in the run is the known local-only `ReferenceError: devvit is not defined` from the splash "Open the market" button (requestExpandedMode needs the Reddit runtime) — confirmed working in the live Reddit playtest 3 Dec 15:20 WIB; see Limits. |
| Played result | new Game #1 (2026-12-03, Brisk) | Bought Jade @ 60 → Tea @ 21 → Rice @ 8 → sold Jade @ 64 → rang the bell: **wealth 105, score 125/400**. Crowd path on the same day (proven live via the API): buy 1 Jade @ 60, 9 crowd buys push Jade to 80, ring: **wealth 120, score 400/400, PERFECT DAY** |

## Judging Highlights

| Criterion | Where it lives in the product |
|---|---|
| **Delightful UX** | One screen, one decision at a time: 6 stall cards with a monogram seal, a 7-day sparkline, a trend word, and one big Buy / Sell pair each. The purse and the 4 trade dots are always visible; the bell shows the live settlement wealth *before* you ring it, so the end state is never a surprise. |
| **Polish** | Paper-ledger night-market art direction (cream paper, vermilion + teal + amber ink, Zilla Slab display type, self-hosted fonts, zero external requests). Price-flash animation on every move, a stamp-in result, reduced-motion support. 390px mobile-first, no overflow, 0 console errors. |
| **Reddity** | Built from the community outward: a live market tape (last 20 trades, anonymous), a mood meter from real buy/sell data, results shared as replies to one pinned discussion comment per post, daily + all-time streak leaderboards, streak flair, and a human welcome post before any automated post. |
| **Daily Content** | A true 50-day rotation seeded by day-in-cycle (never by wall-clock date, so day 51 repeats day 1 exactly): difficulty cycles Calm/Brisk/Wild 17/17/16, each day's history is a seeded walk, today's open is yesterday's close. A new post every day at 00:00 UTC, a yesterday panel, and a countdown to the next market. The rotation is shifted by `ROTATION_OFFSET = 1` so Game #1 (the demo post) plays a rising market instead of the rotation's one all-falling market, which sits on Game #50 instead. |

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
| Subscribe button (daily reminders) | **Removed in v0.0.5** — the button failed live twice with `permission not granted for [SUBSCRIBE_TO_SUBREDDIT]` (the install's platform-side grant was stale even though `devvit.json` declares it); re-installing to re-grant would have wiped Game #1 data, so the button was removed from the UI instead. The `/api/subscribe` route stays in the server, unused by the client. |
| Anonymous play (leaderboard as "Anonymous", no streak/flair) | Done |
| Devvit Journeys (appReady / start / progress / end, once-guards) | Done — **v0.0.6 (4 Dec 2026):** added `permissions.journeys: true` to `devvit.json` (telemetry was denied live 7× on 4 Dec 08:06–08:08 WIB because the permission was missing); version-update install, no uninstall, Redis data intact. |
| Scheduler: daily post 00:00 UTC; on-install trigger (pre-epoch guarded) | Done |
| Sound (trade tick + bell chime) | Done — **v0.0.7 (6 Dec 2026):** file-free WebAudio synth (`src/client/lib/sound.ts`, ported from Aurelia's pattern): three-note bell chime on ring, soft tick on a completed trade; gesture-only, every failure falls back to silence. Restores the sound cut on 3 Dec. |
| "How to play" overlay | **Cut to 3 static lines** under the board (see Limits) |

## Demo data

First 5 days of the rotation (from `npm run verify:rotation`):

| Day | Date | Difficulty | Opens (SI / SP / TE / JA / LA / RI) |
|---|---|---|---|
| #1 | 2026-12-03 | brisk | 40 / 17 / 21 / 60 / 31 / 8 |
| #2 | 2026-12-04 | wild | 38 / 20 / 25 / 62 / 33 / 12 |
| #3 | 2026-12-05 | calm | 39 / 25 / 15 / 62 / 32 / 10 |
| #4 | 2026-12-06 | brisk | 33 / 23 / 27 / 50 / 24 / 12 |
| #5 | 2026-12-07 | wild | 38 / 29 / 23 / 59 / 36 / 10 |

Base prices: Silk 40, Spice 25, Tea 20, Jade 55, Lanterns 30, Rice 12.
Day #50 is 2027-01-21 (calm — the rotation's one all-falling market, see
Limits); day #51 repeats day #1 exactly. The rotation is shifted by
`ROTATION_OFFSET = 1` (`src/shared/game.ts`): Game #N plays cycle
`N % 50`, so Game #1 plays cycle 1 (Brisk, Tea +1.03% / Jade +1.28%
rising, best solo 200) instead of cycle 0 (all-falling, best solo 50).

Simulated browser playtest (game #33, 2027-01-04, Wild, cycle 32): Jade open 72, drift
+1.78%/step → after the demo buy + 9 crowd buys (10 steps, net +10) the live
price reached 99; sold @ 99 (+27). Rice @ 10, Tea @ 13. Closing wealth 127,
score 400/400, PERFECT DAY, streak 1 (181/400 under v0.0.3 scoring).
Under v0.0.3 the same market is game #32 (2027-01-03).

New Game #1 browser playtest (2026-12-03, Brisk, `../playtest/shots-qa/`):
Jade @ 60 → Tea @ 21 → Rice @ 8 → sell Jade @ 64 → ring at wealth 105,
score 125/400. Crowd path on the same day: buy 1 Jade @ 60, 9 crowd buys
push Jade to 80, ring at wealth 120, score 400/400, PERFECT DAY.

## Limits (honest)

- **No subscribe button (removed in v0.0.5, 3 Dec 2026).** The button
  failed live twice with `permission not granted for
  [SUBSCRIBE_TO_SUBREDDIT]` even after the v0.0.4 version-update install —
  the install's platform-side permission grant was stale, while the code
  and `devvit.json` were correct per the SDK. Re-installing to re-grant
  the permission would have wiped Game #1's data, so the button was
  removed from the result screen instead; the `/api/subscribe` route
  stays in the server, unused. The result card still covers the
  re-engagement loop (stats, streak, share to the pinned thread).
- **Sound was cut on 3 Dec, restored in v0.0.7 (6 Dec 2026).** No audio
  files: a WebAudio synth bell chime on ring plus a soft tick on a
  completed trade (`src/client/lib/sound.ts`); gesture-only, failures
  fall back to silence.
- **"How to play" is 3 static lines**, not an overlay — same reason.
- **The tape is read-modify-write.** Devvit's Redis client has no list
  commands, so the last-20 tape is a JSON string; under simultaneous trades a
  row can rarely be dropped. Cosmetic only — prices come from atomic counters
  and are never affected.
- **Diversified holding can lose up to 5 coins.** Single-good buy-and-hold
  never falls below wealth 100 (proven exhaustively over all 50 days × 6
  goods × 1–4 units, affordable sequences only); holding a spread can dip to 95 in the worst brute-forced case
  (game #39, 2027-01-10: Jade, Spice, Spice, Rice). The market is not risk-free.
- **One day in the rotation is all-falling.** Cycle 0 has all six goods
  falling (−1.68% to −1.99%/step), no rising good, best solo 50, and even
  crowd-assisted play peaks at wealth 104 (score 100, no perfect — the
  crowd model reaches 112 on 41/50 days, not this one). It is NOT deleted —
  the rotation offset puts it on Game #50 (2027-01-21), the last day of
  the cycle, after the contest (deadline 9 Dec) and judging (9–16 Dec).
  Games 1–14 (3–16 Dec) all have a best solo score ≥ 100 and at least one
  rising good on Game #1; this is enforced by `verify-rotation` check 8
  and by unit tests.
- **Anonymous stateless trades move the market without purse persistence.**
  A visitor with no browser id still moves prices and gets a correct ring
  score from client-reported state (validated, not stored); nothing persists
  for them.
- **Telemetry is best-effort in the stub.** Without a Devvit runtime the
  analytics client throws "Devvit config is not available"; the telemetry
  router answers 200 with an UNSPECIFIED receipt (logged server-side) instead
  of a 500, so a local run stays at 0 console errors. In the real Reddit
  runtime the client succeeds and returns real receipts.
- **Splash "Open the market" throws outside Reddit (local-only).** In the local playtest the splash button throws
  `ReferenceError: devvit is not defined` (it calls `requestExpandedMode`,
  which needs the Reddit runtime). No code was changed for this: it cannot
  be proven a real bug from outside Reddit, and the same call works in the
  real Devvit runtime by design. Confirmed working in the live Reddit
  playtest 3 Dec 15:20 WIB — the game was entered from the post and played
  end to end (4 trades, bell, share, streak 1).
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
# EMBERMARKET_FAKE_DATE=2026-12-03 node tools/playtest-server.mjs
#   — run the server as if it were that date (for representative playtests)
# EMBERMARKET_FAKE_DATE=2026-12-03 EMBERMARKET_FAKE_DATE_FILE=/tmp/embermarket-qa-date.txt \
#   node tools/playtest-server.mjs
#   — the server reads the date from the file on every clock read, so
#   tools/qa-playtest.mjs can advance it between scenarios
# node tools/qa-playtest.mjs     # QA browser playtest (needs the server above;
#   set EMBERMARKET_QA_WEB / EMBERMARKET_QA_API if it runs on other ports)
```

Upload + install (after all gates pass):

```bash
npx devvit@0.15.6 upload   # app: embermarket
# then install to r/EmbermarketDaily from the Devvit portal
```

Do **not** submit the app for publishing — upload + playtest only.

## License

BSD-3-Clause — see [LICENSE](LICENSE).
