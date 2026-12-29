import { stripIndents } from 'proper-tags';

import { RouteHandler } from '../lib/http-server.js';
import {
  journald,
  Level,
  LogEntry,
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

export const httpLogHandler =
  (output: LogMemory): RouteHandler =>
  ({ response, url, utils }) => {
    if (utils.constrainMethod('GET')) return;

    const cursor = url.searchParams.get('cursor');

    let logs: [string, LogEntry][] = [];

    try {
      logs = output.getEntries(cursor ?? undefined);
    } catch (error) {
      utils.internalServerError(stripIndents`
        Error retrieving logs: ${error}
      `);

      return;
    }

    response.setHeader('Content-Type', 'application/json;charset=utf-8');
    response.end(
      JSON.stringify(
        logs.map(([id, { date, ...log }]) => [
          id,
          {
            date: {
              date: date.toLocaleString('de-DE'),
              epoch: date.getTime(),
            },
            ...log,
          },
        ]),
      ),
    );
  };
