import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from './store.jsx';
import { useRoute, navigate } from './lib/router.js';
import { t } from './lib/i18n.js';
import { buildDraft, findCustomerByName, draftFromConfirmPayload } from './lib/draft.js';
import { feedback } from './lib/feedback.js';
import { rupees } from './lib/format.js';
import {
  createRecognizer, speechRecognitionSupport, stopSpeaking, speakText
} from './lib/speech.js';
import {
  gateFor, clarifyFor, isCancelPhrase, isYesPhrase, isNoPhrase, readbackFor
} from './lib/voice/gate.js';
import {
  findUndoTarget, findCorrectionTarget, buildCorrectionPatch, liveTargets
} from './lib/voice/targets.js';
import { parseEntry } from '../nlu/parse.js';
import Onboarding from './screens/Onboarding.jsx';
import Home from './screens/Home.jsx';
import Customers from './screens/Customers.jsx';
import Ask from './screens/Ask.jsx';
import Reports from './screens/Reports.jsx';
import AuditTrail from './screens/AuditTrail.jsx';
import DisputesInbox from './screens/DisputesInbox.jsx';
import Notifications from './screens/Notifications.jsx';
import SettingsScreen from './screens/Settings.jsx';
import Chotu from './screens/Chotu.jsx';
import ChotuWake from './components/ChotuWake.jsx';
import ChotuOrb from './components/ChotuOrb.jsx';
import ChotuTakeover from './components/ChotuTakeover.jsx';
import ReminderCall from './components/ReminderCall.jsx';
import AppRail from './components/AppRail.jsx';
import ChotuDock from './components/ChotuDock.jsx';
import MoreSheet from './components/MoreSheet.jsx';
import { TaxPreview, StockPreview, SignInPreview } from './screens/Previews.jsx';
import {
  dueReminders, manualReminder, reminderKey, isSnoozed, saveSnooze, snoozeUntil, showReminderNotification
} from './lib/reminders.js';
import LockScreen from './screens/LockScreen.jsx';
import VoiceOverlay from './components/VoiceOverlay.jsx';
import { logMetric, modeFor } from './lib/metrics.js';
import { onSpeechStart } from './lib/voice/tts.js';
import { publishVoiceActive } from './lib/chotu.js';
import DemoPanel from './components/DemoPanel.jsx';
import ConfirmSheet from './components/ConfirmSheet.jsx';
import BalanceSheet from './components/BalanceSheet.jsx';
import AnalyticsAnswer, { analyticsSentence } from './components/AnalyticsAnswer.jsx';
import Sheet from './components/Sheet.jsx';
import { detectAnalyticsQuestion, answerAnalyticsQuestion } from './lib/analyticsQa.js';
import ReadbackBar from './components/ReadbackBar.jsx';
import PinGate from './components/PinGate.jsx';
import BottomNav from './components/BottomNav.jsx';
import Toast from './components/Toast.jsx';
import ReviewList from './components/ReviewList.jsx';
import Statement from './screens/Statement.jsx';
import BahiImport from './screens/BahiImport.jsx';
import Suppliers from './screens/Suppliers.jsx';
import { parseSupplierCommand } from './lib/supplier.js';
import { parseManagementVoiceCommand, SENSITIVE_VOICE_MANAGEMENT } from './lib/voiceManagement.js';
import { parsePromiseCommand } from './lib/collections.js';
import { applyCorrections, parseCreditCheckCommand, buildLedgers, creditCheck } from './lib/credit.js';

const IDLE = { mode: 'idle' };
const READBACK_WINDOW_MS = 6000;

