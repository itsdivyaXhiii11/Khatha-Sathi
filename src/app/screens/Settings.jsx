import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Lock, Download, Upload, Shield, Trash2, Plus, X, FileJson, FileSpreadsheet, KeyRound, Mic, UserCog, MessageSquareText, Bot, RefreshCw, Gauge, GraduationCap, PhoneCall, Bell, Wallet, MessageCircle } from 'lucide-react';
import { useApp } from '../store.jsx';
import { t } from '../lib/i18n.js';
import { feedback } from '../lib/feedback.js';
import { hashPin, isPinSet } from '../lib/settings.js';
import { encryptJson, decryptJson } from '../lib/crypto.js';
import { saveLedgerSnapshot } from '../lib/secureStore.js';
import LanguageToggle from '../components/LanguageToggle.jsx';
import Button from '../components/Button.jsx';
import { navigate } from '../lib/router.js';
import { createBackup, unwrapBackup } from '../lib/backup.js';
import { createLedger } from '../../ledger/api.js';
import { resolveName, coreName } from '../lib/credit.js';
import {
  DEFAULT_CHOTU_ENDPOINT, chotuHealth, chotuPaytmStatus, chotuPaytmConnect,
  chotuPaytmDisconnect, chotuPaytmTools
} from '../lib/chotu.js';
import { wakePhraseSupported } from '../lib/wake.js';
import { receiptRelayHealth } from '../lib/receiptDelivery.js';
import { waLink } from '../lib/statement.js';
import { buildSyncPayload, planSyncMerge, compareLogs, queuedReceipts } from '../lib/sync.js';

