import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Mic, Sparkles, X } from 'lucide-react';
import { useApp } from '../store.jsx';
import { t } from '../lib/i18n.js';
import { feedback } from '../lib/feedback.js';
import { rupees } from '../lib/format.js';
import { createRecognizer, speechRecognitionSupport, speakText, stopSpeaking } from '../lib/speech.js';
import { detectAnalyticsQuestion, answerAnalyticsQuestion } from '../lib/analyticsQa.js';
import { analyticsSentence } from './AnalyticsAnswer.jsx';
import {
  chotuAckCommit, chotuChat, chotuTranscribe, chotuVerifyVoice, ledgerSnapshot, publishVoiceActive
} from '../lib/chotu.js';

/**
 * Full-screen "Hey Chotu" takeover. Wake fires a short chime + a haldi edge
 * blink (twice, <600ms; steady glow under prefers-reduced-motion), then this
 * takes over: a large orb reacting to mic volume, big live transcript, and
 * visibly distinct states — listening, checking your voice, thinking,
 * speaking, needs confirmation, done, not recognised. "Band karo"/cancel,
 * Escape or a tap closes it and returns to the page it woke on.
 * While open it publishes voice-active so the wake listener pauses (one
 * recogniser at a time) and resumes it on close.
 */

const SESSION_KEY = 'ks-chotu-session-v1';
const CLOSE_RE = /(band\s*karo|band\s*karlo|cancel|stop|exit|quit|good\s*bye|bye(?:\s+chotu)?|that'?s\s+all|bas\s+karo|enough|बंद करो|बन्द करो|रद्द करो|स्टॉप|बस|ಬಂದ್|ನಿಲ್ಲಿಸಿ|ಸಾಕು)/i;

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

function chime() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const notes = [880, 1318.5];
    notes.forEach((freq, index) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const at = ctx.currentTime + index * 0.12;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.12, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.22);
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.25);
    });
    window.setTimeout(() => ctx.close().catch(() => {}), 800);
  } catch { /* audio unavailable — visual cue still works */ }
}

