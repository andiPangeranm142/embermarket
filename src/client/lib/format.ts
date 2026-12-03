/** Format a `YYYY-MM-DD` UTC date as e.g. "Thu, Dec 4". */
export const formatDate = (date: string): string => {
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) {
    return date;
  }
  return parsed.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
};

/**
 * Format a `YYYY-MM-DD` UTC date as e.g. "December 3" (long month, no
 * weekday). Used where the full month name reads better than the short
 * form — e.g. "The first market opens December 3".
 */
export const formatMonthDay = (date: string): string => {
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) {
    return date;
  }
  return parsed.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
};

/** Format milliseconds as "45s" or "1m 23s". */
export const formatDuration = (ms: number): string => {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  if (totalSeconds < 60) {
    return `${totalSeconds}s`;
  }
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
};

/** Plain rank label, no emoji: "#1", "#2", … */
export const rankLabel = (rank: number): string => `#${rank}`;

/** "2m ago" for a tape row timestamp. */
export const formatAgo = (at: number, now: number = Date.now()): string => {
  const seconds = Math.max(0, Math.floor((now - at) / 1000));
  if (seconds < 60) {
    return 'just now';
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${minutes}m ago`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours}h ago`;
  }
  return `${Math.floor(hours / 24)}d ago`;
};
