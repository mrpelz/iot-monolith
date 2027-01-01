import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';
import { Observable } from '@mrpelz/observable';

import { orchestrate, Orchestration } from './orchestrate.js';

const STEP = 50;

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

/** lets time pass until it has ended, the clock only moves from timer to timer */
const finish = async (promise: Promise<void>) => {
  await jest.runAllTimersAsync();
  await promise;
};

/** how long each value lasted, in steps; the last one has no end */
const run = async (orchestration: Orchestration<number>) => {
  const changes: [number, number][] = [];
  const state = new Observable(0);
  state.observe((value) => changes.push([value, Date.now()]));

  await finish(orchestrate(orchestration)(state));

  return changes.map(([value, time], index) => {
    const next = changes[index + 1];

    return [value, next && (next[1] - time) / STEP];
  });
};

/** how long two values take, in steps */
const getDuration = async (includeEndSleep: boolean) => {
  const start = Date.now();
  await finish(orchestrate([STEP, [1, 2]])(new Observable(0), includeEndSleep));

  return (Date.now() - start) / STEP;
};

describe('orchestrate', () => {
  test('holds each value for the same time', async () => {
    expect(await run([STEP, [1, 2, 3]])).toEqual([
      [1, 1],
      [2, 1],
      [3, undefined],
    ]);
  });

  test('holds each value for its own time', async () => {
    expect(
      await run([
        [1, STEP],
        [2, STEP * 2],
        [3, STEP],
      ]),
    ).toEqual([
      [1, 1],
      [2, 2],
      [3, undefined],
    ]);
  });

  test('waits after the last value only if asked to', async () => {
    expect(await getDuration(false)).toBe(1);
    expect(await getDuration(true)).toBe(2);
  });
});
