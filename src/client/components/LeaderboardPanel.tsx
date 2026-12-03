/**
 * Leaderboard panel with Daily / Streaks tabs. Every fetch has loading,
 * empty, success, and error states. Anonymous players appear as
 * "Anonymous" (no u/ prefix, no avatar).
 */
import { useCallback, useEffect, useState } from 'react';
import type {
  LeaderboardEntry,
  StreakLeaderboardEntry,
} from '../../shared/api';
import {
  fetchLeaderboard,
  fetchStreakLeaderboard,
  toErrorMessage,
} from '../lib/api';
import { rankLabel } from '../lib/format';
import { EmptyState, ErrorState, LoadingState } from './States';

type Tab = 'daily' | 'streaks';

const displayName = (username: string): string =>
  username === 'Anonymous' ? 'Anonymous' : `u/${username}`;

const Row = (props: {
  rank: number;
  username: string;
  detail: string;
  snoovatar: string | undefined;
  highlight: boolean;
}) => (
  <li
    className={`flex items-center gap-3 rounded-xl px-3 py-2.5 ${
      props.highlight
        ? 'border border-gold/60 bg-paper-deep'
        : 'border border-transparent bg-paper-white'
    }`}
  >
    <span className="w-8 shrink-0 font-display text-sm font-bold text-vermilion">
      {rankLabel(props.rank)}
    </span>
    {props.snoovatar !== undefined ? (
      <img
        src={props.snoovatar}
        alt=""
        className="h-8 w-8 shrink-0 rounded-full border border-paper-edge object-cover"
      />
    ) : (
      <span
        aria-hidden="true"
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-paper-edge bg-paper-deep font-display text-sm font-bold text-vermilion"
      >
        {props.username.slice(0, 1).toUpperCase()}
      </span>
    )}
    <span className="min-w-0 flex-1 truncate font-body text-base text-ink">
      {displayName(props.username)}
    </span>
    <span className="shrink-0 font-display text-sm font-bold text-ink">
      {props.detail}
    </span>
  </li>
);

export const LeaderboardPanel = () => {
  const [tab, setTab] = useState<Tab>('daily');
  const [daily, setDaily] = useState<LeaderboardEntry[] | undefined>(undefined);
  const [dailyMe, setDailyMe] = useState<LeaderboardEntry | undefined>(undefined);
  const [dailyTotal, setDailyTotal] = useState(0);
  const [streaks, setStreaks] = useState<StreakLeaderboardEntry[] | undefined>(
    undefined
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (currentTab: Tab) => {
    try {
      if (currentTab === 'daily') {
        const response = await fetchLeaderboard();
        setDaily(response.entries);
        setDailyMe(response.me);
        setDailyTotal(response.totalPlayers);
      } else {
        const response = await fetchStreakLeaderboard();
        setStreaks(response.entries);
      }
      setError('');
    } catch (err) {
      setError(toErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (tab === 'daily') {
      fetchLeaderboard()
        .then((response) => {
          if (cancelled) {
            return;
          }
          setDaily(response.entries);
          setDailyMe(response.me);
          setDailyTotal(response.totalPlayers);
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
    } else {
      fetchStreakLeaderboard()
        .then((response) => {
          if (cancelled) {
            return;
          }
          setStreaks(response.entries);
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
    }
    return () => {
      cancelled = true;
    };
  }, [tab]);

  const tabButton = (value: Tab, label: string) => (
    <button
      key={value}
      type="button"
      onClick={() => {
        // Only a real tab switch refetches. Clicking the active tab must
        // be a no-op: setting loading without a tab change leaves the
        // panel stuck on its spinner (the effect only runs on tab change).
        if (value !== tab) {
          setLoading(true);
          setTab(value);
        }
      }}
      aria-pressed={tab === value}
      className={`flex-1 cursor-pointer rounded-full px-4 py-2.5 font-display text-sm font-bold tracking-wide transition active:scale-95 ${
        tab === value
          ? 'bg-vermilion text-paper-white'
          : 'border border-vermilion text-vermilion hover:bg-paper-deep'
      }`}
    >
      {label}
    </button>
  );

  return (
    <section
      aria-label="Leaderboards"
      className="rounded-[10px] border border-paper-edge bg-paper-deep/60 p-4"
    >
      <h2 className="text-center font-display text-lg font-bold tracking-widest text-ink">
        LEADERBOARD
      </h2>
      <div className="mt-3 flex gap-2">
        {tabButton('daily', 'Daily')}
        {tabButton('streaks', 'Streaks')}
      </div>
      <div className="mt-3">
        {loading ? (
          <LoadingState label="Reading the ledger…" />
        ) : error !== '' ? (
          <ErrorState
            message="The market is quiet — try again."
            onRetry={() => {
              setLoading(true);
              void load(tab);
            }}
          />
        ) : tab === 'daily' ? (
          daily !== undefined && daily.length > 0 ? (
            <>
              <ol className="flex flex-col gap-2">
                {daily.map((entry) => (
                  <Row
                    key={`${entry.rank}-${entry.username}`}
                    rank={entry.rank}
                    username={entry.username}
                    detail={`${entry.score} pts · ${entry.wealth} coins`}
                    snoovatar={entry.snoovatar}
                    highlight={false}
                  />
                ))}
                {dailyMe !== undefined ? (
                  <Row
                    key={`me-${dailyMe.username}`}
                    rank={dailyMe.rank}
                    username={dailyMe.username}
                    detail={`${dailyMe.score} pts · ${dailyMe.wealth} coins`}
                    snoovatar={dailyMe.snoovatar}
                    highlight
                  />
                ) : undefined}
              </ol>
              <p className="mt-3 text-center text-base text-ink-soft">
                {dailyTotal} {dailyTotal === 1 ? 'trader' : 'traders'} today
              </p>
            </>
          ) : (
            <EmptyState
              title="No traders yet today"
              body="Ring the bell and be the first on the board."
            />
          )
        ) : streaks !== undefined && streaks.length > 0 ? (
          <ol className="flex flex-col gap-2">
            {streaks.map((entry) => (
              <Row
                key={`${entry.rank}-${entry.username}`}
                rank={entry.rank}
                username={entry.username}
                detail={`${entry.bestStreak}-day best`}
                snoovatar={entry.snoovatar}
                highlight={false}
              />
            ))}
          </ol>
        ) : (
          <EmptyState
            title="No streaks yet"
            body="Trade day after day to build a streak and appear here."
          />
        )}
      </div>
    </section>
  );
};
