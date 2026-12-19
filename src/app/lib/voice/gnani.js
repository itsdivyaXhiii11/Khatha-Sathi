// Gnani Prisma streaming ASR through the local relay.
//
// The browser cannot set Gnani's auth header, so audio and JSON go through
// `scripts/voice-relay.mjs`. This adapter speaks Gnani's documented realtime protocol:
// 16 kHz mono PCM16, 1,024-byte frames, `transcript` / `processing` / `error` messages.
// If the relay is absent, the app stays on browser speech.

import { speechLang } from '../i18n.js';
import { gnaniSttUrl } from './config.js';

export const FRAME_BYTES = 1024;
const FRAME_MS = 32;
const SPEECH_TIMEOUT_MS = 20_000;
const MAX_SESSION_MS = 25_000;
const FINAL_SETTLE_MS = 1_200;
// After stop()+commit, Gnani's final transcript can take a couple of seconds
// (first utterance of a session especially). 1.5s was not enough: the socket
// closed first and the user was told "I did not hear anything".
export const COMMIT_SETTLE_MS = 4_000;

/** Split buffered PCM into whole frames; the remainder is kept for the next flush. */
export function takeFrames(pending, frameBytes = FRAME_BYTES) {
  const frames = [];
  let rest = pending;
  while (rest.length >= frameBytes) {
    frames.push(rest.slice(0, frameBytes));
    rest = rest.slice(frameBytes);
  }
  return { frames, pending: rest };
}

/** Zero-pad a partial final frame so the last spoken samples are not dropped. */
export function padFrame(bytes, frameBytes = FRAME_BYTES) {
  if (bytes.length >= frameBytes) return bytes.slice(0, frameBytes);
  const out = new Uint8Array(frameBytes);
  out.set(bytes);
  return out;
}

/** Normalize a Gnani server message into the small vocabulary the app uses. */
export function parseGnaniMessage(raw) {
  let msg = raw;
  if (typeof raw === 'string') {
    try { msg = JSON.parse(raw); } catch { return { type: 'unknown' }; }
  }
  if (!msg || typeof msg !== 'object') return { type: 'unknown' };
  if (msg.type === 'transcript') {
    return {
      type: 'transcript',
      text: String(msg.text || '').trim(),
      final: msg.is_final !== false,
      detectedLanguage: msg.detected_language_code || null,
      latency: Number(msg.latency) || null
    };
  }
  if (msg.type === 'processing' || msg.type === 'speech_start' || msg.type === 'vad_start') {
    return { type: 'speech', raw: msg.type };
  }
  if (msg.type === 'error') {
    return { type: 'error', message: String(msg.message || msg.error || 'STT error') };
  }
  if (msg.type === 'session_end') return { type: 'session_end', reason: msg.reason || '' };
  if (msg.type === 'connected') return { type: 'connected', config: msg.config || null };
  return { type: 'unknown', raw: msg.type || '' };
}

