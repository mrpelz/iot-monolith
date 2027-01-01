import { createSocket } from 'node:dgram';
import { once } from 'node:events';

import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';

import { Device, Event } from '../device/main.js';
import { makeLogger } from '../logging.js';
import { UDPTransport } from './udp.js';

const EVENT = 0x42;
const SILENCE = 500;

const logger = makeLogger([]);

beforeEach(() => {
  // devices and transports run their intervals forever, jest should still end
  const { setInterval } = globalThis;

  jest
    .spyOn(globalThis, 'setInterval')
    .mockImplementation(((callback: () => void, ms: number) =>
      setInterval(callback, ms).unref()) as typeof setInterval);
});

afterEach(() => {
  jest.restoreAllMocks();
});

/**
 * Sends one message for each sequence number and returns the ones accepted.
 * There is a longer pause between groups, apart from that the clock stands still.
 */
const receive = async (...groups: number[][]) => {
  const clock = jest.spyOn(Date, 'now');
  let now = Date.now();
  clock.mockImplementation(() => now);

  const server = createSocket('udp4').bind(0, '127.0.0.1');
  await once(server, 'listening');

  const transport = new UDPTransport(
    '127.0.0.1',
    server.address().port,
    logger,
    SILENCE,
    true,
  );
  const device = new Device(logger, transport);

  const accepted: number[] = [];
  const { observable: event } = device.addEvent(
    new Event<Buffer>(Buffer.of(EVENT)),
  );
  event.observe((payload) => accepted.push(...payload));

  transport.connect();
  // the first keepalive tells the address
  const [, { address, port }] = await once(server, 'message');

  for (const sequences of groups) {
    now += SILENCE;

    // always accepted, so everything before has arrived as well
    const last = ((sequences.at(-1) ?? 0) + 1) % 256;

    for (const sequence of [...sequences, last]) {
      server.send(Buffer.of(sequence, 0, EVENT, sequence), port, address);
    }

    // eslint-disable-next-line no-await-in-loop
    await new Promise<void>((resolve) => {
      const observer = event.observe((payload) => {
        if (payload.at(0) !== last) return;

        observer.remove();
        accepted.pop();
        resolve();
      });
    });
  }

  transport.disconnect();
  server.close();

  return accepted;
};

test.each([
  ['in order', [[0, 1, 2]], [0, 1, 2]],
  ['starting anywhere', [[200, 201]], [200, 201]],
  ['copies', [[1, 1, 2, 2]], [1, 2]],
  ['too late', [[1, 3, 2, 4]], [1, 3, 4]],
  ['starting over after 255', [[254, 255, 0, 1]], [254, 255, 0, 1]],
  ['starting over with 0 being lost', [[254, 255, 1]], [254, 255, 1]],
  ['too late after starting over', [[255, 0, 255, 1]], [255, 0, 1]],
  [
    'device has been restarted',
    [
      [100, 101],
      [0, 1],
    ],
    [100, 101, 0, 1],
  ],
])('sequence numbers: %s', async (_name, groups, accepted) => {
  await expect(receive(...groups)).resolves.toEqual(accepted);
});
