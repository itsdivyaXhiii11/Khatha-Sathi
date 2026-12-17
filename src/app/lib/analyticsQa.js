// Phase 3 — deterministic analytics Q&A over effective ledger events.
//
// One engine serves typed Ask, the voice overlay (STT text) and Chotu's offline
// fallback, so the same question yields the same number in every language and
// modality. Groq/Gnani, when present, only transport speech and (in Chotu) may
// propose structured intent — the numbers here are always computed from
// replay() output (corrections/undos applied), never invented by a model.
// Anything unrecognised returns { id: 'unsupported' } upstream rather than a guess.
import { replay } from '../../ledger/derive.js';
import { normalizeDigits, parseAmount } from '../../nlu/numbers.js';
import { resolveCustomer } from '../../nlu/customers.js';

const DAY = 86_400_000;
const startOfDay = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

/* ------------------------------------------------------------ periods */

export const PERIODS = ['today', 'yesterday', 'thisWeek', 'lastWeek', 'thisMonth', 'lastMonth', 'last30', 'all'];

export function periodWindow(period, now = Date.now()) {
  const today = startOfDay(now);
  const d = new Date(now);
  const monthStart = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  const lastMonthStart = new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime();
  switch (period) {
    case 'today': return { from: today, to: null };
    case 'yesterday': return { from: today - DAY, to: today };
    case 'thisWeek': return { from: today - 6 * DAY, to: null };       // last 7 days incl. today
    case 'lastWeek': return { from: today - 13 * DAY, to: today - 6 * DAY };
    case 'thisMonth': return { from: monthStart, to: null };
    case 'lastMonth': return { from: lastMonthStart, to: monthStart };
    case 'last30': return { from: today - 29 * DAY, to: null };
    default: return { from: -Infinity, to: null };
  }
}

const PERIOD_WORDS = [
  ['yesterday', ['yesterday', 'kal', 'कल', 'ನಿನ್ನೆ', 'ninne']],
  ['lastWeek', ['last week', 'pichhle hafte', 'pichle hafte', 'पिछले हफ्ते', 'ಕಳೆದ ವಾರ', 'kaleda vara']],
  ['lastMonth', ['last month', 'pichhle mahine', 'पिछले महीने', 'ಕಳೆದ ತಿಂಗಳು', 'kaleda tingalu']],
  ['today', ['today', 'aaj', 'आज', 'ಇವತ್ತು', 'ಇಂದು', 'ivattu']],
  ['thisMonth', ['this month', 'is mahine', 'इस महीने', 'ಈ ತಿಂಗಳು', 'ee tingalu']],
  ['thisWeek', ['this week', 'is hafte', 'इस हफ्ते', 'ಈ ವಾರ', 'ee vara']],
  ['last30', ['last 30 days', 'pichhle 30 din', '30 din', '30 ದಿನ', 'ಮೂವತ್ತು ದಿನ']]
];

export function detectPeriod(text) {
  const t = ` ${normalizeDigits(String(text ?? '')).toLowerCase()} `;
  for (const [period, words] of PERIOD_WORDS) {
    if (words.some((w) => t.includes(w))) return period;
  }
  return 'all';
}

/* ------------------------------------------------------------ detection */

const has = (t, words) => words.some((w) => t.includes(w));

const QUESTION_WORDS = ['how much', 'kitna', 'kitne', 'kaisa', 'kaun', 'who', 'कितना', 'कौन', 'ಎಷ್ಟು', 'ಯಾರು', '?'];

/**
 * Detect an analytics question. Returns { id, period?, topN?, customerId? } or null
 * when the text is not an analytics question (normal entry/balance handling applies).
 * 'unsupported' is returned only for confidently analytics-shaped asks we cannot compute.
 */
