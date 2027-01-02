import { sleep } from '@mrpelz/misc-utils/sleep';
import { epochs } from '@mrpelz/modifiable-date';
import { ObserverCallback, ReadOnlyObservable } from '@mrpelz/observable';
import {
  BooleanGroupStrategy,
  BooleanState,
  BooleanStateGroup,
} from '@mrpelz/observable/state';
import { z } from 'zod';

import { makeCustomStringLogger } from '../../../lib/logging.js';
import { ev1527ButtonX1 } from '../../../lib/tree/devices/ev1527-button.js';
import { ev1527WindowSensor } from '../../../lib/tree/devices/ev1527-window-sensor.js';
import { h801Ng } from '../../../lib/tree/devices/h801.js';
import { motionSensorHMMDX3 } from '../../../lib/tree/devices/motion-sensor.js';
import { shellyi3 } from '../../../lib/tree/devices/shelly-i3.js';
import { shelly1 } from '../../../lib/tree/devices/shelly1.js';
import { sonoffBasic } from '../../../lib/tree/devices/sonoff-basic.js';
import { deviceMap } from '../../../lib/tree/elements/device.js';
import { getter } from '../../../lib/tree/elements/getter.js';
import { setter } from '../../../lib/tree/elements/setter.js';
import { flipMain, setMain } from '../../../lib/tree/logic.js';
import { Level, ValueType } from '../../../lib/tree/main.js';
import { InitFunction } from '../../../lib/tree/operations/init.js';
import { makePathStringRetriever } from '../../../lib/tree/operations/introspection.js';
import {
  outputGrouping,
  scene,
  SceneMember,
  triggerElement,
} from '../../../lib/tree/properties/actuators.js';
import { timer } from '../../../lib/tree/properties/logic.js';
import {
  door,
  inputGrouping,
  motionHMMDGuarded,
} from '../../../lib/tree/properties/sensors.js';
import { context } from '../../context.js';
import { floorplanTracker } from '../../floorplan-tracker.js';
import { logger } from '../../logging.js';
import { persistence } from '../../persistence.js';
import { epoch30Seconds } from '../../timings.js';
import {
  isAstronomicalTwilight,
  isCivilTwilight,
  isNauticalTwilight,
  isNight,
  manualInputLogic,
  sunPosition,
} from '../../util.js';
import { ev1527Transport } from '../bridges.js';
import { trackedRoom } from '../floorplan-tracker.js';

const LIGHT_TIMER_DURATION = epochs.minute * 2;

export const devices = {
  ceilingLight: shelly1(
    'lighting' as const,
    'mrpelzbathroom-ceilinglight.lan.wurstsalat.cloud',
    context,
  ),
  doorSensor: ev1527WindowSensor(720_256, ev1527Transport, context),
  leds: h801Ng('mrpelzbathroom-leds.lan.wurstsalat.cloud', context),
  mirrorHeating: sonoffBasic(
    'heating' as const,
    'mrpelzbathroom-mirrorheating.lan.wurstsalat.cloud',
    context,
  ),
  mirrorLight: sonoffBasic(
    'lighting' as const,
    'mrpelzbathroom-mirrorlight.lan.wurstsalat.cloud',
    context,
  ),
  motionSensor: motionSensorHMMDX3(
    'mrpelzbathroom-motionsensor.lan.wurstsalat.cloud',
    context,
  ),
  nightLight: sonoffBasic(
    'lighting' as const,
    'mrpelzbathroom-nightlight.lan.wurstsalat.cloud',
    context,
  ),
  showerButton: ev1527ButtonX1(628_217, ev1527Transport, context),
  wallswitchDoor: shellyi3(
    'mrpelzbathroom-wallswitchdoor.lan.wurstsalat.cloud',
    context,
  ),
};

export const instances = {
  mirrorHeatingButton: devices.mirrorHeating.button,
  mirrorLightButton: devices.mirrorLight.button,
  nightLightButton: devices.nightLight.button,
  showerButton: devices.showerButton.button,
  wallswitchDoor: devices.wallswitchDoor.button0,
  wallswitchMirrorBottom: devices.wallswitchDoor.button2,
  wallswitchMirrorTop: devices.wallswitchDoor.button1,
};

