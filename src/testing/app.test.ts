/* eslint-disable @typescript-eslint/naming-convention */
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
import { RawData, WebSocket } from 'ws';
import { z } from 'zod';

import { WEB_API_UUID } from '../lib/api/main.js';
import {
  InteractionReference,
  isInteractionReference,
} from '../lib/tree/operations/serialization.js';
import { App, startApp } from './app.js';

type Setter = {
  $isNullable?: boolean;
  $path?: string[];
  setState: InteractionReference;
  state: InteractionReference;
};

let app: App;
let directory: string;

let hierarchy: object;
/** switches an automation on and off, so no device is needed for it */
let setterBoolean: Setter;
let setterNullable: Setter;

const request = (location: string, init?: RequestInit) =>
  fetch(`${app.url}${location}`, {
    signal: AbortSignal.timeout(2000),
    ...init,
  });

const getStatus = async (location: string, init?: RequestInit) => {
  const { status } = await request(location, init);

  return status;
};

const getJson = async <T>(location: string): Promise<T> => {
  const response = await request(location);

  return response.json() as Promise<T>;
};

const getMetrics = async () => {
  const response = await request('/metrics');
  const text = await response.text();

  return text.split('\n');
};

const getValues = () => getJson<Record<string, unknown>>('/api/values');

const getValue = async (reference: string) => {
  const { [reference]: value } = await getValues();

  return value;
};

const readHook = ({ reference }: InteractionReference) =>
  getJson(`/hooks?id=${reference}`);

const writeHook = ({ reference }: InteractionReference, value: unknown) =>
  getStatus(`/hooks?id=${reference}`, {
    body: JSON.stringify(value),
    method: 'POST',
  });

/** all objects in the hierarchy, on every level */
const flatten = (object: object): object[] => [
  object,
  ...Object.values(object).flatMap((value) =>
    typeof value === 'object' && value !== null ? flatten(value) : [],
  ),
];

/** connects to the stream and collects what it sends */
const openStream = async (location = '/api/stream') => {
  const messages: string[] = [];

  const socket = new WebSocket(`${app.url}${location}`);
  socket.on('message', (data) => messages.push(data.toString()));

  await new Promise((resolve, reject) => {
    socket.on('open', resolve);
    socket.on('error', reject);
  });

  /** resolves once the application has handled everything sent before */
  const settle = () =>
    new Promise<void>((resolve) => {
      const listener = (data: RawData) => {
        if (data.toString() !== WEB_API_UUID) return;

        socket.off('message', listener);
        resolve();
      };

      socket.on('message', listener);
      socket.send(WEB_API_UUID);
    });

  const close = async () => {
    socket.close();
    await once(socket, 'close');
  };

  return { close, messages, settle, socket };
};

beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'iot-monolith-'));
  app = await startApp(path.join(directory, 'persistence.json'));

  hierarchy = await getJson('/api/hierarchy');

  const setters = flatten(hierarchy).filter(
    (object) => '$' in object && object.$ === 'setter',
  ) as Setter[];

  const boolean = setters.find(({ $path }) => $path?.at(-1) === 'permanent');
  const nullable = setters.find(({ $isNullable }) => $isNullable);
  if (!boolean || !nullable) throw new Error('no setters to test with');

  setterBoolean = boolean;
  setterNullable = nullable;
}, 30_000);

afterAll(async () => {
  await app?.stop();
  await rm(directory, { recursive: true });
});

describe('general', () => {
  test('/health', async () => {
    const response = await request('/health');

    expect(response.status).toBe(200);
    expect(await response.text()).toBe('ok\n');
  });

  test('/version', async () => {
    const response = await request('/version');

    expect(await response.text()).toMatch(/^\d+\.\d+\.\d+/);
  });

  test('unknown paths and methods', async () => {
    expect(await getStatus('/nope')).toBe(404);
    expect(await getStatus('/health', { method: 'POST' })).toBe(405);
  });

  test('errors are JSON', async () => {
    const response = await request('/hooks?id=nope');

    expect(await response.json()).toEqual({
      code: 404,
      data: {},
      errorChain: ['no interaction with UUID "nope"'],
      head: 'Not Found',
      message: 'no interaction with UUID "nope"',
      name: 'NotFoundError',
    });
  });

  test('trailing slashes are ignored', async () => {
    expect(await getStatus('/health/')).toBe(200);
  });
});

test('does not start with an invalid environment', async () => {
  const persistencePath = path.join(directory, 'environment.json');

  await expect(
    startApp(persistencePath, {
      CONNECT: 'maybe',
      LOG_LEVEL: '8',
      PORT: '1e9',
    }),
  ).rejects.toThrow(/invalid environment.*CONNECT.*LOG_LEVEL.*PORT/s);

  await expect(startApp('')).rejects.toThrow(/PERSISTENCE_PATH/);
}, 30_000);

