import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { expect, test } from '@jest/globals';

const ROOT = new URL('../../', import.meta.url);

const ALLOWED = /^(?:@mrpelz\/|uuid$)/;
const IMPORT = /(?:from|import)\s*\(?\s*["'](?<specifier>[^"']+)["']/g;

/** packages a built file imports, on its own or through other files */
const getPackages = async (
  file: URL,
  packages = new Set<string>(),
  visited = new Set<string>(),
): Promise<Set<string>> => {
  if (visited.has(file.href)) return packages;
  visited.add(file.href);

  const source = await readFile(fileURLToPath(file), 'utf8');

  for (const { groups } of source.matchAll(IMPORT)) {
    const specifier = groups?.specifier;
    if (!specifier) continue;

    if (specifier.startsWith('.')) {
      // eslint-disable-next-line no-await-in-loop
      await getPackages(new URL(specifier, file), packages, visited);
    } else {
      packages.add(specifier);
    }
  }

  return packages;
};

// iot-webinterface runs these files in the browser: what they import ends up
// there as well, so nothing of the server must be added (e.g. logging, zod)
test.each([
  './tree',
  './tree-introspection',
  './tree-parents',
  './tree-paths',
  './tree-serialization',
])('%s only imports what may run in a browser', async (name) => {
  const { exports } = JSON.parse(
    await readFile(new URL('package.json', ROOT), 'utf8'),
  );

  const packages = await getPackages(new URL(exports[name].default, ROOT));

  expect(packages.size).toBeGreaterThan(0);
  expect([...packages].filter((specifier) => !ALLOWED.test(specifier))).toEqual(
    [],
  );
});
