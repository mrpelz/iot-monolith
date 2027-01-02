import { Agent, get } from 'node:https';

import { epochs } from '@mrpelz/modifiable-date';
import { ReadOnlyProxyObservable } from '@mrpelz/observable';
import { BooleanState } from '@mrpelz/observable/state';

import { getLocalHour } from '../../../lib/local-time.js';
import { makeCustomStringLogger } from '../../../lib/logging.js';
import { TCPClient } from '../../../lib/tcp-client.js';
import { bareDevice } from '../../../lib/tree/devices/bare-device.js';
import { ev1527WindowSensor } from '../../../lib/tree/devices/ev1527-window-sensor.js';
import { shelly1WithInput } from '../../../lib/tree/devices/shelly1.js';
import { deviceMap } from '../../../lib/tree/elements/device.js';
import { getter } from '../../../lib/tree/elements/getter.js';
import { notifier } from '../../../lib/tree/elements/notifier.js';
import { Level, ValueType } from '../../../lib/tree/main.js';
import { InitFunction } from '../../../lib/tree/operations/init.js';
import { makePathStringRetriever } from '../../../lib/tree/operations/introspection.js';
import {
  outputGrouping,
  scene,
  SceneMember,
} from '../../../lib/tree/properties/actuators.js';
import {
  door,
  lastChange,
  lastSeen,
} from '../../../lib/tree/properties/sensors.js';
import {
  Dryer,
  DryerRunMode,
  DryerStage,
  resolveDryerSelection,
  resolveDryerStatus,
} from '../../../lib/whirlpool/dryer.js';
import {
  resolveWasherSelection,
  resolveWasherStatus,
  WasherCycleStage,
  WasherRunMode,
  WashingMachine,
} from '../../../lib/whirlpool/washer.js';
import { context } from '../../context.js';
import { floorplanTracker } from '../../floorplan-tracker.js';
import { logger } from '../../logging.js';
import { notify } from '../../ntfy.js';
import { timeZone } from '../../timings.js';
import { ev1527Transport, rfBridge } from '../../tree/bridges.js';
import { automatedInputLogic } from '../../util.js';
import { trackedRoom } from '../floorplan-tracker.js';

const WASHER_DRYER_DEBUG_CONNECT = false;

const WIIM_OFFICE_BASE_URL = 'https://wiim-office.lan.wurstsalat.cloud';
const WASHER_DRYER_NOTIFICATION_URL = 'https://cdn.zeyel.net/washer_done.mp3';
const WASHER_DRYER_NOTIFICATION_LENGTH_MS = 45000;

/** no sound between 23:00 and 07:00 */
const isQuietTime = () => {
  const hour = getLocalHour(timeZone);

  return hour >= 23 || hour < 7;
};

const wiimOfficeVolumeUrl = new URL(
  '/httpapi.asp?command=setPlayerCmd:vol:30',
  WIIM_OFFICE_BASE_URL,
);

const wiimOfficePlayUrl = new URL(
  `/httpapi.asp?command=setPlayerCmd:play:${encodeURIComponent(WASHER_DRYER_NOTIFICATION_URL)}`,
  WIIM_OFFICE_BASE_URL,
);

const wiimOfficeStopUrl = new URL(
  '/httpapi.asp?command=setPlayerCmd:stop',
  WIIM_OFFICE_BASE_URL,
);

const agent = new Agent({
  rejectUnauthorized: false,
});

// without a listener for `error`, an unreachable device would end the process
const requestWiim = (url: URL) => {
  const request = get(url, { agent, timeout: epochs.second }, (response) =>
    response.resume(),
  );

  request.on('timeout', () => request.destroy(new Error('timed out')));
  request.on('error', (cause) =>
    logger.error(new Error(`cannot reach "${url.host}"`, { cause })),
  );
};