test('starts if variables are empty', async () => {
  const persistencePath = path.join(directory, 'environment.json');

  const { stop } = await startApp(persistencePath, {
    CONNECT: '',
    LOG_LEVEL: '',
    STDOUT_PRETTIFY: '',
  });

  expect(await stop()).toBe(0);
}, 30_000);

test('ends with an error after a crash', async () => {
  const { port } = new URL(app.url);

  // the port is in use already, which ends the process after a few seconds
  const { exit } = await startApp(path.join(directory, 'crash.json'), {
    PORT: port,
  });

  expect(await exit).toBe(1);
}, 30_000);

describe('persistence', () => {
  test('values survive a restart', async () => {
    const { setState, state } = setterBoolean;
    await writeHook(setState, false);

    expect(await app.stop()).toBe(0);
    // eslint-disable-next-line require-atomic-updates
    app = await startApp(path.join(directory, 'persistence.json'));

    expect(await getValue(state.reference)).toBe(false);
  }, 30_000);
});

describe('/metrics', () => {
  test('can be read by Prometheus', async () => {
    const response = await request('/metrics');

    expect(response.headers.get('content-type')).toContain('text/plain');
    expect(await response.text()).toContain(
      '# TYPE iot_webapi_streamcount gauge',
    );
  });

  test('labels say where in the hierarchy a value belongs to', async () => {
    const lines = await getMetrics();

    const online = lines.filter((line) => line.startsWith('iot_online_set{'));
    expect(online.length).toBeGreaterThan(0);

    for (const line of online) {
      expect(line).toMatch(/host="[^"]+",id="[-\da-f]{36}",path="[^"]+"/);
    }
  });

  test('contains the version', async () => {
    const response = await request('/version');

    expect(await getMetrics()).toContain(
      `iot_version_info{version="${await response.text()}"} 1`,
    );
  });

  test('counts log messages', async () => {
    const lines = await getMetrics();

    // written at the start
    expect(lines).toContain('iot_log_messages{level="logicReasoning"} 1');
    expect(
      lines.filter((line) => line.startsWith('iot_log_messages{')),
    ).toHaveLength(7);
  });

  test('contains elevation and azimuth of the sun', async () => {
    const lines = await getMetrics();

    for (const name of ['iot_sunelevation{', 'iot_sunazimuth{']) {
      expect(lines.filter((line) => line.startsWith(name))).toHaveLength(1);
    }
  });

  test('contains radar motion, automations and appliances', async () => {
    const lines = await getMetrics();

    for (const name of [
      'iot_automatedinputlogic_enabled{',
      'iot_automatedinputlogic_enabled_manual{',
      'iot_automatedinputlogic_enabled_permanent{',
      'iot_avr_isconnected{',
      'iot_dryer_isrunning{',
      'iot_dryer_remainingminutes{',
      'iot_hmmdmotion{',
      'iot_hmmdmotion_distance{',
      'iot_infoscreen_ismasked{',
      'iot_washer_isrunning{',
      'iot_washer_remainingminutes{',
    ]) {
      expect(
        lines.filter((line) => line.startsWith(name)).length,
      ).toBeGreaterThan(0);
    }
  });
});

describe('/api', () => {
  test('every interaction of the hierarchy has a value', async () => {
    const references = flatten(hierarchy)
      .filter((object) => isInteractionReference(object))
      .map(({ reference }) => reference);
    expect(references.length).toBeGreaterThan(0);

    const values = Object.keys(await getValues());

    // the number of connected clients is not part of the hierarchy
    expect(new Set(values)).toEqual(new Set([...references, WEB_API_UUID]));
  });

  test('/api/stream asks for an upgrade', async () => {
    expect(await getStatus('/api/stream')).toBe(426);
  });
});

