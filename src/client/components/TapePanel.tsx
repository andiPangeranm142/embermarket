/**
 * Market tape: the last 20 trades by every player today, newest first,
 * anonymous by design — "Someone bought 1 Silk @ 42 · 2m ago".
 */
import type { TapeEntry } from '../../shared/api';
import { goodById } from '../../shared/game';
import { formatAgo } from '../lib/format';

export const TapePanel = ({ tape }: { tape: TapeEntry[] }) => (
  <section
    aria-label="Market tape"
    className="rounded-[10px] border border-paper-edge bg-paper-deep px-4 py-3"
  >
    <p className="text-center font-display text-xs font-bold tracking-[0.25em] text-ink-soft">
      MARKET TAPE
    </p>
    {tape.length === 0 ? (
      <p className="mt-2 text-center font-body text-base italic text-ink-soft">
        No trades on the tape yet — be the first to move the market.
      </p>
    ) : (
      <ol className="mt-2 flex flex-col">
        {tape.map((entry, index) => (
          <li
            key={`${entry.at}-${index}`}
            className="flex animate-fade-in items-baseline justify-between gap-3 border-b border-paper-edge/60 py-1.5 font-body text-sm last:border-b-0"
          >
            <span className="text-ink">
              Someone {entry.side === 'buy' ? 'bought' : 'sold'} 1{' '}
              {goodById(entry.good).name}{' '}
              <span className={entry.side === 'buy' ? 'text-teal' : 'text-amber'}>
                @ {entry.price}
              </span>
            </span>
            <span className="shrink-0 tabular-nums text-ink-soft">
              {formatAgo(entry.at)}
            </span>
          </li>
        ))}
      </ol>
    )}
  </section>
);
