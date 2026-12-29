import {
  journald,
  Level,
  LogMemory,
  makeLogger,
  syslogLevels,
  terminal,
} from '../lib/logging.js';
import { isJournald, isProd, logLevel, stdoutPrettify } from './environment.js';

const MAX_ENTRIES = 5000;

const { stdout } = process;

/** `LOG_LEVEL` is a number from 0 (emergency) to 7 (debug) */
const levels: Level[] = [
  'emergency',
  'alert',
  'critical',
  'error',
  'warning',
  'notice',
  'info',
  'debug',
];

const primaryStream = (() => {
  if (stdoutPrettify ?? stdout.isTTY) return terminal(stdout);
  if (isJournald) return journald(stdout);

  return stdout;
})();

export const memory = new LogMemory(MAX_ENTRIES);
export const logicReasoningMemory = new LogMemory(MAX_ENTRIES);

export const logger = makeLogger([
  {
    level:
      levels[logLevel ?? syslogLevels[isProd ? 'notice' : 'info']] ?? 'debug',
    stream: primaryStream,
  },
  { level: 'notice', stream: memory },
  { level: 'logicReasoning', stream: logicReasoningMemory },
]);
