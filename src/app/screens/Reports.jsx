import Dashboard from '../components/Dashboard.jsx';
import Passport from '../components/Passport.jsx';
import PilotMetrics from '../components/PilotMetrics.jsx';
import React, { useMemo } from 'react';
import {
  Download, FileJson, FileSpreadsheet, ShieldCheck, ShieldAlert, Lock, RotateCcw, Type, FlaskConical, ChevronRight, Volume2, HandCoins
} from 'lucide-react';
import { useApp } from '../store.jsx';
import { t } from '../lib/i18n.js';
import { rupees, totalOverdue } from '../lib/format.js';
import { feedback } from '../lib/feedback.js';
import { speakText } from '../lib/speech.js';
import { navigate } from '../lib/router.js';
import LanguageToggle from '../components/LanguageToggle.jsx';
import { hashPin } from '../lib/settings.js';
import { ForecastCard } from '../components/CreditPanels.jsx';
import { buildSalesCsv, buildSalesXlsx } from '../lib/export.js';

function download(filename, content, type) {
  try {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch { /* ignore */ }
}

export default function Reports({ lang }) {
  const {
    settings, totals, ageing, events, customers, verify, exportJSON,
    updateSettings, setLanguage, lockNow, resetAll, demo, notify
  } = useApp();

  const chain = useMemo(() => verify(), [verify, events]);
  const overdue = totalOverdue(ageing);
  const buckets = [
    ['customers.age0', ageing.d0_7 || 0],
    ['customers.age8', ageing.d8_30 || 0],
    ['customers.age30', (ageing.d31_60 || 0) + (ageing.d60p || 0)]
  ];
  const maxBucket = Math.max(1, ...buckets.map(([, value]) => value));

  const speakSummary = () => {
    feedback.tap();
    const parts = [
      t(lang, 'reports.summaryTotal', { amount: rupees(totals.outstanding), count: totals.debtors }),
      t(lang, 'reports.summaryBuckets', {
        d0: rupees(ageing.d0_7 || 0),
        d8: rupees(ageing.d8_30 || 0),
        d30: rupees((ageing.d31_60 || 0) + (ageing.d60p || 0))
      })
    ];
    if (overdue > 0) parts.push(t(lang, 'reports.summaryOverdue', { amount: rupees(overdue) }));
    speakText(parts.join(' '), lang).catch(() => {});
  };

  const requirePin = () => {
    if (!settings?.pinHash) return true;
    const entered = window.prompt(t(lang, 'lock.enter'));
    if (entered == null) return false;
    if (hashPin(entered) !== settings.pinHash) { notify(t(lang, 'lock.wrong'), 'error'); feedback.error(); return false; }
    return true;
  };

  const csv = () => {
    feedback.tap();
    if (!requirePin()) return;
    // Localized headers/types in the shop's language (en/hi/kn), from the same rows as xlsx.
    download('khatha-sathi.csv', buildSalesCsv(events, customers, lang), 'text/csv;charset=utf-8');
    notify(t(lang, 'common.done'), 'ok');
  };
  const xlsx = () => {
    feedback.tap();
    if (!requirePin()) return;
    download(
      'khatha-sathi.xlsx',
      buildSalesXlsx(events, customers, lang),
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    notify(t(lang, 'common.done'), 'ok');
  };
  const backup = () => {
    feedback.tap();
    if (!requirePin()) return;
    download('khatha-sathi-backup.json', JSON.stringify(exportJSON(), null, 2), 'application/json');
    notify(t(lang, 'common.done'), 'ok');
  };

  return (
    <div className="screen reports">
      <header className="screen__top">
        <div>
          <h1>{t(lang, 'reports.title')}</h1>
          <p className="small muted">{t(lang, 'reports.subtitle')}</p>
        </div>
        <LanguageToggle value={lang} onChange={setLanguage} />
      </header>

      {demo ? (
        <div className="demo-badge"><FlaskConical size={16} /> {t(lang, 'reports.demo')}</div>
      ) : null}

      <section className="stat-grid">
        <div className="stat-card stat-card--hero">
          <span className="small">{t(lang, 'reports.outstanding')}</span>
          <strong className="num num--lg">{rupees(totals.outstanding)}</strong>
        </div>
        <div className="stat-card">
          <span className="small muted">{t(lang, 'reports.advances')}</span>
          <strong className="num">{rupees(totals.advances)}</strong>
        </div>
        <div className="stat-card">
          <span className="small muted">{t(lang, 'reports.net')}</span>
          <strong className="num">{rupees(totals.net)}</strong>
        </div>
        <div className="stat-card">
          <span className="small muted">{t(lang, 'reports.debtors')}</span>
          <strong className="num">{totals.debtors}</strong>
        </div>
        <div className="stat-card">
          <span className="small muted">{t(lang, 'reports.customers')}</span>
          <strong className="num">{customers.length}</strong>
        </div>
        <div className={`stat-card${overdue > 0 ? ' stat-card--overdue' : ''}`}>
          <span className="small muted">{t(lang, 'reports.overdueAmount')}</span>
          <strong className="num">{rupees(overdue)}</strong>
        </div>
      </section>

      <section className="ageing-card">
        <div className="section-head">
          <h2>{t(lang, 'reports.ageingTitle')}</h2>
          <button type="button" className="btn btn--ghost btn--sm" onClick={speakSummary}>
            <Volume2 size={16} /> {t(lang, 'reports.speakSummary')}
          </button>
        </div>
        <div className="ageing-bars">
          {buckets.map(([key, value]) => (
            <div key={key} className="ageing-bar">
              <span className="small muted">{t(lang, key)}</span>
              <span className="ageing-bar__track">
                <span className={`ageing-bar__fill${key === 'customers.age30' ? ' is-overdue' : ''}`} style={{ width: `${Math.max(2, (value / maxBucket) * 100)}%` }} />
              </span>
              <span className="small tabular">{rupees(value)}</span>
            </div>
          ))}
        </div>
      </section>

      <ForecastCard lang={lang} />

      <button type="button" className={`chain-card chain-card--link${chain.ok ? ' is-ok' : ' is-bad'}`} onClick={() => { feedback.tap(); navigate('/audit'); }}>
        <span className="chain-card__icon">{chain.ok ? <ShieldCheck size={24} /> : <ShieldAlert size={24} />}</span>
        <div className="chain-card__text">
          <strong>{chain.ok ? t(lang, 'reports.chainOk') : t(lang, 'reports.chainBad')}</strong>
          <p className="small muted">{t(lang, 'reports.chainDetail', { checked: chain.shop?.checked ?? events.length })}</p>
          <span className="small chain-card__cta">{t(lang, 'audit.open')} <ChevronRight size={14} /></span>
        </div>
      </button>

      <Dashboard lang={lang} />

      <Passport lang={lang} />

      <PilotMetrics lang={lang} />

      <section className="report-actions">
        <button type="button" className="report-action" onClick={csv}>
          <Download size={21} />
          <span>{t(lang, 'reports.exportCsv')}</span>
        </button>
        <button type="button" className="report-action" onClick={xlsx}>
          <FileSpreadsheet size={21} />
          <span>{t(lang, 'reports.exportExcel')}</span>
        </button>
        <button type="button" className="report-action" onClick={backup}>
          <FileJson size={21} />
          <span>{t(lang, 'reports.exportJson')}</span>
        </button>
        <button type="button" className="report-action" onClick={() => { feedback.tap(); navigate('/customers'); }}>
          <HandCoins size={21} />
          <span>{t(lang, 'reports.manualRepayment')}</span>
        </button>
      </section>

      <section className="settings-card">
        <div className="setting-row">
          <span className="setting-row__icon"><Type size={20} /></span>
          <div className="setting-row__text">
            <strong>{t(lang, 'reports.largeText')}</strong>
          </div>
          <button
            type="button"
            className={`switch${settings.largeText ? ' is-on' : ''}`}
            role="switch"
            aria-checked={settings.largeText}
            onClick={() => { feedback.tap(); updateSettings({ largeText: !settings.largeText }); }}
          >
            <span />
          </button>
        </div>

        <button type="button" className="setting-row setting-row--button" onClick={() => { feedback.tap(); navigate('/settings'); }}>
          <span className="setting-row__icon"><ShieldCheck size={20} /></span>
          <div className="setting-row__text"><strong>{t(lang, 'settings.title')}</strong></div>
        </button>

        <button type="button" className="setting-row setting-row--button" onClick={() => { feedback.tap(); lockNow(); }}>
          <span className="setting-row__icon"><Lock size={20} /></span>
          <div className="setting-row__text"><strong>{t(lang, 'reports.lock')}</strong></div>
        </button>

        <button type="button" className="setting-row setting-row--button setting-row--reset" onClick={() => {
          if (window.confirm(t(lang, 'reports.resetConfirm'))) resetAll();
        }}>
          <span className="setting-row__icon"><RotateCcw size={20} /></span>
          <div className="setting-row__text"><strong>{t(lang, 'reports.reset')}</strong></div>
        </button>
      </section>
    </div>
  );
}
