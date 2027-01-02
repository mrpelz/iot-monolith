import { EnumState } from '@mrpelz/observable/state';

import { makeCustomStringLogger } from '../../../lib/logging.js';
import {
  ev1527ButtonWP07,
  ev1527ButtonX1,
  ev1527ButtonX4,
} from '../../../lib/tree/devices/ev1527-button.js';
import { ev1527WindowSensor } from '../../../lib/tree/devices/ev1527-window-sensor.js';
import { h801Ng } from '../../../lib/tree/devices/h801.js';
import { obiPlug } from '../../../lib/tree/devices/obi-plug.js';
import { roomSensor } from '../../../lib/tree/devices/room-sensor.js';
import { shellyi3 } from '../../../lib/tree/devices/shelly-i3.js';
import { shelly1 } from '../../../lib/tree/devices/shelly1.js';
import { sonoffBasic } from '../../../lib/tree/devices/sonoff-basic.js';
import { deviceMap } from '../../../lib/tree/elements/device.js';
import { flipMain, getMain, setMain } from '../../../lib/tree/logic.js';
import { Level } from '../../../lib/tree/main.js';
import { InitFunction } from '../../../lib/tree/operations/init.js';
import { makePathStringRetriever } from '../../../lib/tree/operations/introspection.js';
import {
  ledGrouping,
  outputGrouping,
  scene,
  SceneMember,
} from '../../../lib/tree/properties/actuators.js';
import {
  door,
  inputGrouping,
  window,
} from '../../../lib/tree/properties/sensors.js';
import { context } from '../../context.js';
import { floorplanTracker } from '../../floorplan-tracker.js';
import { logger } from '../../logging.js';
import { ev1527Transport } from '../bridges.js';
import { trackedRoom } from '../floorplan-tracker.js';

export const devices = {
  bedButton: ev1527ButtonWP07(529_507, ev1527Transport, context),
  bookshelfLeds: h801Ng(
    'mrpelzbedroom-bookshelfleds.lan.wurstsalat.cloud',
    context,
  ),
  button: ev1527ButtonX1(74_160, ev1527Transport, context),
  ceilingLight: shelly1(
    'lighting' as const,
    'mrpelzbedroom-ceilinglight.lan.wurstsalat.cloud',
    context,
  ),
  ceilingLightRGB: shelly1(
    'lighting' as const,
    'mrpelzbedroom-ceilinglightrgb.lan.wurstsalat.cloud',
    context,
  ),
  doorSensor: ev1527WindowSensor(724_720, ev1527Transport, context),
  heatLamp: sonoffBasic(
    'heating' as const,
    'mrpelzbedroom-heatlamp.lan.wurstsalat.cloud',
    context,
  ),
  ionGenerator: sonoffBasic(
    'heating' as const,
    'mrpelzbedroom-iongenerator.lan.wurstsalat.cloud',
    context,
  ),
  multiButton: ev1527ButtonX4(831_834, ev1527Transport, context),
  nightLight: sonoffBasic(
    'lighting' as const,
    'mrpelzbedroom-nightlight.lan.wurstsalat.cloud',
    context,
  ),
  nightstandLeds: h801Ng(
    'mrpelzbedroom-nightstandleds.lan.wurstsalat.cloud',
    context,
  ),
  roomSensor: roomSensor(
    'mrpelzbedroom-roomsensor.lan.wurstsalat.cloud',
    context,
    undefined,
  ),
  standingLamp: obiPlug(
    'lighting' as const,
    'mrpelzbedroom-standinglamp.lan.wurstsalat.cloud',
    context,
  ),
  wallswitchDoor: shellyi3(
    'mrpelzbedroom-wallswitchdoor.lan.wurstsalat.cloud',
    context,
  ),
  windowSensorLeft: ev1527WindowSensor(762_272, ev1527Transport, context),
  windowSensorRight: ev1527WindowSensor(247_072, ev1527Transport, context),
};

