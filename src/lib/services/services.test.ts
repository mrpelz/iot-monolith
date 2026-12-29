import { describe, expect, test } from '@jest/globals';

import { TestTransport } from '../../testing/transport.js';
import { Device, Service } from '../device/main.js';
import { makeLogger } from '../logging.js';
import { Bme280 } from './bme280.js';
import { Ccs811 } from './ccs811.js';
import { Indicator, IndicatorMode } from './indicator.js';
import { Led } from './led.js';
import { Mcp9808 } from './mcp9808.js';
import { Mhz19 } from './mhz19.js';
import { Output } from './output.js';
import { blink, on, OutputBinary } from './output-ng-binary.js';
import { OutputBuzzer, tone } from './output-ng-buzzer.js';
import { brightness, OutputDimmable } from './output-ng-dimmable.js';
import { OutputDimmableRGB, setRGB } from './output-ng-dimmable-rgb.js';
import { Sds011 } from './sds011.js';
import { Sgp30 } from './sgp30.js';
import { Tsl2561 } from './tsl2561.js';
import { Veml6070 } from './veml6070.js';

/** bytes of numbers in the order given, as the firmware puts them together */
const bytes = (
  ...items: ['double' | 'float' | 'uint8' | 'uint16' | 'uint32', number][]
) =>
  Buffer.concat(
    items.map(([type, value]) => {
      const buffer = Buffer.alloc(8);

      switch (type) {
        case 'double': {
          return buffer.subarray(0, buffer.writeDoubleLE(value));
        }
        case 'float': {
          return buffer.subarray(0, buffer.writeFloatLE(value));
        }
        case 'uint8': {
          return buffer.subarray(0, buffer.writeUInt8(value));
        }
        case 'uint16': {
          return buffer.subarray(0, buffer.writeUInt16LE(value));
        }
        default: {
          return buffer.subarray(0, buffer.writeUInt32LE(value));
        }
      }
    }),
  );

/** does one request: what the service sends, and what it makes of the answer */
const request = async <T, S>(
  service: Service<T, S>,
  data: S,
  answer = Buffer.alloc(0),
) => {
  const transport = new TestTransport();
  new Device(makeLogger([]), transport, null, false).addService(service);

  const result = service.request(data, undefined, false, true);

  const [id = 0, , serviceId, index, ...payload] = transport.sent.at(0) ?? [];
  transport.receive(id, ...answer);

  return {
    identifier: [serviceId, index],
    payload: Buffer.from(payload),
    result: await result,
  };
};

describe('sensors', () => {
  test('bme280', async () => {
    const { identifier, payload, result } = await request(
      new Bme280(),
      undefined,
      bytes(['float', 21.5], ['float', 45.25], ['float', 101_325]),
    );

    expect(identifier).toEqual([5, 0]);
    expect(payload).toHaveLength(0);
    expect(result).toEqual({
      humidity: 45.25,
      pressure: 101_325,
      temperature: 21.5,
    });
  });

  test('ccs811', async () => {
    const { identifier, payload, result } = await request(
      new Ccs811(),
      { humidity: 45, temperature: 21.5 },
      bytes(['uint16', 21], ['uint16', 125], ['uint16', 600]),
    );

    expect(identifier).toEqual([8, 0]);
    expect(payload).toEqual(bytes(['float', 21.5], ['float', 45]));
    expect(result).toEqual({ eco2: 600, temperature: 21, tvoc: 125 });
  });

  test('mcp9808', async () => {
    const { identifier, result } = await request(
      new Mcp9808(1),
      undefined,
      bytes(['float', -3.5]),
    );

    expect(identifier).toEqual([4, 1]);
    expect(result).toBe(-3.5);
  });

  test('mhz19', async () => {
    const { identifier, result } = await request(
      new Mhz19(),
      undefined,
      bytes(
        ['uint8', 64],
        ['uint8', 1],
        ['uint32', 800],
        ['float', 22],
        ['float', 0.5],
      ),
    );

    expect(identifier).toEqual([11, 0]);
    expect(result).toEqual({
      abc: true,
      accuracy: 64,
      co2: 800,
      temperature: 22,
      transmittance: 0.5,
    });
  });

  test('sds011', async () => {
    const { identifier, result } = await request(
      new Sds011(),
      undefined,
      bytes(['float', 2.5], ['float', 10.5]),
    );

    expect(identifier).toEqual([10, 0]);
    expect(result).toEqual({ pm025: 2.5, pm10: 10.5 });
  });

  test('sgp30', async () => {
    const { identifier, payload, result } = await request(
      new Sgp30(),
      { humidity: 45, temperature: 21.5 },
      bytes(['uint16', 1], ['uint16', 2], ['uint16', 3], ['uint16', 400]),
    );

    expect(identifier).toEqual([7, 0]);
    expect(payload).toEqual(bytes(['float', 21.5], ['float', 45]));
    expect(result).toEqual({ eco2: 400, ethanol: 2, h2: 1, tvoc: 3 });
  });

  test('tsl2561', async () => {
    const { identifier, result } = await request(
      new Tsl2561(),
      undefined,
      bytes(['float', 320]),
    );

    expect(identifier).toEqual([6, 0]);
    expect(result).toBe(320);
  });

  test('veml6070', async () => {
    const { identifier, result } = await request(
      new Veml6070(),
      undefined,
      bytes(['uint16', 1234]),
    );

    expect(identifier).toEqual([9, 0]);
    expect(result).toBe(1234);
  });

  test('empty answer of a sensor which does not work', async () => {
    const { result } = await request(new Bme280(), undefined);

    expect(result).toBeNull();
  });
});

