// Preview-only dummy data for screens whose real logic is not built yet
// (tax calculation, warehouse/stock, sign-in). This file is the ONLY place
// preview data lives. It is never imported by the ledger, store or parsers,
// and nothing here is ever written into the real khata.

export const TAX_ROWS = [
  { label: 'Total sales (sample month)', amount: 184500 },
  { label: 'GST collected @ 5% (sample)', amount: 9225 },
  { label: 'GST collected @ 12% (sample)', amount: 13200 },
  { label: 'Purchases with GST input (sample)', amount: 121000 },
  { label: 'Estimated net GST payable (sample)', amount: 8750 }
];

export const STOCK_ROWS = [
  { item: 'Atta (25kg bag)', warehouse: 'Godown A', qty: 14, unit: 'bags', value: 16800 },
  { item: 'Chawal (basmati, 5kg)', warehouse: 'Godown A', qty: 40, unit: 'packs', value: 26000 },
  { item: 'Tel (refined, 1L)', warehouse: 'Counter shelf', qty: 58, unit: 'bottles', value: 9280 },
  { item: 'Sugar (1kg)', warehouse: 'Godown B', qty: 120, unit: 'packs', value: 5520 },
  { item: 'Soap (bath, each)', warehouse: 'Counter shelf', qty: 210, unit: 'pcs', value: 6300 }
];

export const SIGNIN_SAMPLE_USER = {
  name: 'Sample Shopkeeper',
  shop: 'Sample Kirana Store',
  phone: '+91 98XXX XXXXX'
};

/** Excel-friendly CSV (opens in Excel/Sheets) built from the dummy tax rows. */
export function taxCsv(rows = TAX_ROWS) {
  const esc = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  return [['Item', 'Amount (₹)'], ...rows.map((r) => [r.label, r.amount])].map((cols) => cols.map(esc).join(',')).join('\n');
}
