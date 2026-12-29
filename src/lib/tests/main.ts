import pretty from 'pino-pretty';

import { makeLogger } from '../logging.js';

export const logger = makeLogger([{ level: 'info', stream: pretty() }]);
