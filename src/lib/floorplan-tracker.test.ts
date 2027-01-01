import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { AddressInfo } from 'node:net';

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';
import {
  AnyObservable,
  Observable,
  ReadOnlyObservable,
} from '@mrpelz/observable';
import { WebSocket, WebSocketServer } from 'ws';

import { FloorplanTracker } from './floorplan-tracker.js';
import { makeLogger } from './logging.js';

// made with the tracker's own code (`AutomationView` in its `src/automation.cpp`)
// from the status in its `tests/automation_test.cpp`: the whole view, and what
// has changed after Kim has left
const { changes, full } = JSON.parse(
  await readFile(
    new URL('floorplan-tracker.fixture.json', import.meta.url),
    'utf8',
  ),
);

let server: WebSocketServer;
let socket: WebSocket;
let tracker: FloorplanTracker;
let received: Record<string, unknown>[];

const errors = jest.fn<(message: string) => void>();
const logger = makeLogger([
  {
    level: 'error',
    stream: { write: (line: string) => errors(JSON.parse(line).msg) },
  },
]);

/** resolves as soon as `observable` reports the value */
const until = <T>(observable: AnyObservable<T>, expected: T) =>
  new Promise<void>((resolve) => {
    const check = (value: T) => {
      if (value === expected) resolve();
    };

    observable.observe(check);
    check(observable.value);
  });

const send = (message: unknown) => socket.send(JSON.stringify(message));

/** resolves as soon as everything sent before has been handled */
const handled = async () => {
  socket.ping();
  await once(socket, 'pong');
};

beforeEach(async () => {
  received = [];
  errors.mockClear();

  server = new WebSocketServer({ port: 0 });
  await once(server, 'listening');

  tracker = new FloorplanTracker({
    logger,
    minReconnectMs: 10,
    url: `ws://localhost:${(server.address() as AddressInfo).port}`,
  });

  server.on('connection', (connection) => {
    socket = connection;
    connection.on('message', (data) =>
      received.push(JSON.parse(data.toString())),
    );
  });

  tracker.start();
  await until(tracker.connected, true);
});

afterEach(async () => {
  tracker.stop();
  server.close();
  await once(server, 'close');
});

