import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';
import { epochs } from '@mrpelz/modifiable-date';

import { makeLogger } from './logging.js';
import { Schedule } from './schedule.js';

const logger = makeLogger([]);

const every5Seconds = () =>
  new Date(Math.floor(Date.now() / 5000) * 5000 + 5000);

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-01-01T12:00:02Z') });
});

afterEach(() => {
  jest.useRealTimers();
});

describe('Schedule', () => {
  test('runs tasks at the times provided', () => {
    const task = jest.fn();
    new Schedule(logger, every5Seconds).addTask(task);

    jest.advanceTimersByTime(2999);
    expect(task).toHaveBeenCalledTimes(0);

    jest.advanceTimersByTime(1);
    expect(task).toHaveBeenCalledTimes(1);
    expect(task).toHaveBeenLastCalledWith(new Date('2026-01-01T12:00:05Z'));

    jest.advanceTimersByTime(10_000);
    expect(task).toHaveBeenCalledTimes(3);
  });

  test('tells the next execution', () => {
    const schedule = new Schedule(logger, every5Seconds, false);
    expect(schedule.nextExecution.value).toBeNull();

    schedule.start();
    expect(schedule.nextExecution.value).toEqual(
      new Date('2026-01-01T12:00:05Z'),
    );

    schedule.stop();
    expect(schedule.nextExecution.value).toBeNull();
  });

  test('does not run once stopped', () => {
    const task = jest.fn();
    const schedule = new Schedule(logger, every5Seconds);
    schedule.addTask(task);

    schedule.stop();
    jest.advanceTimersByTime(60_000);

    expect(task).not.toHaveBeenCalled();
  });

  test('runs a single time if told so', () => {
    const task = jest.fn();
    new Schedule(logger, every5Seconds, true, true).addTask(task);

    jest.advanceTimersByTime(60_000);

    expect(task).toHaveBeenCalledTimes(1);
  });

  test('does not run removed tasks', () => {
    const task = jest.fn();
    const { remove } = new Schedule(logger, every5Seconds).addTask(task);

    remove();
    jest.advanceTimersByTime(60_000);

    expect(task).not.toHaveBeenCalled();
  });

  test('goes on after a task has thrown', () => {
    const task = jest.fn(() => {
      throw new Error('test');
    });
    new Schedule(logger, every5Seconds).addTask(task);

    jest.advanceTimersByTime(10_000);

    expect(task).toHaveBeenCalledTimes(2);
  });

  test('runs the remaining tasks after one has thrown', () => {
    const task = jest.fn();
    const schedule = new Schedule(logger, every5Seconds);
    schedule.addTask(() => {
      throw new Error('test');
    });
    schedule.addTask(task);

    jest.advanceTimersByTime(10_000);

    expect(task).toHaveBeenCalledTimes(2);
  });

  test('waits longer than a timeout can last', () => {
    const task = jest.fn();
    const date = new Date(Date.now() + 60 * epochs.day);
    new Schedule(logger, () => date, true, true).addTask(task);

    jest.advanceTimersByTime(60 * epochs.day - 1);
    expect(task).toHaveBeenCalledTimes(0);

    jest.advanceTimersByTime(1);
    expect(task).toHaveBeenCalledTimes(1);
  });

  test('asks again after a minute if there is no next execution', () => {
    const provider = jest.fn(() => null);
    new Schedule(logger, provider, false).start();

    jest.advanceTimersByTime(epochs.minute);

    expect(provider).toHaveBeenCalledTimes(2);
  });
});
