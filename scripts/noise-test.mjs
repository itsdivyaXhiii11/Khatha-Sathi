#!/usr/bin/env node
// Noise round 1 scorer. It reads testset/manifest.csv, parses each transcript, and reports
// word error rate (ASR text vs. the prompt reference) plus entry-correct rate across
// language × noise cells.
//
//   npm run noise:test              score rows that have asr_text
//   npm run noise:test -- --text-baseline
//   npm run noise:test -- --text-baseline --out testset/results/baseline.json
//
// If no row has ASR text yet, the script records an explicit *text-only* baseline instead of
// pretending a microphone was used. The noise grid stays `pending` until recordings exist.

import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { parseEntry } from '../src/nlu/parse.js';
import { DEMO_CUSTOMERS } from '../src/ledger/seed.js';
import { wordErrorRate, entryCorrect, summarize, parseCsv } from './noise-lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const forcedText = args.includes('--text-baseline');
const outIndex = args.indexOf('--out');
const outPath = outIndex >= 0 ? args[outIndex + 1] : null;

const manifest = parseCsv(await readFile(resolve(ROOT, 'testset/manifest.csv'), 'utf8'));
const prompts = JSON.parse(await readFile(resolve(ROOT, 'testset/prompts.json'), 'utf8')).prompts;
const promptById = new Map(prompts.map((p) => [p.id, p]));
const customers = DEMO_CUSTOMERS.filter((c) => c.name !== 'Rakesh');

const hasAsr = manifest.some((row) => String(row.asr_text || '').trim());
const mode = forcedText || !hasAsr ? 'text-baseline' : 'asr';

const scoredRows = [];
for (const row of manifest) {
  const prompt = promptById.get(row.prompt_id);
  const reference = prompt?.text?.[row.lang] || '';
  const asrText = String(row.asr_text || '').trim();
  const annotText = String(row.correct_amount || row.correct_customer || row.correct_intent || '').trim();
  const useText = mode === 'text-baseline';
  const hypothesis = useText ? reference : asrText;
  const scored = Boolean(hypothesis) && (useText || Boolean(asrText));

  let parsed = null;
  let wer = null;
  if (scored) {
    parsed = await parseEntry(hypothesis, { customers, now: Date.UTC(2026, 11, 12, 4, 30, 0) });
    wer = useText ? 0 : wordErrorRate(reference, hypothesis).rate;
  }

  const annotated = {
    ...row,
    expected_customer: String(row.correct_customer || row.expected_customer || prompt?.expect?.customer || '').trim(),
    expected_amount: String(row.correct_amount || row.expected_amount || prompt?.expect?.amount || '').trim(),
    expected_intent: String(row.correct_intent || row.expected_intent || prompt?.expect?.intent || '').trim(),
    flow: row.flow || prompt?.flow || ''
  };

  scoredRows.push({
    id: row.id,
    lang: row.lang,
    noise: row.noise,
    promptId: row.prompt_id,
    speaker: row.speaker,
    status: row.status,
    source: useText ? 'prompt-text' : 'asr_text',
    reference,
    hypothesis,
    wer,
    scored,
    entryCorrect: scored ? entryCorrect(parsed, annotated) : null,
    parsed: parsed ? {
      intent: parsed.intent,
      type: parsed.type,
      action: parsed.action,
      customer: parsed.customer?.name || null,
      amount: parsed.amount,
      confidence: parsed.confidence,
      asks: parsed.asks?.map((a) => a.code) || []
    } : null,
    humanAnnotation: annotText || null
  });
}

const summary = summarize(scoredRows);
const overallScored = scoredRows.filter((r) => r.scored);
const overall = {
  n: scoredRows.length,
  scored: overallScored.length,
  entryCorrect: overallScored.filter((r) => r.entryCorrect).length,
  entryCorrectRate: overallScored.length ? overallScored.filter((r) => r.entryCorrect).length / overallScored.length : null,
  wer: overallScored.length ? overallScored.reduce((sum, r) => sum + (r.wer || 0), 0) / overallScored.length : null
};

const date = new Date().toISOString().slice(0, 10);
const destination = resolve(ROOT, outPath || `testset/results/voice-noise-${mode}-${date}.json`);
const result = {
  version: 1,
  generatedAt: new Date().toISOString(),
  mode,
  note: mode === 'text-baseline'
    ? 'No ASR transcripts are present. Word error rate is 0 by construction because the prompt text is used as the hypothesis. This records the parser baseline only; the language × noise ASR grid is pending recordings.'
    : 'Scored from manifest asr_text. WER compares ASR output with the prompt reference text; entry-correct compares the parsed draft with expected/correct_* fields.',
  evidence: {
    recordingsPresent: hasAsr,
    manifestRows: manifest.length,
    scoredRows: overall.scored,
    requirement: 'Record each row, fill asr_text, then rerun npm run noise:test.'
  },
  overall,
  byCell: summary,
  rows: scoredRows
};

await mkdir(dirname(destination), { recursive: true });
await writeFile(destination, `${JSON.stringify(result, null, 2)}\n`, 'utf8');

console.log(`Noise round 1 — ${mode}`);
console.log(`  rows ${overall.n}, scored ${overall.scored}, entry-correct ${overall.entryCorrectRate == null ? '—' : `${(overall.entryCorrectRate * 100).toFixed(1)}%`}, WER ${overall.wer == null ? '—' : `${(overall.wer * 100).toFixed(1)}%`}`);
for (const cell of summary) {
  console.log(`  ${cell.lang} × ${cell.noise}: ${cell.scored}/${cell.n} scored, entry-correct ${cell.entryCorrectRate == null ? '—' : `${(cell.entryCorrectRate * 100).toFixed(0)}%`}, WER ${cell.wer == null ? '—' : `${(cell.wer * 100).toFixed(0)}%`}`);
}
console.log(`Wrote ${destination}`);
if (mode === 'text-baseline') {
  console.log('This is a parser-only baseline, not an audio/ASR baseline. Fill asr_text to score the noise beds.');
}
