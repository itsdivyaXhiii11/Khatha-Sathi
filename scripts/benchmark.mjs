#!/usr/bin/env node
// Phase 14.5 — `npm run benchmark`: score consented recordings and build testset/release/.
import { readFile, writeFile, mkdir, copyFile, rm, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { parseEntry } from '../src/nlu/parse.js';
import { DEMO_CUSTOMERS } from '../src/ledger/seed.js';
import { wordErrorRate, entryCorrect, summarize, parseCsv } from './noise-lib.mjs';
import { anonymize, toCsv } from './benchmark-lib.mjs';

const SET = resolve(dirname(fileURLToPath(import.meta.url)), '../testset');
const OUT = resolve(SET, 'release');
const read = (name) => readFile(resolve(SET, name), 'utf8');
const yes = (v) => String(v).trim().toLowerCase() === 'yes';

const manifest = parseCsv(await read('manifest.csv'));
const prompts = new Map(JSON.parse(await read('prompts.json')).prompts.map((p) => [p.id, p]));
const consent = new Map(parseCsv(await read('consent.csv')).map((r) => [r.speaker, r]));
const customers = DEMO_CUSTOMERS.filter((c) => c.name !== 'Rakesh');

const scored = [];
const release = [];
const review = [];
await rm(OUT, { recursive: true, force: true });
await mkdir(resolve(OUT, 'audio'), { recursive: true });

for (const row of manifest) {
  const ok = consent.get(row.speaker);
  const heard = String(row.asr_text || '').trim();
  if (!heard || !yes(ok?.transcripts)) continue;
  const prompt = prompts.get(row.prompt_id);
  const reference = prompt?.text?.[row.lang] || '';
  const expected = {
    ...row,
    expected_intent: row.correct_intent || row.expected_intent,
    expected_customer: row.correct_customer || row.expected_customer,
    expected_amount: row.correct_amount || row.expected_amount
  };
  const parsed = await parseEntry(heard, { customers, now: Date.UTC(2026, 11, 12, 4, 30) });
  scored.push({ ...row, scored: true, wer: wordErrorRate(reference, heard).rate, entryCorrect: entryCorrect(parsed, expected) });

  const person = DEMO_CUSTOMERS.find((c) => c.name === expected.expected_customer);
  const names = person ? [person.name, ...person.aliases] : [expected.expected_customer];
  const ref = anonymize(reference, names);
  const asr = anonymize(heard, names);
  // A misheard name would slip through, so hold the row back for a person to check.
  if (expected.expected_customer && (!ref.found || !asr.found)) { review.push(row.id); continue; }
  let audio = '';
  if (yes(ok.audio)) {
    const source = resolve(SET, row.file);
    if (await access(source).then(() => true, () => false)) {
      audio = `audio/${row.id}.wav`;
      await copyFile(source, resolve(OUT, audio));
    }
  }
  release.push({ id: row.id, lang: row.lang, noise: row.noise, speaker: row.speaker, reference: ref.text, asr_text: asr.text,
    intent: expected.expected_intent, amount: expected.expected_amount, audio });
}

const pct = (v) => (v == null ? '—' : `${(v * 100).toFixed(1)}%`);
const table = summarize(scored).map((c) => `| ${c.lang} | ${c.noise} | ${c.scored} | ${pct(c.wer)} | ${pct(c.entryCorrectRate)} |`);
await writeFile(resolve(OUT, 'data.csv'), toCsv(release));
await writeFile(resolve(OUT, 'SCORES.md'), [
  '# Khatha Sathi benchmark', '',
  `Scored: ${scored.length} of ${manifest.length} planned rows. Published: ${release.length}.`,
  'Scores are computed before names are replaced. Rows without a transcript or consent are excluded.', '',
  '| Language | Noise | n | Word error rate | Entry correct |', '|---|---|---|---|---|', ...table, ''
].join('\n'));
console.log(`Scored ${scored.length}, published ${release.length}.`);
if (review.length) console.log(`Held back, check the name by hand: ${review.join(', ')}`);
if (!scored.length) console.log('Nothing to score: fill asr_text in manifest.csv and set consent in consent.csv.');
