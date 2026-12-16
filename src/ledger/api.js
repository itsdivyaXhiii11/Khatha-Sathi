// The internal API. Everything the UI (or a future server) needs, and nothing else.
//
//   const ledger = createLedger({ customers })
//   ledger.append('credit', { customerId: 'c_ramesh', amount: 340, transcript: 'Ramesh ka 340 udhaar' })
//   ledger.verify()          -> { ok, shop: {...}, suppliers: {...} }
//   ledger.getBalances()     -> [{ customerId, balance, ageDays, buckets, ... }]
//   ledger.getAuditTrail(id) -> original event + every correction/undo that points at it
//
// Append-only: existing events are frozen. Corrections and undos are new events that *reference*
// the old one, so the original bytes (and therefore the hash chain) never change.

import { makeEvent, LedgerError, TARGETABLE, TYPE_LABEL } from './events.js';
import { seal, headOf, verifyChain, chainDigest, GENESIS, deepFreeze } from './chain.js';
import { replay, customerView } from './derive.js';

export { LedgerError, TYPE_LABEL };

export const SUPPLIER_TYPES = ['purchase', 'payment', 'writeoff'];

export const DEFAULT_SHOP = {
  id: 'shop_demo',
  name: 'Khatha-Sathi Store',
  language: 'hi',
  currency: 'INR',
  createdAt: 0
};

const isAmount = (n) => Number.isInteger(n) && n > 0 && n <= 10_000_000;

