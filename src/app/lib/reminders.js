// Reminder engine: turns ledger promises + ageing into due reminders that
// the app can announce — as a voice call (spoken by Chotu/browser TTS) and,
// when the shopkeeper allows it, as a browser notification.
// Pure logic (storage injected) so it is unit-testable without a browser.

import { annotatePromises } from './collections.js';
import { t } from './i18n.js';
import { rupees } from './format.js';

export const SNOOZE_KEY = 'ks-reminder-snoozes-v1';
const DAY_MS = 24 * 60 * 60 * 1000;

function browserStorage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function loadSnoozes(storage = browserStorage()) {
  try {
    const raw = storage?.getItem(SNOOZE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveSnooze(key, until, storage = browserStorage()) {
  try {
    const snoozes = loadSnoozes(storage);
    snoozes[key] = until;
    storage?.setItem(SNOOZE_KEY, JSON.stringify(snoozes));
  } catch { /* private mode — snooze just won't persist */ }
}

export function isSnoozed(key, now = Date.now(), storage = browserStorage()) {
  const until = loadSnoozes(storage)[key];
  return Number.isFinite(until) && until > now;
}

export function snoozeUntil(now = Date.now(), hours = 4) {
  return now + hours * 60 * 60 * 1000;
}

export function reminderKey(reminder) {
  return `${reminder.kind}:${reminder.customerId}:${reminder.dueAt || 'manual'}`;
}

/**
 * Due reminders from promises (due today or broken) and long-overdue balances.
 * Promise reminders win per customer; a plain overdue balance only reminds
 * when the customer has no open promise reminder already.
 */
export function dueReminders({ customers = [], events = [], now = Date.now(), overdueDays = 30 } = {}) {
  const byId = new Map((customers || []).map((c) => [c.id, c]));
  const reminders = [];
  const remindedCustomers = new Set();

  for (const promise of annotatePromises(events, now)) {
    if (promise.fulfilledAt || promise.remaining <= 0) continue;
    if (promise.status !== 'due' && promise.status !== 'broken') continue;
    const customer = byId.get(promise.customerId);
    if (!customer) continue;
    reminders.push({
      kind: promise.status === 'due' ? 'promise-due' : 'promise-overdue',
      customerId: customer.id,
      name: customer.name,
      phone: customer.phone || null,
      amount: promise.remaining,
      dueAt: promise.dueAt,
      ageDays: customer.ageDays || 0
    });
    remindedCustomers.add(customer.id);
  }

  for (const customer of customers || []) {
    if (remindedCustomers.has(customer.id)) continue;
    const balance = Number(customer.balance) || 0;
    if (balance > 0 && (customer.ageDays || 0) >= overdueDays) {
      reminders.push({
        kind: 'overdue',
        customerId: customer.id,
        name: customer.name,
        phone: customer.phone || null,
        amount: balance,
        dueAt: null,
        ageDays: customer.ageDays || 0
      });
    }
  }

  const rank = { 'promise-overdue': 0, 'promise-due': 1, overdue: 2 };
  reminders.sort((a, b) =>
    (rank[a.kind] - rank[b.kind]) || (b.amount - a.amount) || a.name.localeCompare(b.name));
  return reminders;
}

/** Manual reminder for one customer (e.g. "call and remind" from their profile). */
export function manualReminder(customer) {
  if (!customer) return null;
  return {
    kind: 'manual',
    customerId: customer.id,
    name: customer.name,
    phone: customer.phone || null,
    amount: Math.max(0, Math.round(Number(customer.balance) || 0)),
    dueAt: null,
    ageDays: customer.ageDays || 0
  };
}

/** The spoken sentence for a reminder, in the shopkeeper's language. */
export function reminderSpeechText(reminder, lang = 'hi', { forCustomer = false } = {}) {
  const amount = rupees(reminder.amount);
  if (forCustomer) {
    return t(lang, 'call.speechToCustomer', { name: reminder.name, amount });
  }
  if (reminder.kind === 'promise-due') return t(lang, 'call.speechDue', { name: reminder.name, amount });
  if (reminder.kind === 'promise-overdue') return t(lang, 'call.speechBroken', { name: reminder.name, amount });
  if (reminder.kind === 'overdue') return t(lang, 'call.speechOverdue', { name: reminder.name, amount, days: reminder.ageDays || 0 });
  return t(lang, 'call.speechManual', { name: reminder.name, amount });
}

/** WhatsApp deep link with the reminder prefilled (shopkeeper taps Send). */
export function reminderWhatsAppLink(reminder, lang = 'hi') {
  const text = reminderSpeechText(reminder, lang, { forCustomer: true });
  const phone = String(reminder.phone || '').replace(/[^\d]/g, '');
  const body = encodeURIComponent(text);
  return phone ? `https://wa.me/${phone}?text=${body}` : `https://wa.me/?text=${body}`;
}

/**
 * Show a browser notification for a reminder. Uses the service worker
 * registration when available (works while the tab is backgrounded), else
 * the page Notification constructor. No-ops without permission/support.
 */
export async function showReminderNotification(reminder, lang = 'hi') {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;
  const title = t(lang, 'call.title');
  const body = reminderSpeechText(reminder, lang);
  const url = `#/customers/${encodeURIComponent(reminder.customerId)}`;
  try {
    if ('serviceWorker' in navigator) {
      const registration = await navigator.serviceWorker.ready;
      if (registration?.showNotification) {
        await registration.showNotification(title, {
          body,
          icon: './icon-192.png',
          badge: './icon-192.png',
          tag: reminderKey(reminder),
          data: { url }
        });
        return true;
      }
    }
    const notification = new Notification(title, { body, tag: reminderKey(reminder) });
    notification.onclick = () => {
      window.focus();
      window.location.hash = url;
      notification.close();
    };
    return true;
  } catch {
    return false;
  }
}

export const REMINDER_DAY_MS = DAY_MS;