const washerSocket = new TCPClient(
  'storageroom-washerdryerbridge.lan.wurstsalat.cloud',
  1338,
  undefined,
  epochs.minute * 5,
);
const washerState = new WashingMachine(washerSocket);
const washerStateSelectionReadable = new ReadOnlyProxyObservable(
  washerState.selection,
  (message) => (message ? resolveWasherSelection(message) : null),
);
const washerStateStatusReadable = new ReadOnlyProxyObservable(
  washerState.status,
  (message) => (message ? resolveWasherStatus(message) : null),
);
const washerStateRunModeReadable = new ReadOnlyProxyObservable(
  washerState.runMode,
  (value) => (value === null ? null : WasherRunMode[value]),
);
const washerStateStageReadable = new ReadOnlyProxyObservable(
  washerState.stage,
  (value) => (value === null ? null : WasherCycleStage[value]),
);

const dryerSocket = new TCPClient(
  'storageroom-washerdryerbridge.lan.wurstsalat.cloud',
  1337,
  undefined,
  epochs.minute * 5,
);
const dryerState = new Dryer(dryerSocket);
const dryerStateSelectionReadable = new ReadOnlyProxyObservable(
  dryerState.selection,
  (message) => (message ? resolveDryerSelection(message) : null),
);
const dryerStateStatusReadable = new ReadOnlyProxyObservable(
  dryerState.status,
  (message) => (message ? resolveDryerStatus(message) : null),
);
const dryerStateRunModeReadable = new ReadOnlyProxyObservable(
  dryerState.runMode,
  (value) => (value ? DryerRunMode[value] : null),
);
const dryerStateStageReadable = new ReadOnlyProxyObservable(
  dryerState.stage,
  (value) => (value === null ? null : DryerStage[value]),
);

const washerDryerNotification = new BooleanState(false);
const dryerNotificationEnable = new BooleanState(true);
const washerNotificationEnable = new BooleanState(true);

export const devices = {
  ceilingLight: shelly1WithInput(
    'lighting' as const,
    'motion' as const,
    'storageroom-ceilinglight.lan.wurstsalat.cloud',
    context,
  ),
  doorSensor: ev1527WindowSensor(55_632, ev1527Transport, context),
  rfBridge,
  washerDryerBridge: bareDevice(
    'storageroom-washerdryerbridge.lan.wurstsalat.cloud',
    context,
    undefined,
    WASHER_DRYER_DEBUG_CONNECT || undefined,
  ),
};

export const instances = {
  wallswitch: devices.ceilingLight.button,
};

