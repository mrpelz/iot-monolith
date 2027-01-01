import { objectKeys } from '@mrpelz/misc-utils/oop';
import {
  AnyReadOnlyObservable,
  Observable,
  type Observer,
  ReadOnlyObservable,
} from '@mrpelz/observable';
import { WebSocket } from 'ws';
import { z } from 'zod';

import { Logger } from './logging.js';
import { Json } from './validation.js';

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

// What the tracker's /automation endpoint sends, as it sends it (times: epoch ms). See its README,
// "Automation endpoint", for what each field means.

/** null means "cannot say", and so does a field which is missing */
const orNull = <T extends z.ZodType>(schema: T) =>
  schema.nullable().default(null);

// (a kind or an activity added to the tracker later is not worth losing everything else about a person)
const PersonKind = z.enum(['guest', 'member', 'unknown']).catch('unknown');
const Activity = z
  .enum(['away', 'out of sight', 'standing', 'unknown', 'walking'])
  .catch('unknown');

const Who = z.object({
  key: orNull(z.string()),
  kind: PersonKind,
  name: orNull(z.string()),
  time: orNull(z.number()),
  uuid: orNull(z.string()),
});
const Position = z.object({ plan: z.string(), x: z.number(), y: z.number() });
const Motion = z.object({
  since: orNull(z.number()),
  state: z.enum(['off', 'on']),
});

/** someone a camera sees right now, by the uuid they go by (`key`); `confidence`: that it is them */
const TrackedPerson = z.object({
  activity: Activity,
  aliases: z.array(z.string()),
  areas: z.array(z.string()),
  cameras: z.array(z.string()),
  confidence: z.number(),
  headingDeg: orNull(z.number()),
  headingRoom: orNull(z.string()),
  headingRoomP: orNull(z.number()),
  heightM: orNull(z.number()),
  key: z.string(),
  kind: PersonKind,
  lastSeen: orNull(z.number()),
  moving: z.boolean(),
  name: orNull(z.string()),
  position: orNull(Position),
  recognizedBy: z.array(z.string()),
  room: orNull(z.string()),
  since: orNull(z.number()),
  speedMps: orNull(z.number()),
  uuid: orNull(z.string()),
});
/**
 * where a member or guest is, seen or not; `confidence`: that they are in `room` (or away).
 * `room` is null while away and while no room is at least 50 % likely; `others`: where else they may be
 */
const PersonState = TrackedPerson.extend({
  awaySince: orNull(z.number()),
  heightLearnedM: orNull(z.number()),
  home: orNull(z.boolean()),
  key: orNull(z.string()),
  others: z.array(z.object({ confidence: z.number(), room: z.string() })),
  seen: z.boolean(),
  typicalSpeedMps: orNull(z.number()),
});
const RoomPerson = z.object({
  areas: z.array(z.string()),
  confidence: z.number(),
  key: orNull(z.string()),
  kind: PersonKind,
  name: orNull(z.string()),
  seen: z.boolean(),
  since: orNull(z.number()),
  speedMps: orNull(z.number()),
  uuid: orNull(z.string()),
});
const RoomState = z.object({
  areas: z.array(z.string()),
  /** how likely somebody is in there */
  confidence: z.number(),
  devices: z.array(
    z.object({ device: z.string(), part: z.string(), state: z.string() }),
  ),
  doorsOpen: z.array(z.string()),
  guests: z.number(),
  lastEntry: orNull(Who),
  lastExit: orNull(Who),
  members: z.number(),
  motion: orNull(Motion),
  /** a new one whenever `occupied` changes: for `because()` of a light switched for that reason */
  occupancyCorrelationId: orNull(z.string()),
  /** null: cannot be said (between 20 % and 50 %) */
  occupied: orNull(z.boolean()),
  people: z.array(RoomPerson),
  seen: z.number(),
  /** since when `occupied` is what it is */
  since: orNull(z.number()),
  unknown: z.number(),
});
const SubareaState = z.object({
  confidence: z.number(),
  motion: orNull(Motion),
  occupancyCorrelationId: orNull(z.string()),
  occupied: orNull(z.boolean()),
  people: z.array(RoomPerson),
  since: orNull(z.number()),
});
const HomeState = z.object({
  /** null: cannot be said */
  anyone: orNull(z.boolean()),
  guests: z.array(z.string()),
  lastArrival: orNull(Who),
  lastDeparture: orNull(Who),
  members: z.array(z.string()),
  /** a new one whenever `anyone` changes */
  occupancyCorrelationId: orNull(z.string()),
  unknown: z.number(),
});
const CameraState = z.object({
  connected: z.boolean(),
  drift: orNull(z.string()),
  fps: orNull(z.number()),
  lagS: orNull(z.number()),
  people: z.number(),
  /** in privacy mode: not watching, and turned away if it can be */
  privacy: z.boolean(),
  /** when privacy mode ends by itself; null: when switched off */
  privacyUntil: orNull(z.number()),
});
const DeviceState = z.object({
  occluded: orNull(z.boolean()),
  raw: orNull(z.string()),
  since: orNull(z.number()),
  state: orNull(z.string()),
});
const DoorState = z.object({
  lastPassedBy: orNull(Who),
  occluded: orNull(z.boolean()),
  raw: orNull(z.boolean()),
  since: orNull(z.number()),
  state: orNull(z.boolean()),
});

