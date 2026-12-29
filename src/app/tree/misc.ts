/* eslint-disable @typescript-eslint/explicit-module-boundary-types */

import { Observable, ReadOnlyObservable } from '@mrpelz/observable';
import { z } from 'zod';

import { Metrics } from '../../lib/metrics.js';
import { Schedule } from '../../lib/schedule.js';
import { getter } from '../../lib/tree/elements/getter.js';
import { Level, ValueType } from '../../lib/tree/main.js';
import { InitFunction } from '../../lib/tree/operations/init.js';
import { metrics } from '../metrics.js';
import { persistence } from '../persistence.js';
import {
  isAstronomicalTwilight as isAstronomicalTwilightUtil,
  isCivilTwilight as isCivilTwilightUtil,
  isDay as isDayUtil,
  isNauticalTwilight as isNauticalTwilightUtil,
  isNight as isNightUtil,
  sunPosition,
} from '../util.js';

const getValues = () => {
  const { altitude: elevation, azimuth } = sunPosition();

  return {
    azimuth,
    elevation,
    isAstronomicalTwilight: isAstronomicalTwilightUtil(elevation),
    isCivilTwilight: isCivilTwilightUtil(elevation),
    isDay: isDayUtil(elevation),
    isNauticalTwilight: isNauticalTwilightUtil(elevation),
    isNight: isNightUtil(elevation),
  };
};

export const sunElevation = (schedule: Schedule) => {
  const $ = 'sunElevation' as const;

  const initialValues = getValues();

  const azimuth = new Observable(initialValues.azimuth);
  const readOnlyAzimuth = new ReadOnlyObservable(azimuth);

  const elevation = new Observable(initialValues.elevation);
  const readOnlyElevation = new ReadOnlyObservable(elevation);

  const isAstronomicalTwilight = new Observable(
    initialValues.isAstronomicalTwilight,
  );
  const readOnlyIsAstronomicalTwilight = new ReadOnlyObservable(
    isAstronomicalTwilight,
  );

  const isCivilTwilight = new Observable(initialValues.isCivilTwilight);
  const readOnlyIsCivilTwilight = new ReadOnlyObservable(isCivilTwilight);

  const isDay = new Observable(initialValues.isDay);
  const readOnlyIsDay = new ReadOnlyObservable(isDay);

  const isNauticalTwilight = new Observable(initialValues.isNauticalTwilight);
  const readOnlyIsNauticalTwilight = new ReadOnlyObservable(isNauticalTwilight);

  const isNight = new Observable(initialValues.isNight);
  const readOnlyIsNight = new ReadOnlyObservable(isNight);

  schedule.addTask(() => {
    const values = getValues();

    azimuth.set(values.azimuth);
    elevation.set(values.elevation);

    isAstronomicalTwilight.set(values.isAstronomicalTwilight);
    isCivilTwilight.set(values.isCivilTwilight);
    isDay.set(values.isDay);
    isNauticalTwilight.set(values.isNauticalTwilight);
    isNight.set(values.isNight);
  });

  const $init: InitFunction = (self, introspection) => {
    const { mainReference } = introspection.getObject(self) ?? {};
    if (!mainReference) return;

    persistence.observe(mainReference.pathString, elevation, z.number());
    persistence.observe(
      `${mainReference.pathString}.azimuth`,
      azimuth,
      z.number(),
    );

    const labels = Metrics.hierarchyLabels(introspection, self);
    if (!labels) return;

    metrics.addMetric(
      'sunAzimuth',
      readOnlyAzimuth,
      {
        unit: 'degrees',
        ...labels,
      },
      'sun azimuth angle in degrees',
    );

    metrics.addMetric(
      $,
      readOnlyElevation,
      {
        unit: 'degrees',
        ...labels,
      },
      'sun elevation angle in degrees',
    );

    metrics.addMetric(
      `${$}_isAstronomicalTwilight`,
      readOnlyIsAstronomicalTwilight,
      labels,
    );
    metrics.addMetric(`${$}_isCivilTwilight`, readOnlyIsCivilTwilight, labels);
    metrics.addMetric(`${$}_isDay`, readOnlyIsDay, labels);
    metrics.addMetric(
      `${$}_isNauticalTwilight`,
      readOnlyIsNauticalTwilight,
      labels,
    );
    metrics.addMetric(`${$}_isNight`, readOnlyIsNight, labels);
  };

  return {
    sunElevation: {
      $,
      $exclude: false as const,
      $init,
      azimuth: getter(ValueType.NUMBER, readOnlyAzimuth, 'degrees'),
      isAstronomicalTwilight: getter(
        ValueType.BOOLEAN,
        readOnlyIsAstronomicalTwilight,
      ),
      isCivilTwilight: getter(ValueType.BOOLEAN, readOnlyIsCivilTwilight),
      isDay: getter(ValueType.BOOLEAN, readOnlyIsDay),
      isNauticalTwilight: getter(ValueType.BOOLEAN, readOnlyIsNauticalTwilight),
      isNight: getter(ValueType.BOOLEAN, readOnlyIsNight),
      level: Level.PROPERTY as const,
      main: getter(ValueType.NUMBER, readOnlyElevation, 'degrees'),
    },
  };
};
