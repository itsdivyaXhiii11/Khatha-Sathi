// Phase 13 — credit intelligence (JS port of backend/app/credit).
// Same rules as the Python backend: reliability, safe credit check, forecast,
// settlements, Learn Your Shop. Every number computed by code from events.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { createLedger } from '../src/ledger/api.js';
import {
  DEFAULT_CREDIT_CONFIG, mergeCreditConfig, buildLedgers, reliabilityScore,
  creditCheck, forecastCollections, settlementFigures, settlementMessage,
  settlementValidUntil, settlementStatus, resolveName, applyCorrections,
  parseCreditCheckCommand
} from '../src/app/lib/credit.js';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 12, 5, 0, 0);
const daysAgo = (n) => NOW - n * DAY;

function shopWith(build) {
  const ledger = createLedger({ now: () => NOW });
  const ramesh = ledger.addCustomer({ name: 'Ramesh' }).customer;
  const suresh = ledger.addCustomer({ name: 'Suresh' }).customer;
  const mahesh = ledger.addCustomer({ name: 'Mahesh' }).customer;
  const ev = (type, who, amount, at, extra = {}) =>
    ledger.append(type, { customerId: who.id, amount, ...extra }, { at });
  build({ ramesh, suresh, mahesh, ev, ledger });
  return { ledger, events: ledger.getEvents(), ramesh, suresh, mahesh };
}

// A customer who repays inside 15-day terms every time, plus a kept promise.
function reliableShop() {
  return shopWith(({ ramesh, ev }) => {
    for (const [opened, closed, amt] of [[110, 100, 400], [90, 82, 650], [70, 60, 300], [45, 40, 500]]) {
      ev('credit', ramesh, amt, daysAgo(opened));
      ev('payment', ramesh, amt, daysAgo(closed));
    }
    ev('promise', ramesh, 500, daysAgo(12), { dueAt: daysAgo(5) });
    ev('credit', ramesh, 500, daysAgo(12));
    ev('payment', ramesh, 500, daysAgo(6));
  });
}

test('reliability: on-time repayer scores good with factors shown', () => {
  const { events, ramesh } = reliableShop();
  const rel = reliabilityScore(buildLedgers(events).get(ramesh.id), DEFAULT_CREDIT_CONFIG, NOW);
  assert.equal(rel.status, 'scored');
  assert.equal(rel.band, 'good');
  assert.ok(rel.score >= 75 && rel.score <= 100);
  assert.equal(rel.inputs.onTimeCredits, 5);
  assert.ok(rel.components.length >= 2);
  assert.ok(rel.explanation[0].includes('100%'));
});

test('reliability: new customer is insufficient_data, never a warning', () => {
  const { events, mahesh } = shopWith(({ mahesh, ev }) => ev('credit', mahesh, 300, daysAgo(3)));
  const rel = reliabilityScore(buildLedgers(events).get(mahesh.id), DEFAULT_CREDIT_CONFIG, NOW);
  assert.equal(rel.status, 'insufficient_data');
  assert.equal(rel.score, null);
});

test('credit check: reliable customer + small amount is green', () => {
  const { events, ramesh } = reliableShop();
  // give him an open balance of 200 first
  const { ledger } = reliableShop();
  void ledger;
  const check = creditCheck(buildLedgers(events).get(ramesh.id), 500, DEFAULT_CREDIT_CONFIG, NOW);
  assert.equal(check.indicator, 'green');
  assert.ok(check.reasons.some((r) => r.code === 'RECORD_OK'));
});

test('credit check: overdue + poor history is red', () => {
  const { events, suresh } = shopWith(({ suresh, ev }) => {
    ev('credit', suresh, 800, daysAgo(100)); ev('payment', suresh, 800, daysAgo(60));
    ev('credit', suresh, 600, daysAgo(70)); ev('payment', suresh, 600, daysAgo(35));
    ev('credit', suresh, 900, daysAgo(50));
    ev('promise', suresh, 900, daysAgo(40), { dueAt: daysAgo(30) });
    ev('promise', suresh, 900, daysAgo(28), { dueAt: daysAgo(20) });
  });
  const check = creditCheck(buildLedgers(events).get(suresh.id), 500, DEFAULT_CREDIT_CONFIG, NOW);
  assert.equal(check.indicator, 'red');
  assert.ok(check.reasons.some((r) => r.code === 'OVERDUE_RED'));
  assert.ok(check.facts.daysOverdue >= 30);
});

test('credit check: over the limit is red even for a new customer', () => {
  const { events, mahesh } = shopWith(({ mahesh, ev }) => ev('credit', mahesh, 4800, daysAgo(2)));
  const check = creditCheck(buildLedgers(events).get(mahesh.id), 500, DEFAULT_CREDIT_CONFIG, NOW);
  assert.equal(check.indicator, 'red');
  assert.ok(check.reasons.some((r) => r.code === 'LIMIT_EXCEEDED'));
});

