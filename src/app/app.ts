/* eslint-disable @typescript-eslint/ban-ts-comment */
// import { ensureKeys } from '@mrpelz/misc-utils/oop';
import { collectDefaultMetrics, register } from 'prom-client';

import { WebApi } from '../lib/api/main.js';
import { httpHooks } from '../lib/http-hooks.js';
import { HttpServer } from '../lib/http-server.js';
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
import { notify } from './ntfy.js';

export let cleanup: (() => Promise<void>) | undefined;

export const app = async (): Promise<void> => {
  collectDefaultMetrics();

  const { version } = await import('./environment.js');
  const {
    httpLogHandler,
    logger,
    logicReasoningLevel,
    logicReasoningOutput,
    virtualOutput,
  } = await import('./logging.js');
  const { persistence } = await import('./persistence.js');

  const { system: _system } = await import('./tree/system.js');

  const log = logger.getInput({ head: 'app' });
  log.log(logicReasoningLevel, () => 'logicReasoning log beginning');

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

  const httpServer = new HttpServer(logger, port);

  // @ts-ignore
  const webApi = new WebApi(logger, httpServer, serialization);
  metrics.addMetric(
    'webApi_streamCount',
    webApi.streamCount,
    undefined,
    'number of connected clients to webApi stream WebSocket',
  );

  httpHooks(logger, httpServer, serialization);

  httpServer.listen();

  httpServer.route('/log', httpLogHandler(virtualOutput));
  httpServer.route('/logic-reasoning', httpLogHandler(logicReasoningOutput));

  httpServer.route('/metrics', async ({ response, utils }) => {
    if (utils.constrainMethod('GET')) return;

    response.setHeader('content-type', 'text/plain;charset=utf-8');
    response.end(await register.metrics());
  });

  httpServer.route('/version', ({ response, utils }) => {
    if (utils.constrainMethod('GET')) return;

    if (!version) {
      utils.internalServerError('no version found in package.json');
      return;
    }

    response.setHeader('content-type', 'text/plain;charset=utf-8');
    response.end(version);
  });
  httpServer.route('/health', ({ response, utils }) => {
    if (utils.constrainMethod('GET')) return;

    response.setHeader('content-type', 'text/plain;charset=utf-8');
    response.end('ok\n');
  });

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
