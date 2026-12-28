/* eslint-disable @typescript-eslint/explicit-module-boundary-types */
import { isObject } from '@mrpelz/misc-utils/oop';
import { NullState } from '@mrpelz/observable/state';

import { isLocalMatch, Level, TValueType, ValueType } from '../main.js';

export const $ = 'trigger' as const;

export const trigger = <N extends string | undefined, V extends ValueType>(
  valueType: V,
  nullState: NullState<TValueType[V]>,
  name: N = undefined as N,
) => ({
  $,
  level: Level.ELEMENT as const,
  name,
  setState: nullState,
  valueType,
});

export const triggerNullable = <
  N extends string | undefined,
  V extends ValueType,
>(
  valueType: V,
  nullState: NullState<TValueType[V] | null>,
  name: N = undefined as N,
) => ({
  $,
  $isNullable: true as const,
  level: Level.ELEMENT as const,
  name,
  setState: nullState,
  valueType,
});

export type Trigger =
  ReturnType<typeof trigger> | ReturnType<typeof triggerNullable>;

export const isTrigger = (input: unknown): input is Trigger => {
  if (!isObject(input) || !isLocalMatch({ $ }, input)) return false;

  return true;
};
