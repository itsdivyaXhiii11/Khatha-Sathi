// Phase 4 — notification centre safety gate, inbox derivation, timeline, wa.me links.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildNotificationInbox,
  evaluateWhatsAppSafety,
  isWithinSendingWindow,
  messageTimeline,
  queueAutomatedWhatsApp,
  whatsappLinkFor
} from '../src/app/lib/notifications.js';

const DAY = 86_400_000;
// 10:30 IST
const NOW = Date.UTC(2026, 0, 15, 5, 0, 0);
// 20:30 IST (outside window)
const NIGHT = Date.UTC(2026, 0, 15, 15, 0, 0);

const customer = { id: 'c_ramesh', name: 'Ramesh', phone: '9876543210', balance: 340 };
const okSettings = {
  receiptsEnabled: true,
  whatsappAutoSendEnabled: true,
  receiptOptOut: [],
  stopSuppressedCustomerIds: []
};

test('IST sending window is 09:00-20:00', () => {
  assert.equal(isWithinSendingWindow(NOW), true);
  assert.equal(isWithinSendingWindow(NIGHT), false);
});

test('safety: a valid automated receipt is allowed', () => {
  const safety = evaluateWhatsAppSafety({ customer, settings: okSettings, purpose: 'receipt', now: NOW });
  assert.equal(safety.allowed, true);
  assert.deepEqual(safety.reasons, []);
  assert.equal(safety.manualAllowed, true);
});

test('safety: automation disabled and missing consent both block', () => {
  const off = evaluateWhatsAppSafety({
    customer,
    settings: { ...okSettings, whatsappAutoSendEnabled: false },
    purpose: 'receipt',
    now: NOW
  });
  assert.equal(off.allowed, false);
  assert.ok(off.reasons.includes('automation_disabled'));

  const noConsent = evaluateWhatsAppSafety({
    customer,
    settings: { ...okSettings, receiptsEnabled: false },
    purpose: 'receipt',
    now: NOW
  });
  assert.equal(noConsent.allowed, false);
  assert.ok(noConsent.reasons.includes('consent_missing'));
});

test('safety: opt-out, STOP suppression, missing phone, and night all block automation', () => {
  const opted = evaluateWhatsAppSafety({
    customer,
    settings: { ...okSettings, receiptOptOut: ['c_ramesh'] },
    purpose: 'receipt',
    now: NOW
  });
  assert.ok(opted.reasons.includes('opted_out'));
  assert.equal(opted.allowed, false);
  assert.equal(opted.manualAllowed, false);

  const stopped = evaluateWhatsAppSafety({
    customer,
    settings: { ...okSettings, stopSuppressedCustomerIds: ['c_ramesh'] },
    purpose: 'reminder',
    approved: true,
    now: NOW
  });
  assert.ok(stopped.reasons.includes('stop_suppressed'));

  const noPhone = evaluateWhatsAppSafety({
    customer: { ...customer, phone: '' },
    settings: okSettings,
    purpose: 'receipt',
    now: NOW
  });
  assert.ok(noPhone.reasons.includes('phone_missing'));

  const night = evaluateWhatsAppSafety({ customer, settings: okSettings, purpose: 'receipt', now: NIGHT });
  assert.ok(night.reasons.includes('outside_sending_window'));
});

test('safety: reminders need approval and respect one-per-seven-days', () => {
  const unapproved = evaluateWhatsAppSafety({
    customer,
    settings: okSettings,
    purpose: 'reminder',
    approved: false,
    now: NOW
  });
  assert.ok(unapproved.reasons.includes('approval_required'));

  const recent = [{
    customerId: 'c_ramesh',
    purpose: 'reminder',
    status: 'sent',
    at: NOW - 2 * DAY
  }];
  const tooSoon = evaluateWhatsAppSafety({
    customer,
    settings: okSettings,
    messages: recent,
    purpose: 'reminder',
    approved: true,
    now: NOW
  });
  assert.ok(tooSoon.reasons.includes('frequency_limit'));

  const old = [{ ...recent[0], at: NOW - 8 * DAY }];
  const allowed = evaluateWhatsAppSafety({
    customer,
    settings: okSettings,
    messages: old,
    purpose: 'reminder',
    approved: true,
    now: NOW
  });
  assert.equal(allowed.allowed, true);
});

test('queueAutomatedWhatsApp never calls the sender when blocked', async () => {
  let calls = 0;
  const sender = async () => { calls += 1; return { status: 'queued' }; };

  const blocked = await queueAutomatedWhatsApp({
    customer,
    settings: { ...okSettings, whatsappAutoSendEnabled: false },
    purpose: 'receipt',
    body: 'hello',
    now: NOW,
    sender
  });
  assert.equal(blocked.queued, false);
  assert.equal(calls, 0);

  const allowed = await queueAutomatedWhatsApp({
    customer,
    settings: okSettings,
    purpose: 'receipt',
    body: 'hello',
    now: NOW,
    sender
  });
  assert.equal(allowed.queued, true);
  assert.equal(calls, 1);
});

test('inbox derives disputes, failures, backup, storage, staff and sync items', () => {
  const inbox = buildNotificationInbox({
    disputes: [{ eventId: 'd1', customerId: 'c_ramesh', at: NOW }],
    messages: [
      { eventId: 'm1', customerId: 'c_ramesh', status: 'failed', at: NOW },
      { eventId: 'm2', customerId: 'c_ramesh', status: 'sent', at: NOW }
    ],
    backupDue: true,
    storageWarning: 'storage.full',
    staffApprovals: [{ id: 'sa1', at: NOW }],
    syncPending: [{ id: 's1' }, { id: 's2' }],
    now: NOW
  });
  const kinds = inbox.map((i) => i.kind);
  assert.ok(kinds.includes('dispute'));
  assert.ok(kinds.includes('failed_message'));
  assert.ok(kinds.includes('backup_due'));
  assert.ok(kinds.includes('storage_failure'));
  assert.ok(kinds.includes('staff_approval'));
  assert.ok(kinds.includes('sync_pending'));
  assert.equal(inbox[0].severity, 'high');
  assert.equal(inbox.find((i) => i.kind === 'sync_pending').count, 2);
});

test('timeline maps queued, sent, and failed statuses', () => {
  assert.deepEqual(
    messageTimeline({ status: 'queued' }).map((s) => s.state),
    ['done', 'done', 'current', 'pending', 'pending', 'pending']
  );
  assert.deepEqual(
    messageTimeline({ status: 'sent' }).map((s) => s.state),
    ['done', 'done', 'done', 'current', 'pending', 'pending']
  );
  assert.deepEqual(
    messageTimeline({ status: 'failed' }).map((s) => s.state),
    ['done', 'done', 'done', 'failed', 'pending', 'pending']
  );
});

test('wa.me link uses the customer phone when present', () => {
  const withPhone = whatsappLinkFor(customer, 'hello there');
  assert.equal(withPhone.hasPhone, true);
  assert.match(withPhone.href, /^https:\/\/wa\.me\/919876543210\?text=/);
  const picker = whatsappLinkFor({ ...customer, phone: '' }, 'hello');
  assert.equal(picker.hasPhone, false);
  assert.match(picker.href, /^https:\/\/wa\.me\?text=/);
});
