/* eslint-disable @typescript-eslint/explicit-module-boundary-types */

import { round } from '@mrpelz/misc-utils/number';
import { epochs } from '@mrpelz/modifiable-date';
import {
  AnyObservable,
  Observable,
  ReadOnlyObservable,
  ReadOnlyProxyObservable,
} from '@mrpelz/observable';
import {
  AnyNullState,
  BooleanGroupStrategy,
  BooleanState,
  BooleanStateGroup,
  NullState,
  ReadOnlyNullState,
} from '@mrpelz/observable/state';
import { Timer } from '@mrpelz/observable/timer';

import { byteLengthAddress } from '../../device/ev1527.js';
import { Device } from '../../device/main.js';
import { Button as ButtonEvent } from '../../events/button.js';
import { ESPNow } from '../../events/esp-now.js';
import { HmmdMotion } from '../../events/hmmd-motion.js';
import { Input } from '../../events/input.js';
import { Rf433 } from '../../events/rf433.js';
import { VCC } from '../../events/vcc.js';
import { Button } from '../../items/button.js';
import { MultiValueEvent, SingleValueEvent } from '../../items/event.js';
import {
  ExternalState,
  ExternalStateScheduled,
} from '../../items/external-state.js';
import {
  MeasurementInputGetter,
  MultiValueSensor,
  SingleValueSensor,
} from '../../items/sensor.js';
import { ScheduleEpochPair } from '../../schedule.js';
import { Async } from '../../services/async.js';
import { Bme280 } from '../../services/bme280.js';
import { Ccs811, Ccs811Request } from '../../services/ccs811.js';
import { Hello } from '../../services/hello.js';
import { Mcp9808 } from '../../services/mcp9808.js';
import { Mhz19 } from '../../services/mhz19.js';
import { Sds011 } from '../../services/sds011.js';
import { Sgp30, Sgp30Request } from '../../services/sgp30.js';
import { Tsl2561 } from '../../services/tsl2561.js';
import { Veml6070 } from '../../services/veml6070.js';
import {
  RollingLinearRegression,
  RollingMean,
  RollingMedian,
  Timeseries,
  TimeseriesLimitType,
} from '../../time-series.js';
import { Context } from '../context.js';
import { ev1527MotionSensor } from '../devices/ev1527-motion-sensor.js';
import { ev1527WindowSensor } from '../devices/ev1527-window-sensor.js';
import { getter, TGetter } from '../elements/getter.js';
import { setter } from '../elements/setter.js';
import { trigger } from '../elements/trigger.js';
import { Level, TValueType, ValueType } from '../main.js';
import { InitFunction } from '../operations/init.js';
import { timer as timer_ } from './logic.js';

export type Timings = Record<string, ScheduleEpochPair | undefined> & {
  default: ScheduleEpochPair;
};

export type TLastChange = {
  $: 'lastChange';
  $init: InitFunction;
  level: Level.PROPERTY;
  main: TGetter<ValueType.NUMBER, 'date'>;
  state: ReadOnlyObservable<number | null>;
};

export const lastChange = <T>(
  _: Context,
  state: AnyObservable<T>,
): TLastChange => {
  const $ = 'lastChange' as const;

  const changed_ = new Observable<number | null>(null);
  const changed = new ReadOnlyObservable(changed_);

  const $init: InitFunction = () => {
    state.observe((value) => {
      if (value === null) return;

      changed_.set(Date.now());
    });
  };

  return {
    $,
    $init,
    level: Level.PROPERTY as const,
    main: getter(ValueType.NUMBER, changed, 'date'),
    state: changed,
  };
};

export type TLastSeen = {
  $: 'lastSeen';
  $init: InitFunction;
  level: Level.PROPERTY;
  main: TGetter<ValueType.NUMBER, 'date'>;
  state: ReadOnlyObservable<number | null>;
};

export const lastSeen = <T>(
  _: Context,
  state: AnyObservable<T> | AnyNullState<T>,
): TLastSeen => {
  const $ = 'lastSeen' as const;

  const seen_ = new Observable<number | null>(null);
  const seen = new ReadOnlyObservable(seen_);

  const $init: InitFunction = () => {
    state.observe((value) => {
      if (state instanceof ReadOnlyObservable && value === null) return;

      seen_.set(Date.now());
    }, true);
  };

  return {
    $,
    $init,
    level: Level.PROPERTY as const,
    main: getter(ValueType.NUMBER, seen, 'date'),
    state: seen,
  };
};

