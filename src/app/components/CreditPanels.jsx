// Phase 13 UI: reliability badge with factors, safe credit sheet,
// settlement offer screen, collections forecast card.
// All numbers come from lib/credit.js — computed by code, explained on screen.

import React, { useMemo, useState } from 'react';
import { Gauge, HandCoins, Percent, Send, Check, X, IndianRupee } from 'lucide-react';
import { useApp } from '../store.jsx';
import { t } from '../lib/i18n.js';
import { rupees, shortDate } from '../lib/format.js';
import { feedback } from '../lib/feedback.js';
import {
  buildLedgers, reliabilityScore, creditCheck, forecastCollections,
  settlementFigures, settlementStatus
} from '../lib/credit.js';
import { waLink } from '../lib/statement.js';
import Sheet from './Sheet.jsx';
import Button from './Button.jsx';

const BAND_KEY = { good: 'credit.bandGood', fair: 'credit.bandFair', poor: 'credit.bandPoor' };
const COMPONENT_KEY = { on_time: 'credit.compOnTime', delay: 'credit.compDelay', promises: 'credit.compPromises' };

export function ReliabilityCard({ customerId, lang }) {
  const { events, creditConfig, version } = useApp();
  const rel = useMemo(() => {
    const ledger = buildLedgers(events).get(customerId) || null;
    return reliabilityScore(ledger, creditConfig, Date.now());
  }, [events, creditConfig, customerId, version]);

  return (
    <section className="credit-card" aria-label={t(lang, 'credit.reliabilityTitle')}>
      <div className="credit-card__head">
        <h2><Gauge size={18} /> {t(lang, 'credit.reliabilityTitle')}</h2>
        {rel.status === 'scored' ? (
          <span className={`reliability-badge reliability-badge--${rel.band}`}>
            <strong className="num">{rel.score}</strong>
            <span className="tiny">/100 · {t(lang, BAND_KEY[rel.band])}</span>
          </span>
        ) : (
          <span className="reliability-badge reliability-badge--none">{t(lang, 'credit.insufficient')}</span>
        )}
      </div>
      {rel.status === 'scored' ? (
        <>
          <div className="reliability-bar" role="img" aria-label={`${rel.score}/100`}>
            <span style={{ width: `${rel.score}%` }} className={`reliability-bar__fill reliability-bar__fill--${rel.band}`} />
          </div>
          <ul className="credit-factors">
            {rel.components.map((c) => (
              <li key={c.key}>
                <span className="credit-factors__label">{t(lang, COMPONENT_KEY[c.key] || c.label)}</span>
                <span className="credit-factors__detail small muted">{c.detail}</span>
                <span className="num credit-factors__points">{Math.round(c.points * 10) / 10}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <p className="small credit-why">{rel.explanation.join(' ')}</p>
    </section>
  );
}

export function CreditCheckSheet({ customer, lang, onClose }) {
  const { events, creditConfig, creditLimits, version } = useApp();
  const [amount, setAmount] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  const run = () => {
    const n = Math.round(Number(amount));
    if (!Number.isInteger(n) || n < 1) { setError(t(lang, 'credit.amountNeeded')); feedback.error(); return; }
    setError('');
    try {
      const ledger = buildLedgers(events).get(customer.id) || null;
      setResult(creditCheck(ledger, n, creditConfig, Date.now(), { creditLimit: creditLimits[customer.id] || null }));
      feedback.tap();
    } catch (err) {
      setError(err.message); feedback.error();
    }
  };

  return (
    <Sheet onClose={onClose} labelledBy="credit-check-title">
      <div className="sheet__head">
        <h2 id="credit-check-title">{t(lang, 'credit.checkTitle', { name: customer.name })}</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label={t(lang, 'common.close')}><X size={22} /></button>
      </div>
      <form onSubmit={(e) => { e.preventDefault(); run(); }} className="form-stack">
        <p className="small muted">{t(lang, 'credit.checkHint')}</p>
        <label className="field-label" htmlFor="credit-check-amount">{t(lang, 'credit.checkAmount')}</label>
        <input id="credit-check-amount" className="plain-input" inputMode="numeric"
          value={amount} onChange={(e) => { setAmount(e.target.value.replace(/[^\d]/g, '').slice(0, 8)); setResult(null); }}
          placeholder="500" autoComplete="off" />
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <Button type="submit" variant="primary" size="lg" full icon={Gauge}>{t(lang, 'credit.checkButton')}</Button>
      </form>
      {result ? (
        <div className={`credit-result credit-result--${result.indicator}`} role="status">
          <strong>{t(lang, `credit.indicator.${result.indicator}`)}</strong>
          <p className="small">{result.headline}</p>
          <ul className="credit-reasons">
            {result.reasons.map((r, i) => <li key={i} className="small">{r.text}</li>)}
          </ul>
          <p className="tiny muted">{result.disclaimer}</p>
        </div>
      ) : null}
    </Sheet>
  );
}

export function SettlementSheet({ customer, lang, onClose }) {
  const { createSettlement, settlementAction, getSettlements, notify, version } = useApp();
  const [amount, setAmount] = useState('');
  const [validDays, setValidDays] = useState('0');
  const [error, setError] = useState('');
  const [draft, setDraft] = useState(null);
  void version;
  const offers = getSettlements(customer.id);
  const balance = Math.max(0, Number(customer.balance) || 0);

  let figures = null;
  const amt = Math.round(Number(amount));
  if (balance > 0 && Number.isInteger(amt) && amt >= 1 && amt < balance) {
    try { figures = settlementFigures(balance, amt); } catch { figures = null; }
  }

  const makeDraft = () => {
    setError('');
    try {
      const offer = createSettlement({
        customerId: customer.id,
        settlementAmount: amt,
        validDays: Math.max(0, Math.min(60, Math.round(Number(validDays) || 0))),
        language: lang
      });
      setDraft(offer);
      feedback.success();
    } catch (err) {
      setError(err.message); feedback.error();
    }
  };

  const act = (offer, action, body) => {
    try {
      settlementAction(offer.id, action, body);
      feedback.success();
      notify(t(lang, 'common.done'), 'ok');
      if (action === 'send') window.open(waLink(body || offer.messageBody, customer.phone), '_blank', 'noopener');
    } catch (err) {
      setError(err.message); feedback.error();
    }
  };

  return (
    <Sheet onClose={onClose} labelledBy="settlement-title">
      <div className="sheet__head">
        <h2 id="settlement-title">{t(lang, 'credit.settleTitle', { name: customer.name })}</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label={t(lang, 'common.close')}><X size={22} /></button>
      </div>
      {balance <= 0 ? (
        <p className="small muted">{t(lang, 'credit.noBalance')}</p>
      ) : (
        <div className="form-stack">
          <p className="small muted">
            {t(lang, 'credit.balanceIs')} <strong className="num">{rupees(balance)}</strong>
          </p>
          <label className="field-label" htmlFor="settlement-amount">{t(lang, 'credit.settleAmount')}</label>
          <input id="settlement-amount" className="plain-input" inputMode="numeric"
            value={amount} onChange={(e) => { setAmount(e.target.value.replace(/[^\d]/g, '').slice(0, 8)); setDraft(null); }}
            placeholder={String(Math.round(balance * 0.8))} autoComplete="off" />
          {figures ? (
            <p className="small">
              {t(lang, 'credit.discountIs', { discount: rupees(figures.discount), pct: figures.discountPercent })}
            </p>
          ) : null}
          <label className="field-label" htmlFor="settlement-days">{t(lang, 'credit.validDays')}</label>
          <input id="settlement-days" className="plain-input" inputMode="numeric"
            value={validDays} onChange={(e) => setValidDays(e.target.value.replace(/[^\d]/g, '').slice(0, 2))} autoComplete="off" />
          {error ? <p className="form-error" role="alert">{error}</p> : null}
          <Button type="button" variant="primary" size="lg" full icon={Percent} onClick={makeDraft} disabled={!figures}>
            {t(lang, 'credit.makeOffer')}
          </Button>
          {draft ? (
            <div className="settlement-draft">
              <p className="small muted">{t(lang, 'credit.draftHint')}</p>
              <p className="settlement-body">{draft.messageBody}</p>
              <p className="tiny muted">{t(lang, 'credit.validUntil', { date: shortDate(draft.validUntil) })}</p>
              <SessionActions offer={draft} lang={lang} onAct={act} />
            </div>
          ) : null}
        </div>
      )}
      {offers.length ? (
        <div className="settlement-list">
          <h3 className="small">{t(lang, 'credit.pastOffers')}</h3>
          <ul className="history-list">
            {offers.slice(0, 5).map((o) => (
              <li key={o.id} className="history-row">
                <div>
                  <strong className="num">{rupees(o.settlementAmount)}</strong>
                  <span className="small muted">
                    {t(lang, `credit.offerStatus.${settlementStatus(o)}`)} · {shortDate(o.createdAt)}
                  </span>
                </div>
                <SessionActions offer={o} lang={lang} onAct={act} compact />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Sheet>
  );
}

function SessionActions({ offer, lang, onAct, compact = false }) {
  const status = settlementStatus(offer);
  const primary = compact ? 'btn btn--secondary btn--sm' : 'btn btn--primary btn--sm';
  if (status === 'draft') {
    return <button type="button" className={primary} onClick={() => onAct(offer, 'send')}><Send size={15} /> {t(lang, 'credit.sendOffer')}</button>;
  }
  if (status === 'sent') {
    return (
      <span className="settlement-actions">
        <button type="button" className={primary} onClick={() => onAct(offer, 'accept')}><Check size={15} /> {t(lang, 'credit.accepted')}</button>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => onAct(offer, 'decline')}><X size={15} /> {t(lang, 'credit.declined')}</button>
      </span>
    );
  }
  if (status === 'accepted') {
    return <button type="button" className={primary} onClick={() => onAct(offer, 'settle')}><IndianRupee size={15} /> {t(lang, 'credit.markPaid')}</button>;
  }
  return <span className="tiny muted">{t(lang, `credit.offerStatus.${status}`)}</span>;
}

export function ForecastCard({ lang }) {
  const { events, creditConfig, customers, version } = useApp();
  const forecast = useMemo(() => {
    const names = Object.fromEntries(customers.map((c) => [c.id, c.name]));
    return forecastCollections(buildLedgers(events), creditConfig, Date.now(), { names });
  }, [events, creditConfig, customers, version]);

  return (
    <section className="credit-card forecast-card" aria-label={t(lang, 'credit.forecastTitle')}>
      <div className="credit-card__head">
        <h2><HandCoins size={18} /> {t(lang, 'credit.forecastTitle')}</h2>
        <span className="tiny muted">{t(lang, 'credit.forecastDays', { days: forecast.horizonDays })}</span>
      </div>
      <p className="num forecast-range">
        {rupees(forecast.range.low)} – {rupees(forecast.range.high)}
      </p>
      <p className="small muted">{forecast.summary}</p>
      {forecast.customers.length ? (
        <ul className="credit-factors">
          {forecast.customers.map((l) => (
            <li key={l.customerId}>
              <span className="credit-factors__label">{l.name || l.customerId}</span>
              <span className="credit-factors__detail small muted">{l.explanation}</span>
              <span className="num credit-factors__points">{rupees(l.expected)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="tiny muted">{forecast.disclaimer}</p>
      {forecast.outstandingWithoutPromise > 0 ? (
        <p className="tiny muted">{t(lang, 'credit.noPromise', { amount: rupees(forecast.outstandingWithoutPromise) })}</p>
      ) : null}
    </section>
  );
}