export function detectAnalyticsQuestion(text, { customers = [] } = {}) {
  const raw = String(text ?? '');
  const t = ` ${normalizeDigits(raw).toLowerCase()} `;
  const period = detectPeriod(t);
  const question = has(t, QUESTION_WORDS);

  // Recovery trend: "is recovery improving vs last week?"
  if (has(t, ['recovery', 'vasooli', 'वसूली', 'ವಸೂಲಾತಿ', 'vasulati'])) {
    return { id: 'recoveryTrend', period: 'thisWeek' };
  }

  // Longest unpaid: "who has not paid for the longest?"
  if (has(t, ['longest', 'sabse purana', 'sabse zyada din', 'सबसे पुराना', 'ಅತ್ಯಂತ ಹಳೆಯ'])
    || (has(t, ['not paid', 'nahi diya', 'without paying', 'pay nahi', 'ಪಾವತಿಸಿಲ್ಲ']) && has(t, ['long', 'din', 'days', 'दिन', 'ದಿನ']))) {
    return { id: 'longestUnpaid', period: 'all' };
  }

  // Overdue by more than 30 days.
  if (has(t, ['overdue', 'over due']) || (has(t, ['30']) && has(t, ['baaki', 'baki', 'due', 'pending', 'overdue', 'बाकी', 'ಬಾಕಿ']) && (has(t, ['din', 'days', 'दिन', 'ದಿನ']) || has(t, ['more', 'zyada', 'se upar', 'ಮೀರಿದ'])))) {
    return { id: 'overdue30', period: 'all' };
  }

  // Top debtors.
  if (has(t, ['top'])) {
    const n = parseAmount(raw);
    return { id: 'topDebtors', period: 'all', topN: Number.isInteger(n) && n > 0 ? Math.min(n, 20) : 5 };
  }
  if (has(t, ['sabse zyada', 'सबसे ज़्यादा', 'सबसे ज्यादा']) && has(t, ['baaki', 'debtor', 'udhaar', 'lene wale', 'बाकी'])) {
    return { id: 'topDebtors', period: 'all', topN: 5 };
  }

  // Shop totals (needs shop-level wording so per-customer balance asks don't match).
  if (has(t, ['shop total', 'dukaan ka total', 'total outstanding', 'overall total', 'saara baaki', 'sab ka total', 'my total due', 'अंगಡಿ ಒಟ್ಟು', ' दुकान का कुल'])) {
    return { id: 'shopTotals', period: 'all' };
  }

  // Totals / complete-hisaab wording. "all" + these words means every entry
  // up to today; a specific period word narrows the window instead.
  const periodTotalsWords = [
    'total', 'hisaab', 'hisab', 'hissab', 'summary', 'data', 'details', 'entries', 'ledger', 'khata', 'khatha',
    'कुल', 'हिसाब', 'हिस्साब', 'खाता', 'ಡೇಟಾ', 'ವಿವರ', 'ಹಿಸಾಬ್', 'ಒಟ್ಟು', 'ಲೆಕ್ಕ', 'ಖಾತೆ'
  ];
  const allTotalsWords = [
    'complete', 'full', 'poora', 'pura', 'poori', 'sab', 'sabka', 'sabki', 'saara', 'sara', 'all',
    'everything', 'till date', 'to date', 'ab tak', 'aaj tak', 'total',
    'पूरा', 'पूरी', 'पूरे', 'सब', 'सबका', 'सारा', 'सभी', 'अब तक', 'आज तक',
    'ಪೂರ್ಣ', 'ಪೂರ್ತಿ', 'ಎಲ್ಲ', 'ಎಲ್ಲಾ', 'ಇಲ್ಲಿಯವರೆಗೆ'
  ];
  const balanceWords = ['baaki', 'baki', 'outstanding', 'due', 'pending', 'बाकी', 'ಬಾಕಿ'];

  // Customer history: a resolvable customer + history/totals wording.
  const historyWords = ['history', 'hisab dikhao', 'hisaab dikhao', 'purani entries', 'पिछली एंट्री', 'ಇತಿಹಾಸ', 'ಹಿಂದಿನ ನಮೂದು'];
  const customerRes = resolveCustomer(raw, customers);
  if (customerRes?.best?.customer?.id
    && (has(t, historyWords) || (has(t, allTotalsWords) && has(t, periodTotalsWords)))) {
    return { id: 'customerHistory', period: 'all', customerId: customerRes.best.customer.id };
  }

  // Day/period/all-time totals with per-customer details: "aaj ka total hisaab",
  // "complete hisaab", "poora khata till date". Never for balance/outstanding asks.
  if (!has(t, balanceWords) && has(t, periodTotalsWords) && (period !== 'all' || has(t, allTotalsWords))) {
    return { id: 'periodTotals', period };
  }

  // Confidently analytics-shaped but not computable — checked before the
  // interrogative gate so "show me a chart" gets the honest refusal.
  if (has(t, ['forecast', 'chart', 'graph', 'average per day', 'per day average', 'ausat', 'औसत', 'सರಾಸರಿ', 'trend dikhao'])) {
    return { id: 'unsupported', period };
  }

  // Money-flow questions need an interrogative so entry commands ("Ramesh ko 340 udhaar do") never match.
  if (!question) return null;

  const giveWords = has(t, ['udhaar diya', 'credit diya', 'diya udhaar', 'give', 'given', 'lent', 'ko diya', 'दिया', 'ಕೊಟ್ಟೆ', 'ಕೊಟ್ಟಿದ್ದೇನೆ']);
  if (giveWords && has(t, ['udhaar', 'credit', 'lend', 'उधार', 'ಉದಾರ', 'nooru']) && !has(t, ['wapas', 'payment', 'pay kiya', 'chuka'])) {
    return { id: 'creditGiven', period };
  }

  const payWords = has(t, ['pay', 'paid', 'payment', 'wapas', 'jama', 'bhugtan', 'chukaya', 'mila', 'aaya', 'पेमेंट', 'पावति', 'ಪಾವತಿ', 'ಕೊಟ್ಟರು', 'ಬಂತು']);
  if (payWords && has(t, ['how much', 'kitna', 'kitne', 'कितना', 'ಎಷ್ಟು', 'customers', 'logon', 'sabne', 'ಎಲ್ಲರೂ'])) {
    return { id: 'paymentsReceived', period };
  }

  return null;
}

