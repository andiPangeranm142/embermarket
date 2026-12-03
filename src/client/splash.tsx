import './index.css';

import { useEffect, useState } from 'react';
import { requestExpandedMode } from '@devvit/web/client';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import type { SplashResponse } from '../shared/api';
import { MAX_DAILY_SCORE } from '../shared/game';
import { fetchSplash } from './lib/api';
import { formatDate } from './lib/format';

/**
 * Inline feed view — kept deliberately light: one small fetch, no game
 * logic. The play button always works, even if the fetch fails.
 */
export const Splash = () => {
  const [data, setData] = useState<SplashResponse | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    void fetchSplash()
      .then((response) => {
        if (!cancelled) {
          setData(response);
        }
      })
      .catch(() => {
        // The play button still works without splash data.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const played = data?.played ?? false;

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center gap-4 overflow-hidden bg-paper px-6 py-8 text-center">
      <div className="relative flex flex-col items-center gap-4">
        <p className="font-display text-sm tracking-[0.3em] text-vermilion" aria-hidden="true">
          🏮 🏮 🏮
        </p>
        <div>
          <h1 className="font-display text-4xl font-bold tracking-[0.18em] text-ink">
            EMBERMARKET
          </h1>
          <p className="mt-1 font-body text-xl italic text-ink-soft">
            The Daily Night Market
          </p>
        </div>
        <p className="font-display text-base font-bold tracking-wide text-vermilion">
          Buy low. Sell high. Ring the bell.
        </p>

        {data !== undefined ? (
          <p className="inline-flex items-center gap-1.5 rounded-full border border-paper-edge bg-paper-deep px-4 py-1.5 font-display text-xs font-bold tracking-widest text-ink">
            DAY #{data.gameNumber} · {formatDate(data.date)} ·{' '}
            {data.difficulty.toUpperCase()}
          </p>
        ) : undefined}

        {data !== undefined && data.streak > 0 ? (
          <p className="inline-flex items-center gap-1.5 rounded-full border border-gold bg-paper-deep px-4 py-1.5 font-display text-xs font-bold tracking-widest text-amber">
            🏮 {data.streak}-DAY STREAK
          </p>
        ) : undefined}

        {data !== undefined ? (
          <p className="font-body text-base text-ink-soft">
            Market mood: {data.moodLabel}
            {data.totalPlayers > 0
              ? ` · ${data.totalPlayers} ${data.totalPlayers === 1 ? 'trader' : 'traders'} today`
              : ''}
          </p>
        ) : undefined}

        {played ? (
          <div className="flex animate-fade-in flex-col items-center gap-1">
            <p className="font-display text-lg font-bold text-ink">
              {data?.score !== undefined
                ? `You scored ${data.score}/${MAX_DAILY_SCORE} today`
                : "Today's market is settled."}
            </p>
            <p className="font-body text-lg text-ink-soft">
              Return at midnight UTC for a new market.
            </p>
          </div>
        ) : (
          <p className="max-w-xs font-body text-lg leading-relaxed text-ink">
            Six goods. Four trades. Every trade moves the price for everyone.
          </p>
        )}

        <button
          type="button"
          onClick={(e) => requestExpandedMode(e.nativeEvent, 'game')}
          className="cursor-pointer rounded-full bg-vermilion px-8 py-3.5 font-display text-base font-bold tracking-wide text-paper-white shadow-lg transition hover:bg-vermilion-deep active:scale-95"
        >
          {played ? "See today's results" : 'Open the market'}
        </button>

        {data !== undefined && data.topScore !== undefined ? (
          <p className="font-body text-base text-ink-soft">
            Top score today: {data.topScore}
          </p>
        ) : undefined}
      </div>
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Splash />
  </StrictMode>
);
