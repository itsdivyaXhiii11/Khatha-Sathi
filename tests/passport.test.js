import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPassport } from '../src/app/lib/passport.js';
import { dailyTotals } from '../src/app/lib/dashboard.js';
import { buildDemoLedger } from '../src/app/lib/demoData.js';
import { DEMO_NOW } from '../src/ledger/seed.js';

test('passport matches the ledger and dashboard, and leaks no customer data', () => {
  const ledger = buildDemoLedger();
  const events = ledger.getEvents();
  const p = buildPassport(events, { now: DEMO_NOW });
  const all = dailyTotals(events, { days: 400, now: DEMO_NOW });
  assert.equal(p.given, all.reduce((s, d) => s + d.given, 0));
  assert.equal(p.repaid, all.reduce((s, d) => s + d.collected, 0));
  assert.equal(p.outstanding, ledger.getTotals().outstanding);
  const text = JSON.stringify(p);
  for (const c of ledger.getCustomers()) assert.ok(!text.includes(c.name) && !(c.phone && text.includes(c.phone)));
});
