// Offline sync (append-only fast-forward merge) + pilot metrics.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createLedger } from '../src/ledger/api.js';
import { buildSyncPayload, planSyncMerge, compareLogs, isPrefix, queuedReceipts } from '../src/app/lib/sync.js';
import { pilotMetrics } from '../src/app/lib/pilot.js';

const NOW = Date.UTC(2026, 11, 13, 10, 0, 0);
const DAY = 24 * 60 * 60 * 1000;

function baseLedger() {
  const ledger = createLedger();
  ledger.addCustomer({ name: 'Ramesh' });
  ledger.addCustomer({ name: 'Anil' });
  const ramesh = ledger.getCustomers().find((c) => c.name === 'Ramesh');
  ledger.append('credit', { customerId: ramesh.id, amount: 340 }, { at: NOW - 2 * DAY });
  return ledger;
}

test('sync: ahead remote fast-forwards local with only the new events', () => {
  const local = baseLedger();
  const localSnap = local.exportJSON();

  const remote = createLedger(localSnap);
  const anil = remote.getCustomers().find((c) => c.name === 'Anil');
  remote.append('payment', { customerId: anil.id, amount: 100 }, { at: NOW - DAY });
  remote.append('credit', { customerId: anil.id, amount: 250 }, { at: NOW - DAY / 2 });

  const plan = planSyncMerge(localSnap, buildSyncPayload(remote.exportJSON()));
  assert.equal(plan.status, 'fast-forward');
  assert.equal(plan.newEvents, 2);
  // Merged snapshot is a valid ledger and keeps the original event ids/hashes.
  const merged = createLedger(plan.snapshot);
  assert.equal(merged.getEvents().length, 3);
  assert.equal(merged.getEvents()[0].id, localSnap.events[0].id);
  assert.equal(merged.getEvents()[0].hash, localSnap.events[0].hash);
});

test('sync: identical snapshots are up-to-date (no duplicates)', () => {
  const local = baseLedger();
  const plan = planSyncMerge(local.exportJSON(), buildSyncPayload(local.exportJSON()));
  assert.equal(plan.status, 'up-to-date');
  assert.equal(plan.newEvents, 0);
});

test('sync: diverged chains refuse to merge and change nothing', () => {
  const local = baseLedger();
  const localSnap = local.exportJSON();

  const remote = createLedger(localSnap);
  const ramesh = remote.getCustomers().find((c) => c.name === 'Ramesh');
  remote.append('credit', { customerId: ramesh.id, amount: 999 }, { at: NOW - DAY });

  const alsoLocal = createLedger(localSnap);
  const r2 = alsoLocal.getCustomers().find((c) => c.name === 'Ramesh');
  alsoLocal.append('payment', { customerId: r2.id, amount: 40 }, { at: NOW - DAY });

  const plan = planSyncMerge(alsoLocal.exportJSON(), buildSyncPayload(remote.exportJSON()));
  assert.equal(plan.status, 'diverged');
  assert.equal(plan.snapshot, undefined);
  assert.equal(plan.localOnlyEvents, 1);
  assert.equal(plan.newEvents, 1);
});

test('sync: tampered remote chain is invalid', () => {
  const local = baseLedger();
  const remote = createLedger(local.exportJSON());
  const snap = JSON.parse(JSON.stringify(remote.exportJSON()));
  snap.events[0].data.amount = 999999; // breaks the hash
  const plan = planSyncMerge(local.exportJSON(), buildSyncPayload(snap));
  assert.equal(plan.status, 'invalid');
});

test('sync: garbage payload is invalid, plain snapshot shape also accepted', () => {
  const local = baseLedger();
  assert.equal(planSyncMerge(local.exportJSON(), { nope: true }).status, 'invalid');
  assert.equal(planSyncMerge(local.exportJSON(), local.exportJSON()).status, 'up-to-date');
});

test('pilot: metrics count entries, fixes, promise outcomes', () => {
  const ledger = baseLedger();
  const ramesh = ledger.getCustomers().find((c) => c.name === 'Ramesh');
  const credit = ledger.append('credit', { customerId: ramesh.id, amount: 200 }, { at: NOW - DAY });
  ledger.append('correction', { targetId: credit.id, patch: { amount: 250 }, reason: 'heard wrong' }, { at: NOW - DAY / 2 });
  ledger.append('promise', { customerId: ramesh.id, amount: 300, dueAt: NOW - DAY }, { at: NOW - 4 * DAY });
  ledger.append('payment', { customerId: ramesh.id, amount: 300 }, { at: NOW - DAY / 3 });

  const rows = ledger.getCustomers().map((c) => {
    const row = ledger.getBalances().find((b) => b.customerId === c.id);
    return { ...c, balance: row?.balance || 0, ageDays: 40 };
  });
  const metrics = pilotMetrics({ customers: rows, events: ledger.getEvents(), now: NOW });
  assert.equal(metrics.corrections, 1);
  assert.equal(metrics.undos, 0);
  assert.equal(metrics.promises.kept, 1);
  assert.ok(metrics.entriesInWindow >= 3);
  assert.ok(metrics.fixRate > 0);
  assert.equal(metrics.debtorCount, 1);
});

/* ------------------------------------------------------------------ backend mirror sync */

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
