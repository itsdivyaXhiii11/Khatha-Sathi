// Local Chotu client helpers: wake phrase matching and privacy-bounded ledger snapshots.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_CHOTU_ENDPOINT,
  chotuEndpoint,
  chotuLanguage,
  chotuVoiceLanguage,
  ledgerSnapshot
} from '../src/app/lib/chotu.js';
import { isWakePhrase, downsampleTo16k, floatToPcm16, createLocalWakeWordListener, createWakePhraseListener } from '../src/app/lib/wake.js';
import { DEFAULT_SETTINGS } from '../src/app/lib/settings.js';

test('wake phrase accepts English, Hindi and Kannada forms', () => {
  assert.equal(isWakePhrase('Hey Chotu, Ramesh ka 100 udhaar'), true);
  assert.equal(isWakePhrase('hay cho tu'), true);
  assert.equal(isWakePhrase('Hello Chotu'), true);
  assert.equal(isWakePhrase('Chotu'), true);
  assert.equal(isWakePhrase('हे चोटू'), true);
  assert.equal(isWakePhrase('हैलो चोटू'), true);
  assert.equal(isWakePhrase('अरे चोटू सुनो'), true);
  assert.equal(isWakePhrase('ಹೇ ಚೋಟು'), true);
  assert.equal(isWakePhrase('ಚೋಟು'), true);
  // Common STT misspellings of “Chotu” in Hindi/English/Kannada.
  assert.equal(isWakePhrase('हे छोटू'), true);
  assert.equal(isWakePhrase('अरे चोटो'), true);
  assert.equal(isWakePhrase('hey chodo'), true);
  assert.equal(isWakePhrase('choto suno'), true);
  assert.equal(isWakePhrase('ಹೇ ಚೋಟೂ'), true);
  assert.equal(isWakePhrase('Ramesh ka 100 udhaar'), false);
  assert.equal(isWakePhrase('this is not a wake phrase'), false);
});

test('Chotu endpoint and language helpers are safe defaults', () => {
  assert.equal(chotuEndpoint({}), DEFAULT_CHOTU_ENDPOINT);
  assert.equal(chotuEndpoint({ chotuEndpoint: 'http://127.0.0.1:8790///' }), 'http://127.0.0.1:8790');
  assert.equal(chotuLanguage('hi'), 'Hindi');
  assert.equal(chotuLanguage('kn'), 'Kannada');
  assert.equal(chotuLanguage('en'), 'English');
  assert.equal(chotuVoiceLanguage('kn'), 'kn-IN');
});

test('ledger snapshot sends only the fields Chotu needs', () => {
  const snapshot = ledgerSnapshot(
    [{
      id: 'c1',
      name: 'Ramesh',
      aliases: ['Ramu'],
      balance: 340,
      phone: '+919999999999',
      locality: 'private address'
    }],
    [{
      id: 'e1',
      type: 'credit',
      at: 123,
      data: {
        customerId: 'c1',
        amount: 100,
        note: 'private note',
        transcript: 'private audio transcript'
      }
    }],
    { outstanding: 340, debtors: 1 }
  );

  assert.deepEqual(snapshot.customers, [{
    id: 'c1',
    name: 'Ramesh',
    aliases: ['Ramu'],
    balance: 340
  }]);
  assert.deepEqual(snapshot.events[0].data, { customerId: 'c1', amount: 100 });
  assert.equal('phone' in snapshot.customers[0], false);
  assert.equal('note' in snapshot.events[0].data, false);
  assert.equal('transcript' in snapshot.events[0].data, false);
});

test('local wake-word helpers: downsample and PCM16 conversion', () => {
  // 32 kHz -> 16 kHz halves the samples
  const down = downsampleTo16k(new Float32Array([0, 1, 0, -1]), 32000);
  assert.equal(down.length, 2);
  assert.equal(down[0], 0);
  // already 16 kHz is a copy
  const same = downsampleTo16k(new Float32Array([0.5]), 16000);
  assert.equal(same[0], 0.5);
  // PCM16 little-endian, clamped
  const pcm = floatToPcm16(new Float32Array([0, 1, -1, 2]));
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  assert.deepEqual([0, 1, 2, 3].map((i) => view.getInt16(i * 2, true)), [0, 32767, -32767, 32767]);
});

test('local wake-word listener is unsupported without browser audio APIs', () => {
  const listener = createLocalWakeWordListener({ settings: {}, detect: async () => ({ detected: true }) });
  assert.equal(listener.supported, false);
});

