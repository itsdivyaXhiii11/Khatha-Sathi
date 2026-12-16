// The parser that sits between speech and the ledger.
//
// Order of authority:
//   1. deterministic number parser          (numbers.js — never the LLM's arithmetic)
//   2. deterministic intent / date / items  (this file)
//   3. deterministic customer resolution    (customers.js — names, aliases, phonetics)
//   4. LLM draft, schema-validated, retried (llm.js + schema.js)
//   5. cross-check 1 vs 4; disagreement lowers confidence and asks
//
// Output is one entry (or several for bulk) with per-entry confidence and, when the app
// needs to ask, the exact trilingual question. The UI never has to guess.

import { parseAmounts, normalizeDigits } from './numbers.js';
import { resolveCustomer, ambiguityQuestion } from './customers.js';
import { parseWithLLM } from './llm.js';

export const CONFIDENCE = { confirm: 0.75, ask: 0.45 };

const DAY = 86_400_000;

/* ------------------------------------------------------------------ language */

export function detectLanguage(text) {
  if (/[\u0c80-\u0cff]/.test(text)) return 'kn';
  if (/[\u0900-\u097f]/.test(text)) return 'hi';
  return 'en';
}

/* ------------------------------------------------------------------ intent */

const has = (text, words) => words.some((w) => text.includes(w));

