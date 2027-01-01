/* eslint-disable @typescript-eslint/naming-convention */
import { describeRoute } from '@mrpelz/api-docs';
import { Observable, ReadOnlyObservable } from '@mrpelz/observable';
import { Timer } from '@mrpelz/observable/timer';
import { Router } from 'websocket-express';
import { WebSocket } from 'ws';
import { z } from 'zod';

import { errorContent } from '../http/docs.js';
import { UpgradeRequiredError } from '../http/error.js';
import { allowMethods } from '../http/server.js';
import { Logger } from '../logging.js';
import { Serialization } from '../tree/operations/serialization.js';
import { Json } from '../validation.js';

export const WEB_API_UUID = 'c4218bec-e940-4d68-8807-5c43b2aee27b';

const PATH_HIERARCHY = '/api/hierarchy';
const PATH_STREAM = '/api/stream';
const PATH_VALUES = '/api/values';

const WEBSOCKET_PING_INTERVAL = 5000;

const StreamQuery = z.object({
  count: z.stringbool().default(true).meta({
    description: 'whether the client is counted as one which is connected',
  }),
});

const Update = z
  .tuple([z.string(), z.unknown()])
  .meta({ description: 'id of an interaction and its new value' });
const StreamMessage = Json.pipe(Update);

const Hierarchy = z
  .looseObject({
    $id: z.string(),
    $path: z.array(z.union([z.string(), z.number()])).optional(),
  })
  .meta({ description: 'an object of the hierarchy, with others inside' });

const Values = z
  .record(z.string(), z.unknown())
  .meta({ description: 'value of each interaction by its id' });

export class WebApi {
  private readonly _log: Logger;
  private readonly _streamCount = new Observable(0);

  readonly router = new Router();
  readonly streamCount = new ReadOnlyObservable(this._streamCount);

  constructor(
    logger: Logger,
    private readonly _serialization: Serialization<object>,
  ) {
    this._log = logger.child({ head: this.constructor.name });

    // it never changes
    const hierarchy = JSON.stringify(_serialization.tree);

    this.router.get(PATH_HIERARCHY, (_request, response) => {
      response.type('json').send(hierarchy);
    });
    this.router.all(PATH_HIERARCHY, allowMethods('GET'));
    describeRoute(this.router, 'get', PATH_HIERARCHY, {
      group: 'api',
      id: 'getHierarchy',
      responses: { 200: { description: 'hierarchy', schema: Hierarchy } },
      summary: 'everything there is, without values',
    });

    this.router.get(PATH_VALUES, (_request, response) => {
      response.json(this._getValues());
    });
    this.router.all(PATH_VALUES, allowMethods('GET'));
    describeRoute(this.router, 'get', PATH_VALUES, {
      group: 'api',
      id: 'getValues',
      responses: { 200: { description: 'values', schema: Values } },
      summary: 'current values of all interactions',
    });

    this.router.ws(PATH_STREAM, async ({ query }, response) => {
      const { data, success } = StreamQuery.safeParse(query);
      if (!success) {
        response.reject(400);

        return;
      }

      this._handleStream(await response.accept(), data.count);
    });
    this.router.get(PATH_STREAM, () => {
      throw new UpgradeRequiredError('only available as WebSocket');
    });
    this.router.all(PATH_STREAM, allowMethods('GET'));
    describeRoute(this.router, 'get', PATH_STREAM, {
      group: 'api',
      id: 'getStream',
      responses: { 426: errorContent('only available as WebSocket') },
      summary: 'WebSocket, see the AsyncAPI document',
    });
    describeRoute(this.router, 'ws', PATH_STREAM, {
      description:
        'Clients which do not answer a ping for 25 seconds are disconnected.',
      group: 'api',
      id: 'streamValues',
      query: StreamQuery,
      receives: {
        ping: {
          contentType: 'text/plain',
          description: `\`${WEB_API_UUID}\`, answered with the same`,
        },
        set: { description: 'write an interaction', schema: Update },
      },
      sends: {
        pong: {
          contentType: 'text/plain',
          description: `\`${WEB_API_UUID}\`, as answer to the same`,
        },
        update: {
          description: `an interaction has a new value; \`${WEB_API_UUID}\` as id is the number of connected clients`,
          schema: Update,
        },
      },
      summary: 'values of all interactions in real time',
    });
  }

  private _getValues() {
    return {
      [WEB_API_UUID]: this._streamCount.value,
      ...Object.fromEntries(
        Array.from(this._serialization.interactions).map(
          ([key, { state }]) =>
            [key, 'value' in state ? state.value : null] as const,
        ),
      ),
    };
  }

  private _handleMessage(ws: WebSocket, message: string) {
    if (message === WEB_API_UUID) {
      ws.send(WEB_API_UUID);

      return;
    }

    const { data, error } = StreamMessage.safeParse(message);
    if (error) {
      this._log.info(() => `ignoring message: ${z.prettifyError(error)}`);

      return;
    }

    try {
      this._serialization.inject(data);
    } catch (error_) {
      if (error_ instanceof Error) this._log.error(error_);
    }
  }

  private _handleStream(ws: WebSocket, isCounted: boolean) {
    // e.g. a malformed frame, `ws` closes the connection by itself afterwards
    ws.on('error', (error) => this._log.warning(error));
    ws.on('message', (data) => this._handleMessage(ws, data.toString()));

    const observers = [
      this._streamCount.observe((value) =>
        ws.send(JSON.stringify([WEB_API_UUID, value])),
      ),
      this._serialization.updates.observe((update) =>
        ws.send(JSON.stringify(update)),
      ),
    ];

    if (isCounted) this._streamCount.set(this._streamCount.value + 1);

    // clients answer by themselves, those who do not are gone
    const ping = setInterval(() => ws.ping(), WEBSOCKET_PING_INTERVAL);
    const pongTimer = new Timer(WEBSOCKET_PING_INTERVAL * 5);
    pongTimer.observe(() => ws.terminate());
    pongTimer.start();
    ws.on('pong', () => pongTimer.start());

    ws.on('close', () => {
      clearInterval(ping);
      pongTimer.stop();

      for (const observer of observers) observer.remove();

      if (isCounted) this._streamCount.set(this._streamCount.value - 1);
    });
  }
}
