import React, { useMemo } from 'react';
import {
  Download, FileJson, ShieldCheck, ShieldAlert, Lock, RotateCcw, Type, FlaskConical, ChevronRight, Volume2, HandCoins, Camera, Package
} from 'lucide-react';
import { useApp } from '../store.jsx';
import { t } from '../lib/i18n.js';
import { rupees, totalOverdue } from '../lib/format.js';
import { feedback } from '../lib/feedback.js';
import { speakText } from '../lib/speech.js';
import { navigate } from '../lib/router.js';
import LanguageToggle from '../components/LanguageToggle.jsx';
import { hashPin } from '../lib/settings.js';
import { pilotMetrics } from '../lib/pilot.js';
import { ReliabilityCard } from '../components/CreditPanels.jsx';
import { ForecastCard } from '../components/CreditPanels.jsx';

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
    settings, totals, ageing, events, customers, verify, toCSV, exportJSON,
    updateSettings, setLanguage, lockNow, resetAll, demo, notify
  } = useApp();

  const chain = useMemo(() => verify(), [verify, events]);
  const pilot = useMemo(() => pilotMetrics({ customers, events }), [customers, events]);

  // Last-7-days entry chart (money events per calendar day, ledger facts only).
  const last7 = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(lang === 'kn' ? 'kn-IN' : lang === 'hi' ? 'hi-IN' : 'en-IN', { weekday: 'short' });
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const days = [];
    for (let i = 6; i >= 0; i -= 1) {
      const dayStart = new Date(start);
      dayStart.setDate(start.getDate() - i);
      const dayEnd = new Date(dayStart);
      dayEnd.setDate(dayStart.getDate() + 1);
      const count = events.filter((e) =>
        ['credit', 'payment', 'writeoff'].includes(e.type) && e.at >= dayStart.getTime() && e.at < dayEnd.getTime()).length;
      days.push({ label: fmt.format(dayStart), count });
    }
    return days;
  }, [events, lang]);
  const last7Max = Math.max(1, ...last7.map((d) => d.count));
  const passportCustomers = useMemo(
    () => [...customers].filter((c) => (c.balance || 0) > 0).sort((a, b) => b.balance - a.balance).slice(0, 3),
    [customers]
  );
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
    download('khatha-sathi.csv', toCSV(), 'text/csv;charset=utf-8');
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

      <section className="settings-card chart-card">
        <h2>{t(lang, 'reports.chart7d')}</h2>
        <div className="chart7" role="img" aria-label={t(lang, 'reports.chart7d')}>
          {last7.map((day) => (
            <div key={day.label} className="chart7__col">
              <span className="chart7__value num">{day.count || ''}</span>
              <div className="chart7__bar" style={{ height: `${Math.max(4, Math.round((day.count / last7Max) * 84))}px` }} />
              <span className="chart7__label">{day.label}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="settings-card passport-card">
        <h2>{t(lang, 'reports.passportTitle')}</h2>
        <p className="small muted">{t(lang, 'reports.passportHint')}</p>
        {passportCustomers.map((customer) => (
          <ReliabilityCard key={customer.id} customerId={customer.id} lang={lang} />
        ))}
      </section>

      <section className="settings-card pilot-card">
        <h2>{t(lang, 'pilot.title')}</h2>
        <div className="stat-grid">
          <div className="stat-card"><span className="small muted">{t(lang, 'pilot.entries')}</span><span className="num">{pilot.entriesInWindow}</span></div>
          <div className="stat-card"><span className="small muted">{t(lang, 'pilot.perDay')}</span><span className="num">{pilot.entriesPerDay}</span></div>
          <div className="stat-card"><span className="small muted">{t(lang, 'pilot.activeCustomers')}</span><span className="num">{pilot.activeCustomersInWindow}</span></div>
          <div className="stat-card"><span className="small muted">{t(lang, 'pilot.outstanding')}</span><span className="num">{rupees(pilot.outstanding)}</span></div>
          <div className="stat-card"><span className="small muted">{t(lang, 'pilot.fixRate')}</span><span className="num">{pilot.fixRate}%</span></div>
          <div className="stat-card"><span className="small muted">{t(lang, 'pilot.promises')}</span><span className="num">{pilot.promises.kept} / {pilot.promises.broken} / {pilot.promises.open}</span></div>
        </div>
      </section>

      <button type="button" className={`chain-card chain-card--link${chain.ok ? ' is-ok' : ' is-bad'}`} onClick={() => { feedback.tap(); navigate('/audit'); }}>
        <span className="chain-card__icon">{chain.ok ? <ShieldCheck size={24} /> : <ShieldAlert size={24} />}</span>
        <div className="chain-card__text">
          <strong>{chain.ok ? t(lang, 'reports.chainOk') : t(lang, 'reports.chainBad')}</strong>
          <p className="small muted">{t(lang, 'reports.chainDetail', { checked: chain.shop?.checked ?? events.length })}</p>
          <span className="small chain-card__cta">{t(lang, 'audit.open')} <ChevronRight size={14} /></span>
        </div>
      </button>

      <section className="report-actions">
        <button type="button" className="report-action" onClick={csv}>
          <Download size={21} />
          <span>{t(lang, 'reports.exportCsv')}</span>
        </button>
        <button type="button" className="report-action" onClick={backup}>
          <FileJson size={21} />
          <span>{t(lang, 'reports.exportJson')}</span>
        </button>
        <button type="button" className="report-action" onClick={() => { feedback.tap(); navigate('/customers'); }}>
          <HandCoins size={21} />
          <span>{t(lang, 'reports.manualRepayment')}</span>
        </button>
        <button type="button" className="report-action" onClick={() => { feedback.tap(); navigate('/bahi'); }}>
          <Camera size={21} />
          <span>{t(lang, 'bahi.title')}</span>
        </button>
        <button type="button" className="report-action" onClick={() => { feedback.tap(); navigate('/khata'); }}>
          <Package size={21} />
          <span>{t(lang, 'khata.title')}</span>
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
