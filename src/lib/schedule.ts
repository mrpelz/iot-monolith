import { epochs } from '@mrpelz/modifiable-date';
import { Observable, ReadOnlyObservable } from '@mrpelz/observable';

import { Logger } from './logging.js';

export type ScheduleEpochPair = [Schedule, number];

type Task = (previousExecution: Date | null) => void;

type TaskRemove = {
  remove: () => void;
};

type NextExecutionProvider = (
  previousExecution: Date | undefined,
) => Date | null;

/**
 * 3.55 weeks
 */
const MAX_TIMEOUT = 2_147_483_647;
const ERROR_HOLDOFF_TIMEOUT = epochs.minute;

export class Schedule {
  private readonly _log: Logger;
  private readonly _nextExecution = new Observable<Date | null>(null);
  private readonly _nextExecutionProvider: NextExecutionProvider;
  private readonly _once: boolean;
  private _previousExecution: Date | null = null;
  private readonly _tasks = new Set<Task>();
  private _timeout: NodeJS.Timeout | null = null;

  readonly nextExecution: ReadOnlyObservable<Date | null>;

  constructor(
    logger: Logger,
    nextExecutionProvider: NextExecutionProvider,
    start = true,
    once = false,
  ) {
    this._log = logger.child({ head: this.constructor.name });
    this._nextExecutionProvider = nextExecutionProvider;
    this._once = once;

    this.nextExecution = new ReadOnlyObservable(this._nextExecution);

    if (!start) return;
    this.start();
  }

  private _run() {
    for (const task of this._tasks) {
      // one failing task must not keep the ones after it from running
      try {
        task(this._previousExecution);
      } catch (_error) {
        const error = new Error('task error', { cause: _error });

        this._log.error(error);
      }
    }
  }

  private _scheduleNextExecution(carriedOverExecution?: Date) {
    const nextExecution =
      carriedOverExecution ||
      this._nextExecutionProvider(this._previousExecution || undefined);

    this._nextExecution.set(nextExecution);
    const now = Date.now();

    if (!nextExecution || nextExecution.getTime() < now) {
      this._log.notice(
        'next execution missing or not in the future, rescheduling to run again in one minute',
      );

      this._timeout = setTimeout(
        () => this._scheduleNextExecution(),
        ERROR_HOLDOFF_TIMEOUT,
      );

      return;
    }

    const timeUntilNextExecution = nextExecution.getTime() - now;

    if (timeUntilNextExecution > MAX_TIMEOUT) {
      this._timeout = setTimeout(
        () => this._scheduleNextExecution(nextExecution),
        MAX_TIMEOUT,
      );

      return;
    }

    this._timeout = setTimeout(() => {
      this._previousExecution = nextExecution;
      this.stop();

      this._run();

      if (!this._once) {
        this._scheduleNextExecution();
      }
    }, timeUntilNextExecution);
  }

  addTask(task: Task): TaskRemove {
    this._tasks.add(task);

    return {
      remove: () => this._tasks.delete(task),
    };
  }

  start(): void {
    this._scheduleNextExecution();
  }

  stop(): void {
    if (this._timeout) {
      clearTimeout(this._timeout);
      this._timeout = null;
      this._nextExecution.set(null);
    }
  }
}