export type TMetricStaleness = {
  $: 'metricStaleness';
  $init: InitFunction;
  lastChange: TLastChange;
  lastSeen: TLastSeen;
  level: Level.PROPERTY;
  main: TGetter<ValueType.BOOLEAN>;
  state: ReadOnlyObservable<boolean>;
};

export const metricStaleness = <T>(
  context: Context,
  state: ReadOnlyObservable<T | null>,
  timeout: number,
): TMetricStaleness => {
  const $ = 'metricStaleness' as const;

  const stale_ = new BooleanState(true);
  const stale = new ReadOnlyObservable(stale_);

  const $init: InitFunction = () => {
    const timer = new Timer(timeout + epochs.second * 10);
    timer.observe((_value, _observer, _changed, origin) => {
      stale_.set(true, origin);
    });

    state.observe((value) => {
      stale_.set(value === null);
      timer.start();
    }, true);
  };

  return {
    $,
    $init,
    lastChange: lastChange(context, state),
    lastSeen: lastSeen(context, state),
    level: Level.PROPERTY as const,
    main: getter(ValueType.BOOLEAN, stale),
    state: stale,
  };
};

export type TTimeSeries<U extends string | undefined> = {
  $: 'timeSeries';
  linearRegression:
    | {
        change: TGetter<ValueType.NUMBER, U>;
        correlation: TGetter<ValueType.NUMBER>;
        intercept: TGetter<ValueType.NUMBER>;
        main: TGetter<ValueType.RAW>;
        rSquared: TGetter<ValueType.NUMBER>;
        slope: TGetter<ValueType.NUMBER>;
        state: RollingLinearRegression;
      }
    | undefined;
  main: TGetter<ValueType.RAW>;
  mean: {
    main: TGetter<ValueType.NUMBER, U>;
    state: RollingMean;
  };
  median: {
    main: TGetter<ValueType.NUMBER, U>;
    state: RollingMedian;
  };
  state: Timeseries<number>;
};

export const timeSeries = <U extends string | undefined>(
  observable: AnyObservable<number | null>,
  unit: U,
  predictionStep = 0,
  window = epochs.hour,
): TTimeSeries<U> => {
  const $ = 'timeSeries' as const;

  // also record unchanged readings, otherwise trend, mean and median would only
  // reflect changes and never settle once a sensor reports a constant value
  const timeSeries_ = new Timeseries(
    observable,
    {
      ms: window,
      type: TimeseriesLimitType.TIME,
    },
    true,
  );

  const rollingLinearRegression = predictionStep
    ? new RollingLinearRegression(
        timeSeries_,
        Math.round(window / predictionStep),
        predictionStep,
      )
    : undefined;
  const rollingMean = new RollingMean(timeSeries_);
  const rollingMedian = new RollingMedian(timeSeries_);

  return {
    $,
    linearRegression: rollingLinearRegression
      ? {
          change: getter(
            ValueType.NUMBER,
            new ReadOnlyProxyObservable(rollingLinearRegression, (value) =>
              value ? round(value.change, 4) : null,
            ),
            unit,
          ),
          correlation: getter(
            ValueType.NUMBER,
            new ReadOnlyProxyObservable(
              rollingLinearRegression,
              (value) => value?.correlation ?? null,
            ),
          ),
          intercept: getter(
            ValueType.NUMBER,
            new ReadOnlyProxyObservable(
              rollingLinearRegression,
              (value) => value?.intercept ?? null,
            ),
          ),
          main: getter(
            ValueType.RAW,
            new ReadOnlyProxyObservable(rollingLinearRegression, (value) =>
              value
                ? Object.fromEntries(
                    value.prediction
                      .entries()
                      .map(
                        ([key, value_]) =>
                          [key.getTime(), round(value_, 4)] as const,
                      ),
                  )
                : null,
            ),
          ),
          rSquared: getter(
            ValueType.NUMBER,
            new ReadOnlyProxyObservable(
              rollingLinearRegression,
              (value) => value?.rSquared ?? null,
            ),
          ),
          slope: getter(
            ValueType.NUMBER,
            new ReadOnlyProxyObservable(
              rollingLinearRegression,
              (value) => value?.slope ?? null,
            ),
          ),
          state: rollingLinearRegression,
        }
      : undefined,
    main: getter(
      ValueType.RAW,
      new ReadOnlyProxyObservable(timeSeries_.history, (value) =>
        Object.fromEntries(
          value
            .entries()
            .map(([key, value_]) => [key.getTime(), round(value_, 4)] as const),
        ),
      ),
    ),
    mean: {
      main: getter(
        ValueType.NUMBER,
        new ReadOnlyProxyObservable(rollingMean, (value) =>
          typeof value === 'number' && !Number.isNaN(value)
            ? round(value, 4)
            : null,
        ),
        unit,
      ),
      state: rollingMean,
    },
    median: {
      main: getter(
        ValueType.NUMBER,
        new ReadOnlyProxyObservable(rollingMedian, (value) =>
          typeof value === 'number' && !Number.isNaN(value)
            ? round(value, 4)
            : null,
        ),
        unit,
      ),
      state: rollingMedian,
    },
    state: timeSeries_,
  };
};

