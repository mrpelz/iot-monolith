import {
  Observable,
  type Observer,
  ReadOnlyObservable,
} from '@mrpelz/observable';
import { WebSocket } from 'ws';

import { Input, Logger } from './log.js';

export type FloorplanTrackerOptions = {
  logger: Logger;
  maxReconnectMs?: number;
  minReconnectMs?: number;
  /** a connection with no message for this long is closed and reopened (ms) */
  silenceMs?: number;
  /** viewer token; leave out for an automation connection */
  token?: string;
  /** e.g. `ws://floorplan-tracker.lan:8765/ws` */
  url: string;
};

export type MotionOptions = {
  /**
   * no motion for this long after the sensor went off: the room counts as empty (s). Leave out for the
   * tracker's default (600 s, or what its Sensors settings say).
   */
  emptyAfterS?: number;
};

export type RoomPerson = {
  /** 0 … 1: how sure the tracker is */
  confidence: number;
  /** a household member's name; null: someone unknown (an unnamed identity or a guest) */
  name: string | null;
  /** true: a camera sees them in the room right now; false: believed to be in it, out of sight */
  seen: boolean;
};

export type RoomState = {
  occupied: boolean;
  /** everyone seen in the room right now, then everyone believed to be in it */
  people: RoomPerson[];
  /** how many people a camera sees in the room right now */
  seen: number;
};

export type PersonState = {
  /** 0 … 1: how sure the tracker is that it is them (walking) or that they are in that room */
  confidence: number;
  /** a camera sees them walking right now */
  moving: boolean;
  /** the room they are in (believed, or seen walking in it); null: not known to be anywhere */
  room: string | null;
  /** since when `room` has had its current value (as far as this client knows) */
  since: Date;
};

// Field names of the tracker's protocol that are not camelCase: kept as constants, so they are sent and
// read exactly as the tracker spells them (a renamed key is silently ignored by it, or reads as undefined).
const EMPTY_AFTER_S = 'empty_after_s';
const REQ_ID = 'req_id';
const SEEN_NOW = 'seen_now';

type TrackerPerson = {
  confidence?: number;
  name?: string | null;
  uuid?: string | null;
};
type TrackerRoom = {
  [SEEN_NOW]?: TrackerPerson[];
  name: string;
  occupants?: TrackerPerson[];
};
type TrackerPeopleEntry = {
  area?: string;
  person?: TrackerPerson | null;
};
type TrackerStatus = {
  people?: TrackerPeopleEntry[];
  rooms?: TrackerRoom[];
};
type TrackerMessage = {
  error?: string;
  ok?: boolean;
  status?: TrackerStatus;
  type?: string;
};

/** a sensor reported to the tracker as hints: a door (open / closed) or a motion sensor (on / off) */
type Sensor =
  | {
      kind: 'door';
      observable: ReadOnlyObservable<boolean | null>;
      observer: Observer;
      target: string;
    }
  | {
      emptyAfterS?: number;
      kind: 'motion';
      observable: ReadOnlyObservable<boolean | null>;
      observer: Observer;
      target: string;
    };

/** events after which the status is asked for at once (else it comes within 2 s anyway) */
const CHANGES = new Set([
  'arrived',
  'departed',
  'entry',
  'exit',
  'identity',
  'lost',
  'merged',
  'observed_empty',
  'transit',
]);

/** the tracker's name for floor outside every room outline (`open area · <plan>`) */
const OPEN_AREA = 'open area · ';

const sameJson = (a: unknown, b: unknown): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

export class FloorplanTracker {
  static toPerson = (p: TrackerPerson, seen: boolean): RoomPerson => ({
    confidence: Math.round((p.confidence ?? 0) * 1000) / 1000,
    name: p.name ?? null,
    seen,
  });

  private readonly _connected = new Observable<boolean>(false);
  private readonly _log: Input;
  private readonly _maxReconnectMs: number;
  private readonly _minReconnectMs: number;
  private readonly _people = new Map<string, Observable<PersonState | null>>();
  private _reconnectMs: number;
  private _reconnectTimer: NodeJS.Timeout | null = null;
  private _reqId = 0;
  private readonly _rooms = new Map<string, Observable<RoomState | null>>();
  /** by `<kind>:<target>` */
  private readonly _sensors = new Map<string, Sensor>();
  private readonly _silenceMs: number;
  private _silenceTimer: NodeJS.Timeout | null = null;
  private _socket: WebSocket | null = null;
  private _status: TrackerStatus | null = null;
  private _statusAsked = false;
  private _stopped = true;

  /** connected to the tracker right now */
  readonly connected = new ReadOnlyObservable(this._connected);

