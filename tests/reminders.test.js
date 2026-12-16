// Reminder calls: due-promise/broken/overdue detection, snoozes, speech text,
// service-worker push handling, and safe defaults.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  dueReminders, manualReminder, reminderKey, reminderSpeechText,
  loadSnoozes, saveSnooze, isSnoozed, snoozeUntil
} from '../src/app/lib/reminders.js';
import { DEFAULT_SETTINGS } from '../src/app/lib/settings.js';

const NOW = Date.UTC(2026, 11, 13, 10, 0, 0); // 13 Dec 2026, 10:00 UTC
const DAY = 24 * 60 * 60 * 1000;

const CUSTOMERS = [
  { id: 'c_ramesh', name: 'Ramesh', balance: 340, ageDays: 5, phone: '98450 00001' },
  { id: 'c_anil', name: 'Anil', balance: 900, ageDays: 45, phone: null },
  { id: 'c_meena', name: 'Meena', balance: 200, ageDays: 40, phone: null }
];

const promise = (id, seq, customerId, amount, dueAt, at = NOW - 3 * DAY) => ({
  id, seq, type: 'promise', at, actor: 'owner', data: { customerId, amount, dueAt }
});
const payment = (id, seq, customerId, amount, at) => ({
  id, seq, type: 'payment', at, actor: 'owner', data: { customerId, amount }
});

test('reminders: promise due today and broken promise surface with remaining amount', () => {
  const events = [
    promise('e1', 1, 'c_ramesh', 500, NOW),              // due today
    promise('e2', 2, 'c_meena', 200, NOW - 2 * DAY)      // broken (Meena also overdue-aged)
  ];
  const rows = dueReminders({ customers: CUSTOMERS, events, now: NOW });
  const byKind = Object.fromEntries(rows.map((r) => [r.customerId, r]));
  assert.equal(byKind.c_ramesh.kind, 'promise-due');
  assert.equal(byKind.c_ramesh.amount, 500);
  assert.equal(byKind.c_meena.kind, 'promise-overdue');
  // Broken promises rank before due-today ones.
  assert.equal(rows[0].kind, 'promise-overdue');
});

test('reminders: fulfilled promises and future promises do not remind', () => {
  const events = [
    promise('e1', 1, 'c_ramesh', 340, NOW - DAY),
    payment('p1', 2, 'c_ramesh', 340, NOW - DAY / 2),
    promise('e2', 3, 'c_meena', 200, NOW + 3 * DAY)
  ];
  const rows = dueReminders({ customers: CUSTOMERS, events, now: NOW });
  assert.ok(!rows.some((r) => r.customerId === 'c_ramesh'));
  assert.ok(!rows.some((r) => r.kind.startsWith('promise')));
});

test('reminders: long-overdue balance reminds only without an open promise reminder', () => {
  const events = [promise('e1', 1, 'c_meena', 200, NOW + 3 * DAY)];
  const rows = dueReminders({ customers: CUSTOMERS, events, now: NOW });
  const anil = rows.find((r) => r.customerId === 'c_anil');
  assert.equal(anil.kind, 'overdue');
  assert.equal(anil.amount, 900);
  // Meena has a future promise but is 40d overdue: balance reminder still fires.
  assert.equal(rows.find((r) => r.customerId === 'c_meena')?.kind, 'overdue');
  // Ramesh is only 5d old: no reminder.
  assert.ok(!rows.some((r) => r.customerId === 'c_ramesh'));
});

test('reminders: snooze save/load/isSnoozed round-trip', () => {
  const map = new Map();
  const storage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v))
  };
  const reminder = { kind: 'overdue', customerId: 'c_anil', dueAt: null };
  const key = reminderKey(reminder);
  assert.equal(isSnoozed(key, NOW, storage), false);
  saveSnooze(key, snoozeUntil(NOW, 4), storage);
  assert.equal(isSnoozed(key, NOW, storage), true);
  assert.equal(isSnoozed(key, NOW + 5 * 60 * 60 * 1000, storage), false);
  assert.ok(loadSnoozes(storage)[key] > NOW);
});

test('reminders: speech text and manual reminder carry name + amount', () => {
  const customer = CUSTOMERS[0];
  const manual = manualReminder(customer);
  assert.equal(manual.kind, 'manual');
  assert.equal(manual.amount, 340);
  assert.match(reminderSpeechText(manual, 'en'), /Ramesh/);
  assert.match(reminderSpeechText(manual, 'en'), /340/);
  assert.match(reminderSpeechText({ ...manual, kind: 'promise-due' }, 'hi'), /Ramesh/);
});

test('defaults: reminder calls on, browser notifications opt-in', () => {
  assert.equal(DEFAULT_SETTINGS.reminderCallsEnabled, true);
  assert.equal(DEFAULT_SETTINGS.reminderNotifications, false);
});

test('service worker: push + notificationclick handlers are registered', () => {
  const sw = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
  assert.match(sw, /addEventListener\('push'/);
  assert.match(sw, /addEventListener\('notificationclick'/);
  assert.match(sw, /showNotification/);
});