export const async = (
  context: Context,
  device: Device,
  [schedule, epoch]: ScheduleEpochPair,
) => {
  const { state } = new SingleValueSensor(
    device.addService(new Async()),
    schedule,
  );

  return {
    $: 'async' as const,
    level: Level.PROPERTY as const,
    main: getter(ValueType.RAW, state),
    metricStaleness: metricStaleness(context, state, epoch),
    state,
  };
};

export const bme280 = (
  context: Context,
  device: Device,
  [schedule, epoch]: ScheduleEpochPair,
) => {
  const $ = 'bme280' as const;

  const metrics = ['humidity', 'pressure', 'temperature'] as const;

  const { state } = new MultiValueSensor(
    device.addService(new Bme280()),
    metrics,
    schedule,
  );

  return {
    $,
    humidity: {
      $: 'humidity' as const,
      level: Level.PROPERTY as const,
      main: getter(ValueType.NUMBER, state.humidity, 'percent-rh'),
      metricStaleness: metricStaleness(context, state.humidity, epoch),
      state: state.humidity,
      timeSeries: timeSeries(state.humidity, 'percent-rh', epoch),
    },
    pressure: {
      $: 'pressure' as const,
      level: Level.PROPERTY as const,
      main: getter(ValueType.NUMBER, state.pressure, 'pa'),
      metricStaleness: metricStaleness(context, state.pressure, epoch),
      state: state.pressure,
      timeSeries: timeSeries(state.pressure, 'pa', epoch),
    },
    temperature: {
      $: 'temperature' as const,
      level: Level.PROPERTY as const,
      main: getter(ValueType.NUMBER, state.temperature, 'deg-c'),
      metricStaleness: metricStaleness(context, state.temperature, epoch),
      state: state.temperature,
      timeSeries: timeSeries(state.temperature, 'deg-c', epoch),
    },
  };
};

export const ccs811 = (
  context: Context,
  device: Device,
  [schedule, epoch]: ScheduleEpochPair,
  measurementInputGetter: MeasurementInputGetter<Ccs811Request>,
) => {
  const $ = 'ccs811' as const;

  const metrics = ['eco2', 'temperature', 'tvoc'] as const;

  const { state } = new MultiValueSensor(
    device.addService(new Ccs811()),
    metrics,
    schedule,
    measurementInputGetter,
  );

  return {
    $,
    tvoc: {
      $: 'tvoc' as const,
      level: Level.PROPERTY as const,
      main: getter(ValueType.NUMBER, state.tvoc, 'ppb'),
      state: state.tvoc,
      timeSeries: timeSeries(state.tvoc, 'ppb', epoch),
      // eslint-disable-next-line sort-keys
      eco2: {
        level: Level.PROPERTY as const,
        main: getter(ValueType.NUMBER, state.eco2, 'ppm'),
        metricStaleness: metricStaleness(context, state.eco2, epoch),
        state: state.eco2,
        timeSeries: timeSeries(state.eco2, 'ppm', epoch),
      },
      metricStaleness: metricStaleness(context, state.tvoc, epoch),
      temperature: {
        level: Level.PROPERTY as const,
        main: getter(ValueType.NUMBER, state.temperature, 'deg-c'),
        metricStaleness: metricStaleness(context, state.temperature, epoch),
        state: state.temperature,
        timeSeries: timeSeries(state.temperature, 'deg-c', epoch),
      },
    },
  };
};

export type TButton = {
  $: 'button';
  lastSeen: TLastSeen;
  level: Level.PROPERTY;
  state: Button;
};

export const button = (
  context: Context,
  device: Device,
  index = 0,
): TButton => {
  const buttonEvent = device.addEvent(new ButtonEvent(index));

  return {
    $: 'button' as const,
    lastSeen: lastSeen(context, buttonEvent.observable),
    level: Level.PROPERTY as const,
    state: new Button(buttonEvent),
  };
};

