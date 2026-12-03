/**
 * Results screen: the trade ledger, opening purse → closing wealth, the
 * score, rank, streak, flair, share text, and the next step (share to the
 * pinned thread, subscribe, countdown). One end screen only — no second
 * screen.
 */
import { useState } from 'react';
import type { GameResult } from '../../shared/api';
import { MAX_DAILY_SCORE, goodById } from '../../shared/game';
import { postShareComment, postSubscribe, toErrorMessage } from '../lib/api';
import { copyText } from '../lib/clipboard';
import { formatAgo, formatDuration, rankLabel } from '../lib/format';
import { notify } from '../lib/notify';
import { reportInteraction } from '../lib/telemetry';
import { Countdown } from './Countdown';

export type ResultScreenProps = {
  result: GameResult;
  anonymous: boolean;
};

export const ResultScreen = ({ result, anonymous }: ResultScreenProps) => {
  const [sharing, setSharing] = useState(false);
  const [shared, setShared] = useState(false);
  const [shareNote, setShareNote] = useState('');
  const [subscribing, setSubscribing] = useState(false);
  const [subscribed, setSubscribed] = useState(false);
  const [subscribeNote, setSubscribeNote] = useState('');

  const handleCopy = async () => {
    const ok = await copyText(result.shareText);
    notify(ok ? 'Result copied to clipboard' : 'Copy failed — select the text manually');
  };

  const handleShareComment = async () => {
    setSharing(true);
    setShareNote('');
    try {
      const response = await postShareComment({ text: result.shareText });
      if (response.ok) {
        setShared(true);
        reportInteraction('share_score', 'pinned_comment');
        notify('Posted to the comments!');
      } else {
        setShareNote(
          response.reason ?? 'Could not post the comment — result copied instead.'
        );
        await copyText(result.shareText);
        notify('Could not post the comment — result copied instead');
      }
    } catch (err) {
      setShareNote(toErrorMessage(err));
      await copyText(result.shareText);
      notify('Could not post the comment — result copied instead');
    } finally {
      setSharing(false);
    }
  };

  const handleSubscribe = async () => {
    setSubscribing(true);
    setSubscribeNote('');
    try {
      const response = await postSubscribe();
      if (response.ok) {
        setSubscribed(true);
        notify("Subscribed! You'll be notified of each new daily post.");
      } else {
        const reason = response.reason ?? 'Could not subscribe.';
        setSubscribeNote(reason);
        notify(reason);
      }
    } catch (err) {
      const message = toErrorMessage(err);
      setSubscribeNote(message);
      notify(message);
    } finally {
      setSubscribing(false);
    }
  };

  return (
    <section
      aria-label="Results"
      className="animate-stamp-in rounded-[10px] border border-vermilion/50 bg-paper-white p-5 text-center shadow-[0_2px_0_rgba(43,33,24,0.08)]"
    >
      <p className="font-display text-sm tracking-[0.3em] text-vermilion" aria-hidden="true">
        🏮 🏮 🏮
      </p>
      <h2 className="mt-2 font-display text-2xl font-bold tracking-wide text-ink">
        {result.perfect
          ? 'The bell rang true.'
          : 'The market remembers.'}
      </h2>

      <p className="mt-3 font-display text-5xl font-bold tabular-nums text-vermilion">
        {result.score}
        <span className="text-2xl text-ink-soft">/{MAX_DAILY_SCORE}</span>
      </p>

      <p className="mt-2 font-body text-lg text-ink-soft">
        You closed at {result.wealth} coins
        {result.wealth >= 100
          ? ` · +${result.wealth - 100} profit`
          : ` · ${100 - result.wealth} under the opening purse`}
        {result.timeMs > 0 ? ` · ${formatDuration(result.timeMs)}` : ''}
      </p>

      {result.perfect ? (
        <p className="mt-2 inline-block rounded-full border border-gold bg-paper-deep px-4 py-1 font-display text-sm font-bold tracking-wide text-amber">
          PERFECT DAY · +100
        </p>
      ) : undefined}

      <div className="mt-4 flex flex-col gap-1 font-body text-lg text-ink">
        {result.rank !== undefined ? (
          <p>
            Rank {rankLabel(result.rank)} of {result.totalPlayers}{' '}
            {result.totalPlayers === 1 ? 'trader' : 'traders'} today
          </p>
        ) : anonymous ? (
          <p className="text-ink-soft">
            Guest play — log in to Reddit to save your rank and streak.
          </p>
        ) : undefined}
        {result.streak > 0 ? (
          <p>
            {result.streak}-day streak
            {result.bestStreak > result.streak
              ? ` · best ${result.bestStreak}`
              : ''}
          </p>
        ) : undefined}
        {result.flairEarned !== undefined ? (
          <p className="text-amber">
            New flair earned: {result.flairEarned}
            {result.flairAwarded ? '' : ' (flair could not be set — try again tomorrow)'}
          </p>
        ) : undefined}
      </div>

      {/* The ledger: every trade, opening purse → closing wealth. */}
      <div className="ledger-rule-double mt-4 pt-3 text-left">
        <p className="text-center font-display text-xs font-bold tracking-[0.25em] text-ink-soft">
          TODAY&apos;S LEDGER
        </p>
        {result.trades.length === 0 ? (
          <p className="mt-2 text-center font-body text-base italic text-ink-soft">
            No trades today — the bell rang on the opening purse.
          </p>
        ) : (
          <ol className="mt-2">
            {result.trades.map((trade, index) => (
              <li
                key={`${trade.at}-${index}`}
                className="flex items-baseline justify-between gap-3 border-b border-paper-edge/60 py-1.5 font-body text-base last:border-b-0"
              >
                <span className="text-ink">
                  {trade.side === 'buy' ? 'Bought' : 'Sold'} 1{' '}
                  {goodById(trade.good).name}{' '}
                  <span className={trade.side === 'buy' ? 'text-teal' : 'text-amber'}>
                    @ {trade.price}
                  </span>
                </span>
                <span className="shrink-0 tabular-nums text-ink-soft">
                  {formatAgo(trade.at)}
                </span>
              </li>
            ))}
          </ol>
        )}
        <div className="mt-2 flex items-center justify-between gap-4 font-body text-base">
          <span className="text-ink-soft">Opening purse</span>
          <span className="font-display font-bold tabular-nums text-ink">100</span>
        </div>
        <div className="flex items-center justify-between gap-4 font-body text-base">
          <span className="text-ink-soft">Closing wealth</span>
          <span className="font-display font-bold tabular-nums text-vermilion">
            {result.wealth}
          </span>
        </div>
      </div>

      <pre className="mt-4 whitespace-pre-wrap break-words rounded-[10px] border border-paper-edge bg-paper-deep px-4 py-3 text-left font-body text-base leading-snug text-ink">
        {result.shareText}
      </pre>

      <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:justify-center">
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="cursor-pointer rounded-full bg-vermilion px-6 py-3 font-display text-sm font-bold tracking-wide text-paper-white shadow-md transition hover:bg-vermilion-deep active:scale-95"
        >
          Copy result
        </button>
        <button
          type="button"
          onClick={() => void handleShareComment()}
          disabled={sharing || shared}
          className="cursor-pointer rounded-full border border-vermilion px-6 py-3 font-display text-sm font-bold tracking-wide text-vermilion transition hover:bg-paper-deep active:scale-95 disabled:cursor-default disabled:opacity-50"
        >
          {shared
            ? 'Shared to comments'
            : sharing
              ? 'Sharing…'
              : 'Share to comments'}
        </button>
      </div>
      {shareNote !== '' ? (
        <p className="mt-2 text-base text-ink-soft">{shareNote}</p>
      ) : undefined}

      {!anonymous ? (
        <div className="mt-4 flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={() => void handleSubscribe()}
            disabled={subscribing || subscribed}
            className="cursor-pointer rounded-full border border-vermilion px-6 py-3 font-display text-sm font-bold tracking-wide text-vermilion transition hover:bg-paper-deep active:scale-95 disabled:cursor-default disabled:opacity-50"
          >
            {subscribed
              ? 'Subscribed ✓'
              : subscribing
                ? 'Subscribing…'
                : '🔔 Subscribe for daily reminders'}
          </button>
          {subscribeNote !== '' ? (
            <p className="text-base text-ink-soft">{subscribeNote}</p>
          ) : undefined}
        </div>
      ) : undefined}

      <div className="mt-5">
        <Countdown />
      </div>
    </section>
  );
};
