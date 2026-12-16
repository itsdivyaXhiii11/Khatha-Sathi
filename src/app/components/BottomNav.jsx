import React from 'react';
import { Home, Users, BarChart3, Mic, LayoutGrid } from 'lucide-react';
import { t } from '../lib/i18n.js';
import { routeHref } from '../lib/router.js';
import { feedback } from '../lib/feedback.js';

const BEFORE = [
  { key: 'home', path: '/', icon: Home, label: 'nav.home' },
  { key: 'customers', path: '/customers', icon: Users, label: 'nav.customers' }
];
const AFTER = [
  { key: 'reports', path: '/reports', icon: BarChart3, label: 'nav.reports' }
];

function NavItem({ item, active, lang }) {
  const Icon = item.icon;
  return (
    <a
      className={`nav-item${active ? ' is-active' : ''}`}
      href={routeHref(item.path)}
      aria-current={active ? 'page' : undefined}
      onClick={() => feedback.tap()}
    >
      <Icon size={23} strokeWidth={active ? 2.5 : 2} aria-hidden="true" />
      <span>{t(lang, item.label)}</span>
    </a>
  );
}

/** Mobile bar: Home · Customers · big Mic · Reports · More (every other section). */
export default function BottomNav({ active, lang, onMic, onMore, moreActive = false }) {
  return (
    <nav className="bottom-nav" aria-label={t(lang, 'app.name')}>
      <div className="bottom-nav__side">
        {BEFORE.map((item) => (
          <NavItem key={item.key} item={item} active={active === item.key} lang={lang} />
        ))}
      </div>
      <button
        type="button"
        className="nav-mic"
        onClick={() => { feedback.mic(); onMic(); }}
        aria-label={t(lang, 'nav.mic')}
      >
        <span className="nav-mic__ring" aria-hidden="true" />
        <Mic size={29} strokeWidth={2.4} aria-hidden="true" />
      </button>
      <div className="bottom-nav__side">
        {AFTER.map((item) => (
          <NavItem key={item.key} item={item} active={active === item.key} lang={lang} />
        ))}
        <button
          type="button"
          className={`nav-item nav-item--more${moreActive ? ' is-active' : ''}`}
          onClick={() => { feedback.tap(); onMore?.(); }}
          aria-haspopup="dialog"
          aria-expanded={moreActive}
        >
          <LayoutGrid size={23} strokeWidth={moreActive ? 2.5 : 2} aria-hidden="true" />
          <span>{t(lang, 'nav.more')}</span>
        </button>
      </div>
    </nav>
  );
}
