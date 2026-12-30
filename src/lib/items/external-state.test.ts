import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';
import { sleep } from '@mrpelz/misc-utils/sleep';

import { makeLogger } from '../logging.js';
import { Schedule } from '../schedule.js';
import {
  ExternalStateSettable,
  ExternalStateSettableScheduled,
} from './external-state.js';

const REQUEST = 100;
const POLLING = 5000;
const REASSERTING = 30_000;

const logger = makeLogger([]);

const every = (ms: number) =>
  new Schedule(logger, () => new Date(Date.now() + ms));

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

/** `reaction` is the time the device needs to report a new state as its own */
const setup = (reaction = 0) => {
  const device = { commands: [] as boolean[], isOn: false };

  const state = new ExternalStateSettableScheduled(
    false,
    async () => {
      const result = device.isOn;
      await sleep(REQUEST);

      return result;
    },
    async (value) => {
      await sleep(REQUEST);
      device.commands.push(value);

      if (!reaction) {
        device.isOn = value;
        return;
      }

      setTimeout(() => (device.isOn = value), reaction);
    },
    every(POLLING),
    every(REASSERTING),
  );

  return { device, state };
};

describe.each([
  ['at once', 0],
  ['late', 1000],
])('device reacting %s', (_name, reaction) => {
  test.each([
    ['while the first command is being sent', REQUEST / 2],
    ['while the state is being read again', REQUEST * 1.5],
    ['before the next poll', REQUEST * 5],
  ])('can be switched on and off again %s', async (_when, pause) => {
    const { device, state } = setup(reaction);
    await jest.advanceTimersByTimeAsync(POLLING + REQUEST);

    state.setState.set(true);
    await jest.advanceTimersByTimeAsync(pause);
    state.setState.set(false);
    await jest.advanceTimersByTimeAsync(REASSERTING * 2);

    expect(device.isOn).toBe(false);
    expect(state.setState.value).toBe(false);
    expect(state.actualState.value).toBe(false);
  });
});

describe('ExternalStateSettableScheduled', () => {
  test('reads the state again right after a command', async () => {
    const { state } = setup();
    await jest.advanceTimersByTimeAsync(POLLING + REQUEST);

    state.setState.set(true);
    await jest.advanceTimersByTimeAsync(REQUEST * 2);

    expect(state.actualState.value).toBe(true);
  });

  test('does not repeat what the device is known to have', async () => {
    const { device, state } = setup();
    await jest.advanceTimersByTimeAsync(POLLING + REQUEST);

    state.setState.set(false);
    await jest.advanceTimersByTimeAsync(REASSERTING * 2);

    expect(device.commands).toEqual([]);
  });

  test('follows a device switched by something else', async () => {
    const { device, state } = setup();
    await jest.advanceTimersByTimeAsync(POLLING + REQUEST);

    device.isOn = true;
    await jest.advanceTimersByTimeAsync(POLLING);

    expect(state.setState.value).toBe(true);
    expect(device.commands).toEqual([]);
  });

  test('sends nothing on its own before the state is known', async () => {
    const setter = jest.fn<(value: boolean) => Promise<void>>();
    const state = new ExternalStateSettableScheduled<boolean>(
      false,
      async () => null,
      setter,
      every(POLLING),
      every(REASSERTING),
    );

    await jest.advanceTimersByTimeAsync(REASSERTING * 2);
    expect(setter).not.toHaveBeenCalled();

    state.setState.set(true);
    expect(setter).toHaveBeenCalledWith(true);
  });
});

describe('ExternalStateSettable', () => {
  test('repeats a command until the device has followed', async () => {
    const setter = jest.fn<(value: boolean) => Promise<void>>();
    const state = new ExternalStateSettable<boolean>(
      false,
      setter,
      every(REASSERTING),
    );
    state.inject(false);

    state.setState.set(true);
    await jest.advanceTimersByTimeAsync(REASSERTING);
    expect(setter).toHaveBeenCalledTimes(2);

    state.inject(true);
    await jest.advanceTimersByTimeAsync(REASSERTING * 2);
    expect(setter).toHaveBeenCalledTimes(2);
  });
});
