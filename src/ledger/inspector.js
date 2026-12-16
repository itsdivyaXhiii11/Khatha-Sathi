// Developer-only ledger inspector. Loads the seeded ledger from localStorage, renders
// derived balances/ageing/audit trail, and provides a tamper lab that proves verify() works.
// Not part of the shopkeeper UI; ledger.html is noindex.

import { createLedger, STORAGE_KEY } from './api.js';
import { verifyChain, chainDigest } from './chain.js';
import { replay } from './derive.js';
import { buildSeed, DEMO_NOW } from './seed.js';

const $ = (sel) => document.querySelector(sel);
const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v;
    else if (k === 'html') n.innerHTML = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null) n.setAttribute(k, v);
  }
  for (const kid of kids) n.append(kid?.nodeType ? kid : document.createTextNode(String(kid)));
  return n;
};

const inr = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const rupees = (n) => `₹${inr.format(n ?? 0)}`;
const DAY = 86_400_000;
const fmtDate = (ms) => new Intl.DateTimeFormat('en-IN', {
  day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata'
}).format(new Date(ms));

const state = {
  data: null,       // good, immutable-by-convention data (from storage or seed)
  tampered: null,   // an edited copy of data.events, for the tamper lab
  derived: null,
  tab: 'events'
};

/* ------------------------------------------------------------------ load */

function freshSeed() {
  return buildSeed();
}

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.events) && verifyChain(parsed.events).ok) return parsed;
    }
  } catch { /* fall through to seed */ }
  const seed = freshSeed();
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(seed)); } catch { /* private mode */ }
  return seed;
}

function adopt(data) {
  state.data = data;
  state.tampered = null;
  state.derived = replay(data.events, { asOf: DEMO_NOW });
  render();
}

/* ------------------------------------------------------------------ tamper lab */

const tamper = {
  amount() {
    const evs = tamperedEvents();
    const idx = pickIndex(evs, (e) => Number.isInteger(e.data.amount));
    evs[idx].data.amount = evs[idx].data.amount + 100;
    state.tampered = evs;
    return `seq ${evs[idx].seq}: amount +₹100`;
  },
  customer() {
    const evs = tamperedEvents();
    const idx = pickIndex(evs, (e) => e.data.customerId);
    const others = state.data.customers.filter((c) => c.id !== evs[idx].data.customerId);
    evs[idx].data.customerId = others[Math.floor(Math.random() * others.length)].id;
    state.tampered = evs;
    return `seq ${evs[idx].seq}: customer changed`;
  },
  delete() {
    const evs = tamperedEvents();
    const idx = 1 + Math.floor(Math.random() * Math.max(1, evs.length - 2));
    evs.splice(idx, 1);
    state.tampered = evs;
    return `deleted event at position ${idx + 1}`;
  },
  reorder() {
    const evs = tamperedEvents();
    const i = Math.floor(Math.random() * (evs.length - 1));
    [evs[i], evs[i + 1]] = [evs[i + 1], evs[i]];
    state.tampered = evs;
    return `swapped seq ${i + 1} and ${i + 2}`;
  }
};

const tamperedEvents = () => (state.tampered || JSON.parse(JSON.stringify(state.data.events)));
const pickIndex = (evs, pred) => {
  const hits = evs.map((e, i) => (pred(e) ? i : -1)).filter((i) => i >= 0);
  return hits[Math.floor(Math.random() * hits.length)] ?? 0;
};

function flash(msg) {
  const f = $('#flash');
  f.textContent = msg;
  f.classList.add('show');
  clearTimeout(flash.t);
  flash.t = setTimeout(() => f.classList.remove('show'), 2200);
}

/* ------------------------------------------------------------------ render */

