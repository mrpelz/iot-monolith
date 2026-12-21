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
  /** e.g. `ws://floorplan-tracker.lan:8765` (the path is replaced by `/automation`) */
  url: string;
};

export type MotionOptions = {
  /** no motion for this long after the sensor went off: the room counts as empty (s); default: the tracker's */
  emptyAfterS?: number;
};

// What the tracker's /automation endpoint sends, as it sends it (times: epoch ms). See its README,
// "Automation endpoint", for what each field means.

export type PersonKind = 'guest' | 'member' | 'unknown';
export type Activity =
  | 'away'
  | 'believed'
  | 'between plans'
  | 'coverage gap'
  | 'hidden'
  | 'out of view'
  | 'resting'
  | 'standing'
  | 'unknown'
  | 'walking';
export type Who = {
  journey: number | null;
  key: string | null;
  kind: PersonKind;
  name: string | null;
  time: number;
  uuid: string | null;
};
export type Journey = {
  from: string;
  id: number;
  likelyTo: string | null;
  start: number;
  through: string[];
  to: string | null;
};
export type Position = { plan: string; x: number; y: number };
export type Motion = { since: number; state: 'off' | 'on' };

/** someone tracked right now (a journey), by the uuid they go by (`key`) */
export type TrackedPerson = {
  activity: Activity;
  aliases: string[];
  areas: string[];
  cameras: string[];
  confidence: number;
  headingDeg: number | null;
  headingRoom: string | null;
  headingRoomP: number | null;
  heightM: number | null;
  journey: Journey;
  key: string;
  kind: PersonKind;
  lastSeen: number | null;
  moving: boolean;
  name: string | null;
  position: Position | null;
  recognizedBy: string[];
  room: string | null;
  speedMps: number | null;
  uuid: string | null;
};
export type PersonState = Omit<TrackedPerson, 'journey' | 'key' | 'kind'> & {
  awaySince: number | null;
  heightLearnedM: number | null;
  home: boolean | null;
  journey: Journey | null;
  journeysLearned: number | null;
  key: string | null;
  kind: PersonKind;
  since: number;
  typicalSpeedMps: number | null;
};
export type RoomPerson = {
  areas: string[];
  confidence: number;
  key: string | null;
  kind: PersonKind;
  name: string | null;
  seen: boolean;
  speedMps: number | null;
  uuid: string | null;
};
export type RoomState = {
  areas: string[];
  devices: { device: string; part: string; state: string }[];
  doorsOpen: string[];
  emptyInS: number | null;
  guests: number;
  lastEntry: Who | null;
  lastExit: Who | null;
  members: number;
  motion: Motion | null;
  occupied: boolean;
  people: RoomPerson[];
  seen: number;
  unknown: number;
  watched: { clearForS: number | null; state: string } | null;
};
export type SubareaState = {
  motion: Motion | null;
  occupied: boolean;
  people: RoomPerson[];
  since: number | null;
};
export type HomeState = {
  anyone: boolean;
  guests: string[];
  lastArrival: Who | null;
  lastDeparture: Who | null;
  members: string[];
  unknown: number;
};
export type CameraState = {
  connected: boolean;
  drift: string | null;
  fps: number | null;
  lagS: number | null;
  people: number;
};
export type SensorState<T> = {
  lastPassedBy: Who | null;
  occluded: boolean | null;
  raw: T | null;
  since: number | null;
  state: T | null;
};
export type DoorState = SensorState<boolean>;
export type DeviceState = Omit<SensorState<string>, 'lastPassedBy'>;

/** every field as its own observable (reporting only its own changes), and `state`: all of it at once; null: unknown */
export type Observables<T> = {
  readonly [K in keyof T]-?: ReadOnlyObservable<T[K] | null>;
} & { readonly state: ReadOnlyObservable<T | null> };

type Section =
  | 'cameras'
  | 'devices'
  | 'doors'
  | 'home'
  | 'people'
  | 'persons'
  | 'rooms'
  | 'subareas';
