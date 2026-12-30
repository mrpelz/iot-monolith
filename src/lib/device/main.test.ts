import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';

import { TestTransport } from '../../testing/transport.js';
import { ESPNow } from '../events/esp-now.js';
import { Ev1527Button } from '../events/ev1527-button.js';
import { Input } from '../events/input.js';
import { Rf433 } from '../events/rf433.js';
import { LogMemory, makeLogger } from '../logging.js';
import { Hello } from '../services/hello.js';
import { ESPNowTransport } from '../transport/esp-now.js';
import { Ev1527Transport } from '../transport/ev1527.js';
import { ESPNowDevice } from './esp-now.js';
import { Ev1527Device } from './ev1527.js';
import { Device } from './main.js';

const VERSION = 2;
const KEEPALIVE = 0xff;
const HELLO = 1;

const logger = makeLogger([]);

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

const setup = () => {
  const transport = new TestTransport();
  const device = new Device(logger, transport);

  return { device, transport };
};

/** answers the keepalive requests, as a device does */
const goOnline = async ({ transport }: ReturnType<typeof setup>) => {
  await jest.advanceTimersByTimeAsync(1000);

  const id = transport.sent.at(-1)?.at(0) ?? 0;
  transport.receive(id);

  await jest.advanceTimersByTimeAsync(0);
  transport.clear();
};

describe('keepalive', () => {
  test('is requested every second', async () => {
    const { transport } = setup();

    await jest.advanceTimersByTimeAsync(1000);

    expect(transport.sent).toEqual([Buffer.of(1, VERSION, KEEPALIVE, 0)]);
  });

  test('puts device online once it is answered', async () => {
    const context = setup();
    expect(context.device.isOnline.value).toBe(false);

    await goOnline(context);

    expect(context.device.isOnline.value).toBe(true);
  });

  test('logs no error while there is no answer', async () => {
    const memory = new LogMemory(100);
    const device = new Device(
      makeLogger([{ level: 'error', stream: memory }]),
      new TestTransport(),
    );
    const service = device.addService(new Hello());

    await jest.advanceTimersByTimeAsync(10_000);
    expect(memory.getEntries()).toHaveLength(0);

    // other requests still do
    await expect(service.request()).rejects.toThrow('device is not online');
    expect(memory.getEntries()).toHaveLength(1);
  });

  test('puts device offline after the third missed answer', async () => {
    const context = setup();
    await goOnline(context);

    // sent after 1, 2 and 3 seconds, each one is given up a second later
    await jest.advanceTimersByTimeAsync(3999);
    expect(context.device.isOnline.value).toBe(true);

    await jest.advanceTimersByTimeAsync(1);
    expect(context.device.isOnline.value).toBe(false);
  });
});

describe('request', () => {
  test('is refused while device is offline', async () => {
    const { device } = setup();
    const service = device.addService(new Hello());

    await expect(service.request()).rejects.toThrow('device is not online');
  });

  test('matches answers to requests by their id', async () => {
    const context = setup();
    const { device, transport } = context;
    const service = device.addService(new Hello());
    await goOnline(context);

    const first = service.request();
    const second = service.request();

    expect(transport.sent).toEqual([
      Buffer.of(2, VERSION, HELLO, 0),
      Buffer.of(3, VERSION, HELLO, 0),
    ]);

    transport.receive(3, ...Buffer.from('second'));
    transport.receive(2, ...Buffer.from('first'));

    await expect(first).resolves.toBe('first');
    await expect(second).resolves.toBe('second');
  });

  test('ignores repeated answers', async () => {
    const context = setup();
    const service = context.device.addService(new Hello());
    await goOnline(context);

    const request = service.request();

    // the firmware sends every answer three times
    context.transport.receive(2, ...Buffer.from('a'));
    context.transport.receive(2, ...Buffer.from('b'));
    context.transport.receive(2, ...Buffer.from('c'));

    await expect(request).resolves.toBe('a');
  });

  test('fails if there is no answer in time', async () => {
    const context = setup();
    const service = context.device.addService(new Hello());
    await goOnline(context);

    const result = expect(service.request()).rejects.toThrow(
      'request timed out',
    );
    await jest.advanceTimersByTimeAsync(1000);

    await result;
  });
});

describe('event', () => {
  test('is only passed on to events with the same id and index', () => {
    const { device, transport } = setup();

    const values: string[] = [];
    device
      .addEvent(new Input(0))
      .observable.observe((value) => values.push(`input0 ${value}`));
    device
      .addEvent(new Input(1))
      .observable.observe((value) => values.push(`input1 ${value}`));

    transport.receive(0, 0xa0, 1, 1);
    transport.receive(0, 0xa0, 0, 0);

    expect(values).toEqual(['input1 true', 'input0 false']);
  });

  test('cannot be added twice', () => {
    const { device } = setup();
    device.addEvent(new Input(0));

    expect(() => device.addEvent(new Input(0))).toThrow(
      'cannot use the same identifier',
    );
  });
});

describe('devices behind the gateway', () => {
  test('ESP-NOW device gets events sent from its MAC address', () => {
    const { device: gateway, transport } = setup();
    const espNowTransport = new ESPNowTransport(
      logger,
      gateway.addEvent(new ESPNow()),
    );

    const values: string[] = [];
    for (const lastOctet of [6, 7]) {
      new ESPNowDevice(logger, espNowTransport, [1, 2, 3, 4, 5, lastOctet])
        .addEvent(new Input(0))
        .observable.observe((value) => values.push(`${lastOctet} ${value}`));
    }

    transport.receive(0, 0xfe, 0, 1, 2, 3, 4, 5, 7, 0xa0, 0, 1);

    expect(values).toEqual(['7 true']);
  });

  test('Ev1527 device gets events sent from its address', () => {
    const { device: gateway, transport } = setup();
    const ev1527Transport = new Ev1527Transport(
      logger,
      gateway.addEvent(new Rf433()),
    );

    const values: string[] = [];
    for (const address of [74_160, 4448]) {
      new Ev1527Device(logger, ev1527Transport, address)
        .addEvent(new Ev1527Button())
        .observable.observe(({ two }) => values.push(`${address} ${two}`));
    }

    // protocol, then address (20 bits) and buttons (4 bits) as little endian
    const value = Buffer.alloc(4);
    value.writeUInt32LE(74_160 * 16 + 0b0010);
    transport.receive(0, 0xfc, 0, 1, ...value);

    expect(values).toEqual(['74160 true']);
  });
});
