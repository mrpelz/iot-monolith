/* eslint-disable @typescript-eslint/explicit-module-boundary-types */
import { isObject } from '@mrpelz/misc-utils/oop';
import { ReadOnlyNullState } from '@mrpelz/observable/state';

import { isLocalMatch, Level, TValueType, ValueType } from '../main.js';

export const $ = 'notifier' as const;

export const notifier = <N extends string | undefined, V extends ValueType>(
  valueType: V,
  nullState: ReadOnlyNullState<TValueType[V]>,
  name: N = undefined as N,
) => ({
  $,
  level: Level.ELEMENT as const,
  name,
  state: nullState,
  valueType,
});

export type Notifier = ReturnType<typeof notifier>;

export const isNotifier = (input: unknown): input is Notifier => {
  if (!isObject(input) || !isLocalMatch({ $ }, input)) return false;

  return true;
};