describe('actuators', () => {
  test('output', async () => {
    const { identifier, payload } = await request(new Output(1), true);

    expect(identifier).toEqual([0xa0, 1]);
    expect(payload).toEqual(Buffer.of(1));
  });

  test('led', async () => {
    const { identifier, payload } = await request(new Led(3), 127);

    expect(identifier).toEqual([0xb0, 3]);
    expect(payload).toEqual(Buffer.of(127));
  });

  test('indicator', async () => {
    const { identifier, payload } = await request(new Indicator(0), {
      blink: 5,
      mode: IndicatorMode.BLINK,
    });

    expect(identifier).toEqual([0xc0, 0]);
    expect(payload).toEqual(Buffer.of(2, 5));
  });

  test('output-ng binary', async () => {
    const { identifier, payload } = await request(new OutputBinary(0), on());

    expect(identifier).toEqual([0x0c, 0]);
    expect(payload).toEqual(bytes(['uint32', 1], ['uint32', 0], ['uint8', 1]));
  });

  test('output-ng binary with more than one step', async () => {
    const { payload } = await request(new OutputBinary(0), blink(3, 100, 200));

    expect(payload).toEqual(
      bytes(
        ['uint32', 3],
        ['uint32', 100],
        ['uint8', 1],
        ['uint32', 200],
        ['uint8', 0],
      ),
    );
  });

  test('output-ng buzzer', async () => {
    const { identifier, payload } = await request(
      new OutputBuzzer(0),
      tone(3750),
    );

    expect(identifier).toEqual([0x0d, 0]);
    expect(payload).toEqual(
      bytes(['uint32', 1], ['uint32', 0], ['uint32', 0], ['uint32', 3750]),
    );
  });

  test('output-ng dimmable', async () => {
    const { identifier, payload } = await request(
      new OutputDimmable(0),
      brightness(0.25, 600),
    );

    expect(identifier).toEqual([0x0e, 0]);
    expect(payload).toEqual(
      bytes(['uint32', 1], ['uint32', 0], ['uint32', 600], ['double', 0.25]),
    );
  });

  test('output-ng dimmable rgb', async () => {
    const { identifier, payload } = await request(
      new OutputDimmableRGB(0),
      setRGB({ b: 0.75, g: 0.5, r: 0.25 }, 600),
    );

    expect(identifier).toEqual([0x0f, 0]);
    expect(payload).toEqual(
      bytes(
        ['uint32', 1],
        ['uint32', 0],
        ['uint32', 600],
        ['double', 0.25],
        ['double', 0.5],
        ['double', 0.75],
      ),
    );
  });
});
