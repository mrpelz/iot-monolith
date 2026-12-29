import { isObject } from '@mrpelz/misc-utils/oop';
import { AnyReadOnlyObservable } from '@mrpelz/observable';

import { isLocalMatch, Level, TValueType, ValueType } from '../main.js';

export const $ = 'getter' as const;

export type TGetter<
  V extends ValueType,
  U extends string | undefined = string | undefined,
  N extends string | undefined = string | undefined,
> = {
  $: typeof $;
  level: Level.ELEMENT;
  name: N;
  state: AnyReadOnlyObservable<TValueType[V] | null>;
  unit: U;
  valueType: V;
};

export const getter = <
  N extends string | undefined,
  U extends string | undefined,
  V extends ValueType,
>(
  valueType: V,
  state: AnyReadOnlyObservable<TValueType[V] | null>,
  unit: U = undefined as U,
  name: N = undefined as N,
): TGetter<V, U, N> => ({
  $,
  level: Level.ELEMENT as const,
  name,
  state,
  unit,
  valueType,
});

export type Getter = ReturnType<typeof getter>;

export const isGetter = (input: unknown): input is Getter => {
  if (!isObject(input) || !isLocalMatch({ $ }, input)) return false;

  return true;
};
