// Receipt delivery client: endpoint resolution, graceful offline skip, provider mapping.
import test from 'node:test';
import assert from 'node:assert/strict';

import { deliverReceipt, receiptRelayEndpoint, receiptRelayHealth } from '../src/app/lib/receiptDelivery.js';

const okResponse = (data) => ({ ok: true, status: 200, json: async () => data });

test('receipt delivery: skipped (queued-only) when no relay endpoint is configured', async () => {
  let calls = 0;
  const res = await deliverReceipt({}, { to: '9845011299', body: 'Rs 340 udhaar' }, {
    fetchImpl: async () => { calls += 1; return okResponse({ ok: true }); }
  });
  assert.equal(res.skipped, true);
  assert.equal(res.delivered, false);
  assert.equal(calls, 0);
});

test('receipt delivery: settings endpoint wins and provider id is returned', async () => {
  let seenUrl = null;
  let seenBody = null;
  const res = await deliverReceipt(
    { receiptRelayEndpoint: 'http://localhost:8787/' },
    { to: '+91 98450 11299', body: 'Rs 340 udhaar added by Demo', channel: 'whatsapp' },
    {
      fetchImpl: async (url, init) => {
        seenUrl = url;
        seenBody = JSON.parse(init.body);
        return okResponse({ ok: true, channel: 'whatsapp', providerId: 'wamid.123' });
      }
    }
  );
  assert.equal(seenUrl, 'http://localhost:8787/receipt/send');
  assert.deepEqual(seenBody, { to: '+91 98450 11299', body: 'Rs 340 udhaar added by Demo', channel: 'whatsapp' });
  assert.deepEqual(res, { delivered: true, providerId: 'wamid.123' });
});

test('receipt delivery: relay errors and network failures never throw', async () => {
  const settings = { receiptRelayEndpoint: 'http://localhost:8787' };
  const errRes = await deliverReceipt(settings, { to: '9845011299', body: 'x' }, {
    fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({ error: 'WHATSAPP_TOKEN/WHATSAPP_PHONE_ID are not set' }) })
  });
  assert.equal(errRes.delivered, false);
  assert.match(errRes.error, /WHATSAPP_TOKEN/);

  const netRes = await deliverReceipt(settings, { to: '9845011299', body: 'x' }, {
    fetchImpl: async () => { throw new Error('ECONNREFUSED'); }
  });
  assert.equal(netRes.delivered, false);
  assert.match(netRes.error, /ECONNREFUSED/);
});

test('receipt relay endpoint resolution trims trailing slashes', () => {
  assert.equal(receiptRelayEndpoint({ receiptRelayEndpoint: 'http://r:8787///' }), 'http://r:8787');
  assert.equal(receiptRelayEndpoint({}), '');
});

test('receipt relay health reports configured channels and never throws', async () => {
  const settings = { receiptRelayEndpoint: 'http://localhost:8787' };
  const ready = await receiptRelayHealth(settings, {
    fetchImpl: async (url) => {
      assert.equal(url, 'http://localhost:8787/health');
      return okResponse({ ok: true, receipts: { whatsapp: true, sms: false, whatsappTemplate: 'receipt_update' } });
    }
  });
  assert.equal(ready.ok, true);
  assert.equal(ready.configured, true);
  assert.equal(ready.whatsapp, true);
  assert.equal(ready.whatsappTemplate, 'receipt_update');

  const missing = await receiptRelayHealth(settings, {
    fetchImpl: async () => okResponse({ ok: true, receipts: { whatsapp: false, sms: false } })
  });
  assert.equal(missing.ok, true);
  assert.equal(missing.configured, false);

  const down = await receiptRelayHealth(settings, { fetchImpl: async () => { throw new Error('ECONNREFUSED'); } });
  assert.equal(down.ok, false);
  assert.match(down.error, /ECONNREFUSED/);

  const none = await receiptRelayHealth({}, { fetchImpl: async () => { throw new Error('should not fetch'); } });
  assert.equal(none.ok, false);
  assert.equal(none.error, 'no-relay');
});
