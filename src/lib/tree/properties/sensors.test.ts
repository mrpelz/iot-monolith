import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';
import { Observable } from '@mrpelz/observable';

import { makeContext } from '../../../testing/context.js';
import { TestTransport } from '../../../testing/transport.js';
import { Device } from '../../device/main.js';
import { input, motionHMMD, motionHMMDGuarded, timeSeries } from './sensors.js';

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

describe('motionHMMDGuarded', () => {
  const COUNT = 3;
  const COOLOFF = 10_000;

  const setup = () => {
    const context = makeContext();
    const transport = new TestTransport();
    const device = new Device(context.logger, transport);

    const { state } = motionHMMDGuarded(
      context,
      motionHMMD(context, device, 0),
      input(context, device, 0, 'motion'),
      COOLOFF,
      COUNT,
    );

    return {
      /** as sent by the radar */
      radar: (isDetected: boolean) =>
        transport.receive(0, 0x9f, 0, isDetected ? 1 : 0, 0, 0),
      state,
    };
  };

  test('needs several reports of motion', () => {
    const { radar, state } = setup();

    radar(true);
    radar(true);
    expect(state.value).toBe(false);

    radar(true);
    expect(state.value).toBe(true);
  });

  test('does not count reports of no motion', () => {
    const { radar, state } = setup();

    radar(true);
    radar(false);
    radar(true);
    expect(state.value).toBe(false);

    radar(false);
    radar(true);
    expect(state.value).toBe(true);
  });

  test('counts anew after a while without reports', () => {
    const { radar, state } = setup();

    radar(true);
    radar(true);
    jest.advanceTimersByTime(COOLOFF);
    radar(true);

    expect(state.value).toBe(false);
  });
});
