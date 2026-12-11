import test from 'node:test';
import assert from 'node:assert/strict';

import { parseVersion, compareVersions, isNewer } from '../src/lib/version.js';

test('parseVersion tolera prefijos, espacios y partes faltantes', () => {
  assert.deepEqual(parseVersion('0.3.0'), [0, 3, 0]);
  assert.deepEqual(parseVersion('v1.2.10'), [1, 2, 10]);
  assert.deepEqual(parseVersion('2'), [2, 0, 0]);
  assert.deepEqual(parseVersion(''), [0, 0, 0]);
  assert.deepEqual(parseVersion(undefined), [0, 0, 0]);
  assert.deepEqual(parseVersion('1.x.3'), [1, 0, 3]);
});

test('compareVersions ordena numéricamente, no alfabéticamente', () => {
  assert.equal(compareVersions('0.10.0', '0.9.0'), 1); // 10 > 9
  assert.equal(compareVersions('0.3.0', '0.3.0'), 0);
  assert.equal(compareVersions('1.0.0', '0.99.99'), 1);
  assert.equal(compareVersions('0.2.1', '0.3.0'), -1);
});

test('isNewer sólo con versiones estrictamente mayores', () => {
  assert.equal(isNewer('0.4.0', '0.3.0'), true);
  assert.equal(isNewer('0.3.0', '0.3.0'), false);
  assert.equal(isNewer('0.2.9', '0.3.0'), false);
  assert.equal(isNewer('v0.3.1', '0.3.0'), true);
  assert.equal(isNewer(undefined, '0.3.0'), false);
});
