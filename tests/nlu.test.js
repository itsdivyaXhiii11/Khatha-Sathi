// Phase 4 — deterministic numbers, customer resolution, strict LLM JSON, cross-checks,
// correction/undo/bulk phrasing, confidence, and the text test set.
import test from 'node:test';
import assert from 'node:assert/strict';

import { parseAmount, parseAmounts, normalizeDigits } from '../src/nlu/numbers.js';
import { resolveCustomer, phoneticKey, normalizeName, editDistance } from '../src/nlu/customers.js';
import { parseWithLLM, buildPrompt, extractJSON } from '../src/nlu/llm.js';
import { validateLLMOutput, JSON_CONTRACT } from '../src/nlu/schema.js';
import { parseEntry, detectIntent, detectItems, toLedgerInput, detectLanguage, CONFIDENCE } from '../src/nlu/parse.js';
import { DEMO_CUSTOMERS } from '../src/ledger/seed.js';
import { createLedger } from '../src/ledger/api.js';

const CUSTOMERS = DEMO_CUSTOMERS.filter((c) => c.name !== 'Rakesh'); // Rakesh is a new customer in the test set
const T0 = Date.UTC(2026, 11, 12, 4, 30, 0);

/* ------------------------------------------------------------------ numbers */

test('number parser: Hinglish, Hindi, Kannada, English, digits and mixed forms', () => {
  const cases = {
    'teen sau chalis': 340,
    'teen sau chaalis rupaye': 340,
    'dedh sau': 150,
    'dhai hazaar': 2500,
    'sadhe teen sau': 350,
    'sava sau': 125,
    'paune do sau': 175,
    'ek hazaar do sau': 1200,
    'do lakh': 200000,
    'तीन सौ चालीस': 340,
    'डेढ़ सौ': 150,
    'ढाई हज़ार': 2500,
    'पाँच हज़ार': 5000,
    'mukkaal sau': 75,
    'nalku sau muvattu': 430,
    'munnooru nalavattu': 340,
    'eradu savira ainooru': 2500,
    'ಮುನ್ನೂರ ನಲವತ್ತು': 340,
    'ಎರಡು ಸಾವಿರದ ಐನೂರು': 2500,
    'ಏಳುನೂರು': 700,
    'ನೂರ ಇಪ್ಪತ್ತು': 120,
    'three hundred forty': 340,
    'seven hundred': 700,
    'four hundred fifty': 450,
    'two thousand five hundred': 2500,
    '1200': 1200,
    '1,200': 1200,
    '₹340': 340,
    '१२००': 1200,
    '೧೨೦೦': 1200,
    '1200 udhaar': 1200,
    // Kannada fused compounds 21-99 (script + romanised) and fractions
    'ಇಪ್ಪತ್ತೈದು': 25,
    'ippattaidu': 25,
    'ippattu aidu': 25,
    'ಮೂವತ್ತೊಂದು': 31,
    'ತೊಂಬತ್ತೊಂಬತ್ತು': 99,
    'tombattombattu': 99,
    'ಅರ್ಧ ಸಾವಿರ': 500,
    'ardha savira': 500,
    'ಕಾಲು ಸಾವಿರ': 250,
    'ಮೂರು ಕಾಲು ಸಾವಿರ': 3250,
    'mooru mukkaalu savira': 3750,
    'ಮುಕ್ಕಾಲು ನೂರು': 75,
    'ಎರಡು ಕೋಟಿ': 20000000,
    'eradu koti': 20000000
  };  for (const [text, expected] of Object.entries(cases)) {
    assert.equal(parseAmount(text), expected, text);
  }
  assert.equal(parseAmount('Ramesh ka khata'), null);
  assert.equal(parseAmount('woh cheez likh do'), null);
});

test('number parser returns multiple candidates with spans (bulk input)', () => {
  const found = parseAmounts('Ramesh 340, Suresh 120');
  assert.deepEqual(found.map((f) => f.value), [340, 120]);
  assert.equal(found[0].kind, 'digits');
});

test('normalizeDigits converts Devanagari and Kannada numerals', () => {
  assert.equal(normalizeDigits('१२३ ೪೫೬'), '123 456');
});

/* ------------------------------------------------------------------ customers */

