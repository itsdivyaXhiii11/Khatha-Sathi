// Reports download: real .xlsx (not just CSV) + multilingual headers/types.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createLedger } from '../src/ledger/api.js';
import { buildSalesRows, buildSalesCsv, buildSalesXlsx } from '../src/app/lib/export.js';
import { crc32, buildXlsx } from '../src/app/lib/xlsx.js';

const T0 = Date.UTC(2026, 11, 12, 5, 0, 0);

function setup() {
  const ledger = createLedger({ now: () => T0 });
  const c = ledger.addCustomer({ name: 'Ramesh & Sons' }).customer;
  ledger.append('credit', { customerId: c.id, amount: 340, note: 'chai <biscuit>' }, { at: T0 });
  ledger.append('payment', { customerId: c.id, amount: 100, note: '=HYPERLINK("x")' }, { at: T0 + 1000 });
  return { events: ledger.getEvents(), customers: ledger.getCustomers() };
}

/** Parse a stored-entry zip written by lib/xlsx.js back into {name: text}. */
function unzipStored(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = {};
  let p = 0;
  while (p < bytes.length && view.getUint32(p, true) === 0x04034b50) {
    const method = view.getUint16(p + 8, true);
    const crc = view.getUint32(p + 14, true);
    const size = view.getUint32(p + 18, true);
    const nameLen = view.getUint16(p + 26, true);
    const extraLen = view.getUint16(p + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 30, p + 30 + nameLen));
    const data = bytes.subarray(p + 30 + nameLen + extraLen, p + 30 + nameLen + extraLen + size);
    assert.equal(method, 0, 'entries must be stored');
    assert.equal(crc32(data), crc, `crc mismatch for ${name}`);
    out[name] = new TextDecoder().decode(data);
    p += 30 + nameLen + extraLen + size;
  }
  return out;
}

test('xlsx bytes are a real zip workbook Excel can open', () => {
  const { events, customers } = setup();
  const bytes = buildSalesXlsx(events, customers, 'en');
  assert.equal(bytes[0], 0x50); // P
  assert.equal(bytes[1], 0x4b); // K
  const parts = unzipStored(bytes);
  assert.ok(parts['[Content_Types].xml'].includes('spreadsheetml.sheet.main'));
  assert.ok(parts['xl/workbook.xml'].includes('name="Sales"'));
  const sheet = parts['xl/worksheets/sheet1.xml'];
  assert.ok(sheet.includes('>Customer<'));
  assert.ok(sheet.includes('Ramesh &amp; Sons'), 'customer names are XML-escaped');
  assert.ok(sheet.includes('chai &lt;biscuit&gt;'));
  assert.ok(sheet.includes('<v>340</v>'), 'amounts are numeric cells');
  assert.ok(sheet.includes('<v>-100</v>'), 'payments are negative');
});

test('xlsx sheet name and headers follow the app language', () => {
  const { events, customers } = setup();
  const hi = unzipStored(buildSalesXlsx(events, customers, 'hi'));
  assert.ok(hi['xl/workbook.xml'].includes('name="बिक्री"'));
  assert.ok(hi['xl/worksheets/sheet1.xml'].includes('>ग्राहक<'));
  assert.ok(hi['xl/worksheets/sheet1.xml'].includes('>भुगतान<'), 'payment type localized');
  const kn = unzipStored(buildSalesXlsx(events, customers, 'kn'));
  assert.ok(kn['xl/worksheets/sheet1.xml'].includes('>ಗ್ರಾಹಕ<'));
  assert.ok(kn['xl/worksheets/sheet1.xml'].includes('>ಪಾವತಿ<'));
});

test('rows: localized types, signed amounts, customer resolved', () => {
  const { events, customers } = setup();
  const rows = buildSalesRows(events, customers, 'hi');
  assert.equal(rows[0][3], 'ग्राहक');
  assert.equal(rows[1][2], 'उधार');
  assert.equal(rows[1][4], 340);
  assert.equal(rows[2][2], 'भुगतान');
  assert.equal(rows[2][4], -100);
  assert.equal(rows[1][3], 'Ramesh & Sons');
});

test('csv uses the same localized headers and guards formulas', () => {
  const { events, customers } = setup();
  const csv = buildSalesCsv(events, customers, 'kn');
  const [head] = csv.split('\n');
  assert.ok(head.includes('ಗ್ರಾಹಕ'));
  assert.ok(csv.includes(`"'=HYPERLINK`), 'leading = is neutralized as text');
  assert.ok(csv.includes('""x""'), 'quotes escaped');
});

test('empty ledger still produces a valid workbook with only headers', () => {
  const parts = unzipStored(buildXlsx(buildSalesRows([], [], 'en'), 'Sales'));
  assert.ok(parts['xl/worksheets/sheet1.xml'].includes('>Seq<'));
});
