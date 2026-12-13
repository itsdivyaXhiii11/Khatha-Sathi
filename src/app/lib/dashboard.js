// Phase 14.2 — daily and impact figures, computed from the ledger. Nothing is stored.
import { replay } from '../../ledger/derive.js';
import { modeFor, summarize } from './metrics.js';

export const TAPS_ON_PAPER = 5; // assumption from the plan, not a measurement
// Paper khata spends roughly a minute and a half finding the page, writing and re-totaling;
// the app path is a spoken line or two. Estimate only — like TAPS_ON_PAPER, not a measurement.
export const PAPER_SECONDS_PER_ENTRY = 90;
export const APP_SECONDS_PER_ENTRY = 15;
export const SECONDS_SAVED_PER_VOICE_ENTRY = PAPER_SECONDS_PER_ENTRY - APP_SECONDS_PER_ENTRY;
export const dayKey = (at) => {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Last `days` days. Corrections change the original day; undone entries disappear. */
export function dailyTotals(events, { days = 7, now = Date.now() } = {}) {
  const rows = new Map();
  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    rows.set(dayKey(d), { day: dayKey(d), given: 0, collected: 0 });
  }
  for (const e of replay(events, { asOf: now }).effective) {
    const row = rows.get(dayKey(e.ts));
    if (!row) continue;
    if (e.kind === 'credit') row.given += Math.abs(e.signed);
    else if (e.kind === 'payment') row.collected += Math.abs(e.signed);
  }
  return [...rows.values()];
}

/** Impact figures for the current mode only, each with its sample size. */
export function impact(events, log, ctx, paperCounts = {}, now = Date.now()) {
  const mode = modeFor(now, ctx);
  const m = summarize(events, log, ctx, mode);
  const live = replay(events, { asOf: now }).effective.filter((e) => modeFor(e.ts, ctx) === mode);
  const collected = live.filter((e) => e.kind === 'payment');

  // Accuracy per day of the voice entries made that day.
  const byDay = new Map();
  for (const e of events) {
    if (e.data.source !== 'voice' || modeFor(e.at, ctx) !== mode) continue;
    if (!byDay.has(dayKey(e.at))) byDay.set(dayKey(e.at), new Set());
    byDay.get(dayKey(e.at)).add(e.id);
  }
  const accuracy = [...byDay].map(([day, ids]) => {
    const related = events.filter((e) => ids.has(e.id) || ids.has(e.data.targetId) || e.type === 'resolve');
    const s = summarize(related, [], ctx, mode);
    return { day, pct: s.accuracyPct, n: ids.size };
  }).slice(-7);

  // Paper comparison uses only the days where the shopkeeper's paper count was entered.
  const days = Object.keys(paperCounts).filter((d) => paperCounts[d] > 0);
  const paper = days.reduce((sum, d) => sum + paperCounts[d], 0);
  const app = live.filter((e) => e.kind !== 'writeoff' && days.includes(dayKey(e.ts))).length;

  return {
    mode,
    collected: collected.reduce((sum, e) => sum + Math.abs(e.signed), 0),
    payments: collected.length,
    tapsSaved: m.avgTaps == null ? null : Math.max(0, Math.round((TAPS_ON_PAPER - m.avgTaps) * m.voiceEntries)),
    hoursSaved: m.voiceEntries ? Math.round(((m.voiceEntries * SECONDS_SAVED_PER_VOICE_ENTRY) / 3600) * 10) / 10 : null,
    voiceEntries: m.voiceEntries,
    accuracy,
    paper: { days: days.length, paper, app }
  };
}