const normalise = (value) => String(value || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

export default function ChotuTakeover({ onUseAppVoice }) {
  const {
    settings, customers, events, totals, append, undo, addCustomer, sendReceipt, notify
  } = useApp();
  const lang = settings.language;
  const enabled = Boolean(settings.chotuEnabled);

  const [open, setOpen] = useState(false);
  const [stateName, setStateName] = useState('listening');
  const [transcript, setTranscript] = useState('');
  const [reply, setReply] = useState('');
  const [pending, setPending] = useState(null);
  const [showEdges, setShowEdges] = useState(false);
  const [waking, setWaking] = useState(false);
  const [unlocked, setUnlocked] = useState(!settings.chotuVoiceLock);
  const [sessionId] = useState(sessionIdForEndpoint);

  const orbRef = useRef(null);
  const recognizerRef = useRef(null);
  const recorderRef = useRef(null);
  const streamRef = useRef(null);
  const audioCtxRef = useRef(null);
  const rafRef = useRef(null);
  const closeTimerRef = useRef(null);
  const followUpTimerRef = useRef(null);
  const idleTimerRef = useRef(null);
  const wakeFxTimerRef = useRef(null);
  const openRef = useRef(false);
  const turnsRef = useRef(0);
  const beginCaptureRef = useRef(null);
  openRef.current = open;
  const stateRef = useRef(stateName);
  stateRef.current = stateName;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const unlockedRef = useRef(unlocked);
  unlockedRef.current = unlocked;

  const cleanupCapture = useCallback(() => {
    try { recognizerRef.current?.stop?.(); } catch { /* ignore */ }
    recognizerRef.current = null;
    try {
      if (recorderRef.current && recorderRef.current.state !== 'inactive') recorderRef.current.stop();
    } catch { /* ignore */ }
    recorderRef.current = null;
    try { streamRef.current?.getTracks().forEach((track) => track.stop()); } catch { /* ignore */ }
    streamRef.current = null;
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    try { audioCtxRef.current?.close(); } catch { /* ignore */ }
    audioCtxRef.current = null;
  }, []);

  const close = useCallback(() => {
    openRef.current = false;
    cleanupCapture();
    stopSpeaking();
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    if (followUpTimerRef.current) clearTimeout(followUpTimerRef.current);
    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    if (wakeFxTimerRef.current) clearTimeout(wakeFxTimerRef.current);
    followUpTimerRef.current = null;
    idleTimerRef.current = null;
    wakeFxTimerRef.current = null;
    turnsRef.current = 0;
    setWaking(false);
    publishVoiceActive(false);
    setOpen(false);
    setPending(null);
    // Resume the wake listener for the next "Hey Chotu".
    try { window.dispatchEvent(new CustomEvent('khatha:chotu-takeover-closed')); } catch { /* ignore */ }
  }, [cleanupCapture]);

  const matchCustomer = useCallback((entry, localCustomers) => {
    const byId = localCustomers.find((customer) => String(customer.id) === String(entry.customer_id));
    if (byId) return byId;
    const query = normalise(entry.customer_name);
    if (!query) return null;
    const exact = localCustomers.filter((customer) =>
      [customer.name, ...(customer.aliases || [])].map(normalise).includes(query));
    return exact.length === 1 ? exact[0] : null;
  }, []);

  const commitEntries = useCallback(async (entries, activeSession) => {
    const prepared = (entries || []).map((entry) => ({
      name: String(entry.customer_name || '').trim(),
      amount: Math.round(Number(entry.amount)),
      kind: entry.kind === 'payment' ? 'payment' : 'credit'
    }));
    if (!prepared.length || prepared.some((e) => !e.name || !Number.isInteger(e.amount) || e.amount <= 0)) {
      throw new Error(t(lang, 'chotu.invalidEntries'));
    }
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
        if (entry.kind === 'credit' && settingsRef.current.receiptsEnabled) {
          try { sendReceipt({ customerId: customer.id, amount: entry.amount }); } catch { /* never block */ }
        }
      }
      const ack = await chotuAckCommit(settingsRef.current, activeSession);
      setPending(null);
      return ack.reply || prepared.map((e) => `${e.name} · ${rupees(e.amount)}`).join(', ');
    } catch (error) {
      for (const eventId of appended.reverse()) {
        try { undo(eventId, 'Chotu commit failed'); } catch { /* best effort */ }
      }
      throw error;
    }
  }, [addCustomer, append, customers, lang, matchCustomer, sendReceipt, undo]);

  // Gemini/Siri-style conversation: after answering, keep the takeover open and
  // listen again for follow-up questions instead of closing or navigating away.
  const scheduleFollowUp = useCallback((delay = 550, { resetIdle = true } = {}) => {
    if (!openRef.current) return;
    if (followUpTimerRef.current) clearTimeout(followUpTimerRef.current);
    if (resetIdle) {
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
      idleTimerRef.current = setTimeout(() => { if (openRef.current) close(); }, 30000);
    }
    followUpTimerRef.current = setTimeout(() => {
      followUpTimerRef.current = null;
      if (!openRef.current) return;
      beginCaptureRef.current?.({ keepReply: true });
    }, delay);
  }, [close]);

  const finishWithReply = useCallback(async (text, { entries = null, session = sessionId, holdMs = 1800, followUp = true } = {}) => {
    setReply(text);
    if (entries?.length) {
      // Service already confirmed via voice ("awaiting_local_commit") is handled by caller.
      setPending(entries);
      setStateName('confirm');
      return;
    }
    setStateName('speaking');
    await speakText(text, lang).catch(() => {});
    if (!openRef.current) return;
    setStateName('done');
    if (followUp) scheduleFollowUp(600);
    else closeTimerRef.current = setTimeout(() => close(), holdMs);
  }, [close, lang, scheduleFollowUp, sessionId]);

  const handleCommand = useCallback(async (rawText) => {
    const text = String(rawText || '').trim();
    if (!text) {
      if (turnsRef.current > 0) { scheduleFollowUp(600, { resetIdle: false }); return; }
      setStateName('not-recognised');
      setReply(t(lang, 'chotu.notRecognised'));
      closeTimerRef.current = setTimeout(() => close(), 2200);
      return;
    }
    if (CLOSE_RE.test(text)) {
      close();
      return;
    }
    if (followUpTimerRef.current) { clearTimeout(followUpTimerRef.current); followUpTimerRef.current = null; }
    if (idleTimerRef.current) { clearTimeout(idleTimerRef.current); idleTimerRef.current = null; }
    turnsRef.current += 1;
    setTranscript(text);
    setStateName('thinking');
    try {
      // Deterministic analytics first: never let a total/hisaab question fall through
      // to the LLM and get misread as a customer balance entry.
      const analyticsQ = detectAnalyticsQuestion(text, { customers });
      if (analyticsQ) {
        const answer = analyticsSentence(lang, answerAnalyticsQuestion(analyticsQ, { events, customers, now: Date.now() }));
        await finishWithReply(answer, { holdMs: 15000 });
        notify(t(lang, 'analytics.title'), 'ok');
        return;
      }
      const payload = await chotuChat(settingsRef.current, {
        sessionId,
        message: text,
        language: lang,
        ledger: ledgerSnapshot(customers, events, totals)
      });
      const result = payload.result || {};
      const entries = Array.isArray(result.pending_entries) ? result.pending_entries : [];
      const answer = result.speak_text || result.reply || t(lang, 'chotu.noReply');
      if (entries.length && result.status === 'awaiting_local_commit') {
        setReply(answer);
        setStateName('speaking');
        await speakText(answer, lang).catch(() => {});
        const changed = await commitEntries(entries, payload.session_id || sessionId);
        setReply(changed || answer);
        setStateName('done');
        notify(t(lang, 'chotu.committed'), 'ok');
        scheduleFollowUp(700);
        return;
      }
      await finishWithReply(answer, { entries: entries.length ? entries : null });
      if (!entries.length) notify(answer, 'ok');
    } catch (error) {
      setReply(error?.message || t(lang, 'chotu.transcribeFailed'));
      setStateName('not-recognised');
      scheduleFollowUp(1400);
    }
  }, [close, commitEntries, customers, events, finishWithReply, lang, notify, scheduleFollowUp, sessionId, totals]);

  const startVolumeOrb = useCallback(async () => {
    try {
      if (streamRef.current) {
        try { streamRef.current.getTracks().forEach((track) => track.stop()); } catch { /* ignore */ }
        streamRef.current = null;
      }
      if (audioCtxRef.current) {
        try { audioCtxRef.current.close(); } catch { /* ignore */ }
        audioCtxRef.current = null;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }
      });
      streamRef.current = stream;
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return stream;
      const ctx = new Ctx();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        if (stateRef.current !== 'listening' && stateRef.current !== 'checking') return;
        analyser.getByteFrequencyData(data);
        const level = data.reduce((sum, v) => sum + v, 0) / Math.max(1, data.length) / 255;
        if (orbRef.current) {
          orbRef.current.style.transform = `scale(${(1 + level * 0.45).toFixed(3)})`;
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
      return stream;
    } catch {
      return null; // CSS pulse still animates the orb
    }
  }, []);

  const startRecorderPath = useCallback(async () => {
    // Voice-lock / no-SR path: record audio, verify if needed, transcribe via service.
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setStateName('not-recognised');
      setReply(t(lang, 'chotu.micUnsupported'));
      return;
    }
    try {
      const stream = streamRef.current || await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }
      });
      const supported = typeof MediaRecorder.isTypeSupported === 'function';
      const mimeType = supported && MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : supported && MediaRecorder.isTypeSupported('audio/mp4') ? 'audio/mp4' : '';
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      recorderRef.current = recorder;
      const chunks = [];
      recorder.ondataavailable = (event) => { if (event.data?.size) chunks.push(event.data); };
      recorder.onstop = async () => {
        recorderRef.current = null;
        const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || 'audio/webm' });
        if (!blob.size) return;
        if (settingsRef.current.chotuVoiceLock && !unlockedRef.current) {
          setStateName('checking');
          try {
            const verified = await chotuVerifyVoice(settingsRef.current, blob);
            if (!verified.accepted) {
              setStateName('not-recognised');
              setReply(t(lang, 'chotu.voiceDenied'));
              closeTimerRef.current = setTimeout(() => close(), 2400);
              return;
            }
            setUnlocked(true);
          } catch (error) {
            setStateName('not-recognised');
            setReply(error?.message || t(lang, 'chotu.voiceDenied'));
            closeTimerRef.current = setTimeout(() => close(), 2400);
            return;
          }
        }
        setStateName('thinking');
        try {
          const result = await chotuTranscribe(settingsRef.current, blob);
          await handleCommand(String(result.transcript || '').trim());
        } catch (error) {
          setStateName('not-recognised');
          setReply(error?.message || t(lang, 'chotu.transcribeFailed'));
          closeTimerRef.current = setTimeout(() => close(), 2600);
        }
      };
      recorder.start();
      setStateName('listening');
    } catch (error) {
      setStateName('not-recognised');
      setReply(error?.name === 'NotAllowedError' ? t(lang, 'chotu.micBlocked') : t(lang, 'chotu.micUnsupported'));
      closeTimerRef.current = setTimeout(() => close(), 2600);
    }
  }, [close, handleCommand, lang, t]);

  const beginCapture = useCallback(async ({ keepReply = false } = {}) => {
    if (followUpTimerRef.current) { clearTimeout(followUpTimerRef.current); followUpTimerRef.current = null; }
    setTranscript('');
    if (!keepReply) setReply('');
    setPending(null);
    setStateName('listening');
    const needsRecorder = settingsRef.current.chotuVoiceLock && !unlockedRef.current;
    if (needsRecorder || !speechRecognitionSupport()) {
      await startVolumeOrb().catch(() => null);
      await startRecorderPath();
      return;
    }
    // Live-transcript path (browser speech), volume orb from the same mic.
    startVolumeOrb().catch(() => null);
    let finalText = '';
    try {
      const recognizer = createRecognizer({
        lang,
        onInterim: (text) => setTranscript(text),
        onFinal: (text) => { finalText = text; },
        onEnd: () => {
          if (finalText.trim()) handleCommand(finalText);
          else if (stateRef.current === 'listening') {
            if (turnsRef.current > 0) {
              // Follow-up window: silence just re-arms the mic until the idle timeout.
              scheduleFollowUp(700, { resetIdle: false });
            } else {
              setStateName('not-recognised');
              setReply(t(lang, 'chotu.notRecognised'));
              closeTimerRef.current = setTimeout(() => close(), 2200);
            }
          }
        },
        onError: () => {
          if (!finalText.trim() && stateRef.current === 'listening') {
            // Speech service unavailable (headless/offline): fall back to recording.
            startRecorderPath().catch(() => {});
          }
        }
      });
      recognizerRef.current = recognizer;
      recognizer?.start?.();
    } catch {
      await startRecorderPath();
    }
  }, [close, handleCommand, lang, scheduleFollowUp, startRecorderPath, startVolumeOrb]);
  beginCaptureRef.current = beginCapture;

  // Wake event → chime, edge blink, takeover. Pauses the wake listener while open.
  useEffect(() => {
    const onWake = () => {
      if (!settingsRef.current.chotuEnabled) return;
      openRef.current = true;
      turnsRef.current = 0;
      if (followUpTimerRef.current) clearTimeout(followUpTimerRef.current);
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
      followUpTimerRef.current = null;
      idleTimerRef.current = null;
      publishVoiceActive(true);
      chime();
      feedback.mic();
      setShowEdges(true);
      setWaking(true);
      if (wakeFxTimerRef.current) clearTimeout(wakeFxTimerRef.current);
      window.setTimeout(() => setShowEdges(false), 600);
      wakeFxTimerRef.current = window.setTimeout(() => {
        wakeFxTimerRef.current = null;
        setWaking(false);
      }, 950);
      setOpen(true);
      setTranscript('');
      setReply('');
      setPending(null);
      setStateName('listening');
      // Small gap so the wake recognizer fully releases the mic before we listen.
      window.setTimeout(() => { if (openRef.current) beginCapture(); }, 140);
    };
    window.addEventListener('khatha:chotu-wake', onWake);
    return () => window.removeEventListener('khatha:chotu-wake', onWake);
  }, [beginCapture]);

  // Escape / tap-outside close; stop capture on unmount.
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      cleanupCapture();
    };
  }, [open, close, cleanupCapture]);

  useEffect(() => () => {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    if (followUpTimerRef.current) clearTimeout(followUpTimerRef.current);
    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    if (wakeFxTimerRef.current) clearTimeout(wakeFxTimerRef.current);
    cleanupCapture();
  }, [cleanupCapture]);

  if (!open) return null;

  const stateLabel = {
    listening: t(lang, 'voice.listening'),
    checking: t(lang, 'chotu.checkingVoice'),
    thinking: t(lang, 'chotu.thinking'),
    speaking: t(lang, 'chotu.speaking'),
    confirm: t(lang, 'chotu.confirmTitle'),
    done: t(lang, 'chotu.committed'),
    'not-recognised': t(lang, 'chotu.notRecognised')
  }[stateName] || t(lang, 'voice.listening');

  return (
    <div
      className="chotu-takeover"
      data-state={stateName}
      role="dialog"
      aria-modal="true"
      aria-label={t(lang, 'chotu.title')}
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}
    >
      {showEdges ? <div className="chotu-takeover__edges" aria-hidden="true" /> : null}
      {waking ? (
        <div className="chotu-takeover__flash" aria-hidden="true">
          <div className="chotu-takeover__flash-text">
            <span className="chotu-takeover__flash-dot" />
            {t(lang, 'chotu.wakeHeard')}
          </div>
        </div>
      ) : null}
      <button type="button" className="icon-btn chotu-takeover__close" onClick={close} aria-label={t(lang, 'common.close')}>
        <X size={22} />
      </button>

      <div className="chotu-takeover__orb-wrap">
        <div ref={orbRef} className={`chotu-takeover__orb is-${stateName}`} aria-hidden="true">
          <Sparkles size={54} />
        </div>
      </div>

      <p className="chotu-takeover__state" role="status">{stateLabel}</p>

      {transcript ? <p className="chotu-takeover__transcript">“{transcript}”</p> : null}

      {stateName === 'confirm' && pending?.length ? (
        <div className="chotu-takeover__confirm">
          {pending.map((entry, index) => (
            <p key={index}>
              {entry.customer_name} · {entry.kind === 'payment' ? t(lang, 'chotu.payment') : t(lang, 'chotu.credit')} ·{' '}
              <span className="num">{rupees(Math.round(Number(entry.amount) || 0))}</span>
            </p>
          ))}
          <div className="chotu-takeover__confirm-actions">
            <button type="button" className="btn btn--secondary btn--lg" onClick={close}>
              <X size={18} /> {t(lang, 'common.close')}
            </button>
            <button
              type="button"
              className="btn btn--primary btn--lg"
              onClick={async () => {
                setStateName('thinking');
                try {
                  const changed = await commitEntries(pending, sessionId);
                  setReply(changed);
                  setStateName('done');
                  notify(t(lang, 'chotu.committed'), 'ok');
                  scheduleFollowUp(700);
                } catch (error) {
                  setReply(error?.message || t(lang, 'chotu.commitFailed'));
                  setStateName('not-recognised');
                }
              }}
            >
              <Check size={18} /> {t(lang, 'chotu.confirm')}
            </button>
          </div>
        </div>
      ) : reply ? (
        <p className="chotu-takeover__reply">{reply}</p>
      ) : null}

      {stateName === 'not-recognised' && onUseAppVoice ? (
        <button
          type="button"
          className="btn btn--secondary btn--lg"
          onClick={() => { close(); onUseAppVoice?.(); }}
        >
          <Mic size={18} /> {t(lang, 'chotu.orbUseAppVoice')}
        </button>
      ) : null}

      <p className="chotu-takeover__hint small">{t(lang, 'chotu.closeHint')}</p>
    </div>
  );
}