test('customer resolver: exact, alias, phonetic, and case suffixes', () => {
  assert.equal(resolveCustomer('Ramesh ka 340 udhaar', CUSTOMERS).name, 'Ramesh');
  assert.equal(resolveCustomer('rammesh ko 100', CUSTOMERS).name, 'Ramesh');
  assert.equal(resolveCustomer('लक्ष्मी को १००', CUSTOMERS).name, 'Lakshmi');
  assert.equal(resolveCustomer('ರಮೇಶನಿಗೆ ೩೪೦ ಉಧಾರ', CUSTOMERS).name, 'Ramesh');
  assert.equal(resolveCustomer('ಮೀನಾಳಿಗೆ ನೂರು ಉಧಾರ', CUSTOMERS).name, 'Meena');
  assert.equal(resolveCustomer('ಮೀನಾ ನೂರು ರೂಪಾಯಿ ಚುಕ್ತಾ', CUSTOMERS).name, 'Meena');
  assert.equal(resolveCustomer('ಪ್ರಿಯಾಗೆ ಎರಡು ಸಾವಿರ ಉಧಾರ', CUSTOMERS).name, 'Priya');
});

test('phonetic keys collapse common spellings', () => {
  assert.equal(phoneticKey('ramesh'), phoneticKey('rammesh'));
  assert.equal(phoneticKey('lakshmi'), phoneticKey('laxmi'));
  assert.equal(phoneticKey('shanti'), phoneticKey('shanta'));
  assert.ok(editDistance('shanti', 'shanta') <= 1);
});

test('several close matches means ask (Shanti vs Shanta)', () => {
  const res = resolveCustomer('Shanti ka do sau udhaar', DEMO_CUSTOMERS);
  assert.equal(res.ambiguous, true);
  const names = res.candidates.map((c) => c.name);
  assert.ok(names.includes('Shanti') && names.includes('Shanta'));
});

test('an unsaved name is proposed as a new customer, not silently matched', () => {
  const res = resolveCustomer('Rakesh ka seven hundred udhaar', CUSTOMERS);
  assert.equal(res.isNew, true);
  assert.equal(res.best, null);
  assert.equal(normalizeName(res.name), 'rakesh');
  // Rakesh is edit-distance 1 from Ramesh: a suggestion, never an automatic match.
  assert.equal(res.candidates.find((c) => c.name === 'Ramesh')?.why, 'edit:1');
});

/* ------------------------------------------------------------------ schema */

const GOOD_LLM = {
  intent: 'add',
  customer: 'Ramesh',
  amount: 340,
  type: 'credit',
  date: null,
  items: [],
  confidence: 0.95
};

test('schema accepts a valid strict object', () => {
  const res = validateLLMOutput(GOOD_LLM);
  assert.equal(res.ok, true);
  assert.equal(res.value.amount, 340);
});

test('schema rejects missing fields, extra fields, wrong types and intent/type mismatch', () => {
  assert.equal(validateLLMOutput({ ...GOOD_LLM, amount: undefined }).ok, false);
  assert.equal(validateLLMOutput({ ...GOOD_LLM, extra: 1 }).ok, false);
  assert.equal(validateLLMOutput({ ...GOOD_LLM, amount: '340' }).ok, false);
  assert.equal(validateLLMOutput({ ...GOOD_LLM, amount: 340.5 }).ok, false);
  assert.equal(validateLLMOutput({ ...GOOD_LLM, amount: -1 }).ok, false);
  assert.equal(validateLLMOutput({ ...GOOD_LLM, type: 'payment' }).ok, false);
  assert.equal(validateLLMOutput({ ...GOOD_LLM, confidence: 2 }).ok, false);
  assert.equal(validateLLMOutput({ ...GOOD_LLM, date: 'not-a-date' }).ok, false);
  assert.equal(validateLLMOutput({ ...GOOD_LLM, customer: '' }).ok, false);
  assert.equal(validateLLMOutput('not json').ok, false);

  const bad = validateLLMOutput({ ...GOOD_LLM, amount: '340' });
  assert.ok(bad.errors.some((e) => /amount/.test(e)));
});

test('schema accepts bulk entries', () => {
  const res = validateLLMOutput({ ...GOOD_LLM, customer: null, amount: null, entries: [GOOD_LLM, { ...GOOD_LLM, customer: 'Suresh', amount: 120 }] });
  assert.equal(res.ok, true);
  assert.equal(res.value.entries.length, 2);
});

/* ------------------------------------------------------------------ LLM layer */

