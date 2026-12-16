import React, { useMemo, useState } from 'react';
import {
  ArrowLeft, Plus, Search, Phone, Mic, ArrowUpRight, ArrowDownLeft, ChevronRight, X, UserPlus, NotebookPen, ShieldAlert, FileText, PhoneCall
} from 'lucide-react';
import { useApp } from '../store.jsx';
import { t } from '../lib/i18n.js';
import { rupees, dayLabel, shortDate } from '../lib/format.js';
import { feedback } from '../lib/feedback.js';
import Avatar from '../components/Avatar.jsx';
import Sheet from '../components/Sheet.jsx';
import Button from '../components/Button.jsx';
import { navigate } from '../lib/router.js';
import { Gauge, Percent } from 'lucide-react';
import { ReliabilityCard, CreditCheckSheet, SettlementSheet } from '../components/CreditPanels.jsx';

const MONEY = new Set(['credit', 'payment', 'writeoff']);
const FILTERS = ['all', 'd0_7', 'd8_30', 'd30p', 'clear'];

function statusFor(customer) {
  if (customer.balance < 0) return 'advance';
  if (customer.balance === 0) return 'clear';
  if (customer.ageDays >= 30) return 'overdue';
  if (customer.ageDays >= 8) return 'due8';
  return 'due';
}

function AddCustomerSheet({ lang, onClose }) {
  const { addCustomer, notify } = useApp();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState('');

  const submit = (event) => {
    event.preventDefault();
    if (!name.trim()) {
      setError(t(lang, 'confirm.invalidCustomer'));
      return;
    }
    try {
      const result = addCustomer({ name: name.trim(), phone: phone.trim() || null });
      feedback.success();
      notify(t(lang, result.created ? 'customers.added' : 'customers.exists'), 'ok');
      onClose(result.customer);
    } catch {
      setError(t(lang, 'confirm.invalidCustomer'));
      feedback.error();
    }
  };

  return (
    <Sheet onClose={() => onClose(null)} labelledBy="add-customer-title">
      <div className="sheet__head">
        <h2 id="add-customer-title">{t(lang, 'customers.addTitle')}</h2>
        <button type="button" className="icon-btn" onClick={() => onClose(null)} aria-label={t(lang, 'common.close')}>
          <X size={22} />
        </button>
      </div>
      <form onSubmit={submit} className="form-stack">
        <label className="field-label" htmlFor="new-customer-name">{t(lang, 'customers.namePlaceholder')}</label>
        <input
          id="new-customer-name"
          className="plain-input"
          value={name}
          onChange={(e) => { setName(e.target.value); setError(''); }}
          placeholder={t(lang, 'customers.namePlaceholder')}
          autoComplete="off"
        />
        <label className="field-label" htmlFor="new-customer-phone">{t(lang, 'customers.phonePlaceholder')}</label>
        <input
          id="new-customer-phone"
          className="plain-input"
          value={phone}
          onChange={(e) => setPhone(e.target.value.replace(/[^\d+\s-]/g, '').slice(0, 16))}
          inputMode="tel"
          placeholder={t(lang, 'customers.phonePlaceholder')}
          autoComplete="tel"
        />
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <Button type="submit" variant="primary" size="lg" full icon={UserPlus}>{t(lang, 'customers.addButton')}</Button>
      </form>
    </Sheet>
  );
}

function CustomerRow({ customer, lang }) {
  const status = statusFor(customer);
  const amountLabel = customer.balance > 0
    ? `${rupees(customer.balance)} ${t(lang, 'customers.balance')}`
    : customer.balance < 0
      ? `${t(lang, 'customers.advance')} ${rupees(-customer.balance)}`
      : t(lang, 'customers.clear');

  return (
    <a className="customer-row" href={`#/customers/${encodeURIComponent(customer.id)}`} onClick={() => feedback.tap()}>
      <span className={`status-dot status-dot--${status}`} aria-label={t(lang, `status.${status}`)} title={t(lang, `status.${status}`)} />
      <Avatar name={customer.name} size={46} />
      <div className="customer-row__main">
        <strong>{customer.name}</strong>
        <span className="small muted">
          {customer.entries
            ? t(lang, 'customers.lastSeen', { when: dayLabel(customer.lastAt, lang, t) })
            : t(lang, 'customers.noEntries')}
        </span>
      </div>
      <div className={`customer-row__amount${status === 'overdue' ? ' is-overdue' : ''}`}>
        <span className="num">{amountLabel}</span>
        {status === 'overdue' ? <span className="tiny overdue-tag">{t(lang, 'customers.overdueDays', { days: customer.ageDays })}</span> : null}
      </div>
      <ChevronRight size={18} className="customer-row__chevron" aria-hidden="true" />
    </a>
  );
}

