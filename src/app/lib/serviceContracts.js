// Phase 0 service contracts and fake adapters.
//
// The frontend talks to narrow service interfaces instead of vendor SDKs or raw
// environment variables. Production adapters will call the server-side relay /
// assistant service; fake adapters let UI work and tests run offline with no
// keys, no network, and no surprise writes.

export const SERVICE_CONTRACT_VERSION = 1;
export const DATA_MODEL_VERSION = 1;

/** Assistant intents the frontend is allowed to receive. Money math stays local/deterministic. */
export const ASSISTANT_INTENTS = Object.freeze([
  'add_credit',
  'record_payment',
  'check_balance',
  'customer_history',
  'shop_health',
  'analytics_query',
  'dispute_open',
  'confirm',
  'cancel',
  'correct',
  'clarify',
  'unknown'
]);

export const MESSAGE_CHANNELS = Object.freeze(['whatsapp', 'sms', 'print', 'call']);

/** Current ledger `message` statuses (frozen v1). Delivery webhooks are additive later. */
export const MESSAGE_STATUSES = Object.freeze(['queued', 'sent', 'failed', 'blocked']);

/** Future delivery lifecycle for the WhatsApp adapter contract. */
export const DELIVERY_STATUSES = Object.freeze([
  'draft',
  'queued',
  'sent',
  'delivered',
  'read',
  'failed',
  'blocked'
]);

const cleanText = (value, max = 500) => String(value ?? '').trim().slice(0, max);

/**
 * Deterministic offline voice adapter for UI development and tests.
 * It never touches the network and never pretends to transcribe real audio.
 */
export function createFakeVoiceService() {
  return Object.freeze({
    provider: 'fake',
    async transcribe() {
      return { text: '', language: null, confidence: 0, provider: 'fake' };
    },
    async speak() {
      return { ok: true, provider: 'fake' };
    }
  });
}

/**
 * Deterministic offline assistant adapter.
 * It always clarifies instead of inventing an intent, balance, or write.
 */
export function createFakeAssistantService() {
  return Object.freeze({
    provider: 'fake',
    async chat({ message } = {}) {
      const text = cleanText(message, 1000);
      return {
        intent: 'clarify',
        reply: text
          ? 'Fake assistant: service contract received the message; no ledger action was taken.'
          : 'Please say a khata command or question.',
        entries: [],
        pendingEntries: [],
        requiresConfirmation: false,
        provider: 'fake'
      };
    }
  });
}

let fakeMessageSeq = 0;

/**
 * Deterministic offline messaging adapter.
 * Validates the frozen message shape and queues locally in memory; it never sends.
 */
export function createFakeMessagingService() {
  const queued = [];
  return Object.freeze({
    provider: 'fake',
    async queueMessage({ customerId, channel = 'whatsapp', body, purpose } = {}) {
      const cleanBody = cleanText(body);
      if (!customerId) throw new Error('customerId is required');
      if (!MESSAGE_CHANNELS.includes(channel)) throw new Error(`unsupported channel: ${channel}`);
      if (!cleanBody) throw new Error('body is required');
      const message = {
        id: `fake_msg_${++fakeMessageSeq}`,
        customerId: String(customerId),
        channel,
        body: cleanBody,
        purpose: purpose ? cleanText(purpose, 40) : undefined,
        status: 'queued',
        provider: 'fake'
      };
      queued.push(message);
      return { ...message };
    },
    listQueued() {
      return queued.map((message) => ({ ...message }));
    }
  });
}

/** Contract objects consumed by future production adapters. */
export const SERVICE_CONTRACTS = Object.freeze({
  voice: Object.freeze(['transcribe', 'speak']),
  assistant: Object.freeze(['chat']),
  messaging: Object.freeze(['queueMessage', 'listQueued']),
  analytics: Object.freeze(['query'])
});
