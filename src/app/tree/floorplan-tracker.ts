/* eslint-disable @typescript-eslint/explicit-module-boundary-types */
import { getter } from '../../lib/tree/elements/getter.js';
import { ValueType } from '../../lib/tree/main.js';
import { InitFunction } from '../../lib/tree/operations/init.js';
import { connect } from '../environment.js';
import { floorplanTracker as floorplanTracker_ } from '../floorplan-tracker.js';

const $init: InitFunction = async () => {
  if (!connect) return;

  floorplanTracker_.start();
};

const trackedPerson = (name: string) => {
  const personState = floorplanTracker_.observePerson(name);

  return {
    confidence: getter(ValueType.NUMBER, personState.confidence),
    moving: getter(ValueType.BOOLEAN, personState.moving),
    room: getter(ValueType.STRING, personState.room),
    since: getter(ValueType.NUMBER, personState.since, 'date'),
  } as const;
};

export const trackedRoom = (name: string) => {
  const roomState = floorplanTracker_.observeRoom(name);

  return {
    occupied: getter(ValueType.BOOLEAN, roomState.occupied),
    people: getter(ValueType.RAW, roomState.people),
    seen: getter(ValueType.NUMBER, roomState.seen),
  } as const;
};

export const floorplanTracker = {
  $: 'floorplanTracker' as const,
  $init,
  connected: getter(ValueType.BOOLEAN, floorplanTracker_.connected),
  people: {
    mrpelz: trackedPerson('mrpelz'),
    tsia: trackedPerson('tsia'),
  },
  state: floorplanTracker_,
} as const;
