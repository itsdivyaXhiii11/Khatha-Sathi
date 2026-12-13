// Replace a customer's name, including Indic case endings (ರಮೇಶನಿಗೆ) and Latin suffixes.
export function anonymize(text, names, tag = 'CUSTOMER') {
  let out = String(text || '');
  let found = false;
  const stems = [...new Set(names.filter(Boolean).map((n) => String(n).replace(/\p{M}*\u0CCD$|\u094D$/u, '')))]
    .sort((a, b) => b.length - a.length);
  for (const stem of stems) {
    const safe = stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{M}])${safe}[\\p{L}\\p{M}]*`, 'giu'), () => { found = true; return tag; });
  }
  return { text: out, found };
}

export function toCsv(rows) {
  const keys = ['id', 'lang', 'noise', 'speaker', 'reference', 'asr_text', 'intent', 'amount', 'audio'];
  const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return [keys.join(','), ...rows.map((r) => keys.map((k) => cell(r[k])).join(','))].join('\n') + '\n';
}
