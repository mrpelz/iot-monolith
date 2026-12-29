import { safeAsync } from '@mrpelz/misc-utils/async';
import { Primitive } from '@mrpelz/misc-utils/oop';
import { NullState, ReadOnlyNullState } from '@mrpelz/observable/state';
import { z } from 'zod';

import { Schedule } from './schedule.js';
import { Json } from './validation.js';

export class HTTPPoll<I extends string, T extends Record<I, Primitive>> {
  private readonly _events = new NullState<T>();
  private readonly _handledIdentifiers = new Set<Primitive>();

  readonly events = new ReadOnlyNullState(this._events);

  constructor(
    schedule: Schedule,
    private _url: string | URL,
    /** of a single event */
    private _schema: z.ZodType<T>,
    private _init?: RequestInit,
    private _identifier = 'id' as I,
  ) {
    schedule.addTask(() => this._task());
  }

  private async _poll(): Promise<T[]> {
    const [error, payload] = await safeAsync(
      fetch(this._url, this._init).then((response) => response.text()),
    );
    if (error) return [];

    const { data } = Json.pipe(z.array(this._schema)).safeParse(payload);

    return data ?? [];
  }

  private async _task() {
    for (const item of await this._poll()) {
      const id = item[this._identifier];
      if (this._handledIdentifiers.has(id)) continue;

      this._handledIdentifiers.add(id);

      this._events.trigger(item);
    }
  }
}

// const test = new HTTPPoll(
//   new Schedule(
//     new Logger(),
//     () => new ModifiableDate().ceil(Unit.SECOND, 5).date,
//     true,
//   ),
//   'https://nina.api.proxy.bund.dev/api31/dashboard/020000000000.json',
//   z.looseObject({ id: z.string() }),
//   {
//     headers: {
//       accept: 'application/json',
//     },
//   },
// );

// // eslint-disable-next-line no-console
// test.events.observe((event) => console.log(event));
