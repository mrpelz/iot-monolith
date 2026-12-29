import { stripVTControlCharacters } from 'node:util';

import { describe, expect, jest, test } from '@jest/globals';

import {
  journald,
  Level,
  LogCounter,
  LogMemory,
  makeCustomStringLogger,
  makeLogger,
  Output,
  terminal,
} from './logging.js';

const makeOutput = (level: Level) => {
  const lines: string[] = [];
  const output: Output = {
    level,
    stream: { write: (line) => lines.push(line) },
  };

  return {
    getMessages: () => lines.map((line) => JSON.parse(line).msg),
    lines,
    output,
  };
};

const makeMemory = (maxEntries: number) => {
  const memory = new LogMemory(maxEntries);
  const logger = makeLogger([{ level: 'debug', stream: memory }]);

  return { logger, memory };
};

const getBodies = (memory: LogMemory, afterId?: string) =>
  memory.getEntries(afterId).map(([, { body }]) => body);

const ORDERED: Level[] = [
  'emergency',
  'alert',
  'critical',
  'error',
  'warning',
  'notice',
  'info',
  'debug',
];

describe('makeLogger', () => {
  test('writes JSON', () => {
    const { lines, output } = makeOutput('info');
    makeLogger([output]).child({ head: 'test' }).info('message');

    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/\n$/);
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({
      head: 'test',
      level: 'info',
      msg: 'message',
      time: expect.any(Number),
    });
  });

  test.each(ORDERED)('"%s" leaves out what is below', (level) => {
    const { getMessages, output } = makeOutput(level);
    const logger = makeLogger([output]);

    for (const name of ORDERED) logger[name](name);

    expect(getMessages()).toEqual(ORDERED.slice(0, ORDERED.indexOf(level) + 1));
  });

  test('every output has a level of its own', () => {
    const notice = makeOutput('notice');
    const error = makeOutput('error');
    const logger = makeLogger([notice.output, error.output]);

    logger.info('info');
    logger.warning('warning');
    logger.error('error');

    expect(notice.getMessages()).toEqual(['warning', 'error']);
    expect(error.getMessages()).toEqual(['error']);
  });

  test('logic reasoning gets everywhere, but nothing else to its own output', () => {
    const emergency = makeOutput('emergency');
    const logicReasoning = makeOutput('logicReasoning');
    const logger = makeLogger([emergency.output, logicReasoning.output]);

    logger.logicReasoning('reason');
    logger.emergency('emergency');

    expect(emergency.getMessages()).toEqual(['reason', 'emergency']);
    expect(logicReasoning.getMessages()).toEqual(['reason']);
  });

  test('evaluates functions only if an output wants the message', () => {
    const { getMessages, output } = makeOutput('info');
    const logger = makeLogger([output]);

    const debug = jest.fn(() => 'debug');
    logger.debug(debug);
    expect(debug).not.toHaveBeenCalled();

    const info = jest.fn(() => 'info');
    logger.info(info);
    expect(info).toHaveBeenCalledTimes(1);
    expect(getMessages()).toEqual(['info']);
  });

  test('works without any output', () => {
    const emergency = jest.fn(() => 'emergency');
    makeLogger([]).emergency(emergency);

    expect(emergency).not.toHaveBeenCalled();
  });

  test('writes errors with their causes', () => {
    const { lines, output } = makeOutput('error');
    const logger = makeLogger([output]);
    const error = new Error('outer', { cause: new Error('inner') });

    logger.error(error);
    logger.error(error, 'other message');

    const [first, second] = lines.map((line) => JSON.parse(line));
    expect(first.msg).toBe('outer');
    expect(first.err.stack).toContain('Error: outer');
    expect(first.err.stack).toContain('caused by: Error: inner');
    expect(second.msg).toBe('other message');
    expect(second.err).toEqual(first.err);
  });

  test('keeps percent signs', () => {
    const { getMessages, output } = makeOutput('info');
    makeLogger([output]).info('%s is at 50%');

    expect(getMessages()).toEqual(['%s is at 50%']);
  });
});

test('makeCustomStringLogger', () => {
  const { lines, output } = makeOutput('info');
  makeCustomStringLogger(makeLogger([output]), 'logicReasoning')('message');

  expect(JSON.parse(lines[0] ?? '')).toMatchObject({
    level: 'logicReasoning',
    msg: 'message',
  });
});

describe('LogMemory', () => {
  test('keeps messages', () => {
    const { logger, memory } = makeMemory(10);
    logger.child({ head: 'test' }).warning(new Error('failed'));
    logger.logicReasoning('reason');

    expect(memory.getEntries()).toEqual([
      [
        expect.any(String),
        {
          body: 'failed',
          date: expect.any(Date),
          head: 'test',
          level: 4,
          stack: expect.stringContaining('Error: failed'),
        },
      ],
      [
        expect.any(String),
        { body: 'reason', date: expect.any(Date), level: 6 },
      ],
    ]);
  });

  test('drops the oldest ones', () => {
    const { logger, memory } = makeMemory(2);
    for (const message of ['1', '2', '3']) logger.info(message);

    expect(getBodies(memory)).toEqual(['2', '3']);
  });

  test('returns what came after an entry', () => {
    const { logger, memory } = makeMemory(10);
    for (const message of ['1', '2', '3']) logger.info(message);

    const [first, , last] = memory.getEntries().map(([id]) => id);
    expect(getBodies(memory, first)).toEqual(['2', '3']);
    expect(getBodies(memory, last)).toEqual([]);
    expect(() => memory.getEntries('unknown')).toThrow(RangeError);
  });
});

test('journald', () => {
  const lines: string[] = [];
  const stream = journald({ write: (line) => lines.push(line) });
  const logger = makeLogger([{ level: 'debug', stream }]);

  logger.error('error');
  logger.logicReasoning('reason');

  expect(lines).toEqual([
    expect.stringMatching(/^<3>\{.*"msg":"error"\}\n$/),
    expect.stringMatching(/^<6>\{.*"msg":"reason"\}\n$/),
  ]);
});

test('terminal', () => {
  const lines: string[] = [];
  const stream = terminal({ write: (line) => lines.push(line) });
  const logger = makeLogger([{ level: 'debug', stream }]);

  logger.child({ head: 'test' }).warning('message');
  logger.child({ head: 'test' }).error(new Error('failed'));

  // colors depend on the terminal
  const [first, second] = lines.map((line) => stripVTControlCharacters(line));
  expect(first).toMatch(/^\[[\d.:]+\] WARNING: test: message\n$/);
  expect(second).toContain('ERROR: test: failed\n');
  expect(second).toContain('Error: failed\n');
});

describe('LogCounter', () => {
  test('counts messages by level', () => {
    const counter = new LogCounter();
    const logger = makeLogger([{ level: 'notice', stream: counter }]);

    logger.error('1');
    logger.child({ head: 'test' }).error(new Error('2'));
    logger.logicReasoning('3');
    logger.info('below the level of the output');

    expect(counter.getCount('error').value).toBe(2);
    expect(counter.getCount('info').value).toBe(0);
    expect(counter.getCount('logicReasoning').value).toBe(1);
  });
});