const propertiesPartial = {
  ceilingLight: devices.ceilingLight.relay,
  door: door(context, devices.doorSensor, undefined),
  mirrorHeating: devices.mirrorHeating.relay,
  mirrorLed: devices.leds.ledR,
  mirrorLight: devices.mirrorLight.relay,
  motionHMMD: devices.motionSensor.motionHMMD,
  motionPir0: devices.motionSensor.motionPir0,
  motionPir1: devices.motionSensor.motionPir1,
  motionPir2: devices.motionSensor.motionPir2,
  nightLight: devices.nightLight.relay,
};

const groupsPartial = {
  allLights: outputGrouping(
    context,
    [
      propertiesPartial.ceilingLight,
      propertiesPartial.mirrorLed,
      propertiesPartial.mirrorLight,
      propertiesPartial.nightLight,
    ],
    'lighting',
  ),
  allThings: outputGrouping(
    context,
    [
      propertiesPartial.ceilingLight,
      propertiesPartial.mirrorHeating,
      propertiesPartial.mirrorLed,
      propertiesPartial.mirrorLight,
      propertiesPartial.nightLight,
    ],
    'output',
  ),
  motionPir: inputGrouping(
    context,
    [
      propertiesPartial.motionPir0,
      propertiesPartial.motionPir1,
      propertiesPartial.motionPir2,
    ],
    'motion' as const,
  ),
  motionPirInit: inputGrouping(
    context,
    [propertiesPartial.motionPir1, propertiesPartial.motionPir2],
    'motion' as const,
  ),
};

export const properties = {
  ...propertiesPartial,
  motionGuarded: motionHMMDGuarded(
    context,
    propertiesPartial.motionHMMD,
    groupsPartial.motionPirInit,
    epochs.second * 10,
    20,
  ),
  tracking: trackedRoom('mrpelzBathroom'),
};

export const groups = {
  ...groupsPartial,
  motion: inputGrouping(
    context,
    [properties.motionGuarded, properties.motionPir1, properties.motionPir2],
    'motion' as const,
  ),
};

const isMirrorHeatingLinked = new BooleanState(true);

const scenesPartial = {
  astronomicalTwilightLighting: scene(
    context,
    [
      new SceneMember(properties.ceilingLight.main.setState, false),
      new SceneMember(properties.mirrorLed.brightness.setState, 1, 0),
      new SceneMember(properties.mirrorLight.main.setState, false),
      new SceneMember(properties.nightLight.main.setState, true, false),
    ],
    'light',
  ),
  civilTwilightLighting: scene(
    context,
    [
      new SceneMember(properties.ceilingLight.main.setState, false),
      new SceneMember(properties.mirrorLed.brightness.setState, 1, 0),
      new SceneMember(properties.mirrorLight.main.setState, true, false),
      new SceneMember(properties.nightLight.main.setState, true, false),
    ],
    'light',
  ),
  dayLighting: scene(
    context,
    [
      new SceneMember(properties.ceilingLight.main.setState, true, false),
      new SceneMember(properties.mirrorLed.brightness.setState, 1, 0),
      new SceneMember(properties.mirrorLight.main.setState, true, false),
      new SceneMember(properties.nightLight.main.setState, false),
    ],
    'light',
  ),
  enableMirrorHeatingLinkage: scene(
    context,
    [new SceneMember(isMirrorHeatingLinked, true, false)],
    'automation',
  ),
  nauticalTwilightLighting: scene(
    context,
    [
      new SceneMember(properties.ceilingLight.main.setState, false),
      new SceneMember(properties.mirrorLed.brightness.setState, 1, 0),
      new SceneMember(properties.mirrorLight.main.setState, true, false),
      new SceneMember(properties.nightLight.main.setState, false),
    ],
    'light',
  ),
  nightLighting: scene(
    context,
    [
      new SceneMember(properties.ceilingLight.main.setState, false),
      new SceneMember(properties.mirrorLed.brightness.setState, 0.5, 0),
      new SceneMember(properties.mirrorLight.main.setState, false),
      new SceneMember(properties.nightLight.main.setState, false),
    ],
    'light',
  ),
};

export const scenes = {
  autoLight: triggerElement(context, 'light'),
  ...scenesPartial,
};

