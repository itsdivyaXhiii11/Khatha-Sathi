// Receipt delivery via the local relay (scripts/voice-relay.mjs POST /receipt/send).
// Provider keys stay on the relay server. When no relay endpoint is configured the
// receipt stays `queued` in the ledger (the Phase 9 offline behaviour) — delivery is
// only attempted when an endpoint is set, and failures never throw into the commit path.
import { relayBase } from './voice/config.js';

const DEFAULT_TIMEOUT_MS = 8_000;

function envRelayUrl() {
  try {
    return String(import.meta?.env?.VITE_RECEIPT_RELAY_URL || '').trim().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

/** Relay base URL: Settings override, then VITE_RECEIPT_RELAY_URL, then the voice-relay default. */
export function receiptRelayEndpoint(settings = {}) {
  const fromSettings = String(settings?.receiptRelayEndpoint || '').trim().replace(/\/+$/, '');
  return fromSettings || envRelayUrl() || relayBase();
}

/**
 * Try to deliver one receipt.
 * @returns {Promise<{delivered:boolean, skipped?:boolean, providerId?:string|null, error?:string}>}
 * Never throws.
 */
export async function deliverReceipt(settings = {}, { to, body, channel = 'whatsapp' } = {}, { timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = fetch } = {}) {
  const base = receiptRelayEndpoint(settings);
  if (!base) return { delivered: false, skipped: true };
  if (!to || !body) return { delivered: false, skipped: true };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`${base}/receipt/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: String(to), body: String(body), channel }),
      signal: controller.signal
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data?.ok !== true) {
      const detail = data?.detail ? `: ${String(data.detail).slice(0, 160)}` : '';
      return { delivered: false, error: `${data?.error || `HTTP ${response.status}`}${detail}` };
    }
    return { delivered: true, providerId: data.providerId || null, ...(data.mode ? { mode: data.mode } : {}) };
  } catch (err) {
    return { delivered: false, error: err?.name === 'AbortError' ? 'timeout' : String(err?.message || err) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Ask the relay whether WhatsApp/SMS delivery is ready (keys configured).
 * Never throws; returns `{ok:false, error}` when the relay is unreachable.
 */
export async function receiptRelayHealth(settings = {}, { timeoutMs = 4_000, fetchImpl = fetch } = {}) {
  const base = receiptRelayEndpoint(settings);
  if (!base) return { ok: false, configured: false, error: 'no-relay' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`${base}/health`, { signal: controller.signal });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data?.ok !== true) return { ok: false, configured: false, error: `HTTP ${response.status}` };
    const receipts = data.receipts || {};
    return {
      ok: true,
      configured: Boolean(receipts.whatsapp || receipts.sms),
      whatsapp: Boolean(receipts.whatsapp),
      sms: Boolean(receipts.sms),
      whatsappTemplate: receipts.whatsappTemplate || null
    };
  } catch (err) {
    return { ok: false, configured: false, error: err?.name === 'AbortError' ? 'timeout' : String(err?.message || err) };
  } finally {
    clearTimeout(timer);
  }
}