const SECTIONS: Section[] = [
  'cameras',
  'devices',
  'doors',
  'home',
  'people',
  'persons',
  'rooms',
  'subareas',
];

type Registered = RegisteredSensor & { observer: Observer };
type RegisteredSensor = {
  emptyAfterS?: number;
  kind: 'door' | 'motion';
  observable: ReadOnlyObservable<boolean | null>;
  target: string;
};

// Field names of the tracker's protocol that are not camelCase: sent exactly as the tracker spells them
const EMPTY_AFTER_S = 'empty_after_s';
const REQ_ID = 'req_id';

type Group = {
  fields: Map<string, Observable<unknown>>;
  lookup: () => unknown;
  state: Observable<unknown>;
};

const sameJson = (a: unknown, b: unknown): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

export class FloorplanTracker {
  private readonly _connected = new Observable<boolean>(false);
  private readonly _groups = new Set<Group>();
  private readonly _log: Input;
  private readonly _people = new Observable<TrackedPerson[] | null>(null);
  private _reconnectMs: number;
  private _reconnectTimer: NodeJS.Timeout | null = null;
  private _reqId = 0;
  /** by `<kind>:<target>` */
  private readonly _sensors = new Map<string, Registered>();
  private _silenceTimer: NodeJS.Timeout | null = null;
  private _socket: WebSocket | null = null;
  private _stopped = true;
  /** what the tracker sent: section -> id -> entry (null while not connected) */
  private _view: Map<Section, Map<string, unknown>> | null = null;

  /** connected to the tracker right now */
  readonly connected = new ReadOnlyObservable(this._connected);

  constructor(private readonly _options: FloorplanTrackerOptions) {
    this._reconnectMs = _options.minReconnectMs ?? 1000;
    this._log = _options.logger.getInput({ head: 'FloorplanTracker' });
  }

  private _apply(message: Record<string, unknown>): void {
    if (message.full || !this._view) {
      this._view = new Map(SECTIONS.map((s) => [s, new Map()]));
    }
    for (const section of SECTIONS) {
      const entries = message[section] as Record<string, unknown> | undefined;
      const map = this._view.get(section);
      if (!entries || !map) continue;
      if (section === 'home') {
        map.set('', entries);
        continue;
      }
      for (const [id, value] of Object.entries(entries)) {
        if (value === null) map.delete(id);
        else map.set(id, value);
      }
    }
    this._update();
  }

  private _connect(): void {
    if (this._stopped) return;
    const url = new URL(this._options.url);
    url.pathname = '/automation';
    if (this._options.token) url.searchParams.set('token', this._options.token);
    const socket = new WebSocket(url);
    this._socket = socket;
    socket.on('open', () => {
      this._reconnectMs = this._options.minReconnectMs ?? 1000;
      this._connected.set(true);
      this._log.info(() => `connected to ${url.origin}/automation`);
      this._kick();
      // what every sensor says now (the tracker may have restarted)
      for (const sensor of this._sensors.values()) {
        this._sendSensor(sensor, sensor.observable.value);
      }
    });
    socket.on('message', (data, isBinary) => {
      if (isBinary) return;
      this._kick();
      let message: Record<string, unknown>;
      try {
        message = JSON.parse(data.toString()) as Record<string, unknown>;
      } catch {
        return;
      }
      if (message.ok === false && message.error) {
        this._log.error(() => `tracker: ${String(message.error)}`, undefined);
      }
      if (message.type === 'automation') this._apply(message);
    });
    socket.on('error', (error) =>
      this._log.error(() => `connection error: ${error.message}`, error.stack),
    );
    socket.on('close', () => {
      if (this._socket !== socket) return;
      this._socket = null;
      if (this._silenceTimer) clearTimeout(this._silenceTimer);
      this._silenceTimer = null;
      this._view = null;
      this._connected.set(false);
      this._update();
      if (this._stopped) return;
      this._log.info(
        () => `disconnected, reconnecting in ${this._reconnectMs} ms`,
      );
      this._reconnectTimer = setTimeout(() => {
        this._reconnectTimer = null;
        this._connect();
      }, this._reconnectMs);
      this._reconnectMs = Math.min(
        this._options.maxReconnectMs ?? 30_000,
        this._reconnectMs * 2,
      );
    });
  }

