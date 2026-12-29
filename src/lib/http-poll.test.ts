import { once } from 'node:events';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';

import { afterEach, beforeEach, describe, expect, test } from '@jest/globals';
import { z } from 'zod';

import { HTTPPoll } from './http-poll.js';
import { makeLogger } from './logging.js';
import { Schedule } from './schedule.js';

let body: string;
let server: Server;
let poll: () => Promise<void>;
let events: unknown[];

beforeEach(async () => {
  server = createServer((_request, response) => response.end(body)).listen(0);
  await once(server, 'listening');

  // the tasks are run by hand
  const schedule = new Schedule(makeLogger([]), () => null, false);
  const tasks: Parameters<Schedule['addTask']>[0][] = [];
  schedule.addTask = (task) => {
    tasks.push(task);
    return { remove: () => undefined };
  };

  const httpPoll = new HTTPPoll(
    schedule,
    `http://localhost:${(server.address() as AddressInfo).port}`,
    z.object({ id: z.string() }),
  );

  events = [];
  httpPoll.events.observe((event) => events.push(event));

  poll = async () => {
    for (const task of tasks) await task(null); // eslint-disable-line no-await-in-loop
  };
});

afterEach(() => {
  server.close();
});

describe('HTTPPoll', () => {
  test('reports every event once', async () => {
    body = '[{"id":"a"}]';
    await poll();
    body = '[{"id":"a"},{"id":"b"}]';
    await poll();

    expect(events).toEqual([{ id: 'a' }, { id: 'b' }]);
  });

  test.each(['', '{', '{"id":"a"}', '[{"id":1}]'])(
    'ignores the answer %j',
    async (answer) => {
      body = answer;
      await poll();

      expect(events).toEqual([]);
    },
  );

  test('survives a server which cannot be reached', async () => {
    server.close();
    server.closeAllConnections();

    await expect(poll()).resolves.toBeUndefined();
    expect(events).toEqual([]);
  });
});
