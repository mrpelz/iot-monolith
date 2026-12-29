import { describe, expect, test } from '@jest/globals';

import { Event } from '../device/main.js';
import { Button } from './button.js';
import { ESPNow } from './esp-now.js';
import { Ev1527Button } from './ev1527-button.js';
import { Ev1527MotionSensor } from './ev1527-motion-sensor.js';
import { Ev1527WindowSensor } from './ev1527-window-sensor.js';
import { HmmdMotion } from './hmmd-motion.js';
import { Input } from './input.js';
import { OutputBinaryProgress } from './output-ng-progress.js';
import { Rf433 } from './rf433.js';
import { VCC } from './vcc.js';

/** what an event reports for the given bytes (id and index included) */
const ingest = <T>(event: Event<T>, bytes: number[]) => {
  const values: T[] = [];
  event.observable.observe((value) => values.push(value));

  event.ingest(Buffer.from(bytes));

  return values;
};

describe('events as sent by the firmware', () => {
  test('button', () => {
    expect(
      ingest(new Button(2), [0, 2, 1, 1, 3, 0, 0x2c, 1, 0, 0, 1, 0]),
    ).toEqual([
      {
        down: true,
        downChanged: true,
        longpress: 0,
        pressedMap: [true, false],
        previousDuration: 300,
        repeat: 3,
      },
    ]);
  });

  test('input', () => {
    expect(ingest(new Input(0), [0xa0, 0, 1])).toEqual([true]);
    expect(ingest(new Input(0), [0xa0, 0, 0])).toEqual([false]);
  });

  test('hmmd motion', () => {
    expect(ingest(new HmmdMotion(0), [0x9f, 0, 1, 0x2c, 1])).toEqual([
      { distance: 300, targetDetected: true },
    ]);
  });

  test('output-ng progress', () => {
    expect(
      ingest(new OutputBinaryProgress(0), [0x0c, 0, 1, 5, 0, 0, 0]),
    ).toEqual([{ isIterating: true, remainingIterations: 5 }]);

    expect(ingest(new OutputBinaryProgress(0), [0x0c, 0, 0])).toEqual([
      { isIterating: false, remainingIterations: undefined },
    ]);
  });

  test('vcc', () => {
    expect(ingest(new VCC(), [0xfd, 0, 0xe4, 0x0c])).toEqual([3300]);
  });

  test('esp-now', () => {
    expect(ingest(new ESPNow(), [0xfe, 0, 1, 2, 3, 4, 5, 6, 0xa0, 0])).toEqual([
      {
        data: Buffer.of(0xa0, 0),
        deviceIdentifier: Buffer.of(1, 2, 3, 4, 5, 6),
      },
    ]);
  });

  test('rf433', () => {
    expect(ingest(new Rf433(), [0xfc, 0, 1, 0x02, 0x1b, 0x12, 0])).toEqual([
      {
        data: Buffer.of(0x02),
        deviceIdentifier: Buffer.of(0x01, 0x21, 0xb0),
        protocol: 1,
        value: Buffer.of(0x02, 0x1b, 0x12, 0),
      },
    ]);
  });

  test('rf433 ignores other protocols and longer codes', () => {
    expect(ingest(new Rf433(), [0xfc, 0, 2, 2, 0x1b, 0x12, 0])).toEqual([]);
    expect(ingest(new Rf433(), [0xfc, 0, 1, 2, 0, 0, 0x10])).toEqual([]);
    // the highest bit is set, which makes it a negative number when shifted
    expect(ingest(new Rf433(), [0xfc, 0, 1, 2, 0, 0, 0x90])).toEqual([]);
  });

  test('payload which is too short is ignored', () => {
    expect(ingest(new Button(0), [0, 0, 1])).toEqual([]);
    expect(ingest(new Input(0), [0xa0, 0])).toEqual([]);
    expect(ingest(new Rf433(), [0xfc, 0, 1, 2])).toEqual([]);
  });
});

test('events cut off within id and index are ignored', () => {
  expect(ingest(new Input(0), [0xa0])).toEqual([]);
  expect(ingest(new Input(0), [])).toEqual([]);
});

describe('ev1527 events', () => {
  test('button', () => {
    const [value] = ingest(new Ev1527Button(), [0, 0b0110]);

    expect(value).toMatchObject({
      four: false,
      one: false,
      three: true,
      two: true,
    });
  });

  test('button ignores repetitions shortly after', () => {
    const event = new Ev1527Button();

    expect(ingest(event, [0, 1])).toHaveLength(1);
    expect(ingest(event, [0, 1])).toHaveLength(0);
  });

  test('motion sensor', () => {
    expect(ingest(new Ev1527MotionSensor(), [0, 1])).toEqual([true]);
  });

  test('window sensor', () => {
    expect(ingest(new Ev1527WindowSensor(), [0, 0b0100])).toEqual([
      { open: false, tamperSwitch: false },
    ]);
    expect(ingest(new Ev1527WindowSensor(), [0, 0b0000])).toEqual([
      { open: true, tamperSwitch: false },
    ]);
    // tampering counts as open, whatever the contact says
    expect(ingest(new Ev1527WindowSensor(), [0, 0b0101])).toEqual([
      { open: true, tamperSwitch: true },
    ]);
  });
});
