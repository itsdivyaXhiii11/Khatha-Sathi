import { idbGet, idbSet, idbDel } from './idb.js';
import { encryptJson, decryptJson } from './crypto.js';

const PLAIN_KEY = 'ledger_plain';
const ENC_KEY = 'ledger_encrypted';
const META_KEY = 'ledger_meta';
export const LEGACY_LOCAL_KEY = 'ks-ledger-v1';

const hasIdb = () => typeof indexedDB !== 'undefined';
const hasCrypto = () => Boolean(globalThis.crypto?.subtle);

function readLegacyLocal() {
  try {
    const raw = localStorage.getItem(LEGACY_LOCAL_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    return Array.isArray(data?.events) ? data : null;
  } catch { return null; }
}

function removeLegacyLocal() {
  try { localStorage.removeItem(LEGACY_LOCAL_KEY); } catch { /* ignore */ }
}

export async function getLedgerMeta() {
  if (!hasIdb()) return { encrypted: false, hasPlain: Boolean(readLegacyLocal()) };
  try {
    const meta = await idbGet(META_KEY);
    if (meta) return meta;
  } catch { /* ignore */ }
  const legacy = readLegacyLocal();
  return { encrypted: false, hasPlain: Boolean(legacy) };
}

export async function hasEncryptedLedger() {
  if (!hasIdb()) return false;
  try { return Boolean(await idbGet(ENC_KEY)); } catch { return false; }
}

/**
 * Load ledger snapshot.
 * - If encrypted blob exists, PIN is required to decrypt. Wrong PIN throws.
 * - If only plain exists (IDB or legacy localStorage), returns it.
 */
export async function loadLedgerSnapshot({ pin = null } = {}) {
  if (hasIdb()) {
    try {
      const enc = await idbGet(ENC_KEY);
      if (enc) {
        if (!pin) throw new Error('PIN_REQUIRED');
        const data = await decryptJson(enc, pin);
        if (!Array.isArray(data?.events)) throw new Error('BAD_LEDGER');
        return { data, encrypted: true };
      }
      const plain = await idbGet(PLAIN_KEY);
      if (plain && Array.isArray(plain?.events)) return { data: plain, encrypted: false };
    } catch (err) {
      if (err?.message === 'PIN_REQUIRED') throw err;
      // decrypt failure / bad data -> surface as locked/unreadable
      if (pin) throw new Error('WRONG_PIN');
    }
  }
  const legacy = readLegacyLocal();
  if (legacy) return { data: legacy, encrypted: false, migratedFromLocal: true };
  return { data: null, encrypted: false };
}

/** Persist snapshot. When PIN provided, stores encrypted in IDB and removes plain copies. */
export async function saveLedgerSnapshot(snapshot, { pin = null } = {}) {
  if (!snapshot) return;
  if (hasIdb()) {
    if (pin && hasCrypto()) {
      const enc = await encryptJson(snapshot, pin);
      await idbSet(ENC_KEY, enc);
      await idbSet(META_KEY, { encrypted: true, at: Date.now() });
      try { await idbDel(PLAIN_KEY); } catch { /* ignore */ }
      removeLegacyLocal();
      return { encrypted: true };
    }
    await idbSet(PLAIN_KEY, snapshot);
    await idbSet(META_KEY, { encrypted: false, at: Date.now() });
    // A stale encrypted blob would win on the next load, so remove it when going plain.
    try { await idbDel(ENC_KEY); } catch { /* ignore */ }
    // keep legacy localStorage in sync only when not encrypted? no - avoid readable duplicate.
    removeLegacyLocal();
    return { encrypted: false };
  }
  // no IDB fallback
  localStorage.setItem(LEGACY_LOCAL_KEY, JSON.stringify(snapshot));
  return { encrypted: false, fallback: 'localStorage' };
}

export async function clearLedgerStorage() {
  if (hasIdb()) {
    try { await idbDel(PLAIN_KEY); } catch { /* ignore */ }
    try { await idbDel(ENC_KEY); } catch { /* ignore */ }
    try { await idbDel(META_KEY); } catch { /* ignore */ }
  }
  removeLegacyLocal();
}
