// Phase 3 gate: analytics questions in en/hi/kn return identical correct numbers,
// computed from effective events (corrections and undos applied).
import test from 'node:test';
import assert from 'node:assert/strict';

import { createLedger } from '../src/ledger/api.js';
import { detectAnalyticsQuestion, answerAnalyticsQuestion } from '../src/app/lib/analyticsQa.js';

const NOW = new Date(2026, 11, 13, 12).getTime();
const D = 86_400_000;

function fixture() {
  const ledger = createLedger({ now: () => NOW });
  const ramesh = ledger.addCustomer({ name: 'Ramesh' }).customer;
  const suresh = ledger.addCustomer({ name: 'Suresh' }).customer;
  const kavitha = ledger.addCustomer({ name: 'Kavitha' }).customer;
  const credit = (c, amount, daysAgo) => ledger.append('credit', { customerId: c.id, amount }, { at: NOW - daysAgo * D });
  const pay = (c, amount, daysAgo) => ledger.append('payment', { customerId: c.id, amount }, { at: NOW - daysAgo * D });

  const old = credit(ramesh, 340, 40);
  credit(ramesh, 200, 5);
  pay(ramesh, 100, 2);
  credit(suresh, 1000, 45);
  credit(suresh, 300, 1);
  credit(kavitha, 500, 35);
  pay(kavitha, 500, 4);
  // Correction: Ramesh's old credit was really 430, not 340. Undone payment must not count.
  ledger.append('correction', { targetId: old.id, patch: { amount: 430 }, reason: 'Amount corrected' }, { at: NOW - D });
  const stray = pay(kavitha, 50, 1);
  ledger.append('undo', { targetId: stray.id, reason: 'Wrong entry' }, { at: NOW - D });

  return { events: ledger.getEvents(), customers: ledger.getCustomers() };
}

const ask = (text, fx) => {
  const q = detectAnalyticsQuestion(text, { customers: fx.customers });
  assert.ok(q, `expected analytics detection for: ${text}`);
  return answerAnalyticsQuestion(q, { events: fx.events, customers: fx.customers, now: NOW });
};

test('gate: payments this week identical in English, Hindi and Kannada', () => {
  const fx = fixture();
  const en = ask('This week how much did customers pay?', fx);
  const hi = ask('इस हफ्ते कितना पेमेंट मिला?', fx);
  const kn = ask('ಈ ವಾರ ಎಷ್ಟು ಪಾವತಿ ಬಂತು?', fx);
  assert.equal(en.id, 'paymentsReceived');
  assert.equal(en.amount, 600); // 100 (2d ago) + 500 (4d ago); undone 50 excluded
  assert.equal(hi.amount, en.amount);
  assert.equal(kn.amount, en.amount);
});

test('gate: credit given this month identical across languages', () => {
  const fx = fixture();
  const en = ask('How much credit did I give this month?', fx);
  const hi = ask('इस महीने कितना उधार दिया?', fx);
  const kn = ask('ಈ ತಿಂಗಳು ಎಷ್ಟು ಉದಾರ ಕೊಟ್ಟೆ?', fx);
  assert.equal(en.id, 'creditGiven');
  assert.equal(en.amount, 500); // 200 (5d) + 300 (1d); the 40/45/35d credits are last month
  assert.equal(hi.amount, en.amount);
  assert.equal(kn.amount, en.amount);
});

test('top debtors reflects the correction (430, not 340)', () => {
  const fx = fixture();
  const res = ask('Who are my top five debtors?', fx);
  assert.equal(res.id, 'topDebtors');
  assert.deepEqual(res.rows.map((r) => [r.name, r.amount]), [['Suresh', 1300], ['Ramesh', 530]]);
});

test('overdue 30+ uses FIFO lots after partial payment', () => {
  const fx = fixture();
  const res = ask('What is overdue by more than 30 days?', fx);
  assert.equal(res.id, 'overdue30');
  // Ramesh: 430@40d minus 100 payment (consumes oldest) = 330 overdue; Kavitha settled in full.
  assert.deepEqual(res.rows.map((r) => [r.name, r.amount]), [['Suresh', 1000], ['Ramesh', 330]]);
  assert.equal(res.amount, 1330);
});

test('recovery trend compares this week with last week from effective events', () => {
  const fx = fixture();
  const res = ask('Is recovery improving compared with last week?', fx);
  assert.equal(res.id, 'recoveryTrend');
  assert.equal(res.current, 600);
  assert.equal(res.previous, 0);
  assert.equal(res.direction, 'up');
});

test('longest unpaid names the oldest remaining lot', () => {
  const fx = fixture();
  const res = ask('Which customers have not paid for the longest?', fx);
  assert.equal(res.id, 'longestUnpaid');
  assert.equal(res.name, 'Suresh');
  assert.equal(res.days, 45);
});

test('shop totals sum positive balances only', () => {
  const fx = fixture();
  const res = ask('What is my total outstanding?', fx);
  assert.equal(res.id, 'shopTotals');
  assert.equal(res.totalDue, 1830); // 1300 + 530
  assert.equal(res.debtors, 2);
});

test('customer history resolves the named customer', () => {
  const fx = fixture();
  const res = ask('Ramesh ka hisaab dikhao', fx);
  assert.equal(res.id, 'customerHistory');
  assert.equal(res.name, 'Ramesh');
  assert.equal(res.balance, 530);
  assert.equal(res.given, 630);
  assert.equal(res.collected, 100);
});

test('entry commands and per-customer balance asks are not hijacked', () => {
  const fx = fixture();
  assert.equal(detectAnalyticsQuestion('Ramesh ka 340 udhaar likho', { customers: fx.customers }), null);
  assert.equal(detectAnalyticsQuestion('Ramesh ka kitna baaki hai?', { customers: fx.customers }), null);
  assert.equal(detectAnalyticsQuestion('Ramesh ne 200 wapas kiye', { customers: fx.customers }), null);
});

test('unsupported analytics asks say so instead of inventing numbers', () => {
  const fx = fixture();
  const q = detectAnalyticsQuestion('Show me a chart of daily sales', { customers: fx.customers });
  assert.equal(q?.id, 'unsupported');
});