function render() {
  const events = state.tampered || state.data.events;
  const check = verifyChain(events);
  const d = state.derived;

  // header badge + stats
  const badge = $('#chain-badge');
  badge.textContent = check.ok ? `chain verified · ${check.checked} events` : `TAMPERED · ${check.reason}`;
  badge.className = `pill ${check.ok ? '' : 'bad'}`;
  badge.style.background = check.ok ? 'var(--tint-green)' : 'var(--tint-red)';
  badge.style.color = check.ok ? 'var(--green-900)' : 'var(--red-700, #A33124)';

  $('#stat-events').textContent = inr.format(events.length);
  $('#stat-head').textContent = (events[events.length - 1]?.hash || '—').slice(0, 16);
  $('#stat-verify').textContent = check.ok ? 'ok' : 'FAILED';
  $('#stat-verify').className = check.ok ? 'ok' : 'bad';
  $('#stat-digest').textContent = chainDigest(events).slice(0, 16);
  $('#stat-out').textContent = rupees(d.totals.outstanding);
  $('#stat-adv').textContent = rupees(d.totals.advances);
  $('#stat-net').textContent = rupees(d.totals.net);
  $('#stat-debtors').textContent = `${d.totals.debtors} / ${d.totals.customers}`;
  $('#stat-clock').textContent = '12 Dec 2026, 10:00 IST';

  const good = createLedger({ ...state.data, events: state.data.events, supplierEvents: state.data.supplierEvents });
  const sup = good.verify().suppliers;
  $('#stat-sup').textContent = sup.ok ? `verified · ${sup.checked}` : 'FAILED';
  $('#stat-sup').className = sup.ok ? 'ok' : 'bad';
  $('#stat-payable').textContent = rupees(good.getSuppliers().reduce((n, s) => n + Math.max(0, s.payable), 0));

  renderEvents(events, d);
  renderBalances(d);
  renderAgeing(d);
  renderSuppliers(good);

  for (const btn of document.querySelectorAll('[data-tab]')) {
    btn.setAttribute('aria-selected', String(btn.dataset.tab === state.tab));
  }
  for (const tab of ['events', 'balances', 'ageing', 'suppliers']) {
    $(`#tab-${tab}`).hidden = tab !== state.tab;
  }
}

function renderEvents(events, d) {
  const names = new Map(state.data.customers.map((c) => [c.id, c.name]));
  const body = $('#events-body');
  body.replaceChildren();

  for (const ev of events.slice().reverse()) {
    const cur = d.byId.get(ev.id);
    const corrected = d.correctionsOf.has(ev.id);
    const voided = cur?.voided;
    const tr = el('tr', { class: `row ${voided ? 'voided' : ''} ${corrected ? 'corrected' : ''}` },
      el('td', { class: 'num' }, ev.seq),
      el('td', {}, fmtDate(ev.at)),
      el('td', { class: 'type' }, el('span', { class: `pill ${ev.type}` }, ev.type)),
      el('td', {}, names.get(ev.data.customerId || ev.data.patch?.customerId) || '—'),
      el('td', { class: 'num' }, ev.data.amount ? rupees(ev.data.amount) : '—'),
      el('td', {}, ev.data.reason || ev.data.note || ev.data.body || (ev.data.items || []).join(', ')),
      el('td', { class: 'mono hash', title: `${ev.prev} → ${ev.hash}` }, `${ev.hash.slice(0, 10)}…`)
    );
    tr.addEventListener('click', () => openDrawer(ev.id));
    body.append(tr);
  }

  if (!events.length) body.append(el('tr', {}, el('td', { colspan: 7 }, 'No events')));
}

function renderBalances(d) {
  const body = $('#balances-body');
  body.replaceChildren();
  for (const row of d.customers) {
    const profile = state.data.customers.find((c) => c.id === row.customerId);
    body.append(el('tr', {},
      el('td', {}, profile?.name || row.customerId),
      el('td', { class: 'num' }, rupees(row.balance)),
      el('td', { class: 'num' }, rupees(row.given)),
      el('td', { class: 'num' }, rupees(row.paid)),
      el('td', { class: 'num' }, rupees(row.writtenOff)),
      el('td', { class: 'num' }, row.ageDays ? `${row.ageDays}d` : '—'),
      el('td', { class: 'mini' }, (profile?.aliases || []).slice(0, 4).join(' · '))
    ));
  }
}

const AGE_COLOURS = { d0_7: 'var(--green-500)', d8_30: 'var(--saffron-500, #D08A2C)', d31_60: '#B5654F', d60p: 'var(--red-600, #A33124)' };
const AGE_LABEL = { d0_7: '0–7 days', d8_30: '8–30 days', d31_60: '31–60 days', d60p: '60+ days' };

function renderAgeing(d) {
  const bar = $('#age-bar');
  bar.replaceChildren();
  const total = d.ageing.total || 1;
  for (const key of Object.keys(AGE_COLOURS)) {
    const amount = d.ageing[key] || 0;
    const seg = el('i', { title: `${AGE_LABEL[key]}: ${rupees(amount)}` });
    seg.style.width = `${(amount / total) * 100}%`;
    seg.style.background = AGE_COLOURS[key];
    bar.append(seg);
  }

  const table = $('#age-table');
  table.replaceChildren();
  for (const key of Object.keys(AGE_COLOURS)) {
    table.append(el('div', { class: 'stat' },
      el('span', {}, AGE_LABEL[key]),
      el('b', {}, `${rupees(d.ageing[key] || 0)} · ${Math.round(((d.ageing[key] || 0) / total) * 100)}%`)
    ));
  }
  table.append(el('div', { class: 'stat' }, el('span', {}, 'Total open'), el('b', {}, rupees(d.ageing.total))));
}