  constructor(private readonly _options: FloorplanTrackerOptions) {
    this._minReconnectMs = _options.minReconnectMs ?? 1000;
    this._maxReconnectMs = _options.maxReconnectMs ?? 30_000;
    this._silenceMs = _options.silenceMs ?? 15_000;
    this._reconnectMs = this._minReconnectMs;
    this._log = _options.logger.getInput({ head: 'FloorplanTracker' });
  }

  private _apply(status: TrackerStatus): void {
    this._status = status;
    for (const [name, observable] of this._rooms) {
      this._set(observable, this._roomState(name));
    }
    for (const [name, observable] of this._people) {
      this._set(observable, this._personState(name, observable.value));
    }
  }

  private _connect(): void {
    if (this._stopped) return;
    const url = new URL(this._options.url);
    if (this._options.token) url.searchParams.set('token', this._options.token);

    const socket = new WebSocket(url);
    this._socket = socket;

    socket.on('open', () => {
      this._reconnectMs = this._minReconnectMs;
      this._connected.set(true);
      this._log.info(() => `connected to ${this._options.url}`);
      this._kick();
      // what every sensor says now (the tracker forgets nothing of it, but may have restarted)
      for (const sensor of this._sensors.values()) {
        this._sendSensor(sensor, sensor.observable.value);
      }
    });

    socket.on('message', (data, isBinary) => {
      if (isBinary) return;
      this._kick();
      let message: TrackerMessage;
      try {
        message = JSON.parse(data.toString()) as TrackerMessage;
      } catch {
        return;
      }
      this._onMessage(message);
    });

    socket.on('error', (error) => {
      this._log.error(() => `connection error: ${error.message}`, error.stack);
    });

    socket.on('close', () => {
      if (this._socket !== socket) return;
      this._socket = null;
      if (this._silenceTimer) clearTimeout(this._silenceTimer);
      this._silenceTimer = null;
      this._unknown();
      if (this._stopped) return;
      this._log.info(
        () => `disconnected, reconnecting in ${this._reconnectMs} ms`,
      );
      this._reconnectTimer = setTimeout(() => {
        this._reconnectTimer = null;
        this._connect();
      }, this._reconnectMs);
      this._reconnectMs = Math.min(this._maxReconnectMs, this._reconnectMs * 2);
    });
  }

  /** the connection is alive: restart the silence timer */
  private _kick(): void {
    if (this._silenceTimer) clearTimeout(this._silenceTimer);
    this._silenceTimer = setTimeout(() => {
      this._log.warning(
        () => `no message for ${this._silenceMs} ms: reconnecting`,
        undefined,
      );
      this._socket?.terminate();
    }, this._silenceMs);
  }

  private _onMessage(message: TrackerMessage): void {
    if (message.ok === false && message.error) {
      this._log.error(() => `tracker: ${message.error}`, undefined);
    }
    if (message.type === 'hello' || message.type === 'status') {
      if (message.status) this._apply(message.status);
      return;
    }
    // something changed where people are: ask for the status now (once until it comes)
    if (message.type && CHANGES.has(message.type) && !this._statusAsked) {
      this._statusAsked = true;
      setTimeout(() => {
        this._statusAsked = false;
        this._send({ type: 'status' });
      }, 200);
    }
  }

  // eslint-disable-next-line complexity
  private _personState(
    name: string,
    previous: PersonState | null,
  ): PersonState | null {
    if (!this._status) return null;
    const key = name.toLowerCase();
    const isThem = (p?: TrackerPerson | null) =>
      Boolean(p?.name && p.name.toLowerCase() === key);

    let room: string | null = null;
    let moving = false;
    let confidence = 0;

    // walking in view: the journey that is most sure it is them
    for (const entry of this._status.people ?? []) {
      if (!isThem(entry.person)) continue;
      const c = entry.person?.confidence ?? 0;
      if (moving && c <= confidence) continue;
      moving = true;
      confidence = c;
      room =
        entry.area && !entry.area.startsWith(OPEN_AREA) ? entry.area : null;
    }
    // out of sight: the room they are most likely believed to be in
    if (!moving) {
      for (const r of this._status.rooms ?? []) {
        for (const o of r.occupants ?? []) {
          if (!isThem(o)) continue;
          const c = o.confidence ?? 0;
          if (!(c > confidence)) {
            continue;
          }

          confidence = c;
          room = r.name;
        }
      }
    }

    const since =
      previous && previous.room === room ? previous.since : new Date();
    return {
      confidence: Math.round(confidence * 1000) / 1000,
      moving,
      room,
      since,
    };
  }

