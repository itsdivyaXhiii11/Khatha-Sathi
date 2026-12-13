// Sales export: localized CSV and a real .xlsx workbook from ledger events.
// Headers and event-type labels follow the app language (en/hi/kn), so the
// file a shopkeeper downloads reads in their language — not just the UI.
// Amounts are signed (credit positive, payment/write-off negative), numbers
// stay numbers in xlsx so Excel can SUM them.

import { t } from './i18n.js';
import { buildXlsx } from './xlsx.js';

const TYPE_KEYS = {
  credit: 'home.entryCredit',
  payment: 'home.entryPayment',
  writeoff: 'home.entryWriteoff',
  correction: 'audit.correction',
  undo: 'common.undo',
  dispute: 'export.typeDispute',
  resolve: 'export.typeResolve',
  promise: 'export.typePromise',
  message: 'export.typeMessage'
};

export function salesHeaders(lang) {
  return [
    t(lang, 'export.seq'),
    t(lang, 'statement.date'),
    t(lang, 'statement.type'),
    t(lang, 'export.customer'),
    t(lang, 'export.amountSigned'),
    t(lang, 'export.note'),
    t(lang, 'export.source'),
    t(lang, 'export.actor'),
    t(lang, 'export.hash'),
    t(lang, 'export.prev')
  ];
}

function nameMap(customers) {
  if (customers instanceof Map) return customers;
  const map = new Map();
  for (const c of customers || []) if (c && c.id) map.set(c.id, c.name || c.id);
  return map;
}

function signedAmount(event) {
  const data = event.data || {};
  if (event.type === 'credit') return Number(data.amount) || 0;
  if (event.type === 'payment' || event.type === 'writeoff') return -(Number(data.amount) || 0);
  if (event.type === 'correction') return Number(data.patch?.amount) || 0;
  return Number(data.amount) || 0;
}

/** Rows (header first) ready for either CSV or xlsx. */
export function buildSalesRows(events = [], customers = [], lang = 'en') {
  const names = nameMap(customers);
  const rows = [salesHeaders(lang)];
  for (const e of events) {
    const typeKey = TYPE_KEYS[e.type];
    const customerId = e.data?.customerId || e.data?.patch?.customerId || '';
    rows.push([
      e.seq ?? '',
      e.at ? new Date(e.at).toISOString() : '',
      typeKey ? t(lang, typeKey) : String(e.type || ''),
      names.get(customerId) || customerId || '',
      signedAmount(e) || '',
      e.data?.reason || e.data?.note || '',
      e.data?.source || '',
      e.actor || '',
      e.hash || '',
      e.prev || ''
    ]);
  }
  return rows;
}

const csvEscape = (v) => {
  let text = String(v ?? '');
  // Same formula-injection guard as the ledger CSV: prefix leading =,+,-,@ as text.
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
};

export function buildSalesCsv(events, customers, lang) {
  return buildSalesRows(events, customers, lang).map((r) => r.map(csvEscape).join(',')).join('\n');
}

export function buildSalesXlsx(events, customers, lang) {
  return buildXlsx(buildSalesRows(events, customers, lang), t(lang, 'export.sheetName'));
}
