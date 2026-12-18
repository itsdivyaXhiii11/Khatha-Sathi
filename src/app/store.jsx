import { clearMetrics } from './lib/metrics.js';
import { verifyChain } from '../ledger/chain.js';
import { compareLogs, queuedReceipts } from './lib/sync.js';
import { deliverReceipt } from './lib/receiptDelivery.js';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { createLedger, DEFAULT_SHOP, STORAGE_KEY } from '../ledger/api.js';
import { buildDemoLedger, DEMO_PIN, DEMO_SHOP_NAME } from './lib/demoData.js';
import { loadSettings, saveSettings, resetSettings, isPinSet, verifyPin, hashPin, DEFAULT_SETTINGS } from './lib/settings.js';
import { mergeCustomerRows } from './lib/format.js';
import { clearLedgerStorage, getLedgerMeta, loadLedgerSnapshot, saveLedgerSnapshot } from './lib/secureStore.js';
import { storageErrorKey } from './lib/storage.js';
import { headOfSnapshot, writeAnchor, checkAnchor, clearAnchor } from './lib/anchor.js';
import {
  DEFAULT_CREDIT_CONFIG, mergeCreditConfig, settlementFigures, settlementValidUntil,
  settlementMessage, settlementStatus, SETTLEMENT_TRANSITIONS
} from './lib/credit.js';

const AppContext = createContext(null);

const demoFromUrl = () => {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('demo') === '1';
};

function emptySeed(shopName) {
  return {
    version: 1,
    shop: { ...DEFAULT_SHOP, name: shopName || DEFAULT_SHOP.name, createdAt: Date.now() },
    customers: [],
    suppliers: [],
    events: [],
    supplierEvents: []
  };
}

function makeLedger(initial, settings) {
  const seed = initial || emptySeed(settings?.shopName);
  const ledger = createLedger({
    shop: seed.shop,
    customers: seed.customers,
    suppliers: seed.suppliers,
    events: seed.events,
    supplierEvents: seed.supplierEvents,
    extras: seed.extras || {}
  });
  if (settings?.shopName && ledger.shop.name !== settings.shopName) {
    try { ledger.updateShop({ name: settings.shopName, language: settings.language }); } catch { /* keep default */ }
  }
  return ledger;
}

function loadSyncPlain() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    return Array.isArray(data?.events) ? data : null;
  } catch { return null; }
}

