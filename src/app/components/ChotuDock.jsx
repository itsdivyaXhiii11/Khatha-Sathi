import React from 'react';
import { Mic, Sparkles } from 'lucide-react';
import { t } from '../lib/i18n.js';
import { feedback } from '../lib/feedback.js';

/**
 * Persistent right-hand Chotu dock (desktop): mic state, live transcript,
 * what Chotu understood, and the last 5 voice commands. The same state is
 * mirrored on mobile by the floating orb + voice overlay.
 */
export default function ChotuDock({ lang, micState, transcript, understood, commands = [], onMic }) {
  const stateLabel = {
    listening: t(lang, 'voice.listening'),
    thinking: t(lang, 'voice.thinking'),
    clarify: t(lang, 'gate.clarifyTitle'),
    confirm: t(lang, 'confirm.title'),
    review: t(lang, 'review.bulkTitle'),
    error: t(lang, 'voice.retry'),
    idle: t(lang, 'dock.idle')
  }[micState] || t(lang, 'dock.idle');

  return (
    <aside className="app-dock" aria-label={t(lang, 'chotu.title')}>
      <header className="app-dock__head">
        <span className="app-dock__avatar" aria-hidden="true"><Sparkles size={20} /></span>
        <div>
          <strong>{t(lang, 'chotu.title')}</strong>
          <p className="small muted">{t(lang, 'chotu.subtitle')}</p>
        </div>
      </header>

      <button
        type="button"
        className={`app-dock__mic${micState === 'listening' || micState === 'clarify' ? ' is-live' : ''}`}
        onClick={() => { feedback.mic(); onMic?.(); }}
        aria-label={t(lang, 'nav.mic')}
      >
        <Mic size={30} aria-hidden="true" />
      </button>
      <p className="app-dock__state" role="status">{stateLabel}</p>
      <p className="small muted app-dock__wakehint">“Hey Chotu”</p>

      <section className="app-dock__block">
        <h3>{t(lang, 'dock.transcript')}</h3>
        <p className="app-dock__transcript">{transcript || t(lang, 'dock.noTranscript')}</p>
      </section>

      <section className="app-dock__block">
        <h3>{t(lang, 'dock.understood')}</h3>
        <p className="app-dock__understood">{understood || t(lang, 'dock.nothingYet')}</p>
      </section>

      <section className="app-dock__block">
        <h3>{t(lang, 'dock.lastCommands')}</h3>
        {commands.length ? (
          <ul className="app-dock__commands">
            {commands.slice(0, 5).map((command, index) => (
              <li key={`${command.at}-${index}`}>
                <span>{command.text}</span>
                <time className="small muted">{new Date(command.at).toLocaleTimeString(lang === 'kn' ? 'kn-IN' : lang === 'hi' ? 'hi-IN' : 'en-IN', { hour: '2-digit', minute: '2-digit' })}</time>
              </li>
            ))}
          </ul>
        ) : (
          <p className="small muted">{t(lang, 'dock.noCommands')}</p>
        )}
      </section>
    </aside>
  );
}