function EditCustomerSheet({ lang, customer, customers, onClose }) {
  const { updateCustomer, mergeCustomers, removeCustomer, anonymizeCustomer, notify, creditLimits, setCustomerCreditLimit, creditConfig } = useApp();
  const [name, setName] = useState(customer.name || '');
  const [phone, setPhone] = useState(customer.phone || '');
  const [creditLimit, setCreditLimit] = useState(creditLimits[customer.id] ? String(creditLimits[customer.id]) : '');
  const [aliasInput, setAliasInput] = useState('');
  const [aliases, setAliases] = useState((customer.aliases || []).filter((a) => a !== customer.name?.toLowerCase?.()));
  const [mergeTarget, setMergeTarget] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [forceRemove, setForceRemove] = useState(false);
  const [confirmAnonymize, setConfirmAnonymize] = useState(false);
  const [error, setError] = useState('');

  const addAlias = () => {
    const a = aliasInput.trim().slice(0, 60);
    if (!a) return;
    if (!aliases.includes(a)) setAliases([...aliases, a]);
    setAliasInput('');
  };

  const save = (e) => {
    e.preventDefault();
    try {
      updateCustomer(customer.id, { name: name.trim(), phone: phone.trim() || null, aliases });
      setCustomerCreditLimit(customer.id, creditLimit === '' ? null : Math.round(Number(creditLimit)));
      feedback.success();
      notify(t(lang, 'customers.saved'), 'ok');
      onClose(true);
    } catch {
      setError(t(lang, 'confirm.invalidCustomer'));
      feedback.error();
    }
  };

  const doRemove = () => {
    try {
      removeCustomer(customer.id, { force: forceRemove, reason: 'Removed from customer edit' });
      feedback.success();
      notify(t(lang, 'customers.removed'), 'ok');
      onClose(true);
      navigate('/customers');
    } catch (err) {
      if (err?.code === 'HAS_BALANCE') {
        setForceRemove(true);
        setError(t(lang, 'customers.removeDue', { amount: rupees(Math.abs(err.balance ?? customer.balance ?? 0)) }));
      } else {
        setError(err?.message || t(lang, 'confirm.invalidCustomer'));
      }
      feedback.error();
    }
  };

  const doAnonymize = () => {
    try {
      anonymizeCustomer(customer.id, { reason: 'Privacy request from customer edit' });
      feedback.success();
      notify(t(lang, 'customers.anonymized'), 'ok');
      onClose(true);
      navigate('/customers');
    } catch (err) {
      setError(err?.message || t(lang, 'confirm.invalidCustomer'));
      feedback.error();
    }
  };

  const doMerge = () => {
    if (!mergeTarget) return;
    const target = customers.find((c) => c.id === mergeTarget);
    if (!target) return;
    if (!window.confirm(t(lang, 'customers.mergeConfirm', { from: customer.name, to: target.name }))) return;
    try {
      mergeCustomers({ fromId: customer.id, intoId: mergeTarget, reason: `Merged ${customer.name} into ${target.name}` });
      feedback.success();
      notify(t(lang, 'customers.merged'), 'ok');
      onClose(true);
      navigate(`/customers/${encodeURIComponent(mergeTarget)}`);
    } catch (err) {
      setError(err?.message || t(lang, 'confirm.invalidCustomer'));
      feedback.error();
    }
  };

  return (
    <Sheet onClose={() => onClose(false)} labelledBy="edit-customer-title">
      <div className="sheet__head">
        <h2 id="edit-customer-title">{t(lang, 'customers.editTitle')}</h2>
        <button type="button" className="icon-btn" onClick={() => onClose(false)} aria-label={t(lang, 'common.close')}><X size={22} /></button>
      </div>
      <form onSubmit={save} className="form-stack">
        <label className="field-label" htmlFor="edit-customer-name">{t(lang, 'customers.namePlaceholder')}</label>
        <input id="edit-customer-name" className="plain-input" value={name} onChange={(e) => { setName(e.target.value); setError(''); }} autoComplete="off" />
        <label className="field-label" htmlFor="edit-customer-phone">{t(lang, 'customers.phonePlaceholder')}</label>
        <input id="edit-customer-phone" className="plain-input" value={phone} onChange={(e) => setPhone(e.target.value.replace(/[^\d+\s-]/g, '').slice(0, 16))} inputMode="tel" autoComplete="tel" />

        <label className="field-label" htmlFor="edit-customer-limit">{t(lang, 'credit.limitLabel', { amount: rupees(creditConfig.defaultCreditLimit) })}</label>
        <input id="edit-customer-limit" className="plain-input" value={creditLimit} inputMode="numeric" onChange={(e) => setCreditLimit(e.target.value.replace(/[^\d]/g, '').slice(0, 8))} placeholder={String(creditConfig.defaultCreditLimit)} autoComplete="off" />

        <label className="field-label" htmlFor="edit-customer-alias">{t(lang, 'customers.aliases')}</label>
        <div className="alias-row">
          <input id="edit-customer-alias" className="plain-input" value={aliasInput} onChange={(e) => setAliasInput(e.target.value)} placeholder={t(lang, 'customers.aliasPlaceholder')} autoComplete="off" />
          <button type="button" className="btn btn--secondary btn--sm" onClick={addAlias}>{t(lang, 'customers.addAlias')}</button>
        </div>
        {aliases.length ? (
          <div className="alias-chips">
            {aliases.map((a) => (
              <span key={a} className="chip chip--static">{a}<button type="button" className="chip__x" onClick={() => setAliases(aliases.filter((x) => x !== a))} aria-label={t(lang, 'common.close')}>×</button></span>
            ))}
          </div>
        ) : null}

        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <Button type="submit" variant="primary" size="lg" full icon={NotebookPen}>{t(lang, 'customers.save')}</Button>
      </form>

      <div className="merge-box">
        <h3>{t(lang, 'customers.mergeTitle')}</h3>
        <p className="small muted">{t(lang, 'customers.mergeHint')}</p>
        <label className="field-label" htmlFor="merge-target">{t(lang, 'customers.mergeInto')}</label>
        <select id="merge-target" className="plain-input" value={mergeTarget} onChange={(e) => setMergeTarget(e.target.value)}>
          <option value="">{t(lang, 'customers.mergePick')}</option>
          {customers.filter((c) => c.id !== customer.id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <Button type="button" variant="secondary" full onClick={doMerge} disabled={!mergeTarget}>{t(lang, 'customers.mergeButton')}</Button>
      </div>

      <div className="merge-box">
        <h3>{t(lang, 'customers.removeTitle')}</h3>
        <p className="small muted">{t(lang, forceRemove ? 'customers.removeForceHint' : 'customers.removeHint')}</p>
        {!confirmRemove ? (
          <Button type="button" variant="ghost" full onClick={() => setConfirmRemove(true)}>{t(lang, 'customers.removeButton')}</Button>
        ) : (
          <>
            <p className="small">{t(lang, 'customers.removeConfirm', { name: customer.name })}</p>
            <Button type="button" variant="secondary" full onClick={doRemove}>{t(lang, forceRemove ? 'customers.removeAnyway' : 'customers.removeConfirmButton')}</Button>
            <Button type="button" variant="secondary" full onClick={() => setConfirmRemove(false)}>{t(lang, 'common.cancel')}</Button>
          </>
        )}
      </div>

      <div className="merge-box">
        <h3>{t(lang, 'customers.anonymizeTitle')}</h3>
        <p className="small muted">{t(lang, 'customers.anonymizeHint')}</p>
        {!confirmAnonymize ? (
          <Button type="button" variant="ghost" full onClick={() => setConfirmAnonymize(true)}>{t(lang, 'customers.anonymizeButton')}</Button>
        ) : (
          <>
            <p className="small">{t(lang, 'customers.anonymizeConfirm', { name: customer.name })}</p>
            <Button type="button" variant="secondary" full onClick={doAnonymize}>{t(lang, 'customers.anonymizeConfirmButton')}</Button>
            <Button type="button" variant="secondary" full onClick={() => setConfirmAnonymize(false)}>{t(lang, 'common.cancel')}</Button>
          </>
        )}
      </div>
    </Sheet>
  );
}

function CustomerDetail({ customer, lang, onVoice, onManual, onRemindCall }) {
  const { ledger, version, events, customers, isDisputed, disputeEvent, notify } = useApp();
  const [editing, setEditing] = useState(false);
  const [creditCheckOpen, setCreditCheckOpen] = useState(false);
  const [settlementOpen, setSettlementOpen] = useState(false);
  const view = useMemo(() => {
    try { return ledger.getCustomer(customer.id); } catch { return null; }
  }, [ledger, customer.id, version]);

  const voided = useMemo(
    () => new Set(events.filter((e) => e.type === 'undo').map((e) => e.data?.targetId).filter(Boolean)),
    [events]
  );
  const correctionsByTarget = useMemo(() => {
    const map = new Map();
    for (const e of events) {
      if (e.type !== 'correction' || !e.data?.targetId) continue;
      if (!map.has(e.data.targetId)) map.set(e.data.targetId, []);
      map.get(e.data.targetId).push(e);
    }
    return map;
  }, [events]);
  const byId = useMemo(() => new Map(events.map((e) => [e.id, e])), [events]);

  const row = view?.row;
  const overdue = customer.balance > 0 && (row?.ageDays || 0) >= 30;
  const history = (view?.events || []).filter((e) => e.type !== 'promise' && e.type !== 'message');

  const buckets = [
    ['customers.age0', row?.buckets?.d0_7 || 0],
    ['customers.age8', row?.buckets?.d8_30 || 0],
    ['customers.age30', (row?.buckets?.d31_60 || 0) + (row?.buckets?.d60p || 0)]
  ];
  const maxBucket = Math.max(1, ...buckets.map(([, value]) => value));

  return (
    <div className="screen customer-detail">
      <header className="screen__top screen__top--detail">
        <button type="button" className="icon-btn" onClick={() => navigate('/customers')} aria-label={t(lang, 'common.back')}>
          <ArrowLeft size={22} />
        </button>
        <div className="detail-id">
          <h1>{customer.name}</h1>
          <p className="small muted">
            {customer.createdAt ? t(lang, 'customers.since', { when: shortDate(customer.createdAt) }) : ''}
            {customer.aliases?.length ? ` · ${t(lang, 'customers.aliasCount', { count: customer.aliases.length })}` : ''}
          </p>
        </div>
        <div className="detail-id__actions">
          <button type="button" className="icon-btn" onClick={() => { feedback.tap(); setEditing(true); }} aria-label={t(lang, 'customers.editTitle')}>
            <NotebookPen size={20} />
          </button>
          {customer.phone ? (
            <a className="icon-btn" href={`tel:${customer.phone.replace(/\s/g, '')}`} aria-label={t(lang, 'customers.call')}>
              <Phone size={20} />
            </a>
          ) : null}
        </div>
      </header>

      <section className={`customer-hero${customer.balance > 0 ? ' is-due' : ''}`}>
        <Avatar name={customer.name} size={54} />
        <div className="customer-hero__stat">
          <span className="small">{customer.balance > 0 ? t(lang, 'customers.balance') : customer.balance < 0 ? t(lang, 'customers.advance') : t(lang, 'customers.clear')}</span>
          <strong className={`num num--xl${overdue ? ' text-overdue' : ''}`}>{rupees(Math.abs(customer.balance))}</strong>
          {history.some((e) => isDisputed(e.id)) ? <span className="disputed-chip"><ShieldAlert size={13} /> {t(lang, 'dispute.underDispute')}</span> : null}
          <span className="tiny muted">
            {t(lang, 'customers.entriesCount', { count: customer.entries })}
            {overdue ? ` · ${t(lang, 'customers.overdueDays', { days: row.ageDays })}` : ''}
          </span>
        </div>
      </section>

      <div className="detail-actions">
        <button type="button" className="btn btn--primary" onClick={() => { feedback.tap(); onManual(customer, 'credit'); }}>
          <ArrowUpRight size={19} /> {t(lang, 'customers.recordCredit')}
        </button>
        <button type="button" className="btn btn--secondary" onClick={() => { feedback.tap(); onManual(customer, 'payment'); }}>
          <ArrowDownLeft size={19} /> {t(lang, 'customers.manualRepayment')}
        </button>
        {onRemindCall ? (
          <button type="button" className="btn btn--ghost" onClick={() => { feedback.tap(); onRemindCall(customer); }}>
            <PhoneCall size={19} /> {t(lang, 'customers.remindCall')}
          </button>
        ) : null}
        <button
          type="button"
          className="btn btn--ghost"
          title={t(lang, 'disputes.title')}
          onClick={() => {
            feedback.tap();
            const live = history.filter((e) => MONEY.has(e.type) && !voided.has(e.id));
            const target = live.length ? live[live.length - 1] : null;
            if (!target) { notify(t(lang, 'disputes.noTarget'), 'error'); return; }
            try {
              disputeEvent({ targetId: target.id, reason: 'Customer said galat', source: 'inbox', channel: 'whatsapp' });
              notify(t(lang, 'dispute.alert', { name: customer.name, amount: rupees(target.data?.amount || 0) }), 'error');
              feedback.success();
            } catch {
              notify(t(lang, 'voice.error'), 'error');
              feedback.error();
            }
          }}
        >
          <ShieldAlert size={19} /> {t(lang, 'disputes.title')}
        </button>
        <button
          type="button"
          className="btn btn--ghost"
          onClick={() => { feedback.tap(); navigate(`/statement/${encodeURIComponent(customer.id)}`); }}
        >
          <FileText size={19} /> {t(lang, 'statement.title')}
        </button>
      </div>

      <div className="detail-actions">
        <button type="button" className="btn btn--secondary" onClick={() => { feedback.tap(); setCreditCheckOpen(true); }}>
          <Gauge size={19} /> {t(lang, 'credit.checkButton')}
        </button>
        <button type="button" className="btn btn--secondary" onClick={() => { feedback.tap(); setSettlementOpen(true); }}>
          <Percent size={19} /> {t(lang, 'credit.settleButton')}
        </button>
      </div>

      <ReliabilityCard customerId={customer.id} lang={lang} />

      <section className="ageing-card">
        <h2>{t(lang, 'customers.ageing')}</h2>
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

      <section className="history">
        <div className="section-head"><h2>{t(lang, 'home.recent')}</h2><button type="button" className="btn btn--ghost btn--sm" onClick={() => { feedback.tap(); navigate('/audit'); }}>{t(lang, 'audit.open')}</button></div>
        {history.length === 0 ? (
          <p className="muted small">{t(lang, 'customers.noEntries')}</p>
        ) : (
          <ul className="history-list">
            {history.map((event) => {
              const isMoney = MONEY.has(event.type);
              const undone = voided.has(event.id);
              const disputed = isDisputed(event.id);
              const corrections = correctionsByTarget.get(event.id) || [];
              const target = event.data?.targetId ? byId.get(event.data.targetId) : null;
              const label = event.type === 'credit' ? t(lang, 'home.entryCredit')
                : event.type === 'payment' ? t(lang, 'home.entryPayment')
                  : event.type === 'writeoff' ? t(lang, 'home.entryWriteoff')
                    : event.type === 'correction' ? t(lang, 'audit.correction')
                      : event.type === 'undo' ? t(lang, 'common.undo')
                        : event.type;
              return (
                <li key={event.id} className={`history-row${undone ? ' is-undone' : ''}${disputed ? ' is-disputed' : ''}`}>
                  <span className={`history-row__dot history-row__dot--${event.type}`} aria-hidden="true" />
                  <div className="history-row__main">
                    <strong>{label}</strong>
                    <span className="small muted">{dayLabel(event.at, lang, t)}{event.data?.source === 'voice' ? ' · 🎙' : ''}</span>
                    {disputed ? <span className="disputed-chip"><ShieldAlert size={12} /> {t(lang, 'dispute.underDispute')}</span> : null}
                    {event.actor && event.actor !== 'owner' ? <span className="tiny muted">{t(lang, 'staff.tagged', { name: event.actor })}</span> : null}
                    {event.data?.transcript ? <span className="tiny muted history-row__transcript">“{event.data.transcript}”</span> : null}
                    {event.data?.items?.length ? <span className="tiny muted">{t(lang, 'audit.items')}: {event.data.items.join(' · ')}</span> : null}
                    {event.data?.reason ? <span className="tiny muted">{event.data.reason}</span> : null}
                    {target ? <button type="button" className="history-row__link" onClick={() => navigate(`/audit/${encodeURIComponent(target.id)}`)}>{t(lang, 'audit.originalEvent')} · #{target.seq}</button> : null}
                    {corrections.map((c) => (
                      <button key={c.id} type="button" className="history-row__link" onClick={() => navigate(`/audit/${encodeURIComponent(c.id)}`)}>
                        {t(lang, 'audit.correction')} · #{c.seq}
                      </button>
                    ))}
                  </div>
                  {isMoney ? <span className="num">{event.type === 'credit' ? '+' : '−'}{rupees(event.data?.amount)}</span> : <span className="small muted">—</span>}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <button type="button" className="btn btn--ghost btn--full detail-voice" onClick={() => { feedback.mic(); onVoice(); }}>
        <Mic size={19} /> {t(lang, 'home.micHint')}
      </button>

      {editing ? <EditCustomerSheet lang={lang} customer={customer} customers={customers} onClose={() => setEditing(false)} /> : null}
      {creditCheckOpen ? <CreditCheckSheet customer={customer} lang={lang} onClose={() => setCreditCheckOpen(false)} /> : null}
      {settlementOpen ? <SettlementSheet customer={customer} lang={lang} onClose={() => setSettlementOpen(false)} /> : null}
    </div>
  );
}

export default function Customers({ param, lang, onVoice, onManual, onRemindCall }) {
  const { customers } = useApp();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [adding, setAdding] = useState(false);
  const selected = param ? customers.find((c) => c.id === param) : null;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = customers;
    if (filter === 'd0_7') list = list.filter((c) => c.balance > 0 && c.ageDays <= 7);
    else if (filter === 'd8_30') list = list.filter((c) => c.balance > 0 && c.ageDays >= 8 && c.ageDays <= 30);
    else if (filter === 'd30p') list = list.filter((c) => c.balance > 0 && c.ageDays >= 30);
    else if (filter === 'clear') list = list.filter((c) => c.balance <= 0);
    if (!q) return list;
    return list.filter((c) =>
      c.name.toLowerCase().includes(q) ||
      (c.phone || '').includes(q) ||
      (c.aliases || []).some((a) => a.toLowerCase().includes(q))
    );
  }, [customers, query, filter]);

  if (param) {
    if (!selected) {
      return (
        <div className="screen">
          <header className="screen__top">
            <button type="button" className="icon-btn" onClick={() => navigate('/customers')} aria-label={t(lang, 'common.back')}>
              <ArrowLeft size={22} />
            </button>
            <h1>{t(lang, 'customers.title')}</h1>
          </header>
          <p className="muted">{t(lang, 'customers.noMatch')}</p>
        </div>
      );
    }
    return <CustomerDetail customer={selected} lang={lang} onVoice={onVoice} onManual={onManual} onRemindCall={onRemindCall} />;
  }

  return (
    <div className="screen customers">
      <header className="screen__top">
        <div>
          <h1>{t(lang, 'customers.title')}</h1>
          <p className="small muted">{t(lang, 'customers.all')} · {customers.length}</p>
        </div>
        <button type="button" className="btn btn--secondary btn--sm" onClick={() => setAdding(true)}>
          <Plus size={18} /> {t(lang, 'customers.addButton')}
        </button>
      </header>

      <div className="search-box">
        <Search size={19} aria-hidden="true" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t(lang, 'customers.searchPlaceholder')}
          aria-label={t(lang, 'customers.searchPlaceholder')}
          autoComplete="off"
        />
        {query ? (
          <button type="button" className="icon-btn icon-btn--sm" onClick={() => setQuery('')} aria-label={t(lang, 'common.close')}>
            <X size={17} />
          </button>
        ) : null}
      </div>

      <div className="filter-chips" role="tablist" aria-label={t(lang, 'customers.filters')}>
        {FILTERS.map((f) => (
          <button
            key={f}
            type="button"
            role="tab"
            aria-selected={filter === f}
            className={`chip${filter === f ? ' is-active' : ''}`}
            onClick={() => { feedback.tap(); setFilter(f); }}
          >
            {t(lang, `customers.filter.${f}`)}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <div className="empty-card empty-card--flat">
          <span className="empty-card__icon"><NotebookPen size={24} /></span>
          <h3>{customers.length ? t(lang, 'customers.noMatch') : t(lang, 'home.noEntriesTitle')}</h3>
          <p className="muted">{customers.length ? '' : t(lang, 'home.noEntriesBody')}</p>
          <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>{t(lang, 'customers.addButton')}</Button>
        </div>
      ) : (
        <ul className="customer-list">
          {filtered.map((customer) => <CustomerRow key={customer.id} customer={customer} lang={lang} />)}
        </ul>
      )}

      {adding ? <AddCustomerSheet lang={lang} onClose={(customer) => { setAdding(false); if (customer) navigate(`/customers/${encodeURIComponent(customer.id)}`); }} /> : null}
    </div>
  );
}