describe('FloorplanTracker', () => {
  test('knows nothing before the first message', () => {
    expect(tracker.observePeople().value).toBeNull();
    expect(tracker.observeRoom('livingRoom').state.value).toBeNull();
    expect(tracker.observeRoom('livingRoom').occupied.value).toBeNull();
  });

  test('accepts everything the tracker sends, as it is', async () => {
    send(full);
    await handled();

    expect(errors).not.toHaveBeenCalled();
    expect(tracker.observePeople().value).toEqual(Object.values(full.people));
    expect(tracker.observeHome().state.value).toEqual(full.home);
    expect(tracker.observePerson('Alex').state.value).toEqual(
      full.persons['alex-uuid'],
    );
    expect(tracker.observePerson('Sam').state.value).toEqual(
      full.persons['sam-uuid'],
    );
    expect(tracker.observeCamera('hallway').state.value).toEqual(
      full.cameras.hallway,
    );
    // (`state` is a field of its own here, not all of it at once)
    expect(tracker.observeDevice('tv', 'screen').state.value).toBe('on');
    expect(tracker.observeDevice('tv', 'screen').raw.value).toBeNull();
    expect(tracker.observeDoor('livingRoom').state.value).toBe(true);
    expect(tracker.observeDoor('livingRoom').lastPassedBy.value).toEqual(
      full.doors.livingRoom.lastPassedBy,
    );
    expect(tracker.observeRoom('livingRoom').state.value).toEqual(
      full.rooms.livingRoom,
    );
    expect(tracker.observeRoom('bath').state.value).toEqual(full.rooms.bath);
    expect(tracker.observeSubarea('livingRoom', 'sofa').state.value).toEqual(
      full.subareas['livingRoom:sofa'],
    );
  });

  test('applies changes, and keeps everything else', async () => {
    const kim = tracker.observePerson('kim');
    const room = tracker.observeRoom('livingRoom');

    send(full);
    await until(kim.home, true);
    expect(kim.room.value).toBe('hallway');

    send(changes);
    await until(kim.home, false);
    await handled();

    expect(errors).not.toHaveBeenCalled();
    expect(kim.activity.value).toBe('away');
    expect(kim.room.value).toBeNull();
    expect(tracker.observePeople().value).toEqual([]);
    expect(room.occupied.value).toBe(true);
  });

  test('finds a person by a uuid they went by', async () => {
    send(full);
    await handled();

    expect(tracker.observePerson('visit-uuid').name.value).toBe('Kim');
  });

  test('cannot say anything about a broken entry, and recovers', async () => {
    const { bath, livingRoom } = full.rooms;
    const room = tracker.observeRoom('livingRoom');
    const broken = {
      full: false,
      rooms: { livingRoom: { ...livingRoom, occupied: 'yes' } },
      type: 'automation',
    };

    send(full);
    await until(room.occupied, true);

    send(broken);
    await until(room.occupied, null);
    send(broken);
    await handled();

    expect(room.state.value).toBeNull();
    expect(tracker.observeRoom('bath').state.value).toEqual(bath);
    expect(tracker.connected.value).toBe(true);
    // only once, although it was sent twice
    expect(errors).toHaveBeenCalledTimes(1);
    expect(errors).toHaveBeenCalledWith(
      expect.stringMatching(/ignoring "rooms\/livingRoom".*occupied/s),
    );

    send({ ...broken, rooms: { livingRoom } });
    await until(room.occupied, true);

    send(broken);
    await until(room.occupied, null);
    expect(errors).toHaveBeenCalledTimes(2);
  });

  test('takes a missing field for unknown if it can be unknown', async () => {
    const { occupied, ...room } = full.rooms.livingRoom;
    expect(occupied).toBe(true);

    send({ ...full, rooms: { livingRoom: room } });
    await handled();

    expect(errors).not.toHaveBeenCalled();
    expect(tracker.observeRoom('livingRoom').occupied.value).toBeNull();
    expect(tracker.observeRoom('livingRoom').members.value).toBe(1);
  });

  test('accepts fields and activities it does not know', async () => {
    const alex = {
      ...full.persons['alex-uuid'],
      activity: 'dancing',
      mood: 'good',
    };

    send({ ...full, persons: { alex } });
    await handled();

    expect(errors).not.toHaveBeenCalled();
    expect(tracker.observePerson('Alex').activity.value).toBe('unknown');
    expect(tracker.observePerson('Alex').room.value).toBe('livingRoom');
  });

  test('ignores broken messages', async () => {
    send(full);
    socket.send('{"type":"automation","fu');
    send([]);
    await handled();

    expect(errors).toHaveBeenCalledTimes(2);
    expect(tracker.observeRoom('livingRoom').occupied.value).toBe(true);
  });

  test('reports what the tracker refuses', async () => {
    send({ error: 'no such room', ok: false });
    await handled();

    expect(errors).toHaveBeenCalledTimes(1);
  });

  test('forgets everything when the connection is lost', async () => {
    const room = tracker.observeRoom('livingRoom');

    send(full);
    await until(room.occupied, true);

    socket.terminate();
    await until(tracker.connected, false);
    expect(room.occupied.value).toBeNull();

    // reconnects on its own
    await until(tracker.connected, true);
  });

  test('tells the tracker what a door sensor says', async () => {
    const isOpen = new Observable<boolean | null>(null);
    tracker.registerDoor('livingRoom', new ReadOnlyObservable(isOpen));
    isOpen.set(true);
    await handled();

    expect(received).toEqual([
      {
        door: 'livingRoom',
        kind: 'door',
        // eslint-disable-next-line @typescript-eslint/naming-convention
        req_id: 1,
        state: 'open',
        type: 'hint',
      },
    ]);
  });

  test('tells the tracker about a light, and what it was switched for', async () => {
    const isOn = new Observable<boolean | null>(null);
    const room = tracker.observeRoom('livingRoom');
    const light = tracker.registerLight(
      'livingRoom',
      new ReadOnlyObservable(isOn),
    );

    send(full);
    await until(room.occupied, true);
    const correlationId = room.occupancyCorrelationId.value;
    expect(correlationId).toBe(full.rooms.livingRoom.occupancyCorrelationId);

    light.because(correlationId);
    isOn.set(true);
    // at the wall
    isOn.set(false);
    await handled();

    expect(received).toEqual([
      expect.objectContaining({ state: 'unknown' }),
      {
        correlationId,
        kind: 'light',
        // eslint-disable-next-line @typescript-eslint/naming-convention
        req_id: 2,
        room: 'livingRoom',
        state: 'on',
        type: 'hint',
      },
      {
        kind: 'light',
        // eslint-disable-next-line @typescript-eslint/naming-convention
        req_id: 3,
        room: 'livingRoom',
        state: 'off',
        type: 'hint',
      },
    ]);
  });

  test('says again what a light was switched for after a reconnect', async () => {
    const isOn = new Observable<boolean | null>(true);
    const light = tracker.registerLight('bath', new ReadOnlyObservable(isOn));

    light.because('bath:empty:1');
    isOn.set(false);
    // it cannot be reached for a moment, and is as it was then
    isOn.set(null);
    isOn.set(false);
    await handled();

    received = [];
    socket.terminate();
    await until(tracker.connected, false);
    await until(tracker.connected, true);
    await handled();

    expect(received).toEqual([
      expect.objectContaining({ correlationId: 'bath:empty:1', state: 'off' }),
    ]);
  });

  test('forgets what a light was to be switched for if it does not change', async () => {
    const isOn = new Observable<boolean | null>(true);
    const light = tracker.registerLight('bath', new ReadOnlyObservable(isOn));
    const now = jest.spyOn(Date, 'now');

    light.because('bath:empty:1');
    now.mockReturnValue(Date.now() + 11_000);
    isOn.set(false);
    now.mockRestore();
    await handled();

    expect(received).toHaveLength(2);
    expect(received[1]).not.toHaveProperty('correlationId');
  });

  test('updates the correlation id before what it belongs to', async () => {
    const { livingRoom } = full.rooms;
    const ids: unknown[] = [];

    send(full);
    await handled();

    const home = tracker.observeHome();
    const room = tracker.observeRoom('livingRoom');
    home.anyone.observe(() => ids.push(home.occupancyCorrelationId.value));
    room.occupied.observe(() => ids.push(room.occupancyCorrelationId.value));

    send({
      full: false,
      home: { ...full.home, anyone: false, occupancyCorrelationId: 'home:2' },
      rooms: {
        livingRoom: {
          ...livingRoom,
          occupancyCorrelationId: 'livingRoom:2',
          occupied: false,
        },
      },
      type: 'automation',
    });
    await handled();

    expect(ids).toEqual(['home:2', 'livingRoom:2']);
  });

  test('tells the tracker where the sun is', async () => {
    const elevation = new Observable<number | null>(-4.2);
    tracker.registerSun(new ReadOnlyObservable(elevation));
    elevation.set(null);
    await handled();

    expect(received).toEqual([
      expect.objectContaining({ elevation: -4.2, kind: 'sun', type: 'hint' }),
      expect.objectContaining({ elevation: null, kind: 'sun', type: 'hint' }),
    ]);
  });
});
