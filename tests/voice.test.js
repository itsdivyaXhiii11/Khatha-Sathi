// Phase 5 — voice loop policy. Pure tests only: no microphone, no browser, no network.

import test from 'node:test';
import assert from 'node:assert/strict';

import { gateFor, clarifyFor, isCancelPhrase, isYesPhrase, isNoPhrase, readbackFor } from '../src/app/lib/voice/gate.js';
import { findUndoTarget, findCorrectionTarget, buildCorrectionPatch, liveTargets } from '../src/app/lib/voice/targets.js';
import { parseGnaniMessage, hotwordPayload, takeFrames, padFrame, COMMIT_SETTLE_MS } from '../src/app/lib/voice/gnani.js';
import { createRecognizer, createRecognizerWithFallback } from '../src/app/lib/speech.js';
import { putCachedPhrase, getCachedPhrase, speechCacheSize, clearSpeechCache } from '../src/app/lib/voice/tts.js';
import { wordErrorRate, entryCorrect, summarize } from '../scripts/noise-lib.mjs';

const draft = (over = {}) => ({
  type: 'credit',
  hasIntent: true,
  amount: 340,
  amountOptions: [],
  customer: { id: 'c_ramesh', name: 'Ramesh', isNew: false },
  isNewCustomer: false,
  needs: [],
  ...over
});

const parsed = (over = {}) => ({
  intent: 'add',
  type: 'credit',
  action: 'confirm',
  amount: 340,
  customer: { id: 'c_ramesh', name: 'Ramesh', isNew: false },
  confidence: 0.95,
  asks: [],
  ...over
});

test('gate: a confident named entry is high and saves', () => {
  const gate = gateFor(parsed(), draft());
  assert.equal(gate.level, 'high');
  assert.equal(gate.code, 'save');
});

test('gate: two amounts becomes a specific medium question', () => {
  const gate = gateFor(
    parsed({ asks: [{ code: 'amount_ambiguous' }], confidence: 0.7 }),
    draft({ amountOptions: [200, 300] })
  );
  assert.equal(gate.level, 'medium');
  assert.equal(gate.code, 'amount_ambiguous');
  const q = clarifyFor(gate, parsed(), draft({ amountOptions: [200, 300] }), 'en');
  assert.match(q.question, /200/);
  assert.match(q.question, /300/);
  assert.deepEqual(q.choices.map((c) => c.value), [200, 300]);
});

test('gate: low confidence asks to repeat, never saves', () => {
  const gate = gateFor(parsed({ confidence: 0.2, intent: 'unknown' }), draft());
  assert.equal(gate.level, 'low');
  assert.equal(gate.code, 'repeat');
});

test('gate: a new customer needs an explicit yes', () => {
  const gate = gateFor(
    parsed(),
    draft({ customer: { id: null, name: 'Rakesh', isNew: true }, isNewCustomer: true })
  );
  assert.equal(gate.level, 'medium');
  assert.equal(gate.code, 'new_customer');
  const q = clarifyFor(gate, parsed(), draft({ customer: { id: null, name: 'Rakesh', isNew: true }, isNewCustomer: true }), 'en');
  assert.match(q.question, /Rakesh/);
  assert.equal(q.choices.length, 2);
});

test('gate: write-off needs a reason before saving', () => {
  const gate = gateFor(parsed(), draft({ type: 'writeoff' }));
  assert.equal(gate.level, 'medium');
  assert.equal(gate.code, 'writeoff_reason');
});

test('clarify: missing customer offers recent debtors as choices', () => {
  const q = clarifyFor(
    { level: 'medium', code: 'customer_missing' },
    null,
    draft({ customer: null }),
    'en',
    [
      { id: 'c1', name: 'Ramesh', balance: 500 },
      { id: 'c2', name: 'Lakshmi', balance: 900 },
      { id: 'c3', name: 'Suresh', balance: 100 }
    ]
  );
  assert.match(q.question, /Whose khata/);
  assert.deepEqual(q.choices.map((c) => c.value), ['c2', 'c1', 'c3']);
});

test('cancel window understands nahi / no / ಇಲ್ಲ but not ordinary words', () => {
  for (const phrase of ['nahi', 'Nahi!', 'no', 'cancel it', 'नहीं', 'ಇಲ್ಲ', 'hata do']) {
    assert.equal(isCancelPhrase(phrase), true, phrase);
  }
  for (const phrase of ['Ramesh ka 340 udhaar', 'haan', 'keep it', '']) {
    assert.equal(isCancelPhrase(phrase), false, phrase);
  }
  assert.equal(isYesPhrase('haan'), true);
  assert.equal(isNoPhrase('नहीं'), true);
  assert.equal(isNoPhrase('haan'), false);
});

test('read-back sentence carries name, amount and the cancel hint', () => {
  const text = readbackFor('en', { type: 'credit', name: 'Ramesh', amount: 340 });
  assert.match(text, /Ramesh/);
  assert.match(text, /340/);
  assert.match(text, /nahi/i);
});

