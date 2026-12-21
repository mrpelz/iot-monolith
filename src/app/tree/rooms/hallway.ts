import { safeAsync } from '@mrpelz/misc-utils/async';
import { epochs, ModifiableDate, Unit } from '@mrpelz/modifiable-date';

import { ExternalStateSettableScheduled } from '../../../lib/items/external-state.js';
import { makeCustomStringLogger } from '../../../lib/log.js';
import { Schedule } from '../../../lib/schedule.js';
import { ev1527WindowSensor } from '../../../lib/tree/devices/ev1527-window-sensor.js';
import { shellyi3 } from '../../../lib/tree/devices/shelly-i3.js';
import {
  shelly1,
  shelly1WithInput,
} from '../../../lib/tree/devices/shelly1.js';
import { deviceMap } from '../../../lib/tree/elements/device.js';
import { flipMain, getMain, setMain } from '../../../lib/tree/logic.js';
import { Level, ValueType } from '../../../lib/tree/main.js';
import { InitFunction } from '../../../lib/tree/operations/init.js';
import { makePathStringRetriever } from '../../../lib/tree/operations/introspection.js';
import {
  externalStateSettable,
  outputGrouping,
} from '../../../lib/tree/properties/actuators.js';
import { door } from '../../../lib/tree/properties/sensors.js';
import { context } from '../../context.js';
import { floorplanTracker } from '../../floorplan-tracker.js';
import { logger, logicReasoningLevel } from '../../logging.js';
import { every5Seconds, every30Seconds } from '../../timings.js';
import { automatedInputLogic, manualInputLogic } from '../../util.js';
import { ev1527Transport } from '../bridges.js';
import { trackedRoom } from '../floorplan-tracker.js';

const KIOSK_BASE_URL = 'http://hallway-kiosk.lan.wurstsalat.cloud';

export const devices = {
  ceilingLightBack: shelly1(
    'lighting' as const,
    'hallway-ceilinglightback.lan.wurstsalat.cloud',
    context,
  ),
  ceilingLightFront: shelly1WithInput(
    'lighting' as const,
    'motion' as const,
    'hallway-ceilinglightfront.lan.wurstsalat.cloud',
    context,
  ),
  ceilingLightMiddle: shelly1(
    'lighting' as const,
    'hallway-ceilinglightmiddle.lan.wurstsalat.cloud',
    context,
  ),
  doorSensor: ev1527WindowSensor(55_024, ev1527Transport, context),
  wallswitchBack: shellyi3(
    'hallway-wallswitchback.lan.wurstsalat.cloud',
    context,
  ),
  wallswitchFront: shellyi3(
    'hallway-wallswitchfront.lan.wurstsalat.cloud',
    context,
  ),
};

export const instances = {
  wallswitchBack: devices.wallswitchBack.button0,
  wallswitchFrontLeft: devices.wallswitchFront.button0,
  wallswitchFrontMiddle: devices.wallswitchFront.button1,
  wallswitchFrontRight: devices.wallswitchFront.button2,
  wallswitchMiddle: devices.wallswitchBack.button1,
};

export const properties = {
  ceilingLightBack: devices.ceilingLightBack.relay,
  ceilingLightFront: devices.ceilingLightFront.relay,
  ceilingLightMiddle: devices.ceilingLightMiddle.relay,
  door: door(context, devices.doorSensor, 'open'),
  kiosk: externalStateSettable(
    context,
    ValueType.BOOLEAN,
    new ExternalStateSettableScheduled(
      false,
      async () => {
        if (!context.connect) return ExternalStateSettableScheduled.doNotSet;

        const [error0, response] = await safeAsync(
          fetch(new URL('/cgi/status', KIOSK_BASE_URL), {
            signal: AbortSignal.timeout(epochs.second),
          }),
        );
        if (error0) return ExternalStateSettableScheduled.doNotSet;

        const [error1, isOn] = await safeAsync(response.json());
        return error1 ? ExternalStateSettableScheduled.doNotSet : isOn === 1;
      },
      async (value, actualValue) => {
        if (!context.connect || value === actualValue) return;

        await safeAsync(
          fetch(new URL(value ? '/cgi/on' : '/cgi/off', KIOSK_BASE_URL), {
            method: 'POST',
            signal: AbortSignal.timeout(epochs.second),
          }),
        );
      },
      every5Seconds,
      every30Seconds,
    ),
    'output',
    'media',
  ),
  motion: devices.ceilingLightFront.input,
  tracking: trackedRoom('hallway'),
};