export type TButtonPrimitive = {
  $: 'buttonPrimitive';
  lastSeen: TLastSeen;
  level: Level.PROPERTY;
  state: ReadOnlyNullState<unknown>;
};

export const buttonPrimitive = (
  context: Context,
  state: ReadOnlyNullState<unknown>,
): TButtonPrimitive => ({
  $: 'buttonPrimitive' as const,
  lastSeen: lastSeen(context, state),
  level: Level.PROPERTY as const,
  state,
});

export const door = <T extends string | undefined>(
  _: Context,
  sensor: ReturnType<typeof ev1527WindowSensor>,
  topic: T,
) => {
  const $ = 'door' as const;

  const { open } = sensor;

  return {
    $,
    level: Level.PROPERTY as const,
    open,
    topic,
  };
};

export const externalState = <
  V extends ValueType,
  I extends string,
  T extends string,
>(
  context: Context,
  valueType: V,
  identifier: I,
  topic: T,
) => {
  const state = new ExternalState<TValueType[V]>();

  return {
    $: identifier,
    lastChange: lastChange(context, state.actualState),
    lastSeen: lastSeen(context, state.actualState),
    level: Level.PROPERTY as const,
    main: getter(valueType, state.actualState),
    state,
    topic,
  };
};

export const externalStateScheduled = <
  V extends ValueType,
  I extends string,
  T extends string,
>(
  context: Context,
  valueType: V,
  state: ExternalStateScheduled<TValueType[V]>,
  identifier: I,
  topic: T,
) => ({
  $: identifier,
  lastChange: lastChange(context, state.actualState),
  lastSeen: lastSeen(context, state.actualState),
  level: Level.PROPERTY as const,
  main: getter(valueType, state.actualState),
  state,
  topic,
});

export type THello = {
  $: 'hello';
  fields: {
    boardName: TGetter<ValueType.STRING>;
    chipId: TGetter<ValueType.STRING>;
    dieTemp: TGetter<ValueType.NUMBER, 'deg-c'>;
    ethMacAddress: TGetter<ValueType.STRING>;
    flashId: TGetter<ValueType.STRING>;
    gitRevision: TGetter<ValueType.STRING>;
    hardwareName: TGetter<ValueType.STRING>;
    nodeName: TGetter<ValueType.STRING>;
    pioEnvironment: TGetter<ValueType.STRING>;
    pioFramework: TGetter<ValueType.STRING>;
    pioPlatform: TGetter<ValueType.STRING>;
    wifiBssid: TGetter<ValueType.STRING>;
    wifiChannel: TGetter<ValueType.NUMBER>;
    wifiMacAddress: TGetter<ValueType.STRING>;
    wifiPhyMode: TGetter<ValueType.NUMBER>;
    wifiRssi: TGetter<ValueType.NUMBER>;
    wifiSsid: TGetter<ValueType.STRING>;
  };
  level: Level.PROPERTY;
  main: TGetter<ValueType.STRING>;
  metricStaleness: TMetricStaleness;
  state: ReadOnlyObservable<string | null>;
};

