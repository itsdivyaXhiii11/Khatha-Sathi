import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Bot, Check, Loader2, Mic, RefreshCw, ShieldCheck, Square, Volume2, X } from 'lucide-react';
import { useApp } from '../store.jsx';
import { t } from '../lib/i18n.js';
import { feedback } from '../lib/feedback.js';
import { navigate } from '../lib/router.js';
import { speakText } from '../lib/speech.js';
import { createWakePhraseListener, wakePhraseSupported } from '../lib/wake.js';
import { analyticsSentence } from '../components/AnalyticsAnswer.jsx';
import { detectAnalyticsQuestion, answerAnalyticsQuestion } from '../lib/analyticsQa.js';
import {
  DEFAULT_CHOTU_ENDPOINT,
  chotuAckCommit,
  chotuChat,
  chotuEndpoint,
  chotuEnrollVoice,
  chotuHealth,
  chotuSpeak,
  chotuTranscribe,
  chotuVerifyVoice,
  chotuVoiceStatus,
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

function normalise(value) {
  return String(value || '').toLocaleLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

async function recordOnce(durationMs = 2_800) {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    throw new Error('recording-unsupported');
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }
  });
  const supported = typeof MediaRecorder.isTypeSupported === 'function';
  const mimeType = supported && MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
    ? 'audio/webm;codecs=opus'
    : supported && MediaRecorder.isTypeSupported('audio/mp4')
      ? 'audio/mp4'
      : '';
  const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
  const chunks = [];
  recorder.ondataavailable = (event) => { if (event.data?.size) chunks.push(event.data); };
  const stopped = new Promise((resolve, reject) => {
    recorder.onstop = () => {
      for (const track of stream.getTracks()) track.stop();
      resolve(new Blob(chunks, { type: recorder.mimeType || mimeType || 'audio/webm' }));
    };
    recorder.onerror = () => {
      for (const track of stream.getTracks()) track.stop();
      reject(new Error('recording-failed'));
    };
  });
  recorder.start();
  await new Promise((resolve) => setTimeout(resolve, durationMs));
  if (recorder.state !== 'inactive') recorder.stop();
  return stopped;
}

