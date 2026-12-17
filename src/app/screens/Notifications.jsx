// Phase 4 — Notification centre: one inbox for disputes, failed messages, backup,
// storage failures, staff approvals and sync; plus a WhatsApp composer whose
// automated queue is blocked unless every safety check passes.
import React, { useMemo, useState } from 'react';
import {
  ArrowLeft, Bell, ShieldAlert, MessageSquareWarning, DatabaseBackup, HardDrive,
  UserCheck, RefreshCw, Send, MessageCircle, Ban, CheckCircle2, XCircle
} from 'lucide-react';
import { useApp } from '../store.jsx';
import { t } from '../lib/i18n.js';
import { rupees, shortDate } from '../lib/format.js';
import { feedback } from '../lib/feedback.js';
import { navigate } from '../lib/router.js';
import { isBackupDue } from '../lib/backup.js';
import { buildStatement, statementText } from '../lib/statement.js';
import {
  buildNotificationInbox,
  evaluateWhatsAppSafety,
  messageTimeline,
  queueAutomatedWhatsApp,
  whatsappLinkFor
} from '../lib/notifications.js';

const KIND_ICON = {
  dispute: ShieldAlert,
  failed_message: MessageSquareWarning,
  backup_due: DatabaseBackup,
  storage_failure: HardDrive,
  staff_approval: UserCheck,
  sync_pending: RefreshCw
};

