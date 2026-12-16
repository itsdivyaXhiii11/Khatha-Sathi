// Shop preferences. Kept in localStorage separately from the ledger so the hash chain
// never has to know about UI state.

import { sha256 } from '../../ledger/sha256.js';

export const SETTINGS_KEY = 'ks-settings-v1';

export const DEFAULT_SETTINGS = Object.freeze({
  version: 1,
  language: 'hi',
  shopName: '',
  pinHash: null,
  onboarded: false,
  tutorialDone: false,
  micGranted: false,
  largeText: false,
  pilotStartedAt: null,
  paperCounts: {},
  hotWords: [],
  // Backend mirror sync (optional): PWA stays source of truth, server mirrors.
  syncUrl: '',        // e.g. http://localhost:8000 — empty = local-only
  syncShopId: '',     // blank = this ledger's shop id
  autoSync: false,    // sync on launch / when back online
  lastSyncAt: 0,      // epoch ms of last successful sync
  // Phase 13 — Learn Your Shop: [{ heard, meant, kind, targetId }] transcript fixes,
  // applied before parsing. Shop preferences, like hotWords.
  learnedCorrections: [],
  consentLog: [],
  // Phase 9 — trust layer
  receiptsEnabled: false,          // owner opt-in to receipts after a credit
  receiptChannel: 'whatsapp',       // 'whatsapp' | 'sms'
  receiptOptOut: [],                // customerIds that opted out of receipts
  receiptRelayEndpoint: '',         // relay base URL for real delivery ('' = queued only)
  whatsappAutoSendEnabled: false,   // Phase 4: automated provider queue (off by default)
  stopSuppressedCustomerIds: [],    // customers who replied STOP (hard suppression)
  staffMode: false,                // staff entries tagged with staffName
  staffName: '',                    // who the shop records as "added by"
  approvalThreshold: 500,           // entries above this need owner approval when staff mode is on
  speakers: [],                     // [{ id, name, phrase, enrolledAt }] best-effort enrollment
  // Phase 11 — offline-first and data safety
  lastBackupAt: 0,                  // last successful JSON/encrypted JSON export
  backupReminderDismissedAt: 0,     // snoozes the weekly reminder for seven days
  // Phase 12 — optional local Chotu companion (never a cloud endpoint by default)
  chotuEnabled: true,               // local assistant on by default; turn off in Settings
  chotuEndpoint: 'http://127.0.0.1:8790',
  chotuWakeEnabled: true,           // “Hey Chotu” wakes the orb on any page; off in Settings
  chotuWakeMode: 'browser',         // 'browser' (Web Speech) | 'local' (offline model on the Chotu service)
  chotuVoiceLock: false,            // verify the owner’s voice before commands
  // Reminder calls & notifications (voice-call style due reminders)
  reminderCallsEnabled: true,       // speak a due-reminder call in the app
  reminderNotifications: false,     // browser notifications need a permission tap in Settings
  llmRelayUrl: ''                   // optional own LLM relay; empty = deterministic parser only
});

const isBrowser = typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';

export function loadSettings(storage = isBrowser ? window.localStorage : null) {
  try {
    const raw = storage?.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_SETTINGS, ...parsed, version: 1 };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings, storage = isBrowser ? window.localStorage : null) {
  try {
    storage?.setItem(SETTINGS_KEY, JSON.stringify({ ...DEFAULT_SETTINGS, ...settings, version: 1 }));
    return true;
  } catch {
    return false;
  }
}

/** A short PIN is hashed, never stored. The salt makes the stored value specific to this app. */
export function hashPin(pin) {
  return sha256(`khatha-sathi:pin:${String(pin ?? '')}`);
}

export function isPinSet(settings) {
  return typeof settings?.pinHash === 'string' && settings.pinHash.length === 64;
}

export function verifyPin(pin, settings) {
  if (!isPinSet(settings)) return true;
  return hashPin(pin) === settings.pinHash;
}

export function resetSettings(storage = isBrowser ? window.localStorage : null) {
  try {
    storage?.removeItem(SETTINGS_KEY);
    return true;
  } catch {
    return false;
  }
}

/** Setting a PIN is what enables the launch lock; without one the app opens directly. */
export function shouldLockOnLaunch(settings, { demo = false } = {}) {
  return !demo && isPinSet(settings);
}
