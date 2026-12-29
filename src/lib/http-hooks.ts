import { AnyWritableObservable } from '@mrpelz/observable';
import { NullState } from '@mrpelz/observable/state';
import { Response, text } from 'express';
import validate from 'express-zod-safe';
import { Router } from 'websocket-express';
import { z } from 'zod';

import {
  BadRequestError,
  MethodNotAllowedError,
  NotFoundError,
} from './http/error.js';
import { allowMethods } from './http/server.js';
import { Json } from './http/validation.js';
import { isValueType } from './tree/main.js';
import {
  InteractionType,
  Serialization,
  valueTypeDescription,
} from './tree/operations/serialization.js';

const PATH_HOOKS = '/hooks';

const USAGE = [
  '# How to Use',
  '* GET request, if no value is to be written',
  '* supply an interaction’s UUID via the "id" query parameter',
  '* value is returned as a single-value JSON-string',
  '* optionally, set the query parameter "follow=1" to keep the response open and feed value updates by line',
  '',
  '## writing a value',
  '* POST request',
  '* add a single-value JSON-string to the request body',
];

const Query = z.object({
  follow: z.stringbool().default(false),
  id: z.string().optional(),
});

export const httpHooks = (serialization: Serialization<object>): Router => {
  const getInteraction = (id: string | undefined) => {
    if (!id) {
      throw new BadRequestError(
        'no "id" query parameter provided',
        undefined,
        USAGE,
      );
    }

    const interaction = serialization.interaction(id);
    if (!interaction) {
      throw new NotFoundError(`no interaction with UUID "${id}"`);
    }

    return interaction;
  };

  const sendValue = (
    { state }: ReturnType<typeof getInteraction>,
    follow: boolean,
    response: Response,
  ) => {
    response.type('text');

    if ('value' in state) {
      response.write(`${JSON.stringify(state.value)}\n`);
    }

    if (!follow) {
      response.end();

      return;
    }

    const observer = state.observe((value) =>
      response.write(`${JSON.stringify(value)}\n`),
    );
    response.on('close', () => observer.remove());
  };

  const router = new Router();

  router.get(
    PATH_HOOKS,
    validate({ query: Query }),
    ({ query: { follow, id } }, response) =>
      sendValue(getInteraction(id), follow, response),
  );

  router.post(
    PATH_HOOKS,
    // no matter which type is sent along, e.g. by curl
    text({ type: () => true }),
    validate({ body: Json, query: Query }),
    ({ body, query: { follow, id } }, response) => {
      const interaction = getInteraction(id);
      const { state, type, valueType } = interaction;

      if (type !== InteractionType.COLLECT) {
        throw new MethodNotAllowedError(`"${id}" cannot be written`);
      }

      const isNull = body === null && interaction.isNullable;
      if (!isNull && !isValueType(body, valueType)) {
        throw new BadRequestError(
          `"${id}" needs a value of type "${valueTypeDescription[valueType]}", not "${typeof body}"`,
        );
      }

      (state as AnyWritableObservable<unknown> | NullState<unknown>).set(body);

      sendValue(interaction, follow, response);
    },
  );
  router.all(PATH_HOOKS, allowMethods('GET', 'POST'));

  return router;
};
