// Phase 13 — Credit intelligence. Pure functions over the ledger events.
// JS port of backend/app/credit/*.py + backend/app/learning.py: same rules,
// same thresholds, same explanations, so the offline app and the server agree.
// Every number is computed by code from recorded events. No network, no model.

import { replay } from '../../ledger/derive.js';
import { normalizeName } from '../../nlu/customers.js';
import { parseAmounts } from '../../nlu/numbers.js';
import { rupees } from './format.js';

const DAY_MS = 86_400_000;

export const DEFAULT_CREDIT_CONFIG = Object.freeze({
  termsDays: 15,
  graceDays: 1,
  minEvaluatedCredits: 3,
  delayCapDays: 30,
  weightOnTime: 0.5,
  weightDelay: 0.25,
  weightPromises: 0.25,
  goodScore: 75,
  fairScore: 50,
  defaultCreditLimit: 5000,
  nearLimitRatio: 0.8,
  overdueAmberDays: 7,
  overdueRedDays: 30,
  promiseWindow: 5,
  brokenAmber: 2,
  brokenRed: 3,
  forecastHorizonDays: 7,
  forecastMinPromises: 3,
  forecastDefaultProbability: 0.5
});

export function mergeCreditConfig(patch = {}) {
  const cfg = { ...DEFAULT_CREDIT_CONFIG, ...(patch || {}) };
  const total = cfg.weightOnTime + cfg.weightDelay + cfg.weightPromises;
  if (Math.abs(total - 1) > 1e-9) throw new Error('credit weights must add up to 1');
  if (cfg.fairScore >= cfg.goodScore) throw new Error('fairScore must be lower than goodScore');
  if (cfg.overdueAmberDays >= cfg.overdueRedDays) throw new Error('overdueAmberDays must be lower than overdueRedDays');
  if (cfg.brokenAmber >= cfg.brokenRed) throw new Error('brokenAmber must be lower than brokenRed');
  return cfg;
}

// ---------- ledger with FIFO lots (closed_ts / written-off tracked) ----------
// Mirrors backend/app/ledger/derive.py. replay() gives effective (corrected,
// non-voided) effects; here we walk them in time order keeping each credit
// lot's closing time, which the reliability rules need.

export function buildLedgers(events = []) {
  const state = replay(events);
  const ledgers = new Map();
  const touch = (cid) => {
    if (!ledgers.has(cid)) {
      ledgers.set(cid, {
        customerId: cid, balance: 0, given: 0, paid: 0, writtenOff: 0, advance: 0,
        lots: [], payments: [], promises: []
      });
    }
    return ledgers.get(cid);
  };
  const effective = [...state.byId.entries()]
    .map(([eventId, cur]) => ({ eventId, customerId: cur.customerId, kind: cur.kind, signed: cur.signed, ts: cur.ts, voided: cur.voided }))
    .filter((e) => !e.voided)
    .sort((a, b) => a.ts - b.ts);
  for (const e of effective) {
    const c = touch(e.customerId);
    const amount = Math.abs(e.signed);
    if (e.kind === 'credit') {
      c.balance += amount;
      c.given += amount;
      let left = amount;
      if (c.advance > 0) {
        const use = Math.min(c.advance, left);
        c.advance -= use;
        left -= use;
      }
      c.lots.push({ eventId: e.eventId, openedTs: e.ts, amount, remaining: left, closedTs: left === 0 ? e.ts : null, writtenOff: 0 });
    } else {
      c.balance -= amount;
      const isWriteoff = e.kind === 'writeoff';
      if (isWriteoff) c.writtenOff += amount;
      else { c.paid += amount; c.payments.push({ eventId: e.eventId, ts: e.ts, amount }); }
      let left = amount;
      for (const lot of c.lots) {
        if (left === 0) break;
        if (lot.remaining === 0) continue;
        const use = Math.min(left, lot.remaining);
        lot.remaining -= use;
        left -= use;
        if (isWriteoff) lot.writtenOff += use;
        if (lot.remaining === 0) lot.closedTs = e.ts;
      }
      if (left > 0) c.advance += left;
    }
  }
  for (const p of state.promises) {
    touch(p.customerId).promises.push({ eventId: p.eventId, madeTs: p.at, amount: p.amount, dueTs: p.dueAt });
  }
  for (const c of ledgers.values()) c.openLots = c.lots.filter((l) => l.remaining > 0);
  return ledgers;
}

