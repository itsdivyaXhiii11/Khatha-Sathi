// Phase 14.3 — demo-only tweaks on top of the seed: two Rameshes and a sure overdue account.
import { createLedger } from '../../ledger/api.js';
import { buildSeed, DEMO_NOW } from '../../ledger/seed.js';

export function buildDemoLedger() {
  const seed = buildSeed();
  const customers = seed.customers.map((c) => (c.id === 'c_ramesh' ? { ...c, name: 'Ramesh Kumar' } : c));
  const ledger = createLedger({
    shop: { ...seed.shop, name: 'Khatha-Sathi Demo Store' },
    customers,
    suppliers: seed.suppliers,
    events: seed.events,
    extras: seed.extras || {},
    supplierEvents: seed.supplierEvents
  });
  const { customer } = ledger.addCustomer({ name: 'Ramesh Gowda', aliases: ['ramesh gowda'], phone: '98450 11299' });
  // Added afterwards: addCustomer would treat a shared alias as the same person.
  ledger.updateCustomer(customer.id, { aliases: ['ramesh gowda', 'ramesh'] });
  ledger.append('credit', { customerId: customer.id, amount: 1200, note: 'Monthly rashan' }, { at: DEMO_NOW - 45 * 86_400_000 });
  return ledger;
}