export const logic = {
  autoLightLogic: (() => {
    const $ = 'automatedInputLogic' as const;

    const { allLights: output } = groups;
    const { autoLight } = scenes;
    const inputsAutomated = [properties.door, groups.motion];
    const inputsManual = [
      instances.showerButton,
      instances.wallswitchDoor,
      instances.wallswitchMirrorBottom,
    ];

    const automationEnableManualState = new BooleanState(true);
    const automationEnableManual = setter(
      ValueType.BOOLEAN,
      automationEnableManualState,
    );

    const automationEnablePermanentState = new BooleanState(true);
    const automationEnablePermanent = setter(
      ValueType.BOOLEAN,
      automationEnablePermanentState,
    );

    const automationEnableState = new BooleanStateGroup(
      BooleanGroupStrategy.IS_TRUE_IF_ALL_TRUE,
      [automationEnableManualState, automationEnablePermanentState],
    );
    const automationEnable = getter(
      ValueType.BOOLEAN,
      new ReadOnlyObservable(automationEnableState),
    );

    const timerOutput = timer(context, LIGHT_TIMER_DURATION);
    const timerAutomation = timer(context, epoch30Seconds);

    const $init: InitFunction = async (object, introspection) => {
      let upstart = true;
      sleep(5000).then(() => (upstart = false));

      const parent = introspection.getObject(object)?.mainReference?.parent;
      const p = makePathStringRetriever(introspection);
      const l = makeCustomStringLogger(
        logger.child({
          head: p(parent ?? object),
        }),
        'logicReasoning',
      );

      const automationEnableManualPath = p(automationEnableManual);
      if (automationEnableManualPath) {
        persistence.observe(
          automationEnableManualPath,
          automationEnableManualState,
          z.boolean(),
        );
      }

      const automationEnablePermanentPath = p(automationEnablePermanent);
      if (automationEnablePermanentPath) {
        persistence.observe(
          automationEnablePermanentPath,
          automationEnablePermanentState,
          z.boolean(),
        );
      }

      output.main.setState.observe((value, _observer, _changed, origin) => {
        if (value) {
          automationEnableManualState.set(true, origin);

          return;
        }

        if (!upstart && origin !== timerOutput.state) {
          l(
            `${p(output)} was turned off from source that is not ${p(timerOutput)}, disabling ${p(automationEnableManual)}`,
          );
          automationEnableManualState.set(false, origin);
        }

        if (timerOutput.state.isActive.value) {
          l(
            `${p(output)} was turned off with timer running, stopping ${p(timerOutput)}`,
          );
          timerOutput.state.stop();
        }
      }, true);

      for (const input of inputsAutomated) {
        let prime = false;

        const fn: ObserverCallback<boolean | null> = (
          value,
          _observer,
          _changed,
          origin,
        ) => {
          l(`${p(input)} turned ${JSON.stringify(value)}…`);

          if (!automationEnableState.value) {
            l(
              `${p(input)} turned ${JSON.stringify(value)} and ${p(automationEnable)} is false, not doing anything`,
            );

            return;
          }

          if (value) {
            l(`${p(input)} turned true, priming`);
            prime = true;

            if (!output.main.setState.value) {
              l(
                `${p(input)} turned true with output off, triggering ${p(autoLight)}`,
              );

              autoLight.state.trigger(undefined, origin);
            }

            if (timerOutput.state.isActive.value) {
              l(`${p(input)} turned true, stopping ${p(timerOutput)}`);

              timerOutput.state.stop();
            }

            return;
          }

          if (!prime) {
            if (
              output.main.setState.value &&
              timerOutput.state.isActive.value
            ) {
              l(
                `${p(input)} turned false, ${p(output)} is on and is timer is running, restarting ${p(timerOutput)}`,
              );

              timerOutput.state.start();
            }

            return;
          }
          prime = false;

          if (output.main.setState.value && timerOutput.state.isEnabled.value) {
            l(
              `${p(input)} turned false, ${p(output)} is on, timer is enabled and this logic was primed by true state from the same input before, (re)starting ${p(timerOutput)}`,
            );

            timerOutput.state.start();
          }
        };

        // eslint-disable-next-line default-case
        switch (input.$) {
          case 'door': {
            input.open.state.observe(fn, true);
            break;
          }
          case 'inputGrouping': {
            input.state.observe(fn, true);
            break;
          }
        }
      }

      automationEnableManualState.observe((value) => {
        if (!value) {
          if (timerAutomation.state.isEnabled.value) {
            l(
              `${p(automationEnableManual)} turned off with timer enabled, (re)starting ${p(timerAutomation)}`,
            );

            timerAutomation.state.start();
          }

          return;
        }

        if (timerAutomation.state.isActive.value) {
          l(
            `${p(automationEnableManual)} turned on with timer running, stopping ${p(timerAutomation)}`,
          );
          timerAutomation.state.stop();
        }
      }, true);

      timerOutput.state.observe((_value, _observer, _changed, origin) => {
        if (output.main.setState.value) {
          l(
            `${p(timerOutput)} ran out with output on, turning off ${p(output)}`,
          );

          output.main.setState.set(false, origin);
        }
      });

      for (const input of inputsManual) {
        const fn = () => {
          l(`${p(input)} was triggered…`);

          if (output.main.setState.value) {
            l(
              `${p(input)} was triggered wth output on, turning off ${p(output)}`,
            );

            output.main.setState.set(false);

            return;
          }

          l(
            `${p(input)} was triggered with ${p(output)} off, triggering ${p(autoLight)}`,
          );

          autoLight.state.trigger();
        };

        // eslint-disable-next-line default-case
        switch (input.$) {
          case 'button': {
            input.state.up(fn);
            break;
          }
          case 'buttonPrimitive': {
            input.state.observe(fn);
            break;
          }
        }
      }

      timerAutomation.state.observe((_value, _observer, _changed, origin) => {
        if (!automationEnableManualState.value) {
          l(
            `${p(timerAutomation)} ran out with automation disabled, turning on ${p(automationEnableManual)}`,
          );

          automationEnableManualState.set(true, origin);
        }
      });
    };

    return {
      $,
      $init,
      automationEnable: {
        main: automationEnable,
        manual: automationEnableManual,
        permanent: automationEnablePermanent,
      },
      internal: {
        $noMainReference: true as const,
        inputsAutomated,
        inputsManual,
        output,
      },
      startTimerFromManualOn: true,
      timerAutomation,
      timerOutput,
    };
  })(),
  mirrorLightLogic: manualInputLogic(properties.mirrorLight, [
    instances.wallswitchMirrorTop,
  ]),
};