function renderSuppliers(good) {
  const trust = good.verify().suppliers;
  const rows = good.getSuppliers();
  const counts = new Map();
  for (const e of good._supplierLog()) counts.set(e.data.supplierId, (counts.get(e.data.supplierId) || 0) + 1);

  const body = $('#suppliers-body');
  body.replaceChildren();
  for (const s of rows) {
    body.append(el('tr', {},
      el('td', {}, s.name),
      el('td', { class: 'num' }, rupees(s.payable)),
      el('td', { class: 'num' }, counts.get(s.id) || 0),
      el('td', { class: trust.ok ? 'ok' : 'bad' }, trust.ok ? 'ok' : 'FAILED')
    ));
  }

  const list = $('#supplier-events-body');
  list.replaceChildren();
  const byId = new Map(state.data.suppliers.map((s) => [s.id, s.name]));
  for (const e of good._supplierLog().slice().reverse()) {
    list.append(el('tr', {},
      el('td', { class: 'num' }, e.seq),
      el('td', {}, fmtDate(e.at)),
      el('td', {}, el('span', { class: `pill ${e.type}` }, e.type)),
      el('td', {}, byId.get(e.data.supplierId) || '—'),
      el('td', { class: 'num' }, rupees(e.data.amount)),
      el('td', { class: 'mono hash', title: e.hash }, `${e.hash.slice(0, 10)}…`)
    ));
  }
}

/* ------------------------------------------------------------------ audit drawer */

function openDrawer(eventId) {
  const good = createLedger({ ...state.data, events: state.data.events, supplierEvents: state.data.supplierEvents });
  const trail = good.getAuditTrail(eventId);
  const drawer = $('#drawer');
  const names = new Map(state.data.customers.map((c) => [c.id, c.name]));
  const ev = trail.event;

  $('#drawer-title').textContent = `${ev.type} · seq ${ev.seq}`;
  $('#drawer-sub').textContent = `${fmtDate(ev.at)} · ${names.get(ev.data.customerId) || ''} · ${ev.id}`;

  const kv = $('#drawer-kv');
  kv.replaceChildren();
  const rows = [
    ['Amount', ev.data.amount ? rupees(ev.data.amount) : '—'],
    ['Reason', ev.data.reason || '—'],
    ['Note', ev.data.note || '—'],
    ['Items', (ev.data.items || []).join(', ') || '—'],
    ['Transcript', ev.data.transcript || '—'],
    ['Actor', ev.actor],
    ['Hash', ev.hash],
    ['Previous', ev.prev]
  ];
  if (ev.data.targetId) rows.splice(1, 0, ['Target', ev.data.targetId]);
  if (ev.data.patch) rows.splice(1, 0, ['Patch', JSON.stringify(ev.data.patch)]);
  for (const [k, v] of rows) {
    kv.append(el('dt', {}, k), el('dd', { class: k === 'Hash' || k === 'Previous' ? 'mono' : '' }, v));
  }

  const box = $('#drawer-trail');
  box.replaceChildren();
  if (trail.current) {
    box.append(el('p', { class: 'mini', html: `Current effect: <b>${trail.current.signed >= 0 ? '+' : ''}${rupees(trail.current.signed)}</b> for ${names.get(trail.current.customerId) || trail.current.customerId}${trail.current.voided ? ' · <b class="bad">voided</b>' : ''}` }));
  }
  for (const c of trail.corrections) {
    box.append(el('p', { class: 'mini' }, `Correction at seq ${c.seq}: ${JSON.stringify(c.data.patch)} — “${c.data.reason}”`));
  }
  for (const u of trail.undos) {
    box.append(el('p', { class: 'mini' }, `Undone at seq ${u.seq}${u.data.reason ? ` — “${u.data.reason}”` : ''}`));
  }
  box.append(el('p', { class: 'mini' }, trail.chainOk ? 'Chain verified for this event.' : 'Chain FAILED.'));

  drawer.hidden = false;
}

$('#drawer-close').addEventListener('click', () => { $('#drawer').hidden = true; });

/* ------------------------------------------------------------------ wire up */

for (const btn of document.querySelectorAll('[data-tamper]')) {
  btn.addEventListener('click', () => {
    const action = btn.dataset.tamper;
    if (action === 'reset') {
      localStorage.removeItem(STORAGE_KEY);
      adopt(freshSeed());
      flash('Seed restored');
      return;
    }
    if (action === 'reload') {
      adopt(load());
      flash('Reloaded saved ledger');
      return;
    }
    const msg = tamper[action]();
    render();
    flash(`${msg} — verify now fails`);
  });
}

for (const btn of document.querySelectorAll('[data-tab]')) {
  btn.addEventListener('click', () => { state.tab = btn.dataset.tab; render(); });
}

adopt(load());

// Keep the "reset" path honest: a reload of the page always restores the last good saved ledger.
window.__ledgerInspector = {
  get state() { return state; },
  verify: () => verifyChain(state.tampered || state.data.events)
};