const events = [
  { id: 'e1', type: 'credit', data: { customerId: 'c1', amount: 100 } },
  { id: 'e2', type: 'payment', data: { customerId: 'c1', amount: 20 } },
  { id: 'e3', type: 'undo', data: { targetId: 'e1' } },
  { id: 'e4', type: 'credit', data: { customerId: 'c2', amount: 50 } }
];

test('targets: undo skips an entry that is already undone', () => {
  assert.deepEqual(liveTargets(events).map((e) => e.id), ['e2', 'e4']);
  assert.equal(findUndoTarget({ events })?.id, 'e4');
  assert.equal(findUndoTarget({ events, lastReadback: { eventId: 'e2', at: Date.now() } })?.id, 'e2');
});

test('targets: correction prefers the just-read-back entry, then the last entry', () => {
  const target = findCorrectionTarget({
    parsed: { customer: { id: 'c2' } },
    events,
    lastReadback: { eventId: 'e2', at: Date.now() }
  });
  assert.equal(target.id, 'e2');
  assert.deepEqual(buildCorrectionPatch({ amount: 75, type: 'credit' }, target), { amount: 75, type: 'credit' });
  assert.equal(buildCorrectionPatch({ amount: 20 }, target), null);
});

test('targets: a named customer can pick their latest entry', () => {
  const target = findCorrectionTarget({ parsed: { customer: { id: 'c2' } }, events });
  assert.equal(target.id, 'e4');
});

test('Gnani message parser accepts transcript, processing and errors', () => {
  assert.deepEqual(parseGnaniMessage('{"type":"transcript","text":"Ramesh ka 340 udhaar","is_final":true}'), {
    type: 'transcript', text: 'Ramesh ka 340 udhaar', final: true, detectedLanguage: null, latency: null
  });
  assert.equal(parseGnaniMessage({ type: 'processing' }).type, 'speech');
  assert.equal(parseGnaniMessage({ type: 'error', message: 'bad' }).type, 'error');
  assert.equal(parseGnaniMessage('not json').type, 'unknown');
});

test('hotwords are a JSON array capped at 200 and ASCII-safe', () => {
  const value = hotwordPayload(['Ramesh', 'रमेश', 'Ramesh', '']);
  assert.equal(value, '["Ramesh","\\u0930\\u092e\\u0947\\u0936"]');
  assert.ok(hotwordPayload(Array.from({ length: 250 }, (_, i) => `n${i}`)).startsWith('["n0"'));
});

test('TTS phrase cache is LRU-looking and clears cleanly', () => {
  clearSpeechCache();
  putCachedPhrase('en', 'Saved', { url: null, provider: 'browser' });
  putCachedPhrase('hi', 'सेव', { url: null, provider: 'browser' });
  assert.equal(speechCacheSize(), 2);
  assert.equal(getCachedPhrase('en', 'Saved')?.provider, 'browser');
  assert.equal(getCachedPhrase('en', 'missing'), null);
  clearSpeechCache();
  assert.equal(speechCacheSize(), 0);
});

test('noise helpers: WER is word-level and entry correctness follows intent/amount/customer', () => {
  const wer = wordErrorRate('Ramesh ka 340 udhaar', 'Ramesh ka 430 udhaar');
  assert.equal(wer.referenceWords, 4);
  assert.equal(wer.errors, 1);
  assert.equal(wer.rate, 0.25);

  const row = {
    flow: 'add',
    expected_intent: 'udhaar',
    expected_customer: 'Ramesh',
    expected_amount: '340'
  };
  assert.equal(entryCorrect({ intent: 'add', type: 'credit', action: 'confirm', amount: 340, customer: { name: 'Ramesh' } }, row), true);
  assert.equal(entryCorrect({ intent: 'add', type: 'credit', action: 'confirm', amount: 430, customer: { name: 'Ramesh' } }, row), false);
  assert.equal(entryCorrect({ intent: 'add', type: 'credit', action: 'confirm', amount: 340, customer: { name: 'Ramesh' } }, { flow: 'negative' }), false);

  const summary = summarize([
    { lang: 'hi', noise: 'quiet', scored: true, entryCorrect: true, wer: 0.1 },
    { lang: 'hi', noise: 'quiet', scored: true, entryCorrect: false, wer: 0.3 }
  ]);
  assert.equal(summary[0].entryCorrectRate, 0.5);
  assert.equal(summary[0].wer, 0.2);
});

/* ------------------------------------------------- heard-nothing regressions */

test('gnani frames: stop() flush loses no buffered audio', () => {
  const { frames, pending } = takeFrames(new Uint8Array(2500));
  assert.equal(frames.length, 2);
  assert.equal(frames[0].length, 1024);
  assert.equal(pending.length, 452);
  const padded = padFrame(pending);
  assert.equal(padded.length, 1024);
  assert.deepEqual(takeFrames(new Uint8Array(10)).frames, []);
  // The post-commit wait must comfortably cover Gnani's final latency.
  assert.ok(COMMIT_SETTLE_MS >= 3000, `COMMIT_SETTLE_MS=${COMMIT_SETTLE_MS}`);
});

