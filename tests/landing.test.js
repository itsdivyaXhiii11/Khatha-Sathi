// The public Chotu.ai landing page must stay wired into the build and keep
// featuring every built app screen (each card deep-links into the app).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

test('landing: entry is registered in the Vite build', () => {
  assert.ok(existsSync(new URL('../landing.html', import.meta.url)));
  assert.match(read('vite.config.js'), /landing:\s*'landing\.html'/);
  assert.match(read('landing.html'), /src\/landing\/main\.jsx/);
  assert.match(read('landing.html'), /theme-color" content="#002970"/);
});

test('landing: assets ship in public/', () => {
  assert.ok(existsSync(new URL('../public/chotu-logo.png', import.meta.url)));
  assert.ok(existsSync(new URL('../public/chotu-hero.mp4', import.meta.url)));
});

test('landing: supplied front-end replaced in — Setup flow + functional Chotu orb on the page', () => {
  // Their Setup flow ships verbatim and is reachable at #/setup.
  assert.ok(existsSync(new URL('../src/landing/Setup.jsx', import.meta.url)));
  assert.match(read('src/landing/main.jsx'), /#\/setup/);
  // Chotu lives on the landing page itself: floating orb, wake phrase, chat to the local service.
  const orb = read('src/landing/ChotuLandingOrb.jsx');
  assert.match(orb, /createWakePhraseListener/);
  assert.match(orb, /127\.0\.0\.1:8790/);
  assert.match(orb, /chotu-orb/);
  assert.match(read('src/landing/Landing.jsx'), /<ChotuLandingOrb \/>/);
});

test('app theme: tokens carry the Paytm palette and self-hosted fonts', () => {
  const tokens = read('design/tokens.css');
  assert.match(tokens, /--green-700:\s+#0072BC/i);   // Paytm blue primary
  assert.match(tokens, /--surface-ink:\s+#002970/i); // Paytm navy hero
  assert.match(tokens, /--saffron-500:\s+#00BAF2/i); // Paytm cyan (Chotu/mic/wake)
  assert.match(tokens, /--red-600:\s+#C62828/i);     // risk red
  assert.match(tokens, /--tulsi:\s+#0072BC/i);       // Paytm blue payments
  assert.match(tokens, /--font-display:.*Baloo 2/);
  assert.match(tokens, /--font-sans:.*Mukta/);
  // Offline-safe: fonts come from @fontsource, never a webfont CDN.
  assert.doesNotMatch(read('index.html'), /fonts\.googleapis\.com/);
  assert.doesNotMatch(read('src/landing/landing.css'), /fonts\.googleapis\.com/);
  assert.match(read('src/app/main.jsx'), /@fontsource\/baloo-2/);
  assert.match(read('src/app/styles.css'), /Paytm theme/);
});

test('landing: every built screen is featured with a deep link into the app', () => {
  const jsx = read('src/landing/Landing.jsx');
  for (const route of ['/ask', '/customers', '/audit', '/reports', '/bahi', '/khata', '/disputes', '/settings']) {
    assert.ok(jsx.includes(`"${route}"`) || jsx.includes(`'${route}'`), `missing featured route ${route}`);
  }
  for (const asset of ['/chotu-logo.png', '/chotu-hero.mp4', './index.html']) {
    assert.ok(jsx.includes(asset), `missing ${asset}`);
  }
  for (const feature of ['Voice Khata', 'Bahi Import', 'Supplier Khata', 'Audit Trail', 'Collections Promises']) {
    assert.ok(jsx.includes(feature), `missing featured feature: ${feature}`);
  }
});
