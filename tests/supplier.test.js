// Phase 10 — reverse khata: supplier voice parsing + lookup.
import test from 'node:test';
import assert from 'node:assert/strict';

import { findSupplierByName, parseSupplierCommand } from '../src/app/lib/supplier.js';

const SUPPLIERS = [
  { id: 's1', name: 'Stock Brothers' },
  { id: 's2', name: 'Gupta Traders', aliases: ['Gupta'] }
];

test('supplier: purchase direction from liye', () => {
  const row = parseSupplierCommand('Stock Brothers se 1200 liye', SUPPLIERS);
  assert.ok(row);
  assert.equal(row.type, 'purchase');
  assert.equal(row.amount, 1200);
  assert.equal(row.supplierId, 's1');
});

test('supplier: payment direction from diye', () => {
  const row = parseSupplierCommand('Gupta Traders ko 500 diye', SUPPLIERS);
  assert.ok(row);
  assert.equal(row.type, 'payment');
  assert.equal(row.amount, 500);
  assert.equal(row.supplierId, 's2');
});

test('supplier: alias matching', () => {
  const row = parseSupplierCommand('Gupta ko 300 diye', SUPPLIERS);
  assert.ok(row);
  assert.equal(row.supplierId, 's2');
});

test('supplier: Indian-format amount', () => {
  const row = parseSupplierCommand('Stock Brothers se 1,200 liye', SUPPLIERS);
  assert.ok(row);
  assert.equal(row.amount, 1200);
});

test('supplier: no amount -> null', () => {
  assert.equal(parseSupplierCommand('Stock Brothers liye', SUPPLIERS), null);
});

test('supplier: customer phrases are not hijacked (no marker, no supplier match)', () => {
  assert.equal(parseSupplierCommand('Anil ka 200 rupai udhaar', SUPPLIERS), null);
  assert.equal(parseSupplierCommand('Anil ka 200 rupai udhaar', []), null);
  assert.equal(parseSupplierCommand('Ramesh ka teen sau chalis udhaar', SUPPLIERS), null);
});

test('supplier: known supplier without a direction word stays ambiguous -> null', () => {
  assert.equal(parseSupplierCommand('Stock Brothers 1200', SUPPLIERS), null);
});

test('supplier: explicit marker parses even when the supplier is unknown', () => {
  const row = parseSupplierCommand('supplier Stock se 1200 liye', SUPPLIERS);
  assert.ok(row);
  assert.equal(row.supplierId, null);
  assert.equal(row.name, 'Stock');
  assert.equal(row.type, 'purchase');
  assert.equal(row.amount, 1200);
});

test('supplier: findSupplierByName exact and alias', () => {
  assert.equal(findSupplierByName('Stock Brothers', SUPPLIERS)?.id, 's1');
  assert.equal(findSupplierByName('gupta', SUPPLIERS)?.id, 's2');
  assert.equal(findSupplierByName('nope', SUPPLIERS), null);
});
