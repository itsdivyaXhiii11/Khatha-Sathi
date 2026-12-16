// The bridge between the Phase 4 parser and the Phase 6 confirmation card.
// Pure functions only: this is where "what did we hear?" becomes an editable draft.

const MONEY_TYPES = ['credit', 'payment', 'writeoff'];
const INTENT_TYPE = { add: 'credit', repay: 'payment', writeoff: 'writeoff' };

export function uniqueAmounts(values, limit = 6) {
  const out = [];
  for (const value of values || []) {
    const n = Math.round(Number(value));
    if (Number.isFinite(n) && n > 0 && !out.includes(n)) out.push(n);
    if (out.length >= limit) break;
  }
  return out;
}

export function normalizeCustomerName(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

export function findCustomerByName(name, customers = []) {
  const norm = normalizeCustomerName(name);
  if (!norm) return null;
  return (
    customers.find(
      (c) => normalizeCustomerName(c.name) === norm || (c.aliases || []).some((a) => normalizeCustomerName(a) === norm)
    ) || null
  );
}

export function suggestCustomers(query, customers = [], limit = 4) {
  const norm = normalizeCustomerName(query);
  if (!norm) return customers.slice(0, limit);
  const scored = [];
  for (const c of customers) {
    const name = normalizeCustomerName(c.name);
    const aliases = (c.aliases || []).map(normalizeCustomerName);
    let score = 0;
    if (name === norm) score = 100;
    else if (aliases.includes(norm)) score = 90;
    else if (name.startsWith(norm)) score = 70;
    else if (name.includes(norm)) score = 50;
    else if (aliases.some((a) => a.startsWith(norm) || a.includes(norm))) score = 40;
    if (score) scored.push({ customer: c, score });
  }
  scored.sort((a, b) => b.score - a.score || a.customer.name.localeCompare(b.customer.name));
  return scored.slice(0, limit).map((s) => s.customer);
}

/**
 * Turn parseEntry() output into the card's state. Missing pieces become `needs` flags;
 * the card never has to re-read parser internals.
 */
export function buildDraft(parsed, transcript = '', { now = Date.now() } = {}) {
  const intent = parsed?.intent ?? null;
  const parsedType = MONEY_TYPES.includes(parsed?.type) ? parsed.type : null;
  const type = parsedType || INTENT_TYPE[intent] || 'credit';
  const hasIntent = Boolean(parsedType || INTENT_TYPE[intent]);

  const rawCustomer = parsed?.customer || null;
  const customer = rawCustomer && (rawCustomer.id || rawCustomer.name)
    ? {
        id: rawCustomer.id || null,
        name: rawCustomer.name || '',
        isNew: Boolean(rawCustomer.isNew || !rawCustomer.id),
        candidates: rawCustomer.candidates || []
      }
    : null;

  const amount = Number.isFinite(parsed?.amount) && parsed.amount > 0 ? Math.round(parsed.amount) : null;
  const localAmounts = parsed?.debug?.local?.amounts || [];
  const amountOptions = uniqueAmounts(localAmounts.map((a) => a.value), 4);

  const needs = [];
  if (!hasIntent) needs.push('intent');
  if (!customer) needs.push('customer');
  if (amount == null) needs.push('amount');

  const unsupported = intent === 'undo' || intent === 'correct' || (!hasIntent && intent != null && intent !== 'balance');

  return {
    type,
    hasIntent,
    unsupported,
    customer,
    isNewCustomer: Boolean(customer?.isNew),
    amount,
    amountOptions,
    needs,
    confidence: parsed?.confidence ?? 0,
    agreement: parsed?.agreement || null,
    transcript,
    date: parsed?.date || null,
    items: parsed?.items || [],
    now
  };
}

/** Balance lookups never write; the Voice overlay renders them as an answer card. */
export function balanceDraft(parsed, { now = Date.now() } = {}) {
  return {
    customer: parsed?.customer || null,
    amount: null,
    now
  };
}

/** Quick amounts shown when the parser had no number, or as extra choices. */
export const QUICK_AMOUNTS = [50, 100, 200, 500];

export function amountChoices(draft, extra = QUICK_AMOUNTS) {
  return uniqueAmounts([...(draft?.amountOptions || []), ...(draft?.amount ? [draft.amount] : []), ...extra], 6);
}

/**
 * Rebuild a draft from the confirmation card's payload. Kept pure so item notes,
 * transcript and note survive the edit step before the ledger write.
 */
export function draftFromConfirmPayload(payload = {}, customers = []) {
  const existing = payload.customerId ? customers.find((c) => c.id === payload.customerId) : null;
  const items = Array.isArray(payload.items)
    ? payload.items.map((item) => String(item).trim()).filter(Boolean).slice(0, 20)
    : [];
  return {
    type: payload.type,
    hasIntent: true,
    unsupported: false,
    customer: existing
      ? { id: existing.id, name: existing.name, isNew: false }
      : payload.newCustomerName
        ? { id: null, name: payload.newCustomerName, isNew: true }
        : null,
    isNewCustomer: Boolean(!existing && payload.newCustomerName),
    amount: payload.amount,
    amountOptions: [],
    note: payload.note || null,
    items,
    needs: [],
    confidence: 1,
    transcript: payload.transcript || ''
  };
}
