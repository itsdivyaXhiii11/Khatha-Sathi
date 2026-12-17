import React, { useEffect, useRef, useState } from 'react';
import { Check, Clock, MessageCircle, PhoneCall, PhoneOutgoing, X } from 'lucide-react';
import { useApp } from '../store.jsx';
import { t } from '../lib/i18n.js';
import { rupees } from '../lib/format.js';
import { feedback } from '../lib/feedback.js';
import { speakText, stopSpeaking } from '../lib/speech.js';
import { reminderSpeechText, reminderWhatsAppLink } from '../lib/reminders.js';
import Avatar from './Avatar.jsx';

/**
 * Voice-call style reminder. Incoming mode announces a due promise/balance
 * to the shopkeeper (spoken aloud); outbound mode (from a customer profile)
 * "calls" the customer with the reminder spoken. Always ends with the
 * WhatsApp deep link as the real-world fallback — no telephony is faked.
 */
export default function ReminderCall({ reminder, lang, mode = 'incoming', onDone, onSnooze, onClose }) {
  const { settings, sendWhatsAppMessage, notify } = useApp();
  const spokenRef = useRef(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [fallbackHref, setFallbackHref] = useState('');
  const outbound = mode === 'outbound';

  useEffect(() => {
    if (!reminder || spokenRef.current) return;
    spokenRef.current = true;
    const sentence = reminderSpeechText(reminder, lang, { forCustomer: outbound });
    speakText(sentence, lang).catch(() => {});
    return () => stopSpeaking();
    // Speak once per reminder shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reminder?.customerId, reminder?.kind]);

  if (!reminder) return null;

  const handleWhatsApp = async () => {
    if (sending) return;
    const phoneDigits = String(reminder.phone || '').replace(/[^\d]/g, '');
    if (phoneDigits.length < 10) {
      feedback.error();
      notify(t(lang, 'call.whatsappPhoneMissing'), 'error');
      return;
    }
    const suppressed = (settings.stopSuppressedCustomerIds || []).includes(reminder.customerId)
      || (settings.receiptOptOut || []).includes(reminder.customerId);
    if (suppressed) {
      feedback.error();
      notify(t(lang, 'call.whatsappBlocked'), 'error');
      return;
    }
    setSending(true);
    setFallbackHref('');
    const shop = String(settings.shopName || '').trim();
    const body = `${shop ? `${shop} — ` : ''}${reminderSpeechText(reminder, lang, { forCustomer: true })}`;
    const result = await sendWhatsAppMessage({
      customerId: reminder.customerId,
      body,
      purpose: 'reminder',
      channel: 'whatsapp'
    });
    setSending(false);
    if (result.delivered) {
      setSent(true);
      feedback.success();
      notify(t(lang, 'call.whatsappSent'), 'ok');
      return;
    }
    // No WhatsApp Cloud API keys on the relay (or provider failure): fall back to
    // opening WhatsApp with the customer's number and the reminder pre-filled.
    feedback.tap();
    notify(t(lang, result.skipped ? 'call.whatsappFallback' : 'call.whatsappFailed'), 'error');
    const link = reminderWhatsAppLink(reminder, lang);
    const opened = window.open(link, '_blank', 'noopener');
    if (!opened) setFallbackHref(link);
  };

  const dueLine = reminder.kind === 'promise-due'
    ? t(lang, 'call.dueToday', { amount: rupees(reminder.amount) })
    : reminder.kind === 'promise-overdue'
      ? t(lang, 'call.brokenPromise', { amount: rupees(reminder.amount) })
      : reminder.kind === 'overdue'
        ? t(lang, 'call.overdueLine', { amount: rupees(reminder.amount), days: reminder.ageDays || 0 })
        : t(lang, 'call.manualLine', { amount: rupees(reminder.amount) });

  return (
    <div className="reminder-call" role="dialog" aria-modal="true" aria-label={t(lang, 'call.title')}>
      <div className="reminder-call__card">
        <button
          type="button"
          className="icon-btn reminder-call__close"
          onClick={() => { feedback.tap(); onClose?.(); }}
          aria-label={t(lang, 'common.close')}
        >
          <X size={20} />
        </button>

        <span className="reminder-call__badge">
          {outbound ? <PhoneOutgoing size={14} /> : <PhoneCall size={14} />}
          {outbound ? t(lang, 'call.outgoingTitle') : t(lang, 'call.incomingTitle')}
        </span>

        <div className="reminder-call__avatar">
          <Avatar name={reminder.name} size={84} />
          <span className="reminder-call__ring" aria-hidden="true" />
        </div>

        <h2 className="reminder-call__name">{reminder.name}</h2>
        <p className="reminder-call__amount num">{rupees(reminder.amount)}</p>
        <p className="reminder-call__due">{dueLine}</p>

        <div className="reminder-call__bars" aria-hidden="true">
          <i /><i /><i /><i /><i />
        </div>
        <p className="small muted reminder-call__speech">
          “{reminderSpeechText(reminder, lang, { forCustomer: outbound })}”
        </p>

        <div className="reminder-call__actions">
          <button
            type="button"
            className="btn btn--secondary btn--lg"
            onClick={() => { feedback.tap(); onSnooze?.(reminder); }}
          >
            <Clock size={18} /> {t(lang, 'call.later')}
          </button>
          <button
            type="button"
            className="btn btn--secondary btn--lg"
            onClick={handleWhatsApp}
            disabled={sending}
          >
            <MessageCircle size={18} /> {sending ? t(lang, 'call.whatsappSending') : t(lang, 'call.whatsapp')}
          </button>
          <button
            type="button"
            className="btn btn--primary btn--lg"
            onClick={() => { feedback.success(); onDone?.(reminder); }}
          >
            <Check size={18} /> {t(lang, 'call.done')}
          </button>
        </div>
        {sent ? <p className="small muted reminder-call__status">{t(lang, 'call.whatsappSent')}</p> : null}
        {fallbackHref ? (
          <p className="small reminder-call__status">
            <a href={fallbackHref} target="_blank" rel="noopener noreferrer">{t(lang, 'call.whatsapp')}</a>
          </p>
        ) : null}
      </div>
    </div>
  );
}
