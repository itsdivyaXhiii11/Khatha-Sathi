import { useEffect, useRef, useState } from 'react';
import { useApp } from '../store.jsx';
import { useRoute, navigate } from '../lib/router.js';
import { t } from '../lib/i18n.js';
import { createWakePhraseListener, createLocalWakeWordListener } from '../lib/wake.js';
import { chotuWakeDetect } from '../lib/chotu.js';

/** App-wide "Hey Chotu" listener. Active only when the shopkeeper enables it. */
export default function ChotuWake({ onWake } = {}) {
  const { settings, notify } = useApp();
  const route = useRoute();
  const warnedRef = useRef(false);
  const [voiceActive, setVoiceActive] = useState(Boolean(typeof window !== 'undefined' && window.__ksVoiceActive));
  const enabled = Boolean(settings.chotuEnabled && settings.chotuWakeEnabled)
    && route.name !== 'chotu'
    && !voiceActive;

  useEffect(() => {
    const onVoiceState = (event) => setVoiceActive(Boolean(event.detail?.active));
    window.addEventListener('khatha:voice-state', onVoiceState);
    return () => window.removeEventListener('khatha:voice-state', onVoiceState);
  }, []);

  useEffect(() => {
    if (!enabled) return undefined;
    const localMode = settings.chotuWakeMode === 'local';
    const handleWake = () => {
      try { window.sessionStorage.setItem('ks-chotu-wake', '1'); } catch { /* private mode */ }
      if (onWake) { onWake(); return; }
      notify(t(settings.language, 'chotu.wakeHeard'), 'ok');
      navigate('/chotu');
    };
    const onError = (error) => {
      if (warnedRef.current) return;
      warnedRef.current = true;
      if (error === 'not-allowed' || error === 'service-not-allowed') {
        notify(t(settings.language, 'chotu.micBlocked'), 'error');
      }
    };
    const listener = localMode
      ? createLocalWakeWordListener({ settings, detect: chotuWakeDetect, onWake: handleWake, onError })
      : createWakePhraseListener({ language: settings.language, onWake: handleWake, onError });
    listener.start();
    return () => listener.stop();
  }, [enabled, settings.language, settings.chotuWakeEnabled, settings.chotuWakeMode, settings.chotuEnabled, notify, onWake]);

  return null;
}
