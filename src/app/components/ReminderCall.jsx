import React, { useEffect, useRef } from 'react';
import { Check, Clock, MessageCircle, PhoneCall, PhoneOutgoing, X } from 'lucide-react';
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
  const spokenRef = useRef(false);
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
          <a
            className="btn btn--secondary btn--lg"
            href={reminderWhatsAppLink(reminder, lang)}
            target="_blank"
            rel="noreferrer"
            onClick={() => feedback.tap()}
          >
            <MessageCircle size={18} /> {t(lang, 'call.whatsapp')}
          </a>
          <button
            type="button"
            className="btn btn--primary btn--lg"
            onClick={() => { feedback.success(); onDone?.(reminder); }}
          >
            <Check size={18} /> {t(lang, 'call.done')}
          </button>
        </div>
      </div>
    </div>
  );
}
