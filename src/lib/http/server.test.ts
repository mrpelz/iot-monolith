import { once } from 'node:events';
import { Server } from 'node:http';
import { AddressInfo } from 'node:net';

import { afterEach, beforeEach, expect, test } from '@jest/globals';
import { Router } from 'websocket-express';

import { LogMemory, makeLogger } from '../logging.js';
import { startHttpServer } from './server.js';

const router = new Router();
router.get('/fine', (_request, response) => {
  response.send('fine');
});
router.get('/polled', (_request, response) => {
  response.send('polled');
});
router.get(['/broken', '/polled/broken'], async () => {
  throw new Error('outer', { cause: new Error('inner') });
});
router.get('/late', (_request, response) => {
  response.write('begin');

  throw new Error('too late');
});

let memory: LogMemory;
let server: Server;
let url: string;

/** level and message of what was logged since the server has started */
const getLog = () =>
  memory
    .getEntries()
    .slice(1)
    .map(([, { body, level }]) => [level, body]);

beforeEach(async () => {
  memory = new LogMemory(100);
  const logger = makeLogger([{ level: 'debug', stream: memory }]);

  // any free port
  server = startHttpServer(logger, 0, [router], ['/polled', '/polled/broken']);
  await once(server, 'listening');

  const { port } = server.address() as AddressInfo;
  url = `http://localhost:${port}`;
});

afterEach(() => {
  server.close();
  server.closeAllConnections();
});

test('logs requests', async () => {
  await fetch(`${url}/fine?query=1`);
  await fetch(`${url}/unknown`);

  expect(getLog()).toEqual([
    [6, 'GET /fine?query=1: 200'],
    [5, 'GET /unknown: 404 (resource could not be found)'],
  ]);
});

test('does not log headers, they contain cookies', async () => {
  const lines: string[] = [];
  const logger = makeLogger([
    { level: 'debug', stream: { write: (line) => lines.push(line) } },
  ]);
  const other = startHttpServer(logger, 0, [router], []);
  await once(other, 'listening');

  const { port } = other.address() as AddressInfo;
  await fetch(`http://localhost:${port}/fine`, {
    headers: { cookie: 'secret' },
  });
  other.close();
  other.closeAllConnections();

  expect(lines).toHaveLength(2);
  expect(lines.join('')).not.toContain('secret');
});

test('polled paths are only logged if something goes wrong', async () => {
  await fetch(`${url}/polled`);
  await fetch(`${url}/polled/broken`);

  expect(getLog()).toEqual([
    [3, 'GET /polled/broken: 500 (error handling request)'],
  ]);
});

test('answers and logs unexpected errors with their causes', async () => {
  const response = await fetch(`${url}/broken`);

  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({
    code: 500,
    data: {},
    errorChain: ['inner', 'outer', 'error handling request'],
    head: 'Internal Server Error',
    message: 'error handling request',
    name: 'InternalServerError',
  });

  const [, [, entry] = []] = memory.getEntries();
  expect(entry?.level).toBe(3);
  expect(entry?.stack).toContain('caused by: Error: inner');
});

test('closes the connection if the answer has begun already', async () => {
  const response = await fetch(`${url}/late`);
  await expect(response.text()).rejects.toThrow();

  expect(getLog()).toEqual([[3, 'GET /late: 200 (error handling request)']]);
});
