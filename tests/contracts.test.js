// Phase 0 — service contracts and offline fake adapters. No network, no keys, no writes.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ASSISTANT_INTENTS,
  DATA_MODEL_VERSION,
  MESSAGE_STATUSES,
  SERVICE_CONTRACT_VERSION,
  createFakeAssistantService,
  createFakeMessagingService,
  createFakeVoiceService
} from '../src/app/lib/serviceContracts.js';

test('contracts: versions and frozen vocabularies are explicit', () => {
  assert.equal(DATA_MODEL_VERSION, 1);
  assert.equal(SERVICE_CONTRACT_VERSION, 1);
  assert.ok(ASSISTANT_INTENTS.includes('analytics_query'));
  assert.ok(ASSISTANT_INTENTS.includes('shop_health'));
  assert.deepEqual(MESSAGE_STATUSES, ['queued', 'sent', 'failed', 'blocked']);
});

test('fake voice adapter is deterministic and offline', async () => {
  const voice = createFakeVoiceService();
  assert.deepEqual(await voice.transcribe(), {
    text: '',
    language: null,
    confidence: 0,
    provider: 'fake'
  });
  assert.deepEqual(await voice.speak('hello'), { ok: true, provider: 'fake' });
});

test('fake assistant never invents a write or balance', async () => {
  const assistant = createFakeAssistantService();
  const reply = await assistant.chat({ message: 'Ramesh ka 100 udhaar likho' });
  assert.equal(reply.intent, 'clarify');
  assert.deepEqual(reply.pendingEntries, []);
  assert.equal(reply.requiresConfirmation, false);
  assert.match(reply.reply, /no ledger action was taken/);
});

test('fake messaging adapter validates and queues without sending', async () => {
  const messaging = createFakeMessagingService();
  const queued = await messaging.queueMessage({
    customerId: 'c_ramesh',
    channel: 'whatsapp',
    body: 'Your balance is due.',
    purpose: 'reminder'
  });
  assert.equal(queued.status, 'queued');
  assert.equal(queued.provider, 'fake');
  assert.equal(messaging.listQueued().length, 1);

  await assert.rejects(() => messaging.queueMessage({ body: 'x' }), /customerId is required/);
  await assert.rejects(
    () => messaging.queueMessage({ customerId: 'c_ramesh', channel: 'pigeon', body: 'x' }),
    /unsupported channel/
  );
  await assert.rejects(
    () => messaging.queueMessage({ customerId: 'c_ramesh', body: ' ' }),
    /body is required/
  );
});
