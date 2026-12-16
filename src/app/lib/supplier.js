// Reverse khata voice parsing: pure, testable. Maps "supplier X se Y liye" (purchase)
// and "supplier X ko Y diye" (payment) into a draft. No DOM, no ledger.

const norm = (v) => String(v || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
const normName = (v) => norm(v).replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();

export function findSupplierByName(name, suppliers = []) {
  const q = normName(name);
  if (!q) return null;
  return (suppliers || []).find((s) =>
    normName(s.name) === q || (s.aliases || []).some((a) => normName(a) === q)
  ) || null;
}

const PURCHASE_RE = /\b(liye|layi|liye|le|hun|lia|li|layi|खरीद|ಖರೀದ|ನಂತೆ|ಖರೀದಿಸಿ)\b/i;
const PAY_RE = /\b(diye|diye|did|दिए|ಕೊಟ್ಟರು|ಹಿಂದಿರುಗಿಸಿದರು|paid|payment|ಪಾವತಿ|ಜಮಾ)\b/i;
// A supplier command must say so, or name a known supplier with a direction
// word. Without this gate, ordinary customer phrases ("Anil ka 200 rupai
// udhaar") were misread as unknown-supplier commands and blocked the entry.
const SUPPLIER_MARKER_RE = /\b(supplier|vendor|आपूर्तिकर्ता|ठेकेदार|ಪೂರೈಕೆದಾರ)\b/i;

/** Strip a trailing type word, return the core. */
function splitType(text) {
  const t = String(text || '').toLowerCase();
  if (PURCHASE_RE.test(t)) return { core: text.replace(PURCHASE_RE, ' '), type: 'purchase' };
  if (PAY_RE.test(t)) return { core: text.replace(PAY_RE, ' '), type: 'payment' };
  return { core: text, type: null };
}

/**
 * Parse a supplier voice command.
 * @returns {{supplierId: string|null, type: string, amount: number, name: string} | null}
 */
export function parseSupplierCommand(text, suppliers = []) {
  const raw = String(text || '').trim();
  if (!raw) return null;

  const numMatch = raw.match(/(\d[\d,\. ]*\d|\d)/);
  if (!numMatch) return null;
  const amount = Number(numMatch[1].replace(/[^\d]/g, ''));
  if (!Number.isInteger(amount) || amount <= 0 || amount > 10_000_000) return null;

  const { core, type } = splitType(raw);
  // Name is the remainder minus amount and connectors.
  const withoutAmount = core.replace(numMatch[0], ' ');
  const tokens = withoutAmount
    .split(/[\s:=,;·|]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((s) => !/^[\d.,₹$]+$/.test(s))
    .filter((s) => !/^(se|ko|se|क|க்கு|से|को|to|and|aur|aur|سے)$/i.test(s));

  const name = tokens.join(' ').replace(/^(supplier|supplier|vendor|ठेकीदार|försäljning|ಮಾಲೀಕ)\s*/i, '').trim();
  if (!name) return null;

  const supplier = findSupplierByName(name, suppliers);
  // If no name matches exactly, try the longest supplier whose name is contained in the text.
  let resolved = supplier;
  if (!resolved) {
    const low = normName(raw);
    resolved = (suppliers || []).find((s) => {
      const n = normName(s.name);
      return n.length >= 3 && low.includes(n);
    }) || null;
  }

  // Intent gate: explicit supplier marker, or a known supplier + direction word.
  if (!SUPPLIER_MARKER_RE.test(raw) && (!resolved || !type)) return null;

  return {
    supplierId: resolved ? resolved.id : null,
    type: type || 'purchase',
    amount,
    name: resolved?.name || name
  };
}
