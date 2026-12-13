// Anchored chain head (Phase 3 limitation, closed here).
//
// The hash chain proves no event was edited/reordered, but truncating the *tail*
// still verifies — every remaining event is valid. The anchor is the head
// {seq, hash} of the last successfully persisted snapshot, kept under a separate
// storage key. On load, a head shorter than the anchor (or a different hash at
// the anchor seq) means entries are missing: tampering or data loss.

export const ANCHOR_KEY = 'ks-anchor-v1';

const memoryFallback = new Map();
const defaultStorage = () => {
  try { return globalThis.localStorage; } catch { return null; }
};

/** Head of a snapshot's event list: the last event's seq + hash, or null when empty. */
export function headOfSnapshot(snapshot) {
  const events = snapshot?.events;
  const list = Array.isArray(events) ? events : [];
  if (!list.length) return null;
  const last = list[list.length - 1];
  if (!last || typeof last.seq !== 'number' || typeof last.hash !== 'string') return null;
  return {
    seq: last.seq,
    hash: last.hash,
    shopCreatedAt: snapshot?.shop?.createdAt ?? null,
    at: Date.now()
  };
}

export function readAnchor(storage = defaultStorage()) {
  try {
    const raw = storage?.getItem(ANCHOR_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed.seq === 'number' && typeof parsed.hash === 'string') return parsed;
  } catch { /* unreadable anchor behaves as none */ }
  return null;
}

/** Advance the anchor. Never moves backwards for the same shop. */
export function writeAnchor(head, storage = defaultStorage()) {
  if (!head) return null;
  try {
    const prev = readAnchor(storage);
    if (prev && prev.shopCreatedAt === head.shopCreatedAt && prev.seq > head.seq) return prev;
    storage?.setItem(ANCHOR_KEY, JSON.stringify(head));
    return head;
  } catch {
    memoryFallback.set(ANCHOR_KEY, head);
    return head;
  }
}

export function clearAnchor(storage = defaultStorage()) {
  try { storage?.removeItem(ANCHOR_KEY); } catch { /* ignore */ }
  memoryFallback.delete(ANCHOR_KEY);
}

/**
 * Compare a loaded snapshot against the anchor.
 * Returns { ok, reason } where reason is 'none' | 'match' | 'truncated' | 'mismatch' | 'different-shop'.
 */
export function checkAnchor(snapshot, anchor = readAnchor()) {
  if (!anchor) return { ok: true, reason: 'none' };
  const head = headOfSnapshot(snapshot);
  // A restored backup from another shop is a deliberate replace, not truncation.
  if (anchor.shopCreatedAt != null && snapshot?.shop?.createdAt != null
    && anchor.shopCreatedAt !== snapshot.shop.createdAt) {
    return { ok: true, reason: 'different-shop' };
  }
  if (!head) return anchor.seq > 0 ? { ok: false, reason: 'truncated' } : { ok: true, reason: 'match' };
  if (head.seq < anchor.seq) return { ok: false, reason: 'truncated' };
  if (head.seq === anchor.seq && head.hash !== anchor.hash) return { ok: false, reason: 'mismatch' };
  return { ok: true, reason: 'match' };
}
