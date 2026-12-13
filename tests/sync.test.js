// Backend mirror sync decisions + queued-receipt drain selection.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createLedger } from '../src/ledger/api.js';
import { compareLogs, isPrefix, queuedReceipts } from '../src/app/lib/sync.js';

const ev = (seq) => ({ seq, id: `evt_${seq}`, hash: `hash${seq}` });

test('sync compare: equal, push (incl. empty server), pull, conflict', () => {
  assert.equal(compareLogs([ev(1), ev(2)], [ev(1), ev(2)]).action, 'equal');
  assert.equal(compareLogs([], []).action, 'equal');
  assert.equal(compareLogs([ev(1)], []).action, 'push');
  const push = compareLogs([ev(1), ev(2)], [ev(1)]);
  assert.equal(push.action, 'push');
  assert.equal(push.ahead, 1);
  const pull = compareLogs([ev(1)], [ev(1), ev(2)]);
  assert.equal(pull.action, 'pull');
  assert.equal(pull.ahead, 1);
  // Same seq, different hash/id on either side: diverged.
  assert.equal(compareLogs([ev(1), { seq: 2, id: 'evt_x', hash: 'hashX' }], [ev(1), ev(2)]).action, 'conflict');
  assert.equal(compareLogs([{ seq: 1, id: 'evt_a', hash: 'h' }], [ev(1)]).action, 'conflict');
});

test('sync compare works on real sealed ledger events', () => {
  const ledger = createLedger({ now: () => 1000 });
  const c = ledger.addCustomer({ name: 'Ramesh' }).customer;
  ledger.append('credit', { customerId: c.id, amount: 10 });
  const all = ledger.getEvents();
  assert.equal(compareLogs(all, all).action, 'equal');
  assert.equal(compareLogs(all, all.slice(0, 0)).action, 'push');
  assert.equal(compareLogs(all.slice(0, 0), all).action, 'pull');
  assert.equal(isPrefix(all.slice(0, 1), all), all.length <= 1);
});

test('queuedReceipts: queued source=receipt without a sent/failed follow-up', () => {
  const msgs = [
    { customerId: 'c1', body: 'Rs 10 udhaar', status: 'queued', source: 'receipt' },
    { customerId: 'c2', body: 'Rs 20 udhaar', status: 'queued', source: 'receipt' },
    { customerId: 'c2', body: 'Rs 20 udhaar', status: 'sent', source: 'receipt-delivery' },
    { customerId: 'c3', body: 'Rs 30 udhaar', status: 'failed', source: 'receipt-delivery' },
    { customerId: 'c3', body: 'Rs 30 udhaar', status: 'queued', source: 'receipt' },
    { customerId: 'c4', body: 'hello', status: 'queued', source: 'settlement' }
  ];
  const queued = queuedReceipts(msgs);
  assert.equal(queued.length, 1);
  assert.equal(queued[0].customerId, 'c1', 'only the never-attempted receipt remains');
});
