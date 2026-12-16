// Voice-first management commands: exports, anonymize, statement/audit navigation.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createLedger } from '../src/ledger/api.js';
import {
  parseManagementVoiceCommand,
  SENSITIVE_VOICE_MANAGEMENT
} from '../src/app/lib/voiceManagement.js';

test('voice management: export backup and CSV intents', () => {
  assert.deepEqual(parseManagementVoiceCommand('backup export karo'), { kind: 'export_backup' });
  assert.deepEqual(parseManagementVoiceCommand('download backup'), { kind: 'export_backup' });
  assert.deepEqual(parseManagementVoiceCommand('export CSV download karo'), { kind: 'export_csv' });
  assert.equal(parseManagementVoiceCommand('Ramesh ka 100 udhaar'), null);
});

test('voice management: anonymize extracts the customer name and is sensitive', () => {
  assert.deepEqual(parseManagementVoiceCommand('anonymize Ramesh'), {
    kind: 'anonymize_customer',
    customerName: 'Ramesh'
  });
  assert.deepEqual(parseManagementVoiceCommand('delete customer Ramesh Kumar'), {
    kind: 'anonymize_customer',
    customerName: 'Ramesh Kumar'
  });
  assert.ok(SENSITIVE_VOICE_MANAGEMENT.includes('anonymize_customer'));
  assert.ok(SENSITIVE_VOICE_MANAGEMENT.includes('export_backup'));
  assert.ok(SENSITIVE_VOICE_MANAGEMENT.includes('export_csv'));
});

test('voice management: statement, audit and reports navigation', () => {
  assert.deepEqual(parseManagementVoiceCommand('Ramesh ka statement kholo'), {
    kind: 'open_statement',
    customerName: 'Ramesh'
  });
  assert.deepEqual(parseManagementVoiceCommand('open audit trail'), { kind: 'open_audit' });
  assert.deepEqual(parseManagementVoiceCommand('show reports'), { kind: 'open_reports' });
});

test('anonymizeCustomer removes identity but preserves balance and chain', () => {
  const ledger = createLedger();
  const { customer } = ledger.addCustomer({ name: 'Ramesh Kumar', phone: '9876543210', aliases: ['Ramu'] });
  ledger.append('credit', { customerId: customer.id, amount: 340 });

  const copy = ledger.anonymizeCustomer(customer.id);
  assert.match(copy.name, /^Anonymous customer /);
  assert.equal(copy.phone, null);
  assert.ok(!copy.aliases.some((a) => /ramu|ramesh/i.test(a)));
  assert.equal(ledger.getBalances()[0].balance, 340);
  assert.equal(ledger.verify().ok, true);

  const exported = ledger.exportJSON().customers.find((c) => c.id === customer.id);
  assert.equal(exported.phone, null);
  assert.ok(!JSON.stringify(exported).includes('9876543210'));
  assert.ok(!JSON.stringify(exported).includes('Ramesh Kumar'));

  assert.throws(() => ledger.anonymizeCustomer('c_missing'), /unknown customer/);
});
