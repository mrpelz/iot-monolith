import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';

import { makeContext } from '../../../testing/context.js';
import { excludePattern, indicatorPattern, match } from '../main.js';
import { h801Ng } from './h801.js';

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('h801Ng', () => {
  test('tells indicators from LEDs', () => {
    const device = h801Ng('localhost', makeContext());
    const { indicatorG, indicatorR, ledB, ledG, ledR, ledW1, ledW2 } = device;

    expect(match(indicatorPattern, excludePattern, device)).toEqual([
      indicatorR,
      indicatorG,
    ]);
    expect(
      match({ $: 'led' as const }, [excludePattern, indicatorPattern], device),
    ).toEqual([ledR, ledG, ledB, ledW1, ledW2]);
  });
});
