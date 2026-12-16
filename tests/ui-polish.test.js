// UI polish guards: tap targets >=44px, press feedback on tappable rows/cards,
// active-nav pill, screen entrance. CSS-string style, matching layout.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/app/styles.css', import.meta.url), 'utf8');
const chotuCss = readFileSync(new URL('../src/app/styles/chotu.css', import.meta.url), 'utf8');

test('ui-polish: small controls keep a 44px touch target', () => {
  assert.match(css, /\.btn--sm \{\s*min-height: 44px;/s);
  assert.match(css, /\.text-btn \{[^}]*min-height: 44px;/s);
  // Header language toggle: 38px item + 3px padding = 44px row, flush with icon-btns.
  assert.match(css, /\.lang-toggle__item \{\s*min-width: 38px;\s*height: 38px;/s);
  // Visually-32px icon buttons expand their hit area instead of their box.
  assert.match(css, /\.icon-btn--sm::after \{ content: ""; position: absolute; inset: -6px; \}/);
  assert.match(css, /\.overdue-card__link \{[^}]*width: 44px;\s*height: 44px;/s);
  assert.match(css, /\.entry-row__undo \{\s*width: 44px;\s*height: 44px;/s);
});

test('ui-polish: tappable rows and cards give press feedback', () => {
  assert.match(css, /\.customer-row:active \{ background: var\(--surface-sunk\); \}/);
  assert.match(css, /@media \(hover: hover\) \{\s*\.customer-row:hover \{ background: var\(--surface-sunk\); \}/s);
  assert.match(css, /\.hero-mic:active \{ transform: scale\(0\.99\);/);
  assert.match(css, /\.entry-row__undo:active \{ transform: scale\(0\.94\); \}/);
  assert.match(css, /\.dispute-banner__link:active \{ transform: scale\(0\.99\); \}/);
  assert.match(chotuCss, /\.chotu-home-card:active \{ transform: scale\(0\.99\);/);
});

test('ui-polish: active nav is a pill, screens animate in, selection is on-brand', () => {
  assert.match(css, /\.nav-item\.is-active \{ color: var\(--green-700\); background: var\(--surface-sunk\); \}/);
  assert.match(css, /\.screen \{[^}]*animation: screen-in var\(--dur-base\) var\(--ease\);/s);
  assert.match(css, /@keyframes screen-in \{/);
  assert.match(css, /::selection \{ background: var\(--green-200\);/);
});
