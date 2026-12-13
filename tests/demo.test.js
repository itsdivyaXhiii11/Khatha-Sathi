import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDemoLedger } from '../src/app/lib/demoData.js';
import { resolveCustomer } from '../src/nlu/customers.js';

test('demo data has two Rameshes and an overdue account', () => {
  const ledger = buildDemoLedger();
  const names = ledger.getCustomers().map((c) => c.name).filter((n) => n.startsWith('Ramesh'));
  assert.deepEqual(names.sort(), ['Ramesh Gowda', 'Ramesh Kumar']);
  assert.ok(ledger.verify().ok);
  assert.equal(resolveCustomer('ramesh ko 340 udhaar', ledger.getCustomers()).ambiguous, true);
});