describe('/api/stream', () => {
  test('answers a ping, clients close the connection otherwise', async () => {
    const { close, messages, settle } = await openStream();
    await settle();

    expect(messages).toContain(WEB_API_UUID);

    await close();
  });

  test('sets a value and reports it to everybody', async () => {
    const { setState, state } = setterNullable;
    const sender = await openStream();
    const listener = await openStream();

    sender.socket.send(JSON.stringify([setState.reference, 1234]));
    await sender.settle();
    await listener.settle();

    for (const { messages } of [sender, listener]) {
      expect(messages).toContain(JSON.stringify([setState.reference, 1234]));
      expect(messages).toContain(JSON.stringify([state.reference, 1234]));
    }

    expect(await getValue(state.reference)).toBe(1234);

    await sender.close();
    await listener.close();
  });

  test('sets null', async () => {
    const { setState, state } = setterNullable;
    await writeHook(setState, 1234);

    const { close, settle, socket } = await openStream();
    socket.send(JSON.stringify([setState.reference, null]));
    await settle();

    expect(await getValue(state.reference)).toBeNull();

    await close();
  });

  test('ignores messages which make no sense', async () => {
    const { setState, state } = setterBoolean;
    const before = await getValue(state.reference);

    const { close, settle, socket } = await openStream();
    for (const message of [
      '',
      '{',
      'null',
      '{}',
      JSON.stringify([setState.reference]),
      JSON.stringify([setState.reference, 'true']),
      JSON.stringify([state.reference, !before]),
      JSON.stringify(['nope', true]),
    ]) {
      socket.send(message);
    }
    await settle();

    expect(await getValue(state.reference)).toBe(before);

    await close();
  });

  // sends bytes as they are, which a proper client would refuse to do
  test.each([
    ['a broken frame', '/api/stream', Buffer.of(0xff, 0xff, 0xff, 0xff)],
    ['an invalid URL', '//', Buffer.alloc(0)],
  ])('closes the connection after %s', async (_, location, bytes) => {
    const { hostname, port } = new URL(app.url);
    const socket = connect(Number(port), hostname);
    const closed = once(socket, 'close', {
      signal: AbortSignal.timeout(2000),
    });

    socket.write(
      [
        `GET ${location} HTTP/1.1`,
        `Host: ${hostname}`,
        'Connection: Upgrade',
        'Upgrade: websocket',
        'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
        'Sec-WebSocket-Version: 13',
        '\r\n',
      ].join('\r\n'),
    );
    socket.on('data', () => socket.write(bytes));

    await closed;

    expect(await getStatus('/health')).toBe(200);
    // the process would only end five seconds after logging this
    expect(app.getOutput().includes('uncaughtException')).toBe(false);
  });

  test.each([
    ['/nope', 404],
    ['/api/stream?count=nope', 400],
  ])('refuses to upgrade %s', async (location, status) => {
    await expect(openStream(location)).rejects.toThrow(String(status));
  });

  test('counts connected clients', async () => {
    const clients = [await openStream(), await openStream()];
    expect(await getValue(WEB_API_UUID)).toBe(2);

    clients.push(await openStream('/api/stream?count=0'));
    expect(await getValue(WEB_API_UUID)).toBe(2);

    for (const { close } of clients) {
      // eslint-disable-next-line no-await-in-loop
      await close();
    }
    expect(await getValue(WEB_API_UUID)).toBe(0);
  });
});

describe('documentation', () => {
  type Response = {
    content?: Record<string, { schema?: object }>;
  };

  type OpenApi = {
    components: { schemas: Record<string, object> };
    info: { version: string };
    paths: Record<
      string,
      Record<
        string,
        {
          operationId: string;
          responses: Record<string, Response>;
          tags: string[];
        }
      >
    >;
  };

  /** checks a real answer with what the document says about it */
  const check = async (
    { components, paths }: OpenApi,
    location: string,
    status = 200,
  ) => {
    const response = await request(location);
    expect(response.status).toBe(status);

    const [name = ''] = location.split('?');
    const { content = {} } = paths[name]?.get?.responses[status] ?? {};
    const [[contentType, { schema }] = ['', {}]] = Object.entries(content);
    expect(response.headers.get('content-type')).toContain(contentType);

    if (contentType !== 'application/json' || !schema) return;

    // `z.fromJSONSchema` only knows references within a schema
    const text = JSON.stringify({ ...schema, $defs: components.schemas });
    const { error } = z
      .fromJSONSchema(
        JSON.parse(text.replaceAll('#/components/schemas/', '#/$defs/')),
      )
      .safeParse(await response.json());
    expect(error).toBeUndefined();
  };

  test('covers all routes', async () => {
    const { info, paths } = await getJson<OpenApi>('/openapi.json');

    const version = await request('/version');
    expect(info.version).toBe(await version.text());
    expect(
      Object.entries(paths).flatMap(([name, operations]) =>
        Object.entries(operations).map(
          ([method, { operationId, tags }]) =>
            `${tags} ${operationId}: ${method} ${name}`,
        ),
      ),
    ).toEqual([
      'general getHealth: get /health',
      'general getMetrics: get /metrics',
      'general getVersion: get /version',
      'general getDiagnostics: get /diagnostics',
      'api getHierarchy: get /api/hierarchy',
      'api getValues: get /api/values',
      'api getStream: get /api/stream',
      'hooks readInteraction: get /hooks',
      'hooks writeInteraction: post /hooks',
      'log getLog: get /log',
      'log getLogicReasoning: get /logic-reasoning',
      'documentation getAsyncApi: get /asyncapi.json',
      'documentation getOpenApi: get /openapi.json',
    ]);

    // routes without a description and ambiguous IDs are logged
    const output = app.getOutput();
    expect(output).not.toMatch(/described|used as ID/);
  });

  test('is right about what is answered', async () => {
    const document = await getJson<OpenApi>('/openapi.json');
    const { reference } = setterBoolean.state;

    await check(document, '/diagnostics');
    await check(document, '/api/hierarchy');
    await check(document, '/api/stream', 426);
    await check(document, '/api/values');
    await check(document, '/asyncapi.json');
    await check(document, '/health');
    await check(document, '/hooks', 400);
    await check(document, '/hooks?id=nope', 404);
    await check(document, `/hooks?id=${reference}`);
    await check(document, '/log');
    await check(document, '/log?cursor=nope', 500);
    await check(document, '/logic-reasoning');
    await check(document, '/metrics');
    await check(document, '/openapi.json');
    await check(document, '/version');
  });

  test('has the WebSocket with its query and both directions', async () => {
    expect(await getJson('/asyncapi.json')).toMatchObject({
      channels: {
        streamValues: {
          address: '/api/stream',
          bindings: {
            ws: {
              query: {
                properties: { count: { default: true, type: 'boolean' } },
              },
            },
          },
          messages: { ping: {}, pong: {}, set: {}, update: {} },
          tags: [{ name: 'api' }],
        },
      },
      operations: {
        streamValues_receive: { action: 'receive' },
        streamValues_send: { action: 'send' },
      },
    });
  });
});

