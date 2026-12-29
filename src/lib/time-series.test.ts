import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';
import { Observable } from '@mrpelz/observable';

import {
  RollingLinearRegression,
  RollingMean,
  RollingMedian,
  Timeseries,
  TimeseriesLimitType,
} from './time-series.js';

const START = new Date('2026-01-01T12:00:00Z');

beforeEach(() => {
  jest.useFakeTimers({ now: START });
});

afterEach(() => {
  jest.useRealTimers();
});

/** one value per second, the first one right at the start */
const setup = (values: (number | null)[], ms = 60_000) => {
  const observable = new Observable<number | null>(null);
  const timeseries = new Timeseries(
    observable,
    { ms, type: TimeseriesLimitType.TIME },
    true,
  );

  for (const [index, value] of values.entries()) {
    if (index) jest.advanceTimersByTime(1000);
    observable.set(value);
  }

  return timeseries;
};

const getValues = ({ history }: Timeseries<number>) =>
  Array.from(history.value.values());

describe('Timeseries', () => {
  test('records unchanged values, but not null', () => {
    expect(getValues(setup([1, 1, null, 2]))).toEqual([1, 1, 2]);
  });

  test('drops what is older than the window', () => {
    expect(getValues(setup([1, 2, 3, 4, 5], 2000))).toEqual([3, 4, 5]);
  });

  test('drops the oldest entries if limited by their number', () => {
    const observable = new Observable<number | null>(null);
    const timeseries = new Timeseries(observable, {
      entries: 2,
      type: TimeseriesLimitType.ENTRIES,
    });

    for (const value of [1, 2, 3]) {
      jest.advanceTimersByTime(1000);
      observable.set(value);
    }

    expect(getValues(timeseries)).toEqual([2, 3]);
  });
});

describe('products', () => {
  test('mean', () => {
    expect(new RollingMean(setup([1, 2, 6])).value).toBe(3);
  });

  test('median', () => {
    expect(new RollingMedian(setup([9, 1, 2])).value).toBe(2);
    expect(new RollingMedian(setup([9, 1, 2, 4])).value).toBe(3);
  });

  test('linear regression', () => {
    // rises by 0.5 per second
    const { change, prediction, rSquared, slope } =
      new RollingLinearRegression(setup([20, 20.5, 21, 21.5]), 2, 1000).value ??
      {};

    expect(slope).toBeCloseTo(0.5 / 1000, 10);
    expect(change).toBeCloseTo(30, 6);
    expect(rSquared).toBeCloseTo(1, 6);

    const [next, afterNext] = Array.from(prediction?.values() ?? []);
    expect(next).toBeCloseTo(22, 6);
    expect(afterNext).toBeCloseTo(22.5, 6);
  });

  test('linear regression of a constant value', () => {
    expect(
      new RollingLinearRegression(setup([20, 20, 20])).value,
    ).toMatchObject({ change: 0, correlation: 0, slope: 0 });
  });

  test('linear regression needs two values', () => {
    expect(new RollingLinearRegression(setup([20])).value).toBeUndefined();
  });
});
