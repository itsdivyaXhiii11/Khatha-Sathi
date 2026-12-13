// Unit tests for the ledger engine: hashing, chaining, derivation, corrections, undos, tamper detection.
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';

import { sha256 } from '../src/ledger/sha256.js';
import { GENESIS, verifyChain, chainDigest, canonicalJSON } from '../src/ledger/chain.js';
import { createLedger, LedgerError } from '../src/ledger/api.js';
import { buildSeed, DEMO_NOW, DEMO_CUSTOMERS, DEMO_SUPPLIERS } from '../src/ledger/seed.js';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 1, 4, 0, 0);

const CUSTOMERS = [
  { id: 'c_a', name: 'Asha', aliases: ['asha'] },
  { id: 'c_b', name: 'Bala', aliases: ['bala'] },
  { id: 'c_c', name: 'Chetan', aliases: ['chetan'] }
];

const fresh = (extra = {}) => createLedger({ customers: CUSTOMERS, now: () => T0, ...extra });

const clone = (v) => JSON.parse(JSON.stringify(v));

/* ------------------------------------------------------------------ hashing */

test('sha256 matches node:crypto on text, unicode and long input', () => {
  const cases = ['', 'abc', 'Ramesh ka 340 udhaar', 'रमेश का ₹340 उधार', 'ರಮೇಶನಿಗೆ ೩೪೦', '🙂', 'x'.repeat(5000)];
  for (const text of cases) {
    assert.equal(sha256(text), createHash('sha256').update(text, 'utf8').digest('hex'), JSON.stringify(text.slice(0, 20)));
  }
});

test('sha256 matches node:crypto on random binary-ish input', () => {
  for (let i = 0; i < 100; i++) {
    const s = randomBytes(i % 101).toString('base64') + i;
    assert.equal(sha256(s), createHash('sha256').update(s, 'utf8').digest('hex'));
  }
});

test('canonicalJSON is key-order independent', () => {
  assert.equal(canonicalJSON({ b: 1, a: { d: 2, c: [1, { z: 1, y: 2 }] } }), canonicalJSON({ a: { c: [1, { y: 2, z: 1 }], d: 2 }, b: 1 }));
});

/* ------------------------------------------------------------------ chain */

test('first event links to genesis, each event links to the one before', () => {
  const l = fresh();
  const e1 = l.append('credit', { customerId: 'c_a', amount: 100 }, { at: T0 });
  const e2 = l.append('credit', { customerId: 'c_a', amount: 50 }, { at: T0 + 1 });

  assert.equal(e1.prev, GENESIS);
  assert.equal(e2.prev, e1.hash);
  assert.equal(e1.seq, 1);
  assert.equal(e2.seq, 2);
  assert.match(e1.hash, /^[0-9a-f]{64}$/);
  assert.equal(e1.id, `evt_${e1.hash.slice(0, 16)}`);
  assert.deepEqual(l.verify().ok, true);
});

test('verify rejects a log that was already broken when loaded', () => {
  const l = fresh();
  l.append('credit', { customerId: 'c_a', amount: 100 }, { at: T0 });
  const broken = clone(l._log());
  broken[0].data.amount = 999;
  assert.throws(() => createLedger({ customers: CUSTOMERS, events: broken }), (err) => err instanceof LedgerError && err.code === 'BAD_CHAIN');
});

/* ------------------------------------------------------------------ derivation */

test('balance equals the sum of events (never stored)', () => {
  const l = fresh();
  l.append('credit', { customerId: 'c_a', amount: 340 }, { at: T0 });
  l.append('credit', { customerId: 'c_a', amount: 120 }, { at: T0 + 1 });
  l.append('payment', { customerId: 'c_a', amount: 200 }, { at: T0 + 2 });
  l.append('credit', { customerId: 'c_b', amount: 75 }, { at: T0 + 3 });

  const expected = l._log().reduce((n, e) => {
    if (e.type === 'credit') return n + e.data.amount;
    if (e.type === 'payment' || e.type === 'writeoff') return n - e.data.amount;
    return n;
  }, 0);

  const balances = l.getBalances();
  assert.equal(balances.reduce((n, r) => n + r.balance, 0), expected);
  assert.equal(l.getTotals().outstanding, expected);
  assert.equal(l.getBalances().find((r) => r.customerId === 'c_a').balance, 260);
});