export const properties = {
  ceilingLight: devices.ceilingLight.relay,
  door: door(context, devices.doorSensor, undefined),
  dryer: {
    $: 'dryer' as const,
    isAntiCreaseTumbling: getter(
      ValueType.BOOLEAN,
      dryerState.isAntiCreaseTumbling,
    ),
    isBottomFilterNeedsCleaning: getter(
      ValueType.BOOLEAN,
      dryerState.isBottomFilterNeedsCleaning,
    ),
    isBottomFilterPresent: getter(
      ValueType.BOOLEAN,
      dryerState.isBottomFilterPresent,
    ),
    isDoorOpen: getter(ValueType.BOOLEAN, dryerState.isDoorOpen),
    isFinished: {
      lastSeen: lastSeen(context, dryerState.finished),
      main: notifier(ValueType.NULL, dryerState.finished),
    },
    isOn: getter(ValueType.BOOLEAN, dryerState.isOn),
    isRunning: getter(ValueType.BOOLEAN, dryerState.isRunning),
    isRunningExcludingFreshFinish: getter(
      ValueType.BOOLEAN,
      dryerState.isRunningExcludingFreshFinish,
    ),
    isSocketConnected: {
      lastChange: lastChange(context, dryerSocket.isConnected),
      main: getter(ValueType.BOOLEAN, dryerSocket.isConnected),
    },
    remainingMinutes: getter(ValueType.NUMBER, dryerState.remainingMinutes),
    runMode: getter(ValueType.NUMBER, dryerState.runMode),
    runModeReadable: getter(ValueType.STRING, dryerStateRunModeReadable),
    selection: getter(ValueType.RAW, dryerState.selection),
    selectionReadable: getter(ValueType.RAW, dryerStateSelectionReadable),
    stage: getter(ValueType.NUMBER, dryerState.stage),
    stageReadable: getter(ValueType.STRING, dryerStateStageReadable),
    status: getter(ValueType.RAW, dryerState.status),
    statusReadable: getter(ValueType.RAW, dryerStateStatusReadable),
  },
  motion: devices.ceilingLight.input,
  tracking: trackedRoom('storageRoom'),
  washer: {
    $: 'washer' as const,
    activity: getter(ValueType.RAW, washerState.activity),
    estimate: getter(ValueType.RAW, washerState.estimate),
    isDoorLocked: getter(ValueType.BOOLEAN, washerState.isDoorLocked),
    isDoorOpen: getter(ValueType.BOOLEAN, washerState.isDoorOpen),
    isFinished: {
      lastSeen: lastSeen(context, washerState.finished),
      main: notifier(ValueType.NULL, washerState.finished),
    },
    isOn: getter(ValueType.BOOLEAN, washerState.isOn),
    isRunning: getter(ValueType.BOOLEAN, washerState.isRunning),
    isRunningExcludingFreshFinish: getter(
      ValueType.BOOLEAN,
      washerState.isRunningExcludingFreshFinish,
    ),
    isSocketConnected: {
      lastChange: lastChange(context, washerSocket.isConnected),
      main: getter(ValueType.BOOLEAN, washerSocket.isConnected),
    },
    maxLoad: getter(ValueType.RAW, washerState.maxLoad),
    remainingMinutes: getter(ValueType.NUMBER, washerState.remainingMinutes),
    runMode: getter(ValueType.NUMBER, washerState.runMode),
    runModeReadable: getter(ValueType.STRING, washerStateRunModeReadable),
    selection: getter(ValueType.RAW, washerState.selection),
    selectionReadable: getter(ValueType.RAW, washerStateSelectionReadable),
    stage: getter(ValueType.NUMBER, washerState.stage),
    stageReadable: getter(ValueType.STRING, washerStateStageReadable),
    status: getter(ValueType.RAW, washerState.status),
    statusReadable: getter(ValueType.RAW, washerStateStatusReadable),
  },
};

export const groups = {
  allLights: outputGrouping(context, [properties.ceilingLight], 'lighting'),
};

export const logic = {
  ceilingLightLogic: automatedInputLogic(
    properties.ceilingLight,
    [properties.motion, properties.door],
    [instances.wallswitch],
    epochs.minute * 5,
  ),
};

export const scenes = {
  dryerNotificationEnable: scene(
    context,
    [new SceneMember(dryerNotificationEnable, true, false)],
    'automation',
    true,
  ),
  washerDryerNotification: scene(
    context,
    [new SceneMember(washerDryerNotification, true, false)],
    'notification',
  ),
  washerNotificationEnable: scene(
    context,
    [new SceneMember(washerNotificationEnable, true, false)],
    'automation',
    true,
  ),
};

