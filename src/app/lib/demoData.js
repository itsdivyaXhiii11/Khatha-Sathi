// Phase 14.3 — demo-only tweaks on top of the seed: a Momo Corner shop, two Rameshes and a sure overdue account.
import { createLedger } from '../../ledger/api.js';
import { buildSeed, DEMO_NOW } from '../../ledger/seed.js';

export const DEMO_SHOP_NAME = 'Momo Corner';
export const DEMO_PIN = '1234';

const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

const MOMO_CUSTOMERS = [
  ['Ramesh', ['ramesh', 'rammesh', 'रमेश', 'ರಮೇಶ್'], '98450 11221'],
  ['Priya', ['priya', 'priya s', 'प्रिया', 'ಪ್ರಿಯಾ'], '98450 11227'],
  ['Anil', ['anil', 'aneel', 'अनिल', 'ಅನಿಲ'], '98450 11229'],
  ['Suresh', ['suresh', 'suresha', 'सुरेश', 'ಸುರೇಶ'], '98450 11228'],
  ['Meena', ['meena', 'mina', 'मीना', 'ಮೀನಾ'], '98450 11224'],
  ['Ganesh', ['ganesh', 'ganesha', 'गणेश', 'ಗಣೇಶ'], '98450 11223'],
  ['Lakshmi', ['lakshmi', 'laxmi', 'लक्ष्मी', 'ಲಕ್ಷ್ಮಿ'], '98450 11222'],
  ['Kavita', ['kavita', 'kaveeta', 'कविता'], '98450 11238'],
  ['Imran', ['imran', 'imraan', 'इमरान'], '98450 11232'],
  ['Fatima', ['fatima', 'fathima'], '98450 11233'],
  ['Joseph', ['joseph', 'josy'], '98450 11234'],
  ['Deepa', ['deepa', 'dipa'], '98450 11239'],
  ['Mohan', ['mohan', 'mohana', 'मोहन'], '98450 11240'],
  ['Rekha', ['rekha', 'रेखा'], '98450 11241'],
  ['Harish', ['harish', 'hariesh'], '98450 11250'],
  ['Divya', ['divya', 'divya s', 'दिव्या'], '98450 11246'],
  ['Farhan', ['farhan', 'farhaan'], '98450 11248'],
  ['Geetha', ['geetha', 'gita', 'गीता'], '98450 11249'],
  ['Nagaraj', ['nagaraj', 'nagaraja'], '98450 11237'],
  ['Anitha', ['anitha', 'anita', 'अनीता'], '98450 11243'],
  ['Basavaraj', ['basavaraj', 'basavaraja'], '98450 11244'],
  ['Chandru', ['chandru', 'chandra'], '98450 11245'],
  ['Sunita', ['sunita', 'suneeta', 'सुनीता'], '98450 11231'],
  ['Venkatesh', ['venkatesh', 'venkatesha', 'वेंकटेश'], '98450 11236']
].map(([name, aliases, phone], i) => ({
  id: `c_${slug(name)}`,
  name,
  aliases: [...new Set([name.toLowerCase(), ...aliases])],
  phone,
  createdAt: DEMO_NOW - (120 - i) * 86_400_000
}));

const MOMO_SUPPLIERS = [
  ['Momo Wrapper Supply', 'wrapper'],
  ['Chicken & Paneer Wholesale', 'chicken'],
  ['Sabzi Mandi', 'mandi'],
  ['Cold Drink Distributor', 'colddrink'],
  ['Packaging Hub', 'packaging'],
  ['Sauce & Mayo Distributor', 'sauce'],
  ['Gas Agency', 'gas'],
  ['Onion & Ginger Wholesale', 'onion']
].map(([name, short]) => ({
  id: `s_${short}`,
  name,
  aliases: [name.toLowerCase(), short],
  phone: null
}));

const MOMO_NOTES = [
  'Chicken momo x2', 'Veg momo x1', 'Paneer momo x1', 'Egg momo x2', 'Chowmein',
  'Fried rice', 'Cold drink', 'Kurkure momo', 'Tandoori momo', 'Momo + Coke combo',
  'Thukpa', 'Spring roll', 'Chicken momo + Pepsi', 'Veg momo + Water bottle'
];

const MOMO_AMOUNTS = [40, 50, 60, 70, 80, 90, 100, 120, 150, 180, 200, 240, 250, 300, 350, 400, 450, 500, 600, 750, 800, 1000];

export function buildDemoLedger() {
  const seed = buildSeed({
    shop: { name: DEMO_SHOP_NAME },
    customers: MOMO_CUSTOMERS,
    suppliers: MOMO_SUPPLIERS,
    notes: MOMO_NOTES,
    amounts: MOMO_AMOUNTS
  });
  const customers = seed.customers.map((c) => (c.id === 'c_ramesh' ? { ...c, name: 'Ramesh Kumar' } : c));
  const ledger = createLedger({
    shop: { ...seed.shop, name: DEMO_SHOP_NAME },
    customers,
    suppliers: seed.suppliers,
    events: seed.events,
    extras: seed.extras || {},
    supplierEvents: seed.supplierEvents
  });
  const { customer } = ledger.addCustomer({ name: 'Ramesh Gowda', aliases: ['ramesh gowda'], phone: '98450 11299' });
  // Added afterwards: addCustomer would treat a shared alias as the same person.
  ledger.updateCustomer(customer.id, { aliases: ['ramesh gowda', 'ramesh'] });
  ledger.append('credit', { customerId: customer.id, amount: 1200, note: 'Monthly momo party order' }, { at: DEMO_NOW - 45 * 86_400_000 });
  return ledger;
}
