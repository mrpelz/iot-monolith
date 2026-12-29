import { describe, expect, test } from '@jest/globals';
import { Observable } from '@mrpelz/observable';

import { orchestrate, Orchestration } from './orchestrate.js';

const STEP = 50;

/** how long each value lasted, in steps; the last one has no end */
const run = async (orchestration: Orchestration<number>) => {
  const changes: [number, number][] = [];
  const state = new Observable(0);
  state.observe((value) => changes.push([value, Date.now()]));

  await orchestrate(orchestration)(state);

  return changes.map(([value, time], index) => {
    const next = changes[index + 1];

    return [value, next ? Math.round((next[1] - time) / STEP) : undefined];
  });
};

describe('orchestrate', () => {
  // the pause is skipped one step too early: before the last value, not after it
  test.failing('holds each value for the same time', async () => {
    expect(await run([STEP, [1, 2, 3]])).toEqual([
      [1, 1],
      [2, 1],
      [3, undefined],
    ]);
  });

  test.failing('holds each value for its own time', async () => {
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
});