export const instances = {
  bedButtonLeft: devices.bedButton.left,
  bedButtonMiddle: devices.bedButton.middle,
  bedButtonRight: devices.bedButton.right,
  button: devices.button.button,
  heatLampButton: devices.heatLamp.button,
  ionGeneratorButton: devices.ionGenerator.button,
  multiButtonBottomLeft: devices.multiButton.bottomLeft,
  multiButtonBottomRight: devices.multiButton.bottomRight,
  multiButtonTopLeft: devices.multiButton.topLeft,
  multiButtonTopRight: devices.multiButton.topRight,
  nightLightButton: devices.nightLight.button,
  standingLampButton: devices.standingLamp.button,
  wallswitchBed: devices.ceilingLight.button,
  wallswitchDoorLeft: devices.wallswitchDoor.button0,
  wallswitchDoorMiddle: devices.wallswitchDoor.button1,
  wallswitchDoorRight: devices.wallswitchDoor.button2,
};

export const properties = {
  bookshelfLedDown: devices.bookshelfLeds.ledB,
  bookshelfLedUpRed: devices.bookshelfLeds.ledG,
  bookshelfLedUpWWhite: devices.bookshelfLeds.ledR,
  brightness: devices.roomSensor.brightness,
  ceilingLight: devices.ceilingLight.relay,
  ceilingLightRGB: devices.ceilingLightRGB.relay,
  door: door(context, devices.doorSensor, undefined),
  heatLamp: devices.heatLamp.relay,
  humidity: devices.roomSensor.humidity,
  ionGenerator: devices.ionGenerator.relay,
  nightLight: devices.nightLight.relay,
  nightstandLeftLedRed: devices.nightstandLeds.ledG,
  nightstandLeftLedWWhite: devices.nightstandLeds.ledR,
  nightstandRightLedRed: devices.nightstandLeds.ledW2,
  nightstandRightLedWWhite: devices.nightstandLeds.ledW1,
  pressure: devices.roomSensor.pressure,
  standingLamp: devices.standingLamp.relay,
  temperature: devices.roomSensor.temperature,
  tracking: trackedRoom('mrpelzBedroom'),
  tvoc: devices.roomSensor.tvoc,
  windowLeft: window(context, devices.windowSensorLeft, 'open'),
  windowRight: window(context, devices.windowSensorRight, 'open'),
};

export const groups = {
  allLights: outputGrouping(
    context,
    [
      properties.bookshelfLedDown,
      properties.bookshelfLedUpRed,
      properties.bookshelfLedUpWWhite,
      properties.ceilingLight,
      properties.ceilingLightRGB,
      properties.heatLamp,
      properties.nightLight,
      properties.nightstandLeftLedRed,
      properties.nightstandLeftLedWWhite,
      properties.nightstandRightLedRed,
      properties.nightstandRightLedWWhite,
      properties.standingLamp,
    ],
    'lighting',
  ),
  allThings: outputGrouping(
    context,
    [
      properties.bookshelfLedDown,
      properties.bookshelfLedUpRed,
      properties.bookshelfLedUpWWhite,
      properties.ceilingLight,
      properties.ceilingLightRGB,
      properties.heatLamp,
      properties.ionGenerator,
      properties.nightLight,
      properties.nightstandLeftLedRed,
      properties.nightstandLeftLedWWhite,
      properties.nightstandRightLedRed,
      properties.nightstandRightLedWWhite,
      properties.standingLamp,
    ],
    'output',
  ),
  allWindows: inputGrouping(
    context,
    [properties.windowLeft, properties.windowRight],
    'open',
  ),
  bookshelfLedWWhite: ledGrouping(
    context,
    [properties.bookshelfLedDown, properties.bookshelfLedUpWWhite],
    'lighting',
  ),
  nightstandLedRed: ledGrouping(
    context,
    [properties.nightstandLeftLedRed, properties.nightstandRightLedRed],
    'lighting',
  ),
  nightstandLedWWhite: ledGrouping(
    context,
    [properties.nightstandLeftLedWWhite, properties.nightstandRightLedWWhite],
    'lighting',
  ),
  redLeds: ledGrouping(
    context,
    [
      properties.bookshelfLedUpRed,
      properties.nightstandLeftLedRed,
      properties.nightstandRightLedRed,
    ],
    'lighting',
  ),
  wWhiteLeds: ledGrouping(
    context,
    [
      properties.bookshelfLedDown,
      properties.bookshelfLedUpWWhite,
      properties.nightstandLeftLedWWhite,
      properties.nightstandRightLedWWhite,
    ],
    'lighting',
  ),
};

