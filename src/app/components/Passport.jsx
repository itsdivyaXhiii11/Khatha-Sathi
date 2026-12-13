import { useState } from 'react';
import { useApp } from '../store.jsx';
import { t } from '../lib/i18n.js';
import { rupees } from '../lib/format.js';
import { verifyPin } from '../lib/settings.js';
import { buildPassport } from '../lib/passport.js';

export default function Passport({ lang }) {
  const { events, settings, updateSettings, demo, notify, verify } = useApp();
  const [step, setStep] = useState('closed'); // closed | consent | view
  const [agreed, setAgreed] = useState(false);
  const [pin, setPin] = useState('');
  const close = () => { setStep('closed'); setAgreed(false); setPin(''); };
  const create = () => {
    // The demo store has no PIN; a real ledger must have one.
    if (!demo && !settings.pinHash) return notify(t(lang, 'pass.needPin'), 'error');
    if (!demo && !verifyPin(pin, settings)) return notify(t(lang, 'lock.wrong'), 'error');
    if (!verify().ok) return notify(t(lang, 'reports.chainBad'), 'error');
    updateSettings({ consentLog: [...(settings.consentLog || []).slice(-59), { at: Date.now(), action: 'passport-consent' }] });
    setPin('');
    setStep('view');
  };

  if (step === 'closed') {
    return (
      <section className="ageing-card">
        <h2>{t(lang, 'pass.title')}</h2>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => setStep('consent')}>{t(lang, 'pass.open')}</button>
      </section>
    );
  }
  if (step === 'consent') {
    return (
      <section className="ageing-card">
        <h2>{t(lang, 'pass.title')}</h2>
        <p>{t(lang, 'pass.consentText')}</p>
        <label><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /> {t(lang, 'pass.agree')}</label>
        {!demo ? <input type="password" inputMode="numeric" placeholder="PIN" value={pin} onChange={(e) => setPin(e.target.value)} /> : null}
        <button type="button" className="btn btn--ghost btn--sm" disabled={!agreed} onClick={create}>{t(lang, 'pass.create')}</button>
        <button type="button" className="btn btn--ghost btn--sm" onClick={close}>{t(lang, 'pass.close')}</button>
      </section>
    );
  }

  const p = buildPassport(events);
  const date = (at) => (at ? new Date(at).toLocaleDateString(`${lang}-IN`) : '—');
  const a = p.ageing;
  const rows = [
    ['pass.period', `${date(p.from)} – ${date(p.to)}`], ['metrics.entries', p.entries], ['reports.customers', p.customers],
    ['dash.given', rupees(p.given)], ['dash.collected', rupees(p.repaid)],
    ['pass.rate', p.recoveryPct == null ? '—' : `${p.recoveryPct}%`], ['pass.writeoff', rupees(p.writtenOff)],
    ['reports.outstanding', rupees(p.outstanding)],
    ['customers.age0', rupees(a.d0_7 || 0)], ['customers.age8', rupees(a.d8_30 || 0)],
    ['customers.age30', rupees((a.d31_60 || 0) + (a.d60p || 0))]
  ];
  return (
    <section className="ageing-card passport">
      <h2>{t(lang, 'pass.title')}{demo ? ' · DEMO DATA' : ''}</h2>
      <p>{settings.shopName} · {date(p.generatedAt)}</p>
      <table style={{ width: '100%' }}>
        <tbody>{rows.map(([key, value]) => <tr key={key}><td>{t(lang, key)}</td><td className="tabular" style={{ textAlign: 'right' }}>{value}</td></tr>)}</tbody>
      </table>
      <p className="small">{t(lang, 'pass.disclaimer')}</p>
      <p className="tiny">{t(lang, 'pass.fingerprint')}: {p.fingerprint}</p>
      <div className="no-print">
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => window.print()}>{t(lang, 'pass.save')}</button>
        <button type="button" className="btn btn--ghost btn--sm" onClick={close}>{t(lang, 'pass.close')}</button>
      </div>
    </section>
  );
}