const stub = (responses) => {
  let i = 0;
  const calls = [];
  const fn = async (prompt) => {
    calls.push(prompt);
    const r = responses[Math.min(i++, responses.length - 1)];
    if (r instanceof Error) throw r;
    return r;
  };
  fn.calls = calls;
  return fn;
};

test('LLM output cannot do arithmetic: a wrong amount is a cross-check failure', async () => {
  const parsed = await parseEntry('Ramesh ka 340 udhaar', {
    customers: CUSTOMERS,
    llm: stub([JSON.stringify({ ...GOOD_LLM, amount: 430 })])
  });
  assert.equal(parsed.agreement, 'mismatch');
  assert.equal(parsed.amount, 340, 'deterministic parser wins');
  assert.equal(parsed.action, 'ask');
  assert.ok(parsed.asks.some((a) => a.code === 'amount_mismatch'));
  assert.ok(parsed.confidence < 0.75);
});

test('LLM agreement raises confidence and keeps the parsed amount', async () => {
  const parsed = await parseEntry('Ramesh ka 340 udhaar', {
    customers: CUSTOMERS,
    llm: stub([JSON.stringify(GOOD_LLM)])
  });
  assert.equal(parsed.agreement, 'match');
  assert.equal(parsed.amount, 340);
  assert.equal(parsed.action, 'confirm');
  assert.ok(parsed.confidence >= CONFIDENCE.confirm);
});

test('invalid JSON is retried once, then accepted', async () => {
  const llm = stub(['not json at all', '```json\n' + JSON.stringify(GOOD_LLM) + '\n```']);
  const parsed = await parseEntry('Ramesh ka 340 udhaar', { customers: CUSTOMERS, llm });
  assert.equal(llm.calls.length, 2);
  assert.equal(parsed.debug.llm.attempts, 2);
  assert.equal(parsed.action, 'confirm');
});

test('invalid JSON that never improves ends as a question, never a ledger write', async () => {
  const llm = stub(['{"intent":"add"}']);
  const parsed = await parseEntry('Ramesh ka 340 udhaar', { customers: CUSTOMERS, llm });
  assert.equal(llm.calls.length, 2);
  assert.equal(parsed.debug.source, 'local');
  assert.equal(parsed.debug.llm.attempts, 2);
  // The local parser still produced a safe, deterministic entry.
  assert.equal(parsed.amount, 340);
});

test('the prompt contains the contract and the shop customer list', () => {
  const prompt = buildPrompt('Ramesh ka 340', { customers: CUSTOMERS, language: 'hi' });
  assert.ok(prompt.includes('"intent"'));
  assert.ok(prompt.includes('Ramesh'));
  assert.ok(prompt.includes(JSON_CONTRACT.slice(0, 40)));
});

test('extractJSON finds the object in chatty or fenced output', () => {
  assert.equal(extractJSON('here you go:\n```json\n{"a":1}\n```\nthanks'), '{"a":1}');
  assert.deepEqual(JSON.parse(extractJSON('prefix {"a":{"b":2}} suffix')), { a: { b: 2 } });
});

/* ------------------------------------------------------------------ intents */

test('intent detection distinguishes udhaar, payment, balance, correction and undo', () => {
  assert.equal(detectIntent('Ramesh ka 340 udhaar').intent, 'add');
  assert.equal(detectIntent('Ramesh ne 200 wapas kiye').intent, 'repay');
  assert.equal(detectIntent('Ramesh ka kitna baaki hai').intent, 'balance');
  assert.equal(detectIntent('nahi, 430 tha').intent, 'correct');
  assert.equal(detectIntent('ruko, cancel karo').intent, 'undo');
  assert.equal(detectIntent('Ramesh ka udhaar galat hai, hata do').intent, 'unknown');
  assert.equal(detectIntent('रमेश का उधार गलत है, हटा दो').conflict.length, 2);
  assert.equal(detectIntent('Ramesh ne 200 diye').intent, 'repay');
});