const scenes = {
  allOff: scene(
    context,
    [
      new SceneMember(properties.bookshelfLedUpRed.brightness.setState, 0),
      new SceneMember(properties.nightstandLeftLedRed.brightness.setState, 0),
      new SceneMember(properties.nightstandRightLedRed.brightness.setState, 0),
      new SceneMember(properties.nightLight.main.setState, false),
      new SceneMember(properties.bookshelfLedUpWWhite.brightness.setState, 0),
      new SceneMember(properties.standingLamp.main.setState, false),
      new SceneMember(properties.bookshelfLedDown.brightness.setState, 0),
      new SceneMember(
        properties.nightstandLeftLedWWhite.brightness.setState,
        0,
      ),
      new SceneMember(
        properties.nightstandRightLedWWhite.brightness.setState,
        0,
      ),
      new SceneMember(properties.ceilingLight.main.setState, false),
      new SceneMember(properties.ceilingLightRGB.main.setState, false),
    ],
    'light',
  ),
  allRed: scene(
    context,
    [
      new SceneMember(properties.bookshelfLedUpRed.brightness.setState, 1, 0),
      new SceneMember(
        properties.nightstandLeftLedRed.brightness.setState,
        1,
        0,
      ),
      new SceneMember(
        properties.nightstandRightLedRed.brightness.setState,
        1,
        0,
      ),
      new SceneMember(properties.nightLight.main.setState, false),
      new SceneMember(properties.bookshelfLedUpWWhite.brightness.setState, 0),
      new SceneMember(properties.standingLamp.main.setState, false),
      new SceneMember(properties.bookshelfLedDown.brightness.setState, 0),
      new SceneMember(
        properties.nightstandLeftLedWWhite.brightness.setState,
        0,
      ),
      new SceneMember(
        properties.nightstandRightLedWWhite.brightness.setState,
        0,
      ),
      new SceneMember(properties.ceilingLight.main.setState, false),
      new SceneMember(properties.ceilingLightRGB.main.setState, false),
    ],
    'light',
  ),
  onlyNightLight: scene(
    context,
    [
      new SceneMember(properties.bookshelfLedUpRed.brightness.setState, 0),
      new SceneMember(properties.nightstandLeftLedRed.brightness.setState, 0),
      new SceneMember(properties.nightstandRightLedRed.brightness.setState, 0),
      new SceneMember(properties.nightLight.main.setState, true, false),
      new SceneMember(properties.bookshelfLedUpWWhite.brightness.setState, 0),
      new SceneMember(properties.standingLamp.main.setState, false),
      new SceneMember(properties.bookshelfLedDown.brightness.setState, 0),
      new SceneMember(
        properties.nightstandLeftLedWWhite.brightness.setState,
        0,
      ),
      new SceneMember(
        properties.nightstandRightLedWWhite.brightness.setState,
        0,
      ),
      new SceneMember(properties.ceilingLight.main.setState, false),
      new SceneMember(properties.ceilingLightRGB.main.setState, false),
    ],
    'light',
  ),
  // eslint-disable-next-line sort-keys
  moodLight: scene(
    context,
    [
      new SceneMember(properties.bookshelfLedUpRed.brightness.setState, 1, 0),
      new SceneMember(properties.nightstandLeftLedRed.brightness.setState, 0),
      new SceneMember(properties.nightstandRightLedRed.brightness.setState, 0),
      new SceneMember(properties.nightLight.main.setState, true, false),
      new SceneMember(
        properties.bookshelfLedUpWWhite.brightness.setState,
        0.5,
        0,
      ),
      new SceneMember(properties.standingLamp.main.setState, true, false),
      new SceneMember(properties.bookshelfLedDown.brightness.setState, 0),
      new SceneMember(
        properties.nightstandLeftLedWWhite.brightness.setState,
        0,
      ),
      new SceneMember(
        properties.nightstandRightLedWWhite.brightness.setState,
        0,
      ),
      new SceneMember(properties.ceilingLight.main.setState, false),
      new SceneMember(properties.ceilingLightRGB.main.setState, false),
    ],
    'light',
  ),
  // eslint-disable-next-line sort-keys
  ceilingLightPlus: scene(
    context,
    [
      new SceneMember(properties.bookshelfLedUpRed.brightness.setState, 0),
      new SceneMember(properties.nightstandLeftLedRed.brightness.setState, 0),
      new SceneMember(properties.nightstandRightLedRed.brightness.setState, 0),
      new SceneMember(properties.nightLight.main.setState, false),
      new SceneMember(
        properties.bookshelfLedUpWWhite.brightness.setState,
        1,
        0,
      ),
      new SceneMember(properties.standingLamp.main.setState, true, false),
      new SceneMember(properties.bookshelfLedDown.brightness.setState, 1, 0),
      new SceneMember(
        properties.nightstandLeftLedWWhite.brightness.setState,
        1,
        0,
      ),
      new SceneMember(
        properties.nightstandRightLedWWhite.brightness.setState,
        1,
        0,
      ),
      new SceneMember(properties.ceilingLight.main.setState, true, false),
      new SceneMember(properties.ceilingLightRGB.main.setState, false),
    ],
    'light',
  ),
  everythingOn: scene(
    context,
    [
      new SceneMember(properties.bookshelfLedUpRed.brightness.setState, 1, 0),
      new SceneMember(
        properties.nightstandLeftLedRed.brightness.setState,
        1,
        0,
      ),
      new SceneMember(
        properties.nightstandRightLedRed.brightness.setState,
        1,
        0,
      ),
      new SceneMember(properties.nightLight.main.setState, true, false),
      new SceneMember(
        properties.bookshelfLedUpWWhite.brightness.setState,
        1,
        0,
      ),
      new SceneMember(properties.standingLamp.main.setState, true, false),
      new SceneMember(properties.bookshelfLedDown.brightness.setState, 1, 0),
      new SceneMember(
        properties.nightstandLeftLedWWhite.brightness.setState,
        1,
        0,
      ),
      new SceneMember(
        properties.nightstandRightLedWWhite.brightness.setState,
        1,
        0,
      ),
      new SceneMember(properties.ceilingLight.main.setState, true, false),
      new SceneMember(properties.ceilingLightRGB.main.setState, false),
    ],
    'light',
  ),
};

