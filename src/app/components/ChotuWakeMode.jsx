import React, { useState } from 'react';
import { X, Mic, ArrowUp } from 'lucide-react';
import { t } from '../lib/i18n.js';

/**
 * Phase 3 — “Hey Chotu” Wake Mode.
 *
 * A full-page warm glow over the preserved screen underneath: Chotu's orb
 * breathes/pulses while listening, the live transcript sits in a caption bar,
 * and the surface sleeps back to the page the shopkeeper was on. Presentation
 * only — recognition and command handling live in App.jsx, so typed, spoken
 * and wake-word input all share one pipeline.
 */
export default function ChotuWakeMode({ lang, stage = 'listening', interim = '', onClose, onSubmitText }) {
  const [draft, setDraft] = useState('');
  const listening = stage === 'listening';
  const statusKey = stage === 'thinking' ? 'wakeMode.thinking' : stage === 'active' ? 'wakeMode.active' : 'wakeMode.listening';

  const submit = (e) => {
    e.preventDefault();
    const value = draft.trim();
    if (!value) return;
    setDraft('');
    onSubmitText?.(value);
  };

  return (
    <div className={`wake-mode wake-mode--${stage}`} role="dialog" aria-modal="true" aria-label={t(lang, 'wakeMode.title')}>
      <div className="wake-mode__glow" aria-hidden="true" />
      <button type="button" className="icon-btn wake-mode__close" onClick={onClose} aria-label={t(lang, 'common.close')}>
        <X size={22} />
      </button>

      <div className="wake-mode__center">
        <div className="wake-orb" aria-hidden="true">
          <span className="wake-orb__ring wake-orb__ring--1" />
          <span className="wake-orb__ring wake-orb__ring--2" />
          <span className="wake-orb__ring wake-orb__ring--3" />
          <span className="wake-orb__core"><Mic size={34} /></span>
        </div>
        <p className="wake-mode__status" role="status">{t(lang, statusKey)}</p>
        <div className="wake-mode__chips">
          {['analytics.q1', 'analytics.q4', 'analytics.q3'].map((key) => (
            <button
              key={key}
              type="button"
              className="chip wake-mode__chip"
              disabled={!listening}
              onClick={() => onSubmitText?.(t(lang, key))}
            >
              {t(lang, key)}
            </button>
          ))}
        </div>
      </div>

      <div className="wake-mode__caption">
        <p className="wake-mode__transcript" aria-live="polite">
          {interim || (listening ? t(lang, 'wakeMode.sayNow') : '…')}
        </p>
        <form className="wake-mode__type" onSubmit={submit}>
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={t(lang, 'wakeMode.typePlaceholder')}
            aria-label={t(lang, 'wakeMode.typePlaceholder')}
            autoComplete="off"
          />
          <button type="submit" className="ask-submit" aria-label={t(lang, 'wakeMode.send')} disabled={!draft.trim()}>
            <ArrowUp size={20} />
          </button>
        </form>
      </div>
    </div>
  );
}
