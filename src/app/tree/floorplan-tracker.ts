/* eslint-disable @typescript-eslint/explicit-module-boundary-types */
import { ReadOnlyProxyObservable } from '@mrpelz/observable';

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
    confidence: getter(
      ValueType.NUMBER,
      new ReadOnlyProxyObservable(
        personState,
        (state) => state?.confidence ?? null,
      ),
    ),
    moving: getter(
      ValueType.BOOLEAN,
      new ReadOnlyProxyObservable(
        personState,
        (state) => state?.moving ?? null,
      ),
    ),
    room: getter(
      ValueType.STRING,
      new ReadOnlyProxyObservable(personState, (state) => state?.room ?? null),
    ),
    since: getter(
      ValueType.NUMBER,
      new ReadOnlyProxyObservable(
        personState,
        (state) => state?.since.getTime() ?? null,
      ),
      'date',
    ),
  } as const;
};

export const trackedRoom = (name: string) => {
  const roomState = floorplanTracker_.observeRoom(name);

  return {
    occupied: getter(
      ValueType.BOOLEAN,
      new ReadOnlyProxyObservable(
        roomState,
        (state) => state?.occupied ?? null,
      ),
    ),
    people: getter(
      ValueType.RAW,
      new ReadOnlyProxyObservable(roomState, (state) => state?.people ?? null),
    ),
    seen: getter(
      ValueType.NUMBER,
      new ReadOnlyProxyObservable(roomState, (state) => state?.seen ?? null),
    ),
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
