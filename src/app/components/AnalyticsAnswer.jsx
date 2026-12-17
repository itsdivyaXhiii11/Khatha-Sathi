import React from 'react';
import { t } from '../lib/i18n.js';
import { rupees } from '../lib/format.js';

/** Spoken answer for an analytics result (same numbers as the card). */
export function analyticsSentence(lang, result, { includeRows = true } = {}) {
  if (!result) return t(lang, 'analytics.unsupported');
  const amount = rupees(result.amount || 0);
  switch (result.id) {
    case 'paymentsReceived':
      return t(lang, 'analytics.spoken.paymentsReceived', { amount, period: t(lang, `analytics.period.${result.period || 'all'}`) });
    case 'creditGiven':
      return t(lang, 'analytics.spoken.creditGiven', { amount, period: t(lang, `analytics.period.${result.period || 'all'}`) });
    case 'topDebtors':
      return result.rows?.length
        ? t(lang, 'analytics.spoken.topDebtors', { name: result.rows[0].name, amount: rupees(result.rows[0].amount) })
        : t(lang, 'analytics.spoken.noDues');
    case 'overdue30':
      return t(lang, 'analytics.spoken.overdue30', { amount });
    case 'longestUnpaid':
      return result.name
        ? t(lang, 'analytics.spoken.longestUnpaid', { name: result.name, days: result.days, amount: rupees(result.amount || 0) })
        : t(lang, 'analytics.spoken.noDues');
    case 'recoveryTrend':
      if (result.direction === 'none') return t(lang, 'analytics.spoken.recoveryNone');
      return t(lang, `analytics.spoken.recovery${result.direction === 'up' ? 'Up' : result.direction === 'down' ? 'Down' : 'Flat'}`, {
        current: rupees(result.current || 0),
        previous: rupees(result.previous || 0),
        pct: result.pct == null ? '—' : Math.abs(result.pct)
      });
    case 'periodTotals': {
      const period = t(lang, `analytics.period.${result.period || 'all'}`);
      if (!result.count) return t(lang, 'analytics.spoken.periodTotalsEmpty', { period });
      const summary = t(lang, 'analytics.spoken.periodTotals', {
        period,
        credit: rupees(result.credit || 0),
        creditCount: result.creditCount || 0,
        payment: rupees(result.payment || 0),
        paymentCount: result.paymentCount || 0,
        total: rupees(result.total || 0),
        net: rupees(result.net || 0)
      });
      if (!includeRows) return summary;
      const rows = result.rows || [];
      const shown = rows.slice(0, 10).map((r) => t(lang, 'analytics.spoken.periodTotalsCustomer', {
        name: r.name,
        credit: rupees(r.credit || 0),
        payment: rupees(r.payment || 0),
        net: rupees(r.net || 0)
      }));
      if (rows.length > 10) shown.push(t(lang, 'analytics.spoken.periodTotalsMore', { count: rows.length - 10 }));
      return [summary, ...shown].join('\n');
    }
    case 'shopTotals':
      return t(lang, 'analytics.spoken.shopTotals', { amount: rupees(result.totalDue || 0), count: result.debtors || 0 });
    case 'customerHistory':
      return t(lang, 'analytics.spoken.customerHistory', { name: result.name || '', amount: rupees(Math.abs(result.balance || 0)) });
    default:
      return t(lang, 'analytics.unsupported');
  }
}

function Bars({ rows }) {
  const max = Math.max(1, ...rows.map((r) => r.amount || 0));
  return (
    <div className="analytics-bars" role="table">
      {rows.map((r) => (
        <div key={r.customerId} className="analytics-bar-row">
          <span className="analytics-bar__label">{r.name}{r.days != null ? ` · ${r.days}d` : ''}</span>
          <span className="analytics-bar__track"><span className="analytics-bar__fill" style={{ width: `${Math.max(3, Math.round(((r.amount || 0) / max) * 100))}%` }} /></span>
          <strong className="tabular">{rupees(r.amount || 0)}</strong>
        </div>
      ))}
    </div>
  );
}