export type PersonKind = z.infer<typeof PersonKind>;
export type Activity = z.infer<typeof Activity>;
export type Who = z.infer<typeof Who>;
export type Position = z.infer<typeof Position>;
export type Motion = z.infer<typeof Motion>;
export type TrackedPerson = z.infer<typeof TrackedPerson>;
export type PersonState = z.infer<typeof PersonState>;
export type RoomPerson = z.infer<typeof RoomPerson>;
export type RoomState = z.infer<typeof RoomState>;
export type SubareaState = z.infer<typeof SubareaState>;
export type HomeState = z.infer<typeof HomeState>;
export type CameraState = z.infer<typeof CameraState>;
export type DeviceState = z.infer<typeof DeviceState>;
export type DoorState = z.infer<typeof DoorState>;

/** what an entry of each section looks like; `home` is a single entry */
const SECTIONS = {
  cameras: CameraState,
  devices: DeviceState,
  doors: DoorState,
  home: HomeState,
  people: TrackedPerson,
  persons: PersonState,
  rooms: RoomState,
  subareas: SubareaState,
};
type Section = keyof typeof SECTIONS;

/** entries are checked one by one, so that a broken one does not affect the others */
const Entries = z.record(z.string(), z.unknown()).nullish();
const Message = Json.pipe(
  z.object({
    cameras: Entries,
    devices: Entries,
    doors: Entries,
    error: z.unknown().optional(),
    /** everything, otherwise only what has changed */
    full: z.boolean().default(false),
    home: Entries,
    ok: z.boolean().optional(),
    people: Entries,
    persons: Entries,
    rooms: Entries,
    subareas: Entries,
    type: z.string().optional(),
  }),
);
type Message = z.infer<typeof Message>;

/** every field as its own observable (reporting only its own changes), and `state`: all of it at once; null: unknown */
export type Observables<T> = {
  readonly [K in keyof T]-?: AnyReadOnlyObservable<T[K] | null>;
} & { readonly state: AnyReadOnlyObservable<T | null> };

/** what a sensor says, as the tracker wants to be told (`null`: nothing to say) */
type Hint = Record<string, unknown> & {
  kind: 'away' | 'door' | 'light' | 'motion' | 'sun';
};
type Registered = { observer: Observer; send: () => void };

export type RegisteredLight = Observer & {
  /**
   * to be called right before switching this light because of what the tracker says, with the `occupancyCorrelationId`
   * acted on. The light's next change (within 10 s) is then reported as caused by it, any other change is not
   */
  because: (occupancyCorrelationId: string | null) => void;
};

// A field name of the tracker's protocol that is not camelCase: sent exactly as the tracker spells it
const REQ_ID = 'req_id';
/** how long after `because()` a light may take to change */
const BECAUSE_MS = 10_000;

type Group = {
  fields: Map<string, Observable<unknown>>;
  lookup: () => unknown;
  state: Observable<unknown>;
};

const isId = (field: string): boolean => field.endsWith('CorrelationId');
const onOff = (value: boolean): string => (value ? 'on' : 'off');
const sameJson = (a: unknown, b: unknown): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

