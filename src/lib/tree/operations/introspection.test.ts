import { describe, expect, test } from '@jest/globals';

import { Introspection } from './introspection.js';
import { PATH_UUID_NAMESPACE } from './paths.js';

describe('Introspection', () => {
  test('ids only depend on the path', () => {
    const sunElevation = {};
    const introspection = new Introspection({
      wurstHome: { sonninstraße16: { sunElevation } },
    });

    // ids are stored outside of this project, e.g. in calls of `/hooks`
    expect(introspection.getObject(sunElevation)?.id).toBe(
      '2a260239-7bb3-5805-afc2-96b0a56f37ed',
    );
  });

  test('root has a fixed id', () => {
    const root = {};

    expect(new Introspection(root).getObject(root)?.id).toBe(
      PATH_UUID_NAMESPACE,
    );
  });

  test('first reference becomes the main one', () => {
    const led = {};
    const room = { devices: { light: { led } }, led };
    const introspection = new Introspection({ room });

    const { first, last, longest, mainReference, references, shortest } =
      introspection.getObject(led) ?? {};

    expect(references?.size).toBe(2);
    expect(mainReference?.pathString).toBe('room.devices.light.led');
    expect(first).toBe(mainReference);
    expect(last?.pathString).toBe('room.led');
    expect(longest).toBe(mainReference);
    expect(shortest).toBe(last);
    expect(last?.parent).toBe(room);
  });

  test('$noMainReference keeps references below from becoming the main one', () => {
    const led = {};
    const introspection = new Introspection({
      group: { $noMainReference: true, led },
      room: { led },
    });

    expect(introspection.getObject(led)?.mainReference?.pathString).toBe(
      'room.led',
    );
  });

  test('$allowMainReference makes an exception from $noMainReference', () => {
    const device = { $allowMainReference: true };
    const introspection = new Introspection({
      group: { $noMainReference: true, device },
    });

    expect(introspection.getObject(device)?.mainReference?.pathString).toBe(
      'group.device',
    );
  });
});