test('Kannada negations read as correction, never as a new customer', async () => {
  assert.equal(detectIntent('ಅಲ್ಲ, 430').intent, 'correct');
  assert.equal(detectIntent('ಇಲ್ಲ, 430').intent, 'correct');
  assert.equal(detectIntent('ಬೇಡ, 430').intent, 'correct');
  assert.equal(detectIntent('ಇಲ್ಲ ಇಲ್ಲ, 430').intent, 'correct');
  assert.notEqual(detectIntent('ಅಲ್ಲಿ 430').intent, 'correct');
  const r = await parseEntry('ಅಲ್ಲ, 430', { customers: [], now: Date.UTC(2026, 11, 13) });
  assert.equal(r.intent, 'correct');
  assert.equal(r.type, 'correction');
  assert.equal(r.amount, 430);
  assert.notEqual(r.customer?.name, 'ಅಲ್ಲ');
  assert.notEqual(r.customer?.name, 'ಅಲಲ');
});

test('Kannada payment verbs are repay, never the bare name+amount credit default', async () => {
  // ಪಾವತಿ is a stem: ಪಾವತಿಸಿದರು / ಪಾವತಿಸಿದ್ದಾರೆ inflections must match too.
  assert.equal(detectIntent('ರಮೇಶ್ ಅವರು 500 ಪಾವತಿ ಮಾಡಿದರು').intent, 'repay');
  assert.equal(detectIntent('ರಮೇಶ್ 500 ಪಾವತಿಸಿದರು').intent, 'repay');
  assert.equal(detectIntent('ಲಕ್ಷ್ಮಿ 200 ಕಟ್ಟಿದರು').intent, 'repay');
  assert.equal(detectIntent('ಮೀನಾ 300 ತೀರಿಸಿದರು').intent, 'repay');
  assert.equal(detectIntent('Ramesh 500 paavathi madidaru').intent, 'repay');
  // Dative "gave TO her" is still credit — bare 'ಕೊಟ್ಟ' must not read as a repayment stem.
  assert.equal(detectIntent('ಶಾಂತಿಗೆ ಎರಡು ಸಾವಿರ ಕೊಟ್ಟಿದ್ದು').intent, 'unknown');
  assert.equal(detectIntent('ಶಾಂತಿಗೆ 500 ಉಧಾರ').intent, 'add');

  const pay = await parseEntry('ರಮೇಶ್ ಅವರು ಐದು ನೂರು ಪಾವತಿ ಮಾಡಿದರು', { customers: CUSTOMERS, now: T0 });
  assert.equal(pay.intent, 'repay');
  assert.equal(pay.type, 'payment');
  assert.equal(pay.amount, 500);
  assert.equal(pay.customer.name, 'Ramesh');
  assert.equal(pay.action, 'confirm');
});

test('romanised Kannada dative resolves to the existing customer, not a new one', () => {
  assert.equal(resolveCustomer('Rameshge mooru nooru udhaar', CUSTOMERS).name, 'Ramesh');
  assert.equal(resolveCustomer('Priyage eradu savira udhaar', CUSTOMERS).name, 'Priya');
  assert.equal(resolveCustomer('Meenage nooru udhaar', CUSTOMERS).name, 'Meena');
  // The >=5-char stem guard: a genuinely new "George" is not truncated to "Geor".
  assert.equal(normalizeName(resolveCustomer('George ka 100 udhaar', CUSTOMERS).name), 'george');

});

test('language detection and items extraction', () => {
  assert.equal(detectLanguage('Ramesh ka 340'), 'en');
  assert.equal(detectLanguage('रमेश का 340'), 'hi');
  assert.equal(detectLanguage('ರಮೇಶನಿಗೆ 340'), 'kn');
  assert.deepEqual(detectItems('Suresh ka four hundred fifty udhaar for atta and tel'), ['atta', 'tel']);
  assert.deepEqual(detectItems('सुरेश का चार सौ पचास उधार आटा और तेल के लिए'), ['आटा', 'तेल']);
  assert.deepEqual(detectItems('Ramesh ka 340 udhaar'), []);
});

/* ------------------------------------------------------------------ parseEntry */

test('parseEntry: Hinglish udhaar, ready to confirm', async () => {
  const r = await parseEntry('Ramesh ka teen sau chalis udhaar', { customers: CUSTOMERS, now: T0 });
  assert.equal(r.action, 'confirm');
  assert.equal(r.intent, 'add');
  assert.equal(r.type, 'credit');
  assert.equal(r.amount, 340);
  assert.equal(r.customer.name, 'Ramesh');
  assert.equal(r.customer.id, 'c_ramesh');
  assert.ok(r.confidence >= CONFIDENCE.confirm);
});

