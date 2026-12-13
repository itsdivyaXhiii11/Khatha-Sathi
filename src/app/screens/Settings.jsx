import React, { useRef, useState } from 'react';
import { ArrowLeft, Lock, Download, Upload, Shield, Trash2, Plus, X, FileJson, FileSpreadsheet, KeyRound, Mic, UserCog, MessageSquareText, Bot, RefreshCw } from 'lucide-react';
import { useApp } from '../store.jsx';
import { t } from '../lib/i18n.js';
import { feedback } from '../lib/feedback.js';
import { hashPin, isPinSet } from '../lib/settings.js';
import { encryptJson, decryptJson } from '../lib/crypto.js';
import { saveLedgerSnapshot, clearLedgerStorage } from '../lib/secureStore.js';
import LanguageToggle from '../components/LanguageToggle.jsx';
import Button from '../components/Button.jsx';
import { navigate } from '../lib/router.js';
import { createBackup, unwrapBackup } from '../lib/backup.js';
import { createLedger } from '../../ledger/api.js';
import { DEFAULT_CHOTU_ENDPOINT, chotuHealth } from '../lib/chotu.js';

function download(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function Settings({ lang }) {
  const { settings, updateSettings, setLanguage, exportJSON, toCSV, notify, demo, ledger, setPinCode, getMessages } = useApp();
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
        supplierEvents: snapshot.supplierEvents || []
      });
      await clearLedgerStorage();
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
        <p className="small muted">{t(lang, 'receipts.log')}</p>
        {messages.length === 0 ? (
          <p className="small muted">{t(lang, 'receipts.noMessages')}</p>
        ) : (
          <ul className="history-list">
            {messages.slice().reverse().slice(0, 8).map((m) => (
              <li key={m.eventId} className="history-row">
                <div><strong>{m.channel === 'whatsapp' ? t(lang, 'receipts.whatsapp') : t(lang, 'receipts.sms')}</strong><span className="small muted">{new Date(m.at).toLocaleString()}</span></div>
                <span className="small muted">{m.body}</span>
              </li>
            ))}
          </ul>
        )}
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
