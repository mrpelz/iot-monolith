import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';
import { Observable } from '@mrpelz/observable';

import { timeSeries } from './sensors.js';

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('timeSeries', () => {
  test('tells zero from no value for mean and median', () => {
    const observable = new Observable<number | null>(null);
    const { mean, median } = timeSeries(observable, 'lux');

    expect(mean.main.state.value).toBeNull();
    expect(median.main.state.value).toBeNull();

    observable.set(0);

    expect(mean.main.state.value).toBe(0);
    expect(median.main.state.value).toBe(0);
  });
});