test('totals separate outstanding from advances', () => {
  const l = fresh();
  l.append('credit', { customerId: 'c_a', amount: 100 }, { at: T0 });
  l.append('payment', { customerId: 'c_a', amount: 150 }, { at: T0 + 1 });
  l.append('credit', { customerId: 'c_b', amount: 60 }, { at: T0 + 2 });

  const t = l.getTotals();
  assert.equal(t.outstanding, 60);
  assert.equal(t.advances, 50);
  assert.equal(t.net, 10);
});

test('ageing uses FIFO: payments settle the oldest credit first', () => {
  const l = fresh();
  l.append('credit', { customerId: 'c_a', amount: 100 }, { at: T0 });
  l.append('credit', { customerId: 'c_a', amount: 50 }, { at: T0 + 10 * DAY });
  l.append('payment', { customerId: 'c_a', amount: 120 }, { at: T0 + 20 * DAY });

  const ageing = l.getAgeing({ asOf: T0 + 25 * DAY });
  assert.equal(ageing.d0_7, 0);
  assert.equal(ageing.d8_30, 30); // 30 left from the second lot (15 days old)
  assert.equal(ageing.total, 30);

  const row = l.getBalances({ asOf: T0 + 25 * DAY })[0];
  assert.equal(row.balance, 30);
  assert.equal(row.ageDays, 15);
});

test('an advance offsets the next credit immediately', () => {
  const l = fresh();
  l.append('payment', { customerId: 'c_a', amount: 100 }, { at: T0 });
  l.append('credit', { customerId: 'c_a', amount: 40 }, { at: T0 + 2 * DAY });

  const row = l.getBalances({ asOf: T0 + 5 * DAY })[0];
  assert.equal(row.balance, -60);
  assert.equal(row.advance, 60);
  assert.deepEqual(row.buckets, { d0_7: 0, d8_30: 0, d31_60: 0, d60p: 0 });
});

/* ------------------------------------------------------------------ corrections */

test('correction changes the derived balance and leaves the original untouched', () => {
  const l = fresh();
  const original = l.append('credit', { customerId: 'c_a', amount: 340, note: 'atta' }, { at: T0 });
  const before = clone(original);

  const fix = l.append('correction', {
    targetId: original.id,
    patch: { amount: 300 },
    reason: 'Customer said ₹40 less'
  }, { at: T0 + DAY });

  assert.deepEqual(l.getEvent(original.id), before, 'original event bytes must not change');
  assert.equal(l.getEvent(original.id).hash, original.hash);
  assert.equal(l.getBalances()[0].balance, 300);
  assert.equal(l.verify().ok, true);

  const trail = l.getAuditTrail(original.id);
  assert.equal(trail.corrections.length, 1);
  assert.equal(trail.corrections[0].id, fix.id);
  assert.equal(trail.current.signed, 340 - 40);
  assert.equal(trail.chainOk, true);

  // the correction is itself chained, so it can be proven too
  assert.equal(fix.prev, original.hash);
});

test('correction can move an event to a different customer', () => {
  const l = fresh();
  const ev = l.append('credit', { customerId: 'c_a', amount: 200 }, { at: T0 });
  l.append('correction', { targetId: ev.id, patch: { customerId: 'c_b' }, reason: 'Wrong customer picked from voice' }, { at: T0 + 1 });

  const rows = l.getBalances();
  assert.equal(rows.find((r) => r.customerId === 'c_a'), undefined);
  assert.equal(rows.find((r) => r.customerId === 'c_b').balance, 200);
});

test('correction can flip a payment into a credit', () => {
  const l = fresh();
  const ev = l.append('payment', { customerId: 'c_a', amount: 100 }, { at: T0 });
  l.append('credit', { customerId: 'c_a', amount: 100 }, { at: T0 + 1 });
  l.append('correction', { targetId: ev.id, patch: { type: 'credit' }, reason: 'It was udhaar, not payment' }, { at: T0 + 2 });
  assert.equal(l.getBalances()[0].balance, 200);
});

