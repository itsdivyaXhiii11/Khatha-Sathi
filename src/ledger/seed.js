// Deterministic demo data: 30 customers, 300 events, 8 suppliers.
// Fixed clock and fixed PRNG so tests, screenshots and the inspector all see the same ledger.
//
//   node -e "import('./src/ledger/seed.js').then(m=>console.log(m.buildSeed().events.length))"

import { createLedger, DEFAULT_SHOP } from './api.js';

export const DEMO_NOW = Date.UTC(2026, 11, 12, 4, 30, 0); // 12 Dec 2026, 10:00 IST
const DAY = 86_400_000;

/** Small deterministic PRNG (mulberry32). Same seed → same ledger, forever. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CUSTOMERS = [
  ['Ramesh', ['ramesh', 'rammesh', 'रमेश', 'ರಮೇಶ್'], '98450 11221'],
  ['Lakshmi', ['lakshmi', 'laxmi', 'लक्ष्मी', 'ಲಕ್ಷ್ಮಿ'], '98450 11222'],
  ['Ganesh', ['ganesh', 'ganesha', 'गणेश', 'ಗಣೇಶ'], '98450 11223'],
  ['Meena', ['meena', 'mina', 'मीना', 'ಮೀನಾ'], '98450 11224'],
  ['Shanti', ['shanti', 'shanthi', 'शांति', 'ಶಾಂತಿ'], '98450 11225'],
  ['Shanta', ['shanta', 'shantha'], '98450 11226'],
  ['Priya', ['priya', 'priya s', 'प्रिया', 'ಪ್ರಿಯಾ'], '98450 11227'],
  ['Suresh', ['suresh', 'suresha', 'सुरेश', 'ಸುರೇಶ'], '98450 11228'],
  ['Anil', ['anil', 'aneel', 'अनिल', 'ಅನಿಲ'], '98450 11229'],
  ['Rakesh', ['rakesh', 'rakash', 'राकेश', 'ರಾಕೇಶ್'], '98450 11230'],
  ['Sunita', ['sunita', 'suneeta', 'सुनीता'], '98450 11231'],
  ['Imran', ['imran', 'imraan', 'इमरान'], '98450 11232'],
  ['Fatima', ['fatima', 'fathima'], '98450 11233'],
  ['Joseph', ['joseph', 'josy'], '98450 11234'],
  ['Mary', ['mary', 'meri'], '98450 11235'],
  ['Venkatesh', ['venkatesh', 'venkatesha', 'वेंकटेश'], '98450 11236'],
  ['Nagaraj', ['nagaraj', 'nagaraja'], '98450 11237'],
  ['Kavita', ['kavita', 'kaveeta', 'कविता'], '98450 11238'],
  ['Deepa', ['deepa', 'dipa'], '98450 11239'],
  ['Mohan', ['mohan', 'mohana', 'मोहन'], '98450 11240'],
  ['Rekha', ['rekha', 'रेखा'], '98450 11241'],
  ['Suresh Kumar', ['suresh kumar', 'suresh kumaar'], '98450 11242'],
  ['Anitha', ['anitha', 'anita', 'अनीता'], '98450 11243'],
  ['Basavaraj', ['basavaraj', 'basavaraja'], '98450 11244'],
  ['Chandru', ['chandru', 'chandra'], '98450 11245'],
  ['Divya', ['divya', 'divya s', 'दिव्या'], '98450 11246'],
  ['Eshwar', ['eshwar', 'ishwar'], '98450 11247'],
  ['Farhan', ['farhan', 'farhaan'], '98450 11248'],
  ['Geetha', ['geetha', 'gita', 'गीता'], '98450 11249'],
  ['Harish', ['harish', 'hariesh'], '98450 11250']
];

const SUPPLIERS = [
  ['Nandini Dairy', 'nandini'],
  ['More Retail Distribution', 'more'],
  ['Sri Balaji Wholesale', 'balaji'],
  ['KMF Milk Route', 'kmf'],
  ['Patanjali Distributor', 'patanjali'],
  ['Aashirvaad Atta Depot', 'aashirvaad'],
  ['FMCG Hub Bengaluru', 'fmcg'],
  ['Local Vegetable Mandi', 'mandi']
];

const AMOUNTS = [40, 50, 60, 80, 100, 120, 150, 180, 200, 250, 300, 340, 400, 450, 500, 600, 750, 900, 1200, 1500, 2000, 2500];
const NOTES = ['Atta, tel, chini', 'Doodh, biscuit', 'Monthly rashan', 'Sabzi', 'Soap, powder', 'Rice 5 kg', 'Puja saman', 'Snacks', 'Dal, masala', 'Eggs'];
const WRITEOFF_REASONS = ['Customer ne shop badal li, chhota amount', 'Pilot: purana hisab clear', 'Owner ne maaf kiya (family friend)'];

const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

export const DEMO_CUSTOMERS = CUSTOMERS.map(([name, aliases, phone], i) => ({
  id: `c_${slug(name)}`,
  name,
  aliases: [...new Set([name.toLowerCase(), ...aliases])],
  phone,
  createdAt: DEMO_NOW - (120 - i) * DAY
}));

export const DEMO_SUPPLIERS = SUPPLIERS.map(([name, short]) => ({
  id: `s_${short}`,
  name,
  aliases: [name.toLowerCase(), short],
  phone: null
}));

/**
 * Build the demo ledger. Exactly 300 shop events; supplier events are separate (and also chained).
 * Distribution (approximate by design, exact in count):
 *   credits 190 · payments 80 · corrections 6 · undos 4 · writeoffs 3 · promises 9 · messages 8
 */
