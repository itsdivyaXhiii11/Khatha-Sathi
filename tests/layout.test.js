// Layout guards: desktop rail + Chotu dock, mobile More sheet, preview routes,
// and preview dummy data staying out of the real ledger.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

test('layout: rail, dock and More sheet are mounted app-wide', () => {
  const app = read('src/app/App.jsx');
  assert.match(app, /<AppRail /);
  assert.match(app, /<ChotuDock/);
  assert.match(app, /<MoreSheet /);
  assert.match(app, /onMore=\{\(\) => setMoreOpen\(true\)\}/);
  assert.ok(existsSync(new URL('../src/app/components/ChotuDock.jsx', import.meta.url)));
  assert.ok(existsSync(new URL('../src/app/components/MoreSheet.jsx', import.meta.url)));
});

test('layout: desktop grid breakpoints exist (rail + dock, no bottom bar)', () => {
  const css = read('src/app/styles.css');
  assert.match(css, /@media \(min-width: 1024px\)/);
  assert.match(css, /\.app-rail \{[^}]*display: flex/s);
  assert.match(css, /\.bottom-nav \{ display: none; \}/);
});

test('preview: routes exist and dummy data never enters the ledger', () => {
  assert.match(read('src/app/lib/router.js'), /parts\[0\] === 'preview'/);
  const app = read('src/app/App.jsx');
  for (const screen of ['TaxPreview', 'StockPreview', 'SignInPreview']) {
    assert.ok(app.includes(screen), `missing ${screen} render`);
  }
  assert.ok(existsSync(new URL('../src/app/lib/previewData.js', import.meta.url)));
  const previews = read('src/app/screens/Previews.jsx');
  assert.match(previews, /preview\.badge/);
  assert.match(previews, /from '\.\.\/lib\/previewData\.js'/);
  // Isolation: real ledger/store code must not import preview data.
  assert.doesNotMatch(read('src/app/store.jsx'), /previewData/);
  assert.doesNotMatch(read('src/ledger/api.js'), /previewData/);
});

test('takeover: Hey Chotu opens the full-screen takeover on every screen, single recogniser', () => {
  const takeover = read('src/app/components/ChotuTakeover.jsx');
  assert.match(takeover, /khatha:chotu-wake/);
  assert.match(takeover, /khatha:chotu-takeover-closed/);
  assert.match(takeover, /publishVoiceActive\(true\)/);
  // Wake works on the Chotu screen too (no route exclusion) and never navigates.
  const wake = read('src/app/components/ChotuWake.jsx');
  assert.doesNotMatch(wake, /route\.name !== 'chotu'/);
  assert.doesNotMatch(wake, /navigate\(/);
  assert.match(wake, /khatha:chotu-listening/);
  // Edge blink is capped and reduced-motion gets a steady glow instead.
  const css = read('src/app/styles.css');
  assert.match(css, /chotu-edge-blink 300ms ease-in-out 2/);
  assert.match(css, /prefers-reduced-motion[^{]*\{[^}]*chotu-takeover__edges/s);
});

test('settings: LLM relay URL default is empty (offline parser only)', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/app/lib/settings.js');
  assert.equal(DEFAULT_SETTINGS.llmRelayUrl, '');
});
