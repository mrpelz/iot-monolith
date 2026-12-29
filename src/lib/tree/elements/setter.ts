import { isObject } from '@mrpelz/misc-utils/oop';
import {
  AnyReadOnlyObservable,
  AnyWritableObservable,
  ReadOnlyObservable,
} from '@mrpelz/observable';

import { isLocalMatch, Level, TValueType, ValueType } from '../main.js';

export const $ = 'setter' as const;

export type TSetter<
  V extends ValueType,
  N extends string | undefined = string | undefined,
> = {
  $: typeof $;
  level: Level.ELEMENT;
  name: N;
  setState: AnyWritableObservable<TValueType[V]>;
  state: AnyReadOnlyObservable<TValueType[V] | null>;
  valueType: V;
};

export type TSetterNullable<
  V extends ValueType,
  N extends string | undefined = string | undefined,
> = {
  $: typeof $;
  $isNullable: true;
  level: Level.ELEMENT;
  name: N;
  setState: AnyWritableObservable<TValueType[V] | null>;
  state: AnyReadOnlyObservable<TValueType[V] | null>;
  valueType: V;
};

export const setter = <N extends string | undefined, V extends ValueType>(
  valueType: V,
  setState: AnyWritableObservable<TValueType[V]>,
  state: AnyReadOnlyObservable<TValueType[V] | null> | undefined = undefined,
  name: N = undefined as N,
): TSetter<V, N> => ({
  $,
  level: Level.ELEMENT as const,
  name,
  setState,
  state: state || new ReadOnlyObservable(setState),
  valueType,
});

export const setterNullable = <
  N extends string | undefined,
  V extends ValueType,
>(
  valueType: V,
  setState: AnyWritableObservable<TValueType[V] | null>,
  state: AnyReadOnlyObservable<TValueType[V] | null> | undefined = undefined,
  name: N = undefined as N,
): TSetterNullable<V, N> => ({
  $,
  $isNullable: true as const,
  level: Level.ELEMENT as const,
  name,
  setState,
  state: state || new ReadOnlyObservable(setState),
  valueType,
});

export type Setter =
  ReturnType<typeof setter> | ReturnType<typeof setterNullable>;

export const isSetter = (input: unknown): input is Setter => {
  if (!isObject(input) || !isLocalMatch({ $ }, input)) return false;

  return true;
};
