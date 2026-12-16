// Phase 8 — encrypted backup helpers. Uses Node's WebCrypto, the same API the browser uses.
import test from 'node:test';
import assert from 'node:assert/strict';

import { encryptJson, decryptJson, webCryptoAvailable } from '../src/app/lib/crypto.js';

const SAMPLE = {
  version: 1,
  shop: { name: 'ಶ್ರೀ ಲಕ್ಷ್ಮೀ ಸ್ಟೋರ್ಸ್', language: 'kn' },
  customers: [{ id: 'c_ramesh', name: 'Ramesh', aliases: ['ramesh'] }],
  events: [{ id: 'evt_1', type: 'credit', data: { customerId: 'c_ramesh', amount: 340 } }]
};

test('encrypted backup round-trips without changing the data', async (t) => {
  if (!(await webCryptoAvailable())) return t.skip('WebCrypto unavailable');
  const payload = await encryptJson(SAMPLE, '4821');
  assert.equal(payload.format, 'khatha-sathi-encrypted-v1');
  assert.equal(payload.alg, 'PBKDF2-SHA256+AES-GCM');
  assert.ok(payload.salt.length > 0 && payload.iv.length > 0 && payload.cipher.length > 0);
  assert.deepEqual(await decryptJson(payload, '4821'), SAMPLE);
});

test('encryption uses a fresh salt and IV for every backup', async (t) => {
  if (!(await webCryptoAvailable())) return t.skip('WebCrypto unavailable');
  const a = await encryptJson(SAMPLE, '4821');
  const b = await encryptJson(SAMPLE, '4821');
  assert.notEqual(a.salt, b.salt);
  assert.notEqual(a.iv, b.iv);
  assert.notEqual(a.cipher, b.cipher);
});

test('a wrong passphrase cannot decrypt the backup', async (t) => {
  if (!(await webCryptoAvailable())) return t.skip('WebCrypto unavailable');
  const payload = await encryptJson(SAMPLE, '4821');
  await assert.rejects(() => decryptJson(payload, '4822'));
});

test('tampered ciphertext is rejected by AES-GCM', async (t) => {
  if (!(await webCryptoAvailable())) return t.skip('WebCrypto unavailable');
  const payload = await encryptJson(SAMPLE, '4821');
  const bytes = Buffer.from(payload.cipher, 'base64');
  bytes[0] ^= 0xff;
  await assert.rejects(() => decryptJson({ ...payload, cipher: bytes.toString('base64') }, '4821'));
});

test('unknown backup formats are rejected before deriving a key', async () => {
  await assert.rejects(() => decryptJson({ format: 'something-else' }, '4821'), /BAD_FORMAT/);
  await assert.rejects(() => decryptJson(null, '4821'), /BAD_FORMAT/);
});