export const hello = (
  context: Context,
  device: Device,
  [schedule, epoch]: ScheduleEpochPair,
): THello => {
  const $ = 'hello' as const;

  const { state } = new SingleValueSensor(
    device.addService(new Hello()),
    schedule,
  );

  /* eslint-disable sort-keys */
  const fields = {
    nodeName: getter(
      ValueType.STRING,
      new ReadOnlyProxyObservable(
        state,
        (value) => value?.split(',').at(1) ?? null,
      ),
    ),
    boardName: getter(
      ValueType.STRING,
      new ReadOnlyProxyObservable(
        state,
        (value) => value?.split(',').at(2) ?? null,
      ),
    ),
    hardwareName: getter(
      ValueType.STRING,
      new ReadOnlyProxyObservable(
        state,
        (value) => value?.split(',').at(3) ?? null,
      ),
    ),
    gitRevision: getter(
      ValueType.STRING,
      new ReadOnlyProxyObservable(
        state,
        (value) => value?.split(',').at(4) ?? null,
      ),
    ),
    pioEnvironment: getter(
      ValueType.STRING,
      new ReadOnlyProxyObservable(
        state,
        (value) => value?.split(',').at(5) ?? null,
      ),
    ),
    pioPlatform: getter(
      ValueType.STRING,
      new ReadOnlyProxyObservable(
        state,
        (value) => value?.split(',').at(6) ?? null,
      ),
    ),
    pioFramework: getter(
      ValueType.STRING,
      new ReadOnlyProxyObservable(
        state,
        (value) => value?.split(',').at(7) ?? null,
      ),
    ),
    chipId: getter(
      ValueType.STRING,
      new ReadOnlyProxyObservable(
        state,
        (value) => value?.split(',').at(8) ?? null,
      ),
    ),
    flashId: getter(
      ValueType.STRING,
      new ReadOnlyProxyObservable(
        state,
        (value) => value?.split(',').at(9) ?? null,
      ),
    ),
    ethMacAddress: getter(
      ValueType.STRING,
      new ReadOnlyProxyObservable(
        state,
        (value) => value?.split(',').at(10) ?? null,
      ),
    ),
    wifiMacAddress: getter(
      ValueType.STRING,
      new ReadOnlyProxyObservable(
        state,
        (value) => value?.split(',').at(11) ?? null,
      ),
    ),
    wifiBssid: getter(
      ValueType.STRING,
      new ReadOnlyProxyObservable(
        state,
        (value) => value?.split(',').at(12) ?? null,
      ),
    ),
    wifiChannel: getter(
      ValueType.NUMBER,
      new ReadOnlyProxyObservable(state, (value) => {
        const part = value?.split(',').at(13);
        return part ? Number.parseInt(part, 10) : null;
      }),
    ),
    wifiRssi: getter(
      ValueType.NUMBER,
      new ReadOnlyProxyObservable(state, (value) => {
        const part = value?.split(',').at(14);
        return part ? Number.parseFloat(part) : null;
      }),
    ),
    wifiPhyMode: getter(
      ValueType.NUMBER,
      new ReadOnlyProxyObservable(state, (value) => {
        const part = value?.split(',').at(15);
        return part ? Number.parseInt(part, 10) : null;
      }),
    ),
    wifiSsid: getter(
      ValueType.STRING,
      new ReadOnlyProxyObservable(
        state,
        (value) => value?.split(',').at(16) ?? null,
      ),
    ),
    dieTemp: getter(
      ValueType.NUMBER,
      new ReadOnlyProxyObservable(state, (value) => {
        const part = value?.split(',').at(17);
        return part ? Number.parseFloat(part) : null;
      }),
      'deg-c' as const,
    ),
  };
  /* eslint-enable sort-keys */

  return {
    $,
    fields,
    level: Level.PROPERTY as const,
    main: getter(ValueType.STRING, state),
    metricStaleness: metricStaleness(context, state, epoch),
    state,
  };
};

export const input = <T extends string | undefined>(
  context: Context,
  device: Device,
  index: number,
  topic: T,
) => {
  const $ = 'input' as const;

  const { state } = new SingleValueEvent(device.addEvent(new Input(index)));

  return {
    $,
    lastChange: lastChange(context, state),
    lastSeen: lastSeen(context, state),
    level: Level.PROPERTY as const,
    main: getter(ValueType.BOOLEAN, state),
    state,
    topic,
  };
};

export const inputGrouping = <T extends string | undefined>(
  context: Context,
  inputs: (
    | ReturnType<typeof input>
    | ReturnType<typeof motion>
    | ReturnType<typeof motionHMMD>
    | ReturnType<typeof door>
    | ReturnType<typeof window>
  )[],
  topic: T,
) => {
  const $ = 'inputGrouping' as const;

  const inputs_ = Array.from(new Set(inputs));

  const state_ = new BooleanStateGroup(
    BooleanGroupStrategy.IS_TRUE_IF_SOME_TRUE,
    inputs_.map(
      (anInput) =>
        new ReadOnlyProxyObservable(
          (() => {
            switch (anInput.$) {
              case 'door':
              case 'window': {
                return anInput.open.main.state;
              }
              default: {
                return anInput.main.state;
              }
            }
          })(),
          (value) => Boolean(value),
        ),
    ),
  );

  const state = new ReadOnlyObservable(state_);

  return {
    $,
    $noMainReference: true as const,
    inputs: inputs_,
    lastChange: lastChange(context, state),
    lastSeen: lastSeen(context, state),
    level: Level.PROPERTY as const,
    main: getter(ValueType.BOOLEAN, new ReadOnlyObservable(state)),
    state,
    topic,
  };
};

