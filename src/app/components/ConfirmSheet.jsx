import React, { useMemo, useState } from 'react';
import { X, Check, UserPlus, Pencil, ArrowRight, Plus } from 'lucide-react';
import Sheet from './Sheet.jsx';
import Avatar from './Avatar.jsx';
import { t } from '../lib/i18n.js';
import { rupees, parseAmountInput } from '../lib/format.js';
import { findCustomerByName, suggestCustomers, amountChoices } from '../lib/draft.js';
import { feedback } from '../lib/feedback.js';

const TYPES = [
  { type: 'credit', key: 'confirm.credit' },
  { type: 'payment', key: 'confirm.payment' },
  { type: 'writeoff', key: 'confirm.writeoff' }
];

export default function ConfirmSheet({ draft, lang, customers, onClose, onConfirm }) {
  const [type, setType] = useState(draft?.type || 'credit');
  const [amount, setAmount] = useState(draft?.amount ? String(draft.amount) : '');
  const [selectedId, setSelectedId] = useState(draft?.customer?.id || null);
  const [query, setQuery] = useState(draft?.customer?.name || '');
  const [note, setNote] = useState('');
  const [items, setItems] = useState(() => (Array.isArray(draft?.items) ? draft.items.slice(0, 20) : []));
  const [itemInput, setItemInput] = useState('');
  const [error, setError] = useState('');
  const [editingCustomer, setEditingCustomer] = useState(!draft?.customer?.id && !draft?.isNewCustomer);
  const [isNewChoice, setIsNewChoice] = useState(Boolean(draft?.isNewCustomer && draft?.customer?.name));

  const selected = customers.find((c) => c.id === selectedId) || null;
  const exact = useMemo(() => findCustomerByName(query, customers), [query, customers]);
  const suggestions = useMemo(() => {
    if (!query.trim() || editingCustomer === false) return [];
    return suggestCustomers(query, customers, 4).filter((c) => c.id !== selectedId);
  }, [query, customers, selectedId, editingCustomer]);

  const choices = amountChoices(draft);
  const parsedAmount = parseAmountInput(amount);
  const ambiguous = (draft?.amountOptions?.length || 0) >= 2;

  const chooseCustomer = (customer) => {
    feedback.tap();
    setSelectedId(customer.id);
    setQuery(customer.name);
    setEditingCustomer(false);
    setIsNewChoice(false);
    setError('');
  };

  const startEditing = () => {
    feedback.tap();
    setEditingCustomer(true);
    setSelectedId(null);
    setIsNewChoice(false);
  };

  const chooseNew = () => {
    feedback.tap();
    setEditingCustomer(false);
    setSelectedId(null);
    setIsNewChoice(true);
  };

  const addItem = () => {
    const item = itemInput.trim().slice(0, 40);
    if (!item) return;
    if (items.some((existing) => existing.toLowerCase() === item.toLowerCase())) {
      setItemInput('');
      return;
    }
    if (items.length >= 20) return;
    feedback.tap();
    setItems((current) => [...current, item]);
    setItemInput('');
  };

  const removeItem = (item) => {
    feedback.tap();
    setItems((current) => current.filter((existing) => existing !== item));
  };

  const submit = (event) => {
    event?.preventDefault?.();
    const cleanQuery = query.trim();
    if (!Number.isInteger(parsedAmount) || parsedAmount < 1) {
      setError(t(lang, 'confirm.invalidAmount'));
      feedback.error();
      return;
    }
    if (!selectedId && !cleanQuery) {
      setError(t(lang, 'confirm.invalidCustomer'));
      feedback.error();
      return;
    }
    if (type === 'writeoff' && note.trim().length < 3) {
      setError(t(lang, 'confirm.writeoffReason'));
      feedback.error();
      return;
    }
    setError('');
    onConfirm({
      type,
      amount: parsedAmount,
      customerId: selectedId || null,
      newCustomerName: selectedId ? null : cleanQuery,
      note: note.trim() || null,
      items: items.slice(0, 20).map((i) => String(i).slice(0, 40)),
      transcript: draft?.transcript || ''
    });
  };

  const activeType = TYPES.find((item) => item.type === type);

  return (
    <Sheet onClose={onClose} labelledBy="confirm-title" className="confirm-sheet">
      <div className="sheet__head">
        <div>
          <h2 id="confirm-title">{t(lang, 'confirm.title')}</h2>
          <p className="muted small">{t(lang, 'confirm.subtitle')}</p>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label={t(lang, 'common.close')}>
          <X size={22} />
        </button>
      </div>

      {draft?.transcript ? (
        <div className="said-strip">
          <span>{t(lang, 'confirm.youSaid')}</span>
          <q>{draft.transcript}</q>
        </div>
      ) : null}

      <div className="confirm-section">
        <span className="field-label">{t(lang, 'confirm.type')}</span>
        <div className="type-toggle" role="group" aria-label={t(lang, 'confirm.type')}>
          {TYPES.map((item) => (
            <button
              key={item.type}
              type="button"
              className={`type-toggle__item${type === item.type ? ' is-active' : ''} type-toggle__item--${item.type}`}
              aria-pressed={type === item.type}
              onClick={() => { feedback.tap(); setType(item.type); setError(''); }}
            >
              {t(lang, item.key)}
            </button>
          ))}
        </div>
      </div>

      <div className="confirm-section">
        <span className="field-label">{t(lang, 'confirm.customer')}</span>
        {selected && !editingCustomer ? (
          <div className="selected-customer">
            <Avatar name={selected.name} size={42} />
            <div className="selected-customer__text">
              <strong>{selected.name}</strong>
              <span className="small muted">
                {selected.balance > 0 ? `${rupees(selected.balance)} ${t(lang, 'customers.balance')}` : t(lang, 'customers.clear')}
              </span>
            </div>
            <button type="button" className="text-btn" onClick={startEditing}>
              <Pencil size={15} /> {t(lang, 'confirm.change')}
            </button>
          </div>
        ) : isNewChoice && !editingCustomer && query.trim() ? (
          <div className="selected-customer selected-customer--new">
            <span className="selected-customer__new-icon"><UserPlus size={20} /></span>
            <div className="selected-customer__text">
              <strong>{query.trim()}</strong>
              <span className="small muted">{t(lang, 'confirm.newCustomerTag')}</span>
            </div>
            <button type="button" className="text-btn" onClick={startEditing}>
              <Pencil size={15} /> {t(lang, 'confirm.change')}
            </button>
          </div>
        ) : (
          <div className="customer-picker">
            <div className="input-wrap">
              <input
                value={query}
                onChange={(e) => { setQuery(e.target.value); setSelectedId(null); setIsNewChoice(false); setError(''); }}
                placeholder={t(lang, 'confirm.customerPlaceholder')}
                autoComplete="off"
                aria-label={t(lang, 'confirm.customerPlaceholder')}
              />
              {exact && exact.id !== selectedId ? (
                <button type="button" className="input-inline-btn" onClick={() => chooseCustomer(exact)}>
                  {t(lang, 'common.add')}
                </button>
              ) : null}
            </div>

            {query.trim() && !selectedId ? (
              <div className="customer-results">
                {exact ? (
                  <button type="button" className="customer-result is-new" onClick={() => chooseCustomer(exact)}>
                    <Avatar name={exact.name} size={36} />
                    <span>{exact.name}</span>
                    <ArrowRight size={17} />
                  </button>
                ) : (
                  <>
                    {suggestions.map((customer) => (
                      <button key={customer.id} type="button" className="customer-result" onClick={() => chooseCustomer(customer)}>
                        <Avatar name={customer.name} size={36} />
                        <span>{customer.name}</span>
                        {customer.balance > 0 ? <em className="tabular">{rupees(customer.balance)}</em> : null}
                      </button>
                    ))}
                    <button type="button" className="customer-result is-new" onClick={chooseNew}>
                      <span className="customer-result__icon"><UserPlus size={18} /></span>
                      <span>{t(lang, 'confirm.addAsNew', { name: query.trim() })}</span>
                    </button>
                  </>
                )}
              </div>
            ) : null}
          </div>
        )}
      </div>

      <div className="confirm-section">
        <label className="field-label" htmlFor="confirm-amount">{t(lang, 'confirm.amount')}</label>
        <div className={`amount-input${ambiguous ? ' is-unsure' : ''}`}>
          <span className="amount-input__rupee">₹</span>
          <input
            id="confirm-amount"
            value={amount}
            onChange={(e) => { setAmount(e.target.value.replace(/[^\d]/g, '').slice(0, 9)); setError(''); }}
            inputMode="numeric"
            pattern="[0-9]*"
            placeholder="0"
            autoComplete="off"
          />
        </div>

        {ambiguous ? (
          <div className="amount-options">
            <p className="small muted">{t(lang, 'confirm.whichAmount')}</p>
            <div className="amount-options__row">
              {draft.amountOptions.slice(0, 4).map((option) => (
                <button
                  key={option}
                  type="button"
                  className={`amount-choice amount-choice--big${parsedAmount === option ? ' is-active' : ''}`}
                  onClick={() => { feedback.tap(); setAmount(String(option)); setError(''); }}
                >
                  <span>₹</span>{option}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="amount-options">
            <p className="small muted">{t(lang, 'confirm.pickAmount')}</p>
            <div className="amount-options__row">
              {choices.slice(0, 4).map((option) => (
                <button
                  key={option}
                  type="button"
                  className={`amount-chip${parsedAmount === option ? ' is-active' : ''}`}
                  onClick={() => { feedback.tap(); setAmount(String(option)); setError(''); }}
                >
                  ₹{option}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="confirm-section">
        <span className="field-label">{t(lang, 'confirm.items')}</span>
        {items.length ? (
          <div className="alias-chips">
            {items.map((item) => (
              <span key={item} className="chip chip--static">
                {item}
                <button type="button" className="chip__x" onClick={() => removeItem(item)} aria-label={t(lang, 'confirm.removeItem', { item })}>×</button>
              </span>
            ))}
          </div>
        ) : null}
        <div className="alias-row">
          <input
            className="plain-input"
            value={itemInput}
            onChange={(e) => setItemInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addItem();
              }
            }}
            placeholder={t(lang, 'confirm.itemPlaceholder')}
            maxLength={40}
            autoComplete="off"
            aria-label={t(lang, 'confirm.itemPlaceholder')}
          />
          <button type="button" className="btn btn--secondary btn--sm" onClick={addItem} disabled={!itemInput.trim()}>
            <Plus size={16} /> {t(lang, 'confirm.addItem')}
          </button>
        </div>
      </div>

      <div className="confirm-section">
        <label className="field-label" htmlFor="confirm-note">
          {type === 'writeoff' ? t(lang, 'confirm.writeoffReason') : t(lang, 'confirm.note')}
        </label>
        <input
          id="confirm-note"
          className="plain-input"
          value={note}
          onChange={(e) => { setNote(e.target.value); setError(''); }}
          placeholder={type === 'writeoff' ? t(lang, 'confirm.reasonPlaceholder') : t(lang, 'confirm.notePlaceholder')}
          maxLength={120}
        />
      </div>

      {error ? <p className="form-error" role="alert">{error}</p> : null}

      <div className="sheet__actions">
        <button type="button" className="btn btn--secondary btn--lg" onClick={onClose}>
          {t(lang, 'confirm.change')}
        </button>
        <button type="button" className="btn btn--primary btn--lg btn--grow" onClick={submit} disabled={!parsedAmount}>
          <Check size={22} strokeWidth={2.6} aria-hidden="true" />
          <span>{t(lang, 'confirm.confirmRecord')}</span>
        </button>
      </div>
      <p className="sheet__footnote small muted">
        {activeType ? `${t(lang, activeType.key)} · ${parsedAmount ? rupees(parsedAmount) : '—'}` : null}
      </p>
    </Sheet>
  );
}
