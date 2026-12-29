import { sleep } from '@mrpelz/misc-utils/sleep';

import { app, cleanup } from './app/app.js';
import { logger as globalLogger } from './app/logging.js';
import type { TSystem as TSystem_ } from './app/tree/system.js';

export type TSystem = TSystem_;

process.stdin.resume();

const logger = globalLogger.child({
  head: 'root',
});

logger.info('starting process');

const exit_ = (code: number) => {
  process.nextTick(() => {
    // eslint-disable-next-line unicorn/no-process-exit
    process.exit(code);
  });
};

let force = false;
const exit = async (code = 0) => {
  const wasForced = force;

  if (!force) {
    force = true;
    await cleanup?.();
  }

  process.removeListener('SIGINT', exit);
  process.removeListener('SIGTERM', exit);
  process.removeListener('SIGUSR1', exit);
  process.removeListener('SIGUSR2', exit);

  logger.info(
    () =>
      `${wasForced ? 'force-' : ''}stopping process with exit code "${code}"`,
  );

  exit_(code);
};

process.on('uncaughtException', async (cause) => {
  if (cause.message === 'aborted') return;

  const error = new Error(`uncaughtException\n  ${cause.message}`, { cause });

  logger.emergency(error);

  await sleep(5000);

  exit(1);
});

process.on('unhandledRejection', async (cause) => {
  if (!cause || !(cause instanceof Error) || cause.message === 'aborted') {
    return;
  }

  const error = new Error(
    `uncaughtRejection\n  ${cause instanceof Error ? cause.message : ''}`,
    { cause },
  );

  logger.emergency(error);

  await sleep(5000);

  exit(1);
});

const handleSignal = async (signal: string): Promise<void> => {
  logger.info(() => `received signal "${signal}"`);

  exit();
};

process.on('SIGINT', handleSignal);
process.on('SIGTERM', handleSignal);
process.on('SIGUSR1', handleSignal);
process.on('SIGUSR2', handleSignal);

app();
