// Phase 0 secret gate: scan tracked files (and dist/ when present) without ever
// printing matched secret values. Reports only file, line, and pattern label.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';

const SKIP_EXT = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.woff', '.woff2', '.ttf',
  '.mp3', '.wav', '.m4a', '.zip', '.gz', '.pdf'
]);
const SKIP_FILES = new Set(['package-lock.json']);

const PATTERNS = [
  { label: 'groq-like key', regex: /\bgsk_[A-Za-z0-9_-]{10,}\b/g },
  { label: 'gnani-like key', regex: /\bvach_[A-Za-z0-9_-]{10,}\b/g },
  { label: 'browser-shipped secret env name', regex: /\bVITE_[A-Z0-9_]*API_KEY\b/g },
  {
    label: 'assigned server API key',
    regex: /\b(?:GROQ_API_KEY|GNANI_API_KEY)\s*=\s*([^\s'"#]+)/g,
    group: 1,
    allow: (value) => !value || value === 'your_key_here' || value === '...' || value.length < 8
  }
];

function trackedFiles() {
  try {
    const out = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' });
    return out.split('\0').filter(Boolean);
  } catch {
    return [];
  }
}

function distFiles() {
  if (!existsSync('dist')) return [];
  const found = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else found.push(path);
    }
  };
  walk('dist');
  return found;
}

function scanFile(path, findings) {
  if (SKIP_FILES.has(path.split('/').pop())) return;
  if (SKIP_EXT.has(extname(path).toLowerCase())) return;
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return;
  }
  if (text.includes('\0')) return;
  const lines = text.split('\n');
  for (const pattern of PATTERNS) {
    lines.forEach((line, index) => {
      pattern.regex.lastIndex = 0;
      let match;
      while ((match = pattern.regex.exec(line))) {
        const value = pattern.group ? match[pattern.group] : match[0];
        if (pattern.allow?.(value)) continue;
        findings.push(`${path}:${index + 1} ${pattern.label}`);
      }
    });
  }
}

const files = [...trackedFiles(), ...distFiles()];
const findings = [];
for (const file of files) scanFile(file, findings);

if (findings.length) {
  console.error('Secret scan failed:');
  for (const finding of [...new Set(findings)]) console.error(`- ${finding}`);
  process.exit(1);
}

console.log(`Secret scan passed (${files.length} files checked; values are never printed).`);