export const groups = {
  allLights: outputGrouping(
    context,
    [
      properties.ceilingLightBack,
      properties.ceilingLightFront,
      properties.ceilingLightMiddle,
    ],
    'lighting',
  ),
  ceilingLight: outputGrouping(
    context,
    [
      properties.ceilingLightBack,
      properties.ceilingLightFront,
      properties.ceilingLightMiddle,
    ],
    'lighting',
  ),
};

export const logic = {
  ceilingLightFrontLogic: automatedInputLogic(
    properties.ceilingLightFront,
    [properties.motion, properties.door],
    [instances.wallswitchFrontLeft],
    epochs.minute * 5,
    undefined,
    new Schedule(
      context.logger,
      (last) =>
        new ModifiableDate(last)
          //                           UTC
          .forwardUntil({ [Unit.HOUR]: 6 })
          .truncateTo(Unit.HOUR).date,
    ),
    new Schedule(
      context.logger,
      (last) =>
        new ModifiableDate(last)
          //                           UTC
          .forwardUntil({ [Unit.HOUR]: 23 })
          .truncateTo(Unit.HOUR).date,
    ),
  ),
  ceilingLightLogic: manualInputLogic(groups.ceilingLight, [
    instances.wallswitchBack,
    instances.wallswitchFrontMiddle,
    instances.wallswitchMiddle,
  ]),
};

const $init: InitFunction = async (room, introspection) => {
  const {
    allLights: allLights_,
    allThings: allThings_,
    kitchenAdjacentLights,
  } = await import('../groups.js');
  const { kitchenAdjacentChillax } = await import('../scenes.js');

  const allLights = await allLights_;
  const allThings = await allThings_;

  const {
    wallswitchBack,
    wallswitchFrontLeft,
    wallswitchFrontMiddle,
    wallswitchFrontRight,
    wallswitchMiddle,
  } = instances;

  const { door: door_, kiosk, motion } = properties;

  const p = makePathStringRetriever(introspection);
  const l = makeCustomStringLogger(
    logger.getInput({
      head: p(room),
    }),
    logicReasoningLevel,
  );

  const kitchenAdjecentsLightsOffKitchenChillaxOn = (cause: string) => {
    if (getMain(kitchenAdjacentLights)) {
      setMain(kitchenAdjacentLights, false, () =>
        l(
          `${cause} turned off ${p(kitchenAdjacentLights)} because ${p(kitchenAdjacentLights)} was on`,
        ),
      );

      return;
    }

    setMain(kitchenAdjacentChillax, true, () =>
      l(
        `${cause} turned on ${p(kitchenAdjacentChillax)} because ${p(kitchenAdjacentLights)} was off`,
      ),
    );
  };

  wallswitchBack.state.longPress(() =>
    kitchenAdjecentsLightsOffKitchenChillaxOn(
      `${p(wallswitchBack)} ${wallswitchBack.state.longPress.name}`,
    ),
  );

  wallswitchMiddle.state.longPress(
    () =>
      kitchenAdjecentsLightsOffKitchenChillaxOn(
        `${p(wallswitchMiddle)} ${wallswitchMiddle.state.longPress.name}`,
      ),
    epochs.second * 2,
  );

  wallswitchMiddle.state.upAfter(
    () =>
      flipMain(kiosk, () =>
        l(
          `${p(wallswitchMiddle)} ${wallswitchMiddle.state.doublePress.name} flipped ${p(kiosk)}`,
        ),
      ),
    600,
    epochs.second * 2,
  );

  wallswitchFrontLeft.state.longPress(() =>
    kitchenAdjecentsLightsOffKitchenChillaxOn(
      `${p(wallswitchFrontLeft)} ${wallswitchFrontLeft.state.longPress.name}`,
    ),
  );

  wallswitchFrontMiddle.state.longPress(() =>
    kitchenAdjecentsLightsOffKitchenChillaxOn(
      `${p(wallswitchFrontMiddle)} ${wallswitchFrontMiddle.state.longPress.name}`,
    ),
  );

  wallswitchFrontRight.state.up(() =>
    setMain(allThings, false, () =>
      l(
        `${p(wallswitchFrontRight)} ${wallswitchFrontRight.state.up.name} turned off ${p(allLights)}`,
      ),
    ),
  );

  wallswitchFrontRight.state.longPress(() =>
    flipMain(allLights, () =>
      l(
        `${p(wallswitchFrontRight)} ${wallswitchFrontRight.state.longPress.name} flipped ${p(allLights)}`,
      ),
    ),
  );

  floorplanTracker.registerDoor('entry', door_.open.state);
  floorplanTracker.registerMotion('room:hallway:area:entryway', motion.state);
};

export const hallway = {
  $: 'hallway' as const,
  $init,
  devices: deviceMap(devices),
  level: Level.ROOM as const,
  ...groups,
  ...instances,
  ...logic,
  ...properties,
};
