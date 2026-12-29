import { randomUUID } from 'node:crypto';

import { Observable } from '@mrpelz/observable';
import { DestinationStream, multistream, pino } from 'pino';
import pretty from 'pino-pretty';

/**
 * All levels, with the numbers pino compares them by: an output gets a message
 * if the number of the message is not below the one of the output.
 *
 * Therefore `logicReasoning` has the highest one. These messages are meant for
 * all outputs, no matter which level is set. They are not more important than
 * others, their importance for everybody else is found in `syslogLevels`.
 */
const levels = {
  alert: 70,
  critical: 60,
  debug: 20,
  emergency: 80,
  error: 50,
  info: 30,
  logicReasoning: 90,
  notice: 35,
  warning: 40,
};

export type Level = keyof typeof levels;

/** what journald, `LOG_LEVEL` and iot-webinterface know the levels as */
export const syslogLevels: Record<Level, number> = {
  alert: 1,
  critical: 2,
  debug: 7,
  emergency: 0,
  error: 3,
  info: 6,
  logicReasoning: 6,
  notice: 5,
  warning: 4,
};

/**
 * - `log.error(error)`: message, stack and causes of the error
 * - `log.error(error, 'message')`: the same with another message
 * - `log.info('message')`
 * - `log.info(() => 'message')`: only evaluated if an output wants the message
 */
type LogMethod = {
  (error: Error, message?: string): void;
  (message: string | (() => string)): void;
};

/** a logger of pino, reduced to what is meant to be used here */
export type Logger = Record<Level, LogMethod> & {
  /** `head` says who is writing */
  child: (bindings: { head: string | undefined }) => Logger;
};

export type Output = {
  /** messages below this level are left out */
  level: Level;
  stream: DestinationStream;
};

export const makeLogger = (outputs: Output[]): Logger => {
  const [lowest] = outputs
    .map(({ level }) => level)
    .toSorted((a, b) => levels[a] - levels[b]);

  return pino(
    {
      customLevels: levels,
      formatters: {
        // the name instead of the number
        level: (level) => ({ level }),
      },
      hooks: {
        // only called for messages at least one output wants
        logMethod(parameters, log) {
          const [first, ...rest] = parameters as unknown[];

          // eslint-disable-next-line unicorn/no-this-outside-of-class
          log.apply(this, [
            typeof first === 'function' ? first() : first,
            ...rest,
          ] as typeof parameters);
        },
      },
      level: lowest ?? 'silent',
      useOnlyCustomLevels: true,
    },
    multistream(outputs, { levels }),
  );
};

/** what pino writes, one line each */
type Line = {
  err?: { stack: string };
  head?: string;
  level: Level;
  msg: string;
  /** ms since epoch */
  time: number;
};

export type LogEntry = {
  body: string;
  date: Date;
  head?: string;
  /** see `syslogLevels` */
  level: number;
  stack?: string;
};

/** Output which keeps the latest messages in memory. */
export class LogMemory implements DestinationStream {
  private readonly _entries: [string, LogEntry][] = [];

  constructor(private readonly _maxEntries: number) {}

  /** all entries with their ids, or those after the given one */
  getEntries(afterId?: string): [string, LogEntry][] {
    if (!afterId) return [...this._entries];

    const index = this._entries.findIndex(([id]) => id === afterId);
    if (index === -1) {
      throw new RangeError(`log with id "${afterId}" out of range`);
    }

    return this._entries.slice(index + 1);
  }

  write(line: string): void {
    const { err, head, level, msg, time } = JSON.parse(line) as Line;

    this._entries.push([
      randomUUID(),
      {
        body: msg,
        date: new Date(time),
        head,
        level: syslogLevels[level],
        stack: err?.stack,
      },
    ]);

    if (this._entries.length > this._maxEntries) this._entries.shift();
  }
}

/** Output which only counts messages, by their level. */
export class LogCounter implements DestinationStream {
  private readonly _counts = new Map<Level, Observable<number>>();

  /** number of messages of a level since the start */
  getCount(level: Level): Observable<number> {
    const count = this._counts.get(level) ?? new Observable(0);
    this._counts.set(level, count);

    return count;
  }

  write(line: string): void {
    const { level } = JSON.parse(line) as Line;

    const count = this.getCount(level);
    count.set(count.value + 1);
  }
}

/**
 * Output for journald, which does not look for a level in JSON. It takes it
 * from a prefix like `<6>` and removes it (see `man sd-daemon`).
 */
export const journald = (stream: DestinationStream): DestinationStream => ({
  write: (line) => {
    const { level } = JSON.parse(line) as Line;

    stream.write(`<${syslogLevels[level]}>${line}`);
  },
});

/** Output for a terminal: colorful, with one line each instead of JSON. */
export const terminal = (stream: DestinationStream): DestinationStream => {
  const format = pretty.prettyFactory({
    customColors: {
      alert: 'bgRed',
      critical: 'bgRed',
      debug: 'blue',
      emergency: 'bgRed',
      error: 'red',
      info: 'green',
      // pino-pretty looks for it in lower case
      logicreasoning: 'magenta',
      notice: 'cyan',
      warning: 'yellow',
    },
    customLevels: levels,
    ignore: 'head,hostname,pid',
    messageFormat: '{head}: {msg}',
  });

  return { write: (line) => stream.write(format(line)) };
};

/** for those who write a lot of strings with the same level */
export const makeCustomStringLogger =
  (logger: Logger, level: Level) =>
  (message: string): void =>
    logger[level](message);
