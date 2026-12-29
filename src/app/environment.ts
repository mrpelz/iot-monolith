/* eslint-disable @typescript-eslint/naming-convention */
import { createRequire } from 'node:module';

import { z } from 'zod';

const nodeRequire = createRequire(import.meta.url);

export const { version } = z
  .object({ version: z.string() })
  .parse(nodeRequire('../../package.json'));

const Environment = z.object({
  CONNECT: z.stringbool().default(false),
  /** comma-separated */
  CONNECT_EXCEPT: z
    .string()
    .transform((value) => value.split(','))
    .default([]),
  /** set by systemd if stdout is connected to journald */
  JOURNAL_STREAM: z.string().optional(),
  /** from 0 (emergency) to 7 (debug) */
  LOG_LEVEL: z.coerce.number().int().min(0).max(7).optional(),
  LOG_TELEGRAM: z.stringbool().default(false),
  NODE_ENV: z.string().optional(),
  PERSISTENCE_PATH: z.string(),
  PJLINK_PASSWORD: z.string().optional(),
  PORT: z.coerce.number().int().min(1).max(65_535).default(1337),
  /** detected from the terminal if left out */
  STDOUT_PRETTIFY: z.stringbool().optional(),
  TELEGRAM_TOKEN: z.string().optional(),
});

const environment = (() => {
  const { data, error } = Environment.safeParse(
    // set to nothing means the same as not set
    Object.fromEntries(
      Object.entries(process.env).filter(([, value]) => value),
    ),
  );
  if (data) return data;

  // the logger needs the environment, so there is none yet
  // eslint-disable-next-line no-console
  console.error(`invalid environment, exiting:\n${z.prettifyError(error)}`);
  // eslint-disable-next-line unicorn/no-process-exit
  return process.exit(1);
})();

export const connect = environment.CONNECT;
export const connectExcept = environment.CONNECT_EXCEPT;
export const isJournald = Boolean(environment.JOURNAL_STREAM);
export const isProd = environment.NODE_ENV === 'production';
export const logLevel = environment.LOG_LEVEL;
export const logTelegram = environment.LOG_TELEGRAM;
export const peristencePath = environment.PERSISTENCE_PATH;
export const pjlinkPassword = environment.PJLINK_PASSWORD;
export const port = environment.PORT;
export const stdoutPrettify = environment.STDOUT_PRETTIFY;
export const telegramToken = environment.TELEGRAM_TOKEN;
