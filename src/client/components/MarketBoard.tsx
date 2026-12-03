/**
 * Market board: six stall cards in a 2-column grid (1 column under
 * 340px). Each card shows the good's seal, live price, 7-day sparkline,
 * trend arrow + word, holdings, and Buy / Sell buttons. Disabled buttons
 * are visibly dead and always carry a reason — never fake-clickable.
 */
import type { GoodMarket, Holdings, TradeSide } from '../../shared/api';

export type MarketBoardProps = {
  goods: GoodMarket[];
  holdings: Holdings;
  coins: number;
  tradesLeft: number;
  finished: boolean;
  /** The good whose trade request is in flight, if any. */
  tradingGood: string | undefined;
  onTrade: (good: GoodMarket['good'], side: TradeSide) => void;
};

const Sparkline = ({
  history,
  livePrice,
  momentum,
  label,
}: {
  history: number[];
  livePrice: number;
  momentum: GoodMarket['momentum'];
  label: string;
}) => {
  const points = [...history, livePrice];
  const min = Math.min(...points);
  const max = Math.max(...points);
  const range = max - min || 1;
  const step = 100 / (points.length - 1);
  const coords = points
    .map((value, i) => {
      const x = i * step;
      const y = 28 - ((value - min) / range) * 24;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const color =
    momentum === 'rising'
      ? '#0f766e'
      : momentum === 'falling'
        ? '#b45309'
        : '#6b5b45';
  return (
    <svg
      viewBox="0 0 100 32"
      className="h-8 w-full"
      role="img"
      aria-label={label}
      preserveAspectRatio="none"
    >
      <polyline
        points={coords}
        fill="none"
        stroke={color}
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
};

const trendWord = (momentum: GoodMarket['momentum']): string =>
  momentum === 'rising' ? 'Rising' : momentum === 'falling' ? 'Falling' : 'Flat';

export const MarketBoard = ({
  goods,
  holdings,
  coins,
  tradesLeft,
  finished,
  tradingGood,
  onTrade,
}: MarketBoardProps) => (
  <section aria-label="Market board" className="grid grid-cols-2 gap-3">
    {goods.map((good) => {
      const held = holdings[good.good] ?? 0;
      const canBuy = !finished && tradesLeft > 0 && coins >= good.livePrice;
      const canSell = !finished && tradesLeft > 0 && held > 0;
      const busy = tradingGood === good.good;
      const reason = finished
        ? 'Settled'
        : tradesLeft === 0
          ? 'No trades left'
          : !canBuy && !canSell
            ? 'Not enough coins'
            : '';
      return (
        <article
          key={good.good}
          className={`flex flex-col gap-1.5 rounded-[10px] border border-paper-edge bg-paper-white p-3 shadow-[0_2px_0_rgba(43,33,24,0.08)] ${
            busy ? 'stall-traded' : ''
          }`}
        >
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-vermilion font-display text-xs font-bold tracking-wide text-paper-white"
            >
              {good.monogram}
            </span>
            <h3 className="font-display text-lg font-bold leading-none text-ink">
              {good.name}
            </h3>
            <span
              className={`ml-auto font-display text-sm font-bold ${
                good.momentum === 'rising'
                  ? 'text-teal'
                  : good.momentum === 'falling'
                    ? 'text-amber'
                    : 'text-ink-soft'
              }`}
              title={`${trendWord(good.momentum)} over the last 3 days`}
            >
              {good.momentum === 'rising' ? '▲' : good.momentum === 'falling' ? '▼' : '—'}{' '}
              {trendWord(good.momentum)}
            </span>
          </div>

          <p className="font-body text-xs text-ink-soft">
            Open {good.open} · 7-day chart
          </p>
          <Sparkline
            history={good.history}
            livePrice={good.livePrice}
            momentum={good.momentum}
            label={`${good.name} prices over the last 7 days: ${good.history.join(', ')}, now ${good.livePrice}`}
          />
          <p className="font-display text-3xl font-bold tabular-nums leading-none text-ink">
            <span key={good.livePrice} className="animate-price-flash">
              {good.livePrice}
            </span>
            <span className="ml-1 font-body text-xs font-normal text-ink-soft">
              coins
            </span>
          </p>
          <p className="font-body text-sm text-ink-soft">
            You hold {held} · net {good.netBuys > 0 ? `+${good.netBuys}` : good.netBuys}
          </p>

          <div className="mt-1 flex gap-2">
            <button
              type="button"
              disabled={!canBuy || busy}
              onClick={() => onTrade(good.good, 'buy')}
              className="flex-1 cursor-pointer rounded-full bg-vermilion px-3 py-2.5 font-display text-sm font-bold tracking-wide text-paper-white transition hover:bg-vermilion-deep active:scale-95 disabled:cursor-default disabled:opacity-40"
            >
              {busy ? 'Buying…' : `Buy 1 · ${good.livePrice}`}
            </button>
            <button
              type="button"
              disabled={!canSell || busy}
              onClick={() => onTrade(good.good, 'sell')}
              className="flex-1 cursor-pointer rounded-full border border-ink bg-paper-white px-3 py-2.5 font-display text-sm font-bold tracking-wide text-ink transition hover:bg-paper-deep active:scale-95 disabled:cursor-default disabled:opacity-40"
            >
              {busy ? 'Selling…' : 'Sell 1'}
            </button>
          </div>
          {reason !== '' ? (
            <p className="text-center font-body text-xs text-ink-soft">{reason}</p>
          ) : undefined}
        </article>
      );
    })}
  </section>
);