export function customerLedger(events, customerId) {
  return buildLedgers(events).get(customerId) || null;
}

// ---------- reliability ----------

const ceilDays = (ms) => -Math.floor(-ms / DAY_MS);
const roundHalfUp = (x) => Math.floor(x + 0.5);

export function evaluateCredits(ledger, cfg, asOf) {
  const rows = [];
  if (!ledger) return rows;
  for (const lot of ledger.lots) {
    const due = lot.openedTs + cfg.termsDays * DAY_MS;
    const graceEnd = due + cfg.graceDays * DAY_MS;
    const row = { eventId: lot.eventId, amount: lot.amount, dueTs: due };
    if (lot.closedTs != null) {
      let status; let onTime;
      if (lot.writtenOff > 0) { status = 'written_off'; onTime = false; }
      else if (lot.closedTs <= graceEnd) { status = 'paid_on_time'; onTime = true; }
      else { status = 'paid_late'; onTime = false; }
      const delay = onTime ? 0 : Math.max(1, ceilDays(lot.closedTs - due));
      rows.push({ ...row, status, onTime, delayDays: delay, closedTs: lot.closedTs });
    } else if (asOf > graceEnd) {
      rows.push({ ...row, status: 'overdue', onTime: false, delayDays: Math.max(1, ceilDays(asOf - due)), closedTs: null });
    }
  }
  return rows;
}

export function resolvePromises(ledger, cfg, asOf) {
  const rows = [];
  if (!ledger) return rows;
  const pool = [...ledger.payments].sort((a, b) => a.ts - b.ts).map((p) => [p.ts, p.amount]);
  const promises = [...ledger.promises].sort((a, b) => (a.dueTs - b.dueTs) || (a.madeTs - b.madeTs));
  for (const pr of promises) {
    const deadline = pr.dueTs + cfg.graceDays * DAY_MS;
    let collected = 0;
    for (const item of pool) {
      if (collected >= pr.amount) break;
      const [ts] = item;
      if (item[1] > 0 && pr.madeTs <= ts && ts <= deadline) {
        const use = Math.min(item[1], pr.amount - collected);
        item[1] -= use;
        collected += use;
      }
    }
    const status = collected >= pr.amount ? 'kept' : asOf > deadline ? 'broken' : 'pending';
    rows.push({ eventId: pr.eventId, amount: pr.amount, dueTs: pr.dueTs, collected, status });
  }
  return rows;
}

