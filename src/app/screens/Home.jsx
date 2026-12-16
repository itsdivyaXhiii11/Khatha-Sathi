import React, { useMemo, useState } from 'react';
import {
  Mic, Undo2, ChevronRight, ShieldCheck, ShieldAlert, AlertTriangle, ArrowUpRight, ArrowDownLeft, NotebookPen, Bell, Bot
} from 'lucide-react';
import { useApp } from '../store.jsx';
import { t } from '../lib/i18n.js';
import { rupees, totalOverdue, dayLabel } from '../lib/format.js';
import { feedback } from '../lib/feedback.js';
import Avatar from '../components/Avatar.jsx';
import LanguageToggle from '../components/LanguageToggle.jsx';
import { navigate } from '../lib/router.js';
import { isBackupDue } from '../lib/backup.js';
import InstallPrompt from '../components/InstallPrompt.jsx';
import { requestMicPermission, speechRecognitionSupport } from '../lib/speech.js';

const MONEY = new Set(['credit', 'payment', 'writeoff']);

export default function Home({ lang, onVoice, onManual }) {
  const {
    totals, ageing, events, customers, profileById, settings, setLanguage,
    verify, undo, lockNow, notify, getOpenDisputes, isDisputed, updateSettings
  } = useApp();
  const [pendingUndo, setPendingUndo] = useState(null);

  const overdue = totalOverdue(ageing);
  const voided = useMemo(
    () => new Set(events.filter((e) => e.type === 'undo').map((e) => e.data?.targetId).filter(Boolean)),
    [events]
  );
  const recent = useMemo(
    () => events.filter((e) => MONEY.has(e.type)).slice(-8).reverse(),
    [events]
  );
  const verified = useMemo(() => verify().ok, [verify, events]);
  const disputes = getOpenDisputes();
  const backupDue = isBackupDue(settings);
  const nameFor = (customerId) => profileById.get(customerId)?.name || customerId || '';

  const confirmUndo = (event) => {
    try {
      undo(event.id, 'Undo from Home');
      feedback.undo();
      notify(t(lang, 'home.undoDone'), 'ok');
    } catch {
      feedback.error();
    } finally {
      setPendingUndo(null);
    }
  };

  return (
    <div className="screen home">
      <header className="screen__top">
        <div className="shop-id">
          <span className="brand-mark brand-mark--small"><span className="brand-mark__dot" /></span>
          <div>
            <p className="tiny muted">{t(lang, 'home.greeting')}</p>
            <h1 className="shop-id__name">{settings.shopName || t(lang, 'app.shopFallback')}</h1>
          </div>
        </div>
        <div className="top-actions">
          <LanguageToggle value={lang} onChange={setLanguage} />
          <button type="button" className="icon-btn" onClick={() => { feedback.tap(); navigate('/notifications'); }} aria-label={t(lang, 'notifications.title')}>
            <Bell size={21} />
          </button>
          <button type="button" className="icon-btn" onClick={lockNow} aria-label={t(lang, 'reports.lock')}>
            <ShieldCheck size={21} />
          </button>
        </div>
      </header>

      <InstallPrompt lang={lang} />

      {!settings.micGranted && speechRecognitionSupport() ? (
        <section className="chotu-turnon-card">
          <span className="chotu-turnon-card__icon"><Bot size={24} /></span>
          <div className="chotu-turnon-card__text">
            <strong>{t(lang, 'chotu.turnOnTitle')}</strong>
            <span className="small muted">{t(lang, 'chotu.turnOnHint')}</span>
          </div>
          <button
            type="button"
            className="btn btn--primary"
            onClick={async () => {
              feedback.mic();
              const result = await requestMicPermission().catch(() => 'denied');
              updateSettings({ micGranted: result === 'granted', chotuEnabled: true, chotuWakeEnabled: true });
              if (result === 'granted') notify(t(lang, 'chotu.listeningForYou'), 'ok');
            }}
          >
            {t(lang, 'chotu.turnOn')}
          </button>
        </section>
      ) : null}

      {settings.chotuEnabled ? (
        <button type="button" className="chotu-home-card" onClick={() => { feedback.tap(); navigate('/chotu'); }}>
          <span className="chotu-home-card__icon"><Bot size={22} /></span>
          <span className="chotu-home-card__text">
            <strong>{t(lang, 'home.chotu')}</strong>
            <span className="small muted">{t(lang, settings.chotuWakeEnabled ? 'home.chotuWakeHint' : 'home.chotuHint')}</span>
          </span>
          <ChevronRight size={19} />
        </button>
      ) : null}

      <section className="balance-hero">
        <div className="balance-hero__top">
          <span>{t(lang, 'home.collect')}</span>
          <span className={`verified-chip${verified ? ' is-ok' : ''}`}>
            <ShieldCheck size={14} /> {t(lang, 'home.verified')}
          </span>
        </div>
        <p className="balance-hero__amount num num--hero">{rupees(totals.outstanding)}</p>
        <div className="balance-hero__foot">
          <span>{t(lang, totals.debtors === 1 ? 'home.collectHintOne' : 'home.collectHint', { count: totals.debtors })}</span>
          {totals.advances > 0 ? (
            <span className="balance-hero__advance">{t(lang, 'home.advances')} {rupees(totals.advances)}</span>
          ) : null}
        </div>
        <button type="button" className="hero-mic" onClick={() => { feedback.mic(); onVoice(); }}>
          <Mic size={20} strokeWidth={2.4} />
          <span>{t(lang, 'home.micHint')}</span>
        </button>
      </section>

      {backupDue ? (
        <section className="backup-nudge" aria-label={t(lang, 'backup.nudgeTitle')}>
          <div>
            <strong>{t(lang, 'backup.nudgeTitle')}</strong>
            <p className="small muted">{t(lang, 'backup.nudgeBody')}</p>
          </div>
          <div className="backup-nudge__actions">
            <button type="button" className="btn btn--primary btn--sm" onClick={() => navigate('/settings')}>{t(lang, 'backup.now')}</button>
            <button type="button" className="text-btn" onClick={() => updateSettings({ backupReminderDismissedAt: Date.now() })}>{t(lang, 'backup.later')}</button>
          </div>
        </section>
      ) : null}

      <div className="home-cards">
        {overdue > 0 ? (
          <section className="overdue-card">
            <div className="overdue-card__icon"><AlertTriangle size={22} /></div>
            <div className="overdue-card__text">
              <span className="small">{t(lang, 'home.overdue')}</span>
              <strong className="num num--lg">{rupees(overdue)}</strong>
              <span className="tiny">{t(lang, 'home.overdueHint')}</span>
            </div>
            <button type="button" className="overdue-card__link" onClick={() => navigate('/customers')} aria-label={t(lang, 'home.seeAll')}>
              <ChevronRight size={20} />
            </button>
          </section>
        ) : (
          <section className="clear-card">
            <div className="clear-card__icon"><ShieldCheck size={21} /></div>
            <div>
              <strong>{t(lang, 'home.allClear')}</strong>
              <p className="small muted">{t(lang, 'home.allClearHint')}</p>
            </div>
          </section>
        )}
      </div>

      {disputes.length ? (
        <section className="dispute-banner">
          <button type="button" className="dispute-banner__link" onClick={() => navigate('/disputes')} aria-label={t(lang, 'disputes.title')}>
            <span className="dispute-banner__icon"><ShieldAlert size={20} /></span>
            <span className="dispute-banner__main">
              <strong>{t(lang, 'disputes.title')} · {disputes.length}</strong>
              <span className="small muted">{t(lang, 'disputes.subtitle')}</span>
            </span>
            <ChevronRight size={19} />
          </button>
        </section>
      ) : null}

      <section className="recent">
        <div className="section-head">
          <h2>{t(lang, 'home.recent')}</h2>
          <a className="text-btn" href="#/customers">
            {t(lang, 'home.seeAll')} <ChevronRight size={16} />
          </a>
        </div>

        {recent.length === 0 ? (
          <div className="empty-card">
            <span className="empty-card__icon"><NotebookPen size={26} /></span>
            <h3>{t(lang, 'home.noEntriesTitle')}</h3>
            <p className="muted">{t(lang, 'home.noEntriesBody')}</p>
            <div className="empty-card__actions">
              <button type="button" className="btn btn--primary" onClick={() => { feedback.mic(); onVoice(); }}>
                <Mic size={19} /> {t(lang, 'home.firstEntry')}
              </button>
              <button type="button" className="btn btn--secondary" onClick={() => onManual?.()}>
                {t(lang, 'home.typeEntry')}
              </button>
            </div>
          </div>
        ) : (
          <ul className="entry-list">
            {recent.map((event) => {
              const name = nameFor(event.data?.customerId);
              const isUndone = voided.has(event.id);
              const isCredit = event.type === 'credit';
              const disputed = isDisputed(event.id);
              const label = event.type === 'credit'
                ? t(lang, 'home.entryCredit')
                : event.type === 'payment'
                  ? t(lang, 'home.entryPayment')
                  : t(lang, 'home.entryWriteoff');
              return (
                <li key={event.id} className={`entry-row${isUndone ? ' is-undone' : ''}${disputed ? ' is-disputed' : ''}`}>
                  <Avatar name={name} size={44} />
                  <div className="entry-row__main">
                    <strong>{name}</strong>
                    <span className="small muted">{label} · {dayLabel(event.at, lang, t)}</span>
                    {event.data?.items?.length ? <span className="tiny muted">{event.data.items.join(' · ')}</span> : null}
                    {disputed ? <span className="disputed-chip"><ShieldAlert size={12} /> {t(lang, 'dispute.underDispute')}</span> : null}
                  </div>
                  <div className={`entry-row__amount${isCredit ? '' : event.type === 'writeoff' ? ' is-writeoff' : ' is-payment'}`}>
                    <span className="num">{isCredit ? '+' : '−'}{rupees(event.data?.amount)}</span>
                    {isCredit ? <ArrowUpRight size={14} /> : <ArrowDownLeft size={14} />}
                  </div>
                  {!isUndone ? (
                    <button
                      type="button"
                      className="entry-row__undo"
                      onClick={() => { feedback.tap(); setPendingUndo(event); }}
                      aria-label={t(lang, 'home.undoEntry')}
                      title={t(lang, 'home.undoEntry')}
                    >
                      <Undo2 size={18} />
                    </button>
                  ) : (
                    <span className="entry-row__undone-tag">{t(lang, 'common.undo')}</span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {pendingUndo ? (
        <div className="undo-bar" role="dialog" aria-label={t(lang, 'home.undoEntry')}>
          <p>{t(lang, 'home.undoConfirm')}</p>
          <div className="undo-bar__actions">
            <button type="button" className="btn btn--secondary btn--sm" onClick={() => setPendingUndo(null)}>
              {t(lang, 'common.no')}
            </button>
            <button type="button" className="btn btn--primary btn--sm" onClick={() => confirmUndo(pendingUndo)}>
              {t(lang, 'common.yes')}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
