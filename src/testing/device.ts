import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const DEVICE = fileURLToPath(
  new URL('../../dist/testing/device', import.meta.url),
);

export type Protocol = 'tcp' | 'udp';

export type SimulatedDevice = {
  /** see the beginning of `device.cpp` */
  command: (command: string) => void;
  /** lines written since the last call of this function */
  getOutput: () => string[];
  port: number;
  stop: () => Promise<void>;
};

/** Starts the simulated device (`device.cpp`) as a process of its own. */
export const startDevice = async (
  protocol: Protocol,
  port = 0,
): Promise<SimulatedDevice> => {
  const device = spawn(DEVICE, [protocol, String(port)], {
    env: {},
    stdio: ['pipe', 'pipe', 'inherit'],
  });

  const exit = once(device, 'exit');

  const output: string[] = [];
  const lines = createInterface(device.stdout);
  lines.on('line', (line) => output.push(line));

  await Promise.race([
    once(lines, 'line'),
    exit.then(() => {
      throw new Error('simulated device did not start');
    }),
  ]);

  // "listening <port>"
  const [, usedPort] = output.shift()?.split(' ') ?? [];

  return {
    command: (command) => device.stdin.write(`${command}\n`),
    getOutput: () => output.splice(0),
    port: Number(usedPort),
    stop: async () => {
      device.stdin.end();
      await exit;
    },
  };
};