export function reliabilityScore(ledger, cfgIn, asOf = Date.now()) {
  const cfg = mergeCreditConfig(cfgIn);
  const credits = evaluateCredits(ledger, cfg, asOf);
  const promises = resolvePromises(ledger, cfg, asOf);
  const evaluated = credits.length;
  const onTime = credits.filter((c) => c.onTime).length;
  const late = credits.filter((c) => !c.onTime);
  const avgDelay = late.length ? late.reduce((n, c) => n + c.delayDays, 0) / late.length : 0;
  const resolved = promises.filter((p) => p.status === 'kept' || p.status === 'broken');
  const kept = resolved.filter((p) => p.status === 'kept').length;
  const r4 = (x) => Math.round(x * 10000) / 10000;
  const inputs = {
    evaluatedCredits: evaluated, onTimeCredits: onTime, lateCredits: late.length,
    onTimeRate: evaluated ? r4(onTime / evaluated) : null,
    avgDelayDays: Math.round(avgDelay * 10) / 10,
    promisesResolved: resolved.length, promisesKept: kept,
    promisesBroken: resolved.length - kept,
    promisesPending: promises.filter((p) => p.status === 'pending').length,
    termsDays: cfg.termsDays, graceDays: cfg.graceDays
  };
  const result = { formulaVersion: 'reliability-v1', asOf, inputs, credits, promises };
  if (evaluated < cfg.minEvaluatedCredits) {
    return {
      ...result, status: 'insufficient_data', score: null, band: null, components: [],
      explanation: [
        `Not enough history to score yet: ${evaluated} of ${cfg.minEvaluatedCredits} repaid or overdue credits recorded.`,
        'This is not a warning about the customer. The app has simply not seen enough repayments.'
      ]
    };
  }
  const onTimeRate = onTime / evaluated;
  const delayValue = Math.max(0, 1 - avgDelay / cfg.delayCapDays);
  let weights = { on_time: cfg.weightOnTime, delay: cfg.weightDelay, promises: cfg.weightPromises };
  const notes = [];
  let promiseRate = null;
  if (resolved.length) promiseRate = kept / resolved.length;
  else {
    const share = weights.promises;
    const rest = weights.on_time + weights.delay;
    weights = {
      on_time: weights.on_time + share * weights.on_time / rest,
      delay: weights.delay + share * weights.delay / rest,
      promises: 0
    };
    notes.push('No promises have come due yet, so the score uses on-time payments and delay only.');
  }
  const components = [
    { key: 'on_time', label: 'On-time rate', value: r4(onTimeRate), weight: r4(weights.on_time), points: Math.round(100 * weights.on_time * onTimeRate * 10) / 10, detail: `${onTime} of ${evaluated} credits repaid on time` },
    { key: 'delay', label: 'Average delay', value: r4(delayValue), weight: r4(weights.delay), points: Math.round(100 * weights.delay * delayValue * 10) / 10, detail: late.length ? `late credits were ${Math.round(avgDelay * 10) / 10} days late on average` : 'no late credits' }
  ];
  if (promiseRate != null) {
    components.push({ key: 'promises', label: 'Promises kept', value: r4(promiseRate), weight: r4(weights.promises), points: Math.round(100 * weights.promises * promiseRate * 10) / 10, detail: `${kept} of ${resolved.length} promises kept` });
  }
  const score = Math.max(0, Math.min(100, roundHalfUp(components.reduce((n, c) => n + c.points, 0))));
  const band = score >= cfg.goodScore ? 'good' : score >= cfg.fairScore ? 'fair' : 'poor';
  const explanation = [`${Math.round(onTimeRate * 100)}% of credits repaid on time (${onTime} of ${evaluated}).`];
  explanation.push(late.length ? `Average delay when late: ${Math.round(avgDelay * 10) / 10} days.` : 'No late credits.');
  if (promiseRate != null) explanation.push(`Promises kept: ${kept} out of ${resolved.length}.`);
  if (credits.some((c) => c.status === 'written_off')) explanation.push('At least one credit was written off, which counts as not on time.');
  explanation.push(...notes);
  return { ...result, status: 'scored', score, band, components, explanation };
}

// ---------- safe credit check ----------

function daysOverdue(ledger, cfg, asOf) {
  if (!ledger) return 0;
  let worst = 0;
  for (const lot of ledger.openLots || ledger.lots.filter((l) => l.remaining > 0)) {
    const graceEnd = lot.openedTs + (cfg.termsDays + cfg.graceDays) * DAY_MS;
    if (asOf > graceEnd) {
      const due = lot.openedTs + cfg.termsDays * DAY_MS;
      worst = Math.max(worst, ceilDays(asOf - due));
    }
  }
  return worst;
}

