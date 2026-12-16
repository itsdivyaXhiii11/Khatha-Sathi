// Phase 9 — trust layer: disputes, resolves, and derived disputed state.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createLedger } from '../src/ledger/api.js';

const T0 = Date.UTC(2026, 11, 12, 4, 30, 0);

function setup() {
  const ledger = createLedger({ now: () => T0 });
  const { customer } = ledger.addCustomer({ name: 'Ramesh' });
  return { ledger, customer };
}

test('dispute: a credit is marked disputed and shows up in the open list', () => {
  const { ledger, customer } = setup();
  const credit = ledger.append('credit', { customerId: customer.id, amount: 340, source: 'voice' });
  ledger.append('dispute', { targetId: credit.id, reason: 'Customer said galat', source: 'voice', channel: 'whatsapp' });

  const open = ledger.getOpenDisputes();
  assert.equal(open.length, 1);
  assert.equal(open[0].targetId, credit.id);
  assert.equal(open[0].customerId, customer.id);
  assert.equal(ledger.isDisputed(credit.id), true);
  assert.equal(ledger.isDisputed(credit.id), ledger.getDisputes()[0].disputed);
  assert.equal(ledger.verify().ok, true);
});

test('dispute: resolving a dispute by confirm closes it', () => {
  const { ledger, customer } = setup();
  const credit = ledger.append('credit', { customerId: customer.id, amount: 340 });
  const d = ledger.append('dispute', { targetId: credit.id, reason: 'test', source: 'inbox' });

  assert.equal(ledger.getOpenDisputes().length, 1);
  ledger.append('resolve', { targetId: d.id, action: 'confirm' });
  assert.equal(ledger.getOpenDisputes().length, 0);
  assert.equal(ledger.isDisputed(credit.id), false);
  assert.equal(ledger.verify().ok, true);
});

test('dispute: resolving one of two disputes on an entry leaves the other open', () => {
  const { ledger, customer } = setup();
  const credit = ledger.append('credit', { customerId: customer.id, amount: 340 });
  const first = ledger.append('dispute', { targetId: credit.id, reason: 'first' });
  const second = ledger.append('dispute', { targetId: credit.id, reason: 'second' });

  ledger.append('resolve', { targetId: first.id, action: 'confirm' });
  const all = ledger.getDisputes();
  assert.equal(all.find((d) => d.eventId === first.id).disputed, false);
  assert.equal(all.find((d) => d.eventId === second.id).disputed, true);
  assert.deepEqual(ledger.getOpenDisputes().map((d) => d.eventId), [second.id]);
  assert.equal(ledger.isDisputed(credit.id), true);

  ledger.append('resolve', { targetId: second.id, action: 'dismiss' });
  assert.equal(ledger.getOpenDisputes().length, 0);
  assert.equal(ledger.isDisputed(credit.id), false);
  assert.equal(ledger.verify().ok, true);
});

test('dispute: correcting the disputed entry closes the dispute', () => {
  const { ledger, customer } = setup();
  const credit = ledger.append('credit', { customerId: customer.id, amount: 340 });
  ledger.append('dispute', { targetId: credit.id, reason: 'test' });
  ledger.append('correction', { targetId: credit.id, patch: { amount: 300 }, reason: 'Corrected via dispute inbox' });

  assert.equal(ledger.getOpenDisputes().length, 0);
  assert.equal(ledger.isDisputed(credit.id), false);
  const row = ledger.getBalances().find((c) => c.customerId === customer.id);
  assert.equal(row.balance, 300);
});

test('dispute: voiding the disputed entry closes the dispute', () => {
  const { ledger, customer } = setup();
  const credit = ledger.append('credit', { customerId: customer.id, amount: 340 });
  ledger.append('dispute', { targetId: credit.id, reason: 'test' });
  ledger.append('undo', { targetId: credit.id, reason: 'Voided via dispute inbox' });

  assert.equal(ledger.getOpenDisputes().length, 0);
  assert.equal(ledger.isDisputed(credit.id), false);
  // A fully voided single credit leaves no effective events for the customer.
  const row = ledger.getBalances().find((c) => c.customerId === customer.id);
  assert.ok(!row || row.balance === 0);
});

test('dispute: an already-voided event cannot be re-disputed', () => {
  const { ledger, customer } = setup();
  const credit = ledger.append('credit', { customerId: customer.id, amount: 340 });
  ledger.append('undo', { targetId: credit.id, reason: 'Undo first' });
  assert.throws(() => ledger.append('dispute', { targetId: credit.id, reason: 'test' }), /already voided/);
});

test('resolve: targets must be dispute events, not money events', () => {
  const { ledger, customer } = setup();
  const credit = ledger.append('credit', { customerId: customer.id, amount: 340 });
  assert.throws(() => ledger.append('resolve', { targetId: credit.id, action: 'confirm' }), /cannot be the target/);
});

test('dispute: targets must be money events, not uncorrectable types', () => {
  const { ledger, customer } = setup();
  const credit = ledger.append('credit', { customerId: customer.id, amount: 340 });
  const promise = ledger.append('promise', { customerId: customer.id, amount: 50, dueAt: T0 + 86_400_000 });
  assert.throws(() => ledger.append('dispute', { targetId: promise.id, reason: 'test' }), /cannot be the target/);
  // A dispute still applies to a money event
  const d = ledger.append('dispute', { targetId: credit.id, reason: 'test' });
  assert.equal(d.type, 'dispute');
});

test('dispute: messages are never disputed', () => {
  const { ledger, customer } = setup();
  const credit = ledger.append('credit', { customerId: customer.id, amount: 340 });
  const receipt = ledger.append('message', { customerId: customer.id, channel: 'whatsapp', body: 'Rs 340 udhaar added by demo', status: 'queued' });
  assert.throws(() => ledger.append('dispute', { targetId: receipt.id, reason: 'test' }), /cannot be the target/);
  assert.equal(receipt.data.status, 'queued');
});

test('receipt: message event records channel and body, status queued', () => {
  const { ledger, customer } = setup();
  const ev = ledger.append('message', { customerId: customer.id, channel: 'whatsapp', body: 'Rs 340 udhaar added by Demo', status: 'queued', source: 'receipt' });
  assert.equal(ev.type, 'message');
  assert.equal(ev.data.channel, 'whatsapp');
  assert.equal(ev.data.status, 'queued');
  const messages = ledger.getMessages();
  assert.equal(messages.length, 1);
  assert.equal(messages[0].eventId, ev.id);
});

test('dispute: the full chain still verifies after dispute and resolve', () => {
  const { ledger, customer } = setup();
  const credit = ledger.append('credit', { customerId: customer.id, amount: 340 });
  const d = ledger.append('dispute', { targetId: credit.id, reason: 'test', source: 'voice' });
  ledger.append('resolve', { targetId: d.id, action: 'confirm' });
  const chain = ledger.verify();
  assert.equal(chain.ok, true);
  assert.equal(ledger._log().length, 3);
});
