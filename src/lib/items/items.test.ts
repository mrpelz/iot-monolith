import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';

import { TestTransport } from '../../testing/transport.js';
import { Device } from '../device/main.js';
import {
  OutputBinaryProgress,
  OutputDimmableProgress,
  OutputDimmableRGBProgress,
} from '../events/output-ng-progress.js';
import { makeLogger } from '../logging.js';
import { Led as LedService } from '../services/led.js';
import { Output as OutputService } from '../services/output.js';
import { OutputBinary as OutputBinaryService } from '../services/output-ng-binary.js';
import { OutputDimmable as OutputDimmableService } from '../services/output-ng-dimmable.js';
import { OutputDimmableRGB as OutputDimmableRGBService } from '../services/output-ng-dimmable-rgb.js';
import { Led } from './led.js';
import { Output } from './output.js';
import { OutputBinary } from './output-ng-binary.js';
import { OutputDimmable } from './output-ng-dimmable.js';
import { OutputDimmableRGB } from './output-ng-dimmable-rgb.js';

const KEEPALIVE = 0xff;
const TIMEOUT = 1000;

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

/** device always answering keepalives, all other requests are up to the test */
const setup = () => {
  const requests: Buffer[] = [];
  const network = { isUp: true };

  const transport = new TestTransport();
  jest
    .spyOn(transport, 'writeToNetwork')
    .mockImplementation((_, payload: Buffer) => {
      if (payload.at(2) !== KEEPALIVE) {
        requests.push(payload);
        return;
      }

      if (!network.isUp) return;
      queueMicrotask(() => transport.receive(payload.at(0) ?? 0));
    });

  return {
    answer: async (index: number) => {
      transport.receive(requests.at(index)?.at(0) ?? 0);
      await jest.advanceTimersByTimeAsync(0);
    },
    device: new Device(makeLogger([]), transport),
    network,
    requests,
  };
};

type Context = ReturnType<typeof setup>;

const items = {
  led: ({ device }: Context) => {
    const { actualOn, setOn } = new Led(device.addService(new LedService(0)));

    return { actual: actualOn, set: (value: boolean) => setOn.set(value) };
  },
  output: ({ device }: Context) => {
    const { actualState, setState } = new Output(
      device.addService(new OutputService(0)),
    );

    return {
      actual: actualState,
      set: (value: boolean) => setState.set(value),
    };
  },
  outputBinary: ({ device }: Context) => {
    const { actualState, setState } = new OutputBinary(
      device.addService(new OutputBinaryService(0)),
      device.addEvent(new OutputBinaryProgress(0)),
    );

    return {
      actual: actualState,
      set: (value: boolean) => setState.set(value),
    };
  },
  outputDimmable: ({ device }: Context) => {
    const { actualOn, setOn } = new OutputDimmable(
      device.addService(new OutputDimmableService(0)),
      device.addEvent(new OutputDimmableProgress(0)),
    );

    return { actual: actualOn, set: (value: boolean) => setOn.set(value) };
  },
  outputDimmableRGB: ({ device }: Context) => {
    const { actualState, setState } = new OutputDimmableRGB(
      device.addService(new OutputDimmableRGBService(0)),
      device.addEvent(new OutputDimmableRGBProgress(0)),
    );

    return {
      actual: {
        get value() {
          return actualState.value && Boolean(actualState.value.r);
        },
      },
      set: (value: boolean) => setState.set({ b: 0, g: 0, r: value ? 1 : 0 }),
    };
  },
};

describe.each(Object.entries(items))('%s', (_name, makeItem) => {
  /** online, and the state sent for that reason is answered */
  const start = async () => {
    const context = setup();
    const item = makeItem(context);

    await jest.advanceTimersByTimeAsync(1000);
    await context.answer(-1);
    expect(item.actual.value).toBe(false);
    context.requests.length = 0;

    return { ...context, ...item };
  };

  test('repeats a request without an answer', async () => {
    const { actual, answer, requests, set } = await start();

    set(true);
    await jest.advanceTimersByTimeAsync(TIMEOUT);
    expect(requests).toHaveLength(2);
    expect(requests[1]?.subarray(1)).toEqual(requests[0]?.subarray(1));

    await answer(1);
    expect(actual.value).toBe(true);

    await jest.advanceTimersByTimeAsync(TIMEOUT * 5);
    expect(requests).toHaveLength(2);
  });

  test('gives up after three requests', async () => {
    const { actual, requests, set } = await start();

    set(true);
    await jest.advanceTimersByTimeAsync(TIMEOUT * 10);

    expect(requests).toHaveLength(3);
    expect(actual.value).toBeNull();
  });

  test('only the newest value is repeated and tells the state', async () => {
    const { actual, answer, requests, set } = await start();

    set(true);
    await jest.advanceTimersByTimeAsync(TIMEOUT / 2);
    set(false);
    await answer(1);

    await jest.advanceTimersByTimeAsync(TIMEOUT * 5);
    expect(requests).toHaveLength(2);
    expect(actual.value).toBe(false);
  });

  test('repeats nothing while the device is offline', async () => {
    const { actual, network, requests, set } = await start();

    network.isUp = false;
    // the third keepalive in a row is given up after 4 seconds
    await jest.advanceTimersByTimeAsync(3500);
    set(true);
    await jest.advanceTimersByTimeAsync(TIMEOUT * 5);

    expect(requests).toHaveLength(1);
    expect(actual.value).toBeNull();
  });
});

test('animations are not repeated', async () => {
  const context = setup();
  const { requests } = context;
  const output = new OutputBinary(
    context.device.addService(new OutputBinaryService(0)),
    context.device.addEvent(new OutputBinaryProgress(0)),
  );
  await jest.advanceTimersByTimeAsync(1000);
  await context.answer(-1);
  requests.length = 0;

  output.blink(3);
  await jest.advanceTimersByTimeAsync(TIMEOUT * 5);

  expect(requests).toHaveLength(1);
});