export function buildSeed(options = {}) {
  const shop = { ...DEFAULT_SHOP, ...(options.shop || {}) };
  const customers = options.customers || DEMO_CUSTOMERS;
  const suppliers = options.suppliers || DEMO_SUPPLIERS;
  const notes = options.notes || NOTES;
  const amounts = options.amounts || AMOUNTS;
  const writeoffReasons = options.writeoffReasons || WRITEOFF_REASONS;
  const rand = rng(options.seed ?? 20261212);
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const ledger = createLedger({
    shop: { ...shop, createdAt: DEMO_NOW - 120 * DAY },
    customers,
    suppliers
  });

  const plan = [
    ...Array(190).fill('credit'),
    ...Array(80).fill('payment'),
    ...Array(6).fill('correction'),
    ...Array(4).fill('undo'),
    ...Array(3).fill('writeoff'),
    ...Array(9).fill('promise'),
    ...Array(8).fill('message')
  ];
  // deterministic shuffle
  for (let i = plan.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [plan[i], plan[j]] = [plan[j], plan[i]];
  }

  const balance = new Map(customers.map((c) => [c.id, 0]));
  const credits = [];       // open-to-correction credit events
  const corrected = new Set();
  const start = DEMO_NOW - 100 * DAY;
  const step = (100 * DAY) / 300;
  let at = start;

  for (let i = 0; i < plan.length; i++) {
    at += Math.floor(step * (0.6 + rand() * 0.8));
    const when = Math.min(at, DEMO_NOW - 60_000);
    let type = plan[i];
    let emitted = false;

    const funded = customers.filter((c) => balance.get(c.id) > 0);
    if ((type === 'payment' || type === 'writeoff') && funded.length === 0) type = 'credit';

    const customer = funded.length && (type === 'payment' || type === 'writeoff')
      ? pick(funded)
      : pick(customers);

    const emitCredit = (who) => {
      const amount = pick(amounts);
      const note = pick(notes);
      const ev = ledger.append('credit', {
        customerId: who.id,
        amount,
        note,
        items: note.split(/[,+]/).map((s) => s.trim()).filter(Boolean).slice(0, 2),
        source: rand() < 0.75 ? 'voice' : 'typed',
        transcript: rand() < 0.3 ? `${who.name} ka ${amount} udhaar` : undefined
      }, { at: when });
      balance.set(who.id, balance.get(who.id) + amount);
      credits.push({ id: ev.id, customerId: who.id, amount, seq: ev.seq });
    };

    switch (type) {
      case 'credit':
        emitCredit(customer);
        emitted = true;
        break;

      case 'payment': {
        const owed = balance.get(customer.id);
        const full = rand() < 0.35;
        const amount = full ? owed : Math.max(10, Math.round((owed * (0.2 + rand() * 0.6)) / 10) * 10);
        ledger.append('payment', {
          customerId: customer.id,
          amount: Math.min(amount, owed),
          note: rand() < 0.5 ? 'Cash' : 'UPI',
          source: rand() < 0.5 ? 'voice' : 'typed'
        }, { at: when });
        balance.set(customer.id, owed - Math.min(amount, owed));
        emitted = true;
        break;
      }

      case 'writeoff': {
        const owed = balance.get(customer.id);
        const amount = Math.min(owed, pick([50, 100, 200, 300]));
        ledger.append('writeoff', { customerId: customer.id, amount, reason: pick(writeoffReasons) }, { at: when });
        balance.set(customer.id, owed - amount);
        emitted = true;
        break;
      }

      case 'correction': {
        const open = credits.filter((c) => !corrected.has(c.id));
        if (!open.length) break;
        const target = pick(open);
        const delta = pick([-50, -20, 20, 50, 100]);
        const next = Math.max(10, target.amount + delta);
        ledger.append('correction', {
          targetId: target.id,
          patch: { amount: next },
          reason: pick(['Amount galat suna tha', 'Customer ne bataya ₹50 kam tha', 'Voice ne galat number liya'])
        }, { at: when });
        balance.set(target.customerId, balance.get(target.customerId) + (next - target.amount));
        target.amount = next;
        corrected.add(target.id);
        emitted = true;
        break;
      }

      case 'undo': {
        const target = credits.find((c) => !corrected.has(c.id));
        if (!target) break;
        ledger.append('undo', { targetId: target.id, reason: 'Duplicate entry (bol ke do baar likha gaya)' }, { at: when });
        balance.set(target.customerId, balance.get(target.customerId) - target.amount);
        corrected.add(target.id);
        emitted = true;
        break;
      }

      case 'promise': {
        const owed = Math.max(50, balance.get(customer.id) || 100);
        ledger.append('promise', {
          customerId: customer.id,
          amount: Math.min(owed, pick([100, 200, 300, 500])),
          dueAt: when + (3 + Math.floor(rand() * 10)) * DAY
        }, { at: when });
        emitted = true;
        break;
      }

      case 'message': {
        const owed = Math.max(50, balance.get(customer.id) || 100);
        ledger.append('message', {
          customerId: customer.id,
          channel: rand() < 0.8 ? 'whatsapp' : 'sms',
          body: `Namaskara, ₹${owed} baaki hai. — ${shop.name || DEFAULT_SHOP.name}`,
          status: rand() < 0.9 ? 'sent' : 'failed'
        }, { at: when });
        emitted = true;
        break;
      }

      default:
        break;
    }

    // Correction/undo skipped for lack of a valid target: keep the event count exact.
    if (!emitted) emitCredit(pick(customers));
  }

  // Supplier book: 22 events across 8 suppliers over the same window.
  let sat = start + 2 * DAY;
  for (let i = 0; i < 22; i++) {
    sat += Math.floor(step * 2 * (0.5 + rand()));
    const supplier = pick(suppliers);
    const when = Math.min(sat, DEMO_NOW - 60_000);
    if (i % 3 === 2) {
      ledger.appendSupplier('payment', { supplierId: supplier.id, amount: pick([1000, 2000, 3000, 5000]), note: 'Bank transfer' }, { at: when });
    } else {
      ledger.appendSupplier('purchase', { supplierId: supplier.id, amount: pick([500, 800, 1200, 2000, 3500, 5000]), note: 'Stock' }, { at: when });
    }
  }

  return ledger.exportJSON();
}

export default buildSeed;