export function createLedger({
  shop = DEFAULT_SHOP,
  customers = [],
  events = [],
  suppliers = [],
  supplierEvents = [],
  actor = 'owner',
  extras = {},
  now = () => Date.now()
} = {}) {
  let log = [...events];
  let supplierLog = [...supplierEvents];
  // Phase 13 extras: shop credit settings, per-customer limits and settlement
  // offers. Profile/settings data, not money — persisted with the snapshot,
  // never part of the hash chain.
  let extrasState = JSON.parse(JSON.stringify(extras || {}));
  let customerList = customers.map((c) => ({ ...c, aliases: [...(c.aliases || [])] }));
  const subscribers = new Set();

  const initial = verifyChain(log);
  if (!initial.ok) {
    throw new LedgerError('BAD_CHAIN', `Cannot load a broken event log: ${initial.reason} at seq ${initial.atSeq}`);
  }
  const initialSuppliers = verifyChain(supplierLog);
  if (!initialSuppliers.ok) {
    throw new LedgerError('BAD_CHAIN', `Cannot load a broken supplier log: ${initialSuppliers.reason} at seq ${initialSuppliers.atSeq}`);
  }

  const customerById = () => new Map(customerList.map((c) => [c.id, c]));

  const normName = (value) => String(value ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

  function assertCustomer(id, where) {
    const customer = customerList.find((c) => c.id === id);
    if (!customer) {
      throw new LedgerError('NO_CUSTOMER', `${where}: unknown customer "${id}"`);
    }
    if (customer.removedAt) {
      throw new LedgerError('CUSTOMER_REMOVED', `${where}: customer "${id}" was removed`);
    }
  }

  const customerBalance = (id, asOf) =>
    replay(log, { asOf }).effective
      .filter((e) => e.customerId === id)
      .reduce((sum, e) => sum + (e.signed || 0), 0);

  /** A stable, human-readable id. Indic names keep their letters; punctuation becomes `_`. */
  function customerIdFor(name) {
    const base = `c_${normName(name).replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_|_$/g, '').slice(0, 40) || 'customer'}`;
    let id = base;
    let n = 2;
    while (customerList.some((c) => c.id === id)) id = `${base}_${n++}`;
    return id;
  }

  function assertTargetable(targetId, action) {
    const target = log.find((e) => e.id === targetId);
    if (!target) throw new LedgerError('TARGET_NOT_FOUND', `${action}: no event with id ${targetId}`);
    if (!TARGETABLE.has(target.type)) {
      throw new LedgerError('IMMUTABLE_TARGET', `${action}: a ${target.type} event cannot be the target of a ${action}`);
    }
    return target;
  }

  function append(type, data, opts = {}) {
    const draft = makeEvent(type, data, { at: opts.at ?? now(), actor: opts.actor ?? actor });

    if (draft.data.customerId) assertCustomer(draft.data.customerId, type);
    if (type === 'correction' && draft.data.patch.customerId) assertCustomer(draft.data.patch.customerId, type);

    if (type === 'correction' || type === 'undo' || type === 'dispute') {
      const target = assertTargetable(draft.data.targetId, type);
      const state = replay(log, { asOf: draft.at });
      if (type === 'dispute') {
        // A dispute is a fact about a live money event, not a guess.
        if (state.byId.get(target.id)?.voided) {
          throw new LedgerError('ALREADY_UNDONE', `dispute: event ${target.id} is already voided`);
        }
      }
      if (type === 'undo') {
        if (state.byId.get(target.id)?.voided) {
          throw new LedgerError('ALREADY_UNDONE', `undo: event ${target.id} was already undone`);
        }
        // An undo must reverse exactly one event, so the target must still be a live effect.
        if (target.type === 'credit' || target.type === 'payment' || target.type === 'writeoff') {
          if (!state.byId.has(target.id)) {
            throw new LedgerError('TARGET_NOT_FOUND', `undo: event ${target.id} has no effect to reverse`);
          }
        }
      }
    }

    if (type === 'resolve') {
      const target = log.find((e) => e.id === draft.data.targetId);
      if (!target) throw new LedgerError('TARGET_NOT_FOUND', `resolve: no event with id ${draft.data.targetId}`);
      if (target.type !== 'dispute') throw new LedgerError('IMMUTABLE_TARGET', `resolve: a ${target.type} event cannot be the target of a resolve`);
    }

    const [sealed] = seal([draft], headOf(log));
    log.push(sealed);
    emit({ kind: 'append', event: sealed });
    return sealed;
  }

  function appendSupplier(type, data, opts = {}) {
    if (!SUPPLIER_TYPES.includes(type)) {
      throw new LedgerError('BAD_TYPE', `Unknown supplier event type "${type}"`);
    }
    if (!suppliers.some((s) => s.id === data?.supplierId)) {
      throw new LedgerError('NO_SUPPLIER', `unknown supplier "${data?.supplierId}"`);
    }
    if (!isAmount(data.amount)) {
      throw new LedgerError('BAD_AMOUNT', `supplier ${type}: amount must be a whole rupee value ≥ 1`);
    }
    if (type === 'writeoff' && !(typeof data.reason === 'string' && data.reason.trim().length >= 3)) {
      throw new LedgerError('NO_REASON', 'supplier writeoff: a reason is required');
    }
    const clean = { supplierId: data.supplierId, amount: data.amount };
    if (data.note) clean.note = String(data.note).slice(0, 120);
    if (type === 'writeoff') clean.reason = String(data.reason).trim().slice(0, 200);

    const draft = { type, at: opts.at ?? now(), actor: opts.actor ?? actor, data: clean };
    const [sealed] = seal([draft], headOf(supplierLog));
    supplierLog.push(sealed);
    emit({ kind: 'appendSupplier', event: sealed });
    return sealed;
  }

  const emit = (payload) => subscribers.forEach((fn) => fn(payload));

  /**
   * Add a customer profile. The ledger stores profiles separately from events, so this is
   * persisted by the adapter without touching the hash chain.
   *
   * Exact normalized-name duplicates (and alias duplicates) return the existing customer
   * instead of creating a second one. `created` tells the caller which happened.
   *
   * @returns {{customer: object, created: boolean}}
   */
  function addCustomer({ name, phone = null, aliases = [] } = {}, opts = {}) {
    const clean = String(name ?? '').trim().replace(/\s+/g, ' ').slice(0, 60);
    if (!clean) throw new LedgerError('NO_NAME', 'addCustomer: name is required');
    const norm = normName(clean);
    const extras = (Array.isArray(aliases) ? aliases : [])
      .map((a) => String(a ?? '').trim().slice(0, 60))
      .filter(Boolean)
      .filter((a) => normName(a) !== norm);
    const candidateNames = new Set([norm, ...extras.map(normName)]);

    const existing = customerList.find(
      (c) =>
        !c.anonymizedAt &&
        (candidateNames.has(normName(c.name)) ||
          (c.aliases || []).some((a) => candidateNames.has(normName(a))))
    );
    if (existing) {
      const restored = Boolean(existing.removedAt);
      if (restored) {
        delete existing.removedAt;
        delete existing.removedReason;
        emit({ kind: 'customer', customer: { ...existing, aliases: [...(existing.aliases || [])] }, restored: true });
      }
      return { customer: { ...existing, aliases: [...(existing.aliases || [])] }, created: false, restored };
    }

    const customer = {
      id: customerIdFor(clean),
      name: clean,
      aliases: [...new Set([norm, ...extras])],
      phone: phone ? String(phone).trim().slice(0, 20) : null,
      createdAt: opts.at ?? now()
    };
    customerList.push(customer);
    const copy = { ...customer, aliases: [...customer.aliases] };
    emit({ kind: 'customer', customer: { ...copy, aliases: [...copy.aliases] } });
    return { customer: copy, created: true };
  }

  /** Shop metadata is not part of the event chain; it is profile data like the customer list. */
  function updateShop(patch = {}) {
    if (patch.name !== undefined) {
      const name = String(patch.name).trim().replace(/\s+/g, ' ').slice(0, 80);
      if (!name) throw new LedgerError('NO_NAME', 'updateShop: shop name cannot be empty');
      shop.name = name;
    }
    if (patch.language !== undefined) {
      shop.language = String(patch.language).slice(0, 8);
    }
    emit({ kind: 'shop', shop: { ...shop } });
    return { ...shop };
  }

  /**
   * Update a customer profile (name/phone/aliases). Profile data only; chain untouched.
   *
   * Renaming keeps the previous name as an alias, so entries and voice commands that still
   * use the old name keep resolving to this customer. The new normalized name is always an
   * alias too, which is what the NLU matcher expects.
   */
  function updateCustomer(id, patch = {}) {
    const customer = customerList.find((c) => c.id === id);
    if (!customer) throw new LedgerError('NO_CUSTOMER', `updateCustomer: unknown customer "${id}"`);
    if (customer.anonymizedAt) throw new LedgerError('ALREADY_ANONYMIZED', `updateCustomer: customer "${id}" was anonymized and cannot be edited back`);
    const previousName = customer.name;
    if (patch.name !== undefined) {
      const name = String(patch.name).trim().replace(/\s+/g, ' ').slice(0, 60);
      if (!name) throw new LedgerError('NO_NAME', 'updateCustomer: name is required');
      customer.name = name;
    }
    if (patch.phone !== undefined) {
      const phone = String(patch.phone ?? '').trim().slice(0, 20);
      customer.phone = phone || null;
    }
    if (patch.aliases !== undefined) {
      const norm = normName(customer.name);
      const extras = (Array.isArray(patch.aliases) ? patch.aliases : [])
        .map((a) => String(a ?? '').trim().slice(0, 60))
        .filter(Boolean)
        .filter((a) => normName(a) !== norm);
      customer.aliases = [...new Set([norm, ...extras])];
    } else if (patch.alias !== undefined) {
      const alias = String(patch.alias ?? '').trim().slice(0, 60);
      if (alias && normName(alias) !== normName(customer.name)) {
        customer.aliases = [...new Set([...(customer.aliases || []), alias])];
      }
    }

    // Always keep the current normalized name, and never lose the name being replaced.
    const norm = normName(customer.name);
    const aliases = new Set([norm, ...(customer.aliases || [])]);
    const prevNorm = normName(previousName);
    if (prevNorm && prevNorm !== norm) aliases.add(prevNorm);
    customer.aliases = [...aliases];

    const copy = { ...customer, aliases: [...customer.aliases] };
    emit({ kind: 'customer', customer: copy });
    return copy;
  }

  /**
   * Merge source customer into target. Append-only: live money events belonging to source
   * are corrected to point at target (auditable). Profile names/aliases/phone are merged;
   * source is marked mergedInto. No event bytes are rewritten.
   */
  function mergeCustomers({ fromId, intoId } = {}, opts = {}) {
    if (!fromId || !intoId || fromId === intoId) {
      throw new LedgerError('BAD_MERGE', 'mergeCustomers: fromId and intoId must be different customers');
    }
    const source = customerList.find((c) => c.id === fromId);
    const target = customerList.find((c) => c.id === intoId);
    if (!source) throw new LedgerError('NO_CUSTOMER', `mergeCustomers: unknown source "${fromId}"`);
    if (!target) throw new LedgerError('NO_CUSTOMER', `mergeCustomers: unknown target "${intoId}"`);
    if (source.mergedInto) throw new LedgerError('ALREADY_MERGED', `mergeCustomers: ${fromId} is already merged`);
    if (target.mergedInto) throw new LedgerError('ALREADY_MERGED', `mergeCustomers: cannot merge into ${intoId}, it is already merged into ${target.mergedInto}`);

    const state = replay(log, { asOf: opts.at ?? now() });
    const moved = [];
    for (const ev of log) {
      if (!TARGETABLE.has(ev.type)) continue;
      const cur = state.byId.get(ev.id);
      if (!cur || cur.voided) continue;
      if (cur.customerId !== fromId) continue;
      // Append a correction that re-points the effect to the target customer.
      const corrected = append('correction', {
        targetId: ev.id,
        patch: { customerId: intoId },
        reason: opts.reason || `Merged ${source.name} into ${target.name}`
      }, { at: opts.at, actor: opts.actor });
      moved.push(corrected.id);
    }

    const mergedAliases = [...new Set([
      ...(target.aliases || []),
      ...(source.aliases || []),
      normName(source.name),
      source.name
    ].filter(Boolean))];
    target.aliases = mergedAliases.filter((a) => normName(a) !== normName(target.name));
    if (!target.phone && source.phone) target.phone = source.phone;
    source.mergedInto = intoId;
    source.mergedAt = opts.at ?? now();
    source.aliases = [...new Set([...(source.aliases || []), normName(source.name)])];

    const targetCopy = { ...target, aliases: [...(target.aliases || [])] };
    const sourceCopy = { ...source, aliases: [...(source.aliases || [])] };
    emit({ kind: 'customer', customer: targetCopy, mergedFrom: sourceCopy, moved: moved.length });
    return { target: targetCopy, source: sourceCopy, moved: moved.length };
  }

  /**
   * Remove a customer (soft-remove). The profile and every ledger event stay intact
   * for audit/balances history; the customer disappears from lists, name resolution
   * and new entries. Refuses while money is outstanding unless opts.force.
   */
  function removeCustomer(id, opts = {}) {
    const customer = customerList.find((c) => c.id === id);
    if (!customer) throw new LedgerError('NO_CUSTOMER', `removeCustomer: unknown customer "${id}"`);
    if (customer.mergedInto) throw new LedgerError('ALREADY_MERGED', `removeCustomer: customer "${id}" is already merged`);
    if (customer.removedAt) throw new LedgerError('ALREADY_REMOVED', `removeCustomer: customer "${id}" is already removed`);
    const at = opts.at ?? now();
    const balance = customerBalance(id, at);
    if (balance !== 0 && !opts.force) {
      const err = new LedgerError('HAS_BALANCE', `removeCustomer: customer "${id}" still has balance ${balance}`);
      err.balance = balance;
      throw err;
    }
    customer.removedAt = at;
    if (opts.reason) customer.removedReason = String(opts.reason).slice(0, 120);
    const copy = { ...customer, aliases: [...(customer.aliases || [])] };
    emit({ kind: 'customer', customer: copy, removed: true });
    return { customer: copy, balance };
  }

  /**
   * Privacy-safe anonymization: erase the person's identifiers (name, phone,
   * aliases — including alias copies left on a merge target) and hide the
   * profile like a removal. Ledger events and the hash chain are untouched:
   * events carry customerId only, never the name, so verification still
   * passes. Voice transcripts inside old events are hash-committed facts and
   * stay — that limit is disclosed in the UI/docs. Irreversible by design:
   * restoreCustomer and updateCustomer refuse anonymized profiles.
   */
  function anonymizeCustomer(id, opts = {}) {
    const customer = customerList.find((c) => c.id === id);
    if (!customer) throw new LedgerError('NO_CUSTOMER', `anonymizeCustomer: unknown customer "${id}"`);
    if (customer.anonymizedAt) throw new LedgerError('ALREADY_ANONYMIZED', `anonymizeCustomer: customer "${id}" is already anonymized`);
    const at = opts.at ?? now();
    const balance = customerBalance(id, at);
    const erasedNames = new Set(
      [customer.name, ...(customer.aliases || [])].map((n) => normName(n)).filter(Boolean)
    );
    // Scrub alias copies of this person left on merge targets / other profiles.
    for (const other of customerList) {
      if (other.id === id || !Array.isArray(other.aliases)) continue;
      const kept = other.aliases.filter((a) => !erasedNames.has(normName(a)));
      if (kept.length !== other.aliases.length) other.aliases = kept;
    }
    const suffix = String(id).replace(/[^a-z0-9]/gi, '').slice(-4).toUpperCase() || 'XXXX';
    customer.name = `Anonymous customer ${suffix}`;
    customer.phone = null;
    customer.aliases = [];
    if (customer.tags) customer.tags = [];
    customer.removedAt = at;
    customer.anonymizedAt = at;
    customer.anonymizedReason = String(opts.reason || 'Anonymized (privacy request)').slice(0, 120);
    const copy = { ...customer, aliases: [] };
    emit({ kind: 'customer', customer: copy, anonymized: true });
    // Supports both `anonymizeCustomer(id)` (returns the profile) and
    // `{ customer, balance } = anonymizeCustomer(id)` (privacy flow).
    return { ...copy, customer: copy, balance };
  }

  /** Undo a soft-remove. History was never touched, so the customer simply returns. */
  function restoreCustomer(id, opts = {}) {
    const customer = customerList.find((c) => c.id === id);
    if (!customer) throw new LedgerError('NO_CUSTOMER', `restoreCustomer: unknown customer "${id}"`);
    if (customer.anonymizedAt) throw new LedgerError('ALREADY_ANONYMIZED', `restoreCustomer: customer "${id}" was anonymized; erased details cannot be restored`);
    if (!customer.removedAt) throw new LedgerError('NOT_REMOVED', `restoreCustomer: customer "${id}" is not removed`);
    delete customer.removedAt;
    delete customer.removedReason;
    const copy = { ...customer, aliases: [...(customer.aliases || [])] };
    emit({ kind: 'customer', customer: copy, restored: true });
    return copy;
  }

  const state = (opts) => replay(log, opts);

  return {
    shop,

    /* ---------- reads ---------- */
    verify() {
      const shopChain = verifyChain(log);
      const supplierChain = verifyChain(supplierLog);
      return {
        ok: shopChain.ok && supplierChain.ok,
        shop: { ...shopChain, digest: chainDigest(log), head: headOf(log).prev },
        suppliers: { ...supplierChain, digest: chainDigest(supplierLog), head: headOf(supplierLog).prev }
      };
    },

    getEvents({ customerId, type, fromSeq = 1, limit = 0 } = {}) {
      let out = log;
      if (type) out = out.filter((e) => e.type === type);
      if (customerId) out = out.filter((e) => e.data.customerId === customerId);
      out = out.filter((e) => e.seq >= fromSeq);
      return limit > 0 ? out.slice(-limit) : out.slice();
    },

    getEvent: (id) => log.find((e) => e.id === id) || null,

    getBalances(opts) {
      const s = state(opts);
      const names = customerById();
      return s.customers.map((c) => ({
        ...c,
        name: names.get(c.customerId)?.name || c.customerId,
        aliases: names.get(c.customerId)?.aliases || [],
        phone: names.get(c.customerId)?.phone || null
      }));
    },

    getCustomer(id, opts) {
      assertCustomer(id, 'getCustomer');
      const view = customerView(log, id, opts);
      return { profile: customerById().get(id), ...view };
    },

    /** Every saved customer, even one with no events yet. Sorted by name. */
    getCustomers() {
      return customerList
        .map((c) => ({ ...c, aliases: [...(c.aliases || [])] }))
        .sort((a, b) => a.name.localeCompare(b.name));
    },

    getTotals: (opts) => state(opts).totals,
    getAgeing: (opts) => state(opts).ageing,
    getPromises: () => state().promises,
    getMessages: () => state().messages,

    /** All dispute events with their target's customer resolved; includes resolved ones. */
    getDisputes() {
      const s = state();
      return s.disputes.map((d) => ({
        ...d,
        customerId: s.byId.get(d.targetId)?.customerId || null,
        disputed: s.disputed.has(d.targetId) && !s.resolvedDisputeIds.has(d.eventId)
      }));
    },
    /** Disputes that are still open — no resolve, target not voided, entry not corrected. */
    getOpenDisputes() {
      const s = state();
      return s.disputes
        .filter((d) => s.disputed.has(d.targetId) && !s.resolvedDisputeIds.has(d.eventId))
        .map((d) => ({ ...d, customerId: s.byId.get(d.targetId)?.customerId || null, disputed: true }));
    },
    isDisputed: (eventId) => state().disputed.has(eventId),

    getAuditTrail(eventId) {
      const ev = log.find((e) => e.id === eventId);
      if (!ev) throw new LedgerError('NOT_FOUND', `no event ${eventId}`);
      const s = state();
      return {
        event: ev,
        corrections: s.correctionsOf.get(eventId) || [],
        undos: s.undosOf.get(eventId) || [],
        current: s.byId.get(eventId) || null,
        chainOk: verifyChain(log).ok
      };
    },

    getSuppliers() {
      const rows = suppliers.map((s) => ({ ...s, payable: 0 }));
      const byId = new Map(rows.map((r) => [r.id, r]));
      for (const e of supplierLog) {
        const row = byId.get(e.data.supplierId);
        if (!row) continue;
        row.payable += e.type === 'purchase' ? e.data.amount : -e.data.amount;
      }
      return rows.sort((a, b) => b.payable - a.payable);
    },

    getSupplierEvents: () => supplierLog.slice(),

    /* ---------- writes ---------- */
    append,
    appendSupplier,
    addCustomer,
    updateCustomer,
    anonymizeCustomer,
    mergeCustomers,
    removeCustomer,
    anonymizeCustomer,
    restoreCustomer,
    updateShop,

    /** Demo/test helper: append an event and return the new derived balance for that customer. */
    appendAndBalance(type, data, opts) {
      const ev = append(type, data, opts);
      const row = this.getBalances().find((c) => c.customerId === (ev.data.customerId || ev.data.patch?.customerId));
      return { event: ev, balance: row ? row.balance : null };
    },

    /** Backup. Contains everything needed to rebuild the ledger; no derived values. */
    exportJSON() {
      return deepFreeze(JSON.parse(JSON.stringify({
        version: 1,
        shop,
        customers: customerList,
        suppliers,
        events: log,
        supplierEvents: supplierLog,
        extras: extrasState
      })));
    },

    toCSV() {
      const names = customerById();
      const esc = (v) => {
        let text = String(v ?? '');
        // Spreadsheets treat a leading =, +, - or @ as a formula. Prefix it as text.
        if (/^[=+\-@]/.test(text)) text = `'${text}`;
        return `"${text.replace(/"/g, '""')}"`;
      };
      const head = ['Seq', 'Date', 'Type', 'Customer', 'Amount', 'Note/Reason', 'Hash', 'Prev'];
      const rows = log.map((e) => [
        e.seq,
        new Date(e.at).toISOString(),
        e.type,
        names.get(e.data.customerId)?.name || e.data.customerId || '',
        e.data.amount ?? e.data.patch?.amount ?? '',
        e.data.reason || e.data.note || '',
        e.hash,
        e.prev
      ].map(esc).join(','));
      return [head.join(','), ...rows].join('\n');
    },

    /** Phase 13 extras (credit config/limits/settlement offers). Settings, not money. */
    getExtras() {
      return JSON.parse(JSON.stringify(extrasState));
    },

    setExtras(patch = {}) {
      extrasState = { ...extrasState, ...JSON.parse(JSON.stringify(patch || {})) };
      emit({ kind: 'extras', extras: this.getExtras() });
      return this.getExtras();
    },

    subscribe(fn) {
      subscribers.add(fn);
      return () => subscribers.delete(fn);
    },

    /* read-only escape hatches for tests and the inspector */
    _log: () => log.slice(),
    _supplierLog: () => supplierLog.slice(),
    _customers: () => customerList.map((c) => ({ ...c }))
  };
}

/* -------------------------------------------------------------------------
   Persistence adapter. localStorage in the browser, anything map-like in tests.
   The engine never depends on it; this is the only module that touches storage.
   ------------------------------------------------------------------------- */

export const STORAGE_KEY = 'ks-ledger-v1';

export function createLocalLedger({
  storage = globalThis.localStorage,
  key = STORAGE_KEY,
  seed = null,
  actor = 'owner'
} = {}) {
  const read = () => {
    try {
      const raw = storage?.getItem(key);
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (!Array.isArray(data.events)) return null;
      return data;
    } catch {
      return null;
    }
  };

  const saved = read();
  const initial = saved || (typeof seed === 'function' ? seed() : null);
  if (!initial) throw new LedgerError('NO_DATA', 'No stored ledger and no seed provided');

  const persist = (ledger) => {
    try {
      storage?.setItem(key, JSON.stringify(ledger.exportJSON()));
    } catch { /* quota or private mode: the in-memory ledger still works */ }
  };

  const ledger = createLedger({
    shop: initial.shop,
    customers: initial.customers,
    suppliers: initial.suppliers,
    events: initial.events,
    supplierEvents: initial.supplierEvents,
    extras: initial.extras || {},
    actor
  });

  ledger.subscribe(({ kind }) => { if (kind !== 'noop') persist(ledger); });
  persist(ledger);

  return ledger;
}