/** Header/query value for name hot-words. JSON with unicode escapes is header-safe. */
export function hotwordPayload(hotwords = []) {
  const words = [...new Set((hotwords || []).map((w) => String(w ?? '').trim()).filter(Boolean))].slice(0, 200);
  return JSON.stringify(words).replace(/[\u007f-\uffff]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

function concatBytes(a, b) {
  if (!a?.length) return b;
  if (!b?.length) return a;
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

function downsample(input, sourceRate, targetRate) {
  if (sourceRate === targetRate) return input;
  const ratio = sourceRate / targetRate;
  const length = Math.max(1, Math.floor(input.length / ratio));
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    out[i] = sum / Math.max(1, end - start);
  }
  return out;
}

function toPcm16(input) {
  const out = new Uint8Array(input.length * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < input.length; i++) {
    const s = Math.max(-1, Math.min(1, input[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return out;
}

/**
 * Connect mic → PCM frames → relay WebSocket → transcripts.
 * Returns a handle with start/stop/abort, or null when the browser cannot record.
 */
export function createGnaniRecognizer({
  lang = 'hi',
  hotwords = [],
  onInterim,
  onFinal,
  onEnd,
  onError,
  onStatus
} = {}) {
  if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return null;
  if (!navigator.mediaDevices?.getUserMedia) return null;
  const url = gnaniSttUrl({ languageCode: speechLang(lang), hotwords });
  if (!url) return null;

  let ws = null;
  let stream = null;
  let ctx = null;
  let source = null;
  let processor = null;
  let sink = null;
  let sendTimer = null;
  let settleTimer = null;
  let speechTimer = null;
  let maxTimer = null;
  let pending = new Uint8Array(0);
  let finalText = '';
  let started = false;
  let stopped = false;
  let finished = false;
  let gotSpeech = false;
  let startedAt = 0;

  const clearTimers = () => {
    clearInterval(sendTimer); sendTimer = null;
    clearTimeout(settleTimer); settleTimer = null;
    clearTimeout(speechTimer); speechTimer = null;
    clearTimeout(maxTimer); maxTimer = null;
  };

  const cleanupAudio = () => {
    try { processor?.disconnect(); } catch { /* ignore */ }
    try { source?.disconnect(); } catch { /* ignore */ }
    try { sink?.disconnect(); } catch { /* ignore */ }
    try { stream?.getTracks().forEach((track) => track.stop()); } catch { /* ignore */ }
    try { ctx?.close(); } catch { /* ignore */ }
    processor = null; source = null; sink = null; stream = null; ctx = null;
  };

  const finish = (text, error) => {
    if (finished) return;
    finished = true;
    clearTimers();
    cleanupAudio();
    try { ws?.close(); } catch { /* ignore */ }
    ws = null;
    if (error) onError?.(error);
    const value = String(text ?? finalText).trim();
    onFinal?.(value);
    onEnd?.(value);
  };

  const flush = () => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const { frames, pending: rest } = takeFrames(pending);
    pending = rest;
    for (const frame of frames) {
      try { ws.send(frame); } catch { /* socket closed; onclose handles it */ }
    }
  };

  const start = async () => {
    if (started) return true;
    started = true;

    // Build/resume the audio context inside the tap gesture. Safari (especially
    // iOS) can leave a context created after an `await` suspended forever, which
    // looks like "listening" but silently sends zero audio.
    const Ctx = window.AudioContext || window.webkitAudioContext;
    try {
      if (!Ctx) throw new Error('no AudioContext');
      try {
        ctx = new Ctx({ sampleRate: 16000, latencyHint: 'interactive' });
      } catch {
        ctx = new Ctx({ latencyHint: 'interactive' });
      }
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    } catch {
      cleanupAudio();
      onError?.('audio-failed');
      onEnd?.('');
      return false;
    }

    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    } catch (err) {
      // Some devices reject individual constraints (OverconstrainedError) even
      // though a plain microphone works. Retry once without constraints.
      if (err?.name === 'NotAllowedError' || err?.name === 'SecurityError') {
        cleanupAudio();
        onError?.('not-allowed');
        onEnd?.('');
        return false;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch {
        cleanupAudio();
        onError?.('mic-failed');
        onEnd?.('');
        return false;
      }
    }

    try {
      ws = new WebSocket(url);
    } catch {
      cleanupAudio();
      onError?.('network');
      onEnd?.('');
      return false;
    }
    ws.binaryType = 'arraybuffer';
    startedAt = Date.now();

    ws.onopen = () => {
      onStatus?.('connected');
      // The mic stream was already obtained; build the graph now that the socket is live.
      (async () => {
        try {
          // The context was created in the tap gesture; resume it again in
          // case the browser suspended it while the socket connected.
          if (ctx.state === 'suspended') await ctx.resume();
          source = ctx.createMediaStreamSource(stream);
          processor = ctx.createScriptProcessor(4096, 1, 1);
          sink = ctx.createGain();
          sink.gain.value = 0;
          processor.onaudioprocess = (event) => {
            if (stopped || finished) return;
            const input = event.inputBuffer.getChannelData(0);
            const down = downsample(input, ctx?.sampleRate || 16000, 16000);
            pending = concatBytes(pending, toPcm16(down));
            if (pending.length > FRAME_BYTES * 64) pending = pending.slice(pending.length - FRAME_BYTES * 32);
          };
          source.connect(processor);
          processor.connect(sink);
          sink.connect(ctx.destination);
          sendTimer = setInterval(flush, FRAME_MS);
          speechTimer = setTimeout(() => {
            if (!gotSpeech && !finished) {
              onError?.('timeout');
              finish('');
            }
          }, SPEECH_TIMEOUT_MS);
          maxTimer = setTimeout(() => { if (!finished) stop(); }, MAX_SESSION_MS);
        } catch {
          onError?.('audio-failed');
          finish('');
        }
      })();
    };

    ws.onmessage = (event) => {
      const msg = parseGnaniMessage(event.data);
      if (msg.type === 'speech') {
        gotSpeech = true;
        clearTimeout(speechTimer); speechTimer = null;
        onStatus?.('speech');
        return;
      }
      if (msg.type === 'transcript') {
        gotSpeech = true;
        clearTimeout(speechTimer); speechTimer = null;
        if (msg.text) {
          if (!msg.final) {
            // A partial must never close the mic. Show it as a preview and keep
            // listening for the final segment.
            onInterim?.(`${finalText} ${msg.text}`.trim());
            return;
          }
          finalText = `${finalText} ${msg.text}`.trim();
          onInterim?.(finalText);
          clearTimeout(settleTimer);
          // Gnani VAD already closes an utterance. A short settle lets a two-clause
          // sentence arrive as one read-back instead of cutting at the first pause.
          settleTimer = setTimeout(() => {
            if (!finished) {
              if (typeof ws?.send === 'function') {
                try { ws.send(JSON.stringify({ type: 'commit' })); } catch { /* ignore */ }
              }
              finish(finalText);
            }
          }, FINAL_SETTLE_MS);
        }
        return;
      }
      if (msg.type === 'error') {
        onError?.('stt-error');
        finish(finalText, 'stt-error');
        return;
      }
      if (msg.type === 'session_end') {
        if (finalText) finish(finalText);
        else { onError?.('timeout'); finish(''); }
      }
    };

    ws.onerror = () => {
      if (!finished) {
        onError?.('network');
        finish(finalText, 'network');
      }
    };

    ws.onclose = () => {
      if (!finished && !stopped) {
        if (finalText) finish(finalText);
        else { onError?.('network'); finish(''); }
      }
    };

    return true;
  };

  const stop = () => {
    if (!started || finished) return;
    stopped = true;
    clearInterval(sendTimer); sendTimer = null;
    clearTimeout(speechTimer); speechTimer = null;
    clearTimeout(maxTimer); maxTimer = null;
    // Send everything still buffered, THEN commit. Previously the pending
    // frames were dropped and the socket closed 1.5s after commit — slower
    // finals arrived after close and the user heard "I did not hear anything".
    if (ws?.readyState === WebSocket.OPEN) {
      const { frames, pending: rest } = takeFrames(pending);
      pending = rest;
      for (const frame of frames) {
        try { ws.send(frame); } catch { /* ignore */ }
      }
      if (rest.length) {
        try { ws.send(padFrame(rest)); } catch { /* ignore */ }
      }
      try { ws.send(JSON.stringify({ type: 'commit' })); } catch { /* ignore */ }
    }
    cleanupAudio();
    // Give the final transcript time to arrive, then close with whatever we have.
    settleTimer = setTimeout(() => {
      if (!finished) {
        if (finalText) finish(finalText);
        else { onError?.(Date.now() - startedAt < SPEECH_TIMEOUT_MS ? 'heard-nothing' : 'timeout'); finish(''); }
      }
    }, COMMIT_SETTLE_MS);
  };

  const abort = () => {
    stopped = true;
    finished = true;
    clearTimers();
    cleanupAudio();
    try { ws?.close(); } catch { /* ignore */ }
    ws = null;
  };

  return { start, stop, abort, provider: 'gnani' };
}
