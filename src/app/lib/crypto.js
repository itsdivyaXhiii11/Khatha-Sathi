// WebCrypto helpers for encrypted backup/export. Uses PBKDF2(SHA-256) -> AES-GCM.
// The passphrase/PIN is never stored; a wrong passphrase fails to decrypt.

const enc = new TextEncoder();
const dec = new TextDecoder();

function bytesToB64(bytes) {
  let s = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) s += String.fromCharCode(arr[i]);
  return btoa(s);
}
function b64ToBytes(b64) {
  const bin = atob(String(b64 || ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveKey(passphrase, salt, iterations = 120000) {
  const rounds = Number.isFinite(iterations) ? Math.min(Math.max(Math.trunc(iterations), 10_000), 2_000_000) : 120000;
  const base = await crypto.subtle.importKey('raw', enc.encode(String(passphrase)), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: rounds, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptJson(data, passphrase) {
  if (!globalThis.crypto?.subtle) throw new Error('NO_WEBCRYPTO');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt);
  const plain = enc.encode(JSON.stringify(data));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain);
  return {
    format: 'khatha-sathi-encrypted-v1',
    alg: 'PBKDF2-SHA256+AES-GCM',
    iterations: 120000,
    salt: bytesToB64(salt),
    iv: bytesToB64(iv),
    cipher: bytesToB64(new Uint8Array(cipher))
  };
}

export async function decryptJson(payload, passphrase) {
  if (!globalThis.crypto?.subtle) throw new Error('NO_WEBCRYPTO');
  if (!payload || payload.format !== 'khatha-sathi-encrypted-v1') throw new Error('BAD_FORMAT');
  const salt = b64ToBytes(payload.salt);
  const iv = b64ToBytes(payload.iv);
  const cipher = b64ToBytes(payload.cipher);
  const key = await deriveKey(passphrase, salt, Number(payload.iterations) || 120000);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
  return JSON.parse(dec.decode(plain));
}

export async function webCryptoAvailable() {
  return Boolean(globalThis.crypto?.subtle);
}