/* ------------------------------------------------------------ answering */

const inWindow = (ts, { from, to }) => ts >= from && (to == null || ts < to);

/** FIFO lots per customer: credits queue, payments/write-offs consume the oldest first. */
function lotsByCustomer(effective) {
  const lots = new Map();
  const queueFor = (id) => {
    if (!lots.has(id)) lots.set(id, []);
    return lots.get(id);
  };
  for (const e of effective) {
    const amount = Math.abs(e.signed);
    if (!amount) continue;
    const queue = queueFor(e.customerId);
    if (e.kind === 'credit') {
      queue.push({ ts: e.ts, remaining: amount });
    } else {
      let left = amount;
      while (left > 0 && queue.length) {
        const take = Math.min(left, queue[0].remaining);
        queue[0].remaining -= take;
        left -= take;
        if (queue[0].remaining <= 0) queue.shift();
      }
    }
  }
  return lots;
}

export function answerAnalyticsQuestion(question, { events = [], customers = [], now = Date.now() } = {}) {
  const { effective } = replay(events, { asOf: now });
  const names = new Map((customers || []).map((c) => [c.id, c.name]));
  const nameOf = (id) => names.get(id) || id;
  const window = periodWindow(question.period || 'all', now);

  const sumInWindow = (kind) => effective
    .filter((e) => e.kind === kind && inWindow(e.ts, window))
    .reduce((sum, e) => sum + Math.abs(e.signed), 0);
  const countInWindow = (kind) => effective.filter((e) => e.kind === kind && inWindow(e.ts, window)).length;

  const balances = new Map();
  for (const e of effective) balances.set(e.customerId, (balances.get(e.customerId) || 0) + e.signed);
  const lots = lotsByCustomer(effective);
  const oldestLotTs = (id) => lots.get(id)?.[0]?.ts ?? null;

  const base = { id: question.id, period: question.period || 'all' };

  switch (question.id) {
    case 'paymentsReceived':
      return { ...base, amount: sumInWindow('payment'), count: countInWindow('payment'), rows: [] };

    case 'creditGiven':
      return { ...base, amount: sumInWindow('credit'), count: countInWindow('credit'), rows: [] };

    case 'topDebtors': {
      const n = question.topN || 5;
      const rows = [...balances.entries()]
        .filter(([, bal]) => bal > 0)
        .sort((a, b) => b[1] - a[1])
        .slice(0, n)
        .map(([customerId, amount]) => ({ customerId, name: nameOf(customerId), amount }));
      return { ...base, rows, amount: rows.reduce((s, r) => s + r.amount, 0) };
    }

    case 'overdue30': {
      const cutoff = now - 30 * DAY;
      const rows = [];
      for (const [customerId, queue] of lots) {
        const amount = (queue || []).filter((lot) => lot.ts < cutoff).reduce((s, lot) => s + lot.remaining, 0);
        if (amount > 0) rows.push({ customerId, name: nameOf(customerId), amount });
      }
      rows.sort((a, b) => b.amount - a.amount);
      return { ...base, rows, amount: rows.reduce((s, r) => s + r.amount, 0) };
    }

    case 'longestUnpaid': {
      let best = null;
      for (const [customerId, bal] of balances) {
        if (bal <= 0) continue;
        const oldest = oldestLotTs(customerId);
        if (oldest == null) continue;
        const days = Math.max(0, Math.floor((now - oldest) / DAY));
        if (!best || days > best.days) best = { customerId, name: nameOf(customerId), amount: bal, days };
      }
      return { ...base, rows: best ? [best] : [], ...(best || {}) };
    }

    case 'recoveryTrend': {
      const cur = sumInWindow('payment'); // window is thisWeek
      const prevWindow = periodWindow('lastWeek', now);
      const prev = effective
        .filter((e) => e.kind === 'payment' && inWindow(e.ts, prevWindow))
        .reduce((s, e) => s + Math.abs(e.signed), 0);
      const pct = prev > 0 ? Math.round(((cur - prev) / prev) * 1000) / 10 : null;
      const direction = cur === 0 && prev === 0 ? 'none' : pct == null ? 'up' : pct > 0 ? 'up' : pct < 0 ? 'down' : 'flat';
      return { ...base, current: cur, previous: prev, pct, direction, rows: [] };
    }

    case 'shopTotals': {
      let totalDue = 0;
      let totalAdvances = 0;
      let debtors = 0;
      for (const bal of balances.values()) {
        if (bal > 0) { totalDue += bal; debtors += 1; }
        else if (bal < 0) totalAdvances += -bal;
      }
      return {
        ...base, totalDue, totalAdvances, debtors,
        given: sumInWindow('credit'), collected: sumInWindow('payment'),
        rows: []
      };
    }

    case 'periodTotals': {
      const money = effective.filter((e) => inWindow(e.ts, window) && (e.kind === 'credit' || e.kind === 'payment'));
      const byCustomer = new Map();
      let creditCount = 0;
      let paymentCount = 0;
      for (const e of money) {
        const amount = Math.abs(e.signed);
        const id = e.customerId || '';
        if (!byCustomer.has(id)) byCustomer.set(id, { customerId: id, name: nameOf(id), credit: 0, payment: 0, count: 0 });
        const row = byCustomer.get(id);
        if (e.kind === 'credit') { row.credit += amount; creditCount += 1; }
        else { row.payment += amount; paymentCount += 1; }
        row.count += 1;
      }
      const rows = [...byCustomer.values()]
        .map((r) => ({ ...r, net: r.credit - r.payment }))
        .sort((a, b) => (b.credit + b.payment) - (a.credit + a.payment) || b.net - a.net);
      const credit = rows.reduce((s, r) => s + r.credit, 0);
      const payment = rows.reduce((s, r) => s + r.payment, 0);
      return {
        ...base, credit, payment, total: credit + payment, net: credit - payment,
        creditCount, paymentCount, count: creditCount + paymentCount, rows
      };
    }

    case 'customerHistory': {
      const customerId = question.customerId;
      const mine = effective.filter((e) => e.customerId === customerId);
      return {
        ...base, customerId, name: nameOf(customerId),
        balance: balances.get(customerId) || 0,
        given: mine.filter((e) => e.kind === 'credit').reduce((s, e) => s + Math.abs(e.signed), 0),
        collected: mine.filter((e) => e.kind === 'payment').reduce((s, e) => s + Math.abs(e.signed), 0),
        entries: mine.length,
        rows: []
      };
    }

    default:
      return { ...base, rows: [] };
  }
}
