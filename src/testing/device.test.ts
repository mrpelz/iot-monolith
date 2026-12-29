import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';
import { AnyObservable } from '@mrpelz/observable';

import { ESPNowDevice } from '../lib/device/esp-now.js';
import { Ev1527Device } from '../lib/device/ev1527.js';
import { TCPDevice } from '../lib/device/tcp.js';
import { UDPDevice } from '../lib/device/udp.js';
import { Button as ButtonEvent } from '../lib/events/button.js';
import { ESPNow } from '../lib/events/esp-now.js';
import { Ev1527Button } from '../lib/events/ev1527-button.js';
import { Ev1527WindowSensor } from '../lib/events/ev1527-window-sensor.js';
import { Input } from '../lib/events/input.js';
import {
  OutputBinaryProgress,
  OutputDimmableProgress,
} from '../lib/events/output-ng-progress.js';
import { Rf433 } from '../lib/events/rf433.js';
import { VCC } from '../lib/events/vcc.js';
import { Button } from '../lib/items/button.js';
import {
  MultiValueEvent,
  SingleValueEvent,
  StatelessMultiValueEvent,
} from '../lib/items/event.js';
import { Led } from '../lib/items/led.js';
import { Output } from '../lib/items/output.js';
import { OutputBinary } from '../lib/items/output-ng-binary.js';
import { OutputDimmable } from '../lib/items/output-ng-dimmable.js';
import { MultiValueSensor, SingleValueSensor } from '../lib/items/sensor.js';
import { makeLogger } from '../lib/logging.js';
import { Schedule } from '../lib/schedule.js';
import { Async } from '../lib/services/async.js';
import { Bme280 } from '../lib/services/bme280.js';
import { Hello } from '../lib/services/hello.js';
import { Indicator } from '../lib/services/indicator.js';
import { Led as LedService } from '../lib/services/led.js';
import { Output as OutputService } from '../lib/services/output.js';
import { OutputBinary as OutputBinaryService } from '../lib/services/output-ng-binary.js';
import { OutputDimmable as OutputDimmableService } from '../lib/services/output-ng-dimmable.js';
import { ESPNowTransport } from '../lib/transport/esp-now.js';
import { Ev1527Transport } from '../lib/transport/ev1527.js';
import { Protocol, SimulatedDevice, startDevice } from './device.js';

const logger = makeLogger([]);

/** undoes what a test has started, last thing first */
const cleanup: (() => Promise<void> | void)[] = [];

jest.setTimeout(20_000);

beforeEach(() => {
  // Devices and transports run their intervals forever, jest should still end.
  // Keepalives and connecting again are ten times as fast as usual, tests would
  // wait a second for every device to be online otherwise.
  const { setInterval } = globalThis;

  jest
    .spyOn(globalThis, 'setInterval')
    .mockImplementation(((callback: () => void, ms: number) =>
      setInterval(callback, ms / 10).unref()) as typeof setInterval);
});

afterEach(async () => {
  for (const undo of cleanup.splice(0).toReversed()) {
    // eslint-disable-next-line no-await-in-loop
    await undo();
  }

  jest.restoreAllMocks();
});

const isValue = <T>(observable: AnyObservable<T>, expected: T) =>
  new Promise<void>((resolve) => {
    observable.observe((value, observer) => {
      if (value !== expected) return;

      observer.remove();
      resolve();
    }, true);

    if (observable.value === expected) resolve();
  });

/** code sent by an EV1527: 20 bits address, 4 bits data */
const getCode = (address: number, data: number) => address * 16 + data;

const start = async (protocol: Protocol, port?: number) => {
  const simulated = await startDevice(protocol, port);
  cleanup.push(simulated.stop);

  return simulated;
};

const connect = (protocol: Protocol, port: number) => {
  const device = new (protocol === 'tcp' ? TCPDevice : UDPDevice)(
    logger,
    'localhost',
    port,
  );

  device.transport.connect();
  cleanup.push(() => device.transport.disconnect());

  return device;
};

const setup = async (protocol: Protocol) => {
  const simulated = await start(protocol);

  return { device: connect(protocol, simulated.port), simulated };
};

/** waits until the simulated device wrote as many lines */
const getLines = async ({ getOutput }: SimulatedDevice, count: number) => {
  const lines: string[] = [];

  while (lines.length < count) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
    lines.push(...getOutput());
  }

  return lines;
};