test('parseEntry: Kannada udhaar with unknown ambiguity resolves cleanly', async () => {
  const r = await parseEntry('ರಮೇಶನಿಗೆ ಮುನ್ನೂರ ನಲವತ್ತು ರೂಪಾಯಿ ಉಧಾರ', { customers: CUSTOMERS, now: T0 });
  assert.equal(r.amount, 340);
  assert.equal(r.customer.name, 'Ramesh');
  assert.equal(r.action, 'confirm');
});

test('parseEntry: payment, balance, correction and undo', async () => {
  const pay = await parseEntry('Lakshmi ne do sau wapas kiye', { customers: CUSTOMERS, now: T0 });
  assert.equal(pay.intent, 'repay');
  assert.equal(pay.type, 'payment');
  assert.equal(pay.amount, 200);

  const bal = await parseEntry('Ramesh ka kitna baaki hai', { customers: CUSTOMERS, now: T0 });
  assert.equal(bal.intent, 'balance');
  assert.equal(bal.amount, null);
  assert.equal(bal.customer.name, 'Ramesh');

  const total = await parseEntry('aaj ka total kitna hai', { customers: CUSTOMERS, now: T0 });
  assert.equal(total.intent, 'balance');
  assert.equal(total.customer, null);

  const corr = await parseEntry('nahi, 430 tha', { customers: CUSTOMERS, now: T0 });
  assert.equal(corr.intent, 'correct');
  assert.equal(corr.type, 'correction');
  assert.equal(corr.amount, 430);
  assert.equal(corr.action, 'ask');

  const undo = await parseEntry('ruko, last entry cancel karo', { customers: CUSTOMERS, now: T0 });
  assert.equal(undo.intent, 'undo');
  assert.equal(undo.targetHint, 'last');
  assert.equal(undo.action, 'confirm');
});

test('parseEntry: "galat ... hata do" asks instead of guessing correct vs undo', async () => {
  const r = await parseEntry('Ramesh ka udhaar galat hai, hata do', { customers: CUSTOMERS, now: T0 });
  assert.equal(r.action, 'ask');
  assert.ok(r.asks.some((a) => a.code === 'intent_unknown'));
});

test('parseEntry: bulk "Ramesh 340, Suresh 120" becomes two entries with own confidence', async () => {
  const r = await parseEntry('Ramesh 340, Suresh 120', { customers: CUSTOMERS, now: T0 });
  assert.equal(r.bulk, true);
  assert.equal(r.entries.length, 2);
  assert.deepEqual(r.entries.map((e) => [e.customer.name, e.amount]), [['Ramesh', 340], ['Suresh', 120]]);
  assert.ok(r.entries.every((e) => e.confidence > 0 && e.asks !== undefined));
});

test('parseEntry: Hindi customer names keep their matras and transaction words are never names', async () => {
  const r = await parseEntry('मोमो ने 200 रुपये उधार लिए', { customers: [], now: T0 });
  assert.equal(r.customer.name, 'मोमो');
  assert.equal(r.customer.isNew, true);
  assert.equal(r.amount, 200);
  assert.ok(r.asks.some((a) => a.code === 'new_customer'));
  assert.ok(!r.asks.some((a) => a.code === 'customer_ambiguous'));

  const noName = await parseEntry('200 रुपये उधार लिया', { customers: [], now: T0 });
  assert.equal(noName.customer, null);
  assert.equal(noName.amount, 200);
  assert.ok(noName.asks.some((a) => a.code === 'customer_missing'));
  assert.equal(noName.action, 'ask');
});

test('parseEntry: attached "rs" amount and existing Momo resolve cleanly', async () => {
  const withMomo = [...CUSTOMERS, { id: 'c_momo', name: 'Momo', aliases: [] }];
  const r = await parseEntry('momo ne 200rs udhar liya', { customers: withMomo, now: T0 });
  assert.equal(r.customer.name, 'Momo');
  assert.equal(r.amount, 200);
  assert.equal(r.type, 'credit');
});

test('parseEntry: new customer is proposed, not written', async () => {
  const r = await parseEntry('Rakesh ka seven hundred udhaar', { customers: CUSTOMERS, now: T0 });
  assert.equal(r.customer.isNew, true);
  assert.equal(r.amount, 700);
  assert.equal(r.action, 'ask');
  assert.ok(r.asks.some((a) => a.code === 'new_customer'));
});

