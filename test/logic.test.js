import test from 'node:test';
import assert from 'node:assert';
import { bucketOf, points, nextScore } from '../logic.js';
test('buckets and points', () => {
  assert.equal(bucketOf(5), '0-5'); assert.equal(bucketOf(11), '11+');
  assert.equal(points('6-10', '6-10'), 10); assert.equal(points('0-5', '6-10'), 3); assert.equal(points('0-5', '11+'), 0);
});
test('wide does not count as a legal ball', () => {
  const s = nextScore({ runs: 0, balls: 0, wickets: 0 }, { runs: 0, extra: 'wide', extraRuns: 1 });
  assert.equal(s.runs, 1); assert.equal(s.overs, '0.0');
});
