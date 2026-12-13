// Phase 1 exit-criteria status, measured from repo artifacts (never from memory).
//
//   npm run phase1:status            report only (exit 0)
//   npm run phase1:status -- --strict  exit 1 while any criterion is unmet
//
// Criteria (docs/board.md "Phase 1 exit checklist"):
//   1. 3-5 shop interviews logged in interviews/<slug>.md (names kept out of git)
//   2. 60 benchmark recordings present + annotated (asr_text filled, status done)
//   3. Vendor keys requested: presence by NAME only (env or .local/chotu/.env);
//      key values are never read into the report beyond "configured: yes/no"
//   4. Native Kannada review: kn manifest rows with verified_by filled
// Spec/board artifacts are checked for existence.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function readCsv(path) {
  if (!existsSync(path)) return [];
  const lines = readFileSync(path, 'utf8').split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return [];
  const head = lines[0].split(',');
  return lines.slice(1).map((line) => {
    const cells = [];
    let cur = '';
    let quoted = false;
    for (const ch of line) {
      if (ch === '"') quoted = !quoted;
      else if (ch === ',' && !quoted) { cells.push(cur); cur = ''; }
      else cur += ch;
    }
    cells.push(cur);
    return Object.fromEntries(head.map((h, i) => [h, cells[i] || '']));
  });
}

function keyConfiguredInFile(path, name) {
  if (!existsSync(path)) return false;
  const text = readFileSync(path, 'utf8');
  const match = text.match(new RegExp(`^${name}=(.*)$`, 'm'));
  return Boolean(match && match[1].trim());
}

export function collectStatus(root = ROOT, env = process.env) {
  const interviewFiles = existsSync(join(root, 'interviews'))
    ? readdirSync(join(root, 'interviews')).filter((f) => f.endsWith('.md') && f !== 'README.md' && !f.startsWith('_'))
    : [];
  const manifest = readCsv(join(root, 'testset', 'manifest.csv'));
  const recordingsDir = join(root, 'testset', 'recordings');
  const recordingFiles = existsSync(recordingsDir)
    ? readdirSync(recordingsDir).filter((f) => /\.(wav|mp3|m4a|webm)$/i.test(f))
    : [];
  const annotated = manifest.filter((r) => r.asr_text && r.correct_intent).length;
  const knRows = manifest.filter((r) => r.lang === 'kn');
  const knVerified = knRows.filter((r) => r.verified_by).length;

  const keyDefs = [
    ['GNANI_API_KEY', 'Gnani STT/TTS'],
    ['GROQ_API_KEY', 'Groq (Chotu LLM)'],
    ['LLM_API_KEY', 'Relay LLM provider'],
    ['LLM_MODEL', 'Relay LLM model']
  ];
  const envArg = env || {};
  const keys = keyDefs.map(([name, label]) => ({
    name,
    label,
    configured: Boolean(String(envArg[name] || '').trim())
      || keyConfiguredInFile(join(root, '.local', 'chotu', '.env'), name)
      || keyConfiguredInFile(join(root, '.env.local'), name)
  }));

  const specArtifacts = [
    'docs/01-spec.md', 'docs/02-test-set.md', 'docs/03-feature-tiers.md',
    'docs/04-privacy-consent.md', 'docs/05-risks.md', 'docs/06-keys-and-access.md',
    'docs/board.md', 'testset/manifest.csv', 'testset/validate.mjs'
  ].map((rel) => ({ rel, present: existsSync(join(root, rel)) }));

  const criteria = [
    {
      id: 'spec-artifacts',
      label: 'Spec, tiers, test-set protocol, privacy, risks, keys, board',
      done: specArtifacts.every((a) => a.present),
      detail: specArtifacts.filter((a) => !a.present).map((a) => `missing ${a.rel}`).join(', ') || 'all present'
    },
    {
      id: 'interviews',
      label: '3-5 kirana-owner interviews logged',
      done: interviewFiles.length >= 3,
      detail: `${interviewFiles.length} interview file(s): ${interviewFiles.join(', ') || 'none'}`
    },
    {
      id: 'recordings',
      label: '60 recordings present and annotated',
      done: manifest.length >= 60 && annotated >= 60 && recordingFiles.length >= 60,
      detail: `${recordingFiles.length} audio file(s), ${annotated}/${manifest.length} rows annotated`
    },
    {
      id: 'vendor-keys',
      label: 'Vendor keys/sandboxes requested (configured locally by name)',
      done: keys.filter((k) => k.name === 'GNANI_API_KEY' || k.name === 'GROQ_API_KEY').every((k) => k.configured),
      detail: keys.map((k) => `${k.name}=${k.configured ? 'set' : 'missing'}`).join(', ')
    },
    {
      id: 'native-kn',
      label: 'Native Kannada review of kn rows',
      done: knRows.length > 0 && knVerified >= knRows.length,
      detail: `${knVerified}/${knRows.length} kn rows verified_by`
    }
  ];

  return { criteria, passed: criteria.every((c) => c.done), manifestRows: manifest.length, keys };
}

export function formatStatus(status) {
  const lines = ['Phase 1 exit criteria:', ''];
  for (const c of status.criteria) {
    lines.push(`${c.done ? '[x]' : '[ ]'} ${c.label}`);
    lines.push(`    ${c.detail}`);
  }
  lines.push('');
  lines.push(status.passed ? 'Phase 1 exit criteria: MET' : 'Phase 1 exit criteria: NOT YET MET (items above need humans/fieldwork)');
  return lines.join('\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const status = collectStatus();
  console.log(formatStatus(status));
  if (process.argv.includes('--strict') && !status.passed) process.exit(1);
}
