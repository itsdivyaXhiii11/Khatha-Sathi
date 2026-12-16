// Phase 6 — app-shell logic: customer profile writes, draft building for the confirmation
// card, trilingual copy completeness, formatting and row merging. No DOM needed.

import test from 'node:test';
import assert from 'node:assert/strict';

import { createLedger, createLocalLedger, STORAGE_KEY } from '../src/ledger/api.js';
import { DEMO_CUSTOMERS } from '../src/ledger/seed.js';
import { parseEntry } from '../src/nlu/parse.js';
import { buildDraft, draftFromConfirmPayload, findCustomerByName, suggestCustomers, amountChoices, uniqueAmounts } from '../src/app/lib/draft.js';
import { t, DICTS, missingKeys, LANGUAGES, speechLang } from '../src/app/lib/i18n.js';
import { mergeCustomerRows, rupees, totalOverdue, relativeDay, initials } from '../src/app/lib/format.js';
import { hashPin, verifyPin, loadSettings, saveSettings, DEFAULT_SETTINGS } from '../src/app/lib/settings.js';

const T0 = Date.UTC(2026, 11, 12, 4, 30, 0);

function fakeStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    _map: map
  };
}

/* ------------------------------------------------------------------ customers API */

test('addCustomer: creates a profile, dedupes normalized names, and emits', () => {
  const ledger = createLedger();
  const kinds = [];
  ledger.subscribe((payload) => kinds.push(payload.kind));

  const first = ledger.addCustomer({ name: '  Ramesh   Kumar ', phone: '98450 11221' });
  assert.equal(first.created, true);
  assert.equal(first.customer.name, 'Ramesh Kumar');
  assert.equal(first.customer.id, 'c_ramesh_kumar');
  assert.equal(first.customer.phone, '98450 11221');
  assert.deepEqual(first.customer.aliases, ['ramesh kumar']);

  const again = ledger.addCustomer({ name: 'ramesh kumar' });
  assert.equal(again.created, false);
  assert.equal(again.customer.id, first.customer.id);

  const viaAlias = ledger.addCustomer({ name: 'Ramesh K', aliases: ['Ramesh Kumar'] });
  assert.equal(viaAlias.created, false);
  assert.equal(viaAlias.customer.id, first.customer.id);

  assert.equal(ledger.getCustomers().length, 1);
  assert.deepEqual(kinds, ['customer']);

  const event = ledger.append('credit', { customerId: first.customer.id, amount: 340 });
  assert.equal(event.data.customerId, first.customer.id);
  assert.equal(ledger.getBalances()[0].balance, 340);
});

test('addCustomer: ids stay unique across names that slug the same, and empty names are rejected', () => {
  const ledger = createLedger();
  const a = ledger.addCustomer({ name: 'Ramesh' });
  const b = ledger.addCustomer({ name: 'Ramesh K' });
  assert.notEqual(a.customer.id, b.customer.id);
  assert.throws(() => ledger.addCustomer({ name: '   ' }), /name is required/);
});

test('updateShop: updates name/language metadata and emits; getCustomers returns every profile', () => {
  const ledger = createLedger();
  assert.equal(ledger.getCustomers().length, 0);
  ledger.addCustomer({ name: 'Lakshmi' });
  ledger.addCustomer({ name: 'Anil', aliases: ['aneel'] });
  assert.equal(ledger.getCustomers().length, 2);

  const shop = ledger.updateShop({ name: 'Sri Lakshmi Stores', language: 'kn' });
  assert.equal(shop.name, 'Sri Lakshmi Stores');
  assert.equal(shop.language, 'kn');
  assert.throws(() => ledger.updateShop({ name: '  ' }), /cannot be empty/);
});

