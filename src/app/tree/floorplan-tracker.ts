/* eslint-disable @typescript-eslint/explicit-module-boundary-types */
import { getter } from '../../lib/tree/elements/getter.js';
import { ValueType } from '../../lib/tree/main.js';
import { InitFunction } from '../../lib/tree/operations/init.js';
import { connect } from '../environment.js';
import { floorplanTracker as floorplanTracker_ } from '../floorplan-tracker.js';
import { sonninstraße16 } from './system.js';

const $init: InitFunction = async () => {
  if (!connect) return;

  const sunElevation = sonninstraße16.sunElevation.main.state;
  floorplanTracker_.registerSun(sunElevation);

  floorplanTracker_.start();
};

export const trackedCamera = (name: string) => {
  const cameraState = floorplanTracker_.observeCamera(name);

  return {
    $: 'trackedCamera' as const,
    connected: getter(ValueType.BOOLEAN, cameraState.connected),
    drift: getter(ValueType.STRING, cameraState.drift),
    fps: getter(ValueType.NUMBER, cameraState.fps, 'fps'),
    lagS: getter(ValueType.NUMBER, cameraState.lagS, 's'),
    people: getter(ValueType.NUMBER, cameraState.people),
    privacy: getter(ValueType.BOOLEAN, cameraState.privacy),
    privacyUntil: getter(ValueType.NUMBER, cameraState.privacyUntil, 'date'),
  } as const;
};

export const trackedDevice = (device: string, part: string) => {
  const deviceState = floorplanTracker_.observeDevice(device, part);

  return {
    $: 'trackedDevice' as const,
    occluded: getter(ValueType.BOOLEAN, deviceState.occluded),
    raw: getter(ValueType.STRING, deviceState.raw),
    since: getter(ValueType.NUMBER, deviceState.since, 'date'),
    state: getter(ValueType.STRING, deviceState.state),
  } as const;
};

export const trackedDoor = (name: string) => {
  const doorState = floorplanTracker_.observeDoor(name);

  return {
    $: 'trackedDoor' as const,
    lastPassedBy: getter(ValueType.RAW, doorState.lastPassedBy),
    occluded: getter(ValueType.BOOLEAN, doorState.occluded),
    raw: getter(ValueType.BOOLEAN, doorState.raw),
    since: getter(ValueType.NUMBER, doorState.since, 'date'),
    state: getter(ValueType.BOOLEAN, doorState.state),
  } as const;
};

const trackedPerson = (name: string) => {
  const personState = floorplanTracker_.observePerson(name);

  return {
    $: 'trackedPerson' as const,
    activity: getter(ValueType.STRING, personState.activity),
    aliases: getter(ValueType.RAW, personState.aliases),
    areas: getter(ValueType.RAW, personState.areas),
    awaySince: getter(ValueType.NUMBER, personState.awaySince, 'date'),
    cameras: getter(ValueType.RAW, personState.cameras),
    confidence: getter(ValueType.NUMBER, personState.confidence),
    headingDeg: getter(ValueType.NUMBER, personState.headingDeg),
    headingRoom: getter(ValueType.STRING, personState.headingRoom),
    headingRoomP: getter(ValueType.NUMBER, personState.headingRoomP),
    heightLearnedM: getter(ValueType.NUMBER, personState.heightLearnedM, 'm'),
    heightM: getter(ValueType.NUMBER, personState.heightM, 'm'),
    home: getter(ValueType.BOOLEAN, personState.home),
    key: getter(ValueType.STRING, personState.key),
    kind: getter(ValueType.STRING, personState.kind),
    lastSeen: getter(ValueType.NUMBER, personState.lastSeen, 'date'),
    moving: getter(ValueType.BOOLEAN, personState.moving),
    name: getter(ValueType.STRING, personState.name),
    others: getter(ValueType.RAW, personState.others),
    position: getter(ValueType.RAW, personState.position),
    recognizedBy: getter(ValueType.RAW, personState.recognizedBy),
    room: getter(ValueType.STRING, personState.room),
    seen: getter(ValueType.BOOLEAN, personState.seen),
    since: getter(ValueType.NUMBER, personState.since, 'date'),
    speedMps: getter(ValueType.NUMBER, personState.speedMps, 'm/s'),
    typicalSpeedMps: getter(
      ValueType.NUMBER,
      personState.typicalSpeedMps,
      'm/s',
    ),
    uuid: getter(ValueType.STRING, personState.uuid),
  } as const;
};

export const trackedRoom = (name: string) => {
  const roomState = floorplanTracker_.observeRoom(name);

  return {
    $: 'trackedRoom' as const,
    areas: getter(ValueType.RAW, roomState.areas),
    confidence: getter(ValueType.NUMBER, roomState.confidence),
    devices: getter(ValueType.RAW, roomState.devices),
    doorsOpen: getter(ValueType.RAW, roomState.doorsOpen),
    guests: getter(ValueType.NUMBER, roomState.guests),
    lastEntry: getter(ValueType.RAW, roomState.lastEntry),
    lastExit: getter(ValueType.RAW, roomState.lastExit),
    members: getter(ValueType.NUMBER, roomState.members),
    motion: getter(ValueType.RAW, roomState.motion),
    occupancyCorrelationId: getter(
      ValueType.STRING,
      roomState.occupancyCorrelationId,
    ),
    occupied: getter(ValueType.BOOLEAN, roomState.occupied),
    people: getter(ValueType.RAW, roomState.people),
    seen: getter(ValueType.NUMBER, roomState.seen),
    since: getter(ValueType.NUMBER, roomState.since, 'date'),
    unknown: getter(ValueType.NUMBER, roomState.unknown),
  } as const;
};

export const trackedSubarea = (room: string, area: string) => {
  const subareaState = floorplanTracker_.observeSubarea(room, area);

  return {
    $: 'trackedSubarea' as const,
    confidence: getter(ValueType.NUMBER, subareaState.confidence),
    motion: getter(ValueType.RAW, subareaState.motion),
    occupancyCorrelationId: getter(
      ValueType.STRING,
      subareaState.occupancyCorrelationId,
    ),
    occupied: getter(ValueType.BOOLEAN, subareaState.occupied),
    people: getter(ValueType.RAW, subareaState.people),
    since: getter(ValueType.NUMBER, subareaState.since, 'date'),
  } as const;
};

const homeState = floorplanTracker_.observeHome();

export const floorplanTracker = {
  $: 'floorplanTracker' as const,
  $exclude: true as const,
  $init,
  cameras: {
    camera2: trackedCamera('camera2'),
    camera3: trackedCamera('camera3'),
    camera4: trackedCamera('camera4'),
    hallway: trackedCamera('hallway'),
  },
  connected: getter(ValueType.BOOLEAN, floorplanTracker_.connected),
  home: {
    anyone: getter(ValueType.BOOLEAN, homeState.anyone),
    guests: getter(ValueType.RAW, homeState.guests),
    lastArrival: getter(ValueType.RAW, homeState.lastArrival),
    lastDeparture: getter(ValueType.RAW, homeState.lastDeparture),
    members: getter(ValueType.RAW, homeState.members),
    occupancyCorrelationId: getter(
      ValueType.STRING,
      homeState.occupancyCorrelationId,
    ),
    unknown: getter(ValueType.NUMBER, homeState.unknown),
  },
  people: {
    main: getter(ValueType.RAW, floorplanTracker_.observePeople()),
    mrpelz: trackedPerson('mrpelz'),
    tsia: trackedPerson('tsia'),
  },
  state: floorplanTracker_,
} as const;
