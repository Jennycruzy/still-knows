import assert from 'node:assert/strict';
import { test } from 'node:test';
import { asleepFor, startNap } from '../src/home/nap.ts';

test('a gap in the ticking is a nap, told once and only just after waking', () => {
  let now = 1_000_000;
  const nap = startNap(() => now, 1_000_000);
  now += 5000;
  assert.equal(nap.justWoke(), null, 'awake all along');
  now += 280_000;
  assert.equal(nap.justWoke(), 280);
  assert.equal(nap.justWoke(), null, 'told already');
  nap.stop();
  assert.deepEqual([45, 280, 14_400].map(asleepFor), ['45 seconds', '5 minutes', '4 hours']);
});
