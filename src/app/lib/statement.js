// Customer statements: pure, testable. Builds a running-balance table from a
// customer's money events, the human-readable message, and the WhatsApp link.
// Nothing here touches storage or the DOM.

const MONEY = new Set(['credit', 'payment', 'writeoff']);

/** Strip a phone number to digits for wa.me (Indian numbers: 10 digits -> 91 prefix). */
export function cleanPhone(value = '') {
  let digits = String(value).replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1); // 09876543210
  if (digits.length === 13 && digits.startsWith('091')) digits = digits.slice(1);
  if (digits.length === 10) return `91${digits}`;
  if (digits.length >= 11 && digits.startsWith('91')) return digits;
  if (digits.length >= 11) return digits;
  return '';
}

/** wa.me link with a prefilled message. Phone is optional (wa.me/?text=… opens app picker). */
export function waLink(text, phone) {
  const clean = cleanPhone(phone);
  const base = clean ? `https://wa.me/${clean}` : 'https://wa.me';
  const q = new URLSearchParams({ text: String(text || '') });
  return `${base}?${q.toString()}`;
}

/** Signed amount for an event: credit +, payment −, writeoff −. */
function signedAmount(event) {
  const n = Math.abs(Number(event?.data?.amount) || 0);
  if (event?.type === 'credit') return n;
  if (event?.type === 'payment' || event?.type === 'writeoff') return -n;
  return 0;
}

/**
 * Reduce a raw event log to each money event's current effective form.
 * Corrections patch amount/type/customer; undos void the target. This mirrors the
 * ledger replay so a statement can never show a superseded or voided entry.
 */
export function effectiveMoneyEvents(events = []) {
  const ordered = [...events].sort((a, b) => ((a.seq ?? 0) - (b.seq ?? 0)) || ((a.at || 0) - (b.at || 0)));
  const byId = new Map();
  const voided = new Set();
  for (const event of ordered) {
    if (MONEY.has(event.type)) {
      byId.set(event.id, { ...event, data: { ...event.data } });
    } else if (event.type === 'correction') {
      const current = byId.get(event.data?.targetId);
      const patch = event.data?.patch || {};
      if (!current) continue;
      if (patch.amount !== undefined) current.data.amount = patch.amount;
      if (patch.type !== undefined && MONEY.has(patch.type)) current.type = patch.type;
      if (patch.customerId !== undefined) current.data.customerId = patch.customerId;
    } else if (event.type === 'undo') {
      if (event.data?.targetId) voided.add(event.data.targetId);
    }
  }
  return [...byId.values()].filter((event) => !voided.has(event.id));
}

/**
 * Build the statement for one customer.
 * @param {object} opts { customer, events (newest-first or any order), shop }
 * - events: raw sealed events (may include corrections/undos); only the customer's
 *   currently effective money events count.
 * - Returns { rows: [{ event, signed, balance }] (oldest first), opening (0),
 *   close, given, paid, writtenOff, count }.
 */
export function buildStatement({ customer, events = [], shop = '' } = {}) {
  const customerId = customer?.id;
  const money = effectiveMoneyEvents(events || [])
    .filter((e) => !customerId || e.data?.customerId === customerId)
    .sort((a, b) => (a.at || 0) - (b.at || 0));
  let balance = 0;
  let given = 0;
  let paid = 0;
  let writtenOff = 0;
  const rows = money.map((event) => {
    const signed = signedAmount(event);
    balance += signed;
    if (event.type === 'credit') given += signed;
    else if (event.type === 'payment') paid += Math.abs(signed);
    else if (event.type === 'writeoff') writtenOff += Math.abs(signed);
    return { event, signed, balance: Math.round(balance) };
  });
  return {
    rows,
    given: Math.round(given),
    paid: Math.round(paid),
    writtenOff: Math.round(writtenOff),
    close: Math.round(balance),
    count: rows.length,
    customer: customer ? { id: customer.id, name: customer.name || '' } : null,
    shop: shop || ''
  };
}

/** Human-readable statement text used for the WhatsApp message. */
export function statementText({ statement, name, lang, t }) {
  const shop = statement.shop || '';
  const customerName = name || statement.customer?.name || '';
  const lines = statement.rows.map(({ event, signed, balance }) => {
    const label = event.type === 'credit' ? '+' : '−';
    const amt = Math.abs(signed);
    const date = new Date(event.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
    return `${date}  ${label}₹${amt.toLocaleString('en-IN')}  → ₹${balance.toLocaleString('en-IN')}`;
  });
  const total = statement.close;
  const head = `${shop ? `${shop} — ` : ''}${customerName} ka khata`;
  const body = lines.length ? lines.join('\n') : '(no entries)';
  return `${head}\n${body}\nBaaki: ₹${total.toLocaleString('en-IN')}`;
}
