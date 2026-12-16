// Phase 4 — notification centre logic: inbox derivation, WhatsApp safety gate,
// message timeline, and manual wa.me links. Pure and testable; no network here.
//
// Safety rule (the Phase 4 gate): an automated WhatsApp message may be queued only
// when every check passes — customer + phone present, owner consent/opt-in enabled,
// customer not opted out, not STOP-suppressed, reminder frequency respected,
// inside the 09:00–20:00 IST sending window, shopkeeper approval recorded for
// reminders, and automated sending explicitly enabled in settings.

import { cleanPhone, waLink } from './statement.js';

export const DAY_MS = 86_400_000;
export const REMINDER_INTERVAL_MS = 7 * DAY_MS;
export const MESSAGE_PURPOSES = Object.freeze(['receipt', 'reminder', 'statement']);
export const TIMELINE_STEPS = Object.freeze(['draft', 'approved', 'queued', 'sent', 'delivered', 'read']);

/** Hour of day (0–23) in Asia/Kolkata for a timestamp. */
export function istHour(at = Date.now()) {
  try {
    const part = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      hour: 'numeric',
      hourCycle: 'h23'
    }).formatToParts(new Date(at)).find((p) => p.type === 'hour');
    const hour = Number(part?.value);
    return Number.isFinite(hour) ? hour % 24 : new Date(at).getHours();
  } catch {
    return new Date(at).getHours();
  }
}

/** Sending window: 09:00–20:00 IST. */
export function isWithinSendingWindow(at = Date.now()) {
  const hour = istHour(at);
  return hour >= 9 && hour < 20;
}

const msgCustomerId = (m) => m?.customerId || m?.data?.customerId || null;
const msgPurpose = (m) => m?.purpose || m?.data?.purpose || (m?.source === 'reminder' || m?.data?.source === 'reminder' ? 'reminder' : null);
const msgStatus = (m) => String(m?.status || m?.data?.status || 'queued').toLowerCase();

/**
 * Evaluate every safety check for one outbound message.
 * @returns {{allowed:boolean, manualAllowed:boolean, reasons:string[], checks:{code:string,ok:boolean}[]}}
 */
export function evaluateWhatsAppSafety({
  customer = null,
  settings = {},
  messages = [],
  purpose = 'receipt',
  approved = false,
  now = Date.now()
} = {}) {
  const checks = [];
  const add = (code, ok) => checks.push({ code, ok });

  const customerId = customer?.id || null;
  add('customer_missing', Boolean(customerId));
  add('phone_missing', Boolean(cleanPhone(customer?.phone || '')));

  const ownerConsent = purpose === 'statement' ? true : Boolean(settings.receiptsEnabled);
  add('consent_missing', ownerConsent);

  add('opted_out', !(settings.receiptOptOut || []).includes(customerId));
  add('stop_suppressed', !(settings.stopSuppressedCustomerIds || []).includes(customerId));

  if (purpose === 'reminder') {
    const last = (messages || [])
      .filter((m) => msgCustomerId(m) === customerId && msgPurpose(m) === 'reminder' && !['failed', 'blocked'].includes(msgStatus(m)))
      .reduce((max, m) => Math.max(max, Number(m.at || 0) || 0), 0);
    add('frequency_limit', !last || now - last >= REMINDER_INTERVAL_MS);
    add('approval_required', approved === true);
  } else {
    add('frequency_limit', true);
    add('approval_required', true);
  }

  add('outside_sending_window', isWithinSendingWindow(now));
  add('automation_disabled', settings.whatsappAutoSendEnabled === true);

  const allowed = checks.every((c) => c.ok);
  const reasons = checks.filter((c) => !c.ok).map((c) => c.code);
  const byCode = Object.fromEntries(checks.map((c) => [c.code, c.ok]));
  const manualAllowed = Boolean(
    byCode.customer_missing && byCode.phone_missing && byCode.opted_out && byCode.stop_suppressed
  );
  return { allowed, manualAllowed, reasons, checks };
}

/**
 * Queue an automated message only if the safety gate passes.
 * The sender is injected (fake adapter in tests, provider adapter in production);
 * this function never sends anything itself.
 */
