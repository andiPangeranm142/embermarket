/**
 * Yesterday's market: yesterday's closes (which are also today's opens),
 * the difficulty, and — when the caller played — their wealth and score.
 */
import { useEffect, useState } from 'react';
import type { YesterdayResponse } from '../../shared/api';
import { GAME_EPOCH } from '../../shared/game';
import { fetchYesterday, toErrorMessage } from '../lib/api';
import { formatDate, formatMonthDay } from '../lib/format';
import { EmptyState, ErrorState, LoadingState } from './States';

export const YesterdayPanel = () => {
  const [data, setData] = useState<YesterdayResponse | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = async () => {
    try {
      setData(await fetchYesterday());
      setError('');
    } catch (err) {
      setError(toErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    fetchYesterday()
      .then((response) => {
        if (cancelled) {
          return;
        }
        setData(response);
        setError('');
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) {
          return;
        }
        setError(toErrorMessage(err));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section
      aria-label="Yesterday's market"
      className="rounded-[10px] border border-paper-edge bg-paper-deep/60 p-4"
    >
      <h2 className="text-center font-display text-lg font-bold tracking-widest text-ink">
        YESTERDAY&apos;S MARKET
      </h2>
      {loading ? (
        <LoadingState label="Checking the ledger…" />
      ) : error !== '' ? (
        <ErrorState
          message="The market is quiet — try again."
          onRetry={() => {
            setLoading(true);
            void load();
          }}
        />
      ) : data === undefined || data.gameNumber < 1 ? (
        <EmptyState
          title="No market for yesterday"
          // Derived from GAME_EPOCH, never hardcoded: when the epoch
          // moved, a hardcoded month-day string went stale on launch
          // day (QA P1). A unit test guards this — see game.test.ts.
          body={`The first market opens ${formatMonthDay(GAME_EPOCH)} — yesterday there was no game yet.`}
        />
      ) : (
        <div className="mt-3 flex animate-fade-in flex-col items-center gap-3 text-center">
          <p className="text-base text-ink-soft">
            Game #{data.gameNumber} · {formatDate(data.date)} ·{' '}
            {data.difficulty}
          </p>
          <div className="w-full">
            {data.closes.map((close) => (
              <div
                key={close.good}
                className="flex items-center justify-between gap-4 border-b border-paper-edge/60 py-1.5 font-body text-base last:border-b-0"
              >
                <span className="text-ink-soft">{close.name}</span>
                <span className="font-display font-bold tabular-nums text-ink">
                  closed at {close.close}
                </span>
              </div>
            ))}
          </div>
          <p className="text-base text-ink-soft">
            Those closes are today&apos;s opens — the market never sleeps.
          </p>
          {data.played && data.myWealth !== undefined ? (
            <p className="font-body text-base text-ink">
              You closed yesterday at{' '}
              <strong className="font-display text-vermilion">
                {data.myWealth} coins
              </strong>
              {data.myScore !== undefined ? ` · score ${data.myScore}` : ''}.
            </p>
          ) : (
            <p className="text-base italic text-ink-soft">
              You did not trade yesterday.
            </p>
          )}
        </div>
      )}
    </section>
  );
};
