// Phase 14.1 — pilot metrics. Ledger events stay the source of truth; this log only holds
// what the ledger cannot know (taps, clarification asks, reply latency). No names or amounts.
export const METRICS_KEY = 'ks-metrics-v1';
const MONEY = new Set(['credit', 'payment', 'writeoff']);
const store = () => globalThis.localStorage;

export function readLog(storage = store()) {
  try {
    const rows = JSON.parse(storage?.getItem(METRICS_KEY) || '[]');
    return Array.isArray(rows) ? rows : [];
  } catch { return []; }
}

export function logMetric(record, storage = store()) {
  try {
    const rows = [...readLog(storage), { at: Date.now(), ...record }].slice(-5000);
    storage?.setItem(METRICS_KEY, JSON.stringify(rows));
  } catch { /* metrics must never block an entry */ }
}

export function clearMetrics(storage = store()) {
  try { storage?.removeItem(METRICS_KEY); } catch { /* ignore */ }
}

/** demo = seeded store, pilot = after "Start pilot", test = everything else. */
export function modeFor(at, { demo = false, pilotStartedAt = null } = {}) {
  if (demo) return 'demo';
  return pilotStartedAt && at >= pilotStartedAt ? 'pilot' : 'test';
}

const avg = (list) => (list.length ? Math.round((list.reduce((a, b) => a + b, 0) / list.length) * 100) / 100 : null);

export function summarize(events = [], log = [], ctx = {}, mode = modeFor(Date.now(), ctx)) {
  const inMode = (r) => (r.mode || modeFor(r.at, ctx)) === mode;
  const entries = events.filter((e) => MONEY.has(e.type) && modeFor(e.at, ctx) === mode);
  const voice = new Set(entries.filter((e) => e.data.source === 'voice').map((e) => e.id));
  const dismissed = new Set(events.filter((e) => e.type === 'resolve' && e.data.action === 'dismiss').map((e) => e.data.targetId));
  const hit = { correction: new Set(), undo: new Set(), dispute: new Set() };
  for (const e of events) {
    if (hit[e.type] && voice.has(e.data.targetId) && !dismissed.has(e.id)) hit[e.type].add(e.data.targetId);
  }
  const wrong = new Set([...hit.correction, ...hit.undo, ...hit.dispute]);
  const rows = log.filter(inMode);
  const saved = rows.filter((r) => r.kind === 'entry' && voice.has(r.eventId));
  return {
    mode,
    entries: entries.length,
    voiceEntries: voice.size,
    corrections: hit.correction.size,
    undos: hit.undo.size,
    disputes: hit.dispute.size,
    wrongSaves: wrong.size,
    accuracyPct: voice.size ? Math.round((1 - wrong.size / voice.size) * 1000) / 10 : null,
    asks: rows.filter((r) => r.kind === 'ask').length,
    avgTaps: avg(saved.map((r) => r.taps)),
    avgConfidence: avg(saved.map((r) => r.confidence).filter(Number.isFinite)),
    avgLatencyMs: avg(rows.filter((r) => r.kind === 'latency').map((r) => r.ms))
  };
}