export async function queueAutomatedWhatsApp({ sender, ...safetyArgs } = {}) {
  const safety = evaluateWhatsAppSafety(safetyArgs);
  if (!safety.allowed) return { queued: false, reasons: safety.reasons, checks: safety.checks };
  if (typeof sender !== 'function') return { queued: false, reasons: ['sender_missing'], checks: safety.checks };
  const result = await sender({
    customerId: safetyArgs.customer?.id,
    channel: 'whatsapp',
    body: safetyArgs.body || '',
    purpose: safetyArgs.purpose || 'receipt'
  });
  return { queued: true, result, checks: safety.checks };
}

/** Manual one-tap WhatsApp link. Returns picker link when no valid phone is known. */
export function whatsappLinkFor(customer, body) {
  const phone = cleanPhone(customer?.phone || '');
  return { href: waLink(body || '', customer?.phone || ''), hasPhone: Boolean(phone) };
}

/**
 * Derive the notification inbox from existing app state.
 * Items: { kind, severity: 'high'|'medium'|'low', customerId?, at?, route, count? }
 */
export function buildNotificationInbox({
  disputes = [],
  messages = [],
  backupDue = false,
  storageWarning = '',
  staffApprovals = [],
  syncPending = [],
  now = Date.now()
} = {}) {
  const items = [];
  for (const d of disputes || []) {
    items.push({
      kind: 'dispute',
      severity: 'high',
      customerId: d.customerId || null,
      at: d.at || now,
      route: '/disputes',
      refId: d.eventId || d.id || null
    });
  }
  for (const m of messages || []) {
    if (['failed', 'blocked'].includes(msgStatus(m))) {
      items.push({
        kind: 'failed_message',
        severity: 'high',
        customerId: msgCustomerId(m),
        at: m.at || now,
        route: '/notifications',
        refId: m.eventId || m.id || null
      });
    }
  }
  if (backupDue) {
    items.push({ kind: 'backup_due', severity: 'medium', at: now, route: '/settings' });
  }
  if (storageWarning) {
    items.push({ kind: 'storage_failure', severity: 'high', at: now, route: '/settings', detail: storageWarning });
  }
  for (const s of staffApprovals || []) {
    items.push({
      kind: 'staff_approval',
      severity: 'medium',
      customerId: s.customerId || null,
      at: s.at || now,
      route: '/notifications',
      refId: s.id || null
    });
  }
  const syncList = Array.isArray(syncPending) ? syncPending : [];
  if (syncList.length) {
    items.push({ kind: 'sync_pending', severity: 'medium', at: now, route: '/settings', count: syncList.length });
  }
  const rank = { high: 0, medium: 1, low: 2 };
  return items.sort((a, b) => (rank[a.severity] - rank[b.severity]) || ((b.at || 0) - (a.at || 0)));
}

/**
 * Status timeline for one message.
 * Steps before the current status are done; the current step is current/failed.
 */
export function messageTimeline(message = {}) {
  const status = msgStatus(message);
  const at = message.at || message.data?.at || null;
  const step = (key, state) => ({ key, state, at: state === 'pending' ? null : at });
  if (status === 'failed') {
    return [
      step('draft', 'done'), step('approved', 'done'), step('queued', 'done'),
      step('sent', 'failed'), step('delivered', 'pending'), step('read', 'pending')
    ];
  }
  if (status === 'blocked') {
    return [
      step('draft', 'done'), step('approved', 'failed'), step('queued', 'pending'),
      step('sent', 'pending'), step('delivered', 'pending'), step('read', 'pending')
    ];
  }
  if (status === 'sent') {
    return [
      step('draft', 'done'), step('approved', 'done'), step('queued', 'done'),
      step('sent', 'current'), step('delivered', 'pending'), step('read', 'pending')
    ];
  }
  if (status === 'delivered') {
    return [
      step('draft', 'done'), step('approved', 'done'), step('queued', 'done'),
      step('sent', 'done'), step('delivered', 'current'), step('read', 'pending')
    ];
  }
  if (status === 'read') {
    return TIMELINE_STEPS.map((key) => step(key, 'done'));
  }
  return [
    step('draft', 'done'), step('approved', 'done'), step('queued', 'current'),
    step('sent', 'pending'), step('delivered', 'pending'), step('read', 'pending')
  ];
}
