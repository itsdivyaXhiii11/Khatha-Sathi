// Browser wake-phrase listener for "Hey Chotu".
//
// This uses the browser's speech recognition service, so it needs the same microphone
// permission as the rest of the app. It is a real wake-phrase listener while the app is
// open, but it is not an offline acoustic wake-word model. See docs/17-chotu-local.md.

import { speechLang } from './i18n.js';

// Friendly variants across English, Hindi and Kannada. The assistant name alone
// ("Chotu") also wakes, so "Hey Chotu", "Hello Chotu", "अरे चोटू" and "चोटू" all work.
const WAKE_RE = /(?:hey|hay|hi|hello|ok|okay|हे|अरे|ओ|है|हाय|हेलो|हैलो|ಹೇ|ಹಲೋ|ಏಯ್)?\s*(?:chotu|cho\s*tu|chootu|चोटू|ಚೋಟು|ಚೊಟು)(?![\p{L}\p{M}])/iu;

export function isWakePhrase(text) {
  return WAKE_RE.test(String(text || '').normalize('NFKC'));
}

export function wakePhraseSupported() {
  if (typeof window === 'undefined') return false;
  return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
}

/**
 * Start a continuous wake-phrase listener. The callback fires once per wake phrase.
 * Returns `{ start, stop, supported }`.
 */
export function createWakePhraseListener({ language = 'hi', onWake, onStatus, onError } = {}) {
  const supported = wakePhraseSupported();
  let recognizer = null;
  let stopped = false;
  let fired = false;
  let blocked = false;
  let restartTimer = null;
  // Only prefer the on-device recognizer when the browser is actually offline:
  // online, the standard recognizer is more reliable across browsers/languages.
  let preferLocal = typeof navigator !== 'undefined' && navigator.onLine === false;
  let lastError = '';

  const start = () => {
    if (!supported) return false;
    // Re-arming is allowed after a block/stop (e.g. first user gesture grants
    // the mic) — a blocked first start must not disable "Hey Chotu" forever.
    stopped = false;
    blocked = false;
    fired = false;
    clearTimeout(restartTimer);
    restartTimer = null;
    if (recognizer) {
      // Re-arm cleanly after tab focus/visibility changes; detach handlers first
      // so the old recognizer's onend cannot restart a second listener.
      const previous = recognizer;
      recognizer = null;
      previous.onstart = null;
      previous.onresult = null;
      previous.onerror = null;
      previous.onend = null;
      try { previous.abort?.(); } catch { /* ignore */ }
    }
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    try {
      recognizer = new Recognition();
    } catch {
      onError?.('unsupported');
      return false;
    }
    recognizer.lang = speechLang(language);
    recognizer.continuous = true;
    recognizer.interimResults = true;
    recognizer.maxAlternatives = 1;
    if (preferLocal && 'processLocally' in recognizer) {
      try { recognizer.processLocally = true; } catch { /* older browser */ }
    }

    recognizer.onstart = () => { lastError = ''; onStatus?.('listening'); };
    recognizer.onresult = (event) => {
      if (fired) return;
      lastError = '';
      let text = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        text += ` ${event.results[i][0]?.transcript || ''}`;
      }
      if (isWakePhrase(text)) {
        fired = true;
        onStatus?.('woken');
        try { recognizer?.stop(); } catch { /* ignore */ }
        onWake?.(text.trim());
      }
    };
    recognizer.onerror = (event) => {
      const error = event?.error || 'unknown';
      lastError = error;
      if (preferLocal && ['language-not-supported', 'network', 'service-not-allowed'].includes(error)) {
        // Offline on-device pack missing/unavailable: retry on the standard recognizer.
        preferLocal = false;
        return;
      }
      if (error === 'not-allowed') {
        blocked = true;
        onStatus?.('blocked');
        onError?.(error);
      } else if (error !== 'no-speech' && error !== 'aborted') {
        onError?.(error);
      }
    };
    recognizer.onend = () => {
      recognizer = null;
      if (stopped || fired) {
        onStatus?.('stopped');
        return;
      }
      if (blocked) return; // wait for an explicit start() (user gesture) — no retry loop
      clearTimeout(restartTimer);
      // Back off longer when the network/engine is unavailable so we do not spin.
      const delay = lastError === 'network' ? 2000 : 450;
      lastError = '';
      restartTimer = setTimeout(start, delay);
    };

    try {
      recognizer.start();
      return true;
    } catch {
      onError?.('start-failed');
      return false;
    }
  };

  const stop = () => {
    stopped = true;
    clearTimeout(restartTimer);
    restartTimer = null;
    try { recognizer?.abort(); } catch { /* ignore */ }
    recognizer = null;
  };

  return { start, stop, supported };
}