test('updateCustomer: edits profile, keeps the old name as an alias, and never touches the chain', () => {
  const ledger = createLedger();
  const { customer } = ledger.addCustomer({ name: 'Ramesh Kumar', phone: '98450 11221' });
  ledger.append('credit', { customerId: customer.id, amount: 340 });
  const before = ledger._log().length;

  const updated = ledger.updateCustomer(customer.id, { name: 'Ramesh K', phone: '98450 00000', aliases: ['Ramu'] });
  assert.equal(updated.name, 'Ramesh K');
  assert.equal(updated.phone, '98450 00000');
  assert.ok(updated.aliases.includes('ramesh k'), 'new name is an alias');
  assert.ok(updated.aliases.includes('ramesh kumar'), 'old name survives as an alias');
  assert.ok(updated.aliases.includes('Ramu'));
  assert.equal(ledger._log().length, before, 'profile edits are not chain events');
  assert.equal(ledger.verify().ok, true);

  const stored = ledger.getCustomers()[0];
  assert.ok(stored.aliases.includes('ramesh kumar'));
});

test('updateCustomer: validates id and name, and normalizes an empty phone', () => {
  const ledger = createLedger();
  const { customer } = ledger.addCustomer({ name: 'Asha' });
  assert.throws(() => ledger.updateCustomer('c_missing', { name: 'X' }), /unknown customer/);
  assert.throws(() => ledger.updateCustomer(customer.id, { name: '   ' }), /name is required/);
  assert.equal(ledger.updateCustomer(customer.id, { phone: '' }).phone, null);
});

test('mergeCustomers: re-points live entries, keeps the chain valid, and marks the source merged', () => {
  const ledger = createLedger();
  const source = ledger.addCustomer({ name: 'Ramesh' }).customer;
  const target = ledger.addCustomer({ name: 'Ramesh Kumar', phone: '98450 11221' }).customer;
  const credit = ledger.append('credit', { customerId: source.id, amount: 340 });
  ledger.append('credit', { customerId: source.id, amount: 60 });
  ledger.append('payment', { customerId: source.id, amount: 100 });
  ledger.append('credit', { customerId: target.id, amount: 50 });
  const beforeLog = ledger._log().length;

  const result = ledger.mergeCustomers({ fromId: source.id, intoId: target.id });
  assert.equal(result.moved, 3);
  assert.equal(ledger._log().length, beforeLog + 3, 'one correction per moved entry');
  assert.equal(ledger.verify().ok, true);

  const balances = new Map(ledger.getBalances().map((b) => [b.customerId, b.balance]));
  assert.equal(balances.get(target.id), 350, 'source balance moved to the target');
  assert.equal(balances.get(source.id), undefined, 'source no longer has live entries');

  const profiles = new Map(ledger.getCustomers().map((c) => [c.id, c]));
  assert.equal(profiles.get(source.id).mergedInto, target.id);
  assert.ok(profiles.get(target.id).aliases.includes('ramesh'), 'source name is now an alias');
  assert.equal(profiles.get(target.id).phone, '98450 11221');

  const trail = ledger.getAuditTrail(credit.id);
  assert.equal(trail.corrections.length, 1);
  assert.equal(trail.current.customerId, target.id);
  assert.equal(trail.chainOk, true);
});

test('mergeCustomers: rejects bad and repeated merges, and allows chained merges to resolve', () => {
  const ledger = createLedger();
  const a = ledger.addCustomer({ name: 'A' }).customer;
  const b = ledger.addCustomer({ name: 'B' }).customer;
  const c = ledger.addCustomer({ name: 'C' }).customer;
  const ev = ledger.append('credit', { customerId: a.id, amount: 100 });

  assert.throws(() => ledger.mergeCustomers({ fromId: a.id, intoId: a.id }), /must be different/);
  assert.throws(() => ledger.mergeCustomers({ fromId: 'c_nope', intoId: b.id }), /unknown source/);
  assert.throws(() => ledger.mergeCustomers({ fromId: a.id, intoId: 'c_nope' }), /unknown target/);

  ledger.mergeCustomers({ fromId: a.id, intoId: b.id });
  assert.throws(() => ledger.mergeCustomers({ fromId: a.id, intoId: c.id }), /already merged/);

  // B is a live target, so B itself can still move to C; A's corrected entry follows it.
  assert.equal(ledger.mergeCustomers({ fromId: b.id, intoId: c.id }).moved, 1);
  const profiles = new Map(ledger.getCustomers().map((c2) => [c2.id, c2]));
  assert.equal(profiles.get(b.id).mergedInto, c.id);
  assert.equal(ledger.getAuditTrail(ev.id).current.customerId, c.id);
  assert.equal(ledger.getBalances()[0].customerId, c.id);
  assert.equal(ledger.verify().ok, true);
});

