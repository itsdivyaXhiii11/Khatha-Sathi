import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Loader2, Mic, Send, Sparkles, Square, X } from 'lucide-react';
import { useApp } from '../store.jsx';
import { useRoute } from '../lib/router.js';
import { t } from '../lib/i18n.js';
import { feedback } from '../lib/feedback.js';
import { rupees } from '../lib/format.js';
import { detectAnalyticsQuestion, answerAnalyticsQuestion } from '../lib/analyticsQa.js';
import { analyticsSentence } from './AnalyticsAnswer.jsx';
import {
  chotuAckCommit,
  chotuChat,
  chotuHealth,
  chotuTranscribe,
  chotuVerifyVoice,
  ledgerSnapshot, publishVoiceActive
} from '../lib/chotu.js';

const SESSION_KEY = 'ks-chotu-session-v1';

function sessionIdForEndpoint() {
  try {
    const existing = window.localStorage.getItem(SESSION_KEY);
    if (existing) return existing;
    const next = globalThis.crypto?.randomUUID?.() || `chotu-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    window.localStorage.setItem(SESSION_KEY, next);
    return next;
  } catch {
    return `chotu-${Date.now()}`;
  }
}

const normalise = (value) => String(value || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Floating Chotu symbol (Gemini/Alexa style): stays on the current page.
 * Tap it — or say "Hey Chotu" (wake event from ChotuWake) — and a welcoming
 * chat panel opens inline. No navigation. When the local service is off or
 * unreachable, the panel falls back to the app's own voice flow.
 */
export default function ChotuOrb({ onUseAppVoice }) {
  const {
    settings, customers, events, totals, append, undo, addCustomer, sendReceipt, notify, updateSettings
  } = useApp();
  const route = useRoute();
  const lang = settings.language;
  const enabled = Boolean(settings.chotuEnabled);
  const wakeOn = Boolean(settings.chotuEnabled && settings.chotuWakeEnabled);
  const [wakeListening, setWakeListening] = useState(false);
  const [wakeStatus, setWakeStatus] = useState('idle');

  const [open, setOpen] = useState(false);
  const [log, setLog] = useState([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [pending, setPending] = useState(null);
  const [healthState, setHealthState] = useState('unknown'); // unknown | ok | offline
  const [unlocked, setUnlocked] = useState(!settings.chotuVoiceLock);
  const [sessionId] = useState(sessionIdForEndpoint);

  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const streamRef = useRef(null);
  const logRef = useRef(null);
  const inputRef = useRef(null);

  const push = useCallback((role, text, extra = {}) => {
    setLog((current) => [...current.slice(-30), { role, text: String(text ?? ''), ...extra }]);
  }, []);

  // Greeting once, when the panel first opens.
  const greetedRef = useRef(false);
  useEffect(() => {
    if (open && !greetedRef.current) {
      greetedRef.current = true;
      push('assistant', t(lang, 'chotu.greeting'));
    }
    if (open) {
      const timer = setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 250);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [open, lang, push]);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: 'smooth' });
  }, [log, pending, open]);

  const refreshHealth = useCallback(async () => {
    if (!enabled) { setHealthState('unknown'); return; }
    try {
      await chotuHealth(settings);
      setHealthState('ok');
    } catch {
      setHealthState('offline');
    }
  }, [enabled, settings]);

  useEffect(() => {
    if (open) refreshHealth();
  }, [open, refreshHealth]);

  const matchCustomer = (entry, localCustomers) => {
    const byId = localCustomers.find((customer) => String(customer.id) === String(entry.customer_id));
    if (byId) return byId;
    const query = normalise(entry.customer_name);
    if (!query) return null;
    const exact = localCustomers.filter((customer) =>
      [customer.name, ...(customer.aliases || [])].map(normalise).includes(query));
    return exact.length === 1 ? exact[0] : null;
  };

  const commitEntries = useCallback(async (entries, { activeSession = sessionId } = {}) => {
    if (!Array.isArray(entries) || !entries.length) return;
    const prepared = entries.map((entry) => ({
      name: String(entry.customer_name || '').trim(),
      amount: Math.round(Number(entry.amount)),
      kind: entry.kind === 'payment' ? 'payment' : 'credit'
    }));
    if (prepared.some((entry) => !entry.name || !Number.isInteger(entry.amount) || entry.amount <= 0)) {
      push('assistant', t(lang, 'chotu.invalidEntries'));
      return;
    }
    setBusy(true);
    const appended = [];
    const localCustomers = [...customers];
    try {
      for (const entry of prepared) {
        let customer = matchCustomer({ customer_name: entry.name }, localCustomers);
        if (!customer) {
          const result = addCustomer({ name: entry.name });
          customer = result.customer;
          localCustomers.push(customer);
        }
        const event = append(entry.kind, {
          customerId: customer.id,
          amount: entry.amount,
          source: 'chotu',
          note: 'Confirmed with Chotu'
        });
        appended.push(event.id);
        if (entry.kind === 'credit' && settings.receiptsEnabled) {
          try { sendReceipt({ customerId: customer.id, amount: entry.amount }); } catch { /* never block */ }
        }
      }
      const ack = await chotuAckCommit(settings, activeSession);
      setPending(null);
      push('assistant', ack.reply || t(lang, 'chotu.committed'));
      notify(t(lang, 'chotu.committed'), 'ok');
      feedback.success();
    } catch (error) {
      for (const eventId of appended.reverse()) {
        try { undo(eventId, 'Chotu commit failed'); } catch { /* best effort */ }
      }
      push('assistant', `${t(lang, 'chotu.commitFailed')}: ${error.message}`);
      notify(t(lang, 'chotu.commitFailed'), 'error');
      feedback.error();
    } finally {
      setBusy(false);
    }
  }, [sessionId, customers, lang, settings, append, undo, addCustomer, sendReceipt, notify, push]);

  const sendMessage = useCallback(async (textOverride) => {
    const message = String(textOverride ?? draft).trim();
    if (!message || busy) return;
    if (!enabled) {
      push('assistant', t(lang, 'chotu.enableHint'));
      return;
    }
    if (settings.chotuVoiceLock && !unlocked) {
      push('assistant', t(lang, 'chotu.verifyFirst'));
      return;
    }
    setDraft('');
    setBusy(true);
    push('user', message);
    try {
      const localQ = detectAnalyticsQuestion(message, { customers });
      if (localQ) {
        const localResult = answerAnalyticsQuestion(localQ, { events, customers, now: Date.now() });
        push('assistant', analyticsSentence(lang, localResult));
        setHealthState('ok');
        return;
      }
      const payload = await chotuChat(settings, {
        sessionId,
        message,
        language: lang,
        ledger: ledgerSnapshot(customers, events, totals)
      });
      const result = payload.result || {};
      const entries = Array.isArray(result.pending_entries) ? result.pending_entries : [];
      push('assistant', result.speak_text || result.reply || t(lang, 'chotu.noReply'), { status: result.status });
      setHealthState('ok');
      if (entries.length && result.status === 'awaiting_local_commit') {
        await commitEntries(entries, { activeSession: payload.session_id });
      } else {
        setPending(entries.length ? entries : null);
      }
    } catch (error) {
      const text = error?.message || t(lang, 'chotu.transcribeFailed');
      push('assistant', text);
      if (/fetch|reach|timed out|Chotu service/i.test(text)) setHealthState('offline');
      feedback.error();
    } finally {
      setBusy(false);
    }
  }, [draft, busy, enabled, unlocked, settings, lang, sessionId, customers, events, totals, push, commitEntries]);

  const startRecording = useCallback(async () => {
    if (busy || recording || recorderRef.current) return;
    if (!enabled) {
      push('assistant', t(lang, 'chotu.enableHint'));
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      push('assistant', t(lang, 'chotu.micUnsupported'));
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }
      });
      const supported = typeof MediaRecorder.isTypeSupported === 'function';
      const mimeType = supported && MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : supported && MediaRecorder.isTypeSupported('audio/mp4') ? 'audio/mp4' : '';
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      streamRef.current = stream;
      chunksRef.current = [];
      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => { if (event.data?.size) chunksRef.current.push(event.data); };
      recorder.onstop = async () => {
        publishVoiceActive(false);
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || mimeType || 'audio/webm' });
        recorderRef.current = null;
        chunksRef.current = [];
        for (const track of stream.getTracks()) track.stop();
        streamRef.current = null;
        setRecording(false);
        if (!blob.size) return;
        setBusy(true);
        try {
          if (settings.chotuVoiceLock && !unlocked) {
            const verified = await chotuVerifyVoice(settings, blob);
            if (!verified.accepted) throw new Error(t(lang, 'chotu.voiceDenied'));
            setUnlocked(true);
          }
          const result = await chotuTranscribe(settings, blob);
          const transcript = String(result.transcript || '').trim();
          if (!transcript) throw new Error(t(lang, 'chotu.transcribeFailed'));
          setBusy(false);
          await sendMessage(transcript);
        } catch (error) {
          push('assistant', error.message || t(lang, 'chotu.transcribeFailed'));
          if (/fetch|reach|timed out|Chotu service/i.test(error.message || '')) setHealthState('offline');
          feedback.error();
        } finally {
          setBusy(false);
        }
      };
      recorder.start();
      publishVoiceActive(true);
      setRecording(true);
      feedback.mic();
    } catch (error) {
      setRecording(false);
      push('assistant', error?.name === 'NotAllowedError' ? t(lang, 'chotu.micBlocked') : t(lang, 'chotu.micUnsupported'));
      feedback.error();
    }
  }, [busy, recording, enabled, unlocked, settings, lang, push, sendMessage]);

  const stopRecording = () => {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
  };


  // Wake event from ChotuWake. The full-screen ChotuTakeover owns the wake
  // moment; only fall back to opening the inline panel if no takeover mounted.
  useEffect(() => {
    const onWake = () => {
      window.setTimeout(() => {
        if (document.querySelector('.chotu-takeover')) return;
        setOpen(true);
        window.setTimeout(() => startRecording(), 450);
      }, 60);
    };
    window.addEventListener('khatha:chotu-wake', onWake);
    return () => window.removeEventListener('khatha:chotu-wake', onWake);
  }, [startRecording]);

  useEffect(() => {
    const onListening = (event) => {
      setWakeListening(Boolean(event.detail?.active));
      setWakeStatus(String(event.detail?.status || ''));
    };
    window.addEventListener('khatha:chotu-listening', onListening);
    return () => window.removeEventListener('khatha:chotu-listening', onListening);
  }, []);

  useEffect(() => () => {
    try { recorderRef.current?.stop(); } catch { /* ignore */ }
    try { streamRef.current?.getTracks().forEach((track) => track.stop()); } catch { /* ignore */ }
  }, []);

  const enableChotu = () => {
    feedback.success();
    updateSettings({ chotuEnabled: true, chotuWakeEnabled: true });
    push('assistant', t(lang, 'chotu.wakeOn'));
  };

  const useAppVoice = () => {
    setOpen(false);
    onUseAppVoice?.();
  };

  if (route.name === 'chotu') return null;

  return (
    <>
      {open ? (
        <div className="chotu-orb-backdrop" onClick={() => setOpen(false)} aria-hidden="true" />
      ) : null}

      {open ? (
        <section className="chotu-panel" role="dialog" aria-modal="false" aria-label={t(lang, 'chotu.title')}>
          <header className="chotu-panel__head">
            <span className="chotu-panel__avatar" aria-hidden="true"><Sparkles size={18} /></span>
            <div className="chotu-panel__titles">
              <strong>{t(lang, 'chotu.title')}</strong>
              <span className="small muted">
                {!enabled
                  ? t(lang, 'chotu.notEnabled')
                  : healthState === 'offline'
                    ? t(lang, 'chotu.offline')
                    : healthState === 'ok'
                      ? t(lang, 'chotu.connected')
                      : t(lang, 'chotu.subtitle')}
              </span>
            </div>
            <button type="button" className="icon-btn" onClick={() => setOpen(false)} aria-label={t(lang, 'common.close')}>
              <X size={20} />
            </button>
          </header>

          <div className="chotu-panel__log" ref={logRef}>
            {log.map((entry, index) => (
              <div key={index} className={`chotu-msg chotu-msg--${entry.role}`}>
                <p>{entry.text}</p>
              </div>
            ))}
            {busy && !recording ? (
              <div className="chotu-msg chotu-msg--assistant"><p><Loader2 size={14} className="spin" /> {t(lang, 'chotu.thinking')}</p></div>
            ) : null}
            {recording ? (
              <div className="chotu-msg chotu-msg--assistant"><p>{t(lang, 'chotu.recording')}</p></div>
            ) : null}
          </div>

          {pending?.length ? (
            <div className="chotu-panel__pending">
              <strong>{t(lang, 'chotu.confirmTitle')}</strong>
              {pending.map((entry, index) => (
                <p key={index} className="small">
                  {entry.customer_name} · {entry.kind === 'payment' ? t(lang, 'chotu.payment') : t(lang, 'chotu.credit')} ·{' '}
                  <span className="num">{rupees(Math.round(Number(entry.amount) || 0))}</span>
                </p>
              ))}
              <button
                type="button"
                className="btn btn--primary btn--sm"
                disabled={busy}
                onClick={() => commitEntries(pending)}
              >
                <Check size={16} /> {t(lang, 'chotu.confirm')}
              </button>
            </div>
          ) : null}

          {!enabled ? (
            <div className="chotu-panel__actions">
              <button type="button" className="btn btn--primary btn--sm" onClick={enableChotu}>
                <Sparkles size={16} /> {t(lang, 'chotu.orbEnable')}
              </button>
              <button type="button" className="btn btn--secondary btn--sm" onClick={useAppVoice}>
                <Mic size={16} /> {t(lang, 'chotu.orbUseAppVoice')}
              </button>
            </div>
          ) : healthState === 'offline' ? (
            <div className="chotu-panel__actions">
              <p className="small muted">{t(lang, 'chotu.serviceHint')}</p>
              <button type="button" className="btn btn--secondary btn--sm" onClick={useAppVoice}>
                <Mic size={16} /> {t(lang, 'chotu.orbUseAppVoice')}
              </button>
            </div>
          ) : null}

          <form
            className="chotu-panel__form"
            onSubmit={(event) => { event.preventDefault(); sendMessage(); }}
          >
            <input
              ref={inputRef}
              className="plain-input"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder={t(lang, 'chotu.placeholder')}
              aria-label={t(lang, 'chotu.placeholder')}
              autoComplete="off"
              enterKeyHint="send"
            />
            {recording ? (
              <button type="button" className="icon-btn chotu-panel__mic is-recording" onClick={stopRecording} aria-label={t(lang, 'chotu.stop')}>
                <Square size={18} />
              </button>
            ) : (
              <button type="button" className="icon-btn chotu-panel__mic" onClick={startRecording} disabled={busy || !enabled} aria-label={t(lang, 'chotu.mic')}>
                <Mic size={19} />
              </button>
            )}
            <button type="submit" className="btn btn--primary btn--sm chotu-panel__send" disabled={busy || !draft.trim()}>
              <Send size={16} /> {t(lang, 'chotu.send')}
            </button>
          </form>
          <p className="chotu-panel__hint small muted">{t(lang, 'chotu.manualHint')}</p>
        </section>
      ) : null}

      <div className="chotu-orb-wrap">
        {wakeOn && !open ? (
          <button
            type="button"
            className={`chotu-orb__hint${wakeListening ? ' is-listening' : ''}${wakeStatus === 'blocked' || wakeStatus === 'unsupported' ? ' needs-tap' : ''}`}
            onClick={() => {
              try { window.dispatchEvent(new CustomEvent('khatha:chotu-rearm')); } catch { /* ignore */ }
            }}
            aria-label={t(lang, 'chotu.wakeHintLabel')}
          >
            {wakeListening
              ? t(lang, 'chotu.listeningForYou')
              : wakeStatus === 'unsupported'
                ? t(lang, 'chotu.wakeUnsupported')
                : wakeStatus === 'blocked'
                  ? t(lang, 'chotu.wakeTapToEnable')
                  : '“Hey Chotu”'}
          </button>
        ) : null}
        <button
          type="button"
          className={`chotu-orb${recording ? ' is-recording' : ''}`}
          onClick={() => { feedback.tap(); setOpen((value) => !value); }}
          aria-label={t(lang, 'chotu.orbOpen')}
          aria-expanded={open}
        >
          <Sparkles size={24} aria-hidden="true" />
        </button>
      </div>
    </>
  );
}
