import { describe, expect, jest, test } from '@jest/globals';
import { Observable, ReadOnlyObservable } from '@mrpelz/observable';
import { BooleanState, NullState } from '@mrpelz/observable/state';

import { getter } from '../elements/getter.js';
import { setter, setterNullable } from '../elements/setter.js';
import { trigger } from '../elements/trigger.js';
import { ValueType } from '../main.js';
import { Introspection } from './introspection.js';
import {
  InteractionType,
  InteractionUpdate,
  isInteractionReference,
  Serialization,
} from './serialization.js';

const setup = () => {
  const brightness = new Observable(0.5);
  const on = new BooleanState(false);
  const pressed = jest.fn();
  const rampTime = new Observable<number | null>(100);

  const root = {
    $: 'room' as const,
    brightness: getter(
      ValueType.NUMBER,
      new ReadOnlyObservable(brightness),
      'percent',
    ),
    fn: () => null,
    list: [1, 2],
    on: setter(ValueType.BOOLEAN, on),
    press: trigger(ValueType.NULL, new NullState(() => pressed())),
    rampTime: setterNullable(ValueType.NUMBER, rampTime),
  };

  const serialization = new Serialization(root, new Introspection(root));

  const updates: InteractionUpdate[] = [];
  serialization.updates.observe((update) => updates.push(update));

  return { brightness, on, pressed, rampTime, serialization, updates };
};

describe('tree', () => {
  test('keeps plain values, leaves out functions', () => {
    const { serialization } = setup();

    expect(serialization.tree).toMatchObject({ $: 'room', list: [1, 2] });
    expect(serialization.tree).not.toHaveProperty('fn');
  });

  test('replaces states by references', () => {
    const { tree } = setup().serialization;

    expect(tree.brightness).toMatchObject({
      $path: ['brightness'],
      unit: 'percent',
      valueType: ValueType.NUMBER,
    });

    expect(
      isInteractionReference(tree.brightness.state, InteractionType.EMIT),
    ).toBe(true);
    expect(isInteractionReference(tree.on.state, InteractionType.EMIT)).toBe(
      true,
    );
    expect(
      isInteractionReference(tree.on.setState, InteractionType.COLLECT),
    ).toBe(true);
    expect(
      isInteractionReference(tree.press.setState, InteractionType.COLLECT),
    ).toBe(true);
  });

  test('every reference belongs to an interaction', () => {
    const { serialization } = setup();
    const { brightness, on, press, rampTime } = serialization.tree;

    expect(
      Array.from(serialization.interactions, ([id]) => id).toSorted(),
    ).toEqual(
      [
        brightness.state,
        on.setState,
        on.state,
        press.setState,
        rampTime.setState,
        rampTime.state,
      ]
        .map(({ reference }) => reference)
        .toSorted(),
    );
  });
});

describe('updates', () => {
  test('report every change with its reference', () => {
    const { brightness, on, serialization, updates } = setup();
    const { tree } = serialization;

    brightness.set(0.75);
    on.set(true);

    expect(updates).toHaveLength(3);
    expect(updates).toContainEqual([tree.brightness.state.reference, 0.75]);
    expect(updates).toContainEqual([tree.on.state.reference, true]);
    expect(updates).toContainEqual([tree.on.setState.reference, true]);
  });
});

describe('inject', () => {
  test('sets a value', () => {
    const { on, serialization } = setup();

    serialization.inject([serialization.tree.on.setState.reference, true]);

    expect(on.value).toBe(true);
  });

  test('triggers', () => {
    const { pressed, serialization } = setup();

    serialization.inject([serialization.tree.press.setState.reference, null]);

    expect(pressed).toHaveBeenCalledTimes(1);
  });

  test('sets null only where it is allowed', () => {
    const { on, rampTime, serialization } = setup();
    const { tree } = serialization;

    serialization.inject([tree.rampTime.setState.reference, null]);
    expect(rampTime.value).toBeNull();

    expect(() =>
      serialization.inject([tree.on.setState.reference, null]),
    ).toThrow('wrong value type');
    expect(on.value).toBe(false);
  });

  test('refuses wrong types, read-only and unknown interactions', () => {
    const { serialization } = setup();
    const { tree } = serialization;

    expect(() =>
      serialization.inject([tree.on.setState.reference, 'true']),
    ).toThrow('wrong value type');
    expect(() =>
      serialization.inject([tree.brightness.state.reference, 1]),
    ).toThrow('not writable');
    expect(() => serialization.inject(['nope', 1])).toThrow('not found');
  });
});