function downloadTextFile(filename, content, type) {
  try {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch { /* browser download unavailable */ }
}

export default function App() {
  const app = useApp();
  const { settings, customers, locked, ready, append, addCustomer, notify, toast, getSuppliers, appendSupplier, storageWarning, pendingWrites, events: allEvents, creditConfig, creditLimits } = app;
  const route = useRoute();
  const lang = settings.language;
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);

  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down); };
  }, []);

  const [flow, setFlow] = useState(IDLE);
  const flowRef = useRef(IDLE);
  flowRef.current = flow;

  // Reminder calls: when a promise falls due / breaks or a balance is long
  // overdue, Chotu "calls" inside the app and speaks the reminder. Checked
  // on open and every minute; snoozed/dismissed reminders stay quiet.
  const [activeCall, setActiveCall] = useState(null);
  const notifiedRef = useRef(new Set());

  // Desktop Chotu dock state + mobile More sheet.
  const [dockCommands, setDockCommands] = useState([]);
  const [lastUnderstood, setLastUnderstood] = useState('');
  const [moreOpen, setMoreOpen] = useState(false);

  // Optional shopkeeper-owned LLM relay: prompt in, strict-JSON text out.
  // Any failure falls back to the deterministic parser inside parseEntry.
  const relayLlm = useCallback(async (prompt) => {
    const url = String(settings.llmRelayUrl || '').trim().replace(/\/+$/, '');
    if (!url) throw new Error('no relay configured');
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, messages: [{ role: 'user', content: prompt }] })
    });
    if (!response.ok) throw new Error(`relay ${response.status}`);
    const data = await response.json().catch(() => null);
    if (typeof data === 'string') return data;
    return data?.text ?? data?.content ?? data?.choices?.[0]?.message?.content ?? JSON.stringify(data);
  }, [settings.llmRelayUrl]);

  const handleCustomerRemind = useCallback((customer) => {
    const reminder = manualReminder(customer);
    if (reminder) setActiveCall({ reminder, mode: 'outbound' });
  }, []);

  const handleTestReminderCall = useCallback(() => {
    const due = dueReminders({ customers, events: allEvents });
    const first = due[0] || manualReminder([...customers].filter((c) => (c.balance || 0) > 0).sort((a, b) => b.balance - a.balance)[0]);
    if (first) setActiveCall({ reminder: first, mode: 'incoming' });
  }, [customers, allEvents]);

  const handleCallDone = useCallback((reminder) => {
    saveSnooze(reminderKey(reminder), Date.now() + 24 * 60 * 60 * 1000);
    setActiveCall(null);
  }, []);

  const handleCallSnooze = useCallback((reminder) => {
    saveSnooze(reminderKey(reminder), snoozeUntil());
    setActiveCall(null);
  }, []);

  useEffect(() => {
    if (!settings.reminderCallsEnabled || locked || !ready) return undefined;
    const check = () => {
      if (flowRef.current.mode !== 'idle') return;
      const due = dueReminders({ customers, events: allEvents })
        .filter((reminder) => !isSnoozed(reminderKey(reminder)));
      if (!due.length) return;
      const first = due[0];
      if (settings.reminderNotifications) {
        const key = reminderKey(first);
        if (!notifiedRef.current.has(key)) {
          notifiedRef.current.add(key);
          showReminderNotification(first, lang).catch(() => {});
        }
      }
      setActiveCall((current) => current || { reminder: first, mode: 'incoming' });
    };
    check();
    const timer = setInterval(check, 60_000);
    return () => clearInterval(timer);
  }, [settings.reminderCallsEnabled, settings.reminderNotifications, locked, ready, customers, allEvents, lang]);

  const [readback, setReadback] = useState(null);
  const [pinGate, setPinGate] = useState(null);
  const readbackRef = useRef({ data: null, timer: null, rec: null, seq: 0 });
  const lastReadbackRef = useRef(null);
  const clarifyCtxRef = useRef(null);
  const recRef = useRef(null);
  const sessionRef = useRef(0);

  // The wake-phrase listener must release the microphone while the app voice
  // flow, readback or a reminder call is holding it (one recogniser at a time).
  useEffect(() => {
    const active = flow.mode !== 'idle' || Boolean(readback) || Boolean(activeCall);
    publishVoiceActive(active, 'app');
  }, [flow.mode, readback, activeCall]);

  // Phase 14.1 — taps, asks and reply latency.
  const tapsRef = useRef(0);
  const heardAtRef = useRef(null);
  const metricMode = () => modeFor(Date.now(), { demo: app.demo, pilotStartedAt: settings.pilotStartedAt });
  const modeRef = useRef(metricMode);
  modeRef.current = metricMode;

  useEffect(() => {
    const tap = () => { tapsRef.current += 1; };
    window.addEventListener('pointerdown', tap, true);
    const off = onSpeechStart(() => {
      if (heardAtRef.current == null) return;
      logMetric({ kind: 'latency', ms: Math.round(performance.now() - heardAtRef.current), mode: modeRef.current() });
      heardAtRef.current = null;
    });
    return () => { window.removeEventListener('pointerdown', tap, true); off(); };
  }, []);

  useEffect(() => {
    if (flow.mode === 'voice' && flow.state === 'clarify') logMetric({ kind: 'ask', mode: modeRef.current() });
  }, [flow]);

  const stopRecognizer = () => {
    try { recRef.current?.abort(); } catch { /* ignore */ }
    recRef.current = null;
  };

  const stopReadback = () => {
    const state = readbackRef.current;
    clearTimeout(state.timer);
    state.timer = null;
    try { state.rec?.abort(); } catch { /* ignore */ }
    state.rec = null;
    state.data = null;
    state.seq += 1;
    setReadback(null);
  };

  useEffect(() => () => {
    stopRecognizer();
    stopSpeaking();
    const state = readbackRef.current;
    clearTimeout(state.timer);
    try { state.rec?.abort(); } catch { /* ignore */ }
    try { state.rec?.stop(); } catch { /* ignore */ }
  }, []);

  const closeFlow = () => {
    sessionRef.current += 1;
    clarifyCtxRef.current = null;
    stopRecognizer();
    stopSpeaking();
    setFlow(IDLE);
  };

  const openBalance = (customerId, language) => {
    const customer = customers.find((c) => c.id === customerId) || null;
    if (!customer) {
      setFlow({ mode: 'voice', state: 'error', transcript: '', error: t(language, 'ask.notFound') });
      feedback.error();
      return;
    }
    const balance = customer.balance || 0;
    const sentence = balance > 0
      ? t(language, 'ask.balanceIs', { name: customer.name, amount: rupees(balance) })
      : balance < 0
        ? t(language, 'ask.advance', { name: customer.name, amount: rupees(Math.abs(balance)) })
        : t(language, 'ask.noDues', { name: customer.name });
    clarifyCtxRef.current = null;
    setFlow({ mode: 'balance', customerId: customer.id, name: customer.name });
    feedback.success();
    speakText(sentence, language).catch(() => {});
  };

  const openAnalytics = (question, language) => {
    const result = answerAnalyticsQuestion(question, { events: app.events, customers, now: Date.now() });
    clarifyCtxRef.current = null;
    setFlow({ mode: 'analytics', result, language });
    feedback.success();
    speakText(analyticsSentence(language, result), language).catch(() => {});
  };

  const showBalanceCustomer = (parsed, language) => {
    const gate = { level: 'medium', code: 'customer_missing', confidence: 0 };
    const clarify = clarifyFor(gate, parsed, {}, language, customers);
    setFlow({
      mode: 'voice',
      state: 'clarify',
      transcript: '',
      question: clarify.question,
      choices: clarify.choices,
      gate,
      parsed,
      draft: null,
      language,
      intentContext: 'balance'
    });
    clarifyCtxRef.current = { gate, draft: null, language, intentContext: 'balance' };
    speakText(clarify.question, language).catch(() => {});
  };

  const handleBalance = (parsed, language) => {
    const candidates = parsed.customer?.candidates || [];
    if (parsed.customer?.id) {
      openBalance(parsed.customer.id, language);
      return;
    }
    if (candidates.length >= 2) {
      const gate = { level: 'medium', code: 'customer_ambiguous', confidence: parsed.confidence, candidates };
      const clarify = clarifyFor(gate, parsed, { customer: { candidates } }, language, customers);
      setFlow({
        mode: 'voice',
        state: 'clarify',
        transcript: '',
        question: clarify.question,
        choices: clarify.choices,
        gate,
        parsed,
        draft: null,
        language,
        intentContext: 'balance'
      });
      clarifyCtxRef.current = { gate, draft: null, language, intentContext: 'balance' };
      speakText(clarify.question, language).catch(() => {});
      return;
    }
    const customer = findCustomerByName(parsed.customer?.name || '', customers);
    if (customer) {
      openBalance(customer.id, language);
      return;
    }
    showBalanceCustomer(parsed, language);
  };

  const needsOwnerApproval = (draft) => {
    if (!settings.staffMode || !settings.staffName?.trim()) return false;
    if (draft.type === 'writeoff') return false; // already PIN-gated
    const amount = Number(draft.amount);
    return Number.isFinite(amount) && amount > (settings.approvalThreshold ?? 500);
  };

  const commitDraft = (draft, { language = lang } = {}) => {
    // Sensitive action (write-off) is gated by the PIN; PinGate also accepts a spoken PIN.
    if (draft.type === 'writeoff' && settings?.pinHash) {
      setPinGate({ language, draft, kind: 'writeoff' });
      return;
    }
    // Phase 9 — staff entries above the owner's approval threshold go to the owner.
    if (needsOwnerApproval(draft)) {
      setPinGate({ language, draft, kind: 'staff' });
      return;
    }
    performCommit(draft, { language });
  };

  const performCommit = (draft, { language = lang } = {}) => {
    try {
      let customerId = draft.customer?.id || null;
      let customerName = draft.customer?.name || '';
      if (!customerId && customerName) {
        const result = addCustomer({ name: customerName });
        customerId = result.customer.id;
        customerName = result.customer.name;
      }
      if (!customerId) throw new Error('NO_CUSTOMER');
      if (!Number.isInteger(draft.amount) || draft.amount < 1) throw new Error('NO_AMOUNT');

      const data = { customerId, amount: draft.amount, source: draft.transcript ? 'voice' : 'manual' };
      if (draft.items?.length) data.items = draft.items.slice(0, 20).map((i) => String(i).slice(0, 40));
      if (draft.type === 'writeoff') data.reason = draft.note || 'Spoken write-off';
      else if (draft.note) data.note = draft.note;
      if (draft.items?.length) data.items = draft.items;
      if (draft.transcript) data.transcript = draft.transcript;

      const event = append(draft.type, data);
      if (data.source === 'voice') {
        logMetric({ kind: 'entry', eventId: event.id, taps: tapsRef.current, confidence: draft.confidence, mode: metricMode() });
      }
      // Phase 9 — send a receipt after a credit (consent-gated, opt-out aware).
      if (event?.type === 'credit') {
        try { app.sendReceipt({ customerId, amount: draft.amount }); } catch { /* never block the commit */ }
      }
      sessionRef.current += 1;
      clarifyCtxRef.current = null;
      stopRecognizer();
      setFlow(IDLE);
      navigate('/');
      feedback.success();
      notify(t(language, 'toast.recorded'), 'ok');
      beginReadback({
        eventId: event.id,
        name: customerName,
        amount: draft.amount,
        type: draft.type,
        language
      });
    } catch {
      feedback.error();
      notify(t(language, 'confirm.invalidCustomer'), 'error');
    }
  };

  const beginReadback = async ({ eventId, name, amount, type, language = lang }) => {
    publishVoiceActive(true, 'app');
    stopReadback();
    const state = readbackRef.current;
    const seq = state.seq;
    const data = { eventId, name, amount, type, language };
    state.data = data;
    lastReadbackRef.current = { eventId, at: Date.now(), name, amount, type };
    setReadback(data);

    const sentence = readbackFor(language, data);
    const spoken = await speakText(sentence, language);
    if (state.seq !== seq || !state.data) return;

    // Only listen after the read-back actually finished. Otherwise the recognizer hears
    // the phrase "say nahi to cancel" and cancels itself.
    if (spoken?.ended && speechRecognitionSupport()) {
      const recognizer = createRecognizer({
        lang: language,
        hotwords: ['nahi', 'cancel', 'undo', ...customers.map((c) => c.name)],
        onFinal: (heard) => {
          if (isCancelPhrase(heard)) cancelReadback();
        },
        onError: () => {}
      });
      if (recognizer) {
        state.rec = recognizer;
        recognizer.start();
      }
    }

    state.timer = setTimeout(() => {
      if (state.seq === seq) stopReadback();
    }, READBACK_WINDOW_MS);
  };

  const cancelReadback = () => {
    const data = readbackRef.current.data;
    if (!data) return;
    const language = data.language || lang;
    stopReadback();
    try {
      app.undo(data.eventId, 'Cancelled by voice after read-back');
      lastReadbackRef.current = null;
      feedback.undo();
      notify(t(language, 'readback.cancelled'), 'ok');
      speakText(t(language, 'readback.cancelled'), language).catch(() => {});
    } catch {
      feedback.error();
      notify(t(language, 'voice.error'), 'error');
    }
  };

  const presentDraft = (draft, language = lang) => {
    if (!draft.amount) {
      const gate = { level: 'medium', code: 'amount_missing' };
      const clarify = clarifyFor(gate, null, draft, language, customers);
      setFlow({
        mode: 'voice', state: 'clarify', transcript: draft.transcript || '',
        question: clarify.question, choices: clarify.choices, gate, draft, language
      });
      clarifyCtxRef.current = { gate, draft, language };
      speakText(clarify.question, language).catch(() => {});
      return;
    }
    if (!draft.customer?.id && !draft.customer?.name) {
      const gate = { level: 'medium', code: 'customer_missing' };
      const clarify = clarifyFor(gate, null, draft, language, customers);
      setFlow({
        mode: 'voice', state: 'clarify', transcript: draft.transcript || '',
        question: clarify.question, choices: clarify.choices, gate, draft, language
      });
      clarifyCtxRef.current = { gate, draft, language };
      speakText(clarify.question, language).catch(() => {});
      return;
    }
    if (!draft.type || !draft.hasIntent) {
      const gate = { level: 'medium', code: 'intent_unknown' };
      const clarify = clarifyFor(gate, null, draft, language, customers);
      setFlow({
        mode: 'voice', state: 'clarify', transcript: draft.transcript || '',
        question: clarify.question, choices: clarify.choices, gate, draft, language
      });
      clarifyCtxRef.current = { gate, draft, language };
      speakText(clarify.question, language).catch(() => {});
      return;
    }
    if (draft.isNewCustomer) {
      const gate = { level: 'medium', code: 'new_customer' };
      const clarify = clarifyFor(gate, null, draft, language, customers);
      setFlow({
        mode: 'voice', state: 'clarify', transcript: draft.transcript || '',
        question: clarify.question, choices: clarify.choices, gate, draft, language
      });
      clarifyCtxRef.current = { gate, draft, language };
      speakText(clarify.question, language).catch(() => {});
      return;
    }
    if (draft.type === 'writeoff') {
      const question = t(language, 'gate.reason');
      setFlow({ mode: 'confirm', draft });
      clarifyCtxRef.current = null;
      speakText(question, language).catch(() => {});
      return;
    }
    commitDraft(draft, { language });
  };

  // Phase 14.3 — a scripted mishear for demos. Labelled as simulated on screen.
  const simulateMishear = () => {
    const customer = customers.find((c) => c.name === 'Ramesh Kumar');
    if (!customer) return;
    const draft = {
      type: 'credit', hasIntent: true, unsupported: false, needs: [], confidence: 0.5,
      customer: { id: customer.id, name: customer.name, isNew: false }, isNewCustomer: false,
      amount: 340, amountOptions: [340, 430], note: null, items: [],
      transcript: 'SIMULATED: Ramesh Kumar 340 udhaar'
    };
    const gate = { level: 'medium', code: 'amount_mismatch', options: [340, 430] };
    const clarify = clarifyFor(gate, null, draft, lang, customers);
    clarifyCtxRef.current = { gate, draft, language: lang };
    setFlow({ mode: 'voice', state: 'clarify', transcript: draft.transcript, question: clarify.question, choices: clarify.choices, gate, draft, language: lang });
    speakText(clarify.question, lang).catch(() => {});
  };

  const handleClarifyChoice = (choice) => {
    const active = flowRef.current;
    if (active.mode !== 'voice' || active.state !== 'clarify') return;
    const language = active.language || lang;
    stopSpeaking();

    if (active.intentContext === 'balance' && choice.kind === 'customer') {
      openBalance(choice.value, language);
      return;
    }

    if (!active.draft) {
      if (choice.kind === 'customer') openBalance(choice.value, language);
      return;
    }

    const draft = { ...active.draft, needs: [] };
    if (choice.kind === 'amount') {
      draft.amount = choice.value;
      draft.amountOptions = [];
    } else if (choice.kind === 'customer') {
      const customer = customers.find((c) => c.id === choice.value);
      if (!customer) return;
      draft.customer = { id: customer.id, name: customer.name, isNew: false };
      draft.isNewCustomer = false;
    } else if (choice.kind === 'new_customer') {
      if (!choice.value) {
        draft.customer = null;
        draft.isNewCustomer = false;
        clarifyCtxRef.current = null;
        setFlow({ mode: 'confirm', draft });
        return;
      }
      draft.customer = { ...(draft.customer || {}), isNew: true };
      draft.isNewCustomer = true;
      commitDraft(draft, { language });
      return;
    } else if (choice.kind === 'intent') {
      if (choice.value === 'balance') {
        if (draft.customer?.id) openBalance(draft.customer.id, language);
        else showBalanceCustomer(null, language);
        return;
      }
      draft.type = choice.value;
      draft.hasIntent = true;
    }
    presentDraft(draft, language);
  };

  const handleUndoVoice = (parsed, language) => {
    const target = findUndoTarget({ events: app.events, lastReadback: lastReadbackRef.current });
    if (!target) {
      const message = t(language, 'voice.undoUnclear');
      setFlow({ mode: 'voice', state: 'error', transcript: '', error: message });
      feedback.error();
      speakText(message, language).catch(() => {});
      return;
    }
    try {
      stopReadback();
      app.undo(target.id, 'Spoken undo');
      lastReadbackRef.current = null;
      clarifyCtxRef.current = null;
      feedback.undo();
      notify(t(language, 'voice.undoneToast'), 'ok');
      setFlow(IDLE);
      navigate('/');
      speakText(t(language, 'readback.undone'), language).catch(() => {});
    } catch {
      feedback.error();
      notify(t(language, 'voice.error'), 'error');
    }
  };

  const handleCorrectionVoice = (parsed, language) => {
    const target = findCorrectionTarget({
      parsed,
      events: app.events,
      lastReadback: lastReadbackRef.current
    });
    const patch = buildCorrectionPatch(parsed, target);
    if (!target || !patch) {
      const message = t(language, 'voice.correctionUnclear');
      setFlow({ mode: 'voice', state: 'error', transcript: parsed?.customer?.name || '', error: message });
      feedback.error();
      speakText(message, language).catch(() => {});
      return;
    }
    try {
      stopReadback();
      append('correction', { targetId: target.id, patch, reason: 'Spoken correction' });
      const customerId = patch.customerId || target.data?.customerId;
      const customer = customers.find((c) => c.id === customerId);
      const name = customer?.name || lastReadbackRef.current?.name || '';
      const amount = patch.amount || target.data?.amount || lastReadbackRef.current?.amount || 0;
      const type = patch.type || target.type;
      lastReadbackRef.current = { eventId: target.id, at: Date.now(), name, amount, type };
      clarifyCtxRef.current = null;
      feedback.success();
      notify(t(language, 'voice.corrected'), 'ok');
      setFlow(IDLE);
      navigate('/');
      const sentence = t(language, 'readback.corrected', { name, amount: rupees(amount) });
      speakText(sentence, language).catch(() => {});
    } catch {
      feedback.error();
      notify(t(language, 'voice.error'), 'error');
    }
  };

  const executeVoiceManagement = (action, language) => {
    try {
      if (action.kind === 'export_backup') {
        downloadTextFile('khatha-sathi-backup.json', JSON.stringify(app.exportJSON(), null, 2), 'application/json');
      } else if (action.kind === 'export_csv') {
        downloadTextFile('khatha-sathi.csv', app.toCSV(), 'text/csv;charset=utf-8');
      } else if (action.kind === 'anonymize_customer') {
        const customer = findCustomerByName(action.customerName || '', customers);
        if (!customer) {
          const message = t(language, 'customers.noMatch');
          setFlow({ mode: 'voice', state: 'error', transcript: '', error: message });
          feedback.error();
          speakText(message, language).catch(() => {});
          return;
        }
        app.anonymizeCustomer(customer.id);
        feedback.success();
        notify(t(language, 'voice.anonymized'), 'ok');
        speakText(t(language, 'voice.anonymized'), language).catch(() => {});
        setFlow(IDLE);
        return;
      } else if (action.kind === 'open_statement') {
        const customer = findCustomerByName(action.customerName || '', customers);
        if (!customer) {
          const message = t(language, 'customers.noMatch');
          setFlow({ mode: 'voice', state: 'error', transcript: '', error: message });
          feedback.error();
          speakText(message, language).catch(() => {});
          return;
        }
        setFlow(IDLE);
        navigate(`/statement/${encodeURIComponent(customer.id)}`);
        speakText(customer.name, language).catch(() => {});
        return;
      } else if (action.kind === 'open_audit') {
        setFlow(IDLE);
        navigate('/audit');
        return;
      } else if (action.kind === 'open_reports') {
        setFlow(IDLE);
        navigate('/reports');
        return;
      } else {
        return;
      }
      feedback.success();
      notify(t(language, 'voice.managementDone'), 'ok');
      speakText(t(language, 'voice.managementDone'), language).catch(() => {});
      setFlow(IDLE);
    } catch {
      feedback.error();
      notify(t(language, 'voice.error'), 'error');
    }
  };

  const handleVoiceManagementCommand = (value, language) => {
    const action = parseManagementVoiceCommand(value);
    if (!action) return false;
    if (SENSITIVE_VOICE_MANAGEMENT.includes(action.kind) && settings.pinHash) {
      setPinGate({ language, kind: 'management', action });
      setFlow(IDLE);
      return true;
    }
    executeVoiceManagement(action, language);
    return true;
  };

  const handleVoiceCustomerCommand = (value, language) => {
    const raw = String(value || '').trim();
    const lower = raw.toLowerCase();

    // Phase 9 — customer dispute: "dispute Ramesh", "Ramesh ne galat kaha", "Ramesh said galat".
    const disputeMatch = raw.match(/^(?:dispute|galat)\s+(.+)$/i)
      || raw.match(/^(.+?)\s+(?:ne|ko|hai)\s*galat/i)
      || raw.match(/^(.+?)\s+said\s+(?:galat|wrong|incorrect|गलत)/i);
    if (disputeMatch) {
      const name = disputeMatch[1].trim().replace(/[.।!?]+$/, '');
      const live = liveTargets(app.events || []).filter((e) => ['credit', 'payment', 'writeoff'].includes(e.type));
      let target = null;
      if (name && !/^(?:last|latest|something|this)$/i.test(name)) {
        const customer = findCustomerByName(name, customers);
        if (customer) {
          const mine = live.filter((e) => e.data?.customerId === customer.id);
          target = mine.length ? mine[mine.length - 1] : null;
        }
      } else {
        const named = live.length ? live[live.length - 1] : null;
        target = named;
      }
      if (!target) {
        const message = t(language, 'dispute.noTarget');
        setFlow({ mode: 'voice', state: 'error', transcript: raw, error: message });
        feedback.error();
        speakText(message, language).catch(() => {});
        return true;
      }
      try {
        stopReadback();
        app.disputeEvent({
          targetId: target.id,
          reason: 'Customer said galat',
          source: 'voice',
          channel: 'whatsapp'
        });
        feedback.success();
        const customer = customers.find((c) => c.id === target.data?.customerId);
        const msg = t(language, 'dispute.alert', { name: customer?.name || '—', amount: rupees(target.data?.amount || 0) });
        notify(msg, 'error');
        speakText(msg, language).catch(() => {});
        setFlow(IDLE);
        navigate('/');
        return true;
      } catch {
        feedback.error();
        notify(t(language, 'voice.error'), 'error');
        return true;
      }
    }

    const addMatch = raw.match(/^(?:add customer|new customer|naya grahak|naya customer|ಹೊಸ ಗ್ರಾಹಕ|naya graahak)\s+(.+)$/i);
    if (addMatch) {
      const name = addMatch[1].trim().replace(/[.。!?]+$/, '');
      if (!name) return false;
      try {
        const result = addCustomer({ name });
        feedback.success();
        notify(t(language, result.created ? 'customers.added' : 'customers.exists'), 'ok');
        speakText(result.created ? `${result.customer.name}` : t(language, 'customers.exists'), language).catch(() => {});
        setFlow(IDLE);
        navigate(`/customers/${encodeURIComponent(result.customer.id)}`);
        return true;
      } catch { return false; }
    }
    const aliasMatch = raw.match(/^(?:alias|nickname|upnaam|ಉಪನಾಮ)\s+(.+?)\s+(?:as|to|ko|ಗೆ)\s+(.+)$/i);
    if (aliasMatch) {
      const targetName = aliasMatch[1].trim();
      const alias = aliasMatch[2].trim().replace(/[.।!?]+$/, '');
      const target = findCustomerByName(targetName, customers);
      if (target && alias) {
        try {
          app.updateCustomer(target.id, { alias });
          feedback.success();
          notify(t(language, 'customers.saved'), 'ok');
          speakText(t(language, 'customers.saved'), language).catch(() => {});
          setFlow(IDLE);
          navigate(`/customers/${encodeURIComponent(target.id)}`);
          return true;
        } catch { return false; }
      }
    }

    // Rename / edit customer by voice: "rename Ramesh to Ramesh Kumar", "Ramesh ka naam Ramesh Kumar karo"
    const editMatch = raw.match(/^(?:rename|edit customer|change name)\s+(.+?)\s+(?:to|as|ko|ke|க்கு)\s+(.+)$/i) ||
      raw.match(/^(.+?)\s+ka\s+naam\s+(.+?)\s+karo\s*$/i);
    if (editMatch) {
      const targetName = editMatch[1].trim();
      const newName = editMatch[2].trim().replace(/[.।!?]+$/, '');
      const target = findCustomerByName(targetName, customers);
      if (target && newName) {
        try {
          app.updateCustomer(target.id, { name: newName });
          feedback.success();
          notify(t(language, 'customers.saved'), 'ok');
          speakText(t(language, 'customers.saved'), language).catch(() => {});
          setFlow(IDLE);
          navigate(`/customers/${encodeURIComponent(target.id)}`);
          return true;
        } catch { return false; }
      }
    }

    // Merge customer by voice: "merge Ramesh into Ramesh Kumar", "Ramesh ko Ramesh Kumar mein merge karo"
    const mergeMatch = raw.match(/^(?:merge|combine|mix)\s+(.+?)\s+(?:into|in|ko|mein|men|ge|க்கு)\s+(.+)$/i) ||
      raw.match(/^(.+?)\s+ko\s+(.+?)\s+mein\s+merge\s*karo\s*$/i);
    if (mergeMatch) {
      const fromName = mergeMatch[1].trim();
      const intoName = mergeMatch[2].trim().replace(/[.।!?]+$/, '');
      const from = findCustomerByName(fromName, customers);
      const into = findCustomerByName(intoName, customers);
      if (from && into && from.id !== into.id) {
        try {
          app.mergeCustomers({ fromId: from.id, intoId: into.id, reason: `Merged ${from.name} into ${into.name}` });
          feedback.success();
          notify(t(language, 'customers.merged'), 'ok');
          speakText(t(language, 'customers.merged'), language).catch(() => {});
          setFlow(IDLE);
          navigate(`/customers/${encodeURIComponent(into.id)}`);
          return true;
        } catch { return false; }
      }
    }
    return false;
  };

  const handleVoiceText = async (text, language = lang) => {
    // Phase 13 — Learn Your Shop: fix mis-hearings the shopkeeper has confirmed
    // ("Ramu" -> "Ramesh") before anything parses the transcript.
    const value = applyCorrections(String(text ?? '').trim(), settings.learnedCorrections || []).corrected;
    const session = ++sessionRef.current;
    if (!value) {
      setFlow({ mode: 'voice', state: 'error', transcript: '', error: t(language, 'voice.heardNothing') });
      feedback.error();
      return;
    }

    stopRecognizer();
    stopSpeaking();
    stopReadback();
    setFlow({ mode: 'voice', state: 'thinking', transcript: value, error: '' });

    if (handleVoiceCustomerCommand(value, language)) return;
    if (handleVoiceManagementCommand(value, language)) return;

    // Phase 13 — safe credit check by voice: "Ramesh ko 500 aur de sakta hoon?"
    // Computed by code, spoken back; the shopkeeper still decides.
    const creditAsk = parseCreditCheckCommand(value, customers);
    if (creditAsk) {
      try {
        const ledgerRow = buildLedgers(allEvents).get(creditAsk.customerId) || null;
        const result = creditCheck(ledgerRow, creditAsk.amount, creditConfig, Date.now(), {
          creditLimit: creditLimits?.[creditAsk.customerId] || null
        });
        const spoken = `${t(language, `credit.indicator.${result.indicator}`)} ${result.headline} ${result.reasons[0]?.text || ''}`;
        stopReadback();
        feedback.tap();
        speakText(spoken, language).catch(() => {});
        notify(spoken, result.indicator === 'red' ? 'error' : 'ok');
        setFlow(IDLE);
        navigate(`/customers/${encodeURIComponent(creditAsk.customerId)}`);
        return;
      } catch {
        feedback.error();
        notify(t(language, 'voice.error'), 'error');
        return;
      }
    }

    // Collections: a spoken "kal dunga" becomes a tracked promise, not a balance edit.
    const promise = parsePromiseCommand(value, customers, { now: Date.now() });
    if (promise) {
      const customer = promise.customerId ? customers.find((c) => c.id === promise.customerId) : null;
      if (!customer) {
        const message = t(language, 'collections.promiseNoCustomer');
        setFlow({ mode: 'voice', state: 'error', transcript: value, error: message });
        feedback.error();
        speakText(message, language).catch(() => {});
        return;
      }
      const amount = promise.amount || Math.round(Number(customer.balance) || 0);
      if (!Number.isInteger(amount) || amount <= 0) {
        const message = t(language, 'collections.promiseNoBalance', { name: customer.name });
        setFlow({ mode: 'voice', state: 'error', transcript: value, error: message });
        feedback.error();
        speakText(message, language).catch(() => {});
        return;
      }
      try {
        stopReadback();
        append('promise', { customerId: customer.id, amount, dueAt: promise.dueAt });
        clarifyCtxRef.current = null;
        feedback.success();
        const savedMessage = t(language, 'collections.promiseSaved', {
          name: customer.name,
          amount: rupees(amount),
          date: new Intl.DateTimeFormat(language === 'kn' ? 'kn-IN' : language === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'short' }).format(new Date(promise.dueAt))
        });
        notify(savedMessage, 'ok');
        speakText(savedMessage, language).catch(() => {});
        setFlow(IDLE);
        return;
      } catch {
        feedback.error();
        notify(t(language, 'voice.error'), 'error');
        return;
      }
    }

    // Reverse khata: supplier voice commands ("supplier Stock se 1200 liye").
    const supplierCmd = parseSupplierCommand(value, getSuppliers());
    if (supplierCmd) {
      const supplierName = supplierCmd.name || '—';
      if (!supplierCmd.supplierId) {
        const message = t(language, 'khata.unknownSupplier', { name: supplierName });
        setFlow({ mode: 'voice', state: 'error', transcript: value, error: message });
        feedback.error();
        speakText(message, language).catch(() => {});
        return;
      }
      try {
        stopReadback();
        appendSupplier(supplierCmd.type, { supplierId: supplierCmd.supplierId, amount: supplierCmd.amount, note: 'Spoken entry' });
        clarifyCtxRef.current = null;
        feedback.success();
        notify(t(language, 'khata.saved'), 'ok');
        speakText(t(language, 'voice.supplierSaved', {
          name: supplierName,
          amount: rupees(supplierCmd.amount)
        }), language).catch(() => {});
        setFlow(IDLE);
        navigate(`/khata/${encodeURIComponent(supplierCmd.supplierId)}`);
        return;
      } catch {
        feedback.error();
        notify(t(language, 'voice.error'), 'error');
        return;
      }
    }

    // Phase 3 — analytics Q&A: same deterministic engine as the Ask screen,
    // so voice and typed questions return identical numbers.
    const activeFlow = flowRef.current;
    const inClarify = activeFlow.mode === 'voice' && activeFlow.state === 'clarify';
    if (!inClarify) {
      const analyticsQ = detectAnalyticsQuestion(value, { customers });
      if (analyticsQ?.id === 'customerHistory') {
        const customer = customers.find((c) => c.id === analyticsQ.customerId);
        if (customer) {
          clarifyCtxRef.current = null;
          setFlow(IDLE);
          navigate(`/customers/${encodeURIComponent(customer.id)}`);
          speakText(t(language, 'analytics.spoken.customerHistory', { name: customer.name, amount: rupees(Math.abs(customer.balance || 0)) }), language).catch(() => {});
          return;
        }
      } else if (analyticsQ?.id === 'unsupported') {
        const message = t(language, 'analytics.unsupported');
        setFlow({ mode: 'voice', state: 'error', transcript: value, error: message });
        feedback.error();
        speakText(message, language).catch(() => {});
        return;
      } else if (analyticsQ) {
        openAnalytics(analyticsQ, language);
        return;
      }
    }

    try {
      const parsed = await parseEntry(value, {
        customers: customers.map((c) => ({ id: c.id, name: c.name, aliases: c.aliases })),
        now: Date.now(),
        llm: settings.llmRelayUrl ? relayLlm : undefined
      });
      if (session !== sessionRef.current) return;

      // Chotu dock (desktop): remember what was heard and what it understood.
      setDockCommands((prev) => [{ text: value, at: Date.now() }, ...prev].slice(0, 5));
      {
        const who = parsed.customer?.name || parsed.customer?.candidates?.[0]?.name || '';
        const typeLabel = parsed.type === 'payment' ? t(language, 'home.entryPayment')
          : parsed.type === 'writeoff' ? t(language, 'home.entryWriteoff')
            : parsed.type ? t(language, 'home.entryCredit') : parsed.intent || '';
        setLastUnderstood([who, parsed.amount ? rupees(parsed.amount) : '', typeLabel].filter(Boolean).join(' · '));
      }

      // Bulk voice: a comma/aur-separated set of name+amount segments -> review list.
      if (parsed.bulk && Array.isArray(parsed.entries) && parsed.entries.length) {
        const proposed = parsed.entries
          .filter((e) => Number.isInteger(e.amount) && e.amount > 0 && e.customer)
          .map((e) => {
            const byName = customers.find((c) => c.id === e.customer?.id);
            return {
              customerId: e.customer?.id || null,
              customerName: byName?.name || e.customer?.name || '',
              matchedName: byName?.name || null,
              matched: Boolean(byName),
              amount: e.amount,
              type: e.type || 'credit',
              ok: true
            };
          });
        if (proposed.length >= 1) {
          stopSpeaking();
          setFlow({ mode: 'review', entries: proposed, transcript: value, language });
          return;
        }
      }

      if (parsed.intent === 'balance') {
        handleBalance(parsed, language);
        return;
      }
      if (parsed.intent === 'undo') {
        handleUndoVoice(parsed, language);
        return;
      }
      if (parsed.intent === 'correct') {
        handleCorrectionVoice(parsed, language);
        return;
      }

      const active = flowRef.current;
      const context = active.mode === 'voice' && active.state === 'clarify'
        ? active
        : clarifyCtxRef.current;
      if (context) {
        const languageForContext = context.language || language;
        if (context.intentContext === 'balance') {
          const customer = parsed.customer?.id
            ? customers.find((c) => c.id === parsed.customer.id)
            : findCustomerByName(parsed.customer?.name || value, customers);
          if (customer) {
            openBalance(customer.id, languageForContext);
            return;
          }
          showBalanceCustomer(parsed, languageForContext);
          return;
        }

        if (context.gate?.code === 'new_customer' && context.draft) {
          if (isNoPhrase(value)) {
            clarifyCtxRef.current = null;
            setFlow({ mode: 'confirm', draft: { ...context.draft, customer: null, isNewCustomer: false } });
            return;
          }
          if (isYesPhrase(value)) {
            commitDraft({ ...context.draft, isNewCustomer: true }, { language: languageForContext });
            return;
          }
        }

        if (context.draft) {
          const draft = { ...context.draft, needs: [] };
          let changed = false;
          if (parsed.amount && parsed.amount !== draft.amount) {
            draft.amount = parsed.amount;
            draft.amountOptions = [];
            changed = true;
          }
          if (parsed.customer?.id) {
            const customer = customers.find((c) => c.id === parsed.customer.id);
            if (customer) {
              draft.customer = { id: customer.id, name: customer.name, isNew: false };
              draft.isNewCustomer = false;
              changed = true;
            }
          } else if (parsed.customer?.name && !draft.customer?.id) {
            draft.customer = {
              id: null,
              name: parsed.customer.name,
              isNew: true
            };
            draft.isNewCustomer = true;
            changed = true;
          }
          if (parsed.type && ['credit', 'payment', 'writeoff'].includes(parsed.type)) {
            draft.type = parsed.type;
            draft.hasIntent = true;
            changed = true;
          }
          if (changed) {
            draft.transcript = [draft.transcript, value].filter(Boolean).join(' · ');
            presentDraft(draft, languageForContext);
            return;
          }
        }
      }

      const draft = buildDraft(parsed, value);
      if (draft.unsupported) {
        setFlow({
          mode: 'voice',
          state: 'error',
          transcript: value,
          error: t(language, 'voice.unsupportedIntent')
        });
        feedback.error();
        return;
      }

      const gate = gateFor(parsed, draft);
      if (gate.level === 'high') {
        clarifyCtxRef.current = null;
        commitDraft(draft, { language });
        return;
      }
      if (gate.level === 'medium') {
        if (gate.code === 'writeoff_reason') {
          const question = t(language, 'gate.reason');
          clarifyCtxRef.current = null;
          setFlow({ mode: 'confirm', draft });
          speakText(question, language).catch(() => {});
          return;
        }
        const clarify = clarifyFor(gate, parsed, draft, language, customers);
        setFlow({
          mode: 'voice',
          state: 'clarify',
          transcript: value,
          question: clarify.question,
          choices: clarify.choices,
          gate,
          parsed,
          draft,
          language
        });
        clarifyCtxRef.current = { gate, parsed, draft, language };
        speakText(clarify.question, language).catch(() => {});
        return;
      }

      const message = t(language, 'gate.repeat');
      setFlow({ mode: 'voice', state: 'error', transcript: value, error: message });
      feedback.error();
      speakText(message, language).catch(() => {});
    } catch (err) {
      console.error('[voice-flow] handleVoiceText failed', err);
      if (session !== sessionRef.current) return;
      setFlow({ mode: 'voice', state: 'error', transcript: value, error: t(language, 'voice.error') });
      feedback.error();
    }
  };


  const startVoice = (languageOverride, { keepContext = false } = {}) => {
    const language = languageOverride || lang;
    // Synchronously pause the "Hey Chotu" listener before opening the main
    // recogniser; waiting for the React effect leaves two STT sockets + two
    // mic streams alive together and the provider rejects one of them.
    publishVoiceActive(true, 'app');
    sessionRef.current += 1;
    if (!keepContext && !clarifyCtxRef.current) tapsRef.current = 0;
    heardAtRef.current = null;
    stopRecognizer();
    stopReadback();
    stopSpeaking();
    if (!keepContext) clarifyCtxRef.current = null;
    feedback.mic();

    if (!speechRecognitionSupport()) {
      setFlow({ mode: 'voice', state: 'error', transcript: '', error: t(language, 'voice.unsupported') });
      return;
    }

    setFlow({ mode: 'voice', state: 'listening', transcript: '', error: '' });
    let errored = false;
    const hotwords = [];
    for (const customer of customers) {
      if (customer.name) hotwords.push(customer.name);
      for (const alias of customer.aliases || []) if (alias) hotwords.push(alias);
    }
    for (const w of settings.hotWords || []) if (w) hotwords.push(w);
    const recognizer = createRecognizer({
      lang: language,
      hotwords,
      onInterim: (text) => setFlow((current) => (
        current.mode === 'voice' && current.state === 'listening'
          ? { ...current, transcript: text }
          : current
      )),
      onError: (code) => {
        errored = true;
        console.warn('[voice] recognizer error:', code);
        const denied = code === 'not-allowed' || code === 'service-not-allowed';
        const timeout = code === 'timeout' || code === 'heard-nothing';
        setFlow({
          mode: 'voice',
          state: 'error',
          transcript: '',
          error: t(language, denied ? 'voice.permissionDenied' : timeout ? 'voice.heardNothing' : 'voice.error')
        });
        feedback.error();
      },
      onEnd: (finalText) => {
        if (errored) return;
        if (finalText) {
          heardAtRef.current = performance.now();
          handleVoiceText(finalText, language);
        }
        else {
          setFlow({ mode: 'voice', state: 'error', transcript: '', error: t(language, 'voice.heardNothing') });
          feedback.error();
        }
      }
    });
    if (!recognizer) {
      setFlow({ mode: 'voice', state: 'error', transcript: '', error: t(language, 'voice.unsupported') });
      return;
    }
    recRef.current = recognizer;
    // Give the wake recogniser a beat to close its socket/mic stream before
    // opening the main one. On a busy Gnani key, simultaneous connections made
    // the main session sit queued until it timed out.
    window.setTimeout(() => {
      if (recRef.current !== recognizer) return;
      recognizer.start();
    }, 220);
  };

  const handleBulkConfirm = (kept) => {
    let committed = 0;
    let failed = 0;
    for (const entry of kept) {
      try {
        let customerId = entry.customerId;
        if (!customerId) {
          if (!entry.customerName) throw new Error('no customer');
          const result = addCustomer({ name: entry.customerName });
          customerId = result.customer.id;
        }
        if (!Number.isInteger(entry.amount) || entry.amount < 1) throw new Error('bad amount');
        append(entry.type, {
          customerId,
          amount: entry.amount,
          source: 'voice',
          note: 'Bulk voice entry',
          transcript: flowRef.current?.transcript || ''
        });
        committed += 1;
      } catch {
        failed += 1;
      }
    }
    clarifyCtxRef.current = null;
    stopSpeaking();
    setFlow(IDLE);
    feedback.success();
    notify(t(lang, 'toast.recorded'), 'ok');
    if (committed > 0) navigate('/');
  };

  const openManual = (customer = null, type = 'credit') => {
    feedback.tap();
    clarifyCtxRef.current = null;
    setFlow({
      mode: 'confirm',
      draft: {
        type,
        hasIntent: true,
        unsupported: false,
        customer: customer ? { id: customer.id, name: customer.name, isNew: false } : null,
        isNewCustomer: false,
        amount: null,
        amountOptions: [],
        note: null,
        items: [],
        needs: ['amount', ...(customer ? [] : ['customer'])],
        confidence: 1,
        transcript: ''
      }
    });
  };

  const handleConfirm = (payload) => {
    commitDraft(draftFromConfirmPayload(payload, customers), { language: lang });
  };

  const finishOnboarding = (patch) => {
    navigate('/');
    window.setTimeout(() => startVoice(patch?.language), 420);
  };

  const balanceFlow = flow.mode === 'balance'
    ? (() => {
        const customer = flow.customerId
          ? customers.find((c) => c.id === flow.customerId)
          : findCustomerByName(flow.name, customers);
        return { customer, row: customer ? { balance: customer.balance, ageDays: customer.ageDays } : null };
      })()
    : null;

  if (!settings.onboarded) {
    return (
      <>
        <Onboarding onFinish={finishOnboarding} />
        <Toast toast={toast} />
      </>
    );
  }

  if (!ready && locked) {
    // Ledger is encrypted at rest: nothing readable until the PIN unlocks it.
    return (
      <>
        <LockScreen lang={lang} />
        <Toast toast={toast} />
      </>
    );
  }

  if (!ready) {
    return (
      <div className="app app--boot" aria-busy="true">
        <div className="lock-card"><div className="brand-mark"><span className="brand-mark__dot" /> {t(lang, 'app.name')}</div></div>
      </div>
    );
  }

  if (locked) {
    return (
      <>
        <LockScreen lang={lang} />
        <Toast toast={toast} />
      </>
    );
  }

  return (
    <div className="app">
      {!online ? <div className="offline-banner" role="status" aria-live="polite">{t(lang, 'offline.banner')}</div> : null}
      {pendingWrites > 0 ? (
        <div className="pending-banner" role="status" aria-live="polite">
          {online
            ? t(lang, 'sync.pending', { count: pendingWrites })
            : t(lang, 'sync.queuedOffline', { count: pendingWrites })}
        </div>
      ) : null}
      {app.demo ? (
        <div className="storage-banner storage-banner--demo" role="status">
          <span>{t(lang, 'demo.banner')}</span>
        </div>
      ) : null}
      {storageWarning ? (
        <div className="storage-banner" role="alert">
          <span>{t(lang, storageWarning)}</span>
          <button type="button" className="text-btn" onClick={() => navigate('/settings')}>{t(lang, 'storage.action')}</button>
        </div>
      ) : null}
      <div className="layout">
        <AppRail active={route.name} lang={lang} />
        <main className="app__main">
        {route.name === 'home' ? (
          <Home lang={lang} onVoice={() => startVoice()} onManual={() => openManual()} />
        ) : null}
        {route.name === 'customers' ? (
          <Customers
            param={route.param}
            lang={lang}
            onVoice={() => startVoice()}
            onManual={openManual}
            onRemindCall={handleCustomerRemind}
          />
        ) : null}
        {route.name === 'ask' ? <Ask lang={lang} onVoice={() => startVoice()} /> : null}
        {route.name === 'reports' ? <Reports lang={lang} /> : null}
        {route.name === 'audit' ? <AuditTrail param={route.param} lang={lang} /> : null}
        {route.name === 'disputes' ? <DisputesInbox lang={lang} /> : null}
        {route.name === 'notifications' ? <Notifications lang={lang} /> : null}
        {route.name === 'statement' ? <Statement param={route.param} lang={lang} /> : null}
        {route.name === 'bahi' ? <BahiImport lang={lang} /> : null}
        {route.name === 'khata' ? <Suppliers param={route.param} lang={lang} /> : null}
        {route.name === 'settings' ? <SettingsScreen lang={lang} onTestReminderCall={handleTestReminderCall} /> : null}
        {route.name === 'chotu' ? <Chotu lang={lang} /> : null}
        {route.name === 'preview' && route.param === 'tax' ? <TaxPreview lang={lang} /> : null}
        {route.name === 'preview' && route.param === 'stock' ? <StockPreview lang={lang} /> : null}
        {route.name === 'preview' && route.param === 'signin' ? <SignInPreview lang={lang} /> : null}
        </main>
        <ChotuDock
          lang={lang}
          micState={flow.mode === 'voice' ? (flow.state || 'listening') : flow.mode === 'confirm' ? 'confirm' : flow.mode === 'review' ? 'review' : 'idle'}
          transcript={flow.transcript || (dockCommands[0]?.text ?? '')}
          understood={lastUnderstood}
          commands={dockCommands}
          onMic={() => startVoice()}
        />
      </div>

      <ChotuWake />
      {app.demo ? <DemoPanel onMishear={simulateMishear} /> : null}
      <ChotuOrb onUseAppVoice={() => startVoice()} />
      <ChotuTakeover onUseAppVoice={() => startVoice()} />
      <BottomNav
        active={route.name}
        lang={lang}
        onMic={() => startVoice()}
        onMore={() => setMoreOpen(true)}
        moreActive={moreOpen}
      />
      {moreOpen ? <MoreSheet lang={lang} active={route.name} onClose={() => setMoreOpen(false)} /> : null}

      {flow.mode === 'review' ? (
        <div className="bulk-review" role="dialog" aria-modal="true" aria-label={t(lang, 'review.bulkTitle')}>
          <ReviewList
            entries={flow.entries}
            lang={lang}
            title={t(lang, 'review.bulkTitle')}
            confirmLabel={t(lang, 'review.commitAll')}
            onConfirm={handleBulkConfirm}
            onCancel={() => setFlow(IDLE)}
          />
        </div>
      ) : null}

      {activeCall ? (
        <ReminderCall
          reminder={activeCall.reminder}
          mode={activeCall.mode}
          lang={lang}
          onDone={handleCallDone}
          onSnooze={handleCallSnooze}
          onClose={() => setActiveCall(null)}
        />
      ) : null}

      {flow.mode === 'voice' ? (
        <VoiceOverlay
          lang={lang}
          state={flow.state}
          transcript={flow.transcript}
          error={flow.error}
          question={flow.question}
          choices={flow.choices}
          onChoice={handleClarifyChoice}
          onCancel={closeFlow}
          onRetry={() => startVoice(flow.language || lang, { keepContext: true })}
          onTypedSubmit={(text) => handleVoiceText(text, flow.language || lang)}
        />
      ) : null}

      {flow.mode === 'confirm' ? (
        <ConfirmSheet
          draft={flow.draft}
          lang={lang}
          customers={customers}
          onClose={closeFlow}
          onConfirm={handleConfirm}
        />
      ) : null}

      {flow.mode === 'balance' ? (
        <BalanceSheet
          lang={lang}
          customer={balanceFlow?.customer}
          row={balanceFlow?.row}
          onClose={closeFlow}
          onVoice={() => startVoice()}
          onOpenCustomer={(customer) => {
            closeFlow();
            navigate(`/customers/${encodeURIComponent(customer.id)}`);
          }}
        />
      ) : null}

      {flow.mode === 'analytics' ? (
        <Sheet onClose={closeFlow} labelledBy="analytics-title">
          <AnalyticsAnswer lang={flow.language || lang} result={flow.result} />
        </Sheet>
      ) : null}

      {pinGate ? (
        <PinGate
          lang={pinGate.language}
          pinHash={settings.pinHash}
          title={t(pinGate.language, pinGate.kind === 'staff' ? 'pin.staffTitle' : 'pin.sensitive')}
          onClose={() => setPinGate(null)}
          onSuccess={() => {
            const { language, draft, action } = pinGate;
            setPinGate(null);
            if (action) executeVoiceManagement(action, language);
            else performCommit(draft, { language });
          }}
        />
      ) : null}

      <ReadbackBar
        lang={lang}
        data={readback}
        listening={Boolean(readbackRef.current.rec)}
        onCancel={cancelReadback}
        onKeep={stopReadback}
      />

      <Toast toast={toast} />
    </div>
  );
}
