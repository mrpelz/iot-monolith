import {
  journald,
  Level,
  LogCounter,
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

/**
 * Info and debug are left out: messages can be functions, which are only
 * evaluated if an output wants them.
 */
export const countedLevels: Level[] = [
  'emergency',
  'alert',
  'critical',
  'error',
  'warning',
  'notice',
  'logicReasoning',
];
export const counter = new LogCounter();
export const memory = new LogMemory(MAX_ENTRIES);
export const logicReasoningMemory = new LogMemory(MAX_ENTRIES);

export const primaryLevel: Level =
  levels[logLevel ?? syslogLevels[isProd ? 'notice' : 'info']] ?? 'debug';

export const logger = makeLogger([
  { level: primaryLevel, stream: primaryStream },
  { level: 'notice', stream: memory },
  { level: 'notice', stream: counter },
  { level: 'logicReasoning', stream: logicReasoningMemory },
]);
