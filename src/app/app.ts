// import { ensureKeys } from '@mrpelz/misc-utils/oop';
import { Observable } from '@mrpelz/observable';
import { collectDefaultMetrics } from 'prom-client';

import { WebApi } from '../lib/api/main.js';
import { docsRouter } from '../lib/http/docs.js';
import { logRouter } from '../lib/http/log.js';
import { startHttpServer } from '../lib/http/server.js';
import { httpHooks } from '../lib/http-hooks.js';
// import {
//   anyBoolean,
//   excludePattern,
//   Level,
//   levelObjectMatch,
//   match,
// } from '../lib/tree/main.js';
import { init } from '../lib/tree/operations/init.js';
import { Introspection } from '../lib/tree/operations/introspection.js';
import { Serialization } from '../lib/tree/operations/serialization.js';
import { isProd, port } from './environment.js';
import { generalRouter } from './http.js';
import { notify } from './ntfy.js';

export let cleanup: (() => Promise<void>) | undefined;

export const app = async (): Promise<void> => {
  collectDefaultMetrics();

  const { version } = await import('./environment.js');
  const { countedLevels, counter, logger, logicReasoningMemory, memory } =
    await import('./logging.js');
  const { persistence } = await import('./persistence.js');
  const { timeZone } = await import('./timings.js');

  const { system: _system } = await import('./tree/system.js');

  const log = logger.child({ head: 'app' });
  log.logicReasoning('logicReasoning log beginning');

  const system = await _system;

  const introspection = new Introspection(system);

  init(system, introspection);

  const { attachMetrics, metrics } = await import('./metrics.js');
  attachMetrics(introspection);

  const serialization = new Serialization(system, introspection);

  // // eslint-disable-next-line no-console
  // serialization.updates.observe((value) => console.log(value));

  // // eslint-disable-next-line no-console
  // console.log(JSON.stringify(serialization.tree, undefined, 2));

  // // eslint-disable-next-line @typescript-eslint/no-unused-vars
  // const lightingOn = match(
  //   { topic: 'lighting' as const },
  //   excludePattern,
  //   system,
  // ).flatMap((child) => match({ name: 'on' as const }, excludePattern, child));

  // const roomDevices = match(
  //   {
  //     $: 'livingRoom' as const,
  //     level: Level.ROOM as const,
  //   },
  //   excludePattern,
  //   system,
  // ).flatMap((child) =>
  //   match(levelObjectMatch[Level.DEVICE], excludePattern, child, 5),
  // );

  // const [firstDevice] = roomDevices;
  // if (firstDevice) {
  //   // eslint-disable-next-line no-console
  //   console.log(ensureKeys(firstDevice, 'identifier').$);
  // }

  // // eslint-disable-next-line no-console
  // console.log(roomDevices.map((device) => device));

  // const [testRoom] = match({ $: 'testRoom' as const }, excludePattern, system);
  // const [lol] = match({ lol: anyBoolean }, undefined, testRoom, 5);
  // // eslint-disable-next-line no-console
  // console.log(testRoom?.$, lol?.lol);

  // const [sunElevation] = match(
  //   { $: 'sunElevation' as const },
  //   excludePattern,
  //   system,
  // );

  // if (sunElevation) {
  //   // eslint-disable-next-line no-console
  //   console.log(
  //     introspection.getObject(sunElevation)?.id,
  //     (() => {
  //       const o = introspection.getObject(sunElevation.isDay)?.mainReference
  //         ?.parent;

  //       if (!o) return undefined;
  //       return introspection.getObject(o)?.id;
  //     })(),
  //   );
  // }

  // // eslint-disable-next-line no-console
  // console.log(
  //   system.wurstHome.sonninstraße16.firstFloor.testRoom.temperature.main.unit,
  //   // @ts-ignore
  //   serialization.tree.wurstHome.sonninstraße16.firstFloor.testRoom.temperature
  //     .main.unit,
  // );

  // serialization.inject(['fc604c87-a64c-5b70-8595-ae9a407cfe84', null]);

  const webApi = new WebApi(logger, serialization);
  metrics.addMetric(
    'webApi_streamCount',
    webApi.streamCount,
    undefined,
    'number of connected clients to webApi stream WebSocket',
  );

  metrics.addMetric(
    'version_info',
    new Observable(1),
    { version },
    'running version, always 1',
  );

  metrics.addMetric(
    'persistence_lastPersisted',
    persistence.lastPersisted,
    undefined,
    'when were values last persisted?',
  );

  for (const level of countedLevels) {
    metrics.addMetric(
      'log_messages',
      counter.getCount(level),
      { level },
      'number of log messages since start',
    );
  }

  startHttpServer(
    logger,
    port,
    [
      generalRouter,
      webApi.router,
      httpHooks(serialization),
      logRouter(
        '/log',
        {
          id: 'getLog',
          summary: 'log messages in memory',
        },
        memory,
        timeZone,
      ),
      logRouter(
        '/logic-reasoning',
        {
          id: 'getLogicReasoning',
          summary: 'why automations did something, or did not',
        },
        logicReasoningMemory,
        timeZone,
      ),
      docsRouter(logger, {
        description:
          'Interactions are the values of the hierarchy (`/api/hierarchy`), each of them has an id. Methods which are not available are answered with status 405.',
        title: 'iot-monolith',
        version,
      }),
    ],
    ['/health', '/log', '/logic-reasoning', '/metrics'],
  );

  cleanup = async () => {
    persistence.persist();

    log.info(() => 'cleaned up successfully');
  };

  await persistence.restore();

  log.info(() => `started up successfully; version: ${version}`);

  if (isProd) {
    notify(
      'iot-monolith Started',
      `iot-monolith@${version} started up successfully in ${isProd ? 'production' : 'development'} environment`,
      'notificationIotMonolithStartup',
    );
  }
};
