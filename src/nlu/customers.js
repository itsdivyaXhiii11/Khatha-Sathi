// Customer resolution. Speech returns many spellings of one name: "ramesh", "rammesh",
// "रमेश", "ರಮೇಶನಿಗೆ" (dative case). We match against names + aliases, then phonetically,
// and we ask when two customers are genuinely close.
//
//   resolveCustomer('Shanti ka do sau udhaar', customers)
//   -> { ambiguous: true, candidates: [Shanti 1.0, Shanta 0.9], ask: 'Kaunse Shanti?' }

import { parseAmount } from './numbers.js';

// Script case endings, then romanised Kannada dative ('Rameshge', 'Shantige').
// Latin suffixes are last so stripCaseSuffix picks them for Latin tokens; stripVariants
// only offers them when the stem stays >= 5 chars, so a new customer actually named
// e.g. "George" is never truncated to "Geor".
const CASE_SUFFIXES = ['ನಿಗೂ', 'ಳಿಗೆ', 'ನಿಗೆ', 'ಗೂ', 'ಗೆ', 'ಯದ', 'ನಿಗ', 'ಳಿಗ', 'ಯ', 'ನ', 'ಳ', 'ಗ', 'ದ', 'ige', 'ge'];
const POSTPOSITIONS = new Set([
  'ka', 'ki', 'ke', 'ne', 'ko', 'se', 'me', 'mein', 'kaa', 'kii', 'na', 'ni', 'nu',
  'का', 'की', 'के', 'ने', 'को', 'से', 'में', 'ना', 'को', 'ಅವರ', 'ಜೊತೆ'
].map(normalizeName));
const HONORIFICS = new Set(['ji', 'anna', 'akka', 'bhai', 'ben', 'seth', 'madam', 'sir', 'guru']);

