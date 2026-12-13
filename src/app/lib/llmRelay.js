// LLM draft provider for the NLU cross-check (src/nlu/llm.js contract).
//
// The deterministic parser stays authoritative: this only supplies a draft that
// schema.js validates and parse.js cross-checks against the parsed amount.
// The API key lives in the relay (scripts/voice-relay.mjs, POST /llm/parse),
// never in the browser. Off by default; deterministic-only when unconfigured.
import { relayBase } from './voice/config.js';

const DEFAULT_TIMEOUT_MS = 8_000;

function envRelayUrl() {
  try {
    return String(import.meta?.env?.VITE_LLM_RELAY_URL || '').trim().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

/** Relay base URL: Settings override wins, then VITE_LLM_RELAY_URL, then the Gnani relay default. */
export function llmRelayEndpoint(settings = {}) {
  const fromSettings = String(settings?.llmEndpoint || '').trim().replace(/\/+$/, '');
  return fromSettings || envRelayUrl() || relayBase();
}

/** Build the `(prompt) => text` function parseWithLLM expects, or null when disabled. */
export function createRelayLLM(settings = {}, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  if (!settings?.llmEnabled) return null;
  const base = llmRelayEndpoint(settings);
  if (!base) return null;
  return async (prompt) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(`${base}/llm/parse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: String(prompt) }),
        signal: controller.signal
      });
      if (!response.ok) throw new Error(`LLM relay returned ${response.status}`);
      const data = await response.json();
      if (typeof data?.text !== 'string' || !data.text) throw new Error('LLM relay returned no text');
      return data.text;
    } finally {
      clearTimeout(timer);
    }
  };
}
