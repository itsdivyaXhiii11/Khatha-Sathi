import { useCallback, useEffect, useRef, useState } from "react";
import { createWakePhraseListener } from "../app/lib/wake.js";

// Floating Chotu assistant ON the landing page itself (Gemini/Alexa style):
// a small symbol bottom-right; tap it — or say "Hey Chotu" — and a welcoming
// panel opens right here, no navigation. Chat talks to the local Chotu
// service (127.0.0.1:8790) when it is running; otherwise it says so clearly
// and offers the full app, where the same assistant lives on every screen.

const ENDPOINT = "http://127.0.0.1:8790";
const APP = "./index.html";
const app = (hash = "") => `${APP}${hash ? `#${hash}` : ""}`;

const GREETING = "Namaste! Main Chotu hoon — your khata assistant. Poochiye kuch bhi: balance, udhaar likhna, ya bas “Hey Chotu” kehkar bulaaiye.";

const QUICK = [
  ["Voice khata", app()],
  ["Balance poochhein", app("/ask")],
  ["Bahi import", app("/bahi")],
  ["Supplier khata", app("/khata")],
  ["Reports", app("/reports")]
];

function sessionId() {
  try {
    const existing = window.localStorage.getItem("ks-chotu-session-v1");
    if (existing) return existing;
    const next = globalThis.crypto?.randomUUID?.() || `chotu-${Date.now()}`;
    window.localStorage.setItem("ks-chotu-session-v1", next);
    return next;
  } catch {
    return `chotu-${Date.now()}`;
  }
}

