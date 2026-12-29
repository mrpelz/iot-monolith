/* eslint-disable @typescript-eslint/naming-convention */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

const MAIN = fileURLToPath(new URL('../../dist/main.js', import.meta.url));

const getFreePort = async () => {
  const server = createServer().listen(0);
  await once(server, 'listening');

  const address = server.address();
  server.close();

  if (!address || typeof address === 'string') throw new Error('no free port');

  return address.port;
};

export type App = {
  /** resolves with the exit code as soon as the process has ended */
  exit: Promise<number | null>;
  /** everything written to stdout so far */
  getOutput: () => string;
  /** resolves with the exit code */
  stop: () => Promise<number | null>;
  /** e.g. `http://localhost:12345` */
  url: string;
};

/**
 * Starts the built application (`dist`) as a process of its own.
 *
 * The environment is spelled out on purpose and nothing is inherited: with
 * `CONNECT` from an `.env.local`, tests would switch real devices.
 * `environment` is added to it.
 */
export const startApp = async (
  persistencePath: string,
  environment: Record<string, string> = {},
): Promise<App> => {
  const { PORT = String(await getFreePort()) } = environment;

  const app = spawn(process.execPath, ['--use_strict', MAIN], {
    env: { PERSISTENCE_PATH: persistencePath, ...environment, PORT },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  // unlike `exit`, `close` waits for everything written
  const exit = once(app, 'close').then(([code]) => code as number | null);

  let output = '';
  let errors = '';
  app.stderr.on('data', (data) => {
    errors += data;
    process.stderr.write(data);
  });

  // `/health` is available earlier, before persisted values are restored
  await new Promise<void>((resolve, reject) => {
    app.stdout.on('data', (data) => {
      output += data;
      if (output.includes('started up successfully')) resolve();
    });

    exit.then(() => reject(new Error(`did not start up:\n${output}${errors}`)));
  });

  return {
    exit,
    getOutput: () => output,
    stop: () => {
      app.kill('SIGTERM');

      return exit;
    },
    url: `http://localhost:${PORT}`,
  };
};
