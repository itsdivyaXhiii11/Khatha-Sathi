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
import { isWakePhrase, downsampleTo16k, floatToPcm16, createLocalWakeWordListener } from '../src/app/lib/wake.js';

test('wake phrase accepts English, Hindi and Kannada forms', () => {
  assert.equal(isWakePhrase('Hey Chotu, Ramesh ka 100 udhaar'), true);
  assert.equal(isWakePhrase('hay cho tu'), true);
  assert.equal(isWakePhrase('हे चोटू'), true);
  assert.equal(isWakePhrase('ಹೇ ಚೋಟು'), true);
  assert.equal(isWakePhrase('Hello Chotu'), false);
  assert.equal(isWakePhrase('Ramesh ka 100 udhaar'), false);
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
