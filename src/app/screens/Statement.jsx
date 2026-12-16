// Customer statement screen: running balance over time, print/PDF (window.print),
// WhatsApp share (wa.me link to the customer's phone if present).
import React, { useMemo } from 'react';
import { ArrowLeft, Printer, MessageCircle, ChevronRight } from 'lucide-react';
import { useApp } from '../store.jsx';
import { t } from '../lib/i18n.js';
import { rupees, dayLabel, shortDate } from '../lib/format.js';
import { buildStatement, statementText, waLink } from '../lib/statement.js';
import { feedback } from '../lib/feedback.js';
import { navigate } from '../lib/router.js';

export default function Statement({ param, lang }) {
  const { ledger, customers, settings, events, profileById, version } = useApp();
  const customer = useMemo(() => (ledger ? customers.find((c) => c.id === param) : null), [ledger, customers, param, version]);

  const view = useMemo(() => {
    try {
      return ledger?.getCustomer?.(param) || null;
    } catch {
      return null;
    }
  }, [ledger, param, version]);

  const rows = useMemo(() => {
    // Pass the full log: buildStatement applies corrections/undos and keeps only this
    // customer's currently effective entries (including entries corrected into them).
    return buildStatement({ customer, events: events || view?.events || [], shop: settings?.shopName || '' });
  }, [view, events, customer, settings]);

  if (!customer) {
    return (
      <div className="screen">
        <header className="screen__top">
          <button type="button" className="icon-btn" onClick={() => navigate('/customers')} aria-label={t(lang, 'common.back')}>
            <ArrowLeft size={22} />
          </button>
          <h1>{t(lang, 'statement.title')}</h1>
        </header>
        <p className="muted">{t(lang, 'customers.noMatch')}</p>
      </div>
    );
  }

  const msg = statementText({ statement: rows, name: customer.name, lang, t });
  const wa = waLink(msg, customer.phone);

  const handlePrint = () => { feedback.tap(); window.print(); };
  const handleWhatsApp = () => { feedback.tap(); window.open(wa, '_blank', 'noopener'); };

  return (
    <div className="screen statement">
      <header className="screen__top">
        <button type="button" className="icon-btn" onClick={() => navigate(`/customers/${encodeURIComponent(customer.id)}`)} aria-label={t(lang, 'common.back')}>
          <ArrowLeft size={22} />
        </button>
        <div>
          <h1>{t(lang, 'statement.title')}</h1>
          <p className="small muted">{customer.name}</p>
        </div>
      </header>

      <section className="statement__summary">
        <div className="statement__balance">
          <span className="small muted">{t(lang, 'statement.balance')}</span>
          <strong className="num num--xl">{rupees(rows.close)}</strong>
        </div>
        <div className="statement__totals">
          <div><span className="small muted">{t(lang, 'customers.ageing')}</span><span className="small num">{rupees(rows.given)}</span></div>
          <div><span className="small muted">{t(lang, 'customers.manualRepayment')}</span><span className="small num">{rupees(rows.paid)}</span></div>
        </div>
      </section>

      <section className="statement__actions no-print">
        <a className="btn btn--primary btn--lg" href={wa} target="_blank" rel="noopener noreferrer" onClick={(e) => { /* let browser open */ }}>
          <MessageCircle size={19} /> {t(lang, 'statement.sendWhatsApp')}
        </a>
        <button type="button" className="btn btn--secondary btn--lg" onClick={handlePrint}>
          <Printer size={19} /> {t(lang, 'statement.printPdf')}
        </button>
      </section>

      <section className="statement__body">
        <div className="statement__meta">
          <span>{t(lang, 'statement.shop')}: {settings?.shopName || t(lang, 'app.shopFallback')}</span>
          <span>{t(lang, 'statement.generated')}: {shortDate(Date.now())}</span>
        </div>
        {rows.rows.length === 0 ? (
          <p className="muted">{t(lang, 'customers.noEntries')}</p>
        ) : (
          <table className="statement__table">
            <thead>
              <tr>
                <th>{t(lang, 'statement.date')}</th>
                <th>{t(lang, 'statement.type')}</th>
                <th className="num">{t(lang, 'statement.amount')}</th>
                <th className="num">{t(lang, 'statement.balance')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.rows.map(({ event, signed, balance }) => (
                <tr key={event.id}>
                  <td>{shortDate(event.at)}</td>
                  <td><span className={`type-tag type-tag--${event.type}`}>{t(lang, `confirm.${event.type}`)}</span></td>
                  <td className="num">{signed >= 0 ? '+' : '−'}{rupees(Math.abs(signed))}</td>
                  <td className="num">{rupees(balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <button type="button" className="btn btn--ghost btn--full no-print" onClick={() => navigate(`/customers/${encodeURIComponent(customer.id)}`)}>
        <ChevronRight size={18} /> {t(lang, 'statement.backToCustomer')}
      </button>
    </div>
  );
}
