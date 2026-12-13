import test from 'node:test';
import assert from 'node:assert/strict';
import { logMetric, readLog, summarize } from '../src/app/lib/metrics.js';

const entry = (id, at, source = 'voice') => ({ id, at, type: 'credit', data: { source, amount: 10 } });

test('counts voice entries, fixes and taps per mode', () => {
  const events = [entry('a', 5), entry('b', 20), entry('c', 21), entry('d', 22, 'manual'),
    { id: 'x', at: 23, type: 'correction', data: { targetId: 'c' } }];
  const log = [{ kind: 'entry', eventId: 'b', taps: 0, at: 20, mode: 'pilot' }, { kind: 'ask', at: 20, mode: 'pilot' }];
  const m = summarize(events, log, { pilotStartedAt: 10 }, 'pilot');
  assert.deepEqual([m.entries, m.voiceEntries, m.wrongSaves, m.accuracyPct, m.asks, m.avgTaps], [3, 2, 1, 50, 1, 0]);
  assert.equal(summarize(events, log, { pilotStartedAt: 10 }, 'test').entries, 1);
  assert.equal(summarize(events, log, { demo: true }).mode, 'demo');
});

test('log survives bad storage', () => {
  const bad = { getItem: () => '{', setItem: () => { throw new Error('full'); } };
  assert.deepEqual(readLog(bad), []);
  assert.doesNotThrow(() => logMetric({ kind: 'ask' }, bad));
});
