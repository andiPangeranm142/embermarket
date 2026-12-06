/**
 * Unit tests for the WebAudio bell chime in ./sound.
 *
 * The module only touches `window.AudioContext` inside getContext(), so a
 * fake context on globalThis.window drives the real note scheduling and
 * proves the chime/tick play the intended notes — and that a missing or
 * throwing AudioContext falls back to silence instead of throwing.
 *
 * Order matters: the missing/throwing tests run BEFORE any test that
 * creates a context, because the module caches the first context it
 * creates (same as the Aurelia original this was ported from).
 */
// The client tsconfig does not include Node types, so this file pulls them
// in itself for node:test / node:assert / node:module.
/// <reference types="node" />
/* eslint-disable @typescript-eslint/no-floating-promises -- node:test's test()
   returns a promise the test runner manages; awaiting every call would be noise. */
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

register('../../shared/test-loader.ts', import.meta.url);

const { playBellChime, playTradeTick, prepareSound } = await import('./sound');

type FakeAudioParam = {
  setValueAtTime: (value: number, time: number) => void;
  exponentialRampToValueAtTime: (value: number, time: number) => void;
  calls: Array<{ method: string; value: number; time: number }>;
};

type FakeGain = {
  gain: FakeAudioParam;
  connect: (target: unknown) => void;
};

type FakeOscillator = {
  type: string;
  frequency: { value: number };
  connect: (target: unknown) => void;
  start: (time: number) => void;
  stop: (time: number) => void;
  startedAt: number;
  stoppedAt: number;
};

type FakeContext = {
  state: string;
  currentTime: number;
  destination: object;
  resumeCalls: number;
  oscillators: Array<FakeOscillator>;
  resume: () => Promise<void>;
  createOscillator: () => FakeOscillator;
  createGain: () => FakeGain;
};

const makeFakeContext = (): FakeContext => {
  const ctx: FakeContext = {
    state: 'running',
    currentTime: 10,
    destination: {},
    resumeCalls: 0,
    oscillators: [],
    resume: () => {
      ctx.resumeCalls += 1;
      return Promise.resolve();
    },
    createOscillator: () => {
      const osc: FakeOscillator = {
        type: '',
        frequency: { value: 0 },
        connect: () => undefined,
        start: (time: number) => {
          osc.startedAt = time;
        },
        stop: (time: number) => {
          osc.stoppedAt = time;
        },
        startedAt: -1,
        stoppedAt: -1,
      };
      ctx.oscillators.push(osc);
      return osc;
    },
    createGain: () => {
      const param: FakeAudioParam = {
        setValueAtTime: (value: number, time: number) => {
          param.calls.push({ method: 'setValueAtTime', value, time });
        },
        exponentialRampToValueAtTime: (value: number, time: number) => {
          param.calls.push({
            method: 'exponentialRampToValueAtTime',
            value,
            time,
          });
        },
        calls: [],
      };
      const gain: FakeGain = {
        gain: param,
        connect: () => undefined,
      };
      return gain;
    },
  };
  return ctx;
};

const installWindow = (fakeWindow: unknown): void => {
  Object.assign(globalThis, { window: fakeWindow });
};

test('missing AudioContext falls back to silence', () => {
  installWindow({});
  assert.doesNotThrow(() => {
    prepareSound();
    playBellChime();
    playTradeTick();
  });
});

test('throwing AudioContext falls back to silence', () => {
  installWindow({
    AudioContext: class {
      constructor() {
        throw new Error('no audio');
      }
    },
  });
  assert.doesNotThrow(() => {
    prepareSound();
    playBellChime();
    playTradeTick();
  });
});

const fakeCtx = makeFakeContext();
const fakeWindow = {
  AudioContext: class {
    constructor() {
      return fakeCtx;
    }
  },
};

test('prepareSound warms the context without playing', () => {
  installWindow(fakeWindow);
  prepareSound();
  assert.equal(fakeCtx.oscillators.length, 0);
});

test('playBellChime schedules three staggered sine notes', () => {
  installWindow(fakeWindow);
  playBellChime();
  assert.equal(fakeCtx.oscillators.length, 3);
  const frequencies = fakeCtx.oscillators.map((osc) => osc.frequency.value);
  assert.deepEqual(frequencies, [1046.5, 1567.98, 2093.0]);
  for (const osc of fakeCtx.oscillators) {
    assert.equal(osc.type, 'sine');
    assert.ok(osc.startedAt >= 10);
    assert.ok(osc.stoppedAt > osc.startedAt);
  }
  const starts = fakeCtx.oscillators.map((osc) => osc.startedAt);
  const first = starts[0];
  const second = starts[1];
  const third = starts[2];
  if (first === undefined || second === undefined || third === undefined) {
    assert.fail('bell notes must all start');
  }
  assert.ok(second > first);
  assert.ok(third > second);
});

test('playTradeTick schedules one short quiet note', () => {
  installWindow(fakeWindow);
  const before = fakeCtx.oscillators.length;
  playTradeTick();
  assert.equal(fakeCtx.oscillators.length, before + 1);
  const osc = fakeCtx.oscillators[before];
  if (osc === undefined) {
    assert.fail('trade tick must schedule a note');
  }
  assert.equal(osc.frequency.value, 1174.66);
  assert.equal(osc.type, 'sine');
  assert.ok(osc.stoppedAt - osc.startedAt <= 0.25);
});