const $init: InitFunction = (room, introspection) => {
  const { washerDryerBridge } = devices;
  const { ceilingLight, door: door_, motion } = properties;
  const { allLights } = groups;

  const p = makePathStringRetriever(introspection);
  const l = makeCustomStringLogger(
    logger.child({
      head: p(room),
    }),
    'logicReasoning',
  );

  if (context.connect || WASHER_DRYER_DEBUG_CONNECT) {
    washerDryerBridge.device.online.main.state.observe((isOnline) => {
      if (isOnline) {
        washerSocket.connect();
        dryerSocket.connect();

        return;
      }

      washerSocket.disconnect();
      dryerSocket.disconnect();
    });
  }

  washerSocket.isConnected.observe((online) => {
    l(`washerSocket ${online ? '' : 'dis'}connected`);
  });

  washerState.isDoorLocked.observe((value) => {
    l(`washerState isDoorLocked: ${value}`);
  });
  washerState.isDoorOpen.observe((value) => {
    l(`washerState isDoorOpen: ${value}`);
  });
  washerState.isOn.observe((value) => {
    l(`washerState isOn: ${value}`);
  });
  washerState.isRunning.observe((value) => {
    l(`washerState isRunning: ${value}`);
  });
  washerState.isRunningExcludingFreshFinish.observe((value) => {
    l(`washerState isRunningExcludingFreshFinish: ${value}`);
  });
  washerState.remainingMinutes.observe((value) => {
    l(`washerState remainingMinutes: ${value}`);
  });
  washerStateRunModeReadable.observe((value) => {
    l(`washerState runMode: ${value}`);
  });
  washerStateStageReadable.observe((value) => {
    l(`washerState stage: ${value}`);
  });

  dryerSocket.isConnected.observe((online) => {
    l(`dryerSocket ${online ? '' : 'dis'}connected`);
  });

  dryerState.isBottomFilterNeedsCleaning.observe((value) => {
    l(`dryerState isBottomFilterNeedsCleaning: ${value}`);
  });
  dryerState.isBottomFilterPresent.observe((value) => {
    l(`dryerState isBottomFilterPresent: ${value}`);
  });
  dryerState.isDoorOpen.observe((value) => {
    l(`dryerState isDoorOpen: ${value}`);
  });
  dryerState.isOn.observe((value) => {
    l(`dryerState isOn: ${value}`);
  });
  dryerState.isRunning.observe((value) => {
    l(`dryerState isRunning: ${value}`);
  });
  dryerState.isRunningExcludingFreshFinish.observe((value) => {
    l(`dryerState isRunningExcludingFreshFinish: ${value}`);
  });
  dryerState.remainingMinutes.observe((value) => {
    l(`dryerState remainingMinutes: ${value}`);
  });
  dryerStateRunModeReadable.observe((value) => {
    l(`dryerState runMode: ${value}`);
  });

  dryerNotificationEnable.observe((value, _observer, _changed, origin) => {
    if (value) return;

    washerDryerNotification.set(false, origin);
  });

  washerNotificationEnable.observe((value, _observer, _changed, origin) => {
    if (value) return;

    washerDryerNotification.set(false, origin);
  });

  door_.open.state.observe((value, _observer, _changed, origin) => {
    if (!value) return;

    washerDryerNotification.set(false, origin);
  });

  motion.state.observe((value, _observer, _changed, origin) => {
    if (!value) return;

    washerDryerNotification.set(false, origin);
  });

  washerState.finished.observe((_value, _observer, _changed, origin) => {
    // do not set notification when automation is disabled
    if (!washerNotificationEnable.value) return;

    notify(
      'Laundry Done',
      'The washing machine has finished its run.',
      'notificationWasherDone',
    );

    // do not set notification when ceiling light is on
    if (ceilingLight.main.setState.value) return;

    // do not run if night
    if (isQuietTime()) return;

    washerDryerNotification.set(true, origin);
  });

  dryerState.finished.observe((_value, _observer, _changed, origin) => {
    // do not set notification when automation is disabled
    if (!dryerNotificationEnable.value) return;

    notify(
      'Laundry Done',
      'The dryer has finished its run.',
      'notificationDryerDone',
    );

    // do not set notification when ceiling light is on and machine transitions to stopped
    if (ceilingLight.main.setState.value) return;

    // do not run if night
    if (isQuietTime()) return;

    washerDryerNotification.set(true, origin);
  });

  let notificationPlayTimeout: NodeJS.Timeout | undefined;

  washerDryerNotification.observe((value, _observer, _changed, origin) => {
    clearTimeout(notificationPlayTimeout);

    if (!value) {
      requestWiim(wiimOfficeStopUrl);
      return;
    }

    requestWiim(wiimOfficeVolumeUrl);
    requestWiim(wiimOfficePlayUrl);

    notificationPlayTimeout = setTimeout(
      () => washerDryerNotification.set(false, origin),
      WASHER_DRYER_NOTIFICATION_LENGTH_MS,
    );
  });

  floorplanTracker.registerDoor('storageRoom', door_.open.state);
  floorplanTracker.registerLight('storageRoom', allLights.main.state);
  floorplanTracker.registerMotion('storageRoom', motion.state);
};

export const storageRoom = {
  $: 'storageRoom' as const,
  $init,
  devices: deviceMap(devices),
  level: Level.ROOM as const,
  ...groups,
  ...instances,
  ...logic,
  ...properties,
  ...scenes,
};
