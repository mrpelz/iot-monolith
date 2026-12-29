import { describe, expect, test } from '@jest/globals';

import { getObjectFromPath, getPathFromObject, Paths } from './paths.js';

const light = { on: true };
const room = { light };
const root = { floor: { room }, name: 'home' };

test('getPathFromObject and getObjectFromPath', () => {
  expect(getPathFromObject(root, light)).toEqual(['floor', 'room', 'light']);
  expect(getPathFromObject(root, {})).toBeUndefined();

  expect(getObjectFromPath(root, ['floor', 'room'])).toBe(room);
  expect(getObjectFromPath(root, ['floor', 'nope'])).toBeUndefined();
});

describe('Paths', () => {
  test('knows all objects', () => {
    const paths = new Paths(root);
    const record = paths.getByObject(light);

    expect(record?.path).toEqual(['floor', 'room', 'light']);
    expect(paths.getById(record?.id ?? '')).toBe(record);
    expect(paths.getByPath(['floor', 'room', 'light'])).toBe(record);
    expect(paths.getParent(light)?.object).toBe(room);
    expect(paths.getByObject(root)?.path).toEqual([]);
  });
});
