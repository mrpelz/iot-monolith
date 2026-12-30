import validate from 'express-zod-safe';
import { Router } from 'websocket-express';
import { z } from 'zod';

import { LogMemory } from '../logging.js';
import { InternalServerError } from './error.js';
import { allowMethods } from './server.js';

const Query = z.object({
  /** id of an entry, only those after it are returned */
  cursor: z.string().optional(),
});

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
  memory: LogMemory,
  timeZone?: string,
): Router => {
  const router = new Router();

  router.get(path, validate({ query: Query }), ({ query }, response) => {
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

  return router;
};
