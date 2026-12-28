/* eslint-disable @typescript-eslint/explicit-module-boundary-types */
import { isObject } from '@mrpelz/misc-utils/oop';
import {
  AnyReadOnlyObservable,
  AnyWritableObservable,
  ReadOnlyObservable,
} from '@mrpelz/observable';

import { isLocalMatch, Level, TValueType, ValueType } from '../main.js';

export const $ = 'setter' as const;

export const setter = <N extends string | undefined, V extends ValueType>(
  valueType: V,
  setState: AnyWritableObservable<TValueType[V]>,
  state: AnyReadOnlyObservable<TValueType[V] | null> | undefined = undefined,
  name: N = undefined as N,
) => ({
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
) => ({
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
