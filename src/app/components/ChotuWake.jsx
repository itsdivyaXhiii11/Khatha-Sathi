import { useEffect, useRef, useState } from 'react';
import { useApp } from '../store.jsx';
import { t } from '../lib/i18n.js';
import { createWakePhraseListener, createLocalWakeWordListener, createRelayWakeListener, wakePhraseSupported } from '../lib/wake.js';
import { gnaniConfigured } from '../lib/voice/config.js';
import { chotuWakeDetect } from '../lib/chotu.js';

/**
 * App-wide "Hey Chotu" listener. On by default (Settings can turn it off).
 * Works on every screen including Chotu's own — it only pauses while another
 * voice flow holds the mic (voiceActive), then resumes. On wake it fires
 * the takeover in place; it never navigates.
 */
export default function ChotuWake() {
  const { settings, notify } = useApp();
  const warnedRef = useRef(false);
  const listenerRef = useRef(null);
  const [voiceActive, setVoiceActive] = useState(Boolean(typeof window !== 'undefined' && window.__ksVoiceActive));
  const [localUnavailable, setLocalUnavailable] = useState(false);
  const [relayUnavailable, setRelayUnavailable] = useState(false);
  const [browserWakeUnavailable, setBrowserWakeUnavailable] = useState(false);
  const enabled = Boolean(settings.chotuEnabled && settings.chotuWakeEnabled)
    && !voiceActive;

  useEffect(() => {
    const onVoiceState = (event) => {
      const active = Boolean(event.detail?.active);
      // Release the mic immediately (not after the next React render) so the
      // main recogniser never opens while this wake session is still live.
      if (active) listenerRef.current?.stop();
      setVoiceActive(active);
    };
    window.addEventListener('khatha:voice-state', onVoiceState);
    return () => window.removeEventListener('khatha:voice-state', onVoiceState);
  }, []);

  useEffect(() => {
    if (!enabled) return undefined;
    // Local openWakeWord needs a trained model; if it is unavailable, fall back
    // to the browser wake phrase automatically instead of staying silent.
    const localMode = settings.chotuWakeMode === 'local' && !localUnavailable;
    // Keep the always-on wake on browser speech when it is available: that
    // leaves Gnani's quota and streaming slots free for actual voice commands.
    // The relay is the fallback for browsers without Web Speech (or when it
    // keeps failing), not the default on Chrome/Edge.
    const browserWake = !browserWakeUnavailable && wakePhraseSupported();
    const relayMode = !localMode && !browserWake && gnaniConfigured() && !relayUnavailable;
    const publishStatus = (status) => {
      try {
        window.dispatchEvent(new CustomEvent('khatha:chotu-listening', {
          detail: { active: status === 'listening', status }
        }));
      } catch { /* ignore */ }
    };
    const onWake = () => {
      notify(t(settings.language, 'chotu.wakeHeard'), 'ok');
      // Wake in place: the takeover listens for this and opens over the
      // current page — no navigation to a separate Chotu page.
      window.dispatchEvent(new CustomEvent('khatha:chotu-wake'));
    };
    let localHardFailure = false;
    let browserErrors = 0;
    const onError = (error) => {
      if (relayMode && error === 'relay-unavailable') {
        setRelayUnavailable(true);
        return;
      }
      if (!localMode && !relayMode && ['network', 'service-not-allowed', 'language-not-supported'].includes(error)) {
        // Browser speech service is blocked/unavailable (some networks or
        // browsers): after three tries, hand the wake phrase to the relay.
        browserErrors += 1;
        if (browserErrors >= 3 && gnaniConfigured()) setBrowserWakeUnavailable(true);
        return;
      }
      if (localMode && (error === 'local-unavailable' || error === 'unsupported')) {
        localHardFailure = true;
        publishStatus('local-unavailable');
        setLocalUnavailable(true);
        return;
      }
      if (error === 'local-unavailable' || error === 'unsupported') {
        publishStatus(error);
        if (!warnedRef.current) {
          warnedRef.current = true;
          notify(t(settings.language, 'chotu.wakeUnsupported'), 'error');
        }
        return;
      }
      if (warnedRef.current) return;
      warnedRef.current = true;
      if (error === 'not-allowed' || error === 'service-not-allowed') {
        notify(t(settings.language, 'chotu.micBlocked'), 'error');
      }
    };
    const onStatus = (status) => {
      if (status === 'listening') warnedRef.current = false;
      publishStatus(status);
    };
    const listener = localMode
      ? createLocalWakeWordListener({ settings, detect: chotuWakeDetect, onWake, onError, onStatus })
      : relayMode
        ? createRelayWakeListener({ language: settings.language, onWake, onError, onStatus })
        : createWakePhraseListener({ language: settings.language, onWake, onError, onStatus });
    listenerRef.current = listener;
    const started = listener.start();
    if (relayMode && started === false) {
      setRelayUnavailable(true);
    } else if (localMode && started && typeof started.then === 'function') {
      started.then((ok) => {
        if (ok === false && localHardFailure && listenerRef.current === listener) {
          publishStatus('local-unavailable');
          setLocalUnavailable(true);
        }
      }).catch(() => {
        if (listenerRef.current === listener) setLocalUnavailable(true);
      });
    } else if (!localMode && started === false) {
      publishStatus('unsupported');
      if (!warnedRef.current) {
        warnedRef.current = true;
        notify(t(settings.language, 'chotu.wakeUnsupported'), 'error');
      }
    }
    return () => {
      listener.stop();
      publishStatus('stopped');
      if (listenerRef.current === listener) listenerRef.current = null;
    };
  }, [enabled, settings.language, settings.chotuWakeEnabled, settings.chotuWakeMode, settings.chotuEnabled, notify, localUnavailable, relayUnavailable, browserWakeUnavailable]);

  // Resume after a takeover/command finishes (its recogniser stopped at wake).
  useEffect(() => {
    if (!enabled) return undefined;
    const resume = () => listenerRef.current?.start();
    window.addEventListener('khatha:chotu-takeover-closed', resume);
    return () => window.removeEventListener('khatha:chotu-takeover-closed', resume);
  }, [enabled]);

  // A first start can be blocked before mic permission exists (no user gesture
  // yet). The first tap/keypress anywhere re-arms the same listener.
  useEffect(() => {
    if (!enabled) return undefined;
    const rearm = () => listenerRef.current?.start();
    window.addEventListener('pointerdown', rearm, { once: true });
    window.addEventListener('keydown', rearm, { once: true });
    window.addEventListener('khatha:chotu-rearm', rearm);
    return () => {
      window.removeEventListener('pointerdown', rearm);
      window.removeEventListener('keydown', rearm);
      window.removeEventListener('khatha:chotu-rearm', rearm);
    };
  }, [enabled]);

  // Browsers suspend speech recognition in background tabs or after network
  // hiccups; re-arm when the app is focused/visible again so "Hey Chotu" stays live.
  useEffect(() => {
    if (!enabled) return undefined;
    const rearm = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      listenerRef.current?.start();
    };
    document.addEventListener('visibilitychange', rearm);
    window.addEventListener('focus', rearm);
    window.addEventListener('online', rearm);
    return () => {
      document.removeEventListener('visibilitychange', rearm);
      window.removeEventListener('focus', rearm);
      window.removeEventListener('online', rearm);
    };
  }, [enabled]);

  return null;
}
