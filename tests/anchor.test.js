// Anchored head: tail truncation of the hash chain is detectable against the anchor.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createLedger } from '../src/ledger/api.js';
import {
  ANCHOR_KEY, checkAnchor, clearAnchor, headOfSnapshot, readAnchor, writeAnchor
} from '../src/app/lib/anchor.js';

function fakeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

function seeded() {
  const ledger = createLedger({ now: () => Date.UTC(2026, 11, 13) });
  const { customer } = ledger.addCustomer({ name: 'Ramesh' });
  ledger.append('credit', { customerId: customer.id, amount: 340 });
  ledger.append('payment', { customerId: customer.id, amount: 100 });
  return ledger;
}

test('anchor: intact chain matches its anchor', () => {
  const storage = fakeStorage();
  const ledger = seeded();
  const snapshot = ledger.exportJSON();
  writeAnchor(headOfSnapshot(snapshot), storage);
  assert.equal(readAnchor(storage).seq, 2);
  assert.deepEqual(checkAnchor(snapshot, readAnchor(storage)), { ok: true, reason: 'match' });
});

test('anchor: tail truncation is detected even though the chain still verifies', () => {
  const storage = fakeStorage();
  const ledger = seeded();
  const full = ledger.exportJSON();
  writeAnchor(headOfSnapshot(full), storage);

  // Attacker drops the last event: chain of the remainder still verifies.
  const truncated = { ...full, events: full.events.slice(0, -1) };
  const rebuilt = createLedger({
    shop: truncated.shop, customers: truncated.customers,
    suppliers: truncated.suppliers, events: truncated.events, supplierEvents: truncated.supplierEvents
  });
  assert.equal(rebuilt.verify().ok, true);
  assert.deepEqual(checkAnchor(truncated, readAnchor(storage)), { ok: false, reason: 'truncated' });
});

test('anchor: edited head event at the anchor seq is a mismatch', () => {
  const storage = fakeStorage();
  const ledger = seeded();
  const snapshot = ledger.exportJSON();
  const anchor = headOfSnapshot(snapshot);
  const edited = JSON.parse(JSON.stringify(snapshot));
  edited.events[edited.events.length - 1].hash = '0'.repeat(64);
  assert.deepEqual(checkAnchor(edited, anchor), { ok: false, reason: 'mismatch' });
});

test('anchor: never moves backwards for the same shop; clearing resets it', () => {
  const storage = fakeStorage();
  const ledger = seeded();
  const snapshot = ledger.exportJSON();
  writeAnchor(headOfSnapshot(snapshot), storage);
  const truncated = { ...snapshot, events: snapshot.events.slice(0, -1) };
  writeAnchor(headOfSnapshot(truncated), storage);
  assert.equal(readAnchor(storage).seq, 2, 'shorter head must not overwrite the anchor');
  clearAnchor(storage);
  assert.equal(readAnchor(storage), null);
  assert.equal(storage.getItem(ANCHOR_KEY), null);
});

test('anchor: a different shop (deliberate restore) is not flagged', () => {
  const storage = fakeStorage();
  const a = seeded();
  writeAnchor(headOfSnapshot(a.exportJSON()), storage);
  const other = createLedger({
    shop: { ...a.exportJSON().shop, createdAt: 42 },
    customers: [], suppliers: [], events: [], supplierEvents: []
  });
  assert.deepEqual(checkAnchor(other.exportJSON(), readAnchor(storage)), { ok: true, reason: 'different-shop' });
});
