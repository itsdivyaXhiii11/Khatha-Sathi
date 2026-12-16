import React, { useMemo, useState } from 'react';
import { ArrowLeft, ShieldCheck, ShieldAlert, Hash, Mic, Link2, Undo2, Pencil, Search, X } from 'lucide-react';
import { useApp } from '../store.jsx';
import { t } from '../lib/i18n.js';
import { rupees, dayLabel, shortDate, clockTime } from '../lib/format.js';
import { navigate } from '../lib/router.js';

const TYPE_ICON = {
  credit: '₹+',
  payment: '₹−',
  writeoff: 'W',
  correction: 'C',
  undo: 'U',
  promise: 'P',
  message: 'M'
};

function EventRow({ event, lang, customers, selected, onSelect, voided }) {
  const name = customers.find((c) => c.id === (event.data?.customerId || event.data?.patch?.customerId))?.name
    || event.data?.customerId || event.data?.patch?.customerId || '—';
  const isMoney = ['credit', 'payment', 'writeoff'].includes(event.type);
  const amount = event.data?.amount ?? event.data?.patch?.amount;
  const label = event.type === 'credit' ? t(lang, 'home.entryCredit')
    : event.type === 'payment' ? t(lang, 'home.entryPayment')
      : event.type === 'writeoff' ? t(lang, 'home.entryWriteoff')
        : event.type === 'correction' ? t(lang, 'audit.correction')
          : event.type === 'undo' ? t(lang, 'common.undo')
            : event.type;
  return (
    <button
      type="button"
      className={`audit-row${selected ? ' is-selected' : ''}${voided ? ' is-undone' : ''}`}
      onClick={() => onSelect(event.id)}
    >
      <span className={`audit-row__seq audit-row__seq--${event.type}`}>{TYPE_ICON[event.type] || '#'}</span>
      <div className="audit-row__main">
        <strong>{label}{name !== '—' ? ` · ${name}` : ''}</strong>
        <span className="small muted">#{event.seq} · {dayLabel(event.at, lang, t)} {clockTime(event.at)}</span>
      </div>
      <div className="audit-row__right">
        {isMoney && amount ? <span className="num">{event.type === 'credit' ? '+' : '−'}{rupees(amount)}</span> : <span className="small muted">—</span>}
        {event.data?.transcript || event.data?.source === 'voice' ? <Mic size={14} className="audit-row__mic" aria-label={t(lang, 'audit.voiceSource')} /> : null}
      </div>
    </button>
  );
}

