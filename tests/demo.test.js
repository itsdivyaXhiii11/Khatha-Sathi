import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDemoLedger, DEMO_PIN, DEMO_SHOP_NAME } from '../src/app/lib/demoData.js';
import { resolveCustomer } from '../src/nlu/customers.js';

test('demo data is Momo Corner with two Rameshes and an overdue account', () => {
  const ledger = buildDemoLedger();
  assert.equal(DEMO_SHOP_NAME, 'Momo Corner');
  assert.equal(DEMO_PIN, '1234');
  assert.equal(ledger.shop.name, 'Momo Corner');
  const names = ledger.getCustomers().map((c) => c.name).filter((n) => n.startsWith('Ramesh'));
  assert.deepEqual(names.sort(), ['Ramesh Gowda', 'Ramesh Kumar']);
  assert.ok(ledger.verify().ok);
  assert.equal(resolveCustomer('ramesh ko 340 udhaar', ledger.getCustomers()).ambiguous, true);
  assert.ok(ledger.getEvents().some((e) => String(e.data?.note || '').includes('momo')));
});