  /** an entry of the view (null: not connected or not there) */
  private _entry(section: Section, id: string): unknown {
    return this._view?.get(section)?.get(id) ?? null;
  }

  /** observables for one entry: a field each, and `state` */
  private _group<T>(
    keys: (keyof T & string)[],
    lookup: () => unknown,
  ): Observables<T> {
    const value = lookup() as Record<string, unknown> | null;
    const group: Group = {
      fields: new Map(
        keys.map((k) => [
          k,
          new Observable<unknown>(value ? (value[k] ?? null) : null),
        ]),
      ),
      lookup,
      state: new Observable<unknown>(value),
    };
    this._groups.add(group);
    const out: Record<string, ReadOnlyObservable<unknown>> = {
      state: new ReadOnlyObservable(group.state),
    };
    for (const [k, o] of group.fields) out[k] = new ReadOnlyObservable(o);
    return out as unknown as Observables<T>;
  }

  /** the connection is alive: restart the silence timer */
  private _kick(): void {
    if (this._silenceTimer) clearTimeout(this._silenceTimer);
    this._silenceTimer = setTimeout(() => {
      this._log.warning(
        () =>
          `no message for ${this._options.silenceMs ?? 15_000} ms: reconnecting`,
        undefined,
      );
      this._socket?.terminate();
    }, this._options.silenceMs ?? 15_000);
  }

  /** a person by a member's or guest's name, a uuid, or a uuid they went by */
  private _person(who: string): unknown {
    const persons = this._view?.get('persons');
    if (!persons) return null;
    const direct = persons.get(who);
    if (direct) return direct;
    const key = who.toLowerCase();
    for (const p of persons.values() as Iterable<PersonState>) {
      if (
        p.name?.toLowerCase() === key ||
        p.key === who ||
        p.aliases.includes(who)
      ) {
        return p;
      }
    }
    return null;
  }

  private _register(sensor: RegisteredSensor): Observer {
    const key = `${sensor.kind}:${sensor.target}`;
    this._sensors.get(key)?.observer.remove();
    const entry = {
      ...sensor,
      observer: sensor.observable.observe((v) => this._sendSensor(entry, v)),
    };
    this._sensors.set(key, entry);
    this._sendSensor(entry, sensor.observable.value);
    return {
      remove: () => {
        entry.observer.remove();
        if (this._sensors.get(key) === entry) this._sensors.delete(key);
      },
    };
  }

  private _sendSensor(sensor: RegisteredSensor, value: boolean | null): void {
    if (value === null || this._socket?.readyState !== WebSocket.OPEN) return; // unknown: the tracker keeps what it knows
    this._reqId += 1;
    this._socket.send(
      JSON.stringify(
        sensor.kind === 'door'
          ? {
              [REQ_ID]: this._reqId,
              door: sensor.target,
              kind: 'door',
              state: value ? 'open' : 'closed',
              type: 'hint',
            }
          : {
              [REQ_ID]: this._reqId,
              kind: 'motion',
              room: sensor.target,
              state: value ? 'on' : 'off',
              type: 'hint',
              ...(sensor.emptyAfterS !== undefined && {
                [EMPTY_AFTER_S]: sensor.emptyAfterS,
              }),
            },
      ),
    );
  }

  private _set(observable: Observable<unknown>, value: unknown): void {
    // (objects: set only on a real change, else every message would report one)
    if (!sameJson(observable.value, value)) observable.set(value);
  }

