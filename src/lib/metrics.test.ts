import { afterEach, expect, test } from '@jest/globals';
import { Observable } from '@mrpelz/observable';
import { register } from 'prom-client';

import { makeLogger } from './logging.js';
import { Metrics } from './metrics.js';

afterEach(() => {
  register.clear();
});

const getMetric = async () => {
  const text = await register.getSingleMetricAsString('iot_test');

  return text.split('\n').filter((line) => !line.startsWith('#'));
};

test('Metrics sorts labels by name and follows values', async () => {
  const metrics = new Metrics(makeLogger([]));
  const value = new Observable<number | null>(1);

  metrics.addMetric('test', value, { path: 'a.b', id: '1', host: 'c' }); // eslint-disable-line sort-keys

  expect(await getMetric()).toEqual(['iot_test{host="c",id="1",path="a.b"} 1']);

  value.set(2);

  expect(await getMetric()).toEqual(['iot_test{host="c",id="1",path="a.b"} 2']);
});
