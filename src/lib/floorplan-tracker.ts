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

/**
 * What the tracker knows of a sensor it watches itself (a camera door sensor, a device's part), as three
 * observables. `null`: unknown (not connected, nothing reports it, or the picture cannot tell).
 */
export type SensorObservables<T> = {
  /** covered by a person right now: `raw` means nothing, `state` holds what it was */
  occluded: ReadOnlyObservable<boolean | null>;
  /** what the picture (or the sources) says right now, unfiltered */
  raw: ReadOnlyObservable<T | null>;
  /** the sanitized state: what the tracker's events say (held while covered, after a hold time, corrections applied) */
  state: ReadOnlyObservable<T | null>;
};

/** a door: open (`true`) or closed (`false`) */
export type DoorObservables = SensorObservables<boolean>;
/** a device's part: one of its states (`'on'`, `'off'`; a door part `'open'`, `'closed'`; a stove `'1'`, `'2'` …) */
export type DeviceObservables = SensorObservables<string>;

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

/** a household member, as separate observables (each reports only its own changes); `null`: unknown */
export type PersonObservables = {
  /** see PersonState.confidence */
  confidence: ReadOnlyObservable<number | null>;
  /** see PersonState.moving */
  moving: ReadOnlyObservable<boolean | null>;
  /** see PersonState.room */
  room: ReadOnlyObservable<string | null>;
  /** see PersonState.since (epoch) */
  since: ReadOnlyObservable<number | null>;
  /** everything at once (as before) */
  state: ReadOnlyObservable<PersonState | null>;
};

/** a room, as separate observables (each reports only its own changes); `null`: unknown */
export type RoomObservables = {
  /** see RoomState.occupied */
  occupied: ReadOnlyObservable<boolean | null>;
  /** see RoomState.people */
  people: ReadOnlyObservable<RoomPerson[] | null>;
  /** see RoomState.seen */
  seen: ReadOnlyObservable<number | null>;
  /** everything at once (as before) */
  state: ReadOnlyObservable<RoomState | null>;
};

// Field names of the tracker's protocol that are not camelCase: kept as constants, so they are sent and
// read exactly as the tracker spells them (a renamed key is silently ignored by it, or reads as undefined).
const EMPTY_AFTER_S = 'empty_after_s';
const REQ_ID = 'req_id';
const SEEN_NOW = 'seen_now';
const COVERED_BY_PERSON = 'covered_by_person';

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
type TrackerDoorSource = {
  [COVERED_BY_PERSON]?: boolean;
  kind?: string;
  open?: boolean;
  source?: string;
};
type TrackerDoor = {
  open?: boolean;
  sources?: TrackerDoorSource[];
};
type TrackerDevicePart = {
  occluded?: boolean;
  part: string;
  raw?: string;
  state?: string;
};
type TrackerDevice = {
  name: string;
  parts?: TrackerDevicePart[];
};
type TrackerStatus = {
  devices?: TrackerDevice[];
  doors?: Record<string, TrackerDoor>;
  people?: TrackerPeopleEntry[];
  rooms?: TrackerRoom[];
};
type TrackerMessage = {
  device?: string;
  door?: string;
  error?: string;
  ok?: boolean;
  part?: string;
  raw?: string;
  state?: string;
  status?: TrackerStatus;
  type?: string;
};

/** the writable side of SensorObservables */
type SensorSet<T> = {
  occluded: Observable<boolean | null>;
  raw: Observable<T | null>;
  state: Observable<T | null>;
};

