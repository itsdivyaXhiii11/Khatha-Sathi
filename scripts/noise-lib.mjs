// Pure scoring helpers for the voice noise round. Kept separate so tests can run without
// recordings, a network, or a speech engine.

export function normalizeWords(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

/** Word error rate: substitutions + insertions + deletions, divided by reference length. */
export function wordErrorRate(reference, hypothesis) {
  const ref = normalizeWords(reference);
  const hyp = normalizeWords(hypothesis);
  if (!ref.length) return { rate: hyp.length ? 1 : 0, errors: hyp.length, referenceWords: 0, hypothesisWords: hyp.length };
  const dp = Array.from({ length: ref.length + 1 }, () => Array(hyp.length + 1).fill(0));
  for (let i = 0; i <= ref.length; i++) dp[i][0] = i;
  for (let j = 0; j <= hyp.length; j++) dp[0][j] = j;
  for (let i = 1; i <= ref.length; i++) {
    for (let j = 1; j <= hyp.length; j++) {
      const cost = ref[i - 1] === hyp[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  const errors = dp[ref.length][hyp.length];
  return { rate: errors / ref.length, errors, referenceWords: ref.length, hypothesisWords: hyp.length };
}

export function normalizeName(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\bji\b/g, '')
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function customerMatches(result, expected) {
  if (!expected) return !result?.customer?.name || Boolean(result?.customer?.candidates?.length);
  const names = [result?.customer?.name, ...(result?.customer?.candidates || []).map((c) => c.name)]
    .filter(Boolean)
    .map(normalizeName);
  return names.includes(normalizeName(expected));
}

/**
 * Did the parser arrive at an entry a shopkeeper could accept?
 * - balance: balance intent, and the named customer when one was expected
 * - correct/negative: must ask or refuse, never silently save
 * - add/payment: intent, type, customer and amount must all match
 */
export function entryCorrect(parsed, row) {
  if (!parsed) return false;
  const customer = row.expected_customer || row.expect?.customer || '';
  const amount = Number(row.expected_amount ?? row.expect?.amount);

  if (row.flow === 'balance') {
    if (parsed.intent !== 'balance') return false;
    if (!customer) return !parsed.customer?.name;
    return customerMatches(parsed, customer);
  }

  if (row.flow === 'correct' || row.flow === 'negative') {
    return parsed.action !== 'confirm';
  }

  const expectedIntent = String(row.expected_intent || row.expect?.intent || '').toLowerCase();
  if (expectedIntent === 'udhaar') {
    if (parsed.intent !== 'add' || parsed.type !== 'credit') return false;
  } else if (expectedIntent === 'payment') {
    if (parsed.intent !== 'repay' || parsed.type !== 'payment') return false;
  } else if (expectedIntent === 'balance') {
    if (parsed.intent !== 'balance') return false;
  } else {
    return parsed.action !== 'confirm';
  }

  if (!customerMatches(parsed, customer)) return false;
  if (Number.isFinite(amount) && amount > 0) return Number(parsed.amount) === amount;
  return true;
}

/** Aggregate rows into language × noise cells. */
export function summarize(rows) {
  const cells = new Map();
  for (const row of rows) {
    const key = `${row.lang || '?'} × ${row.noise || '?'}`;
    if (!cells.has(key)) cells.set(key, { lang: row.lang, noise: row.noise, n: 0, scored: 0, hit: 0, werSum: 0, werN: 0 });
    const cell = cells.get(key);
    cell.n += 1;
    if (row.scored) {
      cell.scored += 1;
      if (row.entryCorrect) cell.hit += 1;
      if (Number.isFinite(row.wer)) {
        cell.werSum += row.wer;
        cell.werN += 1;
      }
    }
  }
  return [...cells.values()].map((cell) => ({
    ...cell,
    wer: cell.werN ? cell.werSum / cell.werN : null,
    entryCorrectRate: cell.scored ? cell.hit / cell.scored : null
  })).sort((a, b) => `${a.lang}${a.noise}`.localeCompare(`${b.lang}${b.noise}`));
}

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n') { row.push(field.replace(/\r$/, '')); rows.push(row); row = []; field = ''; }
    else field += ch;
  }
  if (field || row.length) { row.push(field.replace(/\r$/, '')); rows.push(row); }
  const [header, ...body] = rows.filter((r) => r.some((v) => v !== ''));
  return body.map((values) => Object.fromEntries(header.map((key, i) => [key, values[i] ?? ''])));
}
