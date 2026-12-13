import test from 'node:test';
import assert from 'node:assert/strict';
import { anonymize } from '../scripts/benchmark-lib.mjs';

test('names are replaced in all three scripts', () => {
  const names = ['Ramesh', 'ramesh', 'रमेश', 'ರಮೇಶ್'];
  for (const text of ['Ramesh ka 340 udhaar', 'रमेश का 340 उधार', 'ರಮೇಶನಿಗೆ 340 ಉಧಾರ', 'ರಮೇಶ್ 340']) {
    const r = anonymize(text, names);
    assert.ok(r.found && r.text.startsWith('CUSTOMER '), r.text);
  }
  assert.equal(anonymize('Suresh ka 50', names).found, false);
});