/** the writable side of PersonObservables / RoomObservables */
type PersonSet = {
  confidence: Observable<number | null>;
  moving: Observable<boolean | null>;
  room: Observable<string | null>;
  since: Observable<number | null>;
  state: Observable<PersonState | null>;
};
type RoomSet = {
  occupied: Observable<boolean | null>;
  people: Observable<RoomPerson[] | null>;
  seen: Observable<number | null>;
  state: Observable<RoomState | null>;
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
  'device',
  'door',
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
  private static _known(v?: string) {
    return v && v !== 'unknown' ? v : null;
  }

  private static _readOnly<T>(set: SensorSet<T>): SensorObservables<T> {
    return {
      occluded: new ReadOnlyObservable(set.occluded),
      raw: new ReadOnlyObservable(set.raw),
      state: new ReadOnlyObservable(set.state),
    };
  }

  private static _toPerson = (p: TrackerPerson, seen: boolean): RoomPerson => ({
    confidence: Math.round((p.confidence ?? 0) * 1000) / 1000,
    name: p.name ?? null,
    seen,
  });

  private readonly _connected = new Observable<boolean>(false);
  /** by `<device>:<part>` */
  private readonly _devices = new Map<string, SensorSet<string>>();
  private readonly _doors = new Map<string, SensorSet<boolean>>();
  private readonly _log: Input;
  private readonly _maxReconnectMs: number;
  private readonly _minReconnectMs: number;
  private readonly _people = new Map<string, PersonSet>();
  private _reconnectMs: number;
  private _reconnectTimer: NodeJS.Timeout | null = null;
  private _reqId = 0;
  private readonly _rooms = new Map<string, RoomSet>();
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
    for (const [name, set] of this._rooms) {
      this._setRoom(set, this._roomState(name));
    }
    for (const [name, set] of this._people) {
      this._setPerson(set, this._personState(name, set.state.value));
    }
    for (const [name, set] of this._doors) {
      this._setAll(set, this._doorState(name));
    }
    for (const [key, set] of this._devices) {
      this._setAll(set, this._deviceState(key));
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

  /** a device part as the status has it: unknown (`null`) for `'unknown'` and parts it does not have */
  private _deviceState(
    key: string,
  ): [string | null, string | null, boolean | null] {
    if (!this._status) return [null, null, null];
    const at = key.indexOf(':');
    const device = (this._status.devices ?? []).find(
      (d) => d.name === key.slice(0, at),
    );
    const part = (device?.parts ?? []).find(
      (p) => p.part === key.slice(at + 1),
    );
    if (!part) return [null, null, null];

    return [
      FloorplanTracker._known(part.state),
      FloorplanTracker._known(part.raw),
      part.occluded ?? null,
    ];
  }

  /**
   * A door as the status has it: its state (what door events say); raw: whether any of its sources reads it
   * open right now; occluded: whether a person covers one of its camera sensors (null: no camera sensor).
   */
  private _doorState(
    name: string,
  ): [boolean | null, boolean | null, boolean | null] {
    const door = this._status?.doors?.[name];
    if (!door) return [null, null, null];
    const sources = door.sources ?? [];
    const cameras = sources.filter((s) => s.kind === 'camera sensor');
    return [
      door.open ?? null,
      sources.length > 0 ? sources.some((s) => s.open === true) : null,
      cameras.length > 0
        ? cameras.some((s) => s[COVERED_BY_PERSON] === true)
        : null,
    ];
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
    // a device's state changed: at once (the status follows)
    if (message.type === 'device' && message.device && message.part) {
      const set = this._devices.get(`${message.device}:${message.part}`);
      if (set) {
        const known = (v?: string) => (v && v !== 'unknown' ? v : null);
        this._set(set.state, known(message.state));
        this._set(set.raw, known(message.raw));
      }
    }
    if (message.type === 'door' && message.door) {
      const set = this._doors.get(message.door);
      if (set && message.state) this._set(set.state, message.state === 'open');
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
      FloorplanTracker._toPerson(p, true),
    );
    const believed = (room.occupants ?? []).map((p) =>
      FloorplanTracker._toPerson(p, false),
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

  private _setAll<T>(
    set: SensorSet<T>,
    [state, raw, occluded]: [T | null, T | null, boolean | null],
  ): void {
    this._set(set.state, state);
    this._set(set.raw, raw);
    this._set(set.occluded, occluded);
  }

  private _setPerson(set: PersonSet, value: PersonState | null): void {
    this._set(set.state, value);
    this._set(set.confidence, value ? value.confidence : null);
    this._set(set.moving, value ? value.moving : null);
    this._set(set.room, value ? value.room : null);
    this._set(set.since, value ? value.since.getTime() : null);
  }

  private _setRoom(set: RoomSet, value: RoomState | null): void {
    this._set(set.state, value);
    this._set(set.occupied, value ? value.occupied : null);
    this._set(set.people, value ? value.people : null);
    this._set(set.seen, value ? value.seen : null);
  }

  /** disconnected: nothing is known any more */
  private _unknown(): void {
    this._status = null;
    this._connected.set(false);
    for (const set of this._rooms.values()) this._setRoom(set, null);
    for (const set of this._people.values()) this._setPerson(set, null);
    for (const set of this._doors.values()) {
      this._setAll(set, [null, null, null]);
    }
    for (const set of this._devices.values()) {
      this._setAll(set, [null, null, null]);
    }
  }

  /**
   * A device's part (Sensors → Devices in floorplan-tracker), e.g. `observeDevice('dishwasher', 'running')`:
   * its sanitized state, its raw reading and whether a person covers it. Unknown is `null`.
   */
  observeDevice(device: string, part: string): DeviceObservables {
    const key = `${device}:${part}`;
    let set = this._devices.get(key);
    if (!set) {
      const [state, raw, occluded] = this._deviceState(key);
      set = {
        occluded: new Observable<boolean | null>(occluded),
        raw: new Observable<string | null>(raw),
        state: new Observable<string | null>(state),
      };
      this._devices.set(key, set);
    }
    return FloorplanTracker._readOnly(set);
  }

  /**
   * A door as the tracker sees it (its own camera sensors, hints, corrections), by its name in
   * floorplan-tracker: `state` open (`true`) / closed (`false`) as its door events say, `raw` whether any
   * source reads it open right now, `occluded` whether a person covers one of its camera sensors.
   * (To report a door to the tracker: registerDoor.)
   */
  observeDoor(door: string): DoorObservables {
    let set = this._doors.get(door);
    if (!set) {
      const [state, raw, occluded] = this._doorState(door);
      set = {
        occluded: new Observable<boolean | null>(occluded),
        raw: new Observable<boolean | null>(raw),
        state: new Observable<boolean | null>(state),
      };
      this._doors.set(door, set);
    }
    return FloorplanTracker._readOnly(set);
  }

  /**
   * A household member: where they are, as the tracker believes or sees it. `room`, `moving` and
   * `confidence` each report only their own changes; `state` is all of it at once.
   */
  observePerson(name: string): PersonObservables {
    let set = this._people.get(name);
    if (!set) {
      const v = this._personState(name, null);
      set = {
        confidence: new Observable<number | null>(v ? v.confidence : null),
        moving: new Observable<boolean | null>(v ? v.moving : null),
        room: new Observable<string | null>(v ? v.room : null),
        since: new Observable<number | null>(v ? v.since.getTime() : null),
        state: new Observable<PersonState | null>(v),
      };
      this._people.set(name, set);
    }
    return {
      confidence: new ReadOnlyObservable(set.confidence),
      moving: new ReadOnlyObservable(set.moving),
      room: new ReadOnlyObservable(set.room),
      since: new ReadOnlyObservable(set.since),
      state: new ReadOnlyObservable(set.state),
    };
  }

  /**
   * A room (by its name in floorplan-tracker): who is in it. `occupied`, `people` and `seen` each report
   * only their own changes; `state` is all of it at once.
   */
  observeRoom(name: string): RoomObservables {
    let set = this._rooms.get(name);
    if (!set) {
      const v = this._roomState(name);
      set = {
        occupied: new Observable<boolean | null>(v ? v.occupied : null),
        people: new Observable<RoomPerson[] | null>(v ? v.people : null),
        seen: new Observable<number | null>(v ? v.seen : null),
        state: new Observable<RoomState | null>(v),
      };
      this._rooms.set(name, set);
    }
    return {
      occupied: new ReadOnlyObservable(set.occupied),
      people: new ReadOnlyObservable(set.people),
      seen: new ReadOnlyObservable(set.seen),
      state: new ReadOnlyObservable(set.state),
    };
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
