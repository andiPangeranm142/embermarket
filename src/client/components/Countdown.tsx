/** Countdown to the next market at midnight UTC. */
import { useEffect, useState } from 'react';

const msToNextMidnight = (): number => {
  const now = new Date();
  const next = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() + 1,
      0,
      0,
      0,
      0
    )
  );
  return next.getTime() - now.getTime();
};

const formatCountdown = (ms: number): string => {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
};

export const Countdown = () => {
  const [remaining, setRemaining] = useState<number>(msToNextMidnight());

  useEffect(() => {
    const timer = window.setInterval(() => {
      setRemaining(msToNextMidnight());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <p className="text-center font-display text-sm tracking-widest text-ink-soft">
      NEXT MARKET IN{' '}
      <span className="text-vermilion">{formatCountdown(remaining)}</span>
    </p>
  );
};
