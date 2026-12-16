import React, { useMemo, useState } from 'react';
import { ArrowLeft, Calculator, Download, KeyRound, PhoneCall, Warehouse } from 'lucide-react';
import { t } from '../lib/i18n.js';
import { rupees } from '../lib/format.js';
import { feedback } from '../lib/feedback.js';
import { navigate } from '../lib/router.js';
import { TAX_ROWS, STOCK_ROWS, SIGNIN_SAMPLE_USER, taxCsv } from '../lib/previewData.js';

/**
 * Preview screens for features that are planned but not built. Every screen
 * carries a visible "Preview: sample data" badge, uses only lib/previewData.js
 * dummy rows, and never touches the real ledger.
 */

function PreviewBadge({ lang }) {
  return <span className="preview-badge">{t(lang, 'preview.badge')}</span>;
}

function PreviewShell({ lang, title, icon, children }) {
  return (
    <div className="screen preview-screen">
      <header className="screen__top">
        <button type="button" className="icon-btn" onClick={() => navigate('/')} aria-label={t(lang, 'common.back')}>
          <ArrowLeft size={22} />
        </button>
        <div>
          <h1>{title}</h1>
          <p className="small muted">{icon} {t(lang, 'preview.sampleNote')}</p>
        </div>
        <PreviewBadge lang={lang} />
      </header>
      {children}
    </div>
  );
}

export function TaxPreview({ lang }) {
  const total = useMemo(() => TAX_ROWS.reduce((sum, r) => sum + r.amount, 0), []);
  const downloadExcel = () => {
    feedback.tap();
    const blob = new Blob([taxCsv()], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'tax-summary-preview.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <PreviewShell lang={lang} title={t(lang, 'preview.taxTitle')} icon={<Calculator size={15} />}>
      <section className="settings-card">
        <table className="preview-table">
          <thead>
            <tr><th>{t(lang, 'preview.item')}</th><th className="num">{t(lang, 'preview.amount')}</th></tr>
          </thead>
          <tbody>
            {TAX_ROWS.map((row) => (
              <tr key={row.label}>
                <td>{row.label}</td>
                <td className="num">{rupees(row.amount)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr><td><strong>{t(lang, 'preview.total')}</strong></td><td className="num"><strong>{rupees(total)}</strong></td></tr>
          </tfoot>
        </table>
        <button type="button" className="btn btn--primary" onClick={downloadExcel}>
          <Download size={17} /> {t(lang, 'preview.downloadExcel')}
        </button>
        <p className="small muted">{t(lang, 'preview.taxNote')}</p>
      </section>
    </PreviewShell>
  );
}

export function StockPreview({ lang }) {
  const total = useMemo(() => STOCK_ROWS.reduce((sum, r) => sum + r.value, 0), []);
  return (
    <PreviewShell lang={lang} title={t(lang, 'preview.stockTitle')} icon={<Warehouse size={15} />}>
      <section className="settings-card">
        <table className="preview-table">
          <thead>
            <tr>
              <th>{t(lang, 'preview.item')}</th>
              <th>{t(lang, 'preview.warehouse')}</th>
              <th className="num">{t(lang, 'preview.qty')}</th>
              <th className="num">{t(lang, 'preview.value')}</th>
            </tr>
          </thead>
          <tbody>
            {STOCK_ROWS.map((row) => (
              <tr key={row.item}>
                <td>{row.item}</td>
                <td>{row.warehouse}</td>
                <td className="num">{row.qty} {row.unit}</td>
                <td className="num">{rupees(row.value)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr><td><strong>{t(lang, 'preview.total')}</strong></td><td /><td /><td className="num"><strong>{rupees(total)}</strong></td></tr>
          </tfoot>
        </table>
        <p className="small muted">{t(lang, 'preview.stockNote')}</p>
      </section>
    </PreviewShell>
  );
}

export function SignInPreview({ lang }) {
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  return (
    <PreviewShell lang={lang} title={t(lang, 'preview.signinTitle')} icon={<KeyRound size={15} />}>
      <section className="settings-card">
        <p className="small muted">
          {SIGNIN_SAMPLE_USER.name} · {SIGNIN_SAMPLE_USER.shop} · {SIGNIN_SAMPLE_USER.phone}
        </p>
        <form
          onSubmit={(event) => event.preventDefault()}
          className="preview-form"
        >
          <label className="field-label" htmlFor="preview-phone">{t(lang, 'preview.phone')}</label>
          <input
            id="preview-phone"
            className="plain-input"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="+91 …"
            inputMode="tel"
            autoComplete="off"
          />
          <label className="field-label" htmlFor="preview-otp">{t(lang, 'preview.otp')}</label>
          <input
            id="preview-otp"
            className="plain-input"
            value={otp}
            onChange={(e) => setOtp(e.target.value.replace(/[^\d]/g, '').slice(0, 6))}
            placeholder="••••••"
            inputMode="numeric"
            autoComplete="off"
          />
          <button type="submit" className="btn btn--primary" disabled>
            <PhoneCall size={16} /> {t(lang, 'preview.signinButton')}
          </button>
        </form>
        <p className="small muted">{t(lang, 'preview.signinNote')}</p>
        <button type="button" className="btn btn--secondary" onClick={() => navigate('/')}>
          {t(lang, 'preview.openApp')}
        </button>
      </section>
    </PreviewShell>
  );
}