export const mcp9808 = (
  context: Context,
  device: Device,
  [schedule, epoch]: ScheduleEpochPair,
) => {
  const $ = 'mcp9808' as const;

  const { state } = new SingleValueSensor(
    device.addService(new Mcp9808()),
    schedule,
  );

  return {
    $,
    temperature: {
      $: 'temperature' as const,
      level: Level.PROPERTY as const,
      main: getter(ValueType.NUMBER, state, 'deg-c'),
      metricStaleness: metricStaleness(context, state, epoch),
      state,
      timeSeries: timeSeries(state, 'deg-c', epoch),
    },
  };
};

export const mhz19 = (
  context: Context,
  device: Device,
  [schedule, epoch]: ScheduleEpochPair,
) => {
  const $ = 'mhz19' as const;

  const metrics = [
    'abc',
    'accuracy',
    'co2',
    'temperature',
    'transmittance',
  ] as const;

  const { state } = new MultiValueSensor(
    device.addService(new Mhz19()),
    metrics,
    schedule,
  );

  return {
    $,
    co2: {
      $: 'co2' as const,
      level: Level.PROPERTY as const,
      main: getter(ValueType.NUMBER, state.co2, 'ppm'),
      state: state.co2,
      timeSeries: timeSeries(state.co2, 'ppm', epoch),
      // eslint-disable-next-line sort-keys
      abc: {
        main: getter(ValueType.BOOLEAN, state.abc),
        metricStaleness: metricStaleness(context, state.abc, epoch),
        state: state.abc,
      },
      accuracy: {
        main: getter(ValueType.NUMBER, state.accuracy, 'percent'),
        metricStaleness: metricStaleness(context, state.accuracy, epoch),
        state: state.accuracy,
        timeSeries: timeSeries(state.accuracy, 'percent', epoch),
      },
      metricStaleness: metricStaleness(context, state.co2, epoch),
      temperature: {
        main: getter(ValueType.NUMBER, state.temperature, 'deg-c'),
        metricStaleness: metricStaleness(context, state.temperature, epoch),
        state: state.temperature,
        timeSeries: timeSeries(state.temperature, 'deg-c', epoch),
      },
      transmittance: {
        main: getter(ValueType.NUMBER, state.transmittance, 'percent'),
        metricStaleness: metricStaleness(context, state.transmittance, epoch),
        state: state.transmittance,
        timeSeries: timeSeries(state.transmittance, 'percent', epoch),
      },
    },
  };
};

export const motion = <T extends string | undefined>(
  context: Context,
  sensor: ReturnType<typeof ev1527MotionSensor>,
  topic: T,
  cooloffTime = 10_000,
) => {
  const $ = 'motion' as const;

  const { state: emitter } = sensor;

  const state_ = new BooleanState(false);

  const timer = new Timer(cooloffTime);
  emitter.observe((value) => {
    state_.set(value ?? false);
    if (!value) return;

    timer.start();
  });
  timer.observe((_value, _observer, _changed, origin) =>
    state_.set(false, origin),
  );

  const state = new ReadOnlyObservable(state_);

  return {
    $,
    lastChange: lastChange(context, state),
    lastSeen: lastSeen(context, state),
    level: Level.PROPERTY as const,
    main: getter(ValueType.BOOLEAN, state),
    state,
    topic,
  };
};