export function creditCheck(ledger, requested, cfgIn, asOf = Date.now(), { creditLimit = null, score = null } = {}) {
  const cfg = mergeCreditConfig(cfgIn);
  if (!Number.isInteger(requested) || requested < 1) throw new Error('credit check amount must be a whole rupee value of at least 1');
  const rel = score || reliabilityScore(ledger, cfg, asOf);
  const owed = ledger ? Math.max(ledger.balance, 0) : 0;
  const after = owed + requested;
  const limit = creditLimit || cfg.defaultCreditLimit;
  const overdueDays = daysOverdue(ledger, cfg, asOf);
  const recent = rel.promises.filter((p) => p.status === 'kept' || p.status === 'broken').slice(-cfg.promiseWindow);
  const broken = recent.filter((p) => p.status === 'broken').length;
  const reasons = [];
  const add = (code, severity, text) => reasons.push({ code, severity, text });
  if (after > limit) add('LIMIT_EXCEEDED', 'red', `Owes ${rupees(owed)}; with ${rupees(requested)} more that is ${rupees(after)}, above the ${rupees(limit)} limit.`);
  else if (after > limit * cfg.nearLimitRatio) add('NEAR_LIMIT', 'amber', `Owes ${rupees(owed)}; with ${rupees(requested)} more that is ${rupees(after)}, close to the ${rupees(limit)} limit.`);
  if (overdueDays >= cfg.overdueRedDays) add('OVERDUE_RED', 'red', `Oldest unpaid credit is ${overdueDays} days past due.`);
  else if (overdueDays >= cfg.overdueAmberDays) add('OVERDUE_AMBER', 'amber', `Oldest unpaid credit is ${overdueDays} days past due.`);
  if (rel.status === 'scored') {
    if (rel.band === 'poor') add('LOW_RELIABILITY', 'red', `Reliability score is ${rel.score}/100 (poor).`);
    else if (rel.band === 'fair') add('FAIR_RELIABILITY', 'amber', `Reliability score is ${rel.score}/100 (fair).`);
  }
  if (broken >= cfg.brokenRed) add('PROMISES_BROKEN', 'red', `${broken} of the last ${recent.length} promises were not kept.`);
  else if (broken >= cfg.brokenAmber) add('PROMISES_BROKEN', 'amber', `${broken} of the last ${recent.length} promises were not kept.`);
  const order = { info: 0, amber: 1, red: 2 };
  const worst = reasons.reduce((m, r) => Math.max(m, order[r.severity]), 0);
  let indicator; let headline;
  if (worst === 2) { indicator = 'red'; headline = 'High risk. Giving more credit may not be advisable.'; }
  else if (worst === 1) { indicator = 'amber'; headline = 'Be careful. There are some repayment concerns.'; }
  else if (rel.status === 'scored') {
    indicator = 'green'; headline = 'Giving this credit looks relatively safe.';
    add('RECORD_OK', 'info', `Reliability score is ${rel.score}/100 and nothing is overdue.`);
  } else {
    indicator = 'grey'; headline = 'Not enough history to judge. This is not a warning.';
    add('INSUFFICIENT_DATA', 'info', rel.explanation[0]);
  }
  return {
    rulesVersion: 'credit-check-v1', asOf, indicator, headline, reasons,
    facts: { requested, currentlyOwes: owed, balanceAfter: after, creditLimit: limit, daysOverdue: overdueDays, recentPromisesChecked: recent.length, recentPromisesBroken: broken },
    reliability: { status: rel.status, score: rel.score, band: rel.band },
    disclaimer: 'Recommendation only. The shopkeeper makes the final decision.'
  };
}

// ---------- collections forecast ----------

