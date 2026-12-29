import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import nodePath from 'node:path';

const { dirname } = nodePath;

import {
  AnyWritableObservable,
  Observable,
  Observer,
  ReadOnlyObservable,
} from '@mrpelz/observable';
import { z } from 'zod';

import { Logger } from './logging.js';
import { Schedule } from './schedule.js';
import { Json } from './validation.js';

const File = Json.pipe(z.record(z.string(), z.unknown()));

type Persisted = {
  observable: AnyWritableObservable<unknown>;
  schema: z.ZodType;
};

export class Persistence {
  /** the file must not be overwritten before */
  private _isRestored = false;

  private readonly _lastPersisted = new Observable<number | null>(null);
  private readonly _log: Logger;
  private readonly _observables = new Map<string, Persisted>();

  private _pastPersistValues = {} as Record<string, unknown>;
  private readonly _path: string;

  /** when the file was written, ms since epoch */
  readonly lastPersisted = new ReadOnlyObservable(this._lastPersisted);

  constructor(path: string, schedule: Schedule, logger: Logger) {
    this._path = path;

    this._log = logger.child({
      head: `${this.constructor.name} "${path}"`,
    });

    schedule.addTask(() => this.persist());
  }

  /** stored values are only restored if they match `schema` */
  observe<T>(
    identifier: string,
    observable: AnyWritableObservable<NoInfer<T>>,
    schema: z.ZodType<T>,
  ): Observer {
    if (this._observables.has(identifier)) {
      throw new Error(`identifier "${identifier}" already in use`);
    }

    this._observables.set(identifier, {
      observable: observable as AnyWritableObservable<unknown>,
      schema,
    });

    return {
      remove: () => this._observables.delete(identifier),
    };
  }

  persist(): void {
    if (!this._isRestored) return;

    const persistValues = (() => {
      try {
        const result = {} as Record<string, unknown>;

        for (const [
          identifier,
          { observable },
        ] of this._observables.entries()) {
          const value = observable.value;

          const past = this._pastPersistValues[identifier];

          if (past !== value) {
            this._log.info(
              () =>
                `persisting "${identifier}" with value ${JSON.stringify(value)}`,
            );
          }

          result[identifier] = value;
        }

        return result;
      } catch (_error) {
        const error = new Error('cannot gather values', { cause: _error });

        this._log.error(error);

        return null;
      }
    })();
    if (!persistValues) return;

    this._pastPersistValues = persistValues;

    const persistPayload = (() => {
      try {
        return JSON.stringify(persistValues);
      } catch (_error) {
        const error = new Error('cannot JSON-strigify values', {
          cause: _error,
        });

        this._log.error(error);

        return null;
      }
    })();
    if (!persistPayload) return;

    try {
      mkdirSync(dirname(this._path), { recursive: true });

      // there is always a complete file, even if the power fails in between
      const temporaryPath = `${this._path}.tmp`;
      writeFileSync(temporaryPath, persistPayload, { flush: true });
      renameSync(temporaryPath, this._path);

      this._lastPersisted.set(Date.now());
      this._log.info(() => 'persisted values');
    } catch (_error) {
      const error = new Error('cannot persist on file system', {
        cause: _error,
      });

      this._log.error(error);
    }
  }

  async restore(): Promise<void> {
    const restorePayload = await (async () => {
      try {
        mkdirSync(dirname(this._path), { recursive: true });
        return await readFile(this._path, { encoding: 'utf8', flag: 'as+' });
      } catch (_error) {
        const error = new Error(
          'cannot restore from file system, nothing is persisted until the next start',
          { cause: _error },
        );

        this._log.error(error);

        return null;
      }
    })();

    // the file may still be fine, so it is left alone
    if (restorePayload === null) return;

    this._isRestored = true;

    if (!restorePayload) return;

    const { data: restoreValues, error } = File.safeParse(restorePayload);
    if (error) {
      this._log.error(`cannot restore: ${z.prettifyError(error)}`);

      return;
    }

    for (const [identifier, value] of Object.entries(restoreValues)) {
      this._log.info(
        () => `restoring "${identifier}" to value ${JSON.stringify(value)}`,
      );

      const persisted = this._observables.get(identifier);
      if (!persisted) continue;

      const { data, error: valueError } = persisted.schema.safeParse(value);
      if (valueError) {
        this._log.error(
          `cannot restore "${identifier}": ${z.prettifyError(valueError)}`,
        );
        continue;
      }

      persisted.observable.set(data);
    }

    this._pastPersistValues = restoreValues;
  }
}
