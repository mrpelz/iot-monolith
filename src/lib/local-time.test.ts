import { describe, expect, test } from '@jest/globals';

import { getLocalHour, getNextLocalHour } from './local-time.js';

const TIME_ZONE = 'Europe/Berlin';

describe('getLocalHour', () => {
  test.each([
    ['2026-01-01T06:59:59Z', 7],
    ['2026-01-01T23:00:00Z', 0],
    ['2026-07-01T06:59:59Z', 8],
    ['2026-07-01T22:00:00Z', 0],
  ])('%s', (date, hour) => {
    expect(getLocalHour(TIME_ZONE, new Date(date))).toBe(hour);
  });
});

describe('getNextLocalHour', () => {
  test.each([
    ['winter', '2026-01-01T05:59:59Z', '2026-01-01T06:00:00Z'],
    ['summer', '2026-07-01T04:59:59Z', '2026-07-01T05:00:00Z'],
    ['a day later', '2026-01-01T06:00:00Z', '2026-01-02T06:00:00Z'],
    ['change to summer', '2026-03-28T06:00:00Z', '2026-03-29T05:00:00Z'],
    ['change to winter', '2026-10-24T05:00:00Z', '2026-10-25T06:00:00Z'],
  ])('%s', (_name, after, next) => {
    expect(getNextLocalHour(TIME_ZONE, 7, new Date(after))).toEqual(
      new Date(next),
    );
  });
});