  /** a sensor's report from now on, and its current state at once; replaces one of the same kind and target */
  private _register(sensor: Omit<Sensor, 'observer'>): Observer {
    const key = `${sensor.kind}:${sensor.target}`;
    this._sensors.get(key)?.observer.remove();

    const entry = { ...sensor } as Sensor;
    entry.observer = sensor.observable.observe((value) =>
      this._sendSensor(entry, value),
    );
    this._sensors.set(key, entry);

    this._sendSensor(entry, sensor.observable.value);
    return {
      remove: () => {
        entry.observer.remove();
        if (this._sensors.get(key) === entry) this._sensors.delete(key);
      },
    };
  }

  private _roomState(name: string): RoomState | null {
    if (!this._status) return null;
    const room = (this._status.rooms ?? []).find((r) => r.name === name);
    if (!room) {
      return { occupied: false, people: [], seen: 0 };
    }
    const seen = (room[SEEN_NOW] ?? []).map((p) =>
      FloorplanTracker.toPerson(p, true),
    );
    const believed = (room.occupants ?? []).map((p) =>
      FloorplanTracker.toPerson(p, false),
    );
    const people = [...seen, ...believed];
    return { occupied: people.length > 0, people, seen: seen.length };
  }

  private _send(message: Record<string, unknown>): void {
    if (this._socket?.readyState !== WebSocket.OPEN) return;
    this._reqId += 1;
    this._socket.send(JSON.stringify({ ...message, [REQ_ID]: this._reqId }));
  }

  private _sendSensor(sensor: Sensor, value: boolean | null): void {
    if (value === null) return; // unknown: nothing sent, the tracker keeps what it knows
    if (sensor.kind === 'door') {
      this._send({
        door: sensor.target,
        kind: 'door',
        state: value ? 'open' : 'closed',
        type: 'hint',
      });
      return;
    }
    this._send({
      kind: 'motion',
      room: sensor.target,
      state: value ? 'on' : 'off',
      type: 'hint',
      ...(sensor.emptyAfterS !== undefined && {
        [EMPTY_AFTER_S]: sensor.emptyAfterS,
      }),
    });
  }

  private _set<T>(observable: Observable<T | null>, value: T | null): void {
    // (objects: set only on a real change, else every status would report one)
    if (!sameJson(observable.value, value)) observable.set(value);
  }

  /** disconnected: nothing is known any more */
  private _unknown(): void {
    this._status = null;
    this._connected.set(false);
    for (const observable of this._rooms.values()) this._set(observable, null);
    for (const observable of this._people.values()) this._set(observable, null);
  }

  /** a household member: where they are, as the tracker believes or sees it */
  observePerson(name: string): ReadOnlyObservable<PersonState | null> {
    let observable = this._people.get(name);
    if (!observable) {
      observable = new Observable<PersonState | null>(
        this._personState(name, null),
      );
      this._people.set(name, observable);
    }
    return new ReadOnlyObservable(observable);
  }

  /** a room (by its name in floorplan-tracker): who is in it */
  observeRoom(name: string): ReadOnlyObservable<RoomState | null> {
    let observable = this._rooms.get(name);
    if (!observable) {
      observable = new Observable<RoomState | null>(this._roomState(name));
      this._rooms.set(name, observable);
    }
    return new ReadOnlyObservable(observable);
  }

  /**
   * A door's state for the tracker, from a sensor: `true` open, `false` closed, `null` unknown (not sent).
   * `door` is the door's name in floorplan-tracker (the room beyond it). Returns an Observer to stop.
   */
  registerDoor(
    door: string,
    observable: ReadOnlyObservable<boolean | null>,
  ): Observer {
    return this._register({ kind: 'door', observable, target: door });
  }

  /**
   * A motion sensor in a room, for the tracker: `true` motion, `false` no motion, `null` unknown (not sent).
   * `room` is the room's name in floorplan-tracker. Motion means someone is in there; no motion for
   * `emptyAfterS` after it went off, that the room is empty. Returns an Observer to stop.
   */
  registerMotion(
    room: string,
    observable: ReadOnlyObservable<boolean | null>,
    options: MotionOptions = {},
  ): Observer {
    return this._register({
      kind: 'motion',
      observable,
      target: room,
      ...(options.emptyAfterS !== undefined && {
        emptyAfterS: options.emptyAfterS,
      }),
    });
  }

  start(): void {
    if (!this._stopped) return;
    this._stopped = false;
    this._connect();
  }

  stop(): void {
    this._stopped = true;
    if (this._reconnectTimer) clearTimeout(this._reconnectTimer);
    this._reconnectTimer = null;
    if (this._silenceTimer) clearTimeout(this._silenceTimer);
    this._silenceTimer = null;
    const socket = this._socket;
    this._socket = null;
    socket?.close();
    this._unknown();
  }
}
