/**
 * Shared async states: loading spinner, error with retry, honest empty
 * state. The empty state uses a small vermilion lantern mark, not emoji.
 */

const LanternMark = ({ className }: { className: string }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
    <path
      d="M9 2h6v2H9V2zm-2 4h10l-1 2H8L7 6zm-1 4h12v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-8zm4 3v4h4v-4h-4z"
      fill="currentColor"
    />
  </svg>
);

export type ErrorStateProps = {
  message: string;
  onRetry: () => void;
};

export const ErrorState = ({ message, onRetry }: ErrorStateProps) => (
  <div className="flex animate-fade-in flex-col items-center gap-4 px-6 py-14 text-center">
    <div className="flex h-16 w-16 items-center justify-center rounded-full border border-vermilion/40 bg-paper-deep text-vermilion">
      <LanternMark className="h-8 w-8" />
    </div>
    <div>
      <p className="font-display text-lg font-bold tracking-wide text-ink">
        The market is quiet
      </p>
      <p className="mt-1 text-base text-ink-soft">{message}</p>
    </div>
    <button
      type="button"
      onClick={onRetry}
      className="cursor-pointer rounded-full bg-vermilion px-6 py-2.5 font-display text-sm font-bold tracking-wide text-paper-white shadow-md transition hover:bg-vermilion-deep active:scale-95"
    >
      Try again
    </button>
  </div>
);

export const LoadingState = ({ label }: { label: string }) => (
  <div className="flex animate-fade-in flex-col items-center gap-4 px-6 py-14 text-center">
    <div className="ledger-spinner" aria-hidden="true" />
    <p className="text-base text-ink-soft">{label}</p>
  </div>
);

export type EmptyStateProps = {
  title: string;
  body: string;
};

export const EmptyState = ({ title, body }: EmptyStateProps) => (
  <div className="flex animate-fade-in flex-col items-center gap-3 px-6 py-12 text-center">
    <LanternMark className="h-9 w-9 text-vermilion" />
    <p className="font-display text-base font-bold tracking-wide text-ink">
      {title}
    </p>
    <p className="max-w-xs text-base text-ink-soft">{body}</p>
  </div>
);
