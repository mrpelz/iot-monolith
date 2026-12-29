import {
  link,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  rmdir,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from '@jest/globals';
import { Observable } from '@mrpelz/observable';
import { z } from 'zod';

import { makeLogger } from './logging.js';
import { Persistence } from './persistence.js';
import { Schedule } from './schedule.js';

const logger = makeLogger([]);

let directory: string;
let file: string;

beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'iot-monolith-'));
  file = path.join(directory, 'sub', 'persistence.json');
});

afterEach(async () => {
  await rm(directory, { recursive: true });
});

const setup = () => {
  const persistence = new Persistence(
    file,
    new Schedule(logger, () => null, false),
    logger,
  );

  const brightness = new Observable<number | null>(0);
  const on = new Observable(false);
  persistence.observe('brightness', brightness, z.number().nullable());
  persistence.observe('on', on, z.boolean());

  return { brightness, on, persistence };
};

const readStored = async () => JSON.parse(await readFile(file, 'utf8'));

describe('Persistence', () => {
  test('restores what was persisted', async () => {
    const before = setup();
    await before.persistence.restore();
    before.brightness.set(0.5);
    before.on.set(true);
    before.persistence.persist();

    const after = setup();
    await after.persistence.restore();

    expect(after.brightness.value).toBe(0.5);
    expect(after.on.value).toBe(true);
  });

  test('knows when it persisted last', async () => {
    const { persistence } = setup();
    persistence.persist();
    expect(persistence.lastPersisted.value).toBeNull();

    await persistence.restore();
    const before = Date.now();
    persistence.persist();
    const { value: persisted } = persistence.lastPersisted;
    expect(persisted).toBeGreaterThanOrEqual(before);

    // cannot be replaced by a file
    await rm(file);
    await mkdir(file);
    persistence.persist();
    expect(persistence.lastPersisted.value).toBe(persisted);
  });

  test('does not overwrite the file before it was restored', async () => {
    const before = setup();
    await before.persistence.restore();
    before.on.set(true);
    before.persistence.persist();

    const after = setup();
    // e.g. by its schedule, while the application is still starting
    after.persistence.persist();
    await after.persistence.restore();

    expect(after.on.value).toBe(true);
  });

  test('creates file and directory if there are none', async () => {
    const { brightness, on, persistence } = setup();

    await persistence.restore();
    expect(brightness.value).toBe(0);
    expect(on.value).toBe(false);

    persistence.persist();
    expect(await readStored()).toEqual({ brightness: 0, on: false });
  });

  test('ignores stored values nobody asks for anymore', async () => {
    const { brightness, on, persistence } = setup();
    await persistence.restore();

    await writeFile(file, '{"removed":1,"on":true}');
    await persistence.restore();

    expect(brightness.value).toBe(0);
    expect(on.value).toBe(true);

    persistence.persist();
    expect(await readStored()).toEqual({ brightness: 0, on: true });
  });

  test('keeps values if the file is broken', async () => {
    const { on, persistence } = setup();
    await persistence.restore();

    await writeFile(file, '{"on":tr');
    await persistence.restore();

    expect(on.value).toBe(false);
  });

  test('keeps values if the stored ones are of another kind', async () => {
    const { brightness, on, persistence } = setup();
    await persistence.restore();
    brightness.set(0.5);

    await writeFile(file, '{"brightness":null,"on":"yes"}');
    await persistence.restore();

    expect(brightness.value).toBeNull();
    expect(on.value).toBe(false);

    // the broken one is replaced
    persistence.persist();
    expect(await readStored()).toEqual({ brightness: null, on: false });
  });

  test('keeps values if the file contains something else', async () => {
    const { on, persistence } = setup();
    await persistence.restore();

    await writeFile(file, '[true]');
    await persistence.restore();

    expect(on.value).toBe(false);
  });

  test('starts with defaults if the file cannot be read, and leaves it alone', async () => {
    const { on, persistence } = setup();
    // reading a directory fails
    await mkdir(file, { recursive: true });

    await persistence.restore();
    expect(on.value).toBe(false);

    await rmdir(file);
    on.set(true);
    persistence.persist();

    await expect(readStored()).rejects.toThrow('ENOENT');
  });

  test('replaces the file instead of writing into it', async () => {
    const { on, persistence } = setup();
    await persistence.restore();
    persistence.persist();

    // another name for the same file, which keeps what would be overwritten
    const before = `${file}.before`;
    await link(file, before);

    on.set(true);
    persistence.persist();

    expect(JSON.parse(await readFile(before, 'utf8'))).toMatchObject({
      on: false,
    });
    expect(await readStored()).toMatchObject({ on: true });
    expect(await readdir(path.dirname(file))).toEqual([
      'persistence.json',
      'persistence.json.before',
    ]);
  });

  test('does not accept an identifier twice', () => {
    const { persistence } = setup();

    expect(() =>
      persistence.observe('on', new Observable(false), z.boolean()),
    ).toThrow('identifier "on" already in use');
  });
});