export class FloorplanTracker {
  /** entries which are ignored at the moment, by `<section>/<id>` */
  private readonly _broken = new Set<string>();
  private readonly _connected = new Observable<boolean>(false);
  private readonly _groups = new Set<Group>();
  private readonly _log: Logger;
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
    this._log = _options.logger.child({ head: 'FloorplanTracker' });
  }

  private _apply(message: Message): void {
    if (message.full || !this._view) {
      this._view = new Map(objectKeys(SECTIONS).map((s) => [s, new Map()]));
    }
    for (const section of objectKeys(SECTIONS)) {
      const entries = message[section];
      const map = this._view.get(section);
      if (!entries || !map) continue;
      for (const [id, value] of section === 'home'
        ? [['', entries] as const]
        : Object.entries(entries)) {
        const entry = this._check(section, id, value);
        if (entry === null) map.delete(id);
        else map.set(id, entry);
      }
    }
    this._update();
  }

  /** an entry as it should be (null: gone, or not what it should be: nothing can be said then) */
  private _check(section: Section, id: string, value: unknown): unknown {
    if (value === null) return null;
    const key = `${section}/${id}`;
    const { data, error } = SECTIONS[section].safeParse(value);
    if (!error) {
      this._broken.delete(key);
      return data;
    }
    // (once: it may be sent again every second)
    if (!this._broken.has(key)) {
      this._log.error(`ignoring "${key}": ${z.prettifyError(error)}`);
    }
    this._broken.add(key);
    return null;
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
        sensor.send();
      }
    });
    socket.on('message', (data, isBinary) => {
      if (isBinary) return;
      this._kick();
      const { data: message, error } = Message.safeParse(data.toString());
      if (error) {
        this._log.error(`ignoring message: ${z.prettifyError(error)}`);
        return;
      }
      if (message.ok === false && message.error) {
        this._log.error(() => `tracker: ${String(message.error)}`);
      }
      if (message.type === 'automation') this._apply(message);
    });
    socket.on('error', (error) =>
      this._log.error(error, `connection error: ${error.message}`),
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
      // (ids first: whoever is told of a change finds the id that belongs to it)
      fields: new Map(
        [...keys.filter((k) => isId(k)), ...keys.filter((k) => !isId(k))].map(
          (k) => [
            k,
            new Observable<unknown>(value ? (value[k] ?? null) : null),
          ],
        ),
      ),
      lookup,
      state: new Observable<unknown>(value),
    };
    this._groups.add(group);
    const out: Record<string, AnyReadOnlyObservable<unknown>> = {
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

  /** `key`: `<kind>:<target>`; whatever was registered by it before is replaced */
  private _register<T>(
    key: string,
    observable: AnyReadOnlyObservable<T>,
    hint: (value: T) => Hint | null,
  ): Observer {
    this._sensors.get(key)?.observer.remove();
    const entry = {
      observer: observable.observe((v) => this._sendHint(hint(v))),
      send: () => this._sendHint(hint(observable.value)),
    };
    this._sensors.set(key, entry);
    entry.send();
    return {
      remove: () => {
        entry.observer.remove();
        if (this._sensors.get(key) === entry) this._sensors.delete(key);
      },
    };
  }

  /** to the tracker (false: not connected, nothing sent) */
  private _send(message: Record<string, unknown>): boolean {
    if (this._socket?.readyState !== WebSocket.OPEN) return false;
    this._reqId += 1;
    this._socket.send(JSON.stringify({ ...message, [REQ_ID]: this._reqId }));
    return true;
  }

  private _sendHint(hint: Hint | null): void {
    if (hint) this._send({ ...hint, type: 'hint' });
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

  /** a camera: connected, people it sees, how far it runs behind, its drift check, privacy mode */
  observeCamera(name: string): Observables<CameraState> {
    return this._group<CameraState>(
      [
        'connected',
        'drift',
        'fps',
        'lagS',
        'people',
        'privacy',
        'privacyUntil',
      ],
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
        'occupancyCorrelationId',
        'unknown',
      ],
      () => this._entry('home', ''),
    );
  }

  /** everyone a camera sees right now, named or not; null while not connected */
  observePeople(): AnyReadOnlyObservable<TrackedPerson[] | null> {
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
        'key',
        'kind',
        'lastSeen',
        'moving',
        'name',
        'others',
        'position',
        'recognizedBy',
        'room',
        'seen',
        'since',
        'speedMps',
        'typicalSpeedMps',
        'uuid',
      ],
      () => this._person(nameOrUuid),
    );
  }

  /** a room: whether and by whom it is occupied, since when, sub-areas in use, sensors, doors, the latest in and out, devices */
  observeRoom(name: string): Observables<RoomState> {
    return this._group<RoomState>(
      [
        'areas',
        'confidence',
        'devices',
        'doorsOpen',
        'guests',
        'lastEntry',
        'lastExit',
        'members',
        'motion',
        'occupancyCorrelationId',
        'occupied',
        'people',
        'seen',
        'since',
        'unknown',
      ],
      () => this._entry('rooms', name),
    );
  }

  /** a sub-area of a room, e.g. `observeSubarea('livingRoom', 'sofa')` */
  observeSubarea(room: string, area: string): Observables<SubareaState> {
    return this._group<SubareaState>(
      [
        'confidence',
        'motion',
        'occupancyCorrelationId',
        'occupied',
        'people',
        'since',
      ],
      () => this._entry('subareas', `${room}:${area}`),
    );
  }

  /** something that knows a member or guest is not here (e.g. a phone's region): true away, false it says nothing, null unknown (not sent) */
  registerAway(
    person: string,
    observable: AnyReadOnlyObservable<boolean | null>,
  ): Observer {
    return this._register(`away:${person}`, observable, (value) =>
      value === null ? null : { kind: 'away', person, state: onOff(value) },
    );
  }

  /** a door's state for the tracker from a sensor: true open, false closed, null unknown (not sent) */
  registerDoor(
    door: string,
    observable: AnyReadOnlyObservable<boolean | null>,
  ): Observer {
    return this._register(`door:${door}`, observable, (value) =>
      value === null
        ? null
        : { door, kind: 'door', state: value ? 'open' : 'closed' },
    );
  }

  /** a room's light for the tracker, all its lamps together: true any of them is on, false none is, null unknown (sent, too) */
  registerLight(
    room: string,
    observable: AnyReadOnlyObservable<boolean | null>,
  ): RegisteredLight {
    let cause: { id: string; until: number } | null = null;
    /** the state it was last known to be in, and what for */
    let correlationId: string | null = null;
    let known: boolean | null = null;
    const observer = this._register(`light:${room}`, observable, (value) => {
      if (value !== null && value !== known) {
        correlationId = cause && Date.now() < cause.until ? cause.id : null;
        cause = null;
        known = value;
      }
      return {
        ...(value !== null && correlationId !== null && { correlationId }),
        kind: 'light',
        room,
        state: value === null ? 'unknown' : onOff(value),
      };
    });
    return {
      because: (id) => {
        cause = id === null ? null : { id, until: Date.now() + BECAUSE_MS };
      },
      remove: () => observer.remove(),
    };
  }

  /** a motion sensor for the tracker: `room`, or a sub-area `<room>:<area>`; true motion, false none, null unknown */
  registerMotion(
    room: string,
    observable: AnyReadOnlyObservable<boolean | null>,
  ): Observer {
    return this._register(`motion:${room}`, observable, (value) =>
      value === null ? null : { kind: 'motion', room, state: onOff(value) },
    );
  }

  /** how many degrees the sun is above the horizon (below: negative), null unknown (sent, too) */
  registerSun(observable: AnyReadOnlyObservable<number | null>): Observer {
    return this._register('sun', observable, (elevation) => ({
      elevation,
      kind: 'sun',
    }));
  }

  /**
   * privacy mode for a camera, or for all of them (`camera` left out): the tracker stops watching, and cameras that can be
   * moved look away. `forMs`: ends by itself after that time. Returns false if not connected (nothing sent)
   */
  setPrivacy(on: boolean, camera?: string, forMs?: number): boolean {
    return this._send({
      ...(camera !== undefined && { camera }),
      ...(forMs !== undefined && { seconds: forMs / 1000 }),
      on,
      type: 'privacy',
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
