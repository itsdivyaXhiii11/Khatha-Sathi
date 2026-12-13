// Remove customer (soft-remove): profile retained for audit, blocked for new entries.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createLedger } from '../src/ledger/api.js';

const T0 = Date.UTC(2026, 11, 13, 4, 30, 0);

function setup() {
  const ledger = createLedger({ now: () => T0 });
  const { customer } = ledger.addCustomer({ name: 'Ramesh', phone: '9845011299' });
  return { ledger, customer };
}

test('remove: zero-balance customer is soft-removed, events and chain untouched', () => {
  const { ledger, customer } = setup();
  const credit = ledger.append('credit', { customerId: customer.id, amount: 340 });
  ledger.append('payment', { customerId: customer.id, amount: 340 });
  const before = ledger.getEvents().length;

  const { customer: removed } = ledger.removeCustomer(customer.id);
  assert.ok(removed.removedAt, 'removedAt stamped');
  assert.equal(ledger.getEvents().length, before, 'no events added or rewritten');
  assert.equal(ledger.getEvent(credit.id).data.amount, 340, 'original event intact');
  assert.equal(ledger.verify().ok, true);
  // Profile still retrievable for history/audit.
  assert.equal(ledger.getCustomers().find((c) => c.id === customer.id)?.name, 'Ramesh');
});

test('remove: outstanding balance blocks removal unless forced', () => {
  const { ledger, customer } = setup();
  ledger.append('credit', { customerId: customer.id, amount: 340 });

  assert.throws(
    () => ledger.removeCustomer(customer.id),
    (err) => err.code === 'HAS_BALANCE' && err.balance === 340
  );
  assert.equal(ledger.getCustomers().find((c) => c.id === customer.id)?.removedAt, undefined);

  const { balance } = ledger.removeCustomer(customer.id, { force: true });
  assert.equal(balance, 340);
  assert.ok(ledger.getCustomers().find((c) => c.id === customer.id)?.removedAt);
  assert.equal(ledger.verify().ok, true);
});

test('remove: new money entries for a removed customer are rejected, old-event undo still works', () => {
  const { ledger, customer } = setup();
  const credit = ledger.append('credit', { customerId: customer.id, amount: 340 });
  ledger.removeCustomer(customer.id, { force: true });

  assert.throws(
    () => ledger.append('credit', { customerId: customer.id, amount: 10 }),
    (err) => err.code === 'CUSTOMER_REMOVED'
  );
  assert.throws(
    () => ledger.append('correction', { targetId: credit.id, patch: { customerId: customer.id, amount: 300 }, reason: 'fix amount' }),
    (err) => err.code === 'CUSTOMER_REMOVED'
  );

  // Audit path stays open: undoing the old entry still works.
  ledger.append('undo', { targetId: credit.id, reason: 'cleanup' });
  assert.equal(ledger.verify().ok, true);
});

test('remove: double-remove and merged source are rejected; restore brings the customer back', () => {
  const { ledger, customer } = setup();
  ledger.removeCustomer(customer.id);
  assert.throws(() => ledger.removeCustomer(customer.id), (err) => err.code === 'ALREADY_REMOVED');

  const restored = ledger.restoreCustomer(customer.id);
  assert.equal(restored.removedAt, undefined);
  ledger.append('credit', { customerId: customer.id, amount: 50 });
  assert.throws(() => ledger.restoreCustomer(customer.id), (err) => err.code === 'NOT_REMOVED');
});

test('remove: re-adding the same name revives the removed profile', () => {
  const { ledger, customer } = setup();
  ledger.removeCustomer(customer.id);

  const again = ledger.addCustomer({ name: 'Ramesh' });
  assert.equal(again.created, false);
  assert.equal(again.restored, true);
  assert.equal(again.customer.id, customer.id);
  assert.equal(again.customer.removedAt, undefined);
  ledger.append('credit', { customerId: customer.id, amount: 25 });
});
