/**
 * Bell chime + trade tick via WebAudio — no audio files. Only ever called
 * from a user gesture (the bell button or a trade tap), never on autoplay.
 * Every failure is swallowed: silence is an acceptable fallback.
 *
 * Autoplay policy gates AudioContext creation/resume on a user gesture,
 * but the trade and ring sounds play after an async server round trip,
 * so the handlers call prepareSound() synchronously inside the gesture
 * first; the later play calls then reuse the already-running context.
 */

let audioContext: AudioContext | undefined;

const getContext = (): AudioContext | undefined => {
  try {
    if (audioContext === undefined) {
      if (typeof window.AudioContext === 'undefined') {
        return undefined;
      }
      audioContext = new window.AudioContext();
    }
    if (audioContext.state === 'suspended') {
      void audioContext.resume();
    }
    return audioContext;
  } catch {
    return undefined;
  }
};

const note = (
  ctx: AudioContext,
  frequency: number,
  startAt: number,
  durationSeconds: number,
  peakGain: number
): void => {
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();
  oscillator.type = 'sine';
  oscillator.frequency.value = frequency;
  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.exponentialRampToValueAtTime(peakGain, startAt + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + durationSeconds);
  oscillator.connect(gain);
  gain.connect(ctx.destination);
  oscillator.start(startAt);
  oscillator.stop(startAt + durationSeconds + 0.05);
};

/** Warm the AudioContext inside a user gesture; safe to call any time. */
export const prepareSound = (): void => {
  getContext();
};

/** Three-note bell chime for ringing the bell to settle the day. */
export const playBellChime = (): void => {
  const ctx = getContext();
  if (ctx === undefined) {
    return;
  }
  try {
    const now = ctx.currentTime;
    note(ctx, 1046.5, now, 1.1, 0.1);
    note(ctx, 1567.98, now + 0.08, 1.0, 0.08);
    note(ctx, 2093.0, now + 0.16, 0.9, 0.06);
  } catch {
    // Silence is fine.
  }
};

/** One soft tick for a completed trade. */
export const playTradeTick = (): void => {
  const ctx = getContext();
  if (ctx === undefined) {
    return;
  }
  try {
    note(ctx, 1174.66, ctx.currentTime, 0.15, 0.06);
  } catch {
    // Silence is fine.
  }
};
