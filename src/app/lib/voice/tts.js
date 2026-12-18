// Spoken replies: Gnani TTS through the relay when configured, browser speech otherwise.
// Repeated prompts (read-backs, "say nahi", balance answers) are cached by language + text,
// so the second time costs no network and starts immediately.

import { speechLang } from '../i18n.js';
import { gnaniConfigured, gnaniTtsUrl, gnaniTtsVoice, gnaniTtsModel } from './config.js';

const MAX_CACHE = 80;
const phraseCache = new Map(); // key -> { url, provider, text, lang, createdAt }

let currentAudio = null;
let currentSeq = 0;

function cacheKey(lang, text) {
  return `${lang}:${String(text ?? '').trim()}`;
}

export function getCachedPhrase(lang, text) {
  const key = cacheKey(lang, text);
  const hit = phraseCache.get(key);
  if (!hit) return null;
  // LRU: re-insert so the newest entries are at the end.
  phraseCache.delete(key);
  phraseCache.set(key, hit);
  return hit;
}

export function putCachedPhrase(lang, text, entry) {
  const key = cacheKey(lang, text);
  const existing = phraseCache.get(key);
  if (existing && existing.url && existing.url !== entry?.url && typeof URL !== 'undefined' && URL.revokeObjectURL) {
    URL.revokeObjectURL(existing.url);
  }
  phraseCache.delete(key);
  phraseCache.set(key, { text, lang, createdAt: Date.now(), ...entry });
  while (phraseCache.size > MAX_CACHE) {
    const [oldKey, old] = phraseCache.entries().next().value;
    phraseCache.delete(oldKey);
    if (old?.url && typeof URL !== 'undefined' && URL.revokeObjectURL) URL.revokeObjectURL(old.url);
  }
  return phraseCache.get(key);
}

export function clearSpeechCache() {
  for (const entry of phraseCache.values()) {
    if (entry?.url && typeof URL !== 'undefined' && URL.revokeObjectURL) URL.revokeObjectURL(entry.url);
  }
  phraseCache.clear();
}

export function speechCacheSize() {
  return phraseCache.size;
}

export function speechCacheKeys() {
  return [...phraseCache.keys()];
}

function browserSynthesis() {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
}

function playAudio(url) {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') {
    return Promise.resolve({ ok: false, ended: false });
  }
  return new Promise((resolve) => {
    let done = false;
    let timer = null;
    const finish = (ok, ended) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      resolve({ ok, ended });
    };
    const audio = new Audio(url);
    currentAudio = audio;
    audio.onended = () => finish(true, true);
    audio.onerror = () => finish(false, false);
    // A hung audio element must not leave the UI waiting forever. If we time out we report
    // ended:false so the caller does not start a cancel listener that could hear itself.
    timer = setTimeout(() => finish(true, false), 10000);
    audio.play().catch(() => finish(false, false));
  });
}

function browserSpeak(text, lang) {
  if (!browserSynthesis() || !text) return Promise.resolve({ ok: false, ended: true });
  return new Promise((resolve) => {
    let done = false;
    let timer = null;
    const finish = (ok, ended) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      resolve({ ok, ended });
    };
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = speechLang(lang);
      utter.rate = 0.95;
      utter.onend = () => finish(true, true);
      utter.onerror = () => finish(false, true);
      // Some browsers (notably headless) never fire onend. Time out but mark ended:false.
      timer = setTimeout(() => finish(true, false), 10000);
      window.speechSynthesis.speak(utter);
    } catch {
      finish(false, true);
    }
  });
}

async function synthesizeGnani(text, lang) {
  if (!gnaniConfigured()) return null;
  const key = cacheKey(lang, text);
  const hit = getCachedPhrase(lang, text);
  if (hit?.url) return hit;

  try {
    const response = await fetch(gnaniTtsUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text,
        language: speechLang(lang),
        voice: gnaniTtsVoice(),
        model: gnaniTtsModel(),
        audio_config: { sample_rate: 48000, container: 'mp3', bitrate: '128k' }
      })
    });
    if (!response.ok) throw new Error(`tts ${response.status}`);
    const blob = await response.blob();
    if (!blob.size) throw new Error('tts empty');
    const url = URL.createObjectURL(blob);
    return putCachedPhrase(lang, text, { url, provider: 'gnani' });
  } catch {
    // A dead relay should degrade to browser speech, not break the entry flow.
    return { url: null, provider: 'browser', failed: true, key };
  }
}

/**
 * Speak text. Resolves with { ok, ended, provider }.
 * `ended` is false when the browser never reported completion (we refuse to start the
 * read-back cancel listener in that case, so the assistant cannot hear its own words).
 */
const startListeners = new Set();
/** Called when a reply is ready to play. Returns an unsubscribe function. */
export function onSpeechStart(fn) {
  startListeners.add(fn);
  return () => startListeners.delete(fn);
}

export async function speakText(text, lang = 'hi') {
  const value = String(text ?? '').trim();
  if (!value) return { ok: false, ended: false, provider: 'none' };
  stopSpeaking();
  const seq = currentSeq;

  const gnani = await synthesizeGnani(value, lang);
  if (seq !== currentSeq) return { ok: false, ended: false, provider: 'cancelled' };
  startListeners.forEach((fn) => fn());
  if (gnani?.url) {
    const played = await playAudio(gnani.url);
    if (seq !== currentSeq) return { ok: false, ended: false, provider: 'cancelled' };
    if (played.ok) return { ...played, provider: 'gnani' };
    // Audio playback failed (autoplay, codec). Use browser TTS instead.
  }

  const spoken = await browserSpeak(value, lang);
  return { ...spoken, provider: 'browser' };
}

/** Compatibility wrapper used by onboarding. Fire-and-forget, returns true if a voice exists. */
export function speak(text, lang = 'hi') {
  const can = gnaniConfigured() || browserSynthesis();
  if (!can) return false;
  speakText(text, lang).catch(() => {});
  return true;
}

export function stopSpeaking() {
  currentSeq += 1;
  try { window.speechSynthesis?.cancel(); } catch { /* ignore */ }
  if (currentAudio) {
    try {
      currentAudio.pause();
      currentAudio.currentTime = 0;
    } catch { /* ignore */ }
    currentAudio = null;
  }
}

/** Pre-synthesize prompts in the background. No-op without Gnani; failures are silent. */
export async function warmPhrases(texts, lang = 'hi') {
  if (!gnaniConfigured()) return 0;
  const unique = [...new Set((texts || []).map((t) => String(t ?? '').trim()).filter(Boolean))];
  let ready = 0;
  // One at a time: parallel warm requests can hit the provider's rate limit
  // and the 429s then collide with the first real speech request.
  for (const text of unique) {
    if (getCachedPhrase(lang, text)?.url) { ready += 1; continue; }
    const entry = await synthesizeGnani(text, lang);
    if (entry?.url) ready += 1;
  }
  return ready;
}

export function synthesisSupport() {
  return gnaniConfigured() || browserSynthesis();
}
