// Derivation: balances, ageing and totals are recomputed from events every time.
// Nothing derived is ever stored, so a stale total is impossible by construction.

import { LedgerError, signedEffect } from './events.js';

const DAY = 86_400_000;

export const AGE_BUCKETS = [
  { key: 'd0_7', label: '0–7 din', min: 0, max: 7 },
  { key: 'd8_30', label: '8–30 din', min: 8, max: 30 },
  { key: 'd31_60', label: '31–60 din', min: 31, max: 60 },
  { key: 'd60p', label: '60+ din', min: 61, max: Infinity }
];

const bucketFor = (days) =>
  AGE_BUCKETS.find((b) => days >= b.min && days <= b.max)?.key || 'd0_7';

/**
 * Replay the log into state.
 *
 * Corrections never touch the original event: they create an override for its effect,
 * and the original's hash stays valid. An undo marks the target voided and contributes 0.
 *
 * @param {Array} events sealed, verified events in seq order
 * @param {{asOf?: number}} opts
 */
export function replay(events, { asOf = Date.now() } = {}) {
  const base = new Map();       // eventId -> { eventId, customerId, signed, kind, ts }
  const overrides = new Map();  // eventId -> same shape, after corrections
  const voided = new Set();
  const correctionsOf = new Map(); // targetId -> [correction events]
  const undosOf = new Map();       // targetId -> [undo events]
  const promises = [];
  const messages = [];
  const disputes = [];
  const resolutions = [];

  for (const ev of events) {
    const { seq, at, data, type } = ev;
    switch (type) {
      case 'credit':
      case 'payment':
      case 'writeoff':
        base.set(ev.id, {
          eventId: ev.id,
          customerId: data.customerId,
          signed: signedEffect(ev),
          kind: type,
          ts: at
        });
        break;

      case 'correction': {
        const cur = overrides.get(data.targetId) || base.get(data.targetId);
        if (!cur) {
          throw new LedgerError('TARGET_NOT_FOUND', `correction at seq ${seq} points at unknown event ${data.targetId}`);
        }
        let { customerId, signed, kind } = cur;
        if (data.patch.amount !== undefined) signed = (kind === 'credit' ? 1 : -1) * data.patch.amount;
        if (data.patch.type !== undefined) {
          kind = data.patch.type;
          signed = (kind === 'credit' ? 1 : -1) * Math.abs(signed);
        }
        if (data.patch.customerId !== undefined) customerId = data.patch.customerId;
        overrides.set(data.targetId, { ...cur, customerId, signed, kind, correctedAt: at });
        if (!correctionsOf.has(data.targetId)) correctionsOf.set(data.targetId, []);
        correctionsOf.get(data.targetId).push(ev);
        break;
      }

      case 'undo': {
        const cur = overrides.get(data.targetId) || base.get(data.targetId);
        if (!cur) {
          throw new LedgerError('TARGET_NOT_FOUND', `undo at seq ${seq} points at unknown event ${data.targetId}`);
        }
        if (voided.has(data.targetId)) {
          throw new LedgerError('ALREADY_UNDONE', `event ${data.targetId} was already undone`);
        }
        voided.add(data.targetId);
        if (!undosOf.has(data.targetId)) undosOf.set(data.targetId, []);
        undosOf.get(data.targetId).push(ev);
        break;
      }

      case 'promise':
        promises.push({ eventId: ev.id, seq, at, ...data, kept: false });
        break;

      case 'dispute':
        disputes.push({ eventId: ev.id, seq, at, targetId: data.targetId, reason: data.reason || '', source: data.source || '', channel: data.channel || '' });
        break;

      case 'resolve':
        resolutions.push(ev);
        break;

      case 'message':
        messages.push({ eventId: ev.id, seq, at, ...data });
        break;

      default:
        break;
    }
  }

  // Effective, non-voided effects, in time order.
  const effective = [];
  for (const id of base.keys()) {
    if (voided.has(id)) continue;
    const cur = overrides.get(id) || base.get(id);
    effective.push({ ...cur });
  }
  effective.sort((a, b) => a.ts - b.ts);

  const per = new Map(); // customerId -> aggregate
  const touch = (id) => {
    if (!per.has(id)) {
      per.set(id, {
        customerId: id, balance: 0, given: 0, paid: 0, writtenOff: 0,
        lastAt: 0, entries: 0, queue: [], advance: 0
      });
    }
    return per.get(id);
  };

  // FIFO ageing: payments settle the oldest open credit; excess becomes an advance
  // that offsets the next credit. This is what "kitne din se baaki" means in a shop.
  for (const e of effective) {
    const c = touch(e.customerId);
    c.balance += e.signed;
    c.lastAt = Math.max(c.lastAt, e.ts);
    c.entries += 1;

    if (e.kind === 'credit') {
      c.given += e.signed;
      let left = e.signed;
      if (c.advance > 0) {
        const use = Math.min(c.advance, left);
        c.advance -= use;
        left -= use;
      }
      if (left > 0) c.queue.push({ ts: e.ts, open: left });
    } else {
      const paid = Math.abs(e.signed);
      if (e.kind === 'payment') c.paid += paid; else c.writtenOff += paid;
      let left = paid;
      while (left > 0 && c.queue.length) {
        const lot = c.queue[0];
        const use = Math.min(left, lot.open);
        lot.open -= use;
        left -= use;
        if (lot.open === 0) c.queue.shift();
      }
      if (left > 0) c.advance += left;
    }
  }

  const ageingTotals = Object.fromEntries(AGE_BUCKETS.map((b) => [b.key, 0]));
  let outstanding = 0;
  let advances = 0;

  const customers = [];
  for (const c of per.values()) {
    const open = c.queue.reduce((n, l) => n + l.open, 0);
    const ageDays = c.queue.length ? Math.floor((asOf - c.queue[0].ts) / DAY) : 0;
    const buckets = Object.fromEntries(AGE_BUCKETS.map((b) => [b.key, 0]));
    for (const lot of c.queue) {
      const key = bucketFor(Math.floor((asOf - lot.ts) / DAY));
      buckets[key] += lot.open;
      ageingTotals[key] += lot.open;
    }
    if (c.balance > 0) outstanding += c.balance;
    else if (c.balance < 0) advances += -c.balance;

    customers.push({
      customerId: c.customerId,
      balance: Math.round(c.balance),
      given: Math.round(c.given),
      paid: Math.round(c.paid),
      writtenOff: Math.round(c.writtenOff),
      open: Math.round(open),
      advance: Math.round(c.advance),
      ageDays,
      buckets,
      entries: c.entries,
      lastAt: c.lastAt
    });
  }

  customers.sort((a, b) => b.balance - a.balance);

  const byId = new Map();
  for (const [id, cur] of [...base, ...overrides]) {
    byId.set(id, { ...cur, voided: voided.has(id) });
  }

  // Disputed set: target ids with an unresolved dispute. Auto-resolved when the target
  // is voided or corrected (a correction is what the dispute asked for).
  const resolvedDisputeIds = new Set(resolutions.map((r) => r.data.targetId));
  const disputed = new Set();
  const disputeCustomer = new Map();
  for (const d of disputes) {
    if (resolvedDisputeIds.has(d.eventId)) continue;
    const cur = byId.get(d.targetId);
    if (!cur || cur.voided) continue;
    if ((correctionsOf.get(d.targetId) || []).length) continue;
    disputed.add(d.targetId);
    disputeCustomer.set(d.targetId, cur.customerId);
  }

  return {
    asOf,
    effective,
    customers,
    totals: {
      outstanding: Math.round(outstanding),
      advances: Math.round(advances),
      net: Math.round(outstanding - advances),
      debtors: customers.filter((c) => c.balance > 0).length,
      customers: customers.length
    },
    ageing: { ...ageingTotals, total: Object.values(ageingTotals).reduce((a, b) => a + b, 0) },
    promises,
    messages,
    byId,
    correctionsOf,
    undosOf,
    disputes,
    disputed,
    resolvedDisputeIds,
    disputeCustomer
  };
}

/** Convenience: one customer's view, with their events newest first. */
export function customerView(events, customerId, { asOf = Date.now() } = {}) {
  const state = replay(events, { asOf });
  const row = state.customers.find((c) => c.customerId === customerId) || null;
  const mine = events.filter((e) => {
    if (e.data?.customerId === customerId) return true;
    if (e.type === 'correction' || e.type === 'undo') {
      const t = state.byId.get(e.data.targetId);
      return t && t.customerId === customerId;
    }
    return false;
  });
  return { row, events: mine.slice().reverse(), state };
}
