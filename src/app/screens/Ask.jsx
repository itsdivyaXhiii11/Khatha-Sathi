import React, { useState } from 'react';
import { Search, ArrowRight, MessageCircleQuestion, RefreshCw, PhoneCall, Mic } from 'lucide-react';
import { useApp } from '../store.jsx';
import { t } from '../lib/i18n.js';
import { rupees } from '../lib/format.js';
import { ShieldAlert } from 'lucide-react';
import { feedback } from '../lib/feedback.js';
import { resolveCustomer } from '../../nlu/customers.js';
import Avatar from '../components/Avatar.jsx';
import AnalyticsAnswer from '../components/AnalyticsAnswer.jsx';
import { detectAnalyticsQuestion, answerAnalyticsQuestion } from '../lib/analyticsQa.js';
import { navigate } from '../lib/router.js';

const EXAMPLES = ['ask.example1', 'ask.example2', 'ask.example3'];

export default function Ask({ lang, onVoice }) {
  const { customers, events, isDisputed } = useApp();
  const [query, setQuery] = useState('');
  const [result, setResult] = useState(null);
  const [asked, setAsked] = useState(false);
  const [phoneQuery, setPhoneQuery] = useState('');
  const [verifiedCustomer, setVerifiedCustomer] = useState(null);
  const [phoneError, setPhoneError] = useState('');

  const run = (text) => {
    const value = String(text ?? '').trim();
    if (!value) return;
    feedback.tap();
    setQuery(value);
    setAsked(true);
    const analyticsQ = detectAnalyticsQuestion(value, { customers });
    if (analyticsQ?.id === 'customerHistory') {
      const customer = customers.find((c) => c.id === analyticsQ.customerId);
      if (customer) { setResult({ kind: 'found', customer }); return; }
    }
    if (analyticsQ) {
      setResult({ kind: 'analytics', result: answerAnalyticsQuestion(analyticsQ, { events, customers, now: Date.now() }) });
      return;
    }
    const resolution = resolveCustomer(value, customers);
    if (resolution.ambiguous && resolution.candidates.length) {
      setResult({ kind: 'ambiguous', candidates: resolution.candidates });
      return;
    }
    if (resolution.best) {
      const customer = customers.find((c) => c.id === resolution.best.customer.id);
      setResult({ kind: 'found', customer });
      return;
    }
    setResult({ kind: 'notfound' });
  };

  const askOne = (customer) => {
    feedback.tap();
    setResult({ kind: 'found', customer });
  };

  const verifyPhone = (event) => {
    event.preventDefault();
    feedback.tap();
    const digits = String(phoneQuery || '').replace(/\D/g, '');
    if (!digits) { setPhoneError(t(lang, 'balanceVerify.notFound')); setVerifiedCustomer(null); return; }
    const match = customers.find((c) => String(c.phone || '').replace(/\D/g, '') === digits);
    if (match) {
      setVerifiedCustomer(match);
      setPhoneError('');
    } else {
      setVerifiedCustomer(null);
      setPhoneError(t(lang, 'balanceVerify.notFound'));
      feedback.error();
    }
  };

  return (
    <div className="screen ask">
      <header className="screen__top">
        <div>
          <h1>{t(lang, 'ask.title')}</h1>
          <p className="small muted">{t(lang, 'ask.subtitle')}</p>
        </div>
      </header>

      <form className="ask-form" onSubmit={(e) => { e.preventDefault(); run(query); }}>
        <div className="search-box search-box--ask">
          <MessageCircleQuestion size={20} aria-hidden="true" />
          <input
            value={query}
            onChange={(e) => { setQuery(e.target.value); setAsked(false); }}
            placeholder={t(lang, 'ask.placeholder')}
            aria-label={t(lang, 'ask.placeholder')}
            autoComplete="off"
          />
          {onVoice ? (
            <button type="button" className="ask-submit" aria-label={t(lang, 'home.micHint')} onClick={() => onVoice()}>
              <Mic size={20} />
            </button>
          ) : null}
          <button type="submit" className="ask-submit" aria-label={t(lang, 'ask.askButton')} disabled={!query.trim()}>
            <ArrowRight size={20} />
          </button>
        </div>
      </form>

      <div className="filter-chips" aria-label={t(lang, 'analytics.title')}>
        {['analytics.q1', 'analytics.q2', 'analytics.q3', 'analytics.q4', 'analytics.q5', 'analytics.q6'].map((key) => (
          <button key={key} type="button" className="chip" onClick={() => run(t(lang, key))}>{t(lang, key)}</button>
        ))}
      </div>

      {result?.kind === 'analytics' ? <AnalyticsAnswer lang={lang} result={result.result} /> : null}

      {result?.kind === 'found' && result.customer ? (
        <div className="answer-card">
          <div className="answer-card__top">
            <Avatar name={result.customer.name} size={48} />
            <div>
              <span className="small muted">{t(lang, 'ask.found')}</span>
              <h2>{result.customer.name}</h2>
            </div>
          </div>
          <p className={`answer-card__amount num num--xl${result.customer.balance > 0 && result.customer.ageDays >= 30 ? ' text-overdue' : ''}`}>
            {rupees(Math.abs(result.customer.balance))}
          </p>
          {events.some((e) => e.data?.customerId === result.customer.id && isDisputed(e.id)) ? (
            <span className="disputed-chip"><ShieldAlert size={13} /> {t(lang, 'dispute.underDispute')}</span>
          ) : null}
          <p className="muted">
            {result.customer.balance > 0
              ? t(lang, 'ask.balanceIs', { name: result.customer.name, amount: rupees(result.customer.balance) })
              : result.customer.balance < 0
                ? t(lang, 'ask.advance', { name: result.customer.name, amount: rupees(-result.customer.balance) })
                : t(lang, 'ask.noDues', { name: result.customer.name })}
          </p>
          <div className="answer-card__actions">
            <button type="button" className="btn btn--secondary btn--sm" onClick={() => navigate(`/customers/${encodeURIComponent(result.customer.id)}`)}>
              {t(lang, 'customers.open')}
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => { setAsked(false); setResult(null); setQuery(''); }}>
              <RefreshCw size={16} /> {t(lang, 'ask.tryAgain')}
            </button>
          </div>
        </div>
      ) : null}

      {result?.kind === 'ambiguous' ? (
        <div className="answer-card answer-card--plain">
          <p className="muted">{t(lang, 'voice.notUnderstood')}</p>
          <div className="candidate-list">
            {result.candidates.map((candidate) => {
              const customer = customers.find((c) => c.id === candidate.id);
              if (!customer) return null;
              return (
                <button key={candidate.id} type="button" className="customer-result" onClick={() => askOne(customer)}>
                  <Avatar name={customer.name} size={36} />
                  <span>{customer.name}</span>
                  <em className="tabular">{rupees(customer.balance)}</em>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {asked && result?.kind === 'notfound' ? (
        <div className="answer-card answer-card--plain">
          <p className="muted">{t(lang, 'ask.notFound')}</p>
          <button type="button" className="btn btn--secondary btn--sm" onClick={() => navigate('/customers')}>
            {t(lang, 'customers.title')} <ArrowRight size={16} />
          </button>
        </div>
      ) : null}

      <section className="balance-verify">
        <h2><PhoneCall size={18} /> {t(lang, 'balanceVerify.title')}</h2>
        <p className="small muted">{t(lang, 'balanceVerify.hint')}</p>
        <form onSubmit={verifyPhone}>
          <input
            className="plain-input"
            value={phoneQuery}
            onChange={(e) => { setPhoneQuery(e.target.value); setVerifiedCustomer(null); setPhoneError(''); }}
            placeholder={t(lang, 'balanceVerify.phone')}
            aria-label={t(lang, 'balanceVerify.phone')}
            inputMode="tel"
            autoComplete="off"
          />
          <button type="submit" className="btn btn--primary btn--full"><PhoneCall size={18} /> {t(lang, 'balanceVerify.check')}</button>
        </form>
        {phoneError ? <p className="form-error" role="alert">{phoneError}</p> : null}
        {verifiedCustomer ? (
          <div className="answer-card answer-card--verified">
            <span className="small muted">{t(lang, 'balanceVerify.verified', { name: verifiedCustomer.name })}</span>
            <p className={`answer-card__amount num num--xl${verifiedCustomer.balance > 0 && verifiedCustomer.ageDays >= 30 ? ' text-overdue' : ''}`}>
              {rupees(Math.abs(verifiedCustomer.balance))}
            </p>
            <p className="muted">
              {verifiedCustomer.balance > 0
                ? t(lang, 'ask.balanceIs', { name: verifiedCustomer.name, amount: rupees(verifiedCustomer.balance) })
                : verifiedCustomer.balance < 0
                  ? t(lang, 'ask.advance', { name: verifiedCustomer.name, amount: rupees(-verifiedCustomer.balance) })
                  : t(lang, 'ask.noDues', { name: verifiedCustomer.name })}
            </p>
          </div>
        ) : null}
      </section>

      <section className="examples">
        <h2>{t(lang, 'ask.examplesTitle')}</h2>
        <div className="example-chips">
          {EXAMPLES.map((key) => (
            <button key={key} type="button" className="example-chip" onClick={() => run(t(lang, key))}>
              <Search size={16} /> {t(lang, key)}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