test('/diagnostics', async () => {
  const { startedAt, ...rest } =
    await getJson<Record<string, unknown>>('/diagnostics');

  expect(rest).toEqual({
    connect: false,
    connectExcept: [],
    isProduction: false,
    logLevel: 'info',
    node: process.version,
    version: expect.stringMatching(/^\d+\.\d+\.\d+$/),
  });
  expect(new Date(String(startedAt)).getTime()).toBeLessThan(Date.now());
});

describe('/hooks', () => {
  test('explains itself without an id', async () => {
    const response = await request('/hooks');

    expect(response.status).toBe(400);
    expect(await response.text()).toContain('# How to Use');
  });

  test('refuses an unknown id', async () => {
    expect(await getStatus('/hooks?id=nope')).toBe(404);
  });

  test('reads and writes a value', async () => {
    const { setState, state } = setterBoolean;

    expect(await writeHook(setState, false)).toBe(200);
    expect(await readHook(state)).toBe(false);

    expect(await writeHook(setState, true)).toBe(200);
    expect(await readHook(state)).toBe(true);
  });

  test('refuses values of the wrong type, broken and missing ones', async () => {
    const { setState } = setterBoolean;
    const location = `/hooks?id=${setState.reference}`;

    expect(await writeHook(setState, 1)).toBe(400);
    expect(await writeHook(setState, null)).toBe(400);
    expect(await getStatus(location, { body: '{', method: 'POST' })).toBe(400);
    expect(await getStatus(location, { method: 'POST' })).toBe(400);
  });

  test('refuses to write what is read-only', async () => {
    expect(await writeHook(setterBoolean.state, true)).toBe(405);
  });

  test('follows a value', async () => {
    const { setState } = setterBoolean;
    await writeHook(setState, false);

    const abort = new AbortController();
    const response = await request(`/hooks?id=${setState.reference}&follow=1`, {
      signal: abort.signal,
    });
    const reader = response.body?.pipeThrough(new TextDecoderStream());

    const lines: string[] = [];
    for await (const line of reader ?? []) {
      lines.push(line);
      if (lines.length === 2) break;

      await writeHook(setState, true);
    }

    expect(lines).toEqual(['false\n', 'true\n']);

    abort.abort();
  });

  test('answers after null was written', async () => {
    expect(await writeHook(setterNullable.setState, null)).toBe(200);
  });
});

test('writes JSON to stdout, one line per message', () => {
  const messages = app
    .getOutput()
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line));

  expect(messages.length).toBeGreaterThan(1);
  expect(messages[0]).toMatchObject({
    head: 'root',
    level: 'info',
    msg: 'starting process',
  });
});

describe.each(['/log', '/logic-reasoning'])('%s', (location) => {
  const getLog = (cursor = '') =>
    getJson<[string, object][]>(`${location}${cursor && `?cursor=${cursor}`}`);

  test('lists messages', async () => {
    const [first] = await getLog();

    expect(first).toEqual([
      expect.any(String),
      {
        body: 'logicReasoning log beginning',
        date: { date: expect.any(String), epoch: expect.any(Number) },
        head: 'app',
        level: 6,
      },
    ]);
  });

  test('lists what came after a message', async () => {
    const [first, ...others] = await getLog();

    expect(await getLog(first?.[0])).toEqual(others);
  });

  // iot-webinterface starts anew with exactly this status
  test('answers an unknown message with status 500', async () => {
    expect(await getStatus(`${location}?cursor=nope`)).toBe(500);
  });
});