test('credit check: no history is grey, not red', () => {
  const { events, mahesh } = shopWith(({ mahesh, ev }) => ev('credit', mahesh, 300, daysAgo(3)));
  const check = creditCheck(buildLedgers(events).get(mahesh.id), 200, DEFAULT_CREDIT_CONFIG, NOW);
  assert.equal(check.indicator, 'grey');
});

test('forecast: range brackets the expected value and is labelled an estimate', () => {
  const { events, suresh } = shopWith(({ suresh, ev }) => {
    ev('credit', suresh, 700, daysAgo(20));
    ev('promise', suresh, 700, daysAgo(1), { dueAt: NOW + 3 * DAY });
  });
  const fc = forecastCollections(buildLedgers(events), DEFAULT_CREDIT_CONFIG, NOW, {
    names: { [suresh.id]: 'Suresh' }
  });
  assert.equal(fc.customers.length, 1);
  assert.ok(fc.range.low <= fc.range.expected && fc.range.expected <= fc.range.high);
  assert.equal(fc.promisedTotal, 700);
  assert.match(fc.disclaimer, /estimate/i);
  assert.ok(fc.byDay.length >= 1);
});

test('forecast: no promises due means no invented income', () => {
  const { events } = reliableShop();
  const fc = forecastCollections(buildLedgers(events), DEFAULT_CREDIT_CONFIG, NOW);
  assert.equal(fc.range.expected, 0);
  assert.match(fc.summary, /No promised payments/);
});

test('settlement maths is the shopkeeper amount minus balance', () => {
  assert.deepEqual(settlementFigures(1000, 700), { balance: 1000, settlementAmount: 700, discount: 300, discountPercent: 30 });
  assert.throws(() => settlementFigures(1000, 1000));
  assert.throws(() => settlementFigures(0, 100));
});

test('settlement draft speaks en/hi/kn and expires after valid_until', () => {
  const until = settlementValidUntil(NOW, 0);
  const en = settlementMessage('Ramesh', 1000, 700, NOW, until, 'en');
  const hi = settlementMessage('Ramesh', 1000, 700, NOW, until, 'hi');
  const kn = settlementMessage('Ramesh', 1000, 700, NOW, until, 'kn');
  assert.match(en, /₹1,000/); assert.match(en, /₹700/); assert.match(en, /today/);
  assert.match(hi, /₹700/); assert.match(kn, /₹700/);
  assert.equal(settlementStatus({ status: 'sent', validUntil: until }, until + 1), 'expired');
  assert.equal(settlementStatus({ status: 'sent', validUntil: until }, until - 1), 'sent');
});

test('learn: exact name matches, close spelling is only a suggestion', () => {
  const customers = [{ id: 'c1', name: 'Ramesh' }, { id: 'c2', name: 'Suresh' }];
  assert.equal(resolveName('Ramesh', customers, []).status, 'matched');
  const sug = resolveName('Ramu', customers, []);
  assert.equal(sug.status, 'suggest');
  assert.equal(sug.matches[0].customerId, 'c1');
  const aliased = resolveName('Ramu', customers, [{ customerId: 'c1', alias: 'Ramu', aliasNorm: 'ramu' }]);
  assert.equal(aliased.status, 'matched');
});

test('learn: corrections rewrite the transcript before parsing', () => {
  const out = applyCorrections('Ramu ka 340 udhaar', [{ heard: 'Ramu', meant: 'Ramesh', kind: 'customer' }]);
  assert.equal(out.corrected, 'Ramesh ka 340 udhaar');
  assert.equal(out.applied.length, 1);
  assert.equal(applyCorrections('Ramesh ka 340 udhaar', []).corrected, 'Ramesh ka 340 udhaar');
});

test('voice: "Ramesh ko 500 aur de sakta hoon?" is a credit check, not a credit', () => {
  const customers = [{ id: 'c1', name: 'Ramesh', aliases: [] }];
  const parsed = parseCreditCheckCommand('Ramesh ko 500 aur de sakta hoon?', customers);
  assert.equal(parsed.customerId, 'c1');
  assert.equal(parsed.amount, 500);
  assert.equal(parseCreditCheckCommand('Ramesh ka 500 udhaar', customers), null);
});

test('config validation rejects inconsistent weights and bands', () => {
  assert.throws(() => mergeCreditConfig({ weightOnTime: 0.9 }));
  assert.throws(() => mergeCreditConfig({ fairScore: 80 }));
  assert.equal(mergeCreditConfig().defaultCreditLimit, 5000);
});

test('no number in credit.js comes from a model: no fetch/network calls', () => {
  const src = readFileSync(new URL('../src/app/lib/credit.js', import.meta.url), 'utf8');
  assert.ok(!/fetch\(|XMLHttpRequest|openai|gpt|anthropic/i.test(src));
});
