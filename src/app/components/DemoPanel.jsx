import { useState } from 'react';
import { isNoisePlaying, setNoiseLevel, startNoise, stopNoise } from '../lib/noise.js';

/** Operator tool, shown only with ?demo=1. English on purpose. */
export default function DemoPanel({ onMishear }) {
  const [open, setOpen] = useState(false);
  const [on, setOn] = useState(isNoisePlaying());
  const [file, setFile] = useState(null);
  const [error, setError] = useState('');
  const play = async (next) => {
    setError('');
    try { await startNoise(next); setOn(true); } catch { stopNoise(); setOn(false); setError('Could not play that audio'); }
  };
  return (
    <div style={{ position: 'fixed', right: 8, top: 'calc(8px + env(safe-area-inset-top, 0px))', zIndex: 50 }}>
      <button type="button" className="btn btn--ghost btn--sm" onClick={() => setOpen(!open)}>Demo{on ? ' 🔊' : ''}</button>
      {open ? (
        <div className="ageing-card" style={{ display: 'grid', gap: 8, width: 240 }}>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => { if (on) { stopNoise(); setOn(false); } else play(file); }}>
            {on ? 'Stop noise' : 'Start noise'}
          </button>
          <label className="small">Volume <input type="range" min="0" max="1" step="0.05" defaultValue="0.4" onChange={(e) => setNoiseLevel(Number(e.target.value))} /></label>
          <label className="small">Your recording <input type="file" accept="audio/*" onChange={(e) => { const f = e.target.files[0] || null; setFile(f); if (on) play(f); }} /></label>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => { setOpen(false); onMishear(); }}>Simulate 340 / 430</button>
          {error ? <span className="small">{error}</span> : null}
        </div>
      ) : null}
    </div>
  );
}
