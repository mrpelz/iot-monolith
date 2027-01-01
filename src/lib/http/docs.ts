/* eslint-disable @typescript-eslint/naming-convention */
import {
  Content,
  describeRoute,
  findProblems,
  makeAsyncApi,
  makeOpenApi,
} from '@mrpelz/api-docs';
import { Router } from 'websocket-express';
import { z } from 'zod';

import { Logger } from '../logging.js';
import { allowMethods } from './server.js';

const PATH_ASYNCAPI = '/asyncapi.json';
const PATH_OPENAPI = '/openapi.json';

/** what `errorHandler` answers with */
const ErrorBody = z
  .object({
    code: z.int().meta({ description: 'same as the status' }),
    data: z.unknown().meta({ description: 'further information' }),
    errorChain: z
      .array(z.string())
      .meta({ description: 'messages of all causes, the innermost one first' }),
    head: z.string().meta({ description: 'description of the status' }),
    message: z.string(),
    name: z.string().meta({ description: 'type of the error' }),
  })
  .meta({ id: 'Error' });

/** description of an error, for `responses` */
export const errorContent = (description: string): Content => ({
  description,
  schema: ErrorBody,
});

/**
 * Describes the API of the application it is used in, with everything which is
 * registered when a document is requested for the first time. Routes without a
 * description are logged then.
 */
export const docsRouter = (
  logger: Logger,
  info: { description: string; title: string; version: string },
): Router => {
  const log = logger.child({ head: 'docsRouter' });

  let asyncApi: ReturnType<typeof makeAsyncApi> | undefined;
  let openApi: ReturnType<typeof makeOpenApi> | undefined;

  const router = new Router();

  router.get(PATH_ASYNCAPI, ({ app }, response) => {
    asyncApi ??= makeAsyncApi(app.router, info);
    response.json(asyncApi);
  });
  router.all(PATH_ASYNCAPI, allowMethods('GET'));
  describeRoute(router, 'get', PATH_ASYNCAPI, {
    group: 'documentation',
    id: 'getAsyncApi',
    responses: {
      200: {
        description: 'AsyncAPI document',
        schema: z.looseObject({ asyncapi: z.string() }),
      },
    },
    summary: 'description of all WebSockets',
  });

  router.get(PATH_OPENAPI, ({ app }, response) => {
    if (!openApi) {
      for (const problem of findProblems(app.router)) log.warning(problem);

      openApi = makeOpenApi(app.router, info);
    }

    response.json(openApi);
  });
  router.all(PATH_OPENAPI, allowMethods('GET'));
  describeRoute(router, 'get', PATH_OPENAPI, {
    group: 'documentation',
    id: 'getOpenApi',
    responses: {
      200: {
        description: 'this document',
        schema: z.looseObject({ openapi: z.string() }),
      },
    },
    summary: 'description of everything but WebSockets',
  });

  return router;
};