export const motionHMMDGuarded = (
  context: Context,
  motionHMMD_: ReturnType<typeof motionHMMD>,
  guard:
    | ReturnType<typeof input>
    | ReturnType<typeof inputGrouping>
    | ReturnType<typeof motion>,
  cooloffTime: number,
  triggerAfterCumulativeHMMDTriggersInitial = 0,
) => {
  const $ = 'hmmdMotion' as const;

  const resetTimer = timer_(context, cooloffTime);
  const bypassTimer = timer_(context, cooloffTime);

  const triggerAfterCumulativeHMMDTriggers = new Observable(
    triggerAfterCumulativeHMMDTriggersInitial,
  );
  const state_ = new BooleanState(false);
  const cumulativeHMMDTriggers = new Observable(0);

  motionHMMD_.state.observe((value, _observer, _changed, origin) => {
    resetTimer.state.start();

    if (value) {
      if (triggerAfterCumulativeHMMDTriggers.value) {
        cumulativeHMMDTriggers.set(cumulativeHMMDTriggers.value + 1);
      }

      if (
        bypassTimer.state.isActive.value ||
        (triggerAfterCumulativeHMMDTriggers.value &&
          cumulativeHMMDTriggers.value >=
            triggerAfterCumulativeHMMDTriggers.value)
      ) {
        bypassTimer.state.start();
        state_.set(true, origin);
        cumulativeHMMDTriggers.set(0);
      }

      return;
    }

    state_.set(false, origin);
  }, true);

  guard.state.observe(() => {
    resetTimer.state.start();
    bypassTimer.state.start();
  }, true);

  if (triggerAfterCumulativeHMMDTriggers.value) {
    resetTimer.state.observe(() => {
      cumulativeHMMDTriggers.set(0);
    });
  }

  const state = new ReadOnlyObservable(state_);

  return {
    $,
    bypassTimer,
    cumulativeHMMDTriggers: getter(
      ValueType.NUMBER,
      new ReadOnlyObservable(cumulativeHMMDTriggers),
    ),
    distance: motionHMMD_.distance,
    lastChange: lastChange(context, state),
    lastSeen: lastSeen(context, state),
    level: Level.PROPERTY as const,
    main: getter(ValueType.BOOLEAN, state),
    state,
    timer: resetTimer,
    topic: 'motion' as const,
    triggerAfterCumulativeHMMDTriggers: {
      initialCount: triggerAfterCumulativeHMMDTriggersInitial,
      isChanged: {
        main: getter(
          ValueType.BOOLEAN,
          new ReadOnlyProxyObservable(
            triggerAfterCumulativeHMMDTriggers,
            (value) => value !== triggerAfterCumulativeHMMDTriggersInitial,
          ),
        ),
      },
      main: setter(ValueType.NUMBER, triggerAfterCumulativeHMMDTriggers),
      reset: {
        main: trigger(
          ValueType.NULL,
          new NullState((_value, _changed, origin) =>
            triggerAfterCumulativeHMMDTriggers.set(
              triggerAfterCumulativeHMMDTriggersInitial,
              origin,
            ),
          ),
        ),
      },
    },
  };
};

export const motionHMMD = (context: Context, device: Device, index: number) => {
  const $ = 'hmmdMotion' as const;

  const { state } = new MultiValueEvent(
    device.addEvent(new HmmdMotion(index)),
    ['targetDetected', 'distance'],
  );

  return {
    $,
    distance: {
      lastChange: lastChange(context, state.distance),
      lastSeen: lastSeen(context, state.distance),
      main: getter(ValueType.NUMBER, state.distance),
      state: state.distance,
    },
    lastChange: lastChange(context, state.targetDetected),
    lastSeen: lastSeen(context, state.targetDetected),
    level: Level.PROPERTY as const,
    main: getter(ValueType.BOOLEAN, state.targetDetected),
    state: state.targetDetected,
    topic: 'motion' as const,
  };
};

export const rfReadout = (
  context: Context,
  espNowEvent: ESPNow,
  rf433Event: Rf433,
) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const state_ = new Observable<any>({});
  const state = new ReadOnlyObservable(state_);

  espNowEvent.observable.observe(
    ({ deviceIdentifier, data }, _observer, _changed, origin) => {
      state_.set(
        {
          ...state_.value,
          espNow: {
            data: [...data],
            macAddress: [...deviceIdentifier]
              .map((octet) => octet.toString(16).padStart(2, '0'))
              .join(':'),
          },
        },
        origin,
      );
    },
  );

  rf433Event.observable.observe(
    (
      { data, deviceIdentifier, protocol, value },
      _observer,
      _changed,
      origin,
    ) => {
      state_.set(
        {
          ...state_.value,
          rf433: {
            data: `0b${[...data]
              .toReversed()
              .map((byte) => byte.toString(2).padStart(8, '0'))
              .join('')}`,
            deviceIdentifier: deviceIdentifier.readUIntBE(0, byteLengthAddress),
            protocol,
            value: `0b${[...value]
              .toReversed()
              .map((byte) => byte.toString(2).padStart(8, '0'))
              .join('')}`,
          },
        },
        origin,
      );
    },
  );

  return {
    $: 'rfReadout' as const,
    lastChange: lastChange(context, state),
    lastSeen: lastSeen(context, state),
    level: Level.PROPERTY as const,
    main: getter(ValueType.RAW, state),
    state,
  };
};