test('defaults: Chotu + Hey Chotu wake are on out of the box (Settings can turn them off)', () => {
  assert.equal(DEFAULT_SETTINGS.chotuEnabled, true);
  assert.equal(DEFAULT_SETTINGS.chotuWakeEnabled, true);
});

test('wake listener: a blocked first start can be re-armed by a later start()', async () => {
  const instances = [];
  class FakeRecognition {
    constructor() { instances.push(this); }
    start() { this.started = true; }
    stop() { this.onend?.(); }
    abort() { this.onend?.(); }
  }
  const previousWindow = globalThis.window;
  globalThis.window = { SpeechRecognition: FakeRecognition };
  try {
    let woke = null;
    const statuses = [];
    const listener = createWakePhraseListener({
      language: 'hi',
      onWake: (text) => { woke = text; },
      onStatus: (status) => statuses.push(status),
      onError: () => {}
    });
    assert.equal(listener.supported, true);
    assert.equal(listener.start(), true);
    assert.equal(instances.length, 1);

    // Mic blocked (no gesture/permission yet): no auto-restart loop…
    instances[0].onerror({ error: 'not-allowed' });
    instances[0].onend();
    await new Promise((r) => setTimeout(r, 600));
    assert.equal(instances.length, 1);
    assert.ok(statuses.includes('blocked'));

    // …but an explicit re-start (first tap/keypress) revives it.
    assert.equal(listener.start(), true);
    assert.equal(instances.length, 2);
    instances[1].onresult({ resultIndex: 0, results: [[{ transcript: 'Hey Chotu' }]] });
    assert.equal(woke, 'Hey Chotu');
    listener.stop();
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test('wake listener uses the standard engine online, on-device offline with fallback', async () => {
  const instances = [];
  class FakeRecognition {
    constructor() { instances.push(this); this.processLocally = false; }
    start() { this.started = true; }
    stop() { this.onend?.(); }
    abort() { this.onend?.(); }
  }
  const previousWindow = globalThis.window;
  const previousNavigator = globalThis.navigator;
  globalThis.window = { SpeechRecognition: FakeRecognition };
  try {
    // Online: standard recognizer (reliable across languages).
    Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });
    let listener = createWakePhraseListener({ language: 'hi', onWake: () => {}, onError: () => {} });
    assert.equal(listener.start(), true);
    assert.equal(instances[0].processLocally, false);
    listener.stop();

    // Offline: try on-device; if the language pack is missing, fall back.
    Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true });
    instances.length = 0;
    listener = createWakePhraseListener({ language: 'hi', onWake: () => {}, onError: () => {} });
    assert.equal(listener.start(), true);
    assert.equal(instances[0].processLocally, true);
    instances[0].onerror({ error: 'language-not-supported' });
    instances[0].onend();
    await new Promise((r) => setTimeout(r, 600));
    assert.equal(instances.length, 2);
    assert.equal(instances[1].processLocally, false);
    listener.stop();
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
    Object.defineProperty(globalThis, 'navigator', { value: previousNavigator, configurable: true });
  }
});

test('orb: Chotu lives on the same page — wake opens the panel, never navigates', async () => {
  const { readFileSync } = await import('node:fs');
  const wake = readFileSync(new URL('../src/app/components/ChotuWake.jsx', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../src/app/App.jsx', import.meta.url), 'utf8');
  const orb = readFileSync(new URL('../src/app/components/ChotuOrb.jsx', import.meta.url), 'utf8');
  // Wake event opens the inline panel instead of routing to /chotu.
  assert.match(wake, /khatha:chotu-wake/);
  assert.doesNotMatch(wake, /navigate\('\/chotu'\)/);
  // Orb is mounted app-wide and listens for the wake event on the current page.
  assert.match(app, /<ChotuOrb onUseAppVoice=\{\(\) => startVoice\(\)\} \/>/);
  // Wake listeners are mounted outside the route switch, so Notifications,
  // Settings and every other screen share the same always-on wake phrase.
  assert.match(app, /<ChotuWake \/>[\s\S]{0,220}<ChotuOrb/);
  assert.match(orb, /khatha:chotu-rearm/);
  assert.match(orb, /chotu\.wakeTapToEnable/);
  // When the Gnani relay is configured, wake uses the same STT as the mic button.
  assert.match(wake, /createRelayWakeListener/);
  assert.match(wake, /gnaniConfigured/);
  assert.match(orb, /khatha:chotu-wake/);
  assert.match(orb, /chotu-orb/);
  assert.match(orb, /chotu-panel/);
});
