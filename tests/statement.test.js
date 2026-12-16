// Phase 10 — customer statements: running balance, text, wa.me link.
import test from 'node:test';
import assert from 'node:assert/strict';

import { buildStatement, statementText, cleanPhone, waLink } from '../src/app/lib/statement.js';

const T0 = Date.UTC(2026, 10, 1, 5, 0, 0);

function ev(id, type, amount, at) {
  return { id, type, at, data: { amount, customerId: 'c1' } };
}

test('statement: running balance follows credits and payments', () => {
  const events = [
    ev('a', 'credit', 340, T0),
    ev('b', 'credit', 120, T0 + 1000),
    ev('c', 'payment', 200, T0 + 2000),
    ev('d', 'credit', 50, T0 + 3000)
  ];
  const s = buildStatement({ customer: { id: 'c1', name: 'Ramesh' }, events, shop: 'Sharma Kirana' });
  assert.equal(s.count, 4);
  assert.equal(s.given, 510);
  assert.equal(s.paid, 200);
  assert.equal(s.close, 310);
  assert.equal(s.rows[0].balance, 340);
  assert.equal(s.rows[1].balance, 460);
  assert.equal(s.rows[2].balance, 260);
  assert.equal(s.rows[3].balance, 310);
});

test('statement: disputes do not change money, but undos void the target', () => {
  const events = [
    ev('a', 'credit', 100, T0),
    { id: 'x', type: 'dispute', at: T0 + 5, data: { targetId: 'a' } },
    { id: 'y', type: 'undo', at: T0 + 6, data: { targetId: 'a' } }
  ];
  const s = buildStatement({ customer: { id: 'c1', name: 'Ramesh' }, events });
  assert.equal(s.count, 0);
  assert.equal(s.close, 0);
});

test('statement: corrections change amount/type/customer in the effective statement', () => {
  const events = [
    { ...ev('a', 'credit', 340, T0), seq: 1 },
    { id: 'cx', type: 'correction', seq: 2, at: T0 + 10, data: { targetId: 'a', patch: { amount: 300, type: 'payment' }, reason: 'wrong kind' } },
    { id: 'cy', type: 'correction', seq: 3, at: T0 + 20, data: { targetId: 'a', patch: { customerId: 'c2' }, reason: 'wrong customer' } }
  ];
  const before = buildStatement({ customer: { id: 'c1' }, events });
  assert.equal(before.count, 0, 'entry corrected to another customer leaves this statement');
  const after = buildStatement({ customer: { id: 'c2' }, events });
  assert.equal(after.count, 1);
  assert.equal(after.paid, 300);
  assert.equal(after.close, -300);
  assert.equal(after.rows[0].event.data.amount, 300);
});

test('statement: sorts out-of-order events by date', () => {
  const events = [
    ev('a', 'credit', 100, T0 + 3000),
    ev('b', 'credit', 50, T0) // earlier, listed later
  ];
  const s = buildStatement({ customer: { id: 'c1' }, events });
  assert.equal(s.given, 150);
  assert.equal(s.rows.length, 2);
  assert.equal(s.rows[0].event.id, 'b');
});

test('cleanPhone: Indian numbers', () => {
  assert.equal(cleanPhone('9876543210'), '919876543210');
  assert.equal(cleanPhone('+91 98765 43210'), '919876543210');
  assert.equal(cleanPhone('9812345678'), '919812345678');
  assert.equal(cleanPhone('123'), '');
  assert.equal(cleanPhone('09876543210'), '919876543210');
});

test('waLink: with phone and without', () => {
  assert.equal(waLink('hello', '9876543210'), 'https://wa.me/919876543210?text=hello');
  assert.equal(waLink('hi there', ''), 'https://wa.me?text=hi+there');
});

test('statementText: includes shop, customer and balance', () => {
  const s = buildStatement({ customer: { id: 'c1', name: 'Ramesh' }, events: [ev('a', 'credit', 340, T0)], shop: 'Sharma Kirana' });
  const text = statementText({ statement: s, name: 'Ramesh' });
  assert.match(text, /Sharma Kirana/);
  assert.match(text, /Ramesh/);
  assert.match(text, /340/);
});
