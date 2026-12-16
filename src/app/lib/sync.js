// Offline-first sync foundation: snapshot exchange between devices with an
// append-only conflict policy. No server is involved — the shopkeeper moves
// a sync file (phone/WhatsApp/USB) exactly like a backup, and merges happen
// on-device. Nothing here can lose or duplicate a money event:
//
//   * Identical event ids with identical hashes are duplicates — skipped.
//   * If one chain is a prefix of the other (the normal case: one device is
//     simply ahead), the ahead snapshot fast-forwards the other. No event
//     is rewritten, reordered or re-sealed.
//   * If both sides wrote new events after a common prefix (diverged), the
//     merge REFUSES and reports both sides. The shopkeeper keeps the local
//     khata untouched and can reconcile manually (e.g. re-enter the few
//     entries) — better than silently rewriting a hash chain.
//
// Phone/PIN authentication for a future server transport stays where it
// already lives: the ledger PIN gates the encrypted snapshot on-device, and
// a sync file should be handled with the same care as a backup file.

import { verifyChain } from '../../ledger/chain.js';

export const SYNC_FORMAT = 'khatha-sathi-sync-v1';

/** Wrap a ledger exportJSON() snapshot as a portable sync payload. */
export function buildSyncPayload(snapshot, exportedAt = Date.now()) {
  return {
    format: SYNC_FORMAT,
    exportedAt,
    snapshot: JSON.parse(JSON.stringify(snapshot || {}))
  };
}

function snapshotOf(payload) {
  if (!payload || typeof payload !== 'object') return null;
  if (payload.format === SYNC_FORMAT) return payload.snapshot || null;
  // Accept a plain backup/snapshot shape too (createBackup output unwraps to this).
  if (Array.isArray(payload.events)) return payload;
  if (payload.snapshot && Array.isArray(payload.snapshot.events)) return payload.snapshot;
  return null;
}

function eventKey(event) {
  return `${event.id}:${event.hash}`;
}

/** Longest common prefix length between two sealed event lists (id+hash). */
function commonPrefix(local, remote) {
  const limit = Math.min(local.length, remote.length);
  let i = 0;
  while (i < limit && eventKey(local[i]) === eventKey(remote[i])) i += 1;
  return i;
}

function unionById(localList, remoteList) {
  const byId = new Map();
  for (const item of localList || []) byId.set(item.id, item);
  for (const item of remoteList || []) byId.set(item.id, item);
  return [...byId.values()];
}

/**
 * Plan an append-only merge of `remotePayload` into `localSnapshot`
 * (both exportJSON-shaped). Pure: returns the merged snapshot to persist
 * only for safe fast-forwards.
 */
export function planSyncMerge(localSnapshot, remotePayload) {
  const remote = snapshotOf(remotePayload);
  if (!remote || !Array.isArray(remote.events)) {
    return { status: 'invalid', reason: 'bad-payload', newEvents: 0, conflicts: [] };
  }
  const local = localSnapshot || { events: [], supplierEvents: [], customers: [], suppliers: [] };
  const localEvents = Array.isArray(local.events) ? local.events : [];
  const remoteEvents = remote.events;
  const localSup = Array.isArray(local.supplierEvents) ? local.supplierEvents : [];
  const remoteSup = Array.isArray(remote.supplierEvents) ? remote.supplierEvents : [];

  const remoteCheck = verifyChain(remoteEvents);
  if (!remoteCheck.ok) {
    return { status: 'invalid', reason: 'remote-chain', atSeq: remoteCheck.atSeq, newEvents: 0, conflicts: [] };
  }
  const localCheck = verifyChain(localEvents);
  if (!localCheck.ok) {
    return { status: 'invalid', reason: 'local-chain', atSeq: localCheck.atSeq, newEvents: 0, conflicts: [] };
  }

  const supCheck = verifyChain(remoteSup);
  if (!supCheck.ok) {
    return { status: 'invalid', reason: 'remote-supplier-chain', atSeq: supCheck.atSeq, newEvents: 0, conflicts: [] };
  }

  const prefix = commonPrefix(localEvents, remoteEvents);
  const localOnly = localEvents.length - prefix;
  const remoteOnly = remoteEvents.length - prefix;

  // Same id, different hash after the prefix = a rewritten/forked event.
  const localById = new Map(localEvents.map((e) => [e.id, e]));
  const conflicts = remoteEvents
    .filter((e) => localById.has(e.id) && localById.get(e.id).hash !== e.hash)
    .map((e) => e.id);

  if (remoteOnly === 0 && localOnly === 0) {
    return { status: 'up-to-date', newEvents: 0, conflicts };
  }
  if (remoteOnly === 0) {
    return { status: 'up-to-date', newEvents: 0, conflicts, localAhead: localOnly };
  }
  if (localOnly > 0 || conflicts.length) {
    return {
      status: 'diverged',
      newEvents: remoteOnly,
      localOnlyEvents: localOnly,
      conflicts
    };
  }

  // Fast-forward: local is a strict prefix of remote on both chains.
  const supPrefix = commonPrefix(localSup, remoteSup);
  if (localSup.length - supPrefix > 0) {
    return {
      status: 'diverged',
      newEvents: remoteOnly,
      localOnlyEvents: localSup.length - supPrefix,
      conflicts,
      reason: 'supplier-chain'
    };
  }

  const snapshot = {
    version: 1,
    shop: remote.shop || local.shop,
    customers: unionById(local.customers, remote.customers),
    suppliers: unionById(local.suppliers, remote.suppliers),
    events: remoteEvents,
    supplierEvents: remoteSup,
    extras: { ...(local.extras || {}), ...(remote.extras || {}) }
  };
  return {
    status: 'fast-forward',
    newEvents: remoteOnly,
    newSupplierEvents: remoteSup.length - supPrefix,
    conflicts: [],
    snapshot
  };
}

/* ------------------------------------------------------------------ backend mirror sync helpers */

function sameEvent(a, b) {
  return Boolean(a && b && a.id === b.id && a.hash === b.hash && a.seq === b.seq);
}

export function isPrefix(shorter, longer) {
  if (!Array.isArray(shorter) || !Array.isArray(longer) || shorter.length > longer.length) return false;
  return shorter.every((e, i) => sameEvent(e, longer[i]));
}

export function compareLogs(localEvents = [], serverEvents = []) {
  const local = localEvents || [];
  const server = serverEvents || [];
  if (local.length === server.length && isPrefix(local, server)) {
    return { action: 'equal', localCount: local.length, serverCount: server.length };
  }
  if (isPrefix(server, local)) {
    return { action: 'push', localCount: local.length, serverCount: server.length, ahead: local.length - server.length };
  }
  if (isPrefix(local, server)) {
    return { action: 'pull', localCount: local.length, serverCount: server.length, ahead: server.length - local.length };
  }
  return { action: 'conflict', localCount: local.length, serverCount: server.length };
}

/** Queued receipts that still need a delivery attempt: status queued, source receipt,
 *  and no later sent/failed follow-up for the same customer+body. */
export function queuedReceipts(messages = []) {
  const settled = new Set(
    (messages || [])
      .filter((m) => m.source === 'receipt-delivery' && (m.status === 'sent' || m.status === 'failed'))
      .map((m) => `${m.customerId}|${m.body}`)
  );
  return (messages || []).filter(
    (m) => m.source === 'receipt' && m.status === 'queued' && !settled.has(`${m.customerId}|${m.body}`)
  );
}