const STOP = new Set([
  ...POSTPOSITIONS, ...HONORIFICS,
  'woh', 'wo', 'yeh', 'ye', 'yah', 'that', 'this', 'cheez', 'chiz', 'baat', 'वो', 'ये', 'चीज़', 'ಬಾತ್',
  'aaj', 'kal', 'parso', 'today', 'yesterday', 'tomorrow', 'abhi', 'ab', 'hai', 'hain', 'ho', 'hoga', 'tha', 'the', 'gaya', 'gayi', 'gaye', 'kiya', 'kiye', 'karo', 'kardo',
  'de', 'do', 'dedo', 'dena', 'diya', 'diye', 'dijiye', 'likh', 'likho', 'likhna', 'likha',
  'udhaar', 'udhar', 'udhari', 'credit', 'khata', 'khate', 'payment', 'pay', 'paid', 'jana', 'jama',
  'wapas', 'wapis', 'chukaye', 'chukaya', 'bhugtan', 'balance', 'bakaya', 'kitna', 'kitne', 'baaki',
  'baki', 'hisab', 'hisaab', 'total', 'batao', 'bata', 'dikhao', 'ruko', 'ruk', 'cancel', 'undo',
  'hata', 'hatao', 'galat', 'sahi', 'nahi', 'na', 'writeoff', 'write', 'off', 'maaf', 'muaf', 'chhod',
  'rupaye', 'rupees', 'rupee', 'rupay', 'rs', 'inr', 'for', 'and', 'the', 'to', 'of', 'a', 'an',
  'aur', 'और', 'के', 'लिए', 'वाला', 'वाली', 'kul', 'कुल',
  'ಉಧಾರ', 'ಉಧಾರ', 'ರೂಪಾಯಿ', 'ರೂಪಾಯಿಗೆ', 'ಕೊಟ್ಟರು', 'ಕೊಟ್ಟನು', 'ಕೊಟ್ಟಳು', 'ಕೊಟ್ಟಿದ್ದಾರೆ', 'ಕೊಟ್ಟಿದ್ದಾನೆ', 'ಎಷ್ಟು', 'ಬಾಕಿ', 'ಹಿಸಾಬ್', 'ಒಟ್ಟು', 'ಇದೆ',
  'ಹೇಳಿ', 'ಮತ್ತು', 'ಜಮಾ', 'ಚುಕ್ತಾ', 'ಮಾಡಿದರು', 'ಅವರು', 'ಪಾವತಿ', 'ಪಾವತಿಸಿದರು', 'ಪಾವತಿಸಿದ', 'ಕಟ್ಟಿದರು', 'ತೀರಿಸಿದರು',
  'ಹಿಂದಿರುಗಿಸಿದರು', 'ಹಿಂದಿರುಗಿಸಿದ', 'ಅಳಿಸಿ', 'ತಪ್ಪು', 'ಆ', 'ವಿಷಯ',
  'paavathi', 'pavathi', 'paavathisidaru', 'kattidaru', 'theerisidaru', 'kottaru',
  'ಬರೆಯಿರಿ', 'ಸಾಲ', 'ಮನ್ನಿಸಿ', 'ರದ್ದು',
  'ಅಲ್ಲ', 'ಇಲ್ಲ', 'ಅಲ್ಲಾ', 'ಇಲ್ಲಾ', 'ಬೇಡ', 'alla', 'illa', 'illaa', 'beda',
  // Devanagari / Hinglish transaction words. Without these, a Hindi transcript
  // like "मोमो ने 200 रुपये उधार लिए" guessed "रुपये" as the customer name.
  'रुपये', 'रुपया', 'रुपए', 'रुपय', 'रुपएं', 'उधार', 'उधर', 'उधारी', 'उधारि',
  'दिए', 'दिया', 'देना', 'दूँ', 'दूंगा', 'दूंगी', 'देदो', 'दे', 'दो',
  'लिए', 'लिया', 'लिये', 'लेना', 'लेनी', 'लिया', 'ले', 'लो',
  'भुगतान', 'जमा', 'वापस', 'वापिस', 'चुकाए', 'चुकाया', 'चुकता', 'बाकी', 'कितना', 'कितने',
  'आज', 'कल', 'परसों', 'है', 'हैं', 'था', 'थे', 'गया', 'गई', 'गए', 'किया', 'किये',
  'करो', 'करदो', 'लिखो', 'लिख', 'लिखना', 'लिखा', 'खाता', 'खाते', 'साल', 'बताओ', 'बता',
  'दिखाओ', 'रुको', 'रुक', 'रद्द', 'कैंसिल', 'हटा', 'हटाओ', 'हटा', 'गलत', 'सही', 'नहीं', 'ना',
  'माफ', 'मुआफ', 'छोड़', 'छोड़ो', 'कुल', 'लिए', 'लिए', 'वाला', 'वाली', 'और', 'के', 'का', 'की', 'को', 'ने', 'से', 'में',
  // Hinglish verb forms not already covered above
  'liya', 'liye', 'lena', 'leni', 'le', 'lo', 'dunga', 'dungi', 'dedo', 'de do', 'kar', 'karo', 'kardo', 'karna', 'kiya', 'kiye', 'gaya', 'gayi', 'gaye', 'tha', 'the', 'thi', 'hain', 'ho', 'hoga', 'abhi', 'ab', 'is', 'us', 'in', 'me', 'mein', 'se', 'ka', 'ki', 'ke', 'ko', 'ne', 'na', 'ni', 'nu'
].map(normalizeName));

const INTENT_WORDS = new Set([
  'udhaar', 'udhar', 'credit', 'payment', 'paid', 'pay', 'balance', 'total', 'hisab', 'hisaab',
  'kitna', 'baaki', 'baki', 'cancel', 'undo', 'ruko', 'hata', 'hatao', 'galat', 'sahi', 'writeoff',
  'maaf', 'muaf', 'chhod', 'jama', 'wapas', 'wapis', 'chukaye', 'bhugtan',
  'diye', 'diya', 'dena', 'liya', 'liye', 'lena', 'dunga', 'dungi', 'dedo', 'de', 'do', 'le', 'lo',
  'रुपये', 'रुपया', 'रुपए', 'रुपय', 'उधार', 'उधर', 'उधारी', 'दिए', 'दिया', 'देना', 'लिए', 'लिया', 'लेना',
  'भुगतान', 'जमा', 'वापस', 'वापिस', 'चुकाए', 'चुकाया', 'बाकी', 'कितना', 'खाता', 'गलत', 'सही', 'नहीं', 'माफ', 'मुआफ', 'हटा', 'हटाओ', 'रद्द',
  'ಉಧಾರ', 'ರೂಪಾಯಿ', 'ಎಷ್ಟು', 'ಬಾಕಿ', 'ಹಿಸಾಬ್', 'ಒಟ್ಟು', 'ಜಮಾ', 'ಚುಕ್ತಾ', 'ಅಳಿಸಿ', 'ತಪ್ಪು', 'ಮನ್ನಿಸಿ'
].map(normalizeName));

