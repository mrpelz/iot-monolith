import { z } from 'zod';

import { connect, connectExcept, isProd, version } from './environment.js';
import { primaryLevel } from './logging.js';

/**
 * Only what stays the same as long as the application runs. Everything which
 * changes is covered by metrics.
 */
export const Diagnostics = z.object({
  connect: z
    .boolean()
    .meta({ description: 'whether devices are connected to' }),
  connectExcept: z
    .array(z.string())
    .meta({ description: 'hosts which are not connected to nevertheless' }),
  isProduction: z.boolean(),
  logLevel: z
    .string()
    .meta({ description: 'least important level written to stdout' }),
  node: z.string().meta({ description: 'version of Node.js' }),
  startedAt: z.iso.datetime(),
  version: z.string(),
});

export const diagnostics: z.infer<typeof Diagnostics> = {
  connect,
  connectExcept,
  isProduction: isProd,
  logLevel: primaryLevel,
  node: process.version,
  startedAt: new Date(performance.timeOrigin).toISOString(),
  version,
};
