// Privacy-safe anonymization: PII erased from profiles, ledger + hash chain intact.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createLedger } from '../src/ledger/api.js';

const T0 = Date.UTC(2026, 11, 13, 4, 30, 0);

function setup() {
  const ledger = createLedger({ now: () => T0 });
  const { customer } = ledger.addCustomer({ name: 'Ramesh', phone: '9845011299', aliases: ['Ramu'] });
  ledger.append('credit', { customerId: customer.id, amount: 340, transcript: 'Ramesh ka 340 udhaar' });
  return { ledger, customer };
}

test('anonymize: name/phone/aliases erased, balance+history survive, chain verifies', () => {
  const { ledger, customer } = setup();
  const before = ledger.getEvents().length;
  const { customer: anon, balance } = ledger.anonymizeCustomer(customer.id);
  assert.equal(balance, 340, 'outstanding balance is reported, not blocked');
  assert.ok(anon.anonymizedAt);
  assert.ok(anon.removedAt, 'hidden from lists like a removal');
  assert.doesNotMatch(anon.name, /Ramesh/);
  assert.equal(anon.phone, null);
  assert.deepEqual(anon.aliases, []);
  assert.equal(ledger.getEvents().length, before, 'no events added or rewritten');
  assert.equal(ledger.verify().ok, true, 'hash chain still verifies');
  assert.equal(ledger.getBalances().find((b) => b.customerId === customer.id).balance, 340);
});

test('anonymize: erased name no longer resolves and cannot take new entries', () => {
  const { ledger, customer } = setup();
  ledger.anonymizeCustomer(customer.id);
  assert.throws(
    () => ledger.append('credit', { customerId: customer.id, amount: 10 }),
    (err) => err.code === 'CUSTOMER_REMOVED'
  );
  const profile = ledger.getCustomers().find((c) => c.id === customer.id);
  assert.ok((profile.aliases || []).every((a) => !/ram/i.test(a)));
});

test('anonymize: alias copies on a merge target are scrubbed too', () => {
  const ledger = createLedger({ now: () => T0 });
  const src = ledger.addCustomer({ name: 'Ramesh', phone: '9845011299' }).customer;
  const tgt = ledger.addCustomer({ name: 'Ramesh Kumar', phone: '9000000001' }).customer;
  ledger.append('credit', { customerId: src.id, amount: 100 });
  ledger.mergeCustomers({ fromId: src.id, intoId: tgt.id });
  assert.ok(ledger.getCustomers().find((c) => c.id === tgt.id).aliases.some((a) => /ramesh/i.test(a)));

  ledger.anonymizeCustomer(src.id);
  const targetAfter = ledger.getCustomers().find((c) => c.id === tgt.id);
  assert.ok(!targetAfter.aliases.includes('Ramesh'), 'source name scrubbed from target aliases');
  assert.equal(targetAfter.name, 'Ramesh Kumar', 'target keeps its own identity');
});

test('anonymize: irreversible — no restore, no edit-back, re-adding the name starts fresh', () => {
  const { ledger, customer } = setup();
  ledger.anonymizeCustomer(customer.id);
  assert.throws(() => ledger.restoreCustomer(customer.id), (err) => err.code === 'ALREADY_ANONYMIZED');
  assert.throws(() => ledger.updateCustomer(customer.id, { phone: '111' }), (err) => err.code === 'ALREADY_ANONYMIZED');
  assert.throws(() => ledger.anonymizeCustomer(customer.id), (err) => err.code === 'ALREADY_ANONYMIZED');

  const again = ledger.addCustomer({ name: 'Ramesh' });
  assert.equal(again.created, true, 'same name creates a new profile, does not revive erased PII');
  assert.notEqual(again.customer.id, customer.id);
});

test('anonymize: exportJSON contains no erased identifiers in profiles', () => {
  const { ledger, customer } = setup();
  ledger.anonymizeCustomer(customer.id);
  const snapshot = JSON.stringify(ledger.exportJSON());
  const profiles = JSON.stringify(ledger.exportJSON().customers);
  assert.ok(!profiles.includes('9845011299'), 'phone gone from exported profiles');
  assert.ok(!profiles.includes('"Ramesh"'), 'name gone from exported profiles');
  assert.ok(snapshot.includes('Anonymized'), 'placeholder present');
});
