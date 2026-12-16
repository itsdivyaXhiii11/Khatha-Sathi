import React from 'react';
import { ChevronRight } from 'lucide-react';
import Sheet from './Sheet.jsx';
import { t } from '../lib/i18n.js';
import { navigate } from '../lib/router.js';
import { feedback } from '../lib/feedback.js';
import { SECTIONS, MORE_SECTION_IDS } from '../lib/navSections.js';

/** Mobile "More": every section not already in the bottom bar. */
export default function MoreSheet({ lang, active, onClose }) {
  const items = SECTIONS.filter((s) => MORE_SECTION_IDS.includes(s.id));
  return (
    <Sheet onClose={onClose} labelledBy="more-title" className="more-sheet">
      <div className="sheet__head">
        <h2 id="more-title">{t(lang, 'nav.more')}</h2>
      </div>
      <nav className="more-list" aria-label={t(lang, 'nav.more')}>
        {items.map((section) => {
          const Icon = section.icon;
          const isActive = active === section.id || (section.preview && active === 'preview');
          return (
            <button
              key={section.id}
              type="button"
              className={`more-row${isActive ? ' is-active' : ''}`}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => { feedback.tap(); onClose?.(); navigate(section.path); }}
            >
              <Icon size={21} strokeWidth={isActive ? 2.5 : 2} aria-hidden="true" />
              <span>{t(lang, section.label)}</span>
              {section.preview ? <span className="preview-badge preview-badge--sm">{t(lang, 'preview.badgeShort')}</span> : null}
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          );
        })}
      </nav>
    </Sheet>
  );
}
