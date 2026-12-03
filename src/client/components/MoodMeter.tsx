/**
 * Market mood: one row, computed from real trade counts (buys vs sells
 * today) — never hardcoded. Teal bar when buying dominates, amber when
 * selling dominates, a quiet line when the market has not woken up.
 */
import type { Mood } from '../../shared/api';

export const MoodMeter = ({ mood }: { mood: Mood }) => {
  const total = mood.buys + mood.sells;
  const buyShare = total === 0 ? 0.5 : mood.buys / total;
  const barLabel =
    mood.label === 'Buzzing'
      ? 'The crowd is buying — prices are climbing.'
      : mood.label === 'Nervous'
        ? 'The crowd is selling — prices are slipping.'
        : total === 0
          ? 'No trades yet — the market is waiting for its first call.'
          : 'Buying and selling are balanced today.';
  return (
    <section
      aria-label="Market mood"
      className="rounded-[10px] border border-paper-edge bg-paper-deep px-4 py-3"
    >
      <div className="flex items-baseline justify-between gap-3">
        <p className="font-display text-xs font-bold tracking-[0.25em] text-ink-soft">
          MARKET MOOD
        </p>
        <p
          className={`font-display text-lg font-bold ${
            mood.label === 'Buzzing'
              ? 'text-teal'
              : mood.label === 'Nervous'
                ? 'text-amber'
                : 'text-ink'
          }`}
        >
          {mood.label}
        </p>
      </div>
      <div
        className="mt-2 flex h-2.5 overflow-hidden rounded-full border border-paper-edge bg-paper-white"
        role="img"
        aria-label={`${mood.buys} buys and ${mood.sells} sells today`}
      >
        <div className="h-full bg-teal" style={{ width: `${buyShare * 100}%` }} />
        <div className="h-full flex-1 bg-amber/70" />
      </div>
      <p className="mt-2 font-body text-sm text-ink-soft">
        {mood.buys} buys · {mood.sells} sells · {barLabel}
      </p>
    </section>
  );
};