/** Readable answer card shared by the Ask screen and the voice overlay sheet. */
export default function AnalyticsAnswer({ lang, result }) {
  if (!result) return null;
  if (result.id === 'unsupported') {
    return (
      <section className="ageing-card analytics-card">
        <h2>{t(lang, 'analytics.title')}</h2>
        <p>{t(lang, 'analytics.unsupported')}</p>
      </section>
    );
  }
  return (
    <section className="ageing-card analytics-card">
      <h2>{t(lang, `analytics.${result.id}.title`)}</h2>
      <p className="analytics-sentence">{analyticsSentence(lang, result, { includeRows: false })}</p>
      {(result.id === 'topDebtors' || result.id === 'overdue30' || result.id === 'longestUnpaid') && result.rows?.length
        ? <Bars rows={result.rows} />
        : null}
      {result.id === 'periodTotals' ? (
        <>
          <table className="analytics-table">
            <tbody>
              <tr>
                <td>{t(lang, 'analytics.periodTotals.credit')}</td>
                <td className="tabular">{rupees(result.credit || 0)}</td>
                <td className="small muted">{t(lang, 'analytics.count', { count: result.creditCount || 0 })}</td>
              </tr>
              <tr>
                <td>{t(lang, 'analytics.periodTotals.payment')}</td>
                <td className="tabular">{rupees(result.payment || 0)}</td>
                <td className="small muted">{t(lang, 'analytics.count', { count: result.paymentCount || 0 })}</td>
              </tr>
              <tr><td>{t(lang, 'analytics.periodTotals.total')}</td><td className="tabular">{rupees(result.total || 0)}</td><td /></tr>
              <tr><td>{t(lang, 'analytics.periodTotals.net')}</td><td className="tabular">{rupees(result.net || 0)}</td><td /></tr>
            </tbody>
          </table>
          {result.rows?.length ? (
            <div className="analytics-customers">
              <table className="analytics-table analytics-table--customers">
                <thead>
                  <tr>
                    <th>{t(lang, 'analytics.periodTotals.customer')}</th>
                    <th>{t(lang, 'analytics.periodTotals.credit')}</th>
                    <th>{t(lang, 'analytics.periodTotals.payment')}</th>
                    <th>{t(lang, 'analytics.periodTotals.net')}</th>
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((r) => (
                    <tr key={r.customerId || r.name}>
                      <td>{r.name}</td>
                      <td className="tabular">{rupees(r.credit || 0)}</td>
                      <td className="tabular">{rupees(r.payment || 0)}</td>
                      <td className="tabular">{rupees(r.net || 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </>
      ) : null}
      {result.id === 'shopTotals' ? (
        <table className="analytics-table">
          <tbody>
            <tr><td>{t(lang, 'analytics.shopTotals.due')}</td><td className="tabular">{rupees(result.totalDue || 0)}</td></tr>
            <tr><td>{t(lang, 'analytics.shopTotals.advances')}</td><td className="tabular">{rupees(result.totalAdvances || 0)}</td></tr>
            <tr><td>{t(lang, 'analytics.shopTotals.given')}</td><td className="tabular">{rupees(result.given || 0)}</td></tr>
            <tr><td>{t(lang, 'analytics.shopTotals.collected')}</td><td className="tabular">{rupees(result.collected || 0)}</td></tr>
          </tbody>
        </table>
      ) : null}
      {result.id === 'customerHistory' ? (
        <table className="analytics-table">
          <tbody>
            <tr><td>{t(lang, 'analytics.customerHistory.given')}</td><td className="tabular">{rupees(result.given || 0)}</td></tr>
            <tr><td>{t(lang, 'analytics.customerHistory.collected')}</td><td className="tabular">{rupees(result.collected || 0)}</td></tr>
            <tr><td>{t(lang, 'analytics.customerHistory.entries')}</td><td className="tabular">{result.entries || 0}</td></tr>
          </tbody>
        </table>
      ) : null}
      {(result.id === 'paymentsReceived' || result.id === 'creditGiven') ? (
        <p className="small muted">{t(lang, 'analytics.count', { count: result.count || 0 })}</p>
      ) : null}
    </section>
  );
}