test('correction requires a reason and a real target', () => {
  const l = fresh();
  const ev = l.append('credit', { customerId: 'c_a', amount: 100 }, { at: T0 });
  assert.throws(() => l.append('correction', { targetId: ev.id, patch: { amount: 90 } }, { at: T0 + 1 }), /reason/);
  assert.throws(() => l.append('correction', { targetId: 'evt_nope', patch: { amount: 90 }, reason: 'typo' }, { at: T0 + 1 }), (e) => e.code === 'TARGET_NOT_FOUND');
});

test('a correction cannot target another correction, an undo or a message', () => {
  const l = fresh();
  const ev = l.append('credit', { customerId: 'c_a', amount: 100 }, { at: T0 });
  const fix = l.append('correction', { targetId: ev.id, patch: { amount: 90 }, reason: 'typo' }, { at: T0 + 1 });
  assert.throws(() => l.append('correction', { targetId: fix.id, patch: { amount: 80 }, reason: 'again' }, { at: T0 + 2 }), (e) => e.code === 'IMMUTABLE_TARGET');

  const msg = l.append('message', { customerId: 'c_a', channel: 'sms', body: 'hi' }, { at: T0 + 3 });
  assert.throws(() => l.append('correction', { targetId: msg.id, patch: { amount: 80 }, reason: 'again' }, { at: T0 + 4 }), (e) => e.code === 'IMMUTABLE_TARGET');
});

/* ------------------------------------------------------------------ undo */

test('undo reverses exactly one event and nothing else', () => {
  const l = fresh();
  l.append('credit', { customerId: 'c_a', amount: 100 }, { at: T0 });
  const second = l.append('credit', { customerId: 'c_a', amount: 50 }, { at: T0 + 1 });
  l.append('payment', { customerId: 'c_a', amount: 30 }, { at: T0 + 2 });
  assert.equal(l.getBalances()[0].balance, 120);

  l.append('undo', { targetId: second.id, reason: 'duplicate' }, { at: T0 + 3 });
  assert.equal(l.getBalances()[0].balance, 70);

  // exactly one: the undo itself has no effect beyond the target
  const effects = l._log().filter((e) => e.type === 'credit' || e.type === 'payment');
  assert.equal(effects.length, 3);
});

test('the same event cannot be undone twice', () => {
  const l = fresh();
  const ev = l.append('credit', { customerId: 'c_a', amount: 100 }, { at: T0 });
  l.append('undo', { targetId: ev.id, reason: 'duplicate' }, { at: T0 + 1 });
  assert.throws(() => l.append('undo', { targetId: ev.id, reason: 'again' }, { at: T0 + 2 }), (e) => e.code === 'ALREADY_UNDONE');
});

test('undoing a corrected event reverses the corrected value', () => {
  const l = fresh();
  const ev = l.append('credit', { customerId: 'c_a', amount: 100 }, { at: T0 });
  l.append('correction', { targetId: ev.id, patch: { amount: 60 }, reason: 'counted wrong' }, { at: T0 + 1 });
  l.append('undo', { targetId: ev.id, reason: 'duplicate' }, { at: T0 + 2 });
  assert.equal(l.getBalances().length, 0);
  assert.equal(l.getTotals().outstanding, 0);
});

/* ------------------------------------------------------------------ write-off */

test('write-off needs a reason and reduces the balance', () => {
  const l = fresh();
  l.append('credit', { customerId: 'c_a', amount: 500 }, { at: T0 });
  assert.throws(() => l.append('writeoff', { customerId: 'c_a', amount: 200, reason: '' }, { at: T0 + 1 }), (e) => e.code === 'NO_REASON');

  l.append('writeoff', { customerId: 'c_a', amount: 200, reason: 'pilot: old balance cleared' }, { at: T0 + 2 });
  const row = l.getBalances()[0];
  assert.equal(row.balance, 300);
  assert.equal(row.writtenOff, 200);
  assert.equal(l.getTotals().outstanding, 300);
});

/* ------------------------------------------------------------------ validation */

