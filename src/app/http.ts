/* eslint-disable @typescript-eslint/naming-convention */
import { describeRoute } from '@mrpelz/api-docs';
import { register } from 'prom-client';
import { Router } from 'websocket-express';

import { allowMethods } from '../lib/http/server.js';
import { version } from './environment.js';

/** what is asked by the infrastructure around the application */
export const generalRouter = new Router();

generalRouter.get('/health', (_request, response) => {
  response.type('text').send('ok\n');
});
describeRoute(generalRouter, 'get', '/health', {
  responses: { 200: { contentType: 'text/plain', description: '`ok`' } },
  summary: 'whether requests are answered',
});

generalRouter.get('/metrics', async (_request, response) => {
  // `send` would change the type, which Prometheus is strict about
  response.set('content-type', register.contentType);
  response.end(await register.metrics());
});
describeRoute(generalRouter, 'get', '/metrics', {
  responses: {
    200: { contentType: 'text/plain', description: 'format of Prometheus' },
  },
  summary: 'metrics for Prometheus',
});

generalRouter.get('/version', (_request, response) => {
  response.type('text').send(version);
});
describeRoute(generalRouter, 'get', '/version', {
  responses: {
    200: { contentType: 'text/plain', description: 'e.g. `11.1.0`' },
  },
  summary: 'running version',
});

// browsers ask for it on their own, not worth an error
generalRouter.get('/favicon.ico', (_request, response) => {
  response.status(404).end();
});
describeRoute(generalRouter, 'get', '/favicon.ico', null);

generalRouter.all(['/health', '/metrics', '/version'], allowMethods('GET'));