describe.each(['udp', 'tcp'] as const)('%s', (protocol) => {
  test('goes online and answers requests', async () => {
    const { device } = await setup(protocol);
    const hello = device.addService(new Hello());
    const async = device.addService(new Async());

    expect(device.isOnline.value).toBe(false);
    await isValue(device.isOnline, true);

    // the second one is requested first, but answered later
    const responses = await Promise.all([async.request(), hello.request()]);
    expect(responses).toEqual([
      Buffer.of(0x0a, 0x0b, 0x0c),
      'HELLO,simulated,BYE',
    ]);
  });

  test('reads sensors', async () => {
    const { device } = await setup(protocol);

    const schedule = new Schedule(logger, () => new Date(Date.now() + 100));
    cleanup.push(() => schedule.stop());

    const hello = new SingleValueSensor(
      device.addService(new Hello()),
      schedule,
    );
    const { state } = new MultiValueSensor(
      device.addService(new Bme280()),
      ['humidity', 'pressure', 'temperature'],
      schedule,
    );

    await isValue(state.temperature, 21.5);
    expect(state.humidity.value).toBe(40.25);
    expect(state.pressure.value).toBe(101_325);
    expect(hello.state.value).toBe('HELLO,simulated,BYE');
  });

  test('switches an output and confirms it with the indicator', async () => {
    const { device, simulated } = await setup(protocol);
    const { actualState, setState } = new Output(
      device.addService(new OutputService(1)),
      device.addService(new Indicator(0)),
    );
    expect(actualState.value).toBe(null);

    // brings the device to the desired state, without confirmation
    await isValue(actualState, false);

    setState.set(true);
    await isValue(actualState, true);
    expect(await getLines(simulated, 3)).toEqual([
      'output 1 0',
      'output 1 1',
      'indicator 0 2 3',
    ]);

    setState.set(false);
    await isValue(actualState, false);
    expect(await getLines(simulated, 2)).toEqual([
      'output 1 0',
      'indicator 0 2 2',
    ]);
  });

  test('dims a LED', async () => {
    const { device, simulated } = await setup(protocol);
    const led = new Led(device.addService(new LedService(2)));

    await isValue(led.actualOn, false);
    led.setBrightness.set(0.5);
    await isValue(led.actualBrightness, 0.5);
    led.setOn.set(true);
    await isValue(led.actualBrightness, 1);

    // corrected by gamma, half as bright for the eye
    expect(await getLines(simulated, 3)).toEqual([
      'led 2 0',
      'led 2 21',
      'led 2 255',
    ]);
  });

  test('is told when an animation has ended', async () => {
    const { device, simulated } = await setup(protocol);
    const output = new OutputBinary(
      device.addService(new OutputBinaryService(0)),
      device.addEvent(new OutputBinaryProgress(0)),
    );

    await isValue(output.actualState, false);
    expect(await getLines(simulated, 1)).toEqual(['output-ng-binary 0 0']);

    const blinking = output.blink(2);
    expect(output.animationState.value).toBe('FINITE');

    await blinking;
    expect(output.animationState.value).toBe('STATIC');
    expect(await getLines(simulated, 4)).toEqual([
      'output-ng-binary 0 1',
      'output-ng-binary 0 0',
      'output-ng-binary 0 1',
      'output-ng-binary 0 0',
    ]);
  });

  test('fades to a brightness', async () => {
    const { device, simulated } = await setup(protocol);
    const output = new OutputDimmable(
      device.addService(new OutputDimmableService(3)),
      device.addEvent(new OutputDimmableProgress(3)),
    );

    await isValue(output.actualBrightness, 0);
    output.setBrightness.set(0.25);
    await isValue(output.actualBrightness, 0.25);

    expect(await getLines(simulated, 2)).toEqual([
      'output-ng-dimmable 3 600 0',
      'output-ng-dimmable 3 600 0.25',
    ]);
  });

  test('reports buttons', async () => {
    const { device, simulated } = await setup(protocol);
    const button = new Button(device.addEvent(new ButtonEvent(1)));

    const onLongPress = jest.fn();
    button.longPress(onLongPress);
    const pressed = new Promise<void>((resolve) => {
      button.shortPress(resolve);
    });

    await isValue(device.isOnline, true);
    simulated.command('button 0 0 1 0 0 100 0 0'); // another button
    simulated.command('button 1 1 1 0 0 5000 0 1'); // down
    simulated.command('button 1 0 1 0 0 100 0 0'); // up again after 100 ms

    await pressed;
    expect(onLongPress).not.toHaveBeenCalled();
  });

  test('is restarted', async () => {
    const { device, simulated } = await setup(protocol);

    await isValue(device.isOnline, true);
    device.triggerReset();

    expect(await getLines(simulated, 1)).toEqual(['restart']);
  });

  test('is offline if it does not answer', async () => {
    const { device, simulated } = await setup(protocol);
    const output = new Output(device.addService(new OutputService(0)));

    await isValue(output.actualState, false);
    simulated.command('silent 1');

    await isValue(device.isOnline, false);
    expect(output.actualState.value).toBe(null);

    simulated.command('silent 0');
    await isValue(device.isOnline, true);
  });

  test('gets its state back after it was gone', async () => {
    const { device, simulated } = await setup(protocol);
    const { actualState, setState } = new Output(
      device.addService(new OutputService(0)),
    );

    await isValue(actualState, false);
    setState.set(true);
    await isValue(actualState, true);

    await simulated.stop();
    await isValue(actualState, null);

    const restarted = await start(protocol, simulated.port);
    await isValue(actualState, true);
    expect(await getLines(restarted, 1)).toEqual(['output 0 1']);
  });
});

