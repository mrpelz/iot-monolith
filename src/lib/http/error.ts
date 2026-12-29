import { ErrorRequestHandler } from 'express';
import { ErrorRequestHandler as ValidationErrorRequestHandler } from 'express-zod-safe';
import { z } from 'zod';

import { Level } from '../logging.js';

/** An error which knows how to answer the request it happened in. */
export class HttpError extends Error {
  readonly code: number = 500;
  readonly head: string = 'Internal Server Error';
  /** how to log it */
  readonly level: Level = 'error';
  readonly name: string = 'HttpError';

  constructor(
    message?: string,
    options?: ErrorOptions,
    /** further information for the client */
    readonly data: object = {},
  ) {
    super(message, options);
  }
}

export class InternalServerError extends HttpError {
  readonly name: string = 'InternalServerError';
}

export class BadRequestError extends HttpError {
  readonly code = 400;
  readonly head = 'Bad Request';
  readonly level = 'notice';
  readonly name = 'BadRequestError';
}

export class NotFoundError extends HttpError {
  readonly code = 404;
  readonly head = 'Not Found';
  readonly level = 'notice';
  readonly name = 'NotFoundError';
}

export class MethodNotAllowedError extends HttpError {
  readonly code = 405;
  readonly head = 'Method Not Allowed';
  readonly level = 'notice';
  readonly name = 'MethodNotAllowedError';
}

export class UpgradeRequiredError extends HttpError {
  readonly code = 426;
  readonly head = 'Upgrade Required';
  readonly level = 'notice';
  readonly name = 'UpgradeRequiredError';
}

/** for requests which do not match their schema */
export const validationErrorHandler: ValidationErrorRequestHandler = (
  errors,
  _request,
  _response,
  next,
) => {
  next(
    new BadRequestError(
      errors
        .map(({ errors: error, type }) => `${type}: ${z.prettifyError(error)}`)
        .join('\n'),
      undefined,
      errors.map(({ errors: error, type }) => ({
        error: z.treeifyError(error),
        type,
      })),
    ),
  );
};

const getHttpError = (error: unknown): HttpError => {
  if (error instanceof HttpError) return error;

  // express rejects some requests on its own, e.g. if the body is too large
  if (error instanceof Error && 'status' in error) {
    const { message, status } = error;

    if (status === 404) return new NotFoundError(message, { cause: error });
    if (typeof status === 'number' && status < 500) {
      return new BadRequestError(message, { cause: error });
    }
  }

  return new InternalServerError('error handling request', { cause: error });
};

const getErrorChain = (error: unknown): string[] =>
  error instanceof Error ? [...getErrorChain(error.cause), error.message] : [];

/** Answers with what went wrong as JSON. */
export const errorHandler: ErrorRequestHandler = (
  error,
  _request,
  response,
  next,
) => {
  const httpError = getHttpError(error);
  const { code, data, head, message, name } = httpError;

  // `pino-http` logs it together with the request
  response.err = httpError;

  // too late for another answer, express closes the connection instead
  if (response.headersSent) {
    next(error);

    return;
  }

  response.status(code).json({
    code,
    data,
    errorChain: getErrorChain(httpError),
    head,
    message,
    name,
  });
};