export default function ChotuLandingOrb() {
  const [open, setOpen] = useState(false);
  const [wakeListening, setWakeListening] = useState(false);
  const [log, setLog] = useState([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [session] = useState(sessionId);
  const greetedRef = useRef(false);
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const streamRef = useRef(null);
  const logRef = useRef(null);
  const inputRef = useRef(null);
  const startRecordingRef = useRef(null);

  const push = useCallback((role, text) => {
    setLog((current) => [...current.slice(-30), { role, text: String(text ?? "") }]);
  }, []);

  useEffect(() => {
    if (open && !greetedRef.current) {
      greetedRef.current = true;
      push("assistant", GREETING);
    }
    if (open) {
      const timer = setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 250);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [open, push]);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: "smooth" });
  }, [log, open]);

  const sendMessage = useCallback(async (textOverride) => {
    const message = String(textOverride ?? draft).trim();
    if (!message || busy) return;
    setDraft("");
    setBusy(true);
    push("user", message);
    try {
      const response = await fetch(`${ENDPOINT}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          session_id: session,
          message,
          language: "Hindi",
          ledger: { customers: [], events: [], totals: {} }
        }),
        signal: AbortSignal.timeout(20000)
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        const detail = payload?.detail || `Chotu service returned ${response.status}`;
        push("assistant", `${detail}\n\nFull khata powers (likhna, balance, reports) app mein milengi — wahan Chotu har page par rahega.`);
      } else {
        const result = payload.result || {};
        const entries = Array.isArray(result.pending_entries) ? result.pending_entries : [];
        let reply = result.speak_text || result.reply || "Samajh gaya! Poori khata ke liye app kholiye — Chotu wahan bhi milega.";
        if (entries.length) {
          reply += `\n\n${entries.map((e) => `${e.customer_name}: ₹${e.amount} (${e.kind === "payment" ? "jama" : "udhaar"})`).join("\n")}`;
        }
        push("assistant", reply);
      }
    } catch {
      push("assistant", "Local Chotu service abhi band hai (127.0.0.1:8790). Use ./scripts/start-chotu.sh se shuru karein — ya sidha app mein Chotu se baat karein, wahan voice bina service ke bhi kaam karta hai.");
    } finally {
      setBusy(false);
    }
  }, [draft, busy, push, session]);

  const startRecording = useCallback(async () => {
    if (busy || recording || recorderRef.current) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      push("assistant", "This browser cannot record audio. Please type instead — or open the app in Chrome.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }
      });
      const supported = typeof MediaRecorder.isTypeSupported === "function";
      const mimeType = supported && MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : supported && MediaRecorder.isTypeSupported("audio/mp4") ? "audio/mp4" : "";
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      streamRef.current = stream;
      chunksRef.current = [];
      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => { if (event.data?.size) chunksRef.current.push(event.data); };
      recorder.onstop = async () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || mimeType || "audio/webm" });
        recorderRef.current = null;
        chunksRef.current = [];
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        setRecording(false);
        if (!blob.size) return;
        setBusy(true);
        try {
          const form = new FormData();
          form.append("audio", blob, "command.webm");
          const response = await fetch(`${ENDPOINT}/api/audio/transcribe`, { method: "POST", body: form, signal: AbortSignal.timeout(60000) });
          const payload = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(payload?.detail || `Transcription failed (${response.status})`);
          const transcript = String(payload.transcript || "").trim();
          if (!transcript) throw new Error("Kuch sunai nahi diya — phir se boliye.");
          setBusy(false);
          await sendMessage(transcript);
        } catch (error) {
          push("assistant", error.message || "Awaaz samajh nahi aayi — type karke bhejie.");
        } finally {
          setBusy(false);
        }
      };
      recorder.start();
      setRecording(true);
    } catch (error) {
      setRecording(false);
      push("assistant", error?.name === "NotAllowedError"
        ? "Microphone permission band hai — browser settings mein allow karke phir try karein, ya type karein."
        : "Mic shuru nahi hua — type karke bhejie.");
    }
  }, [busy, recording, push, sendMessage]);
  startRecordingRef.current = startRecording;

  const stopRecording = () => {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
  };

  // "Hey Chotu" wake on this page. Listening starts as soon as the page
  // loads; if the browser blocks that first start (mic permission needs a
  // gesture), the first tap/keypress re-arms the same listener.
  useEffect(() => {
    const listener = createWakePhraseListener({
      language: "hi",
      onWake: () => {
        setOpen(true);
        setWakeListening(false);
        push("assistant", "Haan ji, main yahin hoon! Boliye — kya likhun khate mein?");
        window.setTimeout(() => startRecordingRef.current?.(), 500);
      },
      onStatus: (status) => {
        if (status === "listening") setWakeListening(true);
        if (status === "woken" || status === "stopped" || status === "blocked") setWakeListening(false);
      },
      onError: () => setWakeListening(false)
    });
    listener.start();
    const gesture = () => listener.start();
    window.addEventListener("pointerdown", gesture, { once: true });
    window.addEventListener("keydown", gesture, { once: true });
    return () => {
      window.removeEventListener("pointerdown", gesture);
      window.removeEventListener("keydown", gesture);
      listener.stop();
    };
  }, [push]);

  useEffect(() => () => {
    try { recorderRef.current?.stop(); } catch { /* ignore */ }
    try { streamRef.current?.getTracks().forEach((track) => track.stop()); } catch { /* ignore */ }
  }, []);

  return (
    <>
      {open ? <div className="chotu-orb-backdrop" onClick={() => setOpen(false)} aria-hidden="true" /> : null}

      {open ? (
        <section className="chotu-panel chotu-panel--landing" role="dialog" aria-label="Chotu assistant">
          <header className="chotu-panel__head">
            <span className="chotu-panel__avatar" aria-hidden="true">✦</span>
            <div className="chotu-panel__titles">
              <strong>Chotu</strong>
              <span className="small muted">{recording ? "Sun raha hoon…" : "Your khata assistant — right here"}</span>
            </div>
            <button type="button" className="icon-btn" onClick={() => setOpen(false)} aria-label="Close">✕</button>
          </header>

          <div className="chotu-panel__log" ref={logRef}>
            {log.map((entry, index) => (
              <div key={index} className={`chotu-msg chotu-msg--${entry.role}`}>
                <p style={{ whiteSpace: "pre-line" }}>{entry.text}</p>
              </div>
            ))}
            {busy && !recording ? (
              <div className="chotu-msg chotu-msg--assistant"><p>Chotu soch raha hai…</p></div>
            ) : null}
            {recording ? (
              <div className="chotu-msg chotu-msg--assistant"><p>Sun raha hoon… square dabakar rok dein.</p></div>
            ) : null}
          </div>

          <div className="chotu-panel__quick">
            {QUICK.map(([label, href]) => (
              <a key={label} href={href} className="chotu-chip">{label}</a>
            ))}
          </div>

          <form
            className="chotu-panel__form"
            onSubmit={(event) => { event.preventDefault(); sendMessage(); }}
          >
            <input
              ref={inputRef}
              className="plain-input"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="Poochiye ya likhiye — “Ramesh ka 100 udhaar”"
              aria-label="Type a message for Chotu"
              autoComplete="off"
              enterKeyHint="send"
            />
            {recording ? (
              <button type="button" className="icon-btn chotu-panel__mic is-recording" onClick={stopRecording} aria-label="Stop recording">■</button>
            ) : (
              <button type="button" className="icon-btn chotu-panel__mic" onClick={startRecording} disabled={busy} aria-label="Tap to speak">🎙</button>
            )}
            <button type="submit" className="btn btn--primary btn--sm chotu-panel__send" disabled={busy || !draft.trim()}>
              Bhejein
            </button>
          </form>
          <p className="chotu-panel__hint small muted">
            Tip: “Hey Chotu” boliye — main isi page par jag jaunga. Khata likhne ke liye <a href={APP}>app kholiye</a>.
          </p>
        </section>
      ) : null}

      <div className="chotu-orb-wrap chotu-orb-wrap--landing">
        {wakeListening && !open ? <span className="chotu-orb__hint" aria-hidden="true">“Hey Chotu”</span> : null}
        <button
          type="button"
          className={`chotu-orb${recording ? " is-recording" : ""}${wakeListening ? " is-listening" : ""}`}
          onClick={() => setOpen((value) => !value)}
          aria-label="Open Chotu assistant"
          aria-expanded={open}
        >
          <span aria-hidden="true">✦</span>
        </button>
      </div>
    </>
  );
}