test('createLocalLedger: a new customer is persisted next to the event log', () => {
  const storage = fakeStorage();
  const ledger = createLocalLedger({
    storage,
    seed: () => ({
      version: 1,
      shop: { id: 's', name: 'Test Shop', language: 'hi', currency: 'INR', createdAt: 0 },
      customers: [],
      suppliers: [],
      events: [],
      supplierEvents: []
    })
  });
  ledger.addCustomer({ name: 'Meena', phone: '98450 00000' });
  const saved = JSON.parse(storage.getItem(STORAGE_KEY));
  assert.equal(saved.customers.length, 1);
  assert.equal(saved.customers[0].name, 'Meena');
});

/* ------------------------------------------------------------------ draft builder */

test('buildDraft: keeps a confident parsed entry ready to confirm', async () => {
  const parsed = await parseEntry('Ramesh ka teen sau chalis udhaar', { customers: DEMO_CUSTOMERS, now: T0 });
  const draft = buildDraft(parsed, 'Ramesh ka teen sau chalis udhaar', { now: T0 });
  assert.equal(draft.type, 'credit');
  assert.equal(draft.amount, 340);
  assert.equal(draft.customer.id, 'c_ramesh');
  assert.equal(draft.isNewCustomer, false);
  assert.deepEqual(draft.needs, []);
  assert.equal(draft.unsupported, false);
});

test('draftFromConfirmPayload: items and transcript survive the edit step', () => {
  const draft = draftFromConfirmPayload({
    type: 'credit',
    amount: 340,
    customerId: 'c_ramesh',
    note: 'Monthly khata',
    items: [' atta ', 'tel', ''],
    transcript: 'Ramesh ka 340 udhaar atta aur tel ke liye'
  }, DEMO_CUSTOMERS);

  assert.equal(draft.customer.id, 'c_ramesh');
  assert.deepEqual(draft.items, ['atta', 'tel']);
  assert.equal(draft.note, 'Monthly khata');
  assert.equal(draft.transcript, 'Ramesh ka 340 udhaar atta aur tel ke liye');
});

test('buildDraft: exposes two amount buttons and asks for the missing amount', () => {
  const draft = buildDraft({
    intent: 'add',
    type: 'credit',
    customer: { id: 'c_ramesh', name: 'Ramesh', isNew: false },
    amount: null,
    confidence: 0.4,
    asks: [{ code: 'amount_ambiguous' }],
    debug: { local: { amounts: [{ value: 200 }, { value: 300 }, { value: 200 }] } }
  }, 'Ramesh ka do sau ya teen sau udhaar');

  assert.deepEqual(draft.amountOptions, [200, 300]);
  assert.deepEqual(draft.needs, ['amount']);
  assert.deepEqual(amountChoices(draft), [200, 300, 50, 100, 500]);
  assert.equal(uniqueAmounts([100, 100, -5, 0, 200], 3).length, 2);
});

test('buildDraft: new customer, missing customer and unsupported intents are explicit', () => {
  const newCustomer = buildDraft({
    intent: 'add', type: 'credit', customer: { id: null, name: 'Rakesh', isNew: true }, amount: 340
  }, 'Rakesh ka 340 udhaar');
  assert.equal(newCustomer.isNewCustomer, true);
  assert.equal(newCustomer.customer.name, 'Rakesh');
  assert.deepEqual(newCustomer.needs, []);

  const noCustomer = buildDraft({ intent: 'add', type: 'payment', customer: null, amount: 200 });
  assert.deepEqual(noCustomer.needs, ['customer']);

  const undo = buildDraft({ intent: 'undo', type: null, customer: null, amount: null });
  assert.equal(undo.unsupported, true);

  const balance = buildDraft({ intent: 'balance', type: null, customer: { id: 'c_ramesh', name: 'Ramesh' }, amount: null });
  assert.equal(balance.unsupported, false);
});