test('bad amounts, unknown customers and unknown types are rejected', () => {
  const l = fresh();
  for (const amount of [0, -10, 1.5, NaN, Infinity, '100']) {
    assert.throws(() => l.append('credit', { customerId: 'c_a', amount }, { at: T0 }), (e) => e.code === 'BAD_AMOUNT', `amount ${amount}`);
  }
  assert.throws(() => l.append('credit', { customerId: 'c_nobody', amount: 10 }, { at: T0 }), (e) => e.code === 'NO_CUSTOMER');
  assert.throws(() => l.append('refund', { customerId: 'c_a', amount: 10 }, { at: T0 }), (e) => e.code === 'BAD_TYPE');
  assert.throws(() => l.append('writeoff', { customerId: 'c_a', amount: 10, reason: 'no' }, { at: T0 }), (e) => e.code === 'NO_REASON');
});

test('sealed events are frozen', () => {
  const l = fresh();
  const ev = l.append('credit', { customerId: 'c_a', amount: 100 }, { at: T0 });
  assert.throws(() => { ev.data.amount = 999; });
  assert.throws(() => { ev.hash = 'x'; });
  assert.throws(() => { ev.data.note = 'nope'; });
});

/* ------------------------------------------------------------------ tamper detection */

const tamperCases = {
  'changed amount': (evs) => { evs[1].data.amount = evs[1].data.amount + 1; },
  'changed customer': (evs) => { evs[1].data.customerId = 'c_b'; },
  'changed timestamp': (evs) => { evs[1].at = evs[1].at + 1000; },
  'changed actor': (evs) => { evs[1].actor = 'someone_else'; },
  'changed type': (evs) => { evs[1].type = 'writeoff'; },
  'deleted middle event': (evs) => { evs.splice(1, 1); },
  'reordered events': (evs) => { const t = evs[1]; evs[1] = evs[2]; evs[2] = t; },
  'forged previous hash': (evs) => { evs[2].prev = 'f'.repeat(64); },
  'forged event hash': (evs) => { evs[2].hash = 'f'.repeat(64); },
  'forged event id': (evs) => { evs[2].id = 'evt_ffffffffffffffff'; },
  'changed sequence': (evs) => { evs[2].seq = 7; },
  'added event at the end': (evs) => { evs.push({ ...evs[evs.length - 1], seq: evs.length + 1, id: 'evt_x' }); }
};

test('truncating the tail is detectable against an anchored head, not by chain alone', () => {
  const l = sampleLedger();
  const anchored = chainDigest(l._log());

  const shortened = clone(l._log());
  shortened.pop();
  // A chain by itself cannot tell a shortened log from a shorter log: the remaining
  // events are all internally valid. What catches truncation is comparing the last
  // known head/digest with a second copy (a receipt, a server, a backup).
  assert.equal(verifyChain(shortened).ok, true);
  assert.notEqual(chainDigest(shortened), anchored);
});

function sampleLedger() {
  const l = fresh();
  l.append('credit', { customerId: 'c_a', amount: 340, note: 'atta' }, { at: T0 });
  l.append('payment', { customerId: 'c_a', amount: 100 }, { at: T0 + 1 });
  l.append('credit', { customerId: 'c_b', amount: 250 }, { at: T0 + 2 });
  l.append('writeoff', { customerId: 'c_b', amount: 50, reason: 'small balance cleared' }, { at: T0 + 3 });
  return l;
}

for (const [name, mutate] of Object.entries(tamperCases)) {
  test(`tampering is detected: ${name}`, () => {
    const l = sampleLedger();
    assert.equal(l.verify().ok, true);

    const evs = clone(l._log());
    mutate(evs);

    const res = verifyChain(evs);
    assert.equal(res.ok, false, `${name} must fail verification`);
    assert.ok(res.reason, 'a reason is reported');
    assert.ok(res.atSeq >= 1, 'the failing sequence number is reported');
  });
}

test('a loaded tampered log is refused, not silently repaired', () => {
  const l = sampleLedger();
  const evs = clone(l._log());
  evs[0].data.amount = 1;
  assert.throws(() => createLedger({ customers: CUSTOMERS, events: evs }), (e) => e.code === 'BAD_CHAIN');
});