const dateKeyLocal = (ts) => {
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const shortDay = (ts) => new Date(ts).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

function oddsFor(rel, cfg) {
  const inp = rel.inputs;
  if (inp.promisesResolved >= cfg.forecastMinPromises) return { p: inp.promisesKept / inp.promisesResolved, n: inp.promisesResolved, basis: 'promise_history' };
  if (rel.status === 'scored') return { p: inp.onTimeRate, n: inp.evaluatedCredits, basis: 'repayment_history' };
  return { p: cfg.forecastDefaultProbability, n: 0, basis: 'no_history' };
}

export function forecastCollections(ledgers, cfgIn, asOf = Date.now(), { horizonDays = null, names = {} } = {}) {
  const cfg = mergeCreditConfig(cfgIn);
  const horizon = horizonDays || cfg.forecastHorizonDays;
  const horizonEnd = asOf + horizon * DAY_MS;
  const entries = ledgers instanceof Map ? [...ledgers.values()] : Object.values(ledgers || {});
  const lines = [];
  const byDay = new Map();
  const tot = { low: 0, expected: 0, high: 0, promised: 0 };
  let unpromised = 0;
  for (const led of entries) {
    const owed = Math.max(led.balance, 0);
    if (owed === 0) continue;
    const rel = reliabilityScore(led, cfg, asOf);
    const pending = rel.promises.filter((p) => p.status === 'pending' && p.dueTs <= horizonEnd).sort((a, b) => a.dueTs - b.dueTs);
    if (!pending.length) { unpromised += owed; continue; }
    const { p, n, basis } = oddsFor(rel, cfg);
    const spread = 0.5 / Math.sqrt(n + 1);
    let room = owed;
    const rows = pending.map((pr) => {
      const counted = Math.max(0, Math.min(pr.amount - pr.collected, room));
      room -= counted;
      return { eventId: pr.eventId, dueTs: pr.dueTs, promised: pr.amount, alreadyReceived: pr.collected, counted };
    });
    const promised = rows.reduce((s, r) => s + r.counted, 0);
    if (promised === 0) continue;
    const lo = promised * Math.max(0, p - spread);
    const ex = promised * p;
    const hi = promised * Math.min(1, p + spread);
    for (const r of rows) byDay.set(dateKeyLocal(r.dueTs), (byDay.get(dateKeyLocal(r.dueTs)) || 0) + r.counted * p);
    tot.low += lo; tot.expected += ex; tot.high += hi; tot.promised += promised;
    const why = {
      promise_history: `kept ${rel.inputs.promisesKept} of ${n} earlier promises`,
      repayment_history: `repaid ${rel.inputs.onTimeCredits} of ${n} credits on time`,
      no_history: 'no repayment history yet, so the range is wide'
    }[basis];
    lines.push({
      customerId: led.customerId, name: names[led.customerId] || null, promises: rows, promisedTotal: promised,
      probability: Math.round(p * 1000) / 1000, basis, evidence: n,
      confidence: n < 3 ? 'low' : n < 8 ? 'medium' : 'high',
      low: Math.trunc(lo), expected: roundHalfUp(ex), high: Math.ceil(hi),
      explanation: `Promised ${rupees(promised)} by ${shortDay(rows[rows.length - 1].dueTs)}; ${why}. Expect about ${rupees(roundHalfUp(ex))} (range ${rupees(Math.trunc(lo))}-${rupees(Math.ceil(hi))}).`
    });
  }
  lines.sort((a, b) => (b.promisedTotal - a.promisedTotal) || String(a.customerId).localeCompare(String(b.customerId)));
  return {
    formulaVersion: 'forecast-v1', asOf, horizonDays: horizon,
    range: { low: Math.trunc(tot.low), expected: roundHalfUp(tot.expected), high: Math.ceil(tot.high) },
    promisedTotal: tot.promised, customers: lines,
    byDay: [...byDay.entries()].sort().map(([date, v]) => ({ date, expected: roundHalfUp(v) })),
    outstandingWithoutPromise: unpromised,
    summary: lines.length ? `Expected collections in the next ${horizon} days: ${rupees(Math.trunc(tot.low))}-${rupees(Math.ceil(tot.high))}` : `No promised payments are due in the next ${horizon} days.`,
    disclaimer: 'An estimate from recorded promises and past repayment. Not guaranteed income.'
  };
}

// ---------- settlement offers ----------

export function settlementFigures(balance, settlementAmount) {
  if (!Number.isInteger(balance) || balance <= 0) throw new Error('this customer has no outstanding balance to settle');
  if (!Number.isInteger(settlementAmount) || settlementAmount < 1) throw new Error('settlement amount must be a whole rupee value of at least 1');
  if (settlementAmount >= balance) throw new Error(`settlement amount must be less than the outstanding ${rupees(balance)}`);
  const discount = balance - settlementAmount;
  return { balance, settlementAmount, discount, discountPercent: Math.round(discount * 1000 / balance) / 10 };
}

export function endOfDayLocal(ts) {
  const d = new Date(ts);
  d.setHours(23, 59, 59, 999);
  return d.getTime();
}

export function settlementValidUntil(asOf, validDays) {
  if (!Number.isInteger(validDays) || validDays < 0 || validDays > 60) throw new Error('valid_days must be between 0 and 60');
  return endOfDayLocal(asOf + validDays * DAY_MS);
}

export function settlementMessage(name, balance, amount, asOf, until, language) {
  const bal = rupees(balance); const amt = rupees(amount); const when = shortDay(until);
  const today = endOfDayLocal(asOf) === until;
  if (language === 'hi') {
    return `नमस्ते ${name}, आपका बकाया ${bal} है। अगर आप ${today ? 'आज' : `${when} तक`} चुका दें, तो हम इसे ${amt} में बंद कर देंगे। धन्यवाद!`;
  }
  if (language === 'kn') {
    return `ನಮಸ್ಕಾರ ${name}, ನಿಮ್ಮ ಬಾಕಿ ${bal}. ನೀವು ${today ? 'ಇಂದು' : `${when} ರೊಳಗೆ`} ಪಾವತಿಸಿದರೆ, ${amt} ಗೆ ಖಾತೆ ಮುಚ್ಚುತ್ತೇವೆ. ಧನ್ಯವಾದಗಳು!`;
  }
  return `Hi ${name}, your pending balance is ${bal}. If you settle ${today ? 'today' : `by ${when}`}, we can close it at ${amt}. Thank you!`;
}

export const SETTLEMENT_TRANSITIONS = {
  send: ['draft'], accept: ['sent'], decline: ['sent', 'accepted'], settle: ['sent', 'accepted']
};

export function settlementStatus(offer, now = Date.now()) {
  if (offer && ['draft', 'sent', 'accepted'].includes(offer.status) && now > offer.validUntil) return 'expired';
  return offer ? offer.status : null;
}

// ---------- Learn Your Shop ----------

const HONORIFICS = new Set(['ji', 'anna', 'akka', 'bhai', 'ben', 'seth', 'madam', 'sir', 'guru', 'जी', 'भाई', 'अन्ना', 'ಅಣ್ಣ', 'ಅಕ್ಕ', 'ಜಿ'].map(normalizeName));
export const coreTokens = (text) => normalizeName(text).split(' ').filter((t) => t && !HONORIFICS.has(t));
export const coreName = (text) => coreTokens(text).join(' ');

function similarity(a, b) {
  if (a === b) return 1;
  let ratio;
  // Levenshtein-based ratio would need a lib; use longest-common-subsequence Dice + prefix boost (mirrors Python SequenceMatcher behaviour closely enough for suggestions).
  const m = a.length; const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
  ratio = (2 * dp[m][n]) / (m + n);
  let prefix = 0;
  while (prefix < Math.min(a.length, b.length) && a[prefix] === b[prefix]) prefix++;
  if (prefix >= 3 && prefix >= 0.6 * Math.min(a.length, b.length)) ratio = Math.max(ratio, 0.8);
  return ratio;
}

// customers: [{id,name}] aliases: [{customerId: customer_id|customerId, aliasNorm|alias_norm, alias}]
export function resolveName(text, customers = [], aliases = [], threshold = 0.75) {
  const query = coreName(text);
  const result = { query, status: 'unknown', matches: [], ask: null };
  if (!query) return result;
  const qtokens = new Set(query.split(' '));
  const keys = [];
  for (const c of customers) keys.push({ cid: c.id, key: coreName(c.name), via: 'name' });
  for (const a of aliases) keys.push({ cid: a.customerId || a.customer_id, key: a.aliasNorm || a.alias_norm || coreName(a.alias), via: 'alias' });
  const names = new Map(customers.map((c) => [c.id, c.name]));
  let best = new Map();
  const offer = (cid, score, via) => {
    if (names.has(cid) && (!best.has(cid) || score > best.get(cid).score)) {
      best.set(cid, { customerId: cid, name: names.get(cid), score: Math.round(score * 1000) / 1000, via });
    }
  };
  for (const { cid, key, via } of keys) {
    if (!key) continue;
    if (key === query) offer(cid, 1.0, via);
    else if ([...qtokens].every((t) => key.split(' ').includes(t))) offer(cid, 0.95, via === 'name' ? 'name_part' : 'alias_part');
  }
  const sure = [...best.values()].filter((x) => x.score >= 0.95).sort((a, b) => (b.score - a.score) || a.name.localeCompare(b.name));
  if (sure.length === 1) return { ...result, status: 'matched', matches: sure };
  if (sure.length > 1) return { ...result, status: 'ambiguous', matches: sure, ask: `Which one? ${sure.map((x) => x.name).join(' or ')}?` };
  best = new Map();
  for (const { cid, key, via } of keys) if (key) offer(cid, similarity(query, key), `similar_${via}`);
  const close = [...best.values()].filter((x) => x.score >= threshold).sort((a, b) => (b.score - a.score) || a.name.localeCompare(b.name)).slice(0, 3);
  if (close.length) return { ...result, status: 'suggest', matches: close, ask: `Did you mean ${close.map((x) => x.name).join(' or ')}?` };
  return result;
}

// corrections: [{heard|heard_norm, meant, kind, targetId|target_id}]
export function applyCorrections(transcript, corrections = []) {
  const rules = corrections
    .map((c) => ({ heard: normalizeName(c.heard_norm || c.heard || '').split(' ').filter(Boolean), meant: c.meant, kind: c.kind || 'phrase', targetId: c.targetId || c.target_id || null }))
    .filter((r) => r.heard.length)
    .sort((a, b) => b.heard.length - a.heard.length);
  const words = String(transcript || '').split(/\s+/).filter(Boolean);
  const norm = words.map((w) => normalizeName(w));
  const out = [];
  const applied = [];
  let i = 0;
  while (i < words.length) {
    const rule = rules.find((r) => i + r.heard.length <= words.length && r.heard.every((w, k) => norm[i + k] === w));
    if (rule) {
      out.push(rule.meant);
      applied.push({ heard: words.slice(i, i + rule.heard.length).join(' '), meant: rule.meant, kind: rule.kind, targetId: rule.targetId });
      i += rule.heard.length;
    } else {
      out.push(words[i]);
      i += 1;
    }
  }
  return { original: transcript, corrected: out.join(' '), applied };
}

// ---------- voice: safe credit check ----------

const CREDIT_CHECK_PATTERNS = [
  /de\s*sakta|de\s*sakti|de\s*dun|de\s*doon|aur\s*de|can\s*i\s*(give|lend)|give\s+(him|her|them)?.*credit|safe (to give|credit)|credit\s*check/i,
  /दे\s*सकता|दे\s*दूँ|और\s*दे/i,
  /ಕೊಡಬಹುದಾ|ಕೊಡ್ತೀನಿ|ಕೊಡುತ್ತೇನೆ/i
];

// "Ramesh ko 500 aur de sakta hoon?" -> { customerId, name, amount, status } or null.
export function parseCreditCheckCommand(text, customers = []) {
  const raw = String(text || '');
  if (!CREDIT_CHECK_PATTERNS.some((re) => re.test(raw))) return null;
  const amountMatch = parseAmounts(raw).sort((a, b) => b.value - a.value)[0];
  const amount = amountMatch?.value || null;
  if (!amount) return null;
  const aliases = [];
  for (const c of customers) for (const a of c.aliases || []) aliases.push({ customerId: c.id, alias, aliasNorm: coreName(a) });
  // Try longest customer names first via resolve on the whole utterance.
  const resolved = resolveName(raw, customers, aliases);
  const hit = resolved.matches[0] || null;
  if (!hit) return null;
  return { customerId: hit.customerId, name: hit.name, amount, status: resolved.status };
}
