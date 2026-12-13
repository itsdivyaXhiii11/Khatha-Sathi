// PWA <-> backend mirror sync decisions. Pure functions over sealed logs.
// Both sides seal the same event history to identical hashes (chain.js and
// backend/app/ledger/chain.py are byte-compatible), so logs compare by
// (id, hash) sequence. Sync is fast-forward only:
//   equal    -> nothing to do
//   push     -> server log is a strict prefix of local (incl. empty/server-new)
//   pull     -> local log is a strict prefix of server
//   conflict -> diverged: refuse, never silently overwrite either side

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
