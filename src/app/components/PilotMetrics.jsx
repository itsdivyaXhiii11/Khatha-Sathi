import { useApp } from '../store.jsx';
import { t } from '../lib/i18n.js';
import { readLog, summarize } from '../lib/metrics.js';

export default function PilotMetrics({ lang }) {
  const { events, settings, updateSettings, demo, notify } = useApp();
  const ctx = { demo, pilotStartedAt: settings.pilotStartedAt };
  const m = summarize(events, readLog(), ctx);
  const show = (v, unit = '') => (v == null ? '—' : `${v}${unit}`);
  const cards = [
    ['entries', m.entries], ['voice', m.voiceEntries], ['wrong', m.wrongSaves],
    ['accuracy', show(m.accuracyPct, '%')], ['asks', m.asks], ['taps', show(m.avgTaps)],
    ['latency', show(m.avgLatencyMs, ' ms')]
  ];
  const exportAll = () => {
    const data = ['demo', 'test', 'pilot'].map((mode) => summarize(events, readLog(), ctx, mode));
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: 'pilot-metrics.json' });
    a.click();
    URL.revokeObjectURL(url);
    notify(t(lang, 'common.done'), 'ok');
  };
  return (
    <section className="ageing-card">
      <div className="section-head">
        <h2>{t(lang, 'metrics.title')} · {t(lang, `metrics.${m.mode}`)}</h2>
      </div>
      <div className="stat-grid">
        {cards.map(([key, value]) => (
          <div key={key} className="stat-card">
            <span className="small muted">{t(lang, `metrics.${key}`)}</span>
            <strong className="num">{value}</strong>
          </div>
        ))}
      </div>
      {!demo && !settings.pilotStartedAt ? (
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => updateSettings({ pilotStartedAt: Date.now() })}>
          {t(lang, 'metrics.start')}
        </button>
      ) : null}
      <button type="button" className="btn btn--ghost btn--sm" onClick={exportAll}>{t(lang, 'metrics.export')}</button>
    </section>
  );
}