test('a tampered supplier log is refused too', () => {
  const l = createLedger({ customers: CUSTOMERS, suppliers: [{ id: 's_x', name: 'X' }] });
  l.appendSupplier('purchase', { supplierId: 's_x', amount: 1000 }, { at: T0 });
  const evs = clone(l._supplierLog());
  evs[0].data.amount = 10;
  assert.throws(() => createLedger({ customers: CUSTOMERS, suppliers: [{ id: 's_x', name: 'X' }], supplierEvents: evs }), (e) => e.code === 'BAD_CHAIN');
});

/* ------------------------------------------------------------------ suppliers */

test('supplier balances derive from supplier events and have their own chain', () => {
  const suppliers = [{ id: 's_x', name: 'X' }, { id: 's_y', name: 'Y' }];
  const l = createLedger({ customers: CUSTOMERS, suppliers, now: () => T0 });
  l.appendSupplier('purchase', { supplierId: 's_x', amount: 1000 }, { at: T0 });
  l.appendSupplier('purchase', { supplierId: 's_x', amount: 500 }, { at: T0 + 1 });
  l.appendSupplier('payment', { supplierId: 's_x', amount: 1200 }, { at: T0 + 2 });
  l.appendSupplier('purchase', { supplierId: 's_y', amount: 300 }, { at: T0 + 3 });

  const rows = l.getSuppliers();
  assert.equal(rows.find((r) => r.id === 's_x').payable, 300);
  assert.equal(rows.find((r) => r.id === 's_y').payable, 300);
  assert.equal(l.verify().suppliers.checked, 4);
  // supplier events never touch the customer ledger
  assert.equal(l._log().length, 0);
  assert.throws(() => l.appendSupplier('writeoff', { supplierId: 's_x', amount: 10 }, { at: T0 }), (e) => e.code === 'NO_REASON');
});

/* ------------------------------------------------------------------ seed */

test('demo seed: 30 customers, exactly 300 chained shop events, verified', () => {
  const seed = buildSeed();
  assert.equal(seed.customers.length, 30);
  assert.deepEqual(seed.customers, DEMO_CUSTOMERS);
  assert.equal(seed.suppliers.length, 8);

  const l = createLedger(seed);
  assert.equal(l._log().length, 300);
  assert.equal(l.verify().ok, true);
  assert.equal(l._supplierLog().length, 22);

  const counts = {};
  for (const e of l._log()) counts[e.type] = (counts[e.type] || 0) + 1;
  assert.equal(counts.credit, 190);
  assert.equal(counts.payment, 80);
  assert.equal(counts.correction, 6);
  assert.equal(counts.undo, 4);
  assert.equal(counts.writeoff, 3);
  assert.equal(counts.promise, 9);
  assert.equal(counts.message, 8);

  const balances = l.getBalances({ asOf: DEMO_NOW });
  const sum = balances.reduce((n, r) => n + r.balance, 0);
  const totals = l.getTotals({ asOf: DEMO_NOW });
  assert.equal(sum, totals.outstanding - totals.advances);
  assert.ok(totals.outstanding > 0);
  assert.ok(balances.every((b) => b.balance >= 0), 'demo has no accidental negative balances');
  assert.ok(balances.some((b) => b.ageDays > 30), 'some balance is ageing, so the UI has something to show');

  // every money event is present exactly once, and the chain covers all of them
  assert.equal(l._log().length, counts.credit + counts.payment + counts.correction + counts.undo + counts.writeoff + counts.promise + counts.message);
});

test('demo seed is deterministic', () => {
  const a = buildSeed();
  const b = buildSeed();
  assert.equal(chainDigest(a.events), chainDigest(b.events));
  assert.deepEqual(a.events, b.events);
});

test('demo data exports the schema collections (incl. Phase 13 extras)', () => {
  const seed = buildSeed();
  assert.deepEqual(Object.keys(seed).sort(), ['customers', 'events', 'extras', 'shop', 'supplierEvents', 'suppliers', 'version']);
  assert.ok(seed.shop.id);
  assert.ok(DEMO_SUPPLIERS.every((s) => s.id && s.name));
});
