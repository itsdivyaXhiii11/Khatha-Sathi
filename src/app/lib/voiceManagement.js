// Voice-first management commands that are not money entries.
// Pure parsing only: App resolves customers, applies PIN gating for sensitive
// actions, executes the export/navigation, and speaks the outcome.

const cleanName = (value) => String(value || '').trim().replace(/[.।!?]+$/, '').trim();

/**
 * Parse a spoken management command.
 * @returns {{kind:string, customerName?:string} | null}
 * kinds: export_backup | export_csv | anonymize_customer | open_statement | open_audit | open_reports
 */
export function parseManagementVoiceCommand(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();

  if (/\bcsv\b/.test(lower) && /(export|download|nikalo|डाउनलोड|ಎಕ್ಸ್‌ಪೋರ್ಟ್|ಡೌನ್‌ಲೋಡ್)/i.test(raw)) {
    return { kind: 'export_csv' };
  }
  if (/(backup|बैकअप|ಬ್ಯಾಕಪ್)/i.test(raw) && /(export|download|nikalo|डाउनलोड|ಎಕ್ಸ್‌ಪೋರ್ಟ್|ಡೌನ್‌ಲೋಡ್|bhejo|भेजो)/i.test(raw)) {
    return { kind: 'export_backup' };
  }

  const anonymizeMatch = raw.match(/^(?:anonymize|anonymise|delete customer|remove customer|erase customer|गुमनाम करो|ग्राहक हटाओ|ಹೆಸರು ಅಳಿಸಿ|ಗ್ರಾಹಕ ಅಳಿಸಿ)\s+(.+)$/i)
    || raw.match(/^(.+?)\s+(?:ko anonymize karo|ka naam hatao|ಅಳಿಸಿ)$/i);
  if (anonymizeMatch) {
    const customerName = cleanName(anonymizeMatch[1].replace(/^(?:customer|ग्राहक|ಗ್ರಾಹಕ)\s+/i, ''));
    if (customerName) return { kind: 'anonymize_customer', customerName };
  }

  const statementMatch = raw.match(/^(.+?)\s+(?:ka|ke|ki)\s+statement\b/i)
    || raw.match(/statement\s+(?:kholo|open|दिखाओ|ತೆರೆಯಿರಿ)?.*?\bfor\s+(.+)$/i)
    || raw.match(/^(?:open|show|दिखाओ|ತೆರೆಯಿರಿ)\s+(?:statement\s+)?(?:of\s+)?(.+)$/i);
  if (statementMatch && /statement|विवरण|ವಿವರಣೆ/i.test(raw)) {
    const customerName = cleanName(statementMatch[1]);
    if (customerName && !/^(statement|विवरण|ವಿವರಣೆ)$/i.test(customerName)) {
      return { kind: 'open_statement', customerName };
    }
  }

  if (/(audit|ऑडिट|ಆಡಿಟ್)/i.test(raw)) return { kind: 'open_audit' };
  if (/\breports?\b|रिपोर्ट|ವರದಿ/i.test(raw) && /(open|show|खोलो|दिखाओ|ತೆರೆಯಿರಿ|ತೋರಿಸಿ)/i.test(raw)) {
    return { kind: 'open_reports' };
  }
  return null;
}

export const SENSITIVE_VOICE_MANAGEMENT = Object.freeze(['export_backup', 'export_csv', 'anonymize_customer']);
