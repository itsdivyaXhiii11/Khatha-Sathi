// Phase 14.4 — credit passport. Shop-level totals only: no names, phones or notes.
import { replay } from '../../ledger/derive.js';

export function buildPassport(events, { now = Date.now() } = {}) {
  const state = replay(events, { asOf: now });
  const live = state.effective;
  const sum = (kind) => live.filter((e) => e.kind === kind).reduce((s, e) => s + Math.abs(e.signed), 0);
  const given = sum('credit');
  const repaid = sum('payment');
  const last = events.reduce((a, e) => (!a || e.seq > a.seq ? e : a), null);
  return {
    generatedAt: now,
    from: live.length ? live[0].ts : null,
    to: live.length ? live[live.length - 1].ts : null,
    entries: live.length,
    customers: new Set(live.map((e) => e.customerId)).size,
    given,
    repaid,
    writtenOff: sum('writeoff'),
    recoveryPct: given ? Math.round((repaid / given) * 1000) / 10 : null,
    outstanding: state.totals.outstanding,
    ageing: state.ageing,
    fingerprint: last?.hash?.slice(0, 16) || '—'
  };
}
