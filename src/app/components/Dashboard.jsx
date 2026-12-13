import { useApp } from '../store.jsx';
import { t } from '../lib/i18n.js';
import { rupees } from '../lib/format.js';
import { readLog } from '../lib/metrics.js';
import { dailyTotals, dayKey, impact } from '../lib/dashboard.js';

export default function Dashboard({ lang }) {
  const { events, settings, updateSettings, demo } = useApp();
  const ctx = { demo, pilotStartedAt: settings.pilotStartedAt };
  const counts = settings.paperCounts || {};
  const daily = dailyTotals(events);
  const d = impact(events, readLog(), ctx, counts);
  const today = dayKey(Date.now());
  const label = (day) => new Date(`${day}T00:00:00`).toLocaleDateString(`${lang}-IN`, { day: 'numeric', month: 'short' });
  const setPaper = (value) => {
    const n = Math.max(0, Math.floor(Number(value) || 0));
    updateSettings({ paperCounts: { ...counts, [today]: n } });
  };
  return (
    <>
      <section className="ageing-card">
        <h2>{t(lang, 'dash.daily')}</h2>
        <table style={{ width: '100%', textAlign: 'right' }}>
          <thead>
            <tr><th style={{ textAlign: 'left' }}>{t(lang, 'dash.day')}</th><th>{t(lang, 'dash.given')}</th><th>{t(lang, 'dash.collected')}</th></tr>
          </thead>
          <tbody>
            {daily.map((r) => (
              <tr key={r.day}><td style={{ textAlign: 'left' }}>{label(r.day)}</td><td className="tabular">{rupees(r.given)}</td><td className="tabular">{rupees(r.collected)}</td></tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="ageing-card">
        <h2>{t(lang, 'dash.impact')} · {t(lang, `metrics.${d.mode}`)}</h2>
        <p>{t(lang, 'dash.collected')}: <strong>{rupees(d.collected)}</strong> (n={d.payments})</p>
        <p>{t(lang, 'dash.taps')}: <strong>{d.tapsSaved ?? '—'}</strong> (n={d.voiceEntries})</p>
        <p>{t(lang, 'dash.hours')}: <strong>{d.hoursSaved ?? '—'}</strong> (n={d.voiceEntries})</p>
        <p>{t(lang, 'metrics.accuracy')}: {d.accuracy.length ? d.accuracy.map((a) => `${label(a.day)} ${a.pct}% (n=${a.n})`).join(' · ') : '—'}</p>
        <p>{t(lang, 'dash.paper')}: <strong>{d.paper.days ? `${d.paper.app} / ${d.paper.paper}` : '—'}</strong> (n={d.paper.days})</p>
        {!demo ? (
          <label className="small">
            {t(lang, 'dash.paperToday')}{' '}
            <input type="number" min="0" inputMode="numeric" value={counts[today] || ''} onChange={(e) => setPaper(e.target.value)} />
          </label>
        ) : null}
      </section>
    </>
  );
}
