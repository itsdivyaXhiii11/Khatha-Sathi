// Pilot metrics: plain counts over the ledger for the 10-shop pilot review.
// Computed from facts only (entries, corrections, undos, promises) — no
// tracking pixels, no data leaves the device.

import { annotatePromises } from './collections.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const MONEY_TYPES = new Set(['credit', 'payment', 'writeoff']);

/**
 * @returns pilot summary over the last `windowDays` (default 30) plus all-time totals.
 */
export function pilotMetrics({ customers = [], events = [], now = Date.now(), windowDays = 30 } = {}) {
  const since = now - windowDays * DAY_MS;
  const list = Array.isArray(events) ? events : [];

  let entriesWindow = 0;
  let corrections = 0;
  let undos = 0;
  let moneyEvents = 0;
  const activeCustomers = new Set();

  for (const event of list) {
    if (event.type === 'correction') corrections += 1;
    if (event.type === 'undo') undos += 1;
    if (!MONEY_TYPES.has(event.type)) continue;
    moneyEvents += 1;
    if (event.at >= since) {
      entriesWindow += 1;
      if (event.data?.customerId) activeCustomers.add(event.data.customerId);
    }
  }

  const promises = annotatePromises(list, now);
  const kept = promises.filter((p) => p.status === 'fulfilled').length;
  const broken = promises.filter((p) => p.status === 'broken').length;
  const open = promises.filter((p) => p.status === 'due' || p.status === 'pending').length;

  const debtorCount = (customers || []).filter((c) => (Number(c.balance) || 0) > 0).length;
  const outstanding = (customers || []).reduce(
    (sum, c) => sum + Math.max(0, Number(c.balance) || 0), 0
  );

  return {
    windowDays,
    entriesInWindow: entriesWindow,
    entriesPerDay: Math.round((entriesWindow / windowDays) * 10) / 10,
    activeCustomersInWindow: activeCustomers.size,
    totalCustomers: (customers || []).length,
    debtorCount,
    outstanding,
    totalMoneyEvents: moneyEvents,
    corrections,
    undos,
    // Corrections+undos per money entry is the closest ledger-native signal
    // for "the app wrote it wrong and the shopkeeper had to fix it".
    fixRate: moneyEvents ? Math.round(((corrections + undos) / moneyEvents) * 1000) / 10 : 0,
    promises: { total: promises.length, kept, broken, open }
  };
}