export default function AuditTrail({ param, lang }) {
  const { events, customers, verify, ledger } = useApp();
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState(param || null);
  const chain = useMemo(() => verify(), [verify, events]);

  const voided = useMemo(
    () => new Set(events.filter((e) => e.type === 'undo').map((e) => e.data?.targetId).filter(Boolean)),
    [events]
  );
  const byId = useMemo(() => new Map(events.map((e) => [e.id, e])), [events]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = [...events].reverse();
    if (!q) return list;
    return list.filter((e) => {
      const name = customers.find((c) => c.id === e.data?.customerId)?.name || '';
      return String(e.seq).includes(q)
        || e.type.includes(q)
        || name.toLowerCase().includes(q)
        || String(e.data?.transcript || '').toLowerCase().includes(q)
        || (e.data?.items || []).join(' ').toLowerCase().includes(q)
        || String(e.data?.reason || '').toLowerCase().includes(q)
        || String(e.id).toLowerCase().includes(q);
    });
  }, [events, query, customers]);

  const selected = selectedId ? byId.get(selectedId) : null;
  const trail = useMemo(() => {
    if (!selected) return null;
    try { return ledger.getAuditTrail(selected.id); } catch { return null; }
  }, [ledger, selected]);

  const selectedName = selected?.data?.customerId
    ? customers.find((c) => c.id === selected.data.customerId)?.name
    : null;

  return (
    <div className="screen audit">
      <header className="screen__top">
        <button type="button" className="icon-btn" onClick={() => navigate('/reports')} aria-label={t(lang, 'common.back')}>
          <ArrowLeft size={22} />
        </button>
        <div>
          <h1>{t(lang, 'audit.title')}</h1>
          <p className="small muted">{t(lang, 'audit.subtitle')}</p>
        </div>
      </header>

      <section className={`chain-card${chain.ok ? ' is-ok' : ' is-bad'}`}>
        <span className="chain-card__icon">{chain.ok ? <ShieldCheck size={24} /> : <ShieldAlert size={24} />}</span>
        <div>
          <strong>{chain.ok ? t(lang, 'reports.chainOk') : t(lang, 'reports.chainBad')}</strong>
          <p className="small muted">{t(lang, 'audit.checkedEvents', { count: chain.shop?.checked ?? events.length })}</p>
          {!chain.ok ? <p className="small text-overdue">{t(lang, 'audit.tamperedAt', { seq: chain.shop?.atSeq ?? '?' })}</p> : null}
        </div>
      </section>

      <div className="search-box">
        <Search size={19} aria-hidden="true" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t(lang, 'audit.searchPlaceholder')}
          aria-label={t(lang, 'audit.searchPlaceholder')}
          autoComplete="off"
        />
        {query ? (
          <button type="button" className="icon-btn icon-btn--sm" onClick={() => setQuery('')} aria-label={t(lang, 'common.close')}>
            <X size={17} />
          </button>
        ) : null}
      </div>

      {selected && trail ? (
        <section className="audit-detail">
          <div className="section-head">
            <h2>{t(lang, 'audit.eventDetail')}</h2>
            <button type="button" className="icon-btn icon-btn--sm" onClick={() => setSelectedId(null)} aria-label={t(lang, 'common.close')}><X size={17} /></button>
          </div>
          <div className="audit-detail__card">
            <p><strong>{t(lang, 'audit.type')}</strong> <span>{selected.type}</span></p>
            <p><strong>{t(lang, 'audit.seq')}</strong> <span>#{selected.seq}</span></p>
            <p><strong>{t(lang, 'audit.when')}</strong> <span>{shortDate(selected.at)} {clockTime(selected.at)}</span></p>
            {selected.actor ? <p><strong>{t(lang, 'audit.actor')}</strong> <span>{selected.actor}</span></p> : null}
            {selected.data?.source ? <p><strong>{t(lang, 'audit.source')}</strong> <span>{selected.data.source}</span></p> : null}
            {selectedName ? <p><strong>{t(lang, 'audit.customer')}</strong> <span>{selectedName}</span></p> : null}
            {selected.data?.amount ? <p><strong>{t(lang, 'audit.amount')}</strong> <span className="num">{rupees(selected.data.amount)}</span></p> : null}
            {selected.data?.items?.length ? <p><strong>{t(lang, 'audit.items')}</strong> <span>{selected.data.items.join(' · ')}</span></p> : null}
            {selected.data?.transcript ? (
              <p className="audit-detail__transcript"><strong><Mic size={14} /> {t(lang, 'audit.utterance')}</strong> <span>“{selected.data.transcript}”</span></p>
            ) : <p className="muted small">{t(lang, 'audit.noTranscript')}</p>}
            {selected.data?.reason ? <p><strong>{t(lang, 'audit.reason')}</strong> <span>{selected.data.reason}</span></p> : null}
            <p className="audit-detail__hash"><strong><Hash size={14} /> hash</strong> <code>{selected.hash?.slice(0, 16)}…</code></p>
            <p className="audit-detail__hash"><strong><Link2 size={14} /> prev</strong> <code>{selected.prev?.slice(0, 16)}…</code></p>
          </div>

          {trail.corrections.length || trail.undos.length ? (
            <div className="audit-links">
              {trail.corrections.map((e) => (
                <button key={e.id} type="button" className="audit-link" onClick={() => setSelectedId(e.id)}>
                  <Pencil size={14} /> {t(lang, 'audit.correction')} #{e.seq} · {e.data?.reason || ''}
                </button>
              ))}
              {trail.undos.map((e) => (
                <button key={e.id} type="button" className="audit-link" onClick={() => setSelectedId(e.id)}>
                  <Undo2 size={14} /> {t(lang, 'common.undo')} #{e.seq} · {e.data?.reason || ''}
                </button>
              ))}
            </div>
          ) : null}

          {trail.event.type === 'correction' || trail.event.type === 'undo' ? (
            <button type="button" className="audit-link audit-link--orig" onClick={() => setSelectedId(trail.event.data?.targetId)}>
              <Link2 size={14} /> {t(lang, 'audit.originalEvent')} · {trail.event.data?.targetId?.slice(0, 8)}…
            </button>
          ) : null}
        </section>
      ) : null}

      <section className="audit-list">
        <div className="section-head"><h2>{t(lang, 'audit.logTitle')}</h2><span className="small muted">{filtered.length}</span></div>
        {filtered.length === 0 ? (
          <p className="muted small">{t(lang, 'audit.empty')}</p>
        ) : (
          <div className="audit-rows">
            {filtered.map((event) => (
              <EventRow
                key={event.id}
                event={event}
                lang={lang}
                customers={customers}
                selected={selectedId === event.id}
                voided={voided.has(event.id)}
                onSelect={setSelectedId}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