export default function Chotu({ lang }) {
  const {
    settings, customers, events, totals, append, undo, addCustomer, sendReceipt, notify
  } = useApp();
  const enabled = Boolean(settings.chotuEnabled);
  const [health, setHealth] = useState({ state: 'checking' });
  const [voice, setVoice] = useState(null);
  const [log, setLog] = useState([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [pending, setPending] = useState(null);
  const [unlocked, setUnlocked] = useState(!settings.chotuVoiceLock);
  const [note, setNote] = useState('');
  const [appVoiceActive, setAppVoiceActive] = useState(Boolean(typeof window !== 'undefined' && window.__ksVoiceActive));
  const [sessionId] = useState(sessionIdForEndpoint);
  const logRef = useRef(null);
  const commandRef = useRef(null);
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const streamRef = useRef(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setHealth({ state: 'checking' });
    chotuHealth(settings)
      .then((data) => {
        if (cancelled) return;
        setHealth({ state: 'ok', data });
        if (data.configured?.voice_profile || data.configured?.speaker_model) {
          chotuVoiceStatus(settings).then((status) => { if (!cancelled) setVoice(status); }).catch(() => {});
        }
      })
      .catch((error) => { if (!cancelled) setHealth({ state: 'offline', error: error.message }); });
    return () => { cancelled = true; };
  }, [enabled, settings.chotuEndpoint, settings]);

  useEffect(() => {
    logRef.current?.scrollTo?.({ top: logRef.current.scrollHeight, behavior: 'smooth' });
  }, [log, busy]);

  useEffect(() => {
    const onVoiceState = (event) => setAppVoiceActive(Boolean(event.detail?.active));
    window.addEventListener('khatha:voice-state', onVoiceState);
    return () => window.removeEventListener('khatha:voice-state', onVoiceState);
  }, []);

  useEffect(() => {
    if (!settings.chotuVoiceLock) setUnlocked(true);
  }, [settings.chotuVoiceLock]);

  const push = useCallback((role, text, extra = {}) => {
    setLog((current) => [...current.slice(-40), {
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      role,
      text,
      ...extra
    }]);
  }, []);

  const refreshHealth = useCallback(async () => {
    setHealth({ state: 'checking' });
    try {
      const data = await chotuHealth(settings);
      setHealth({ state: 'ok', data });
      chotuVoiceStatus(settings).then(setVoice).catch(() => {});
      feedback.success();
    } catch (error) {
      setHealth({ state: 'offline', error: error.message });
      feedback.error();
    }
  }, [settings]);

  const speakReply = useCallback(async (text) => {
    if (!text) return;
    try {
      const blob = await chotuSpeak(settings, text, lang);
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.onended = () => URL.revokeObjectURL(url);
      audio.onerror = () => URL.revokeObjectURL(url);
      await audio.play();
    } catch {
      try { await speakText(text, lang); } catch { /* optional */ }
    }
  }, [settings, lang]);

  const matchCustomer = (entry, localCustomers) => {
    const byId = localCustomers.find((customer) => String(customer.id) === String(entry.customer_id));
    if (byId) return byId;
    const query = normalise(entry.customer_name);
    if (!query) return null;
    const exact = localCustomers.filter((customer) => {
      const names = [customer.name, ...(customer.aliases || [])].map(normalise);
      return names.includes(query);
    });
    return exact.length === 1 ? exact[0] : null;
  };

  async function commitEntries(entries, { activeSession = sessionId, auto = false } = {}) {
    if (!Array.isArray(entries) || !entries.length) return;
    const prepared = entries.map((entry) => ({
      name: String(entry.customer_name || '').trim(),
      amount: Math.round(Number(entry.amount)),
      kind: entry.kind === 'payment' ? 'payment' : 'credit'
    }));
    if (prepared.some((entry) => !entry.name || !Number.isInteger(entry.amount) || entry.amount <= 0)) {
      throw new Error(t(lang, 'chotu.invalidEntries'));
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
          note: auto ? 'Confirmed by voice with Chotu' : 'Confirmed with Chotu'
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
      speakReply(ack.reply || t(lang, 'chotu.committed'));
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
  }

  const sendMessage = useCallback(async (textOverride) => {
    const message = String(textOverride ?? draft).trim();
    if (!message || busy) return;
    if (settings.chotuVoiceLock && !unlocked) {
      push('assistant', t(lang, 'chotu.verifyFirst'));
      return;
    }
    if (!enabled) {
      push('assistant', t(lang, 'chotu.enableHint'));
      return;
    }
    setDraft('');
    setBusy(true);
    push('user', message);
    try {
      // Deterministic analytics first so total/hisaab questions are never sent to
      // the LLM as a customer-balance lookup.
      const localQ = detectAnalyticsQuestion(message, { customers });
      if (localQ) {
        const localResult = answerAnalyticsQuestion(localQ, { events, customers, now: Date.now() });
        const sentence = analyticsSentence(lang, localResult);
        push('assistant', sentence);
        speakReply(sentence);
        setHealth({ state: health.data ? 'ok' : health.state, data: health.data });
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
      setPending(entries.length ? entries : null);
      if (entries.length && result.status === 'awaiting_local_commit') {
        await commitEntries(entries, { activeSession: payload.session_id, auto: true });
      } else if (result.speak_text || result.reply) {
        speakReply(result.speak_text || result.reply);
      }
      setHealth({ state: 'ok', data: health.data });
    } catch (error) {
      // Offline fallback: the same deterministic analytics engine as Ask/voice,
      // so Chotu still answers analytics questions with the local service down.
      const localQ = detectAnalyticsQuestion(message, { customers });
      if (localQ) {
        const localResult = answerAnalyticsQuestion(localQ, { events, customers, now: Date.now() });
        const sentence = analyticsSentence(lang, localResult);
        push('assistant', sentence);
        speakReply(sentence);
        setHealth({ state: 'offline', error: error?.message || '' });
        return;
      }
      const message2 = error?.message || t(lang, 'chotu.transcribeFailed');
      push('assistant', message2);
      if (/fetch|reach|timed out/i.test(message2)) setHealth({ state: 'offline', error: message2 });
      feedback.error();
    } finally {
      setBusy(false);
    }
  }, [draft, busy, settings, unlocked, lang, enabled, sessionId, customers, events, totals, health.data, push, speakReply]);

  const startRecording = useCallback(async () => {
    if (busy || recording || recorderRef.current) return;
    if (settings.chotuVoiceLock && !unlocked) {
      push('assistant', t(lang, 'chotu.verifyFirst'));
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
        : supported && MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : '';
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
        setNote(t(lang, 'chotu.thinking'));
        try {
          if (settings.chotuVoiceLock && !unlocked) {
            const verified = await chotuVerifyVoice(settings, blob);
            if (!verified.accepted) throw new Error(t(lang, 'chotu.voiceDenied'));
            setUnlocked(true);
            setNote(t(lang, 'chotu.verified'));
          }
          const result = await chotuTranscribe(settings, blob);
          const transcript = String(result.transcript || '').trim();
          if (!transcript) throw new Error(t(lang, 'chotu.transcribeFailed'));
          setBusy(false);
          await sendMessage(transcript);
          return;
        } catch (error) {
          push('assistant', error.message || t(lang, 'chotu.transcribeFailed'));
          feedback.error();
        } finally {
          setBusy(false);
          setNote('');
        }
      };
      recorder.start();
      publishVoiceActive(true);
      setRecording(true);
      setNote(t(lang, 'chotu.recording'));
      feedback.mic();
    } catch (error) {
      setRecording(false);
      setNote('');
      push('assistant', error?.name === 'NotAllowedError' ? t(lang, 'chotu.micBlocked') : t(lang, 'chotu.micUnsupported'));
      feedback.error();
    }
  }, [busy, recording, settings, unlocked, lang, push, sendMessage]);

  commandRef.current = startRecording;

  const stopRecording = () => {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
  };

  useEffect(() => {
    let wake = false;
    try {
      wake = window.sessionStorage.getItem('ks-chotu-wake') === '1';
      if (wake) window.sessionStorage.removeItem('ks-chotu-wake');
    } catch { /* private mode */ }
    if (!wake || !enabled) return undefined;
    const timer = setTimeout(() => commandRef.current?.(), 700);
    return () => clearTimeout(timer);
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !settings.chotuWakeEnabled || !wakePhraseSupported() || recording || busy || pending || appVoiceActive) return undefined;
    const listener = createWakePhraseListener({
      language: lang,
      onWake: () => {
        notify(t(lang, 'chotu.wakeHeard'), 'ok');
        commandRef.current?.();
      },
      onError: (error) => {
        if (error === 'not-allowed' || error === 'service-not-allowed') notify(t(lang, 'chotu.micBlocked'), 'error');
      }
    });
    listener.start();
    return () => listener.stop();
  }, [enabled, settings.chotuWakeEnabled, lang, recording, busy, pending, appVoiceActive, notify]);

  const verifyVoice = async () => {
    if (busy) return;
    setBusy(true);
    setNote(t(lang, 'chotu.verifying'));
    try {
      const blob = await recordOnce(2_600);
      const result = await chotuVerifyVoice(settings, blob);
      setUnlocked(Boolean(result.accepted));
      push('assistant', result.accepted
        ? `${t(lang, 'chotu.verified')} (${Math.round(result.score * 100)}%)`
        : `${t(lang, 'chotu.voiceDenied')} (${Math.round(result.score * 100)}%)`);
      feedback[result.accepted ? 'success' : 'error']();
    } catch (error) {
      push('assistant', error.message || t(lang, 'chotu.verifyFailed'));
      feedback.error();
    } finally {
      setBusy(false);
      setNote('');
    }
  };

  const enrollVoice = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const samples = [];
      for (let index = 0; index < 3; index += 1) {
        setNote(t(lang, 'chotu.enrolling', { count: index + 1 }));
        samples.push(await recordOnce(2_600));
      }
      await chotuEnrollVoice(settings, samples);
      const status = await chotuVoiceStatus(settings);
      setVoice(status);
      setUnlocked(true);
      push('assistant', t(lang, 'chotu.enrolled'));
      notify(t(lang, 'chotu.enrolled'), 'ok');
      feedback.success();
    } catch (error) {
      push('assistant', error.message || t(lang, 'chotu.enrollFailed'));
      feedback.error();
    } finally {
      setBusy(false);
      setNote('');
    }
  };

  const cancelPending = async () => {
    if (busy) return;
    setPending(null);
    setBusy(true);
    try {
      await sendMessage('cancel');
    } finally {
      setBusy(false);
    }
  };

  if (!enabled) {
    return (
      <div className="screen chotu-screen">
        <header className="screen__top">
          <button type="button" className="icon-btn" onClick={() => navigate('/settings')} aria-label={t(lang, 'common.back')}>
            <ArrowLeft size={22} />
          </button>
          <div><h1>{t(lang, 'chotu.title')}</h1><p className="small muted">{t(lang, 'chotu.subtitle')}</p></div>
        </header>
        <section className="settings-card">
          <h2><Bot size={18} /> {t(lang, 'chotu.notEnabled')}</h2>
          <p className="small muted">{t(lang, 'chotu.enableHint')}</p>
          <button type="button" className="btn btn--primary" onClick={() => navigate('/settings')}>{t(lang, 'chotu.openSettings')}</button>
        </section>
      </div>
    );
  }

  const connected = health.state === 'ok';
  const woke = settings.chotuWakeEnabled;

  return (
    <div className="screen chotu-screen">
      <header className="screen__top">
        <button type="button" className="icon-btn" onClick={() => navigate('/')} aria-label={t(lang, 'common.back')}>
          <ArrowLeft size={22} />
        </button>
        <div className="chotu-heading">
          <div className="chotu-avatar"><Bot size={24} /></div>
          <div>
            <h1>{t(lang, 'chotu.title')}</h1>
            <p className="small muted">{t(lang, 'chotu.subtitle')}</p>
          </div>
        </div>
        <button type="button" className="icon-btn" onClick={refreshHealth} aria-label={t(lang, 'chotu.check')}>
          <RefreshCw size={19} />
        </button>
      </header>

      <section className={`chotu-status ${connected ? 'is-ok' : 'is-offline'}`}>
        <span className="chotu-status__dot" />
        <div>
          <strong>{connected ? t(lang, 'chotu.connected') : t(lang, 'chotu.offline')}</strong>
          <p className="small">{connected ? chotuEndpoint(settings) : t(lang, 'chotu.serviceHint')}</p>
        </div>
      </section>

      {woke && wakePhraseSupported() ? (
        <div className="chotu-wake-chip"><Mic size={14} /> {t(lang, 'chotu.wakeOn')} · {t(lang, 'chotu.wakeHint')}</div>
      ) : null}
      {!wakePhraseSupported() ? (
        <p className="small muted chotu-wake-unsupported">{t(lang, 'chotu.wakeUnsupported')}</p>
      ) : null}

      {settings.chotuVoiceLock ? (
        <section className="chotu-voice-row">
          <div>
            <strong><ShieldCheck size={16} /> {t(lang, 'chotu.voiceLock')}</strong>
            <p className="small muted">{unlocked ? t(lang, 'chotu.voiceUnlocked') : t(lang, 'chotu.voiceLocked')}</p>
          </div>
          <div className="chotu-voice-actions">
            {!unlocked ? <button type="button" className="btn btn--secondary btn--sm" onClick={verifyVoice} disabled={busy}>{t(lang, 'chotu.verify')}</button> : null}
            <button type="button" className="btn btn--secondary btn--sm" onClick={enrollVoice} disabled={busy}>{t(lang, 'chotu.enroll')}</button>
          </div>
        </section>
      ) : null}

      <section className="chotu-log" ref={logRef} aria-live="polite">
        <div className="chotu-bubble chotu-bubble--assistant">
          <Bot size={17} />
          <p>{t(lang, 'chotu.greeting')}</p>
        </div>
        {log.map((entry) => (
          <div key={entry.id} className={`chotu-bubble chotu-bubble--${entry.role}`}>
            {entry.role === 'assistant' ? <Bot size={17} /> : null}
            <p>{entry.text}</p>
            {entry.role === 'assistant' && entry.status === 'awaiting_confirmation' ? <span className="tiny muted">{t(lang, 'chotu.needsYes')}</span> : null}
          </div>
        ))}
        {busy ? <div className="chotu-bubble chotu-bubble--assistant is-thinking"><Loader2 size={16} className="spin" /><p>{note || t(lang, 'chotu.thinking')}</p></div> : null}
      </section>

      {pending?.length ? (
        <section className="chotu-pending" aria-label={t(lang, 'chotu.confirmTitle')}>
          <h2>{t(lang, 'chotu.confirmTitle')}</h2>
          <ul>
            {pending.map((entry, index) => (
              <li key={`${entry.customer_name}-${index}`}>
                <span>{entry.customer_name}</span>
                <span className={`chotu-kind chotu-kind--${entry.kind}`}>{t(lang, entry.kind === 'payment' ? 'chotu.payment' : 'chotu.credit')}</span>
                <strong className="num">₹{Math.round(Number(entry.amount) || 0)}</strong>
              </li>
            ))}
          </ul>
          <div className="chotu-pending__actions">
            <button type="button" className="btn btn--secondary" onClick={cancelPending} disabled={busy}><X size={16} /> {t(lang, 'common.cancel')}</button>
            <button type="button" className="btn btn--primary" onClick={() => commitEntries(pending)} disabled={busy}><Check size={16} /> {t(lang, 'chotu.confirm')}</button>
          </div>
        </section>
      ) : null}

      <form className="chotu-compose" onSubmit={(event) => { event.preventDefault(); sendMessage(); }}>
        <input
          className="plain-input"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={t(lang, 'chotu.placeholder')}
          maxLength={600}
          disabled={busy}
        />
        <button type="submit" className="btn btn--primary btn--sm" disabled={busy || !draft.trim()}>{t(lang, 'chotu.send')}</button>
      </form>

      <div className="chotu-mic-row">
        <button
          type="button"
          className={`chotu-mic${recording ? ' is-recording' : ''}`}
          onClick={recording ? stopRecording : startRecording}
          disabled={busy && !recording}
          aria-label={recording ? t(lang, 'chotu.stop') : t(lang, 'chotu.mic')}
        >
          {recording ? <Square size={24} /> : <Mic size={26} />}
        </button>
        <div>
          <strong>{recording ? t(lang, 'chotu.recording') : t(lang, 'chotu.mic')}</strong>
          <p className="small muted">{note || t(lang, 'chotu.manualHint')}</p>
        </div>
      </div>

      <p className="tiny muted chotu-privacy"><Volume2 size={13} /> {t(lang, 'chotu.localOnly')}</p>
      {!connected ? (
        <section className="chotu-help">
          <strong>{t(lang, 'chotu.startTitle')}</strong>
          <code>./scripts/setup-chotu.sh</code>
          <code>./scripts/start-chotu.sh</code>
          <p className="small muted">{t(lang, 'chotu.startHint')}</p>
        </section>
      ) : null}
      {health.state === 'ok' && (!health.data?.configured?.groq || !health.data?.configured?.gnani) ? (
        <p className="small muted">{t(lang, 'chotu.missingKeys')}</p>
      ) : null}
    </div>
  );
}