export const sds011 = (
  context: Context,
  device: Device,
  [schedule, epoch]: ScheduleEpochPair,
) => {
  const $ = 'sds011' as const;

  const metrics = ['pm025', 'pm10'] as const;

  const { state } = new MultiValueSensor(
    device.addService(new Sds011()),
    metrics,
    schedule,
  );

  return {
    $,
    pm025: {
      $: 'pm025' as const,
      level: Level.PROPERTY as const,
      main: getter(ValueType.NUMBER, state.pm025, 'micrograms/m3'),
      metricStaleness: metricStaleness(context, state.pm025, epoch),
      state: state.pm025,
      timeSeries: timeSeries(state.pm025, 'micrograms/m3', epoch),
    },
    pm10: {
      $: 'pm10' as const,
      level: Level.PROPERTY as const,
      main: getter(ValueType.NUMBER, state.pm10, 'micrograms/m3'),
      metricStaleness: metricStaleness(context, state.pm10, epoch),
      state: state.pm10,
      timeSeries: timeSeries(state.pm10, 'micrograms/m3', epoch),
    },
  };
};

export const sgp30 = (
  context: Context,
  device: Device,
  [schedule, epoch]: ScheduleEpochPair,
  measurementInputGetter: MeasurementInputGetter<Sgp30Request>,
) => {
  const $ = 'sgp30' as const;

  const metrics = ['eco2', 'ethanol', 'h2', 'tvoc'] as const;

  const { state } = new MultiValueSensor(
    device.addService(new Sgp30()),
    metrics,
    schedule,
    measurementInputGetter,
  );

  return {
    $,
    tvoc: {
      $: 'tvoc' as const,
      level: Level.PROPERTY as const,
      main: getter(ValueType.NUMBER, state.tvoc, 'ppb'),
      state: state.tvoc,
      timeSeries: timeSeries(state.tvoc, 'ppb', epoch),
      // eslint-disable-next-line sort-keys
      eco2: {
        main: getter(ValueType.NUMBER, state.eco2, 'ppm'),
        metricStaleness: metricStaleness(context, state.eco2, epoch),
        state: state.eco2,
        timeSeries: timeSeries(state.eco2, 'ppm', epoch),
      },
      ethanol: {
        main: getter(ValueType.NUMBER, state.ethanol, 'ppm'),
        metricStaleness: metricStaleness(context, state.ethanol, epoch),
        state: state.ethanol,
        timeSeries: timeSeries(state.ethanol, 'ppm', epoch),
      },
      h2: {
        main: getter(ValueType.NUMBER, state.h2, 'ppm'),
        metricStaleness: metricStaleness(context, state.h2, epoch),
        state: state.h2,
        timeSeries: timeSeries(state.h2, 'ppm', epoch),
      },
      metricStaleness: metricStaleness(context, state.tvoc, epoch),
    },
  };
};

export const tsl2561 = (
  context: Context,
  device: Device,
  [schedule, epoch]: ScheduleEpochPair,
) => {
  const $ = 'tsl2561' as const;

  const { state } = new SingleValueSensor(
    device.addService(new Tsl2561()),
    schedule,
  );

  return {
    $,
    brightness: {
      $: 'brightness' as const,
      level: Level.PROPERTY as const,
      main: getter(ValueType.NUMBER, state, 'lux'),
      metricStaleness: metricStaleness(context, state, epoch),
      state,
      timeSeries: timeSeries(state, 'lux', epoch),
    },
  };
};

export const veml6070 = (
  context: Context,
  device: Device,
  [schedule, epoch]: ScheduleEpochPair,
) => {
  const $ = 'veml6070' as const;

  const { state } = new SingleValueSensor(
    device.addService(new Veml6070()),
    schedule,
  );

  return {
    $,
    uvIndex: {
      $: 'uvIndex' as const,
      level: Level.PROPERTY as const,
      main: getter(ValueType.NUMBER, state),
      metricStaleness: metricStaleness(context, state, epoch),
      state,
      timeSeries: timeSeries(state, undefined, epoch),
    },
  };
};

export type TVCC = {
  $: 'vcc';
  level: Level.PROPERTY;
  main: TGetter<ValueType.NUMBER>;
  timeSeries: TTimeSeries<undefined>;
};

export const vcc = (_: Context, device: Device): TVCC => {
  const { state } = new SingleValueEvent(device.addEvent(new VCC()));

  return {
    $: 'vcc' as const,
    level: Level.PROPERTY as const,
    main: getter(ValueType.NUMBER, state),
    timeSeries: timeSeries(state, undefined),
  };
};

export const window = <T extends string | undefined>(
  _: Context,
  sensor: ReturnType<typeof ev1527WindowSensor>,
  topic: T,
) => {
  const { open } = sensor;

  return {
    $: 'window' as const,
    level: Level.PROPERTY as const,
    open,
    topic,
  };
};
