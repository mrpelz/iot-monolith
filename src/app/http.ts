import { register } from 'prom-client';
import { Router } from 'websocket-express';

import { allowMethods } from '../lib/http/server.js';
import { version } from './environment.js';

/** what is asked by the infrastructure around the application */
export const generalRouter = new Router();

generalRouter.get('/health', (_request, response) => {
  response.type('text').send('ok\n');
});

generalRouter.get('/metrics', async (_request, response) => {
  // `send` would change the type, which Prometheus is strict about
  response.set('content-type', register.contentType);
  response.end(await register.metrics());
});

generalRouter.get('/version', (_request, response) => {
  response.type('text').send(version);
});

// browsers ask for it on their own, not worth an error
generalRouter.get('/favicon.ico', (_request, response) => {
  response.status(404).end();
});

generalRouter.all(['/health', '/metrics', '/version'], allowMethods('GET'));