test('customer matching: exact alias wins, suggestions are ranked, unknown names are new', () => {
  const exact = findCustomerByName('ramesh', DEMO_CUSTOMERS);
  assert.equal(exact.id, 'c_ramesh');
  assert.equal(findCustomerByName('Nobody Here', DEMO_CUSTOMERS), null);

  const suggestions = suggestCustomers('ram', DEMO_CUSTOMERS);
  assert.ok(suggestions.some((c) => c.name === 'Ramesh'));
});

/* ------------------------------------------------------------------ i18n + formatting */

test('i18n: every English key has Kannada and Hindi copy, and interpolation works', () => {
  assert.deepEqual(missingKeys(), { hi: [], kn: [] });
  assert.equal(t('en', 'common.daysAgo', { days: 3 }), '3 days ago');
  assert.equal(t('hi', 'common.daysAgo', { days: 3 }), '3 दिन पहले');
  assert.equal(t('kn', 'common.daysAgo', { days: 3 }), '3 ದಿನಗಳ ಹಿಂದೆ');
  assert.equal(t('en', 'no.such.key'), 'no.such.key');
  assert.equal(speechLang('kn'), 'kn-IN');
  assert.deepEqual(LANGUAGES.map((l) => l.code), ['kn', 'hi', 'en']);
  for (const lang of ['en', 'hi', 'kn']) {
    for (const key of ['home.collect', 'confirm.confirmRecord', 'voice.listening']) {
      assert.ok(DICTS[lang][key].length > 0);
    }
  }
});

test('format: rupees use Indian grouping; relative days are calendar-aware', () => {
  assert.equal(rupees(1240), '₹1,240');
  assert.equal(rupees(124000), '₹1,24,000');
  assert.equal(rupees(0), '₹0');

  const now = new Date(2026, 11, 12, 10, 0, 0).getTime();
  const today = new Date(2026, 11, 12, 8, 0, 0).getTime();
  const yesterday = new Date(2026, 11, 11, 22, 0, 0).getTime();
  const fourDays = new Date(2026, 11, 8, 9, 0, 0).getTime();
  assert.equal(relativeDay(today, now).kind, 'today');
  assert.equal(relativeDay(yesterday, now).kind, 'yesterday');
  assert.deepEqual(relativeDay(fourDays, now), { kind: 'days', days: 4 });
  assert.equal(initials('Ramesh Kumar'), 'RK');
  assert.equal(initials('ರಮೇಶ'), 'ರ');
});

test('mergeCustomerRows: a profile with no events still appears, sorted by balance', () => {
  const rows = mergeCustomerRows(
    [{ id: 'c_a', name: 'Anil', aliases: [] }, { id: 'c_b', name: 'Bhavya', aliases: [] }],
    [{ customerId: 'c_b', balance: 250, lastAt: T0, entries: 2, ageDays: 40, buckets: { d31_60: 250 }, advance: 0 }],
    T0
  );
  assert.equal(rows[0].name, 'Bhavya');
  assert.equal(rows[0].balance, 250);
  assert.equal(rows[0].lastSeenDays, 0);
  assert.equal(rows[1].name, 'Anil');
  assert.equal(rows[1].balance, 0);
  assert.equal(rows[1].lastSeenDays, null);
  assert.equal(totalOverdue({ d31_60: 100, d60p: 50 }), 150);
});

/* ------------------------------------------------------------------ settings */

test('settings: PINs are hashed, verified and persisted without the raw digits', () => {
  const storage = fakeStorage();
  const pin = '4821';
  const settings = { ...DEFAULT_SETTINGS, onboarded: true, shopName: 'Test', pinHash: hashPin(pin) };
  saveSettings(settings, storage);
  const loaded = loadSettings(storage);
  assert.equal(loaded.shopName, 'Test');
  assert.equal(loaded.pinHash, hashPin(pin));
  assert.ok(!storage.getItem('ks-settings-v1').includes(pin));
  assert.equal(verifyPin('4821', loaded), true);
  assert.equal(verifyPin('1111', loaded), false);
  assert.equal(hashPin('4821'), hashPin('4821'));
  assert.notEqual(hashPin('4821'), hashPin('4822'));
});