const fakeHandle = () => ({
  started: false,
  stopped: false,
  start() { this.started = true; return true; },
  stop() { this.stopped = true; },
  abort() { this.stopped = true; }
});

test('fallback: silent Gnani failure hands over to browser speech instead of heard-nothing', () => {
  const seen = { interim: [], final: [], end: [], error: [] };
  const callbacks = {
    onInterim: (t) => seen.interim.push(t),
    onFinal: (t) => seen.final.push(t),
    onEnd: (t) => seen.end.push(t),
    onError: (c) => seen.error.push(c)
  };
  let primaryCbs = null;
  let browserStarts = 0;
  const rec = createRecognizerWithFallback({
    callbacks,
    makePrimary: (cbs) => { primaryCbs = cbs; return fakeHandle(); },
    makeBrowser: () => ({
      start() { browserStarts += 1; callbacks.onFinal?.('Ramesh ka 340 udhaar'); callbacks.onEnd?.('Ramesh ka 340 udhaar'); return true; },
      stop() {}, abort() {}
    })
  });
  rec.start();
  // Gnani: network error, then finish('') — exactly finish() in gnani.js order.
  primaryCbs.onError('network');
  primaryCbs.onFinal('');
  primaryCbs.onEnd('');
  assert.equal(browserStarts, 1, 'browser fallback started');
  assert.deepEqual(seen.error, [], 'primary error swallowed while fallback runs');
  assert.deepEqual(seen.final, ['Ramesh ka 340 udhaar']);
  assert.deepEqual(seen.end, ['Ramesh ka 340 udhaar']);
});

test('fallback: user stop, heard speech, and primary success never trigger fallback', () => {
  const setup = () => {
    const seen = { end: [], error: [] };
    let cbs = null;
    let browserStarts = 0;
    const rec = createRecognizerWithFallback({
      callbacks: { onEnd: (t) => seen.end.push(t), onError: (c) => seen.error.push(c), onFinal: () => {}, onInterim: () => {} },
      makePrimary: (c) => { cbs = c; return fakeHandle(); },
      makeBrowser: () => { browserStarts += 1; return fakeHandle(); }
    });
    return { rec, seen, getCbs: () => cbs, browserStarts: () => browserStarts };
  };

  // User pressed stop: empty end forwards the error, no surprise re-listen.
  {
    const s = setup();
    s.rec.stop();
    s.getCbs().onError('heard-nothing');
    s.getCbs().onFinal('');
    s.getCbs().onEnd('');
    assert.equal(s.browserStarts(), 0);
    assert.deepEqual(s.seen.error, ['heard-nothing']);
    assert.deepEqual(s.seen.end, ['']);
  }
  // Speech was heard (interim) but no final text: report it, do not restart.
  {
    const s = setup();
    s.getCbs().onInterim('Ramesh ka');
    s.getCbs().onEnd('');
    assert.equal(s.browserStarts(), 0);
    assert.deepEqual(s.seen.end, ['']);
  }
  // Normal success passes straight through.
  {
    const s = setup();
    s.getCbs().onFinal('Ramesh ka 340 udhaar');
    s.getCbs().onEnd('Ramesh ka 340 udhaar');
    assert.equal(s.browserStarts(), 0);
    assert.deepEqual(s.seen.end, ['Ramesh ka 340 udhaar']);
  }
});

test('fallback: uncreatable primary goes straight to the fallback', () => {
  let browserStarts = 0;
  const rec = createRecognizerWithFallback({
    callbacks: {},
    makePrimary: () => null,
    makeBrowser: () => ({ start() { browserStarts += 1; return true; }, stop() {}, abort() {} })
  });
  rec.start();
  assert.equal(browserStarts, 1);
});

test('browser recognizer: interim-only result is salvaged on end, not heard-nothing', () => {
  class FakeSR {
    constructor() { FakeSR.instance = this; }
    start() {}
    stop() { this.onend?.(); }
    abort() {}
  }
  const previous = globalThis.window;
  globalThis.window = { SpeechRecognition: FakeSR };
  try {
    const ended = [];
    const rec = createRecognizer({
      lang: 'en',
      onEnd: (t) => ended.push(t),
      onFinal: () => {},
      onInterim: () => {},
      onError: () => {}
    });
    assert.ok(rec, 'recognizer created');
    rec.start();
    const sr = FakeSR.instance;
    sr.onresult({
      resultIndex: 0,
      results: [Object.assign([{ transcript: 'Ramesh ka teen sau chalis' }], { isFinal: false })]
    });
    rec.stop();
    assert.deepEqual(ended, ['Ramesh ka teen sau chalis']);
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});
