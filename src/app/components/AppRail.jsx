import React from 'react';
import { t } from '../lib/i18n.js';
import { routeHref } from '../lib/router.js';
import { feedback } from '../lib/feedback.js';
import { SECTIONS } from '../lib/navSections.js';

/** Desktop left rail: every section of the app, always visible. */
export default function AppRail({ active, lang }) {
  return (
    <aside className="app-rail" aria-label={t(lang, 'app.name')}>
      <div className="app-rail__brand">
        <span className="app-rail__dot" aria-hidden="true" />
        <strong>{t(lang, 'app.name')}</strong>
      </div>
      <nav className="app-rail__nav">
        {SECTIONS.map((section) => {
          const Icon = section.icon;
          const isActive = active === section.id
            || (section.id === 'settings' && active === 'settings')
            || (section.preview && active === 'preview');
          return (
            <a
              key={section.id}
              href={routeHref(section.path)}
              className={`rail-item${isActive ? ' is-active' : ''}`}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => feedback.tap()}
            >
              <Icon size={20} strokeWidth={isActive ? 2.5 : 2} aria-hidden="true" />
              <span>{t(lang, section.label)}</span>
              {section.preview ? <span className="preview-badge preview-badge--sm">{t(lang, 'preview.badgeShort')}</span> : null}
            </a>
          );
        })}
      </nav>
    </aside>
  );
}