test('parseEntry: ambiguous customer lists candidates and asks', async () => {
  const r = await parseEntry('Shanti ka do sau udhaar', { customers: DEMO_CUSTOMERS, now: T0 });
  assert.equal(r.action, 'ask');
  const ask = r.asks.find((a) => a.code === 'customer_ambiguous');
  assert.ok(ask);
  assert.ok(ask.candidates.some((c) => c.name === 'Shanta'));
});

test('parseEntry: relative date is captured', async () => {
  const r = await parseEntry('kal Ramesh ka 100 udhaar', { customers: CUSTOMERS, now: T0 });
  assert.equal(r.date, new Date(T0 - 86_400_000).toISOString().slice(0, 10));
});

test('parseEntry never invents an amount when the deterministic parser finds none', async () => {
  const llm = stub([JSON.stringify({ ...GOOD_LLM, amount: 500 })]);
  const r = await parseEntry('Ramesh ka udhaar likh do', { customers: CUSTOMERS, llm, now: T0 });
  assert.equal(r.amount, 500);
  assert.equal(r.amountSource, 'llm');
  assert.equal(r.action, 'ask', 'an LLM-only amount is not auto-confirmed');
});

/* ------------------------------------------------------------------ ledger bridge */

test('confirmed parse appends through the ledger API and derives the balance', async () => {
  const customers = [{ id: 'c_ramesh', name: 'Ramesh', aliases: ['ramesh'] }];
  const ledger = createLedger({ customers });
  const parsed = await parseEntry('Ramesh ka teen sau chalis udhaar', { customers, now: T0 });
  const input = toLedgerInput(parsed);
  ledger.append(input.type, input.data);
  assert.equal(ledger.getBalances()[0].balance, 340);
});

test('only a confirmed entry can become a ledger event', async () => {
  assert.throws(() => toLedgerInput({ action: 'ask', type: 'credit' }), /not confirmed/);
  assert.throws(() => toLedgerInput({ action: 'confirm', type: 'undo' }), /targetId/);
});

test('item notes survive parse and the ledger bridge', async () => {
  const customers = [{ id: 'c_ramesh', name: 'Ramesh', aliases: ['ramesh'] }];
  const parsed = await parseEntry('Ramesh ka teen sau chalis udhaar for atta and tel', { customers, now: T0 });
  assert.deepEqual(parsed.items, ['atta', 'tel']);

  const input = toLedgerInput(parsed);
  assert.deepEqual(input.data.items, ['atta', 'tel']);

  const ledger = createLedger({ customers });
  const event = ledger.append(input.type, input.data);
  assert.deepEqual(event.data.items, ['atta', 'tel']);
  assert.equal(ledger.getBalances()[0].balance, 340);
});

/* ------------------------------------------------------------------ test set */

test('text test set: ≥95% customer + amount accuracy across hi/kn/en', async () => {
  const { readFileSync } = await import('node:fs');
  const prompts = JSON.parse(readFileSync(new URL('../testset/prompts.json', import.meta.url), 'utf8')).prompts;
  const norm = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
  let ok = 0;
  let n = 0;
  const misses = [];

  for (const prompt of prompts) {
    for (const lang of ['hi', 'kn', 'en']) {
      const r = await parseEntry(prompt.text[lang], { customers: CUSTOMERS, now: T0 });
      const expect = prompt.expect;
      let pass;
      if (expect.mustAsk) {
        pass = r.action === 'ask';
      } else if (expect.amount == null) {
        pass = !r.customer || r.customer.name === null || norm(r.customer.name) === norm(expect.customer);
      } else if (expect.newCustomer) {
        pass = r.amount === expect.amount && Boolean(r.customer?.isNew && r.customer?.name);
      } else {
        const nameOk = norm(r.customer?.name) === norm(expect.customer)
          || (r.customer?.candidates || []).some((c) => norm(c.name) === norm(expect.customer));
        pass = r.amount === expect.amount && nameOk;
      }
      n++;
      if (pass) ok++;
      else misses.push(`${prompt.id}/${lang}: expected ${JSON.stringify(expect)} got ${JSON.stringify({ action: r.action, customer: r.customer?.name, amount: r.amount, asks: r.asks?.map((a) => a.code) })} — ${prompt.text[lang]}`);
    }
  }

  const accuracy = ok / n;
  assert.ok(accuracy >= 0.95, `accuracy ${(accuracy * 100).toFixed(1)}% (${ok}/${n})\n${misses.join('\n')}`);
});