const sceneCycle = new EnumState(
  [
    scenes.allOff,
    scenes.allRed,
    scenes.onlyNightLight,
    scenes.moodLight,
    scenes.ceilingLightPlus,
    scenes.everythingOn,
  ] as const,
  scenes.allOff,
);

const $init: InitFunction = (room, introspection) => {
  const { allLights } = groups;
  const {
    bedButtonLeft,
    bedButtonMiddle,
    bedButtonRight,
    button,
    heatLampButton,
    ionGeneratorButton,
    multiButtonBottomLeft,
    multiButtonBottomRight,
    multiButtonTopLeft,
    multiButtonTopRight,
    nightLightButton,
    standingLampButton,
    wallswitchBed,
    wallswitchDoorLeft,
    wallswitchDoorMiddle,
    wallswitchDoorRight,
  } = instances;
  const {
    ceilingLight,
    door: door_,
    heatLamp,
    ionGenerator,
    nightLight,
    standingLamp,
  } = properties;
  const { allRed, ceilingLightPlus, moodLight, onlyNightLight } = scenes;

  const p = makePathStringRetriever(introspection);
  const l = makeCustomStringLogger(
    logger.child({
      head: p(room),
    }),
    'logicReasoning',
  );

  const offOrElse = (cause: string, fn: (cause: string) => void) => () => {
    if (getMain(allLights)) {
      setMain(allLights, false, () =>
        l(
          `${cause} turned off ${p(allLights)}, because ${p(allLights)} was on`,
        ),
      );

      return;
    }

    fn(cause);
  };

  bedButtonLeft.state.observe(() => {
    if (!getMain(allLights)) {
      setMain(allRed, true, () =>
        l(
          `${p(bedButtonLeft)} turned on ${p(allRed)}, because ${p(allLights)} was off`,
        ),
      );

      return;
    }

    l(`${p(bedButtonLeft)} triggering sceneCycle to previous`);
    sceneCycle.previous();
  });

  bedButtonMiddle.state.observe(() => {
    if (getMain(allLights)) {
      setMain(allLights, false, () =>
        l(
          `${p(bedButtonMiddle)} turned off ${p(allLights)}, because ${p(allLights)} was on`,
        ),
      );

      return;
    }

    setMain(onlyNightLight, true, () =>
      l(
        `${p(bedButtonMiddle)} turned on ${p(onlyNightLight)}, because ${p(allLights)} was off`,
      ),
    );
  });

  bedButtonRight.state.observe(() => {
    if (!getMain(allLights)) {
      setMain(moodLight, true, () =>
        l(
          `${p(bedButtonRight)} turned on ${p(moodLight)}, because ${p(allLights)} was off`,
        ),
      );

      return;
    }

    l(`${p(bedButtonRight)} triggering sceneCycle to next`);

    sceneCycle.next();
  });

  button.state.observe(
    offOrElse(`${p(button)}`, (cause) =>
      setMain(onlyNightLight, true, () =>
        l(
          `${cause} turned on ${p(onlyNightLight)}, because ${p(allLights)} was off`,
        ),
      ),
    ),
  );

  multiButtonTopLeft.state.observe(
    offOrElse(`${p(multiButtonTopLeft)}`, (cause) =>
      setMain(moodLight, true, () =>
        l(
          `${cause} turned on ${p(moodLight)}, because ${p(allLights)} was off`,
        ),
      ),
    ),
  );

  multiButtonTopRight.state.observe(
    offOrElse(`${p(multiButtonTopRight)}`, (cause) =>
      setMain(ceilingLightPlus, true, () =>
        l(
          `${cause} turned on ${p(ceilingLightPlus)}, because ${p(allLights)} was off`,
        ),
      ),
    ),
  );

  multiButtonBottomLeft.state.observe(() => {
    l(`${p(multiButtonBottomLeft)} triggering sceneCycle to previous`);
    sceneCycle.previous();
  });

  multiButtonBottomRight.state.observe(() => {
    l(`${p(multiButtonBottomRight)} triggering sceneCycle to next`);
    sceneCycle.next();
  });

  heatLampButton.state.up(() =>
    flipMain(heatLamp, () =>
      l(
        `${p(heatLampButton)} ${heatLampButton.state.up.name} flipped ${p(heatLamp)}`,
      ),
    ),
  );

  heatLampButton.state.longPress(() =>
    setMain(allLights, false, () =>
      l(
        `${p(heatLampButton)} ${heatLampButton.state.longPress.name} turned off ${p(allLights)}`,
      ),
    ),
  );

  ionGeneratorButton.state.up(() =>
    flipMain(ionGenerator, () =>
      l(
        `${p(ionGeneratorButton)} ${ionGeneratorButton.state.up.name} flipped ${p(ionGenerator)}`,
      ),
    ),
  );

  ionGeneratorButton.state.longPress(() =>
    setMain(allLights, false, () =>
      l(
        `${p(ionGeneratorButton)} ${ionGeneratorButton.state.longPress.name} turned off ${p(allLights)}`,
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
    setMain(allLights, false, () =>
      l(
        `${p(nightLightButton)} ${nightLightButton.state.longPress.name} turned off ${p(allLights)}`,
      ),
    ),
  );

  standingLampButton.state.up(() =>
    flipMain(standingLamp, () =>
      l(
        `${p(standingLampButton)} ${standingLampButton.state.up.name} flipped ${p(standingLamp)}`,
      ),
    ),
  );

  standingLampButton.state.longPress(() =>
    setMain(allLights, false, () =>
      l(
        `${p(standingLampButton)} ${standingLampButton.state.longPress.name} turned off ${p(allLights)}`,
      ),
    ),
  );

  wallswitchBed.state.up(() =>
    flipMain(ceilingLight, () =>
      l(
        `${p(wallswitchBed)} ${wallswitchBed.state.up.name} flipped ${p(ceilingLight)}`,
      ),
    ),
  );

  wallswitchBed.state.longPress(() =>
    setMain(allLights, false, () =>
      l(
        `${p(wallswitchBed)} ${wallswitchBed.state.longPress.name} turned off ${p(allLights)}`,
      ),
    ),
  );

  wallswitchDoorLeft.state.up(() => {
    if (!getMain(allLights)) {
      setMain(onlyNightLight, true, () =>
        l(
          `${p(wallswitchDoorLeft)} ${wallswitchDoorLeft.state.up.name} turned on ${p(onlyNightLight)}, because ${p(allLights)} was off`,
        ),
      );

      return;
    }

    l(
      `${p(wallswitchDoorLeft)} ${wallswitchDoorLeft.state.up.name} triggering sceneCycle to previous`,
    );
    sceneCycle.previous();
  });

  wallswitchDoorLeft.state.longPress(() =>
    setMain(allLights, false, () =>
      l(
        `${p(wallswitchDoorLeft)} ${wallswitchDoorLeft.state.longPress.name} turned off ${p(allLights)}`,
      ),
    ),
  );

  wallswitchDoorMiddle.state.up(() => {
    if (getMain(allLights)) {
      setMain(allLights, false, () =>
        l(
          `${p(wallswitchDoorMiddle)} ${wallswitchDoorMiddle.state.up.name} turned off ${p(allLights)}, because ${p(allLights)} was on`,
        ),
      );

      return;
    }

    setMain(moodLight, true, () =>
      l(
        `${p(wallswitchDoorMiddle)} ${wallswitchDoorMiddle.state.up.name} turned on ${p(moodLight)}, because ${p(allLights)} was off`,
      ),
    );
  });

  wallswitchDoorMiddle.state.longPress(() =>
    setMain(allLights, false, () =>
      l(
        `${p(wallswitchDoorMiddle)} ${wallswitchDoorMiddle.state.longPress.name} turned off ${p(allLights)}`,
      ),
    ),
  );

  wallswitchDoorRight.state.up(() => {
    if (!getMain(allLights)) {
      setMain(ceilingLightPlus, true, () =>
        l(
          `${p(wallswitchDoorRight)} ${wallswitchDoorRight.state.up.name} turned on ${p(ceilingLightPlus)}, because ${p(allLights)} was off`,
        ),
      );

      return;
    }

    l(
      `${p(wallswitchDoorRight)} ${wallswitchDoorRight.state.up.name} triggering sceneCycle to next`,
    );

    sceneCycle.next();
  });

  wallswitchDoorRight.state.longPress(() =>
    setMain(allLights, false, () =>
      l(
        `${p(wallswitchDoorRight)} ${wallswitchDoorRight.state.longPress.name} turned off ${p(allLights)}`,
      ),
    ),
  );

  sceneCycle.observe((value) =>
    setMain(value, true, () => l(`sceneCycle triggering ${p(value)}`)),
  );

  for (const aScene of Object.values(scenes)) {
    aScene.main.state.observe((value, _observer, _changed, origin) => {
      if (!value) return;
      sceneCycle.set(aScene, origin);
    });
  }

  floorplanTracker.registerDoor('mrpelzBedroom', door_.open.state);
  floorplanTracker.registerLight('mrpelzBedroom', allLights.main.state);
};

export const mrpelzBedroom = {
  $: 'mrpelzBedroom' as const,
  $init,
  devices: deviceMap(devices),
  level: Level.ROOM as const,
  ...groups,
  ...instances,
  ...properties,
  ...scenes,
};