  private _update(): void {
    const people = this._view
      ? ((this._view.get('people')?.values().toArray() ??
          []) as TrackedPerson[])
      : null;
    this._set(this._people as Observable<unknown>, people);
    for (const group of this._groups) {
      const value = group.lookup() as Record<string, unknown> | null;
      this._set(group.state, value);
      for (const [k, o] of group.fields) {
        this._set(o, value ? (value[k] ?? null) : null);
      }
    }
  }

  /** a camera: connected, people it sees, how far it runs behind, its drift check */
  observeCamera(name: string): Observables<CameraState> {
    return this._group<CameraState>(
      ['connected', 'drift', 'fps', 'lagS', 'people'],
      () => this._entry('cameras', name),
    );
  }

  /** a device's part (Sensors → Devices), e.g. `observeDevice('dishwasher', 'running')` */
  observeDevice(device: string, part: string): Observables<DeviceState> {
    return this._group<DeviceState>(['occluded', 'raw', 'since', 'state'], () =>
      this._entry('devices', `${device}:${part}`),
    );
  }

  /** a door as the tracker sees it (camera sensors, hints, corrections). To report one: registerDoor */
  observeDoor(door: string): Observables<DoorState> {
    return this._group<DoorState>(
      ['lastPassedBy', 'occluded', 'raw', 'since', 'state'],
      () => this._entry('doors', door),
    );
  }

  /** the household: who is home, arrivals and departures */
  observeHome(): Observables<HomeState> {
    return this._group<HomeState>(
      [
        'anyone',
        'guests',
        'lastArrival',
        'lastDeparture',
        'members',
        'unknown',
      ],
      () => this._entry('home', ''),
    );
  }

  /** everyone tracked right now (one per journey), named or not; null while not connected */
  observePeople(): ReadOnlyObservable<TrackedPerson[] | null> {
    return new ReadOnlyObservable(this._people);
  }

  /** a person by a member's or guest's name, or a uuid (theirs, or one they went by) */
  observePerson(nameOrUuid: string): Observables<PersonState> {
    return this._group<PersonState>(
      [
        'activity',
        'aliases',
        'areas',
        'awaySince',
        'cameras',
        'confidence',
        'headingDeg',
        'headingRoom',
        'headingRoomP',
        'heightLearnedM',
        'heightM',
        'home',
        'journey',
        'journeysLearned',
        'key',
        'kind',
        'lastSeen',
        'moving',
        'name',
        'position',
        'recognizedBy',
        'room',
        'since',
        'speedMps',
        'typicalSpeedMps',
        'uuid',
      ],
      () => this._person(nameOrUuid),
    );
  }

  /** a room: who is in it, how many of each kind, sub-areas in use, sensors, doors, the latest in and out, devices */
  observeRoom(name: string): Observables<RoomState> {
    return this._group<RoomState>(
      [
        'areas',
        'devices',
        'doorsOpen',
        'emptyInS',
        'guests',
        'lastEntry',
        'lastExit',
        'members',
        'motion',
        'occupied',
        'people',
        'seen',
        'unknown',
        'watched',
      ],
      () => this._entry('rooms', name),
    );
  }

  /** a sub-area of a room, e.g. `observeSubarea('livingRoom', 'sofa')` */
  observeSubarea(room: string, area: string): Observables<SubareaState> {
    return this._group<SubareaState>(
      ['motion', 'occupied', 'people', 'since'],
      () => this._entry('subareas', `${room}:${area}`),
    );
  }

  /** a door's state for the tracker from a sensor: true open, false closed, null unknown (not sent) */
  registerDoor(
    door: string,
    observable: ReadOnlyObservable<boolean | null>,
  ): Observer {
    return this._register({ kind: 'door', observable, target: door });
  }

  /** a motion sensor for the tracker: `room`, or a sub-area `<room>:<area>`; true motion, false none, null unknown */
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
    this._view = null;
    this._connected.set(false);
    this._update();
  }
}