/* ---------------------------------------------------------- local wake word */

/** Linear-resample mono Float32 samples to 16 kHz. Pure (unit-tested). */
export function downsampleTo16k(samples, inputRate) {
  const rate = Number(inputRate) || 16000;
  if (rate === 16000) return Float32Array.from(samples);
  const ratio = rate / 16000;
  const outLength = Math.max(1, Math.floor(samples.length / ratio));
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i += 1) {
    const pos = i * ratio;
    const lo = Math.floor(pos);
    const hi = Math.min(samples.length - 1, lo + 1);
    const frac = pos - lo;
    out[i] = samples[lo] * (1 - frac) + samples[hi] * frac;
  }
  return out;
}

/** Convert Float32 samples in [-1, 1] to PCM16 little-endian bytes. Pure (unit-tested). */
export function floatToPcm16(samples) {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, Math.round(clamped * 32767), true);
  }
  return bytes;
}

/**
 * Offline wake-word listener: microphone audio is downsampled to 16 kHz PCM16 and
 * scored by the local Chotu service (openWakeWord). Nothing is recorded or stored.
 * Returns `{ start, stop, supported }`; `supported` is false without mic/AudioContext.
 */
export function createLocalWakeWordListener({ settings, detect, onWake, onStatus, onError } = {}) {
  const supported = typeof window !== 'undefined'
    && Boolean(window.AudioContext || window.webkitAudioContext)
    && typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia)
    && typeof detect === 'function';
  let stopped = false;
  let fired = false;
  let busy = false;
  let stream = null;
  let context = null;
  let node = null;
  let pending = [];

  const flush = async () => {
    if (busy || fired || stopped || !pending.length) return;
    busy = true;
    const pcm = floatToPcm16(new Float32Array(pending.flatMap((chunk) => [...chunk])));
    pending = [];
    try {
      const result = await detect(settings, pcm);
      if (!stopped && result?.detected) {
        fired = true;
        onStatus?.('woken');
        stop();
        onWake?.('local-wakeword');
      }
    } catch {
      onError?.('local-unavailable');
    } finally {
      busy = false;
    }
  };

  const start = async () => {
    if (!supported) return false;
    stopped = false;
    fired = false;
    if (stream || context || node) {
      try { node?.disconnect(); } catch { /* ignore */ }
      try { context?.close(); } catch { /* ignore */ }
      try { stream?.getTracks().forEach((track) => track.stop()); } catch { /* ignore */ }
      node = null; context = null; stream = null;
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const AudioCtor = window.AudioContext || window.webkitAudioContext;
      context = new AudioCtor();
      const source = context.createMediaStreamSource(stream);
      node = context.createScriptProcessor(4096, 1, 1);
      node.onaudioprocess = (event) => {
        if (stopped || fired) return;
        const samples = downsampleTo16k(event.inputBuffer.getChannelData(0), context.sampleRate);
        pending.push(samples);
        if (pending.reduce((n, chunk) => n + chunk.length, 0) >= 8000) flush();
      };
      source.connect(node);
      node.connect(context.destination);
      onStatus?.('listening');
      return true;
    } catch (error) {
      onError?.(error?.name === 'NotAllowedError' ? 'not-allowed' : 'unsupported');
      stop();
      return false;
    }
  };

  const stop = () => {
    stopped = true;
    try { node?.disconnect(); } catch { /* ignore */ }
    try { context?.close(); } catch { /* ignore */ }
    try { stream?.getTracks().forEach((track) => track.stop()); } catch { /* ignore */ }
    node = null; context = null; stream = null;
  };

  return { start, stop, supported };
}
