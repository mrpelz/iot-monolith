import { makeLogger } from '../lib/logging.js';
import { Metrics } from '../lib/metrics.js';
import { Persistence } from '../lib/persistence.js';
import { Schedule } from '../lib/schedule.js';
import { Context } from '../lib/tree/context.js';

/** Nothing is connected, logged or stored, schedules never run. */
export const makeContext = (): Context => {
  const logger = makeLogger([]);
  const schedule = new Schedule(logger, () => null, false);

  return {
    connect: false,
    connectExcept: [],
    logger,
    metrics: new Metrics(logger),
    persistence: new Persistence('', schedule, logger),
    timings: { default: [schedule, 0] },
  };
};
