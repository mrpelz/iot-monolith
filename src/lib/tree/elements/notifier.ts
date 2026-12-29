import { isObject } from '@mrpelz/misc-utils/oop';
import { ReadOnlyNullState } from '@mrpelz/observable/state';

import { isLocalMatch, Level, TValueType, ValueType } from '../main.js';

export const $ = 'notifier' as const;

export type TNotifier<
  V extends ValueType,
  N extends string | undefined = string | undefined,
> = {
  $: typeof $;
  level: Level.ELEMENT;
  name: N;
  state: ReadOnlyNullState<TValueType[V]>;
  valueType: V;
};

export const notifier = <N extends string | undefined, V extends ValueType>(
  valueType: V,
  nullState: ReadOnlyNullState<TValueType[V]>,
  name: N = undefined as N,
): TNotifier<V, N> => ({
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