export default function Notifications({ lang }) {
  const {
    customers, events, settings, updateSettings, notify, sendWhatsAppMessage,
    getOpenDisputes, getMessages, storageWarning, profileById
  } = useApp();

  const [customerId, setCustomerId] = useState('');
  const [purpose, setPurpose] = useState('receipt');
  const [body, setBody] = useState('');
  const [approved, setApproved] = useState(false);
  const [busy, setBusy] = useState(false);

  const messages = useMemo(() => getMessages(), [getMessages, events]);
  const disputes = useMemo(() => getOpenDisputes(), [getOpenDisputes, events]);
  const backupDue = isBackupDue(settings);
  const inbox = useMemo(
    () => buildNotificationInbox({
      disputes,
      messages,
      backupDue,
      storageWarning,
      staffApprovals: [],
      syncPending: []
    }),
    [disputes, messages, backupDue, storageWarning]
  );

  const customer = useMemo(
    () => customers.find((c) => c.id === customerId) || customers[0] || null,
    [customers, customerId]
  );

  const suggestedBody = useMemo(() => {
    if (!customer) return '';
    const shop = settings.shopName || t(lang, 'app.shopFallback');
    if (purpose === 'statement') {
      const statement = buildStatement({ customer, events, shop });
      return statementText({ statement, name: customer.name, lang, t });
    }
    if (purpose === 'reminder') {
      return `${shop} — ${customer.name} ji, aapka ₹${Math.abs(customer.balance).toLocaleString('en-IN')} baaki hai. Kripya bhugtan karein. Reply STOP to opt out.`;
    }
    return `${shop} — ${customer.name} ji, aapka balance ₹${Math.abs(customer.balance).toLocaleString('en-IN')} hai. Dhanyavaad!`;
  }, [customer, purpose, events, settings.shopName, lang]);

  const effectiveBody = body.trim() || suggestedBody;
  const safety = useMemo(
    () => evaluateWhatsAppSafety({
      customer,
      settings,
      messages,
      purpose,
      approved,
      now: Date.now()
    }),
    [customer, settings, messages, purpose, approved]
  );
  const wa = whatsappLinkFor(customer, effectiveBody);
  const isStopped = customer ? (settings.stopSuppressedCustomerIds || []).includes(customer.id) : false;

  const toggleStop = () => {
    if (!customer) return;
    feedback.tap();
    const stopped = new Set(settings.stopSuppressedCustomerIds || []);
    const optedOut = new Set(settings.receiptOptOut || []);
    if (stopped.has(customer.id)) {
      stopped.delete(customer.id);
      optedOut.delete(customer.id);
    } else {
      stopped.add(customer.id);
      optedOut.add(customer.id);
    }
    updateSettings({
      stopSuppressedCustomerIds: [...stopped],
      receiptOptOut: [...optedOut]
    });
  };

  const queueAutomated = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await queueAutomatedWhatsApp({
        customer,
        settings,
        messages,
        purpose,
        approved,
        body: effectiveBody,
        now: Date.now(),
        sender: async (message) => sendWhatsAppMessage({
          customerId: message.customerId,
          channel: 'whatsapp',
          body: message.body,
          purpose: message.purpose
        })
      });
      if (result.queued) {
        if (result.result?.delivered) {
          feedback.success();
          notify(t(lang, 'notifications.sentOk'), 'ok');
        } else if (result.result?.skipped) {
          feedback.tap();
          notify(t(lang, 'notifications.fallbackOpened'), 'error');
          window.open(wa.href, '_blank', 'noopener');
        } else {
          feedback.error();
          notify(t(lang, 'notifications.failedQueued'), 'error');
        }
      } else {
        feedback.error();
        notify(t(lang, 'notifications.blocked'), 'error');
      }
    } catch {
      feedback.error();
      notify(t(lang, 'notifications.blocked'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const timelineFor = (m) => messageTimeline(m);

  return (
    <div className="screen notifications">
      <header className="screen__top">
        <button type="button" className="icon-btn" onClick={() => navigate('/')} aria-label={t(lang, 'common.back')}>
          <ArrowLeft size={22} />
        </button>
        <div>
          <h1>{t(lang, 'notifications.title')}</h1>
          <p className="small muted">{t(lang, 'notifications.subtitle')}</p>
        </div>
        <span className="dispute-count">{inbox.length}</span>
      </header>

      <section className="settings-card">
        <h2><Bell size={18} /> {t(lang, 'notifications.inbox')}</h2>
        {inbox.length === 0 ? (
          <p className="small muted">{t(lang, 'notifications.inboxEmpty')}</p>
        ) : (
          <ul className="history-list">
            {inbox.map((item, i) => {
              const Icon = KIND_ICON[item.kind] || Bell;
              const name = item.customerId ? profileById.get(item.customerId)?.name : null;
              return (
                <li key={`${item.kind}-${item.refId || i}`}>
                  <button
                    type="button"
                    className="btn btn--ghost btn--full notification-row"
                    onClick={() => { feedback.tap(); navigate(item.route); }}
                  >
                    <Icon size={18} aria-hidden="true" />
                    <span>
                      <strong>{t(lang, `notifications.kind.${item.kind}`)}</strong>
                      {name ? <span className="small muted"> · {name}</span> : null}
                      {item.count ? <span className="small muted"> · {item.count}</span> : null}
                      {item.detail ? <span className="small muted"> · {t(lang, item.detail)}</span> : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <div className="small muted">
          {t(lang, 'notifications.staffApprovals')}: 0 · {t(lang, 'notifications.syncPending')}: 0
        </div>
      </section>

      <section className="settings-card">
        <h2><MessageCircle size={18} /> {t(lang, 'notifications.compose')}</h2>
        <label className="field-label" htmlFor="notif-customer">{t(lang, 'notifications.customer')}</label>
        <select
          id="notif-customer"
          className="plain-input"
          value={customer?.id || ''}
          onChange={(e) => setCustomerId(e.target.value)}
        >
          {customers.map((c) => (
            <option key={c.id} value={c.id}>{c.name} — {rupees(c.balance)}</option>
          ))}
        </select>

        <label className="field-label" htmlFor="notif-purpose">{t(lang, 'notifications.purpose')}</label>
        <select
          id="notif-purpose"
          className="plain-input"
          value={purpose}
          onChange={(e) => setPurpose(e.target.value)}
        >
          <option value="receipt">{t(lang, 'notifications.purposeReceipt')}</option>
          <option value="reminder">{t(lang, 'notifications.purposeReminder')}</option>
          <option value="statement">{t(lang, 'notifications.purposeStatement')}</option>
        </select>

        <label className="field-label" htmlFor="notif-body">{t(lang, 'notifications.body')}</label>
        <textarea
          id="notif-body"
          className="plain-input plain-input--area"
          rows={4}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder={suggestedBody}
        />

        {purpose === 'reminder' ? (
          <label className="setting-row setting-row--button">
            <span className="setting-row__text"><strong>{t(lang, 'notifications.approveReminder')}</strong></span>
            <button
              type="button"
              role="switch"
              aria-checked={approved}
              className={`switch${approved ? ' is-on' : ''}`}
              onClick={() => { feedback.tap(); setApproved((v) => !v); }}
            ><span /></button>
          </label>
        ) : null}

        <label className="setting-row setting-row--button">
          <span className="setting-row__text"><strong>{t(lang, 'notifications.whatsappAuto')}</strong></span>
          <button
            type="button"
            role="switch"
            aria-checked={Boolean(settings.whatsappAutoSendEnabled)}
            className={`switch${settings.whatsappAutoSendEnabled ? ' is-on' : ''}`}
            onClick={() => { feedback.tap(); updateSettings({ whatsappAutoSendEnabled: !settings.whatsappAutoSendEnabled }); }}
          ><span /></button>
        </label>

        <div className="safety-list" aria-label={t(lang, 'notifications.safety')}>
          <strong className="small">{t(lang, 'notifications.safety')}</strong>
          {safety.checks.map((check) => (
            <div key={check.code} className={`safety-row${check.ok ? '' : ' is-blocked'}`}>
              {check.ok ? <CheckCircle2 size={16} aria-hidden="true" /> : <XCircle size={16} aria-hidden="true" />}
              <span className="small">{t(lang, `notifications.check.${check.code}`)}</span>
            </div>
          ))}
        </div>

        <div className="report-actions">
          {safety.manualAllowed ? (
            <a
              className="btn btn--secondary btn--sm"
              href={wa.href}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => feedback.tap()}
            >
              <MessageCircle size={16} /> {t(lang, 'notifications.manualWhatsApp')}
            </a>
          ) : (
            <button type="button" className="btn btn--secondary btn--sm" disabled>
              <MessageCircle size={16} /> {t(lang, 'notifications.manualWhatsApp')}
            </button>
          )}
          <button
            type="button"
            className="btn btn--primary btn--sm"
            disabled={!customer || busy || !effectiveBody || !safety.allowed}
            onClick={queueAutomated}
          >
            <Send size={16} /> {busy ? '…' : t(lang, 'notifications.queueAuto')}
          </button>
        </div>
        <p className="small muted">{t(lang, 'notifications.autoNote')}</p>

        {customer ? (
          <button type="button" className="btn btn--ghost btn--sm" onClick={toggleStop}>
            <Ban size={16} /> {isStopped ? t(lang, 'notifications.allowCustomer') : t(lang, 'notifications.stopCustomer')}
          </button>
        ) : null}
      </section>

      <section className="settings-card">
        <h2><MessageSquareWarning size={18} /> {t(lang, 'notifications.timeline')}</h2>
        {messages.length === 0 ? (
          <p className="small muted">{t(lang, 'notifications.noMessages')}</p>
        ) : (
          <ul className="history-list">
            {[...messages].reverse().slice(0, 30).map((m) => {
              const name = profileById.get(m.customerId)?.name || m.customerId || '—';
              return (
                <li key={m.eventId || m.id} className="history-row">
                  <div>
                    <strong>{name}</strong>
                    <span className="small muted">
                      {' '}· {m.channel} · {m.purpose || m.source || ''} · {m.status} · {shortDate(m.at)}
                    </span>
                    <div className="timeline-steps" aria-label={t(lang, 'notifications.timeline')}>
                      {timelineFor(m).map((step) => (
                        <span key={step.key} className={`timeline-step is-${step.state}`}>
                          {t(lang, `notifications.step.${step.key}`)}
                        </span>
                      ))}
                    </div>
                    <span className="tiny muted">{m.body}</span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
