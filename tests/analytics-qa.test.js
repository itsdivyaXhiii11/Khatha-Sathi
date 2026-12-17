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

test('aaj ka total hisaab shows debited + credited totals and per-customer details', () => {
  const ledger = createLedger({ now: () => NOW });
  const ramesh = ledger.addCustomer({ name: 'Ramesh' }).customer;
  const suresh = ledger.addCustomer({ name: 'Suresh' }).customer;
  ledger.append('credit', { customerId: ramesh.id, amount: 200 }, { at: NOW - 3600_000 });
  ledger.append('payment', { customerId: ramesh.id, amount: 50 }, { at: NOW - 1800_000 });
  ledger.append('payment', { customerId: suresh.id, amount: 100 }, { at: NOW - 600_000 });
  // Yesterday's credit must not be included in today's totals.
  ledger.append('credit', { customerId: suresh.id, amount: 999 }, { at: NOW - D });
  const fx = { events: ledger.getEvents(), customers: ledger.getCustomers() };

  for (const text of ['aaj ka total hisaab', 'today total', 'आज का कुल हिसाब', 'ಇಂದು ಒಟ್ಟು ಲೆಕ್ಕ']) {
    const q = detectAnalyticsQuestion(text, { customers: fx.customers });
    assert.deepEqual({ id: q?.id, period: q?.period }, { id: 'periodTotals', period: 'today' }, text);
    const res = answerAnalyticsQuestion(q, { events: fx.events, customers: fx.customers, now: NOW });
    assert.equal(res.credit, 200, text);
    assert.equal(res.payment, 150, text);
    assert.equal(res.total, 350, text);
    assert.equal(res.net, 50, text);
    assert.equal(res.creditCount, 1, text);
    assert.equal(res.paymentCount, 2, text);
    assert.equal(res.count, 3, text);
    assert.deepEqual(
      res.rows.map((r) => [r.name, r.credit, r.payment, r.net, r.count]),
      [['Ramesh', 200, 50, 150, 2], ['Suresh', 0, 100, -100, 1]],
      text
    );
  }
});

test('complete hisaab till date returns all-time totals with customer names', () => {
  const fx = fixture();
  for (const text of [
    'complete hisaab', 'cmplt hissab', 'poora hisaab', 'sabka khata', 'complete data till date',
    'total hisaab', 'पूरा हिसाब', 'ಸಂಪೂರ್ಣ ಲೆಕ್ಕ'
  ]) {
    const q = detectAnalyticsQuestion(text, { customers: fx.customers });
    assert.deepEqual({ id: q?.id, period: q?.period }, { id: 'periodTotals', period: 'all' }, text);
  }
  const q = detectAnalyticsQuestion('complete hisaab', { customers: fx.customers });
  const res = answerAnalyticsQuestion(q, { events: fx.events, customers: fx.customers, now: NOW });
  // All effective entries, not just today: Ramesh 630/100, Suresh 1300/0, Kavitha 500/500.
  assert.equal(res.credit, 2430);
  assert.equal(res.payment, 600);
  assert.equal(res.total, 3030);
  assert.equal(res.net, 1830);
  assert.equal(res.count, 7);
  assert.deepEqual(
    res.rows.map((r) => [r.name, r.credit, r.payment, r.net]),
    [['Suresh', 1300, 0, 1300], ['Kavitha', 500, 500, 0], ['Ramesh', 630, 100, 530]]
  );
});

test('named customer + complete hisaab stays a customer history ask', () => {
  const fx = fixture();
  const q = detectAnalyticsQuestion('Ramesh ka poora hisaab', { customers: fx.customers });
  assert.deepEqual({ id: q?.id, name: 'Ramesh' }, { id: 'customerHistory', name: 'Ramesh' });
});

test('period totals do not hijack a per-customer balance question', () => {
  const fx = fixture();
  const q = detectAnalyticsQuestion('Ramesh ka aaj ka total kitna baaki hai?', { customers: fx.customers });
  assert.notEqual(q?.id, 'periodTotals');
});
