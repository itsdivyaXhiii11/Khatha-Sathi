import test from 'node:test';
import assert from 'node:assert/strict';
import { dailyTotals, impact } from '../src/app/lib/dashboard.js';

const now = new Date(2026, 11, 13, 12).getTime();
const ev = (id, type, data, at = now) => ({ id, seq: 0, type, at, data });
const events = [
  ev('a', 'credit', { customerId: 'r', amount: 340, source: 'voice' }),
  ev('b', 'credit', { customerId: 'r', amount: 100, source: 'voice' }),
  ev('c', 'payment', { customerId: 'r', amount: 200, source: 'voice' }),
  ev('d', 'correction', { targetId: 'a', patch: { amount: 430 } }),
  ev('e', 'undo', { targetId: 'b' })
];

test('daily totals follow corrections and undos', () => {
  const today = dailyTotals(events, { now }).at(-1);
  assert.deepEqual([today.given, today.collected], [430, 200]);
});

test('impact reports sample sizes and paper comparison', () => {
  const d = impact(events, [], {}, { '2026-12-13': 4 }, now);
  assert.deepEqual([d.collected, d.payments, d.voiceEntries, d.tapsSaved], [200, 1, 3, null]);
  assert.equal(d.hoursSaved, 0.1); // 3 voice entries × 75s saved vs paper / 3600
  assert.deepEqual(d.accuracy.map((a) => [a.pct, a.n]), [[33.3, 3]]);
  assert.deepEqual(d.paper, { days: 1, paper: 4, app: 2 });
});