/** Drop script marks so ರಮೇಶ and ರಮೇಶ್ and ರಮೇಶನಿಗೆ all reduce to the same skeleton. */
export function normalizeName(input) {
  return String(input ?? '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[₹,.;:!?()"'“”‘’\-–—/\\|]/g, ' ')
    .replace(/\p{M}/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripVariants(token) {
  const out = new Set([token]);
  for (const suffix of CASE_SUFFIXES) {
    // Suffixes are matched after marks are removed, e.g. ನಿಗೆ → ನಿಗ.
    const plain = normalizeName(suffix);
    // Romanised dative ('ge'/'ige'): only strip from a stem of >= 5 chars ("George" stays "George").
    if (/^[a-z]+$/.test(plain) && token.length - plain.length < 5) continue;
    if (plain.length < token.length && token.endsWith(plain)) {
      out.add(token.slice(0, -plain.length));
    }
  }
  return [...out];
}

function stripCaseSuffix(token) {
  return stripVariants(token)[stripVariants(token).length - 1];
}

export function tokens(input) {
  return normalizeName(input).split(' ').filter(Boolean);
}

/** Content tokens: no postpositions, honorifics, numbers or intent words. */
export function contentTokens(input) {
  return tokens(input)
    .filter((t) => t && !STOP.has(t) && !INTENT_WORDS.has(t) && !/^\d+$/.test(t));
}

/** Alias tokens: canonical names are not case-inflected, so never strip a suffix from them. */
function aliasTokens(input) {
  return tokens(input).filter((t) => t && !STOP.has(t) && !/^\d+$/.test(t));
}

/** Consonant skeleton for Latin spellings; Indic scripts are already distinctive. */
export function phoneticKey(input) {
  const s = normalizeName(input).replace(/[^a-z\u0900-\u0dff]/g, '');
  if (!s) return '';
  if (/[\u0900-\u0dff]/.test(s)) return s;
  const mapped = s
    .replace(/x/g, 'ks')
    .replace(/ph/g, 'f')
    .replace(/sh/g, 's')
    .replace(/chh/g, 'c')
    .replace(/ch/g, 'c')
    .replace(/kh/g, 'k')
    .replace(/gh/g, 'g')
    .replace(/th/g, 't')
    .replace(/dh/g, 'd')
    .replace(/bh/g, 'b')
    .replace(/ee|ea|ie/g, 'i')
    .replace(/oo|ou/g, 'u')
    .replace(/aa/g, 'a')
    .replace(/ai|ay/g, 'e')
    .replace(/[aeiouy]/g, '')
    .replace(/(.)\1+/g, '$1');
  return mapped;
}

export function editDistance(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

function scoreAlias(alias, textTokens) {
  const a = aliasTokens(alias);
  if (!a.length) return null;
  let best = null;

  for (let start = 0; start < textTokens.length; start++) {
    for (let len = Math.max(1, a.length - 1); len <= Math.min(3, a.length + 1); len++) {
      const span = textTokens.slice(start, start + len);
      if (!span.length) continue;
      const combos = span.reduce(
        (acc, tok) => acc.flatMap((prefix) => stripVariants(tok).map((v) => (prefix ? `${prefix} ${v}` : v))),
        ['']
      );
      const target = a.join(' ');
      for (const joined of combos) {
        let score = 0;
        let why = '';

        if (joined === target) { score = 1; why = 'exact'; }
        else if (phoneticKey(joined) && phoneticKey(joined) === phoneticKey(target)) { score = 0.9; why = 'phonetic'; }
        else {
          const d = editDistance(joined, target);
          const norm = Math.max(joined.length, target.length);
          if (norm >= 3 && d / norm <= 0.34) { score = Math.max(0.6, 0.82 - (d / norm) * 0.4); why = `edit:${d}`; }
        }

        if (score > 0 && (!best || score > best.score)) best = { score, why, matched: alias, span: joined };
      }
    }
  }
  return best;
}

/**
 * @param {string} text
 * @param {Array<{id:string, name:string, aliases?:string[]}>} customers
 * @returns {{best: object|null, candidates: Array, ambiguous: boolean, isNew: boolean, name: string|null}}
 */
export function resolveCustomer(text, customers = []) {
  const textTokens = contentTokens(text);
  const scored = [];

  for (const customer of customers) {
    const aliases = [...new Set([customer.name, ...(customer.aliases || [])].filter(Boolean))];
    let best = null;
    for (const alias of aliases) {
      const s = scoreAlias(alias, textTokens);
      if (s && (!best || s.score > best.score)) best = s;
    }
    if (best) scored.push({ customer, ...best });
  }

  scored.sort((x, y) => y.score - x.score);
  const top = scored[0] || null;
  const second = scored[1] || null;

  // "several close matches means ask": Shanti vs Shanta, Ramesh vs Ramesh Kumar (when both fit).
  const ambiguous = Boolean(
    top && second &&
    second.score >= 0.85 &&
    top.score - second.score <= 0.12 &&
    top.customer.id !== second.customer.id
  );

  // Only an exact/alias or phonetic hit is trusted automatically. A merely "edit-distance-close"
  // name (Rakesh vs Ramesh) is a suggestion, never a silent match.
  const confident = Boolean(top && top.score >= 0.85);

  const candidates = scored.slice(0, 4).map((s) => ({
    id: s.customer.id,
    name: s.customer.name,
    score: Number(s.score.toFixed(3)),
    why: s.why,
    matched: s.matched
  }));

  return {
    best: confident ? { customer: top.customer, score: Number(top.score.toFixed(3)), why: top.why, matched: top.matched } : null,
    suggestion: !confident && top ? { customer: top.customer, score: Number(top.score.toFixed(3)) } : null,
    candidates,
    ambiguous,
    isNew: !confident,
    name: confident ? top.customer.name : guessName(text)
  };
}

/** Tokens that keep Indic vowel signs (matras) for display, e.g. मोमो, not मम. */
function displayTokens(input) {
  return String(input ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[₹,.;:!?()"'“”‘’\-–—/\\|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

/** Best-effort name for a customer the shop has not saved yet (P06: "Rakesh"). */
function guessName(text) {
  const toks = displayTokens(text);
  for (let i = 0; i < toks.length; i++) {
    const raw = toks[i].replace(/^[^\p{L}\p{N}\p{M}]+|[^\p{L}\p{N}\p{M}]+$/gu, '');
    if (!raw) continue;
    const key = normalizeName(raw);
    if (!key || key.length < 2) continue;
    if (raw.length < 2 || /[\d०-९೦-೯]/.test(raw)) continue;
    if (!/^[\p{L}\p{M}]+$/u.test(raw)) continue;
    if (STOP.has(key) || INTENT_WORDS.has(key)) continue;
    // Number words ("do sau", "teen sau") are amounts, never customer names.
    if (parseAmount(raw) != null) continue;
    return prettify(raw);
  }
  return null;
}

function prettify(t) {
  // Indic scripts have no case; Latin names get a capital.
  if (/[\u0900-\u0dff]/.test(t)) return t;
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Ask-question for an ambiguous name, in the three pilot languages. */
export function ambiguityQuestion(candidates) {
  const names = candidates.slice(0, 3).map((c) => c.name);
  if (names.length < 2) return null;
  return {
    hi: `${names.slice(0, 2).join(' ya ')} — kaunse?`,
    kn: `${names.slice(0, 2).join(' ಅಥವಾ ')} — ಯಾರು?`,
    en: `${names.slice(0, 2).join(' or ')} — which one?`
  };
}
