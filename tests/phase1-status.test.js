// Phase 1 exit checker: criteria are measured from artifacts, keys by name only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { collectStatus, formatStatus } from '../scripts/phase1-status.mjs';

function fixture({ interviews = 0, annotated = 0, knVerified = 0, gnani = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'ks-phase1-'));
  mkdirSync(join(root, 'interviews'), { recursive: true });
  mkdirSync(join(root, 'testset', 'recordings'), { recursive: true });
  mkdirSync(join(root, 'docs'), { recursive: true });
  for (const f of ['01-spec.md', '02-test-set.md', '03-feature-tiers.md', '04-privacy-consent.md', '05-risks.md', '06-keys-and-access.md', 'board.md']) {
    writeFileSync(join(root, 'docs', f), '# x\n');
  }
  writeFileSync(join(root, 'testset', 'validate.mjs'), '');
  for (let i = 0; i < interviews; i += 1) writeFileSync(join(root, 'interviews', `shop-${i}.md`), '# notes\n');
  writeFileSync(join(root, 'interviews', '_template.md'), '# template\n');
  const rows = [];
  for (let i = 0; i < 60; i += 1) {
    const lang = i < 20 ? 'kn' : 'en';
    const done = i < annotated;
    rows.push([`id${i}`, lang, 'quiet', 'S1', 'P01', 'add', '', 'udhaar', 'Ramesh', '340', '', `recordings/id${i}.wav`, done ? 'done' : 'todo', '', done ? 'hi' : '', done ? 'udhaar' : '', '', '', '', '', done && lang === 'kn' && i < knVerified ? 'native-speaker' : ''].join(','));
    if (done) writeFileSync(join(root, 'testset', 'recordings', `id${i}.wav`), '');
  }
  writeFileSync(join(root, 'testset', 'manifest.csv'),
    'id,lang,noise,speaker,prompt_id,flow,spec,expected_intent,expected_customer,expected_amount,expected_note,file,status,asr_engine,asr_text,correct_intent,correct_customer,correct_amount,notes,captured_on,verified_by\n' + rows.join('\n') + '\n');
  if (gnani) {
    mkdirSync(join(root, '.local', 'chotu'), { recursive: true });
    writeFileSync(join(root, '.local', 'chotu', '.env'), 'GNANI_API_KEY=secret-value\nGROQ_API_KEY=\n');
  }
  return root;
}

test('phase1 status: empty fixture reports unmet human criteria without leaking keys', () => {
  const status = collectStatus(fixture({ gnani: true }), {});
  const byId = Object.fromEntries(status.criteria.map((c) => [c.id, c]));
  assert.equal(byId['spec-artifacts'].done, true);
  assert.equal(byId.interviews.done, false);
  assert.equal(byId.recordings.done, false);
  assert.equal(byId['native-kn'].done, false);
  assert.equal(status.passed, false);
  assert.match(formatStatus(status), /GNANI_API_KEY=set/);
  assert.doesNotMatch(formatStatus(status), /secret-value/);
});

test('phase1 status: complete fixture passes all criteria', () => {
  const root = fixture({ interviews: 4, annotated: 60, knVerified: 20, gnani: true });
  const status = collectStatus(root, { GROQ_API_KEY: 'x' });
  assert.equal(status.passed, true, formatStatus(status));
});
