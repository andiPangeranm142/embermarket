/**
 * Embermarket — the expanded (game) view.
 *
 * Flow: load today's market → read the six charts → trade up to 4 times
 * (every trade moves the live price for everyone) → ring the bell to
 * settle → result ledger with score, rank, streak, flair, and the share
 * step. The market keeps ticking live from other players'
 * trades (a 20s refresh) even after the bell.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { GameResult, GoodMarket, TodayResponse, TradeSide } from '../../shared/api';
import {
  PERFECT_WEALTH,
  TRADES_PER_DAY,
  applyFinishedStats,
  buildShareText,
  emptyHoldings,
  scoreForWealth,
  wealthOf,
} from '../../shared/game';
import { Countdown } from './Countdown';
import { LeaderboardPanel } from './LeaderboardPanel';
import { MarketBoard } from './MarketBoard';
import { MoodMeter } from './MoodMeter';
import { ResultScreen } from './ResultScreen';
import { ErrorState, LoadingState } from './States';
import { TapePanel } from './TapePanel';
import { YesterdayPanel } from './YesterdayPanel';
import {
  fetchToday,
  getAnonId,
  submitRing,
  submitTrade,
  toErrorMessage,
} from '../lib/api';
import { formatDate } from '../lib/format';
import { notify } from '../lib/notify';
import { playBellChime, playTradeTick, prepareSound } from '../lib/sound';
import {
  reportAppReady,
  reportGameEnd,
  reportGameStart,
  reportProgress,
} from '../lib/telemetry';

const POLL_MS = 20_000;

export const App = () => {
  const [today, setToday] = useState<TodayResponse | undefined>(undefined);
  const [status, setStatus] = useState<'loading' | 'error' | 'ready'>('loading');
  const [error, setError] = useState('');
  const [result, setResult] = useState<GameResult | undefined>(undefined);
  const [tradingGood, setTradingGood] = useState<string | undefined>(undefined);
  const [tradeError, setTradeError] = useState('');
  const [ringing, setRinging] = useState(false);
  const [ringError, setRingError] = useState('');
  const startedAtRef = useRef<number | undefined>(undefined);
  const busyRef = useRef(false);
  const journeyEndedRef = useRef(false);

  const applyToday = useCallback((response: TodayResponse) => {
    setToday(response);
    if (response.alreadyPlayed && response.previousResult !== undefined) {
      setResult(response.previousResult);
    }
    setStatus('ready');
  }, []);

  const load = useCallback(async () => {
    try {
      applyToday(await fetchToday());
    } catch (err) {
      setError(toErrorMessage(err));
      setStatus('error');
    }
  }, [applyToday]);

  useEffect(() => {
    reportAppReady();
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchToday()
      .then((response) => {
        if (!cancelled) {
          applyToday(response);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) {
          return;
        }
        setError(toErrorMessage(err));
        setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [applyToday]);

  // Live market: refresh the board every 20s so prices keep ticking from
  // other players' trades. Skipped while a trade or ring is in flight.
  useEffect(() => {
    if (status !== 'ready') {
      return undefined;
    }
    const timer = window.setInterval(() => {
      if (busyRef.current) {
        return;
      }
      fetchToday()
        .then((response) => {
          setToday(response);
          if (response.alreadyPlayed && response.previousResult !== undefined) {
            setResult(response.previousResult);
          }
        })
        .catch(() => {
          // A failed poll is silent — the board keeps its last prices.
        });
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [status]);

  const handleTrade = useCallback(
    async (good: GoodMarket['good'], side: TradeSide) => {
      if (today === undefined || result !== undefined || tradingGood !== undefined) {
        return;
      }
      if (startedAtRef.current === undefined) {
        startedAtRef.current = Date.now();
        reportGameStart();
      }
      // Warm the audio context inside the tap gesture so the tick can
      // play after the async trade round trip.
      prepareSound();
      setTradingGood(good);
      setTradeError('');
      busyRef.current = true;
      try {
        const response = await submitTrade({
          good,
          side,
          anonId: getAnonId(),
          coins: today.coins,
          holdings: today.holdings,
          tradesUsed: today.tradesUsed,
        });
        setToday((current) =>
          current === undefined
            ? current
            : {
                ...current,
                market: response.market,
                coins: response.coins,
                holdings: response.holdings,
                tradesUsed: response.tradesUsed,
                tradesLeft: response.tradesLeft,
                trades: [
                  ...current.trades,
                  {
                    good: response.good,
                    side: response.side,
                    price: response.price,
                    at: Date.now(),
                  },
                ],
                tape: response.tape,
                mood: response.mood,
              }
        );
        playTradeTick();
        reportProgress(response.tradesUsed / TRADES_PER_DAY, 'trade', `${side}_${good}`);
        notify(
          side === 'buy'
            ? `Bought 1 ${good} at ${response.price} — the market moved.`
            : `Sold 1 ${good} at ${response.price} — the market moved.`
        );
      } catch (err) {
        const message = toErrorMessage(err);
        setTradeError(message);
        notify(message);
      } finally {
        setTradingGood(undefined);
        busyRef.current = false;
      }
    },
    [today, result, tradingGood]
  );

  const handleRing = useCallback(async () => {
    if (today === undefined || result !== undefined || ringing) {
      return;
    }
    setRinging(true);
    setRingError('');
    busyRef.current = true;
    // Warm the audio context inside the tap gesture so the chime can
    // play after the async ring round trip.
    prepareSound();
    try {
      const elapsedMs =
        startedAtRef.current === undefined
          ? 0
          : Date.now() - startedAtRef.current;
      const response = await submitRing({
        coins: today.coins,
        holdings: today.holdings,
        trades: today.trades,
        elapsedMs,
        anonId: getAnonId(),
      });
      playBellChime();
      if (!journeyEndedRef.current) {
        journeyEndedRef.current = true;
        reportGameEnd(response.perfect, response.score);
      }
      if (response.result !== undefined) {
        setResult(response.result);
        if (response.stats !== undefined) {
          const stats = response.stats;
          setToday((current) =>
            current === undefined
              ? current
              : applyFinishedStats({ ...current, alreadyPlayed: true }, stats)
          );
        } else {
          setToday((current) =>
            current === undefined ? current : { ...current, alreadyPlayed: true }
          );
        }
      } else {
        // Stateless guest: scored, but nothing persists — build the result
        // screen locally from the scored response.
        const wealth = response.wealth;
        setResult({
          score: response.score,
          wealth,
          coins: today.coins,
          holdings: today.holdings,
          trades: today.trades,
          timeMs: elapsedMs,
          perfect: response.perfect,
          rank: undefined,
          totalPlayers: 0,
          streak: 0,
          bestStreak: today.stats.bestStreak,
          flairEarned: undefined,
          flairAwarded: false,
          shareText: buildShareText({
            gameNumber: today.gameNumber,
            score: response.score,
            wealth,
            streak: 0,
            difficulty: today.difficulty,
            perfect: response.perfect,
          }),
        });
        setToday((current) =>
          current === undefined ? current : { ...current, alreadyPlayed: true }
        );
      }
    } catch (err) {
      const message = toErrorMessage(err);
      setRingError(message);
      notify(message);
    } finally {
      setRinging(false);
      busyRef.current = false;
    }
  }, [today, result, ringing]);

  if (status === 'loading' || today === undefined) {
    return (
      <div className="flex min-h-screen flex-col bg-paper">
        <LoadingState label="Opening the market…" />
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="flex min-h-screen flex-col bg-paper">
        <ErrorState
          message={error === '' ? 'The market is quiet — try again.' : error}
          onRetry={() => {
            setStatus('loading');
            setError('');
            void load();
          }}
        />
      </div>
    );
  }

  const finished = result !== undefined;
  const stats = today.stats;
  const livePrices = emptyHoldings();
  for (const good of today.market.goods) {
    livePrices[good.good] = good.livePrice;
  }
  const liveWealth = wealthOf(today.coins, today.holdings, livePrices);
  const liveScore = scoreForWealth(liveWealth);
  const hasAnonId = getAnonId() !== undefined;

  return (
    <div className="relative min-h-screen bg-paper pb-10">
      <main className="relative mx-auto flex w-full max-w-[560px] flex-col gap-4 px-4 pt-6">
        {/* Header */}
        <header className="flex flex-col items-center gap-1 text-center">
          <h1 className="font-display text-3xl font-bold tracking-[0.18em] text-ink">
            🏮 EMBERMARKET
          </h1>
          <p className="font-body text-lg italic text-ink-soft">
            The Daily Night Market
          </p>
          <p className="mt-1 flex flex-wrap items-center justify-center gap-2 font-display text-xs tracking-widest text-ink-soft">
            <span>
              DAY #{today.gameNumber} · {formatDate(today.date)}
            </span>
            <span className="rounded-full border border-paper-edge bg-paper-deep px-2 py-0.5 uppercase">
              {today.difficulty}
            </span>
            {today.streak > 0 ? (
              <span className="rounded-full border border-gold bg-paper-deep px-2 py-0.5">
                🏮 {today.streak}-DAY STREAK
              </span>
            ) : undefined}
          </p>
          {/* Purse + trades left */}
          <div className="mt-2 flex items-center gap-4">
            <span className="flex items-center gap-2 rounded-full bg-vermilion px-4 py-1.5 font-display text-base font-bold tabular-nums text-paper-white">
              Purse {today.coins}
            </span>
            <span
              className="flex items-center gap-1.5"
              aria-label={`${today.tradesLeft} trades left today`}
            >
              {Array.from({ length: TRADES_PER_DAY }, (_, i) => (
                <span
                  key={i}
                  aria-hidden="true"
                  className={`h-3 w-3 rounded-full border ${
                    i < today.tradesLeft
                      ? 'border-vermilion bg-vermilion'
                      : 'border-paper-edge bg-paper-deep'
                  }`}
                />
              ))}
              <span className="ml-1 font-body text-sm text-ink-soft">
                {today.tradesLeft} trade{today.tradesLeft === 1 ? '' : 's'} left
              </span>
            </span>
          </div>
        </header>

        {finished && result !== undefined ? (
          <ResultScreen result={result} anonymous={today.anonymous} />
        ) : (
          <>
            {/* How to play — three lines, no overlay, no wall of text. */}
            <section
              aria-label="How to play"
              className="rounded-[10px] border border-paper-edge bg-paper-deep px-4 py-3 text-center"
            >
              <p className="font-display text-base font-bold text-ink">
                Six goods. Four trades. One bell.
              </p>
              <p className="mt-1 font-body text-sm leading-relaxed text-ink-soft">
                Buy low, sell high — every trade moves the price for everyone.
                Ring the bell to settle. Reach {PERFECT_WEALTH} coins for a
                perfect day.
              </p>
            </section>

            <MarketBoard
              goods={today.market.goods}
              holdings={today.holdings}
              coins={today.coins}
              tradesLeft={today.tradesLeft}
              finished={false}
              tradingGood={tradingGood}
              onTrade={(good, side) => void handleTrade(good, side)}
            />

            {tradeError !== '' ? (
              <p className="rounded-[10px] border border-vermilion/50 bg-paper-white px-4 py-3 text-center font-body text-base text-vermilion">
                {tradeError}
              </p>
            ) : undefined}

            <MoodMeter mood={today.mood} />
            <TapePanel tape={today.tape} />

            {/* The bell */}
            <button
              type="button"
              onClick={() => void handleRing()}
              disabled={ringing}
              className="cursor-pointer rounded-full bg-vermilion px-6 py-4 font-display text-lg font-bold tracking-wide text-paper-white shadow-md transition hover:bg-vermilion-deep active:scale-95 disabled:cursor-default disabled:opacity-60"
            >
              {ringing
                ? 'Ringing the bell…'
                : `🔔 Ring the bell — settle at ${liveWealth} coins (${liveScore} pts)`}
            </button>
            {ringError !== '' ? (
              <p className="rounded-[10px] border border-vermilion/50 bg-paper-white px-4 py-3 text-center font-body text-base text-vermilion">
                {ringError}
              </p>
            ) : undefined}

            {today.anonymous ? (
              <p className="text-center font-body text-base text-ink-soft">
                {hasAnonId
                  ? 'Playing as Anonymous — your game is saved in this browser. Log in to Reddit for a streak and flair.'
                  : 'Playing as a guest — log in to Reddit to save your streak and leaderboard rank.'}
              </p>
            ) : undefined}

            <Countdown />
          </>
        )}

        {finished ? (
          <>
            <section aria-label="Settled board" className="flex flex-col gap-4">
              <MarketBoard
                goods={today.market.goods}
                holdings={today.holdings}
                coins={today.coins}
                tradesLeft={0}
                finished
                tradingGood={undefined}
                onTrade={() => undefined}
              />
              <MoodMeter mood={today.mood} />
              <TapePanel tape={today.tape} />
            </section>
          </>
        ) : undefined}

        {/* Stats — plain rows, not a dashboard of tiles. */}
        <section
          aria-label="Your stats"
          className="rounded-[10px] border border-paper-edge bg-paper-deep/60 px-4 py-1"
        >
          {[
            { label: 'Games', value: String(stats.gamesPlayed) },
            { label: 'Avg score', value: String(stats.avgScore) },
            { label: 'Avg wealth', value: `${stats.avgWealth} coins` },
            { label: 'Best streak', value: `${stats.bestStreak}d` },
            { label: 'Perfect days', value: String(stats.perfectDays) },
            {
              label: 'Streak',
              value: stats.currentStreak > 0 ? `${stats.currentStreak}d` : '—',
            },
          ].map((stat) => (
            <div
              key={stat.label}
              className="flex items-center justify-between gap-4 border-b border-paper-edge/60 py-2 font-body text-base last:border-b-0"
            >
              <span className="text-ink-soft">{stat.label}</span>
              <span className="font-display font-bold tabular-nums text-vermilion">
                {stat.value}
              </span>
            </div>
          ))}
        </section>

        <LeaderboardPanel key={finished ? 'done' : 'playing'} />
        <YesterdayPanel />

        <footer className="pt-2 text-center font-body text-base text-ink-soft">
          A new market every day at midnight UTC. Buy low. Sell high. Ring
          the bell.
        </footer>
      </main>
    </div>
  );
};