// Short negations ("ಅಲ್ಲ", "ಇಲ್ಲ", "alla", "illa") are substrings of ordinary words
// ("ಅಲ್ಲಿ" = there), so they only count as a correction when they stand alone as tokens.
const NEGATION_TOKENS = new Set(['ಅಲ್ಲ', 'ಇಲ್ಲ', 'ಅಲ್ಲಾ', 'ಇಲ್ಲಾ', 'ಬೇಡ', 'alla', 'illa', 'illaa', 'beda']);
const hasNegationToken = (text) => String(text).toLowerCase().split(/[\s,.!?।।:;()"'“”‘’-]+/).some((tok) => NEGATION_TOKENS.has(tok));

const UNDO_WORDS = ['ruko', 'ruk jao', 'cancel', 'undo', 'hata do', 'hatao', 'mat likho', 'delete', 'radd', 'अळಿಸಿ', 'ಅಳಿಸಿ', 'ರದ್ದು', 'हटा', 'रद्द', 'गलती से'];
const CORRECT_WORDS = ['galat', 'nahi', 'sahi', 'correction', 'correct', 'badal', 'badlo', 'sudhar', 'गलत', 'नहीं', 'सही', 'सुधार', 'ಬದಲಿಸಿ', 'ತಪ್ಪು', 'ಸರಿಪಡಿಸಿ'];
const BALANCE_WORDS = ['kitna', 'kitne', 'baaki', 'baki', 'hisab', 'hisaab', 'total', 'balance', 'batao', 'bata do', 'dikhao', 'how much', 'ಎಷ್ಟು', 'ಬಾಕಿ', 'ಹಿಸಾಬ್', 'ಒಟ್ಟು', 'कितना', 'बाकी', 'हिसाब', 'कुल'];
// 'ಪಾವತಿ' is a stem: includes() also catches ಪಾವತಿಸಿದರು / ಪಾವತಿಸಿದ್ದಾರೆ. Bare 'ಕೊಟ್ಟ'
// is deliberately NOT a stem — "ಶಾಂತಿಗೆ ... ಕೊಟ್ಟಿದ್ದು" (gave TO Shanti) is credit, not a repayment.
const PAYMENT_WORDS = ['diye', 'diya', 'dijiye', 'wapas', 'wapis', 'jama', 'chukaye', 'chukaya', 'chukta', 'bhugtan', 'paid', 'payment', 'pay kiya', 'kottaru', 'kottidda', 'kottidaru', 'hindirugisidaru', 'paavathi', 'pavathi', 'kattidaru', 'theerisidaru', 'thirisidaru', 'jama', 'ಕೊಟ್ಟರು', 'ಕೊಟ್ಟನು', 'ಕೊಟ್ಟಳು', 'ಕೊಟ್ಟಿದ್ದಾರೆ', 'ಕೊಟ್ಟಿದ್ದಾನೆ', 'ಹಿಂದಿರುಗಿಸಿದರು', 'ಹಿಂದಿರುಗಿಸಿದ', 'ಪಾವತಿ', 'ಕಟ್ಟಿದರು', 'ಕಟ್ಟಿದನು', 'ಕಟ್ಟಿದಳು', 'ಕಟ್ಟಿದ್ದಾರೆ', 'ತೀರಿಸಿದರು', 'ತೀರಿಸಿದ', 'ಜಮಾ', 'ಚುಕ್ತಾ', 'दिए', 'दिया', 'वापस', 'जमा', 'चुकाए', 'भुगतान'];
const CREDIT_WORDS = ['udhaar', 'udhar', 'udhari', 'credit', 'khata', 'khate', 'sala', 'udhaar', 'ಉಧಾರ', 'ಸಾಲ', 'ಉಧಾರ', 'उधार', 'खाता', 'साल'];
const WRITEOFF_WORDS = ['maaf', 'muaf', 'write off', 'writeoff', 'chhod do', 'chhod', 'ಮನ್ನಿಸಿ', 'ಮಾಫಿ', 'माफ'];

export function detectIntent(text) {
  const t = ` ${normalizeDigits(text).toLowerCase()} `;
  const undo = has(t, UNDO_WORDS);
  const correct = has(t, CORRECT_WORDS) || hasNegationToken(t);
  const balance = has(t, BALANCE_WORDS);
  const payment = has(t, PAYMENT_WORDS);
  const writeoff = has(t, WRITEOFF_WORDS);
  const credit = has(t, CREDIT_WORDS);

  // "galat hai, hata do" could mean correct or undo. Do not guess.
  if (undo && correct) return { intent: 'unknown', score: 0.3, conflict: ['undo', 'correct'] };
  if (writeoff) return { intent: 'writeoff', score: 0.95 };
  if (undo) return { intent: 'undo', score: 0.95 };
  if (correct) return { intent: 'correct', score: 0.9 };
  if (balance) return { intent: 'balance', score: 0.95 };
  if (payment && !credit) return { intent: 'repay', score: 0.9 };
  if (payment && credit) return { intent: 'unknown', score: 0.4, conflict: ['repay', 'add'] };
  if (credit) return { intent: 'add', score: 0.95 };
  // A bare "Ramesh 340" is udhaar in this shop.
  return { intent: 'unknown', score: 0.3 };
}

/* ------------------------------------------------------------------ date + items */

export function detectDate(text, now = Date.now()) {
  const t = normalizeDigits(text).toLowerCase();
  if (/\baaj\b|\btoday\b|ಇವತ್ತು|ಇಂದು|आज/.test(t)) return { date: new Date(now).toISOString().slice(0, 10), score: 1 };
  if (/\bparso\b|\bparson\b|ಪರಸು|परसों/.test(t)) return { date: new Date(now - 2 * DAY).toISOString().slice(0, 10), score: 0.9 };
  if (/\bkal\b|yesterday|ನಿನ್ನೆ|कल/.test(t)) return { date: new Date(now - DAY).toISOString().slice(0, 10), score: 0.7 };
  return { date: null, score: 1 };
}

const ITEM_JOINERS = /,|;|\band\b|\baur\b|ಮತ್ತು|और/i;

export function detectItems(text) {
  let candidate = null;
  const english = text.match(/\bfor\s+(.+)$/i);
  if (english) candidate = english[1];

  if (!candidate) {
    const hindi = text.match(/(?:,|उधार|udhaar)\s*(.+?)\s*(?:के लिए|ke liye)\s*$/i);
    if (hindi) candidate = hindi[1];
  }
  if (!candidate) {
    const kannada = text.match(/(?:,|ಉಧಾರ)\s*(.+?)\s*(?:ಗೆ|ಗಾಗಿ)\s*$/i);
    if (kannada) candidate = kannada[1];
  }

  if (!candidate) return [];
  return candidate
    .split(ITEM_JOINERS)
    .map((s) => normalizeDigits(s).replace(/[\d.,₹]/g, ' ').replace(/\b(ke|liye|के|लिए|ಗೆ|ಗಾಗಿ|ಗಳಿಗೆ)\b/gi, ' ').trim())
    .filter((s) => s.length >= 2 && !/^(udhaar|udhar|उधार|ಉಧಾರ|hai|hain)$/i.test(s))
    .slice(0, 20);
}

/* ------------------------------------------------------------------ bulk */

function splitSegments(text) {
  const byComma = text.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
  if (byComma.length >= 2) return byComma;
  const byAnd = text.split(/\s+(?:aur|and|ಮತ್ತು|और)\s+/i).map((s) => s.trim()).filter(Boolean);
  if (byAnd.length >= 2) return byAnd;
  return [text];
}

/* ------------------------------------------------------------------ building blocks */

const QUESTIONS = {
  customer_missing: {
    hi: 'Kiska khata? Customer ka naam bolein.', kn: 'ಯಾರ ಖಾತೆ? ಗ್ರಾಹಕರ ಹೆಸರು ಹೇಳಿ.', en: 'Whose khata? Say the customer name.'
  },
  amount_missing: {
    hi: 'Kitna? Amount bolein.', kn: 'ಎಷ್ಟು? ಮೊತ್ತ ಹೇಳಿ.', en: 'How much? Say the amount.'
  },
  amount_ambiguous: {
    hi: 'Ek se zyada amount sunayi diye. Kitna likhna hai?', kn: 'ಒಂದಕ್ಕಿಂತ ಹೆಚ್ಚು ಮೊತ್ತ ಕೇಳಿಸಿತು. ಎಷ್ಟು ಬರೆಯಬೇಕು?', en: 'I heard more than one amount. Which one should I record?'
  },
  amount_unverified: {
    hi: 'Amount confirm karein.', kn: 'ಮೊತ್ತ ಖಚಿತಪಡಿಸಿ.', en: 'Please confirm the amount.'
  },
  intent_unknown: {
    hi: 'Samajh nahi aaya — udhaar, payment, ya balance?', kn: 'ಅರ್ಥವಾಗಲಿಲ್ಲ — ಉಧಾರ, ಪಾವತಿ, ಅಥವಾ ಬಾಕಿ?', en: "I didn't understand — udhaar, payment, or balance?"
  },
  correction_target: {
    hi: 'Kaunsi entry sudharni hai?', kn: 'ಯಾವ ನಮೂದನ್ನು ಸರಿಪಡಿಸಬೇಕು?', en: 'Which entry should I correct?'
  },
  undo_target: {
    hi: 'Kaunsi entry undo karni hai?', kn: 'ಯಾವ ನಮೂದನ್ನು ರದ್ದು ಮಾಡಬೇಕು?', en: 'Which entry should I undo?'
  },
  new_customer: {
    hi: 'Naya customer add karein?', kn: 'ಹೊಸ ಗ್ರಾಹಕರನ್ನು ಸೇರಿಸಬೇಕೇ?', en: 'Add as a new customer?'
  }
};

const q = (code, extra) => ({ code, question: { ...QUESTIONS[code], ...extra } });
const amountMismatchQuestion = (local, llm) => q('amount_mismatch', {
  hi: `Aapne ₹${llm} kaha ya ₹${local}? Dobara bolein.`,
  kn: `ನೀವು ₹${llm} ಹೇಳಿದಿರಾ ಅಥವಾ ₹${local}? ಮತ್ತೆ ಹೇಳಿ.`,
  en: `Did you say ₹${llm} or ₹${local}? Please repeat.`
});

const newCustomerQuestion = (name) => q('new_customer', {
  hi: `Naya customer “${name}” add karein?`,
  kn: `“${name}” ಎಂಬ ಹೊಸ ಗ್ರಾಹಕರನ್ನು ಸೇರಿಸಬೇಕೇ?`,
  en: `Add “${name}” as a new customer?`
});

/* ------------------------------------------------------------------ local pass */

function localPass(text, { customers, now, language }) {
  const amounts = parseAmounts(text);
  const intentInfo = detectIntent(text);
  let { intent, score: intentScore, conflict } = intentInfo;
  const customerRes = resolveCustomer(text, customers);
  const dateInfo = detectDate(text, now);
  const items = detectItems(text);
  const lower = normalizeDigits(text).toLowerCase();

  // A bare name + amount with no verb is the shop's default: udhaar.
  if (intent === 'unknown' && !conflict && amounts.length && (customerRes.name || customerRes.ambiguous)) {
    intent = 'add';
    intentScore = 0.6;
  }

  const ask = [];
  let amount = amounts.length ? amounts[amounts.length - 1].value : null;
  let amountScore = amounts.length ? amounts[amounts.length - 1].confidence : 0;
  let targetHint = null;

  if (amounts.length > 1) {
    amountScore = Math.min(amountScore, 0.6);
    if (amounts.some((a) => a.kind === 'digits') && amounts.filter((a) => a.kind === 'digits').length === 1) {
      amount = amounts.find((a) => a.kind === 'digits').value;
      amountScore = 0.85;
    } else {
      ask.push(q('amount_ambiguous'));
    }
  }

  if (intent === 'correct' || intent === 'undo') {
    const lastHint = /\b(last|pichla|pichhla|abhi|just now|is wali|ಈಗ|ಕೊನೆಯ|आखिरी|अभी)\b/.test(lower);
    if (lastHint) {
      targetHint = 'last';
    } else if (intent === 'correct') {
      ask.push(q('correction_target'));
    } else {
      ask.push(q('undo_target'));
    }
  }

  if (conflict) ask.push(q('intent_unknown'));

  return {
    amounts,
    intent,
    intentScore,
    conflict,
    customerRes,
    amount,
    amountScore,
    date: dateInfo.date,
    dateScore: dateInfo.score,
    items,
    ask,
    targetHint
  };
}

/* ------------------------------------------------------------------ main */

/**
 * @param {string} text raw speech-to-text
 * @param {{
 *   customers?: Array, llm?: Function|null, now?: number, context?: object, maxAttempts?: number
 * }} opts
 */
export async function parseEntry(text, { customers = [], llm = null, now = Date.now(), context = {}, maxAttempts = 2 } = {}) {
  const input = String(text ?? '').trim();
  const language = detectLanguage(input);
  const local = localPass(input, { customers, now, language });

  // Bulk: two or more comma/aur-separated name+amount segments.
  const segments = splitSegments(input);
  if (segments.length >= 2) {
    const parts = segments.map((seg) => localPass(seg, { customers, now, language }))
      .filter((p) => p.amounts.length && (p.customerRes.name || p.customerRes.ambiguous));
    if (parts.length >= 2) {
      const entries = parts.map((p) => finalize(p, { customers, context, language }));
      return {
        ok: true,
        action: entries.every((e) => e.action === 'confirm') ? 'confirm' : 'ask',
        bulk: true,
        entries,
        confidence: Math.min(...entries.map((e) => e.confidence)),
        language,
        debug: { source: 'local', segments: segments.length }
      };
    }
  }

  // LLM draft (validated + retried), then cross-check.
  const draft = await parseWithLLM(input, { llm, customers, language, maxAttempts });
  const merged = mergeDrafts(local, draft, { customers, language });
  const entry = finalize(merged, { customers, context, language });

  return {
    ok: true,
    action: entry.action,
    intent: entry.intent,
    type: entry.type,
    customer: entry.customer,
    amount: entry.amount,
    date: entry.date,
    items: entry.items,
    confidence: entry.confidence,
    parts: entry.parts,
    asks: entry.asks,
    targetHint: entry.targetHint,
    amountSource: entry.amountSource,
    agreement: entry.agreement,
    language,
    debug: {
      source: draft.ok ? 'llm+local' : 'local',
      llm: draft.ok ? { attempts: draft.attempts, value: draft.value } : { attempts: draft.attempts, errors: draft.errors, configured: draft.configured },
      local: { amounts: local.amounts, intent: local.intent, customer: local.customerRes.candidates }
    }
  };
}

/* ------------------------------------------------------------------ merge + finalize */

function mergeDrafts(local, draft, { customers, language }) {
  const out = { ...local, asks: [...local.ask] };
  out.amountSource = local.amounts.length ? (local.amounts[local.amounts.length - 1].kind === 'digits' ? 'digits' : 'words') : null;
  out.agreement = 'local_only';

  if (!draft.ok) return out;

  const llmValue = draft.value;
  out.llm = llmValue;
  out.agreement = 'llm_only';

  // Intent: an explicit local keyword wins; otherwise the LLM may fill an unknown.
  if (local.intent === 'unknown' && !local.conflict && llmValue.intent !== 'unknown') {
    out.intent = llmValue.intent;
    out.intentScore = 0.8;
  }

  // Customer: resolve the LLM's name locally; prefer a confident local match from the text.
  let llmCustomer = null;
  if (llmValue.customer) {
    const r = resolveCustomer(llmValue.customer, customers);
    llmCustomer = r;
  }

  const localHasName = local.customerRes.name || local.customerRes.ambiguous || local.customerRes.isNew;
  if (!localHasName && llmCustomer) {
    out.customerRes = llmCustomer;
  } else if (localHasName && llmCustomer && llmCustomer.ambiguous && local.customerRes.ambiguous) {
    out.customerRes = local.customerRes;
  }

  // Amount: deterministic parser is authoritative. A disagreement is a reason to ask.
  if (local.amount != null && llmValue.amount != null) {
    if (Number(llmValue.amount) === Number(local.amount)) {
      out.agreement = 'match';
    } else {
      out.agreement = 'mismatch';
      out.asks.push(amountMismatchQuestion(local.amount, llmValue.amount));
      out.amountScore = Math.min(out.amountScore, 0.55);
    }
  } else if (local.amount == null && llmValue.amount != null) {
    out.amount = llmValue.amount;
    out.amountScore = 0.55;
    out.amountSource = 'llm';
    out.agreement = 'llm_only';
    // No independent number to check against: read it back before writing.
    out.asks.push(q('amount_unverified', {
      hi: `Aapne ₹${llmValue.amount} kaha? Sahi hai?`,
      kn: `ನೀವು ₹${llmValue.amount} ಹೇಳಿದಿರಾ? ಸರಿ ಇದೆಯೇ?`,
      en: `Did you say ₹${llmValue.amount}? Is that right?`
    }));
  } else if (local.amount != null) {
    out.agreement = 'local_only';
  }

  if (!out.date && llmValue.date) out.date = llmValue.date;
  if (!out.items?.length && llmValue.items?.length) out.items = llmValue.items;

  return out;
}

function finalize(parsed, { context, language }) {
  const { intent, customerRes, amount, amountScore, intentScore, date, items } = parsed;
  const asks = parsed.asks || parsed.ask || [];
  const type = { add: 'credit', repay: 'payment', writeoff: 'writeoff', correct: 'correction', undo: 'undo' }[intent] || null;
  const wantsMoney = ['add', 'repay', 'writeoff', 'correct'].includes(intent);
  const wantsCustomer = ['add', 'repay', 'writeoff', 'correct'].includes(intent);

  const matched = intent === 'unknown' || customerRes.ambiguous
    ? (customerRes.ambiguous
      ? { id: null, name: null, isNew: false, candidates: customerRes.candidates }
      : null)
    : intent === 'balance' && customerRes.isNew
      ? null
      : customerRes.name
        ? { id: customerRes.best?.customer.id || null, name: customerRes.name, isNew: customerRes.isNew }
        : null;

  // Only a money entry proposes a new customer. For undo/correct a guessed name is noise.
  const customer = matched && !wantsCustomer && matched.isNew ? null : matched;
  const allAsks = [...asks];

  if (customerRes.ambiguous) {
    allAsks.unshift({ code: 'customer_ambiguous', question: ambiguityQuestion(customerRes.candidates), candidates: customerRes.candidates });
  } else if (wantsCustomer && !customer) {
    allAsks.push(q('customer_missing'));
  } else if (wantsCustomer && customer?.isNew) {
    allAsks.push(newCustomerQuestion(customer.name));
  }

  if (wantsMoney && amount == null) allAsks.push(q('amount_missing'));

  if (intent === 'correct' && context.targetId && !allAsks.some((a) => a.code === 'correction_target')) {
    // fine: the UI supplied the entry being corrected
  }

  const customerScore = customerRes.ambiguous
    ? 0.55
    : customerRes.best
      ? customerRes.best.score
      : customerRes.isNew && customerRes.name
        ? 0.55
        : 0.15;
  const intentFinal = intent === 'unknown' ? 0.25 : intentScore;
  const agreementScore = { match: 1, mismatch: 0.2, local_only: 0.8, llm_only: 0.7, none: 0.5 }[parsed.agreement || 'none'];
  const amountFinal = wantsMoney ? (amount != null ? amountScore : 0) : 1;

  const parts = {
    customer: Number(customerScore.toFixed(2)),
    amount: Number(amountFinal.toFixed(2)),
    intent: Number(intentFinal.toFixed(2)),
    agreement: agreementScore
  };

  let confidence;
  if (intent === 'add' || intent === 'repay' || intent === 'writeoff') {
    confidence = 0.35 * parts.customer + 0.35 * parts.amount + 0.2 * parts.intent + 0.1 * parts.agreement;
  } else if (intent === 'correct') {
    confidence = 0.25 * parts.customer + 0.35 * parts.amount + 0.3 * parts.intent + 0.1 * parts.agreement;
  } else if (intent === 'undo') {
    const target = parsed.targetHint || context.targetId ? 1 : 0;
    confidence = 0.6 * parts.intent + 0.2 * parts.agreement + 0.2 * target;
  } else {
    confidence = 0.45 * parts.customer + 0.4 * parts.intent + 0.15 * parts.agreement;
  }

  if (allAsks.length) confidence = Math.min(confidence, 0.74);
  confidence = Number(confidence.toFixed(2));

  let action = 'confirm';
  if (allAsks.length || confidence < CONFIDENCE.confirm) action = 'ask';
  if (confidence < CONFIDENCE.ask && intent !== 'balance' && intent !== 'undo') action = 'ask';

  return {
    ok: true,
    action,
    intent,
    type,
    customer,
    amount: wantsMoney ? amount : null,
    date: date || null,
    items: items || [],
    confidence,
    parts,
    asks: allAsks,
    language,
    targetHint: parsed.targetHint ?? parsed.llm?.targetHint ?? null,
    amountSource: parsed.amountSource || null,
    agreement: parsed.agreement || null
  };
}

/* ------------------------------------------------------------------ ledger bridge */

/**
 * Turn a confirmed parse into an append call. Correction/undo need an explicit target id:
 * the inspector/UI chooses it from the audit trail, never from free text.
 */
export function toLedgerInput(entry, { targetId = null } = {}) {
  if (!entry || entry.action !== 'confirm') {
    throw new Error('toLedgerInput: entry is not confirmed');
  }
  switch (entry.type) {
    case 'credit':
    case 'payment':
    case 'writeoff':
      return {
        type: entry.type,
        data: {
          customerId: entry.customer?.id,
          amount: entry.amount,
          ...(entry.type === 'writeoff' ? { reason: entry.note || 'spoken write-off' } : {}),
          ...(entry.items?.length ? { items: entry.items } : {}),
          source: 'voice'
        }
      };
    case 'correction':
      if (!targetId) throw new Error('correction needs targetId');
      return {
        type: 'correction',
        data: { targetId, patch: { amount: entry.amount }, reason: entry.note || 'spoken correction' }
      };
    case 'undo':
      if (!targetId) throw new Error('undo needs targetId');
      return { type: 'undo', data: { targetId, reason: 'spoken undo' } };
    default:
      throw new Error(`toLedgerInput: ${entry.type} is not a ledger event`);
  }
}