function download(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function Settings({ lang, onTestReminderCall }) {
  const { settings, updateSettings, setLanguage, exportJSON, toCSV, notify, demo, ledger, setPinCode, getMessages, creditConfig, updateCreditConfig, customers, updateCustomer, syncBackend, sendQueuedReceipts } = useApp();
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [hotWord, setHotWord] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const fileRef = useRef(null);
  const [staffName, setStaffName] = useState(settings.staffName || '');
  const [approvalThreshold, setApprovalThreshold] = useState(String(settings.approvalThreshold ?? 500));
  const [speakerName, setSpeakerName] = useState('');
  const [speakerPhrase, setSpeakerPhrase] = useState('');
  const [chotuEndpointDraft, setChotuEndpointDraft] = useState(settings.chotuEndpoint || DEFAULT_CHOTU_ENDPOINT);
  const [chotuStatus, setChotuStatus] = useState(null);
  const [paytmStatus, setPaytmStatus] = useState(null);
  const [paytmTools, setPaytmTools] = useState([]);
  const [paytmBusy, setPaytmBusy] = useState(false);
  const paytmPollRef = useRef(null);
  // Phase 13 — credit rules + Learn Your Shop
  const [termsDays, setTermsDays] = useState(String(creditConfig.termsDays));
  const [graceDays, setGraceDays] = useState(String(creditConfig.graceDays));
  const [defaultLimit, setDefaultLimit] = useState(String(creditConfig.defaultCreditLimit));
  const [horizonDays, setHorizonDays] = useState(String(creditConfig.forecastHorizonDays));
  const [heard, setHeard] = useState('');
  const [meant, setMeant] = useState('');
  const [resolveText, setResolveText] = useState('');
  const [resolveResult, setResolveResult] = useState(null);
  const [syncUrlDraft, setSyncUrlDraft] = useState(settings.syncUrl || '');
  const [syncShopDraft, setSyncShopDraft] = useState(settings.syncShopId || '');
  const [syncBusy, setSyncBusy] = useState(false);
  const [drainBusy, setDrainBusy] = useState(false);
  const [relayHealth, setRelayHealth] = useState(null);

  const savePin = async () => {
    if (!/^\d{4}$/.test(pin) || pin !== pin2) {
      notify(t(lang, 'settings.pinMismatch'), 'error');
      feedback.error();
      return;
    }
    await setPinCode(pin);
    setPin(''); setPin2('');
    feedback.success();
    notify(t(lang, 'settings.pinSaved'), 'ok');
  };

  const addHotWord = () => {
    const v = hotWord.trim().slice(0, 40);
    if (!v) return;
    const next = [...new Set([...(settings.hotWords || []), v])].slice(0, 50);
    updateSettings({ hotWords: next });
    setHotWord('');
    feedback.tap();
  };

  const removeHotWord = (word) => {
    updateSettings({ hotWords: (settings.hotWords || []).filter((w) => w !== word) });
  };

  const markBackupDone = () => {
    updateSettings({ lastBackupAt: Date.now(), backupReminderDismissedAt: 0 });
    feedback.success();
  };

  const exportPlain = () => {
    feedback.tap();
    const backup = createBackup(exportJSON());
    download('khatha-sathi-backup.json', JSON.stringify(backup, null, 2), 'application/json');
    markBackupDone();
    notify(t(lang, 'settings.exported'), 'ok');
  };

  const exportCSV = () => {
    feedback.tap();
    download('khatha-sathi-entries.csv', toCSV(), 'text/csv;charset=utf-8');
    notify(t(lang, 'settings.exportedCsv'), 'ok');
  };

  const exportEncrypted = async () => {
    const pass = passphrase || pin || '';
    if (pass.length < 4) { notify(t(lang, 'settings.passphraseNeeded'), 'error'); return; }
    try {
      const payload = await encryptJson(createBackup(exportJSON()), pass);
      download('khatha-sathi-backup.enc.json', JSON.stringify(payload, null, 2), 'application/json');
      markBackupDone();
      notify(t(lang, 'settings.exportedEncrypted'), 'ok');
    } catch {
      notify(t(lang, 'voice.error'), 'error');
      feedback.error();
    }
  };

  const restoreFile = async (file) => {
    try {
      const text = await file.text();
      const payload = JSON.parse(text);
      let data = payload;
      if (payload?.format === 'khatha-sathi-encrypted-v1') {
        const pass = passphrase || window.prompt(t(lang, 'settings.enterPassphrase')) || '';
        data = await decryptJson(payload, pass);
      }
      const snapshot = unwrapBackup(data);
      // Rebuild and verify before touching the current ledger.
      createLedger({
        shop: snapshot.shop,
        customers: snapshot.customers,
        suppliers: snapshot.suppliers || [],
        events: snapshot.events,
        supplierEvents: snapshot.supplierEvents || [],
        extras: snapshot.extras || {}
      });
      // Save over the current snapshot only after the restored ledger verifies;
      // never create a window where a failed write has already erased the old data.
      await saveLedgerSnapshot(snapshot, { pin: null });
      notify(t(lang, 'settings.restored'), 'ok');
      feedback.success();
      window.setTimeout(() => window.location.reload(), 400);
    } catch {
      notify(t(lang, 'settings.restoreFailed'), 'error');
      feedback.error();
    }
  };

  const toggleReceipts = () => {
    feedback.tap();
    const next = !settings.receiptsEnabled;
    updateSettings({ receiptsEnabled: next });
    if (next) {
      const entry = { at: Date.now(), action: 'receipts-enabled', note: settings.receiptChannel || 'whatsapp' };
      updateSettings({ consentLog: [...(settings.consentLog || []).slice(-59), entry], receiptsEnabled: next });
    }
    notify(t(lang, 'common.done'), 'ok');
  };

  const setReceiptChannel = (channel) => {
    feedback.tap();
    updateSettings({ receiptChannel: channel });
  };

  const [syncPlan, setSyncPlan] = useState(null);
  const [offlineResults, setOfflineResults] = useState(null);
  const syncFileRef = useRef(null);

  const exportSync = () => {
    feedback.tap();
    download('khatha-sync.json', JSON.stringify(buildSyncPayload(ledger.exportJSON())), 'application/json');
    notify(t(lang, 'common.done'), 'ok');
  };

  const importSync = async (file) => {
    try {
      const payload = JSON.parse(await file.text());
      const plan = planSyncMerge(ledger.exportJSON(), payload);
      setSyncPlan(plan);
      if (plan.status === 'invalid') notify(t(lang, 'sync.planInvalid'), 'error');
    } catch {
      setSyncPlan({ status: 'invalid' });
      notify(t(lang, 'sync.planInvalid'), 'error');
    }
  };

  const applySync = async () => {
    if (syncPlan?.status !== 'fast-forward') return;
    try {
      await saveLedgerSnapshot(syncPlan.snapshot, { pin: null });
      notify(t(lang, 'sync.applied', { count: syncPlan.newEvents }), 'ok');
      feedback.success();
      window.setTimeout(() => window.location.reload(), 400);
    } catch {
      notify(t(lang, 'settings.restoreFailed'), 'error');
      feedback.error();
    }
  };

  const runOfflineCheck = async () => {
    feedback.tap();
    const results = [];
    try {
      const registration = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
      results.push({ key: 'sw', ok: Boolean(registration) });
    } catch { results.push({ key: 'sw', ok: false }); }
    try {
      const estimate = await navigator.storage?.estimate?.();
      results.push({ key: 'storage', ok: estimate ? (estimate.quota || 0) > (estimate.usage || 0) : false });
    } catch { results.push({ key: 'storage', ok: false }); }
    try {
      results.push({ key: 'persisted', ok: Boolean(await navigator.storage?.persisted?.()) });
    } catch { results.push({ key: 'persisted', ok: false }); }
    try {
      await new Promise((resolve, reject) => {
        const request = window.indexedDB.open('ks-offline-probe', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('kv');
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction('kv', 'readwrite');
          tx.objectStore('kv').put('ok', 'probe');
          tx.oncomplete = () => { db.close(); resolve(); };
          tx.onerror = () => { db.close(); reject(tx.error); };
        };
        request.onerror = () => reject(request.error);
      });
      results.push({ key: 'idb', ok: true });
    } catch { results.push({ key: 'idb', ok: false }); }
    setOfflineResults(results);
  };

  const toggleNotifications = async () => {
    feedback.tap();
    if (!settings.reminderNotifications) {
      if (!('Notification' in window)) {
        notify(t(lang, 'settings.notificationsBlocked'), 'error');
        return;
      }
      const permission = await Notification.requestPermission().catch(() => 'denied');
      if (permission !== 'granted') {
        notify(t(lang, 'settings.notificationsBlocked'), 'error');
        return;
      }
    }
    updateSettings({ reminderNotifications: !settings.reminderNotifications });
    notify(t(lang, 'common.done'), 'ok');
  };

  const saveStaffMode = () => {
    const name = staffName.trim();
    const threshold = Math.max(0, Math.round(Number(approvalThreshold) || 0));
    updateSettings({ staffMode: Boolean(name), staffName: name, approvalThreshold: threshold });
    feedback.success();
    notify(t(lang, 'common.done'), 'ok');
  };

  const addSpeaker = () => {
    const name = speakerName.trim();
    if (!name) return;
    const phrase = speakerPhrase.trim();
    const speakers = [...(settings.speakers || [])];
    if (speakers.some((sp) => sp.name.toLowerCase() === name.toLowerCase())) {
      notify(t(lang, 'staff.enrolled'), 'error');
      return;
    }
    speakers.push({ id: `sp_${Date.now().toString(36)}`, name: name.slice(0, 60), phrase: phrase.slice(0, 120), enrolledAt: Date.now() });
    updateSettings({ speakers });
    setSpeakerName(''); setSpeakerPhrase('');
    feedback.success();
    notify(t(lang, 'speaker.enrolled'), 'ok');
  };

  const removeSpeaker = (id) => {
    feedback.tap();
    updateSettings({ speakers: (settings.speakers || []).filter((sp) => sp.id !== id) });
  };

  const toggleChotu = () => {
    feedback.tap();
    const next = !settings.chotuEnabled;
    updateSettings({ chotuEnabled: next, chotuEndpoint: chotuEndpointDraft || DEFAULT_CHOTU_ENDPOINT });
    if (!next) setChotuStatus(null);
  };

  const saveChotuEndpoint = () => {
    const endpoint = (chotuEndpointDraft.trim() || DEFAULT_CHOTU_ENDPOINT).replace(/\/+$/, '');
    setChotuEndpointDraft(endpoint);
    updateSettings({ chotuEndpoint: endpoint });
    setChotuStatus(null);
    feedback.success();
    notify(t(lang, 'common.done'), 'ok');
  };

  const checkChotu = async () => {
    const endpoint = (chotuEndpointDraft.trim() || DEFAULT_CHOTU_ENDPOINT).replace(/\/+$/, '');
    setChotuStatus({ state: 'checking' });
    try {
      const data = await chotuHealth({ ...settings, chotuEndpoint: endpoint });
      setChotuStatus({ state: 'ok', data });
      feedback.success();
    } catch (error) {
      setChotuStatus({ state: 'offline', error: error.message });
      feedback.error();
    }
  };

  const saveCreditRules = () => {
    try {
      updateCreditConfig({
        termsDays: Math.max(1, Math.round(Number(termsDays) || 15)),
        graceDays: Math.max(0, Math.round(Number(graceDays) || 0)),
        defaultCreditLimit: Math.max(1, Math.round(Number(defaultLimit) || 5000)),
        forecastHorizonDays: Math.max(1, Math.min(60, Math.round(Number(horizonDays) || 7)))
      });
      feedback.success();
      notify(t(lang, 'common.done'), 'ok');
    } catch (err) {
      notify(err.message, 'error');
      feedback.error();
    }
  };

  const addLearnedCorrection = () => {
    const h = heard.trim().slice(0, 80);
    const m = meant.trim().slice(0, 80);
    if (!h || !m || coreName(h) === coreName(m)) return;
    const next = [
      ...(settings.learnedCorrections || []).filter((c) => coreName(c.heard) !== coreName(h)),
      { heard: h, meant: m, kind: 'phrase' }
    ].slice(-50);
    updateSettings({ learnedCorrections: next });
    setHeard(''); setMeant('');
    feedback.success();
  };

  const removeLearnedCorrection = (h) => {
    feedback.tap();
    updateSettings({ learnedCorrections: (settings.learnedCorrections || []).filter((c) => c.heard !== h) });
  };

  const runResolve = () => {
    const aliases = [];
    for (const c of customers) for (const a of c.aliases || []) aliases.push({ customerId: c.id, alias: a, aliasNorm: coreName(a) });
    setResolveResult(resolveName(resolveText, customers, aliases));
  };

  const confirmAlias = (match) => {
    const customer = customers.find((c) => c.id === match.customerId);
    if (!customer) return;
    updateCustomer(customer.id, { alias: resolveText.trim().slice(0, 60) });
    feedback.success();
    notify(t(lang, 'credit.aliasSaved'), 'ok');
    setResolveResult(null);
    setResolveText('');
  };

  const runSyncNow = async () => {
    // Persist drafts first so syncBackend reads the values just typed.
    updateSettings({
      syncUrl: syncUrlDraft.trim().replace(/\/+$/, ''),
      syncShopId: syncShopDraft.trim()
    });
    setSyncBusy(true);
    try {
      const res = await syncBackend({
        syncUrl: syncUrlDraft.trim().replace(/\/+$/, ''),
        syncShopId: syncShopDraft.trim()
      });
      if (res.action === 'skipped') {
        notify(t(lang, 'settings.syncNoUrl'), 'error');
      } else if (res.action === 'equal') {
        notify(t(lang, 'sync.upToDate'), 'ok');
      } else if (res.action === 'push') {
        notify(t(lang, 'sync.pushed', { count: res.added ?? 0 }), 'ok');
      } else if (res.action === 'pull') {
        notify(t(lang, 'sync.pulled', { count: res.ahead ?? 0 }), 'ok');
      }
      feedback.success();
    } catch (err) {
      const code = String(err?.message || '');
      notify(
        code.includes('SYNC_CONFLICT') ? t(lang, 'sync.conflict')
          : code.startsWith('SERVER_CHAIN_BROKEN') ? t(lang, 'sync.serverBroken')
          : `${t(lang, 'settings.syncFailed')}: ${code}`,
        'error'
      );
      feedback.error();
    } finally {
      setSyncBusy(false);
    }
  };

  const runDrainReceipts = async () => {
    setDrainBusy(true);
    try {
      const r = await sendQueuedReceipts();
      notify(t(lang, 'receipts.drainDone', { sent: r.sent, failed: r.failed, skipped: r.skipped }), r.sent > 0 ? 'ok' : 'error');
      feedback.tap();
    } catch {
      notify(t(lang, 'voice.error'), 'error');
      feedback.error();
    } finally {
      setDrainBusy(false);
    }
  };

  const checkReceiptRelay = async () => {
    setRelayHealth({ checking: true });
    const result = await receiptRelayHealth(settings);
    setRelayHealth(result);
    feedback.tap();
  };

  const relayLabel = (() => {
    if (!relayHealth) return '';
    if (relayHealth.checking) return t(lang, 'receipts.relayChecking');
    if (!relayHealth.ok) return t(lang, 'receipts.relayUnreachable');
    if (!relayHealth.configured) return t(lang, 'receipts.relayMissing');
    const channels = [relayHealth.whatsapp ? 'WhatsApp' : null, relayHealth.sms ? 'SMS' : null].filter(Boolean).join(' + ');
    return t(lang, 'receipts.relayReady', { channels });
  })();
  const customerPhone = (customerId) => customers.find((c) => c.id === customerId)?.phone || '';

  /* ---- Paytm MCP status + OAuth connect (handled by the local Chotu service) ---- */
  const loadPaytm = async ({ withTools = false } = {}) => {
    try {
      const status = await chotuPaytmStatus(settings);
      setPaytmStatus(status);
      if (withTools && status.active) {
        const result = await chotuPaytmTools(settings).catch(() => ({ tools: [] }));
        setPaytmTools(Array.isArray(result.tools) ? result.tools : []);
      }
      return status;
    } catch {
      setPaytmStatus({ offline: true });
      return null;
    }
  };

  useEffect(() => {
    if (!settings.chotuEnabled) return undefined;
    let cancelled = false;
    chotuPaytmStatus(settings)
      .then((status) => {
        if (cancelled) return;
        setPaytmStatus(status);
        if (status.active) {
          chotuPaytmTools(settings).then((result) => {
            if (!cancelled) setPaytmTools(Array.isArray(result.tools) ? result.tools : []);
          }).catch(() => {});
        }
      })
      .catch(() => { if (!cancelled) setPaytmStatus({ offline: true }); });
    return () => {
      cancelled = true;
      if (paytmPollRef.current) { clearInterval(paytmPollRef.current); paytmPollRef.current = null; }
    };
  }, [settings.chotuEnabled, settings.chotuEndpoint]);

  const connectPaytm = async () => {
    if (paytmBusy) return;
    setPaytmBusy(true);
    try {
      const auth = await chotuPaytmConnect(settings);
      if (auth?.mock) {
        const status = await loadPaytm({ withTools: true });
        if (status?.active) {
          feedback.success();
          notify(t(lang, 'settings.paytmDemoConnected'), 'ok');
          return;
        }
        throw new Error(t(lang, 'settings.paytmError'));
      }
      if (!auth?.auth_url) throw new Error(t(lang, 'settings.paytmError'));
      window.open(auth.auth_url, '_blank', 'noopener,noreferrer');
      feedback.tap();
      notify(t(lang, 'settings.paytmOpening'), 'ok');
      if (paytmPollRef.current) clearInterval(paytmPollRef.current);
      let tries = 0;
      paytmPollRef.current = setInterval(async () => {
        tries += 1;
        const status = await loadPaytm();
        if (status?.active) {
          clearInterval(paytmPollRef.current); paytmPollRef.current = null;
          loadPaytm({ withTools: true });
          feedback.success();
          notify(t(lang, 'settings.paytmConnected'), 'ok');
        } else if (tries >= 60) {
          clearInterval(paytmPollRef.current); paytmPollRef.current = null;
        }
      }, 3000);
    } catch (error) {
      feedback.error();
      notify(`${t(lang, 'settings.paytmError')}: ${error?.message || ''}`.trim(), 'error');
    } finally {
      setPaytmBusy(false);
    }
  };

  const disconnectPaytm = async () => {
    setPaytmBusy(true);
    try {
      await chotuPaytmDisconnect(settings);
      setPaytmTools([]);
      await loadPaytm();
      feedback.tap();
    } catch {
      feedback.error();
    } finally {
      setPaytmBusy(false);
    }
  };

  const paytmStatusLabel = !paytmStatus
    ? t(lang, 'settings.paytmChecking')
    : paytmStatus.offline
      ? t(lang, 'settings.paytmOffline')
      : paytmStatus.mock
        ? (paytmStatus.active ? t(lang, 'settings.paytmDemoActive') : t(lang, 'settings.paytmDemoOff'))
        : paytmStatus.active
          ? t(lang, 'settings.paytmActive')
          : paytmStatus.connected
            ? t(lang, 'settings.paytmInactive')
            : t(lang, 'settings.paytmNeedsLogin');
  const paytmStatusTone = paytmStatus?.active
    ? (paytmStatus.mock ? 'is-demo' : 'is-on')
    : 'is-off';

  const messages = getMessages();
  const consentLog = settings.consentLog || [];

  return (
    <div className="screen settings">
      <header className="screen__top">
        <button type="button" className="icon-btn" onClick={() => navigate('/reports')} aria-label={t(lang, 'common.back')}>
          <ArrowLeft size={22} />
        </button>
        <div>
          <h1>{t(lang, 'settings.title')}</h1>
          <p className="small muted">{t(lang, 'settings.subtitle')}</p>
        </div>
      </header>

      <section className="settings-card">
        <div className="setting-row">
          <div className="setting-row__text">
            <strong>{t(lang, 'settings.language')}</strong>
            <span className="small muted">{t(lang, 'settings.languageHint')}</span>
          </div>
          <LanguageToggle value={lang} onChange={setLanguage} />
        </div>
      </section>

      <section className="settings-card chotu-settings">
        <h2><Bot size={18} /> {t(lang, 'settings.chotuTitle')}</h2>
        <p className="small muted">{t(lang, 'settings.chotuHint')}</p>
        <div className="setting-row">
          <div className="setting-row__text">
            <strong>{t(lang, 'settings.chotuEnable')}</strong>
            <span className="small muted">{t(lang, 'settings.chotuEnableHint')}</span>
          </div>
          <button
            type="button"
            className={`btn btn--sm ${settings.chotuEnabled ? 'btn--primary' : 'btn--secondary'}`}
            onClick={toggleChotu}
            role="switch"
            aria-checked={Boolean(settings.chotuEnabled)}
          >
            {settings.chotuEnabled ? t(lang, 'settings.on') : t(lang, 'settings.off')}
          </button>
        </div>
        {settings.chotuEnabled ? (
          <>
            <label className="field-label" htmlFor="chotu-endpoint">{t(lang, 'settings.chotuEndpoint')}</label>
            <input
              id="chotu-endpoint"
              className="plain-input"
              value={chotuEndpointDraft}
              onChange={(event) => setChotuEndpointDraft(event.target.value)}
              placeholder={DEFAULT_CHOTU_ENDPOINT}
              autoComplete="off"
            />
            <div className="chotu-settings__row">
              <button type="button" className="btn btn--secondary btn--sm" onClick={saveChotuEndpoint}>{t(lang, 'common.save')}</button>
              <button type="button" className="btn btn--secondary btn--sm" onClick={checkChotu} disabled={chotuStatus?.state === 'checking'}>
                <RefreshCw size={15} /> {t(lang, 'chotu.check')}
              </button>
              <button type="button" className="btn btn--primary btn--sm" onClick={() => navigate('/chotu')}>{t(lang, 'chotu.open')}</button>
            </div>
            <label className="field-label" htmlFor="llm-relay">{t(lang, 'settings.llmRelay')}</label>
            <input
              id="llm-relay"
              className="plain-input"
              value={settings.llmRelayUrl || ''}
              onChange={(event) => updateSettings({ llmRelayUrl: event.target.value })}
              placeholder="https://your-relay.example/chat"
              autoComplete="off"
            />
            <p className="small muted">{t(lang, 'settings.llmRelayHint')}</p>
            {chotuStatus?.state === 'ok' ? <p className="small chotu-settings__ok">{t(lang, 'chotu.connected')}</p> : null}
            {chotuStatus?.state === 'offline' ? <p className="small chotu-settings__error">{t(lang, 'chotu.offline')} · {chotuStatus.error}</p> : null}
            <div className="setting-row">
              <div className="setting-row__text">
                <strong>{t(lang, 'settings.chotuWake')}</strong>
                <span className="small muted">{t(lang, 'settings.chotuWakeHint')}</span>
              </div>
              <button
                type="button"
                className={`btn btn--sm ${settings.chotuWakeEnabled ? 'btn--primary' : 'btn--secondary'}`}
                onClick={() => { feedback.tap(); updateSettings({ chotuWakeEnabled: !settings.chotuWakeEnabled }); }}
                role="switch"
                aria-checked={Boolean(settings.chotuWakeEnabled)}
              >
                {settings.chotuWakeEnabled ? t(lang, 'settings.on') : t(lang, 'settings.off')}
              </button>
            </div>
            <div className="setting-row">
              <div className="setting-row__text">
                <strong>{t(lang, 'settings.chotuWakeMode')}</strong>
                <span className="small muted">{t(lang, settings.chotuWakeMode === 'local' ? 'settings.chotuWakeModeLocalHint' : 'settings.chotuWakeModeBrowserHint')}</span>
                {settings.chotuWakeMode !== 'local' && !wakePhraseSupported() ? (
                  <span className="small muted" role="alert">{t(lang, 'settings.chotuWakeUnsupported')}</span>
                ) : null}
              </div>
              <button
                type="button"
                className="btn btn--sm btn--secondary"
                onClick={() => { feedback.tap(); updateSettings({ chotuWakeMode: settings.chotuWakeMode === 'local' ? 'browser' : 'local' }); }}
              >
                {t(lang, settings.chotuWakeMode === 'local' ? 'settings.chotuWakeModeLocal' : 'settings.chotuWakeModeBrowser')}
              </button>
            </div>
            <div className="setting-row">
              <div className="setting-row__text">
                <strong>{t(lang, 'settings.chotuVoiceLock')}</strong>
                <span className="small muted">{t(lang, 'settings.chotuVoiceHint')}</span>
              </div>
              <button
                type="button"
                className={`btn btn--sm ${settings.chotuVoiceLock ? 'btn--primary' : 'btn--secondary'}`}
                onClick={() => { feedback.tap(); updateSettings({ chotuVoiceLock: !settings.chotuVoiceLock }); }}
                role="switch"
                aria-checked={Boolean(settings.chotuVoiceLock)}
              >
                {settings.chotuVoiceLock ? t(lang, 'settings.on') : t(lang, 'settings.off')}
              </button>
            </div>
            <p className="tiny muted">{t(lang, 'settings.chotuPrivacy')}</p>

            <div className="paytm-card">
              <div className="paytm-card__head">
                <div className="paytm-card__brand">
                  <span className="paytm-card__logo" aria-hidden="true"><Wallet size={19} /></span>
                  <div>
                    <h3>{t(lang, 'settings.paytmTitle')}</h3>
                    <span className="paytm-card__eyebrow">{t(lang, 'settings.paytmEyebrow')}</span>
                  </div>
                </div>
                {paytmStatus?.mock ? (
                  <span className="paytm-card__badge">{t(lang, 'settings.paytmDemoPill')}</span>
                ) : null}
              </div>

              <p className="small muted">{t(lang, paytmStatus?.mock ? 'settings.paytmDemoHint' : 'settings.paytmHint')}</p>

              <div className={`paytm-card__status ${paytmStatusTone}`} aria-live="polite">
                <span className="paytm-card__dot" aria-hidden="true" />
                <div className="paytm-card__status-text">
                  <strong>{paytmStatusLabel}</strong>
                  {paytmStatus?.active && paytmStatus.account ? (
                    <span>{t(lang, paytmStatus.mock ? 'settings.paytmDemoAccount' : 'settings.paytmAccount', { account: paytmStatus.account })}</span>
                  ) : null}
                </div>
                {paytmStatus?.active && paytmStatus.tool_count ? (
                  <span className="paytm-card__count">{t(lang, 'settings.paytmToolsShort', { count: paytmStatus.tool_count })}</span>
                ) : null}
              </div>

              {paytmStatus?.last_error && !paytmStatus.active ? (
                <p className="tiny chotu-settings__error">{paytmStatus.last_error}</p>
              ) : null}

              <div className="paytm-card__actions">
                {!paytmStatus?.active ? (
                  <button type="button" className="btn btn--primary btn--sm" onClick={connectPaytm} disabled={paytmBusy || paytmStatus?.offline}>
                    <Wallet size={15} /> {paytmBusy
                      ? t(lang, paytmStatus?.mock ? 'settings.paytmDemoConnecting' : 'settings.paytmOpening')
                      : t(lang, paytmStatus?.mock ? 'settings.paytmDemoConnect' : 'settings.paytmConnect')}
                  </button>
                ) : (
                  <>
                    <button type="button" className="btn btn--secondary btn--sm" onClick={() => loadPaytm({ withTools: true })} disabled={paytmBusy}>
                      <RefreshCw size={15} /> {t(lang, 'settings.paytmRefresh')}
                    </button>
                    <button type="button" className="btn btn--secondary btn--sm" onClick={disconnectPaytm} disabled={paytmBusy}>
                      {t(lang, 'settings.paytmDisconnect')}
                    </button>
                  </>
                )}
              </div>

              {paytmStatus?.active && paytmTools.length ? (
                <div className="paytm-card__tools" aria-label={t(lang, 'settings.paytmToolsLabel')}>
                  {paytmTools.map((tool) => (
                    <span key={tool.name} className="paytm-tool-chip">{String(tool.name || '').replace(/_/g, ' ')}</span>
                  ))}
                </div>
              ) : null}

              {paytmStatus?.mock ? (
                <p className="paytm-card__note">{t(lang, 'settings.paytmDemoNote')}</p>
              ) : (
                <p className="paytm-card__note">{t(lang, 'settings.paytmCallbackNote', { url: paytmStatus?.callback_url || 'http://localhost:8790/api/paytm/callback' })}</p>
              )}
            </div>
          </>
        ) : null}
      </section>

      <section className="settings-card">
        <h2><Lock size={18} /> {t(lang, 'settings.pinTitle')}</h2>
        <p className="small muted">{isPinSet(settings) ? t(lang, 'settings.pinSet') : t(lang, 'settings.pinNotSet')}</p>
        <div className="form-stack">
          <label className="field-label" htmlFor="set-pin">{t(lang, 'settings.newPin')}</label>
          <input id="set-pin" className="plain-input" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" maxLength={4} placeholder="1234" />
          <label className="field-label" htmlFor="set-pin2">{t(lang, 'settings.confirmPin')}</label>
          <input id="set-pin2" className="plain-input" value={pin2} onChange={(e) => setPin2(e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" maxLength={4} placeholder="1234" />
          <Button type="button" variant="primary" icon={KeyRound} onClick={savePin}>{t(lang, 'settings.savePin')}</Button>
          <p className="small muted">{t(lang, 'settings.pinLaunchHint')}</p>
          <p className="small muted">{t(lang, 'settings.pinSensitiveNote')}</p>
        </div>
      </section>

      <section className="settings-card">
        <h2>{t(lang, 'settings.hotWords')}</h2>
        <p className="small muted">{t(lang, 'settings.hotWordsHint')}</p>
        <div className="alias-row">
          <input className="plain-input" value={hotWord} onChange={(e) => setHotWord(e.target.value)} placeholder={t(lang, 'settings.hotWordPlaceholder')} />
          <button type="button" className="btn btn--secondary btn--sm" onClick={addHotWord}><Plus size={16} /> {t(lang, 'customers.addAlias')}</button>
        </div>
        <div className="alias-chips">
          {(settings.hotWords || []).map((w) => (
            <span key={w} className="chip chip--static">{w}<button type="button" className="chip__x" onClick={() => removeHotWord(w)} aria-label={t(lang, 'common.close')}>×</button></span>
          ))}
        </div>
      </section>

      <section className="settings-card">
        <h2><Shield size={18} /> {t(lang, 'settings.backupTitle')}</h2>
        <p className="small muted">{t(lang, 'settings.backupHint')}</p>
        <p className="small muted">{settings.lastBackupAt ? t(lang, 'settings.lastBackup', { date: new Date(settings.lastBackupAt).toLocaleString() }) : t(lang, 'settings.noBackup')}</p>
        <label className="field-label" htmlFor="backup-pass">{t(lang, 'settings.passphrase')}</label>
        <input id="backup-pass" className="plain-input" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} placeholder={t(lang, 'settings.passphrasePlaceholder')} />
        <div className="report-actions">
          <button type="button" className="report-action" onClick={exportPlain}><FileJson size={21} /><span>{t(lang, 'settings.exportPlain')}</span></button>
          <button type="button" className="report-action" onClick={exportCSV}><FileSpreadsheet size={21} /><span>{t(lang, 'settings.exportCsv')}</span></button>
          <button type="button" className="report-action" onClick={exportEncrypted}><Download size={21} /><span>{t(lang, 'settings.exportEncrypted')}</span></button>
          <button type="button" className="report-action" onClick={() => fileRef.current?.click()}><Upload size={21} /><span>{t(lang, 'settings.restore')}</span></button>
        </div>
        <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) restoreFile(f); e.target.value = ''; }} />
      </section>

      <section className="settings-card">
        <h2><RefreshCw size={18} /> {t(lang, 'sync.title')}</h2>
        <p className="small muted">{t(lang, 'sync.hint')}</p>
        <div className="report-actions">
          <button type="button" className="report-action" onClick={exportSync}><Download size={21} /><span>{t(lang, 'sync.export')}</span></button>
          <button type="button" className="report-action" onClick={() => syncFileRef.current?.click()}><Upload size={21} /><span>{t(lang, 'sync.import')}</span></button>
        </div>
        <input ref={syncFileRef} type="file" accept="application/json,.json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) importSync(f); e.target.value = ''; }} />
        {syncPlan ? (
          <div className="sync-plan">
            {syncPlan.status === 'fast-forward' ? (
              <>
                <p className="small">{t(lang, 'sync.planFastForward', { count: syncPlan.newEvents })}</p>
                <button type="button" className="btn btn--primary btn--sm" onClick={applySync}>{t(lang, 'sync.apply')}</button>
              </>
            ) : syncPlan.status === 'up-to-date' ? (
              <p className="small muted">{t(lang, 'sync.planUpToDate')}</p>
            ) : syncPlan.status === 'diverged' ? (
              <p className="small" role="alert">{t(lang, 'sync.planDiverged')}</p>
            ) : (
              <p className="small" role="alert">{t(lang, 'sync.planInvalid')}</p>
            )}
          </div>
        ) : null}
      </section>

      <section className="settings-card">
        <h2><RefreshCw size={18} /> {t(lang, 'settings.syncTitle')}</h2>
        <p className="small muted">{t(lang, 'settings.syncHint')}</p>
        <div className="form-stack">
          <label className="field-label" htmlFor="sync-url">{t(lang, 'settings.syncUrl')}</label>
          <input id="sync-url" className="plain-input" value={syncUrlDraft} onChange={(e) => setSyncUrlDraft(e.target.value)} placeholder="http://localhost:8000" autoComplete="off" />
          <label className="field-label" htmlFor="sync-shop">{t(lang, 'settings.syncShopId')}</label>
          <input id="sync-shop" className="plain-input" value={syncShopDraft} onChange={(e) => setSyncShopDraft(e.target.value)} placeholder={ledger?.shop?.id || 'shop_demo'} autoComplete="off" />
          <div className="setting-row">
            <div className="setting-row__text">
              <strong>{t(lang, 'settings.autoSync')}</strong>
              <span className="small muted">
                {settings.lastSyncAt ? t(lang, 'settings.lastSync', { date: new Date(settings.lastSyncAt).toLocaleString() }) : t(lang, 'settings.neverSynced')}
              </span>
            </div>
            <button
              type="button"
              className={`switch${settings.autoSync ? ' is-on' : ''}`}
              role="switch"
              aria-checked={Boolean(settings.autoSync)}
              onClick={() => { feedback.tap(); updateSettings({ autoSync: !settings.autoSync }); }}
            >
              <span />
            </button>
          </div>
          <Button type="button" variant="primary" icon={RefreshCw} onClick={runSyncNow} disabled={syncBusy}>
            {t(lang, 'settings.syncNow')}
          </Button>
        </div>
      </section>

      <section className="settings-card">
        <h2><Shield size={18} /> {t(lang, 'offlinecheck.title')}</h2>
        <p className="small muted">{t(lang, 'offlinecheck.hint')}</p>
        <button type="button" className="btn btn--secondary btn--sm" onClick={runOfflineCheck}>{t(lang, 'offlinecheck.run')}</button>
        {offlineResults ? (
          <ul className="history-list">
            {offlineResults.map((result) => (
              <li key={result.key} className="history-row">
                <span>{t(lang, `offlinecheck.${result.key}`)}</span>
                <strong>{result.ok ? t(lang, 'offlinecheck.yes') : t(lang, 'offlinecheck.no')}</strong>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <section className="settings-card">
        <h2><MessageSquareText size={18} /> {t(lang, 'receipts.title')}</h2>
        <p className="small muted">{t(lang, 'receipts.hint')}</p>
        <div className="setting-row">
          <div className="setting-row__text">
            <strong>{t(lang, 'receipts.on')}</strong>
            <span className="small muted">{settings.receiptsEnabled ? t(lang, 'receipts.sent') : t(lang, 'receipts.off')}</span>
          </div>
          <button type="button" className={`btn btn--sm ${settings.receiptsEnabled ? 'btn--primary' : 'btn--secondary'}`} onClick={toggleReceipts} role="switch" aria-checked={Boolean(settings.receiptsEnabled)}>
            {settings.receiptsEnabled ? t(lang, 'receipts.on') : t(lang, 'receipts.off')}
          </button>
        </div>
        <label className="field-label" htmlFor="receipt-channel">{t(lang, 'receipts.channel')}</label>
        <select id="receipt-channel" className="plain-input" value={settings.receiptChannel || 'whatsapp'} onChange={(e) => setReceiptChannel(e.target.value)}>
          <option value="whatsapp">{t(lang, 'receipts.whatsapp')}</option>
          <option value="sms">{t(lang, 'receipts.sms')}</option>
        </select>
        <label className="field-label" htmlFor="receipt-relay">{t(lang, 'settings.receiptRelay')}</label>
        <input
          id="receipt-relay"
          className="plain-input"
          defaultValue={settings.receiptRelayEndpoint || ''}
          placeholder="http://localhost:8787"
          autoComplete="off"
          onBlur={(e) => updateSettings({ receiptRelayEndpoint: e.target.value.trim().replace(/\/+$/, '') })}
        />
        <p className="small muted">{t(lang, 'settings.receiptRelayHint')}</p>
        <div className="chotu-settings__row">
          <Button type="button" variant="secondary" icon={RefreshCw} onClick={runDrainReceipts} disabled={drainBusy}>
            {t(lang, 'receipts.sendQueued')}
          </Button>
          <Button type="button" variant="secondary" icon={MessageCircle} onClick={checkReceiptRelay} disabled={relayHealth?.checking}>
            {t(lang, 'receipts.checkRelay')}
          </Button>
        </div>
        {relayLabel ? (
          <p className={`small ${relayHealth?.ok && relayHealth?.configured ? 'chotu-settings__ok' : 'chotu-settings__error'}`}>{relayLabel}</p>
        ) : null}
        <p className="small muted">{t(lang, 'receipts.log')}</p>
        {messages.length === 0 ? (
          <p className="small muted">{t(lang, 'receipts.noMessages')}</p>
        ) : (
          <ul className="history-list">
            {messages.slice().reverse().slice(0, 8).map((m) => (
              <li key={m.eventId} className="history-row">
                <div>
                  <strong>{m.channel === 'whatsapp' ? t(lang, 'receipts.whatsapp') : t(lang, 'receipts.sms')}</strong>
                  <span className="small muted"> · {m.status} · {new Date(m.at).toLocaleString()}</span>
                </div>
                <span className="small muted">{m.body}</span>
                <a
                  className="btn btn--ghost btn--sm"
                  href={waLink(m.body, customerPhone(m.customerId))}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => feedback.tap()}
                >
                  <MessageCircle size={14} /> {t(lang, 'statement.sendWhatsApp')}
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="settings-card">
        <h2><PhoneCall size={18} /> {t(lang, 'settings.reminderTitle')}</h2>
        <p className="small muted">{t(lang, 'settings.reminderCallsHint')}</p>
        <div className="setting-row">
          <div className="setting-row__text">
            <strong>{t(lang, 'settings.reminderCalls')}</strong>
          </div>
          <button
            type="button"
            className={`btn btn--sm ${settings.reminderCallsEnabled ? 'btn--primary' : 'btn--secondary'}`}
            role="switch"
            aria-checked={Boolean(settings.reminderCallsEnabled)}
            onClick={() => { feedback.tap(); updateSettings({ reminderCallsEnabled: !settings.reminderCallsEnabled }); }}
          >
            {settings.reminderCallsEnabled ? t(lang, 'receipts.on') : t(lang, 'receipts.off')}
          </button>
        </div>
        <div className="setting-row">
          <div className="setting-row__text">
            <strong><Bell size={14} /> {t(lang, 'settings.notifications')}</strong>
            <span className="small muted">{t(lang, 'settings.notificationsHint')}</span>
          </div>
          <button
            type="button"
            className={`btn btn--sm ${settings.reminderNotifications ? 'btn--primary' : 'btn--secondary'}`}
            role="switch"
            aria-checked={Boolean(settings.reminderNotifications)}
            onClick={toggleNotifications}
          >
            {settings.reminderNotifications ? t(lang, 'receipts.on') : t(lang, 'receipts.off')}
          </button>
        </div>
        {onTestReminderCall ? (
          <button type="button" className="btn btn--secondary btn--sm" onClick={() => { feedback.mic(); onTestReminderCall(); }}>
            <PhoneCall size={16} /> {t(lang, 'settings.testCall')}
          </button>
        ) : null}
      </section>

      <section className="settings-card">
        <h2><UserCog size={18} /> {t(lang, 'staff.title')}</h2>
        <p className="small muted">{t(lang, 'staff.hint')}</p>
        <label className="field-label" htmlFor="staff-name">{t(lang, 'staff.name')}</label>
        <input id="staff-name" className="plain-input" value={staffName} onChange={(e) => setStaffName(e.target.value.slice(0, 60))} placeholder="Ramesh" autoComplete="off" />
        <label className="field-label" htmlFor="staff-threshold">{t(lang, 'staff.threshold')}</label>
        <input id="staff-threshold" className="plain-input" inputMode="numeric" value={approvalThreshold} onChange={(e) => setApprovalThreshold(e.target.value.replace(/[^\d]/g, '').slice(0, 8))} autoComplete="off" />
        <button type="button" className="btn btn--primary btn--full" onClick={saveStaffMode}>{t(lang, 'common.save')}</button>
      </section>

      <section className="settings-card">
        <h2><Mic size={18} /> {t(lang, 'speaker.title')}</h2>
        <p className="small muted">{t(lang, 'speaker.hint')}</p>
        <div className="alias-row">
          <input className="plain-input" value={speakerName} onChange={(e) => setSpeakerName(e.target.value)} placeholder={t(lang, 'speaker.name')} autoComplete="off" />
          <button type="button" className="btn btn--secondary btn--sm" onClick={addSpeaker} disabled={!speakerName.trim()}><Plus size={16} /> {t(lang, 'speaker.add')}</button>
        </div>
        <input className="plain-input" value={speakerPhrase} onChange={(e) => setSpeakerPhrase(e.target.value)} placeholder={t(lang, 'speaker.phrase')} autoComplete="off" />
        {(settings.speakers || []).length === 0 ? (
          <p className="small muted">{t(lang, 'speaker.empty')}</p>
        ) : (
          <ul className="history-list">
            {(settings.speakers || []).map((sp) => (
              <li key={sp.id} className="history-row">
                <div><strong>{sp.name}</strong><span className="small muted">{sp.phrase || ''}</span></div>
                <button type="button" className="icon-btn icon-btn--sm" onClick={() => removeSpeaker(sp.id)} aria-label={t(lang, 'speaker.remove')}><X size={16} /></button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="settings-card">
        <h2><Gauge size={18} /> {t(lang, 'credit.rulesTitle')}</h2>
        <p className="small muted">{t(lang, 'credit.rulesHint')}</p>
        <div className="form-stack">
          <label className="field-label" htmlFor="credit-terms">{t(lang, 'credit.termsDays')}</label>
          <input id="credit-terms" className="plain-input" inputMode="numeric" value={termsDays} onChange={(e) => setTermsDays(e.target.value.replace(/[^\d]/g, '').slice(0, 3))} />
          <label className="field-label" htmlFor="credit-grace">{t(lang, 'credit.graceDays')}</label>
          <input id="credit-grace" className="plain-input" inputMode="numeric" value={graceDays} onChange={(e) => setGraceDays(e.target.value.replace(/[^\d]/g, '').slice(0, 2))} />
          <label className="field-label" htmlFor="credit-limit">{t(lang, 'credit.defaultLimit')}</label>
          <input id="credit-limit" className="plain-input" inputMode="numeric" value={defaultLimit} onChange={(e) => setDefaultLimit(e.target.value.replace(/[^\d]/g, '').slice(0, 8))} />
          <label className="field-label" htmlFor="credit-horizon">{t(lang, 'credit.horizonDays')}</label>
          <input id="credit-horizon" className="plain-input" inputMode="numeric" value={horizonDays} onChange={(e) => setHorizonDays(e.target.value.replace(/[^\d]/g, '').slice(0, 2))} />
          <Button type="button" variant="primary" full onClick={saveCreditRules}>{t(lang, 'common.save')}</Button>
        </div>
      </section>

      <section className="settings-card">
        <h2><GraduationCap size={18} /> {t(lang, 'credit.learnTitle')}</h2>
        <p className="small muted">{t(lang, 'credit.learnHint')}</p>
        <div className="form-stack">
          <label className="field-label" htmlFor="learn-heard">{t(lang, 'credit.heard')}</label>
          <input id="learn-heard" className="plain-input" value={heard} onChange={(e) => setHeard(e.target.value)} placeholder={t(lang, 'credit.heardPlaceholder')} autoComplete="off" />
          <label className="field-label" htmlFor="learn-meant">{t(lang, 'credit.meant')}</label>
          <input id="learn-meant" className="plain-input" value={meant} onChange={(e) => setMeant(e.target.value)} placeholder={t(lang, 'credit.meantPlaceholder')} autoComplete="off" />
          <Button type="button" variant="secondary" icon={Plus} onClick={addLearnedCorrection} disabled={!heard.trim() || !meant.trim()}>{t(lang, 'credit.addCorrection')}</Button>
          {(settings.learnedCorrections || []).length ? (
            <ul className="history-list">
              {(settings.learnedCorrections || []).map((c) => (
                <li key={c.heard} className="history-row">
                  <div><strong>{c.heard}</strong><span className="small muted">→ {c.meant}</span></div>
                  <button type="button" className="icon-btn icon-btn--sm" onClick={() => removeLearnedCorrection(c.heard)} aria-label={t(lang, 'common.close')}><X size={16} /></button>
                </li>
              ))}
            </ul>
          ) : <p className="small muted">{t(lang, 'credit.noCorrections')}</p>}

          <label className="field-label" htmlFor="learn-resolve">{t(lang, 'credit.resolveLabel')}</label>
          <div className="alias-row">
            <input id="learn-resolve" className="plain-input" value={resolveText} onChange={(e) => { setResolveText(e.target.value); setResolveResult(null); }} placeholder={t(lang, 'credit.resolvePlaceholder')} autoComplete="off" />
            <button type="button" className="btn btn--secondary btn--sm" onClick={runResolve} disabled={!resolveText.trim()}>{t(lang, 'credit.resolveButton')}</button>
          </div>
          {resolveResult ? (
            <div className="credit-result credit-result--grey" role="status">
              <p className="small">
                {resolveResult.status === 'matched' ? t(lang, 'credit.resolveMatched', { name: resolveResult.matches[0]?.name || '' })
                  : resolveResult.status === 'ambiguous' ? t(lang, 'credit.resolveAmbiguous', { names: resolveResult.matches.map((m) => m.name).join(' / ') })
                  : resolveResult.status === 'suggest' ? t(lang, 'credit.resolveSuggest', { names: resolveResult.matches.map((m) => m.name).join(' / ') })
                  : t(lang, 'credit.resolveUnknown')}
              </p>
              {resolveResult.status === 'suggest' ? (
                <div className="settlement-actions">
                  {resolveResult.matches.map((m) => (
                    <button key={m.customerId} type="button" className="btn btn--primary btn--sm" onClick={() => confirmAlias(m)}>
                      {t(lang, 'credit.aliasFor', { name: m.name })}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </section>

      <section className="settings-card">
        <h2>{t(lang, 'settings.consentTitle')}</h2>
        <p className="small muted">{t(lang, 'settings.consentHint')}</p>
        {consentLog.length === 0 ? <p className="small muted">{t(lang, 'settings.noConsent')}</p> : (
          <ul className="history-list">
            {consentLog.slice().reverse().map((entry, i) => (
              <li key={i} className="history-row"><div><strong>{entry.action}</strong><span className="small muted">{new Date(entry.at).toLocaleString()}</span></div></li>
            ))}
          </ul>
        )}
        <Button type="button" variant="secondary" onClick={() => {
          const entry = { at: Date.now(), action: 'consent-accepted', note: 'Local ledger + optional voice relay' };
          updateSettings({ consentLog: [...consentLog, entry] });
          notify(t(lang, 'common.done'), 'ok');
        }}>{t(lang, 'settings.recordConsent')}</Button>
      </section>

      <section className="settings-card">
        <h2>{t(lang, 'settings.demoTitle')}</h2>
        <div className="setting-row">
          <div className="setting-row__text">
            <strong>{t(lang, 'settings.demoLabel')}</strong>
            <span className="small muted">{t(lang, demo ? 'settings.demoOnHint' : 'settings.demoHint')}</span>
          </div>
          <button
            type="button"
            className={`btn btn--sm ${demo ? 'btn--primary' : 'btn--secondary'}`}
            role="switch"
            aria-checked={Boolean(demo)}
            onClick={() => {
              feedback.tap();
              const url = new URL(window.location.href);
              if (demo) url.searchParams.delete('demo');
              else url.searchParams.set('demo', '1');
              window.location.assign(url.toString());
            }}
          >
            {demo ? t(lang, 'settings.demoExit') : t(lang, 'settings.demoEnter')}
          </button>
        </div>
      </section>
    </div>
  );
}
