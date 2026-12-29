import { Server } from 'node:http';

import { RequestHandler } from 'express';
import { setGlobalOptions } from 'express-zod-safe';
import { Level as PinoLevel, Logger as PinoLogger } from 'pino';
import { pinoHttp } from 'pino-http';
import { Router, WebSocketExpress } from 'websocket-express';

import { Level, Logger } from '../logging.js';
import {
  errorHandler,
  HttpError,
  MethodNotAllowedError,
  NotFoundError,
  validationErrorHandler,
} from './error.js';

setGlobalOptions({ handler: validationErrorHandler });

const logRequests = (logger: Logger, polledPaths: string[]) =>
  pinoHttp({
    customErrorMessage: ({ method, url }, { statusCode }, { message }) =>
      `${method} ${url}: ${statusCode} (${message})`,
    customLogLevel: ({ url }, { err }) => {
      if (err instanceof HttpError) return err.level;

      const [path = ''] = url?.split('?') ?? [];
      return polledPaths.includes(path) ? 'silent' : 'info';
    },
    customSuccessMessage: ({ method, url }, { statusCode }) =>
      `${method} ${url}: ${statusCode}`,
    logger: logger as unknown as PinoLogger<Exclude<Level, PinoLevel>>,
    // headers are left out on purpose, they contain cookies
    serializers: {
      req: ({ method, remoteAddress, url }) => ({ method, remoteAddress, url }),
      res: ({ statusCode }) => ({ statusCode }),
    },
  });

/** goes after the handlers of a path, for all methods without a handler */
export const allowMethods =
  (...methods: string[]): RequestHandler =>
  (_request, response) => {
    response.set('allow', methods.join(', '));

    throw new MethodNotAllowedError(
      `only available via these methods: ${methods.join(', ')}`,
    );
  };

/**
 * `polledPaths` are requested every few seconds, so these requests are only
 * logged if something goes wrong
 */
export const startHttpServer = (
  logger: Logger,
  port: number,
  routers: Router[],
  polledPaths: string[],
): Server => {
  const log = logger.child({ head: 'HttpServer' });

  const app = new WebSocketExpress();
  // it would hash every answer
  app.disable('etag');
  app.disable('x-powered-by');

  app.useHTTP(logRequests(log, polledPaths));
  for (const router of routers) app.use(router);

  app.useHTTP(() => {
    throw new NotFoundError('resource could not be found');
  });
  app.useHTTP(errorHandler);

  // Without `app.listen` on purpose: it would only tell its callback if the
  // port is in use, this way the process ends.
  const server = app.createServer();
  server.listen(port);
  log.info(`listen on port ${port}`);

  return server;
};