const $init: InitFunction = async (room, introspection) => {
  const {
    mirrorHeatingButton,
    mirrorLightButton,
    nightLightButton,
    wallswitchDoor,
    wallswitchMirrorBottom,
    wallswitchMirrorTop,
  } = instances;
  const { allLights, allThings, motion } = groups;
  const { door: door_, mirrorHeating, mirrorLight, nightLight } = properties;
  const {
    astronomicalTwilightLighting,
    autoLight,
    civilTwilightLighting,
    dayLighting,
    enableMirrorHeatingLinkage,
    nauticalTwilightLighting,
    nightLighting,
  } = scenes;

  const p = makePathStringRetriever(introspection);
  const l = makeCustomStringLogger(
    logger.child({
      head: p(room),
    }),
    'logicReasoning',
  );

  mirrorHeatingButton.state.up(() =>
    flipMain(mirrorHeating, () =>
      l(
        `${p(mirrorHeatingButton)} ${mirrorHeatingButton.state.up.name} flipped ${p(mirrorHeating)}`,
      ),
    ),
  );

  mirrorHeatingButton.state.longPress(() =>
    setMain(allThings, false, () =>
      l(
        `${p(mirrorHeatingButton)} ${mirrorHeatingButton.state.longPress.name} turned off ${p(allThings)}`,
      ),
    ),
  );

  mirrorLightButton.state.up(() =>
    flipMain(mirrorLight, () =>
      l(
        `${p(mirrorLightButton)} ${mirrorLightButton.state.up.name} flipped ${p(mirrorLight)}`,
      ),
    ),
  );

  mirrorLightButton.state.longPress(() =>
    setMain(allThings, false, () =>
      l(
        `${p(mirrorLightButton)} ${mirrorLightButton.state.longPress.name} turned off ${p(allThings)}`,
      ),
    ),
  );

  nightLightButton.state.up(() =>
    flipMain(nightLight, () =>
      l(
        `${p(nightLightButton)} ${nightLightButton.state.up.name} flipped ${p(nightLight)}`,
      ),
    ),
  );

  nightLightButton.state.longPress(() =>
    setMain(allThings, false, () =>
      l(
        `${p(nightLightButton)} ${nightLightButton.state.longPress.name} turned off ${p(allThings)}`,
      ),
    ),
  );

  wallswitchDoor.state.longPress(() =>
    flipMain(allThings, () =>
      l(
        `${p(wallswitchDoor)} ${wallswitchDoor.state.longPress.name} flipped ${p(allThings)}`,
      ),
    ),
  );

  wallswitchMirrorTop.state.longPress(() =>
    setMain(allThings, false, () =>
      l(
        `${p(wallswitchMirrorTop)} ${wallswitchMirrorTop.state.longPress.name} turned off ${p(allThings)}`,
      ),
    ),
  );

  wallswitchMirrorBottom.state.longPress(() =>
    setMain(allThings, false, () =>
      l(
        `${p(wallswitchMirrorBottom)} ${wallswitchMirrorBottom.state.longPress.name} turned off ${p(allThings)}`,
      ),
    ),
  );

  allLights.main.setState.observe((value) => {
    if (enableMirrorHeatingLinkage.state.value) {
      setMain(mirrorHeating, value, () =>
        l(
          `${p(allLights)} was turned ${value ? 'on' : 'off'} → ${p(mirrorHeating)} was turned ${value ? 'on' : 'off'} because ${p(enableMirrorHeatingLinkage)} is true`,
        ),
      );

      return;
    }

    l(
      `${p(allLights)} was turned ${value ? 'on' : 'off'} → ${p(mirrorHeating)} wasn’t turned ${value ? 'on' : 'off'} and ${p(enableMirrorHeatingLinkage)} is false`,
    );
  });

  autoLight.state.observe(() => {
    let failover = false;

    const { altitude } = sunPosition();

    if (isNight(altitude)) {
      if (devices.leds.device.online.main.state.value) {
        setMain(nightLighting, true, () =>
          l(
            `${p(nightLighting)} was turned on because sun elevation is ${altitude}`,
          ),
        );

        return;
      }

      failover = true;
    }

    if (isAstronomicalTwilight(altitude) || failover) {
      if (
        devices.leds.device.online.main.state.value ||
        devices.nightLight.device.online.main.state.value
      ) {
        setMain(astronomicalTwilightLighting, true, () =>
          l(
            `${p(astronomicalTwilightLighting)} was turned on because sun elevation is ${altitude}`,
          ),
        );

        return;
      }

      failover = true;
    }

    if (isNauticalTwilight(altitude) || failover) {
      if (
        devices.leds.device.online.main.state.value ||
        devices.mirrorLight.device.online.main.state.value
      ) {
        setMain(nauticalTwilightLighting, true, () =>
          l(
            `${p(nauticalTwilightLighting)} was turned on because sun elevation is ${altitude}`,
          ),
        );

        return;
      }

      failover = true;
    }

    if (
      (isCivilTwilight(altitude) || failover) &&
      (devices.leds.device.online.main.state.value ||
        devices.mirrorLight.device.online.main.state.value ||
        devices.nightLight.device.online.main.state.value)
    ) {
      setMain(civilTwilightLighting, true, () =>
        l(
          `${p(civilTwilightLighting)} was turned on because sun elevation is ${altitude}`,
        ),
      );

      return;
    }

    if (
      devices.ceilingLight.device.online.main.state.value ||
      devices.leds.device.online.main.state.value ||
      devices.mirrorLight.device.online.main.state.value
    ) {
      setMain(dayLighting, true, () =>
        l(
          `${p(dayLighting)} was turned on because sun elevation is ${altitude}`,
        ),
      );

      return;
    }

    setMain(allLights, true, () =>
      l(`${p(allLights)} was turned on because scene members not online`),
    );
  });

  floorplanTracker.registerDoor('mrpelzBathroom', door_.open.state);
  floorplanTracker.registerLight('mrpelzBathroom', allLights.main.state);
  floorplanTracker.registerMotion('mrpelzBathroom', motion.state);
};

export const mrpelzBathroom = {
  $: 'mrpelzBathroom' as const,
  $init,
  devices: deviceMap(devices),
  level: Level.ROOM as const,
  ...groups,
  ...instances,
  ...logic,
  ...properties,
  ...scenes,
};
