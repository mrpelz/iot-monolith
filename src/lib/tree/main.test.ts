import { describe, expect, test } from '@jest/globals';

import {
  anyBoolean,
  anyFunction,
  anyNumber,
  anyString,
  excludePattern,
  indicatorPattern,
  isLocalMatch,
  isValueType,
  markObjectKeysExcludedFromMatch,
  match,
  ValueType,
} from './main.js';

describe('isLocalMatch', () => {
  test('compares values', () => {
    expect(isLocalMatch({ $: 'led' }, { $: 'led', level: 1 })).toBe(true);
    expect(isLocalMatch({ $: 'led' }, { $: 'output' })).toBe(false);
    expect(isLocalMatch({ $: 'led' }, {})).toBe(false);
  });

  test('compares types', () => {
    const object = { boolean: false, fn: () => null, number: 0, string: '' };

    expect(isLocalMatch({ boolean: anyBoolean }, object)).toBe(true);
    expect(isLocalMatch({ fn: anyFunction }, object)).toBe(true);
    expect(isLocalMatch({ number: anyNumber }, object)).toBe(true);
    expect(isLocalMatch({ string: anyString }, object)).toBe(true);
    expect(isLocalMatch({ number: anyString }, object)).toBe(false);
  });
});

describe('match', () => {
  const led0 = { $: 'led' as const, index: 0 };
  const led1 = { $: 'led' as const, index: 1 };
  const excluded = { ...excludePattern, led: { $: 'led' as const, index: 2 } };
  const root = { led0, room: { excluded, led1 } };

  test('finds objects on every level', () => {
    expect(match({ $: 'led' as const }, undefined, root)).toEqual([
      led0,
      excluded.led,
      led1,
    ]);
  });

  test('leaves out excluded objects and everything below', () => {
    expect(match({ $: 'led' as const }, excludePattern, root)).toEqual([
      led0,
      led1,
    ]);
  });

  test('leaves out what matches one of several patterns', () => {
    const indicator = { ...indicatorPattern, $: 'led' as const, index: 3 };

    expect(
      match({ $: 'led' as const }, [excludePattern, indicatorPattern], {
        ...root,
        indicator,
      }),
    ).toEqual([led0, led1]);
    expect(
      match({ $: 'led' as const }, excludePattern, { ...root, indicator }),
    ).toEqual([led0, led1, indicator]);
  });

  test('stops at the given depth', () => {
    expect(match({ $: 'led' as const }, excludePattern, root, 1)).toEqual([
      led0,
    ]);
  });

  test('skips keys marked as excluded', () => {
    const marked = markObjectKeysExcludedFromMatch({ led0, led1 }, 'led1');

    expect(match({ $: 'led' as const }, excludePattern, marked)).toEqual([
      led0,
    ]);
  });
});

describe('isValueType', () => {
  const values = { array: [], false: false, null: null, object: {}, text: '' };

  // which of the values are accepted, for each type
  test.each([
    [ValueType.BOOLEAN, ['false']],
    [ValueType.NULL, ['null']],
    [ValueType.NUMBER, []],
    [ValueType.RAW, ['array', 'null', 'object']],
    [ValueType.STRING, ['text']],
  ])('type %i', (type, accepted) => {
    expect(
      Object.entries(values)
        .filter(([, value]) => isValueType(value, type))
        .map(([key]) => key),
    ).toEqual(accepted);
  });

  test('number', () => {
    expect(isValueType(0, ValueType.NUMBER)).toBe(true);
    expect(isValueType('0', ValueType.NUMBER)).toBe(false);
  });
});