describe('gateway', () => {
  const MAC_ADDRESS = '70:03:9f:07:83:df';

  test('passes on ESP-NOW', async () => {
    const { device: gateway, simulated } = await setup('udp');
    const transport = new ESPNowTransport(
      logger,
      gateway.addEvent(new ESPNow()),
    );

    const device = new ESPNowDevice(
      logger,
      transport,
      [0x70, 0x03, 0x9f, 0x07, 0x83, 0xdf],
    );
    const input = new SingleValueEvent(device.addEvent(new Input(1)));
    const vcc = new SingleValueEvent(device.addEvent(new VCC()));
    const button = new Button(device.addEvent(new ButtonEvent(0)));
    const pressed = new Promise<void>((resolve) => {
      button.shortPress(resolve);
    });

    await isValue(gateway.isOnline, true);
    simulated.command('esp-now 70:03:9f:07:83:00 input 1 0'); // another device
    simulated.command(`esp-now ${MAC_ADDRESS} input 0 0`); // another input
    simulated.command(`esp-now ${MAC_ADDRESS} input 1 1`);
    simulated.command(`esp-now ${MAC_ADDRESS} vcc 3012`);
    simulated.command(`esp-now ${MAC_ADDRESS} button 0 0 1 0 0 100 0`);

    await pressed;
    expect(input.state.value).toBe(true);
    expect(vcc.state.value).toBe(3012);
  });

  test('passes on 433 MHz', async () => {
    const { device: gateway, simulated } = await setup('udp');
    const transport = new Ev1527Transport(
      logger,
      gateway.addEvent(new Rf433()),
    );

    const remote = new StatelessMultiValueEvent(
      new Ev1527Device(logger, transport, 74_160).addEvent(new Ev1527Button()),
      ['one', 'two', 'three', 'four'],
    );
    const pressed = new Promise<string>((resolve) => {
      for (const [name, state] of Object.entries(remote.state)) {
        state.observe(() => resolve(name));
      }
    });

    const window = new MultiValueEvent(
      new Ev1527Device(logger, transport, 839_280).addEvent(
        new Ev1527WindowSensor(),
      ),
      ['open', 'tamperSwitch'],
    );

    await isValue(gateway.isOnline, true);
    simulated.command(`rf433 1 ${0xff_ff_ff_ff}`); // not from an EV1527
    simulated.command(`rf433 2 ${getCode(839_280, 0b0100)}`); // other protocol
    simulated.command(`rf433 1 ${getCode(839_280, 0b0100)}`);
    await isValue(window.state.open, false);

    simulated.command(`rf433 1 ${getCode(839_280, 0b0000)}`);
    await isValue(window.state.open, true);
    expect(window.state.tamperSwitch.value).toBe(false);

    simulated.command(`rf433 1 ${getCode(74_160, 0b0010)}`);
    expect(await pressed).toBe('two');
  });
});
