import { once } from 'node:events';
import { AddressInfo, createServer, Server, Socket } from 'node:net';

import { afterEach, beforeEach, describe, expect, test } from '@jest/globals';
import { sleep } from '@mrpelz/misc-utils/sleep';

import { TCPClient } from './tcp-client.js';

const RECONNECTION_DELAY = 50;
const MAX_SILENCE = 500;

let client: TCPClient;
let server: Server;

/** resolves with the server’s end of the next connection */
const nextConnection = async () => {
  const [socket] = (await once(server, 'connection')) as [Socket];

  return socket;
};

beforeEach(async () => {
  // the client ends connections by a reset, which is an error on this side
  server = createServer((socket) => socket.on('error', () => undefined)).listen(
    0,
    '127.0.0.1',
  );
  await once(server, 'listening');

  const { port } = server.address() as AddressInfo;
  client = new TCPClient('127.0.0.1', port, RECONNECTION_DELAY, MAX_SILENCE);
});

afterEach(() => {
  client.disconnect();
  server.close();
});

describe('TCPClient', () => {
  test('passes on data in both directions', async () => {
    const connection = nextConnection();
    await client.connect();
    const socket = await connection;

    client.write('to server');
    await expect(once(socket, 'data')).resolves.toEqual([
      Buffer.from('to server'),
    ]);

    socket.write('to client');
    await expect(once(client, 'data')).resolves.toEqual([
      Buffer.from('to client'),
    ]);
  });

  test('connects again and stays usable after writing has failed', async () => {
    const connection = nextConnection();
    await client.connect();
    const socket = await connection;

    const reconnection = nextConnection();

    socket.resetAndDestroy();
    // do not let the event loop run, so the client has not noticed yet
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    client.write('lost');

    const newSocket = await reconnection;
    expect(client.destroyed).toBe(false);

    client.write('received');
    await expect(once(newSocket, 'data')).resolves.toEqual([
      Buffer.from('received'),
    ]);
  });

  test('connects again if nothing is received, no matter what is sent', async () => {
    await client.connect();

    const reconnection = nextConnection();
    const polling = setInterval(() => client.write('?'), 20);

    await reconnection;
    clearInterval(polling);
  });

  test('stays connected as long as there are answers', async () => {
    const connections: Socket[] = [];
    server.on('connection', (socket) => {
      connections.push(socket);
      socket.on('data', (data) => socket.write(data));
    });
    client.on('data', () => undefined);

    await client.connect();
    const polling = setInterval(() => client.write('?'), 20);
    await sleep(MAX_SILENCE * 2);
    clearInterval(polling);

    expect(connections).toHaveLength(1);
  });

  test('does not connect anymore if disconnected while connecting', async () => {
    const states: boolean[] = [];
    client.isConnected.observe((isConnected) => states.push(isConnected));

    const connecting = client.connect();
    client.disconnect();
    await connecting;

    expect(states).toEqual([]);
  });
});