export function AppProvider({ children }) {
  const demo = useMemo(demoFromUrl, []);
  const [settings, setSettings] = useState(() =>
    demo
      ? { ...DEFAULT_SETTINGS, onboarded: true, tutorialDone: true, language: 'hi', shopName: DEMO_SHOP_NAME, pinHash: hashPin(DEMO_PIN) }
      : loadSettings()
  );

  const [ledger, setLedger] = useState(null);
  const ledgerRef = useRef(null);
  const [ready, setReady] = useState(false);
  const [version, setVersion] = useState(0);
  const [locked, setLocked] = useState(() => isPinSet(settings));
  const [needsPin, setNeedsPin] = useState(() => isPinSet(settings));
  const [storageWarning, setStorageWarning] = useState('');
  const [pendingWrites, setPendingWrites] = useState(0);
  const [lastSavedAt, setLastSavedAt] = useState(0);
  const [toast, setToast] = useState(null);
  const toastTimer = useRef(null);
  const pinRef = useRef(null); // in-memory only
  // Persistence is async (WebCrypto + IDB). Serialize writes so an older snapshot can never
  // land after a newer one and silently roll the ledger back.
  const saveQueueRef = useRef(Promise.resolve());

  // Serialize writes and report failures instead of silently losing the latest entries.
  // pendingWrites/lastSavedAt power the offline queue indicator in the app bar.
  const persistSnapshot = useCallback((snapshot, pin = null) => {
    setPendingWrites((count) => count + 1);
    const write = saveQueueRef.current
      .catch(() => {})
      .then(() => saveLedgerSnapshot(snapshot, { pin }))
      .then((result) => {
        setLastSavedAt(Date.now());
        return result;
      })
      .catch((error) => {
        setStorageWarning(storageErrorKey(error));
        return null;
      })
      .finally(() => {
        setPendingWrites((count) => Math.max(0, count - 1));
      });
    saveQueueRef.current = write;
    return write;
  }, []);

  // Boot: load ledger (encrypted or plain)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (demo) {
        const l = buildDemoLedger();
        if (cancelled) return;
        ledgerRef.current = l;
        setLedger(l);
        // Demo data is mock and never persisted. The PIN screen is shown with 1234.
        setLocked(true);
        setNeedsPin(true);
        setReady(true);
        return;
      }

      // If there is an encrypted ledger, wait for PIN unlock.
      let encrypted = false;
      try {
        const meta = await getLedgerMeta();
        encrypted = Boolean(meta?.encrypted);
      } catch (error) { setStorageWarning(storageErrorKey(error)); }

      if (encrypted || isPinSet(settings)) {
        // Check if encrypted blob actually exists
        try {
          const loaded = await loadLedgerSnapshot({ pin: null });
          if (loaded?.encrypted) {
            // encrypted but no pin provided
            if (!cancelled) { setNeedsPin(true); setLocked(true); setReady(true); }
            return;
          }
          // plain snapshot exists but PIN is set -> load plain (migration case), will encrypt on next save after unlock
          if (loaded?.data) {
            if (!cancelled) { setNeedsPin(true); setLocked(true); setReady(true); }
            return;
          }
        } catch (err) {
          if (err?.message === 'PIN_REQUIRED') {
            if (!cancelled) { setNeedsPin(true); setLocked(true); setReady(true); }
            return;
          }
        }
        // PIN set but no data at all
        if (!cancelled) { setNeedsPin(true); setLocked(isPinSet(settings)); setReady(true); }
        // If no encrypted blob and PIN is set but we have plain data, still require unlock.
        return;
      }

      // No PIN/encryption: load plain
      try {
        const loaded = await loadLedgerSnapshot({});
        const data = loaded?.data || loadSyncPlain() || emptySeed(settings.shopName);
        const l = makeLedger(data, settings);
        if (cancelled) return;
        ledgerRef.current = l;
        setLedger(l);
        // Migrate legacy localStorage to IDB
        persistSnapshot(l.exportJSON());
      } catch (error) {
        setStorageWarning(storageErrorKey(error));
        const l = makeLedger(emptySeed(settings.shopName), settings);
        if (cancelled) return;
        ledgerRef.current = l;
        setLedger(l);
      }
      if (!cancelled) { setLocked(false); setNeedsPin(false); setReady(true); }
    })();
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demo]);

  // Anchor check on load: a truncated/replaced chain head vs the last saved anchor.
  useEffect(() => {
    if (!ledger || demo) return;
    const result = checkAnchor(ledger.exportJSON());
    if (!result.ok) setStorageWarning('storage.tampered');
  }, [ledger, demo]);

  // Subscribe/persist
  useEffect(() => {
    if (!ledger) return;
    const unsubscribe = ledger.subscribe((payload) => {
      if (payload?.kind !== 'noop') {
        setVersion((v) => v + 1);
        if (!demo) {
          const pin = pinRef.current;
          const snapshot = ledger.exportJSON();
          persistSnapshot(snapshot, pin || null).then((saved) => {
            if (saved) writeAnchor(headOfSnapshot(snapshot));
          });
        }
      }
    });
    return unsubscribe;
  }, [ledger, demo]);

  useEffect(() => {
    if (!demo && !saveSettings(settings)) setStorageWarning('storage.private');
    document.documentElement.lang = settings.language;
    if (settings.largeText) document.documentElement.setAttribute('data-large', '');
    else document.documentElement.removeAttribute('data-large');
  }, [settings, demo]);

  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const notify = useCallback((message, tone = 'ok') => {
    clearTimeout(toastTimer.current);
    setToast({ id: Date.now(), message, tone });
    toastTimer.current = setTimeout(() => setToast(null), 2800);
  }, []);

  const updateSettings = useCallback((patch) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      // When a new PIN is set and ledger is loaded, re-persist encrypted.
      if (patch.pinHash && !prev.pinHash && ledgerRef.current && pinRef.current) {
        // pinRef already holds current pin
      }
      return next;
    });
  }, []);

  const setLanguage = useCallback((language) => {
    setSettings((prev) => ({ ...prev, language }));
    try { ledgerRef.current?.updateShop({ language }); } catch { /* metadata only */ }
  }, []);

  const completeOnboarding = useCallback(async (patch) => {
    const pin = patch?.pin || null;
    const safePatch = { ...patch };
    delete safePatch.pin; // never persist raw PIN
    const next = { ...settings, ...safePatch, onboarded: true, tutorialDone: true };
    setSettings(next);
    if (pin) pinRef.current = pin;
    if (!ledgerRef.current) {
      const loaded = await loadLedgerSnapshot({ pin: pin || undefined }).catch(() => ({ data: null }));
      const l = makeLedger(loaded?.data || emptySeed(next.shopName), next);
      ledgerRef.current = l;
      setLedger(l);
      await persistSnapshot(l.exportJSON(), pin || null);
    } else if (next?.shopName) {
      try { ledgerRef.current.updateShop({ name: next.shopName, language: next.language }); } catch { /* keep default */ }
      if (!demo) await persistSnapshot(ledgerRef.current.exportJSON(), pinRef.current || null);
    }
    setLocked(false);
    setNeedsPin(Boolean(next.pinHash));
  }, [settings, demo]);

  /* ---- derived data ---- */
  const balances = useMemo(() => (ledger ? ledger.getBalances() : []), [ledger, version]);
  const allProfiles = useMemo(() => (ledger ? ledger.getCustomers() : []), [ledger, version]);
  const customers = useMemo(
    () => mergeCustomerRows(allProfiles.filter((c) => !c.mergedInto && !c.removedAt), balances),
    [allProfiles, balances]
  );
  const totals = useMemo(() => (ledger ? ledger.getTotals() : { outstanding: 0, advances: 0, net: 0, debtors: 0, customers: 0 }), [ledger, version]);
  const ageing = useMemo(() => (ledger ? ledger.getAgeing() : {}), [ledger, version]);
  const events = useMemo(() => (ledger ? ledger.getEvents() : []), [ledger, version]);
  const profileById = useMemo(() => new Map(allProfiles.map((c) => [c.id, c])), [allProfiles]);

  /* ---- writes ---- */
  const isStaffActive = Boolean(settings.staffMode && settings.staffName?.trim());

  const append = useCallback((type, data, opts = {}) => {
    const staff = isStaffActive ? settings.staffName.trim() : null;
    return ledgerRef.current.append(type, data, { ...opts, actor: opts?.actor ?? staff ?? 'owner' });
  }, [settings.staffMode, settings.staffName]);
  const undo = useCallback((eventId, reason = 'Undo from the app') => ledgerRef.current.append('undo', { targetId: eventId, reason }), []);
  const addCustomer = useCallback((payload) => ledgerRef.current.addCustomer(payload), []);
  const updateCustomer = useCallback((id, patch) => ledgerRef.current.updateCustomer(id, patch), []);
  const mergeCustomers = useCallback((payload) => ledgerRef.current.mergeCustomers(payload), []);
  const removeCustomer = useCallback((idOrPayload, opts = {}) => {
    const id = typeof idOrPayload === 'object' ? idOrPayload.id : idOrPayload;
    const o = typeof idOrPayload === 'object' ? { ...idOrPayload, ...opts } : opts;
    return ledgerRef.current.removeCustomer(id, o);
  }, []);
  const restoreCustomer = useCallback((id) => ledgerRef.current.restoreCustomer(id), []);
  const anonymizeCustomer = useCallback((id, opts = {}) => ledgerRef.current.anonymizeCustomer(id, opts), []);
  const verify = useCallback(() => (ledgerRef.current ? ledgerRef.current.verify() : { ok: true, shop: { checked: 0 }, suppliers: { checked: 0 } }), []);
  const exportJSON = useCallback(() => (ledgerRef.current ? ledgerRef.current.exportJSON() : emptySeed(settings.shopName)), [settings.shopName]);
  const toCSV = useCallback(() => (ledgerRef.current ? ledgerRef.current.toCSV() : ''), []);

  /**
   * Backend mirror sync (optional, off unless syncUrl is set).
   * The PWA is the writer; the server mirrors the sealed log fast-forward
   * only. Divergent logs are refused — never silently overwritten.
   * Pull path: server is strictly ahead -> rebuild local ledger from the
   * server chain (supplier khata stays local) and reload.
   * @returns {Promise<{action:string, skipped?:boolean, added?:number, ahead?:number}>}
   */
  const syncBackend = useCallback(async (overrides = {}) => {
    const base = String(overrides.syncUrl ?? settings.syncUrl ?? '').trim().replace(/\/+$/, '');
    if (!base || demo || !ledgerRef.current) return { action: 'skipped' };
    const shopId = String(overrides.syncShopId ?? settings.syncShopId ?? '').trim() || ledgerRef.current.shop.id;
    const getJson = async (path) => {
      const r = await fetch(`${base}${path}`);
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    };
    const localEvents = ledgerRef.current.getEvents();
    const serverEvents = (await getJson(`/api/shops/${encodeURIComponent(shopId)}/events`)) || [];
    if (serverEvents.length) {
      const verdict = verifyChain(serverEvents);
      if (!verdict.ok) throw new Error(`SERVER_CHAIN_BROKEN:${verdict.atSeq}`);
    }
    const cmp = compareLogs(localEvents, serverEvents);
    if (cmp.action === 'conflict') throw new Error('SYNC_CONFLICT');
    const stampSync = () => setSettings((prev) => ({ ...prev, lastSyncAt: Date.now() }));
    if (cmp.action === 'equal') {
      stampSync();
      return { action: 'equal' };
    }
    if (cmp.action === 'push') {
      const r = await fetch(`${base}/api/shops/${encodeURIComponent(shopId)}/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shop: { name: ledgerRef.current.shop.name, language: ledgerRef.current.shop.language },
          customers: ledgerRef.current.getCustomers(),
          events: localEvents
        })
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data?.error?.code || `HTTP ${r.status}`);
      stampSync();
      return { action: 'push', added: data.added ?? cmp.ahead };
    }
    // pull: server strictly ahead
    const serverShop = await getJson(`/api/shops/${encodeURIComponent(shopId)}`);
    const serverCustomers = (await getJson(`/api/shops/${encodeURIComponent(shopId)}/customers?include_removed=true`)) || [];
    const currentExtras = ledgerRef.current.getExtras();
    const currentSuppliers = ledgerRef.current.exportJSON();
    const restored = createLedger({
      shop: {
        id: serverShop?.id || shopId,
        name: serverShop?.name || ledgerRef.current.shop.name,
        language: serverShop?.language || ledgerRef.current.shop.language,
        currency: serverShop?.currency || 'INR',
        createdAt: serverShop?.created_at || 0
      },
      customers: serverCustomers.map((c) => ({
        id: c.id,
        name: c.name,
        phone: c.phone || null,
        aliases: c.aliases || [],
        createdAt: c.created_at || 0,
        ...(c.archived_at ? { removedAt: c.archived_at } : {}),
        ...(c.archived_at && /^Anonymized /.test(c.name || '') ? { anonymizedAt: c.archived_at } : {})
      })),
      events: serverEvents,
      suppliers: currentSuppliers.suppliers || [],
      supplierEvents: currentSuppliers.supplierEvents || [],
      extras: currentExtras
    });
    await saveLedgerSnapshot(restored.exportJSON(), { pin: pinRef.current || null });
    stampSync();
    setTimeout(() => { try { window.location.reload(); } catch { /* reload is best-effort */ } }, 50);
    return { action: 'pull', ahead: cmp.ahead };
  }, [settings.syncUrl, settings.syncShopId, demo]);

  // Auto-sync on launch / reconnect / focus (guarded against loops, but a failed
  // offline attempt never blocks the retry when the network comes back).
  const lastAutoSyncRef = useRef(0);
  const syncInFlightRef = useRef(false);
  useEffect(() => {
    if (!ready || locked || demo || !settings.autoSync || !settings.syncUrl) return undefined;
    const attempt = (force = false) => {
      if (syncInFlightRef.current) return;
      const now = Date.now();
      if (!force && now - lastAutoSyncRef.current < 60_000) return;
      lastAutoSyncRef.current = now;
      syncInFlightRef.current = true;
      syncBackend()
        .catch(() => { lastAutoSyncRef.current = 0; /* local data stays safe; retry later */ })
        .finally(() => { syncInFlightRef.current = false; });
    };
    attempt(true);
    const onOnline = () => attempt(true);
    const onFocus = () => attempt();
    const onVisible = () => { if (document.visibilityState === 'visible') attempt(); };
    window.addEventListener('online', onOnline);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(() => {
      if (typeof navigator === 'undefined' || navigator.onLine) attempt();
    }, 60_000);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(timer);
    };
  }, [ready, locked, demo, settings.autoSync, settings.syncUrl, syncBackend]);

  /** Drain the queued-receipt backlog through the relay (never throws). */
  const sendQueuedReceipts = useCallback(async () => {
    const counts = { sent: 0, failed: 0, skipped: 0 };
    if (!ledgerRef.current) return counts;
    const pending = queuedReceipts(ledgerRef.current.getMessages());
    const byId = new Map(ledgerRef.current.getCustomers().map((c) => [c.id, c]));
    for (const m of pending) {
      const customer = byId.get(m.customerId);
      if (!customer?.phone) { counts.skipped += 1; continue; }
      const res = await deliverReceipt(settings, { to: customer.phone, body: m.body, channel: m.channel || 'whatsapp' });
      if (res.skipped) { counts.skipped += 1; continue; }
      try {
        ledgerRef.current.append('message', {
          customerId: m.customerId, channel: m.channel || 'whatsapp', body: m.body,
          status: res.delivered ? 'sent' : 'failed', source: 'receipt-delivery',
          ...(res.providerId ? { externalRef: String(res.providerId).slice(0, 80) } : {})
        });
      } catch { /* keep draining */ }
      if (res.delivered) counts.sent += 1; else counts.failed += 1;
    }
    return counts;
  }, [settings]);

  /**
   * Phase 9 — trust layer.
   * Receipts: after a credit, if the owner consented (settings.receiptsEnabled) and the
   * customer has not opted out, record a message event (queued — no backend in this
   * offline build) and log it in the consent log. Never throws; returns the message event or null.
   */
  const sendReceipt = useCallback(({ customerId, amount }) => {
    try {
      if (!settings.receiptsEnabled) return null;
      if (settings.receiptOptOut?.includes(customerId)) return null;
      const customer = (ledgerRef.current ? ledgerRef.current.getCustomers() : []).find((c) => c.id === customerId);
      if (!customer) return null;
      const channel = settings.receiptChannel || 'whatsapp';
      const shop = settings.shopName || '—';
      const row = (ledgerRef.current.getBalances() || []).find((r) => r.customerId === customerId);
      const balance = row ? Math.max(Number(row.balance) || 0, 0) : null;
      const when = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
      const body = [
        `${shop} — ${customer.name} ji`,
        `₹${Number(amount).toLocaleString('en-IN')} udhaar added.`,
        balance != null ? `Total balance: ₹${balance.toLocaleString('en-IN')}.` : null,
        `Date: ${when}.`,
        'Dhanyavaad!'
      ].filter(Boolean).join(' ').slice(0, 500);
      const ev = ledgerRef.current.append('message', {
        customerId, channel, body, status: 'queued', source: 'receipt', purpose: 'receipt'
      });
      const entry = { at: Date.now(), action: 'receipt-queued', customerId, channel, messageId: ev.id, body };
      setSettings((prev) => ({
        ...prev,
        consentLog: [...(prev.consentLog || []).slice(-59), entry]
      }));
      // Real delivery attempt when a relay endpoint is configured and we have a number.
      // Fire-and-forget: the outcome is appended as a follow-up message event
      // (sent/failed with the provider id in externalRef); never blocks the commit.
      if (customer.phone) {
        deliverReceipt(settings, { to: customer.phone, body, channel }).then((res) => {
          if (res.skipped || !ledgerRef.current) return;
          try {
            ledgerRef.current.append('message', {
              customerId, channel, body,
              status: res.delivered ? 'sent' : 'failed',
              source: 'receipt-delivery', purpose: 'receipt',
              ...(res.providerId ? { externalRef: String(res.providerId).slice(0, 80) } : {})
            });
            setSettings((prev) => ({
              ...prev,
              consentLog: [...(prev.consentLog || []).slice(-59), {
                at: Date.now(),
                action: res.delivered ? 'receipt-sent' : 'receipt-failed',
                customerId, channel, messageId: ev.id, body,
                note: res.delivered ? (res.providerId || '') : (res.error || '')
              }]
            }));
          } catch { /* delivery outcome must never break the ledger */ }
        }).catch(() => {});
      }
      return ev;
    } catch {
      return null;
    }
  }, [settings]);

  /**
   * Send one WhatsApp/SMS message to a customer through the relay and record the
   * real outcome (queued → sent/failed). Used by the notification centre composer
   * and available to any screen. Never throws.
   */
  const sendWhatsAppMessage = useCallback(async ({ customerId, body, purpose = 'receipt', channel = 'whatsapp' }) => {
    try {
      if (!ledgerRef.current) return { queued: false, delivered: false, error: 'ledger-missing' };
      const customer = ledgerRef.current.getCustomers().find((c) => c.id === customerId);
      if (!customer) return { queued: false, delivered: false, error: 'customer-missing' };
      const text = String(body || '').trim().slice(0, 500);
      if (!text) return { queued: false, delivered: false, error: 'empty-body' };
      const safePurpose = ['receipt', 'reminder', 'statement'].includes(purpose) ? purpose : 'receipt';
      const ev = ledgerRef.current.append('message', {
        customerId, channel, body: text, status: 'queued',
        source: safePurpose === 'receipt' ? 'receipt' : 'notification-centre', purpose: safePurpose
      });
      if (!customer.phone) return { queued: true, delivered: false, skipped: true, messageId: ev.id };
      const res = await deliverReceipt(settings, { to: customer.phone, body: text, channel });
      if (res.skipped) return { queued: true, delivered: false, skipped: true, messageId: ev.id };
      try {
        ledgerRef.current.append('message', {
          customerId, channel, body: text,
          status: res.delivered ? 'sent' : 'failed',
          source: 'receipt-delivery', purpose: safePurpose,
          ...(res.providerId ? { externalRef: String(res.providerId).slice(0, 80) } : {})
        });
        setSettings((prev) => ({
          ...prev,
          consentLog: [...(prev.consentLog || []).slice(-59), {
            at: Date.now(),
            action: res.delivered ? 'message-sent' : 'message-failed',
            customerId, channel, messageId: ev.id, body: text, purpose: safePurpose,
            note: res.delivered ? (res.providerId || '') : (res.error || '')
          }]
        }));
      } catch { /* delivery outcome must never break the ledger */ }
      return { queued: true, delivered: Boolean(res.delivered), error: res.error || null, messageId: ev.id };
    } catch (error) {
      return { queued: false, delivered: false, error: String(error?.message || error) };
    }
  }, [settings]);

  /** Phase 9 — dispute the event. Returns the dispute event. Throws if target invalid. */
  const disputeEvent = useCallback(({ targetId, reason, source, channel } = {}) => {
    return ledgerRef.current.append('dispute', { targetId, reason, source, channel });
  }, []);

  /** Phase 9 — resolve a confirmed/dismissed dispute. */
  const resolveDispute = useCallback(({ disputeEventId, action = 'confirm' } = {}) => {
    return ledgerRef.current.append('resolve', { targetId: disputeEventId, action });
  }, []);

  const getOpenDisputes = useCallback(() => (ledgerRef.current ? ledgerRef.current.getOpenDisputes() : []), [version]);
  const getDisputes = useCallback(() => (ledgerRef.current ? ledgerRef.current.getDisputes() : []), [version]);
  const isDisputed = useCallback((eventId) => (ledgerRef.current ? ledgerRef.current.isDisputed(eventId) : false), [version]);
  const getMessages = useCallback(() => (ledgerRef.current ? ledgerRef.current.getMessages() : []), [version]);

  /* ---- Phase 13: credit intelligence settings + settlement offers ----
   * Stored in ledger extras (inside the encrypted snapshot), not the chain.
   * Settling an offer writes ordinary payment + writeoff events, exactly
   * like the Python backend. */
  const extras = useMemo(() => (ledger ? ledger.getExtras() : {}), [ledger, version]);
  const creditConfig = useMemo(() => {
    try { return mergeCreditConfig(extras.creditConfig || {}); } catch { return { ...DEFAULT_CREDIT_CONFIG }; }
  }, [extras]);
  const creditLimits = extras.creditLimits || {};
  const settlements = extras.settlements || [];

  const updateCreditConfig = useCallback((patch) => {
    const merged = mergeCreditConfig({ ...extras.creditConfig, ...patch });
    ledgerRef.current?.setExtras({ creditConfig: merged });
    return merged;
  }, [extras.creditConfig]);

  const setCustomerCreditLimit = useCallback((customerId, limit) => {
    const next = { ...(ledgerRef.current?.getExtras().creditLimits || {}) };
    if (limit == null || limit === '') delete next[customerId];
    else next[customerId] = Math.round(Number(limit));
    ledgerRef.current?.setExtras({ creditLimits: next });
    return next[customerId] ?? null;
  }, []);

  const customerBalanceOf = useCallback((customerId) => {
    const rows = ledgerRef.current ? ledgerRef.current.getBalances() : [];
    const row = rows.find((r) => r.customerId === customerId);
    return row ? row.balance : 0;
  }, []);

  const createSettlement = useCallback(({ customerId, settlementAmount, validDays = 0, language }) => {
    const now = Date.now();
    const customer = (ledgerRef.current?.getCustomers() || []).find((c) => c.id === customerId);
    if (!customer) throw new Error('customer not found');
    const figures = settlementFigures(customerBalanceOf(customerId), settlementAmount);
    const until = settlementValidUntil(now, validDays);
    const lang = language || settings.language || 'hi';
    const offer = {
      id: `sof_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`,
      customerId,
      ...figures,
      language: lang,
      messageBody: settlementMessage(customer.name, figures.balance, settlementAmount, now, until, lang),
      validUntil: until,
      status: 'draft',
      createdAt: now,
      sentAt: null, resolvedAt: null, messageEventId: null, paymentEventId: null, writeoffEventId: null
    };
    const next = [offer, ...(ledgerRef.current?.getExtras().settlements || [])];
    ledgerRef.current?.setExtras({ settlements: next });
    return offer;
  }, [customerBalanceOf, settings.language]);

  const settlementAction = useCallback((offerId, action, body) => {
    const now = Date.now();
    const list = [...(ledgerRef.current?.getExtras().settlements || [])];
    const offer = list.find((o) => o.id === offerId);
    if (!offer) throw new Error('settlement offer not found');
    const status = settlementStatus(offer, now);
    if (status === 'expired') throw new Error('this offer has expired; create a new one');
    if (!SETTLEMENT_TRANSITIONS[action]?.includes(status)) throw new Error(`cannot ${action} an offer that is ${status}`);
    const patch = {};
    if (action === 'send') {
      const text = String(body ?? offer.messageBody).trim();
      if (!text) throw new Error('message body cannot be empty');
      const ev = ledgerRef.current.append('message', {
        customerId: offer.customerId, channel: 'whatsapp', body: text, status: 'sent', source: 'settlement'
      });
      Object.assign(patch, { status: 'sent', sentAt: now, messageBody: text, messageEventId: ev.id });
    } else if (action === 'accept' || action === 'decline') {
      Object.assign(patch, { status: action === 'accept' ? 'accepted' : 'declined', resolvedAt: now });
    } else if (action === 'settle') {
      if (customerBalanceOf(offer.customerId) !== offer.balance) {
        throw new Error('the customer balance changed since this offer was made; create a new offer');
      }
      const pay = ledgerRef.current.append('payment', {
        customerId: offer.customerId, amount: offer.settlementAmount, note: `Settlement offer ${offer.id}`, source: 'settlement'
      }, { at: now });
      const off = ledgerRef.current.append('writeoff', {
        customerId: offer.customerId, amount: offer.discount, reason: `Settlement discount (offer ${offer.id})`, source: 'settlement'
      }, { at: now });
      Object.assign(patch, { status: 'settled', resolvedAt: now, paymentEventId: pay.id, writeoffEventId: off.id });
    }
    const updated = { ...offer, ...patch };
    ledgerRef.current?.setExtras({ settlements: list.map((o) => (o.id === offerId ? updated : o)) });
    return updated;
  }, [customerBalanceOf]);

  const getSettlements = useCallback((customerId) => {
    const all = settlements;
    return customerId ? all.filter((o) => o.customerId === customerId) : all;
  }, [settlements]);

  /* ---- suppliers (reverse khata) ---- */
  const getSuppliers = useCallback(() => (ledgerRef.current ? ledgerRef.current.getSuppliers() : []), [version]);
  const getSupplierEvents = useCallback(() => (ledgerRef.current ? ledgerRef.current.getSupplierEvents() : []), [version]);
  const appendSupplier = useCallback((type, data, opts = {}) => {
    const staff = isStaffActive ? settings.staffName.trim() : null;
    return ledgerRef.current.appendSupplier(type, data, { ...opts, actor: opts?.actor ?? staff ?? 'owner' });
  }, [settings.staffMode, settings.staffName]);

  const unlock = useCallback(async (pin) => {
    if (!verifyPin(pin, settings)) return false;
    pinRef.current = pin;
    if (demo) {
      // Demo data is in-memory mock data; never write it to IndexedDB.
      setLocked(false);
      setNeedsPin(true);
      return true;
    }
    try {
      if (!ledgerRef.current) {
        const loaded = await loadLedgerSnapshot({ pin });
        const data = loaded?.data || loadSyncPlain() || emptySeed(settings.shopName);
        const l = makeLedger(data, settings);
        ledgerRef.current = l;
        setLedger(l);
        // If we loaded plain but PIN is now set, migrate to encrypted.
        await persistSnapshot(l.exportJSON(), pin);
      } else {
        // ledger already in memory; just ensure encrypted persistence is active
        await persistSnapshot(ledgerRef.current.exportJSON(), pin);
      }
      setLocked(false);
      setNeedsPin(true);
      return true;
    } catch {
      pinRef.current = null;
      return false;
    }
  }, [settings, demo]);

  const setPinCode = useCallback(async (pin) => {
    const pinHash = hashPin(pin);
    pinRef.current = pin;
    setSettings((prev) => ({ ...prev, pinHash }));
    if (ledgerRef.current) {
      await persistSnapshot(ledgerRef.current.exportJSON(), pin);
    }
    setNeedsPin(true);
    return true;
  }, []);

  const lockNow = useCallback(() => {
    if (isPinSet(settings)) {
      setLocked(true);
      if (demo) return;
      // Drop in-memory ledger and PIN when locked so a wrong PIN cannot reveal readable data.
      pinRef.current = null;
      ledgerRef.current = null;
      setLedger(null);
      setVersion((v) => v + 1);
    }
  }, [settings, demo]);

  const resetAll = useCallback(async () => {
    if (demo) {
      window.location.reload();
      return;
    }
    try { window.localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
    clearMetrics();
    clearAnchor();
    await clearLedgerStorage().catch(() => {});
    resetSettings();
    window.location.hash = '';
    window.location.reload();
  }, [demo]);

  const value = {
    demo,
    ledger,
    ready,
    settings,
    version,
    locked,
    storageWarning,
    pendingWrites,
    lastSavedAt,
    toast,
    notify,
    balances,
    customers,
    totals,
    ageing,
    events,
    profileById,
    updateSettings,
    setLanguage,
    completeOnboarding,
    append,
    undo,
    addCustomer,
    updateCustomer,
    anonymizeCustomer,
    mergeCustomers,
    removeCustomer,
    restoreCustomer,
    syncBackend,
    sendQueuedReceipts,
    verify,
    exportJSON,
    toCSV,
    sendReceipt,
    sendWhatsAppMessage,
    disputeEvent,
    resolveDispute,
    getOpenDisputes,
    getDisputes,
    isDisputed,
    getMessages,
    creditConfig,
    creditLimits,
    settlements,
    updateCreditConfig,
    setCustomerCreditLimit,
    createSettlement,
    settlementAction,
    getSettlements,
    getSuppliers,
    getSupplierEvents,
    appendSupplier,
    unlock,
    lockNow,
    setPinCode,
    resetAll
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside <AppProvider>');
  return ctx;
}

export default AppContext;
