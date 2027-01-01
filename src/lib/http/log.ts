/* eslint-disable @typescript-eslint/naming-convention */
import { describeRoute } from '@mrpelz/api-docs';
import validate from 'express-zod-safe';
import { Router } from 'websocket-express';
import { z } from 'zod';

import { LogMemory } from '../logging.js';
import { errorContent } from './docs.js';
import { InternalServerError } from './error.js';
import { allowMethods } from './server.js';

const Entries = z.array(
  z.tuple([
    z.uuid().meta({ description: 'id, can be used as `cursor`' }),
    z.object({
      body: z.string().meta({ description: 'message' }),
      date: z.object({
        date: z.string().meta({ description: 'readable local time' }),
        epoch: z.int().meta({ description: 'ms since epoch' }),
      }),
      head: z.string().optional().meta({ description: 'who has written it' }),
      level: z
        .int()
        .min(0)
        .max(7)
        .meta({ description: 'syslog level, from 0 (emergency) to 7 (debug)' }),
      stack: z
        .string()
        .optional()
        .meta({ description: 'stack of an error and its causes' }),
    }),
  ]),
);

const documentation = {
  query: z.object({
    cursor: z.string().optional().meta({
      description: 'id of an entry, only those after it are returned',
    }),
  }),
  responses: {
    200: { description: 'entries, the latest one last', schema: Entries },
    500: errorContent(
      '`cursor` is unknown, e.g. because the application was restarted',
    ),
  },
};

/**
 * iot-webinterface starts anew if it gets the status 500. This happens whenever
 * the application was restarted, so there is nothing wrong with it.
 */
class UnknownCursorError extends InternalServerError {
  readonly level = 'info';
  readonly name = 'UnknownCursorError';
}

const getEntries = (memory: LogMemory, cursor: string | undefined) => {
  try {
    return memory.getEntries(cursor);
  } catch (error) {
    throw new UnknownCursorError('error retrieving logs', { cause: error });
  }
};

/** Offers what is kept in `memory`. */
export const logRouter = (
  path: string,
  description: { id: string; summary: string },
  memory: LogMemory,
  timeZone?: string,
): Router => {
  const router = new Router();

  router.get(path, validate(documentation), ({ query }, response) => {
    response.json(
      getEntries(memory, query.cursor).map(([id, { date, ...entry }]) => [
        id,
        {
          date: {
            date: date.toLocaleString('de-DE', { timeZone }),
            epoch: date.getTime(),
          },
          ...entry,
        },
      ]),
    );
  });
  router.all(path, allowMethods('GET'));
  describeRoute(router, 'get', path, {
    ...documentation,
    ...description,
    group: 'log',
  });

  return router;
};
