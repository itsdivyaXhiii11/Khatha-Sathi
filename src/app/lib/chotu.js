// Local Chotu companion client. The browser never receives API keys; only this loopback
// service sees them. All ledger data sent here stays on the same machine.

export const DEFAULT_CHOTU_ENDPOINT = 'http://127.0.0.1:8790';
const REQUEST_TIMEOUT_MS = 35_000;

export function chotuEndpoint(settings) {
  return String(settings?.chotuEndpoint || DEFAULT_CHOTU_ENDPOINT).trim().replace(/\/+$/, '');
}

export function chotuLanguage(language) {
  return { hi: 'Hindi', kn: 'Kannada', en: 'English' }[language] || 'Hindi';
}

// Multiple surfaces (app voice overlay, readback, Chotu orb/takeover) can hold
// the mic at once. Track them per source so one closing never resumes the wake
// listener while another voice flow is still active.
const voiceSources = new Set();
let lastVoiceActive = null;

/** Publish "a voice flow holds the mic" so the wake listener pauses (one recogniser at a time). */
export function publishVoiceActive(active, source = 'default') {
  try {
    if (active) voiceSources.add(source);
    else voiceSources.delete(source);
    const overall = voiceSources.size > 0;
    if (overall === lastVoiceActive && window.__ksVoiceActive === overall) return;
    lastVoiceActive = overall;
    window.__ksVoiceActive = overall;
    window.dispatchEvent(new CustomEvent('khatha:voice-state', { detail: { active: overall } }));
  } catch { /* ignore */ }
}

export function chotuVoiceLanguage(language) {
  return { hi: 'hi-IN', kn: 'kn-IN', en: 'en-IN' }[language] || 'hi-IN';
}

async function request(settings, path, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeout || REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`${chotuEndpoint(settings)}${path}`, {
      method: options.method || 'GET',
      headers: options.body instanceof FormData ? undefined : options.body ? { 'Content-Type': 'application/json' } : undefined,
      body: options.body instanceof FormData ? options.body : options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal
    });
    if (!response.ok) {
      let detail = '';
      try {
        const payload = await response.json();
        detail = typeof payload?.detail === 'string' ? payload.detail : '';
      } catch { /* use status text */ }
      throw new Error(detail || `Chotu service returned ${response.status}`);
    }
    return response;
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('Chotu service timed out');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function chotuHealth(settings) {
  const response = await request(settings, '/health', { timeout: 4_000 });
  return response.json();
}

export async function chotuChat(settings, { sessionId, message, language, ledger }) {
  const response = await request(settings, '/api/chat', {
    method: 'POST',
    body: { session_id: sessionId, message, language: chotuLanguage(language), ledger }
  });
  return response.json();
}

export async function chotuAckCommit(settings, sessionId, reply) {
  const response = await request(settings, '/api/ack-commit', {
    method: 'POST',
    body: { session_id: sessionId, reply }
  });
  return response.json();
}

export async function chotuReset(settings, sessionId) {
  const response = await request(settings, '/api/session/reset', {
    method: 'POST',
    body: { session_id: sessionId }
  });
  return response.json();
}

export async function chotuTranscribe(settings, blob) {
  const form = new FormData();
  form.append('audio', blob, `chotu-${Date.now()}.webm`);
  const response = await request(settings, '/api/audio/transcribe', {
    method: 'POST',
    body: form,
    timeout: 75_000
  });
  return response.json();
}

export async function chotuSpeak(settings, text, language) {
  const response = await request(settings, '/api/audio/speak', {
    method: 'POST',
    body: { text, language: chotuVoiceLanguage(language) },
    timeout: 75_000
  });
  return response.blob();
}

export async function chotuVoiceStatus(settings) {
  const response = await request(settings, '/api/voice/status', { timeout: 4_000 });
  return response.json();
}

export async function chotuVerifyVoice(settings, blob) {
  const form = new FormData();
  form.append('audio', blob, `verify-${Date.now()}.webm`);
  const response = await request(settings, '/api/voice/verify', {
    method: 'POST',
    body: form,
    timeout: 75_000
  });
  return response.json();
}

export async function chotuEnrollVoice(settings, blobs) {
  const form = new FormData();
  blobs.forEach((blob, index) => form.append('samples', blob, `sample-${index}.webm`));
  const response = await request(settings, '/api/voice/enroll', {
    method: 'POST',
    body: form,
    timeout: 180_000
  });
  return response.json();
}

/* ---- Paytm MCP (official Paytm server, OAuth handled by the local service) ---- */

export async function chotuPaytmStatus(settings) {
  const response = await request(settings, '/api/paytm/status', { timeout: 6_000 });
  return response.json();
}

export async function chotuPaytmConnect(settings) {
  const response = await request(settings, '/api/paytm/connect', { method: 'POST', timeout: 20_000 });
  return response.json();
}

export async function chotuPaytmDisconnect(settings) {
  const response = await request(settings, '/api/paytm/disconnect', { method: 'POST', timeout: 6_000 });
  return response.json();
}

export async function chotuPaytmTools(settings) {
  const response = await request(settings, '/api/paytm/tools', { timeout: 20_000 });
  return response.json();
}

export async function chotuPaytmCall(settings, name, args = {}) {
  const response = await request(settings, '/api/paytm/tools/call', {
    method: 'POST',
    body: { name, arguments: args },
    timeout: 45_000
  });
  return response.json();
}

/** Send only the fields Chotu needs. No notes, transcripts, phone numbers, or receipts. */
export function ledgerSnapshot(customers = [], events = [], totals = {}) {
  return {
    totals: {
      outstanding: Number(totals.outstanding) || 0,
      debtors: Number(totals.debtors) || 0
    },
    customers: customers.slice(0, 2_000).map((customer) => ({
      id: String(customer.id),
      name: String(customer.name || '').slice(0, 120),
      aliases: (customer.aliases || []).map((alias) => String(alias).slice(0, 80)).slice(0, 10),
      balance: Number(customer.balance) || 0
    })),
    events: events.slice(-1_000).map((event) => ({
      id: String(event.id || ''),
      type: event.type,
      at: event.at,
      data: {
        customerId: event.data?.customerId,
        amount: event.data?.amount
      }
    }))
  };
}

export function speakable(text) {
  return String(text || '').trim().slice(0, 2_000);
}

/** Offline wake-word status from the local Chotu service. */
export async function chotuWakeStatus(settings) {
  const response = await request(settings, '/api/wakeword/status');
  return response.json();
}

/** Score one 16 kHz mono PCM16 chunk locally. Audio is not stored server-side. */
export async function chotuWakeDetect(settings, pcmBytes) {
  const response = await fetch(`${chotuEndpoint(settings)}/api/wakeword/detect`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream' },
    body: pcmBytes
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}
