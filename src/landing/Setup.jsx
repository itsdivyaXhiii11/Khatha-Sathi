import { useEffect, useRef, useState } from "react";
import "./setup.css";

const steps = [
  { number: "01", title: "Your Shop" },
  { number: "02", title: "Your Voice" },
  { number: "03", title: "Your Customers" },
  { number: "04", title: "All Set!" }
];

const categories = ["Kirana Store", "Cafe / Restaurant", "Medical Store", "General Retail", "Other"];
const languages = [
  ["Kannada", "Available"],
  ["Hindi", "Available"],
  ["English", "Available"],
  ["Tamil", "Upcoming"],
  ["Telugu", "Upcoming"],
  ["Malayalam", "Upcoming"],
  ["Marathi", "Upcoming"],
  ["Bengali", "Upcoming"]
];

function BrutalButton({ children, onClick, href, type = "button", variant = "purple", className = "" }) {
  const handleClick = (event) => {
    if (onClick) onClick(event);
  };
  const content = <><span>{children}</span><span className="button-arrow">→</span></>;
  if (href) return <a className={`brutal-button brutal-${variant} ${className}`} href={href}>{content}</a>;
  return <button type={type} className={`brutal-button brutal-${variant} ${className}`} onClick={handleClick}>{content}</button>;
}

function Avatar({ name }) {
  const initials = name.trim()
    ? name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase()
    : "YS";
  return <span className="initial-avatar">{initials}</span>;
}

export default function Setup() {
  const [step, setStep] = useState(0);
  const [shop, setShop] = useState({ name: "", category: "", customCategory: "", owner: "", address: "", picture: "" });
  const [shopErrors, setShopErrors] = useState({});
  const [voiceStatus, setVoiceStatus] = useState("Not Registered");
  const [ownerRecordingUrl, setOwnerRecordingUrl] = useState("");
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [voices, setVoices] = useState([]);
  const [showVoiceForm, setShowVoiceForm] = useState(false);
  const [extraVoice, setExtraVoice] = useState({ name: "", role: "", url: "" });
  const [voiceStatusExtra, setVoiceStatusExtra] = useState("Not Registered");
  const [selectedTts, setSelectedTts] = useState("Chetana");
  const [speed, setSpeed] = useState("Normal");
  const [customSpeed, setCustomSpeed] = useState(1);
  const [responseLanguage, setResponseLanguage] = useState("Kannada");
  const [voiceResponses, setVoiceResponses] = useState(true);
  const [currency, setCurrency] = useState("INR (₹)");
  const [workingHours, setWorkingHours] = useState({ open: "09:00", close: "21:00" });
  const [customers, setCustomers] = useState([]);
  const [customer, setCustomer] = useState({ name: "", phone: "", maxUdhaar: "", description: "" });
  const [customerErrors, setCustomerErrors] = useState({});
  const [editingIndex, setEditingIndex] = useState(null);
  const [deleteIndex, setDeleteIndex] = useState(null);

  const mediaRecorderRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(null);
  const recordingTargetRef = useRef("owner");

  useEffect(() => () => {
    if (timerRef.current) window.clearInterval(timerRef.current);
    if (ownerRecordingUrl) URL.revokeObjectURL(ownerRecordingUrl);
  }, [ownerRecordingUrl]);

  const navigateStep = (next) => {
    if (next < 0 || next > 3) return;
    setStep(next);
  };

  const validateShop = () => {
    const errors = {};
    if (!shop.name.trim()) errors.name = "Please enter your shop name.";
    if (!shop.category) errors.category = "Please choose a business category.";
    if (shop.category === "Other" && !shop.customCategory.trim()) {
      errors.customCategory = "Please enter your business category.";
    }
    if (!shop.owner.trim()) errors.owner = "Please enter the owner name.";
    setShopErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handlePicture = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) return;
    const reader = new FileReader();
    reader.onload = () => setShop((current) => ({ ...current, picture: reader.result }));
    reader.readAsDataURL(file);
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current?.state === "recording") mediaRecorderRef.current.stop();
    if (timerRef.current) window.clearInterval(timerRef.current);
  };

  const startRecording = async (target = "owner") => {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      if (target === "owner") setVoiceStatus("Microphone unavailable");
      else setVoiceStatusExtra("Microphone unavailable");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recordingTargetRef.current = target;
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        const url = URL.createObjectURL(blob);
        stream.getTracks().forEach((track) => track.stop());
        if (target === "owner") {
          setOwnerRecordingUrl(url);
          setVoiceStatus("Processing");
        } else {
          setExtraVoice((current) => ({ ...current, url }));
          setVoiceStatusExtra("Processing");
        }
        window.setTimeout(() => {
          if (target === "owner") setVoiceStatus("Recorded locally");
          else setVoiceStatusExtra("Recorded locally");
        }, 900);
      };
      mediaRecorderRef.current = recorder;
      setRecordingSeconds(0);
      recorder.start();
      if (target === "owner") setVoiceStatus("Recording");
      else setVoiceStatusExtra("Recording");
      timerRef.current = window.setInterval(() => setRecordingSeconds((value) => value + 1), 1000);
      window.setTimeout(() => {
        if (recorder.state === "recording") recorder.stop();
        window.clearInterval(timerRef.current);
      }, 30000);
    } catch {
      if (target === "owner") setVoiceStatus("Permission unavailable");
      else setVoiceStatusExtra("Permission unavailable");
    }
  };

  const saveOwnerVoice = () => {
    if (!ownerRecordingUrl) return;
    setVoiceStatus("Voice Registered");
  };

  const saveExtraVoice = () => {
    if (!extraVoice.name.trim() || !extraVoice.url) return;
    setVoices((current) => [...current, { ...extraVoice }]);
    setExtraVoice({ name: "", role: "", url: "" });
    setVoiceStatusExtra("Not Registered");
    setShowVoiceForm(false);
  };

  const playVoice = () => {
    if (!("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(
      "Namaste. Chotu is ready to help manage your everyday business."
    );
    const rate = speed === "Slow" ? 0.75 : speed === "Fast" ? 1.25 : speed === "Custom" ? customSpeed : 1;
    utterance.rate = rate;
    utterance.lang = responseLanguage === "Kannada" ? "kn-IN"
      : responseLanguage === "Hindi" ? "hi-IN"
      : responseLanguage === "Tamil" ? "ta-IN"
      : responseLanguage === "Telugu" ? "te-IN"
      : responseLanguage === "Malayalam" ? "ml-IN"
      : responseLanguage === "Marathi" ? "mr-IN"
      : responseLanguage === "Bengali" ? "bn-IN"
      : "en-IN";
    window.speechSynthesis.speak(utterance);
  };

  const saveCustomer = (event) => {
    event.preventDefault();
    const errors = {};
    const name = customer.name.trim();
    const phone = customer.phone.trim();
    const maxUdhaar = customer.maxUdhaar.trim();
    if (!name) errors.name = "Customer name is required.";
    if (!/^[6-9]\d{9}$/.test(phone.replace(/\D/g, "").slice(-10))) {
      errors.phone = "Enter a valid 10-digit Indian mobile number.";
    }
    if (maxUdhaar && (!Number.isFinite(Number(maxUdhaar)) || Number(maxUdhaar) < 0)) {
      errors.maxUdhaar = "Enter a valid limit of ₹0 or more.";
    }
    const duplicate = customers.some((item, index) =>
      index !== editingIndex && item.name.toLowerCase() === name.toLowerCase()
    );
    if (duplicate) errors.name = "A customer with this name already exists.";
    setCustomerErrors(errors);
    if (Object.keys(errors).length) return;

    const record = {
      name,
      phone: phone.replace(/\D/g, "").slice(-10),
      maxUdhaar: maxUdhaar ? Number(maxUdhaar) : "",
      description: customer.description.trim(),
      date: editingIndex !== null ? customers[editingIndex].date : new Date().toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
    };
    setCustomers((current) => editingIndex !== null
      ? current.map((item, index) => index === editingIndex ? record : item)
      : [...current, record]
    );
    setCustomer({ name: "", phone: "", maxUdhaar: "", description: "" });
    setEditingIndex(null);
  };

  const nextFromShop = () => {
    if (validateShop()) navigateStep(1);
  };

  const formatTime = (seconds) => `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;

  return (
    <div className="setup-page">
      <header className="setup-header">
        <a className="setup-brand" href="./landing.html"><img src="/chotu-logo.png" alt="Chotu.ai" /></a>
        <a className="setup-close" href="./landing.html" aria-label="Close setup">×</a>
      </header>

      {step < 3 && (
        <div className="progress-shell" aria-label={`Setup progress: step ${step + 1} of 4`}>
          {steps.map((item, index) => (
            <button
              type="button"
              key={item.number}
              className={`progress-step ${index === step ? "active" : ""} ${index < step ? "complete" : ""}`}
              onClick={() => index <= step && navigateStep(index)}
            >
              <span>{item.number}</span>
              <strong>{item.title}</strong>
            </button>
          ))}
        </div>
      )}

      <main className="setup-main">
        {step === 0 && (
          <section className="setup-section shop-step">
            <div className="setup-intro">
              <p className="setup-kicker">01 / Your Shop</p>
              <h1>Let&apos;s get your <em>business talking.</em></h1>
              <p>First, tell us about your shop. Your identity preview updates as you type.</p>
            </div>

            <div className="shop-layout">
              <form className="shop-form" onSubmit={(event) => event.preventDefault()}>
                <label>
                  <span>Shop Name *</span>
                  <input value={shop.name} onChange={(event) => setShop({ ...shop, name: event.target.value })} placeholder="e.g. Lakshmi Provision Store" />
                  {shopErrors.name && <small className="field-error">{shopErrors.name}</small>}
                </label>

                <fieldset>
                  <legend>Business Category *</legend>
                  <div className="category-grid">
                    {categories.map((category) => (
                      <button
                        type="button"
                        key={category}
                        className={`category-choice ${shop.category === category ? "selected" : ""}`}
                        onClick={() => setShop({ ...shop, category })}
                      >
                        <span>{category}</span>
                        <b>{shop.category === category ? "✓" : "+"}</b>
                      </button>
                    ))}
                  </div>
                  {shopErrors.category && <small className="field-error">{shopErrors.category}</small>}
                  {shop.category === "Other" && (
                    <label className="custom-category-field">
                      <span>Your Business Type *</span>
                      <input
                        value={shop.customCategory}
                        onChange={(event) => {
                          setShop({ ...shop, customCategory: event.target.value });
                          setShopErrors((errors) => ({ ...errors, customCategory: "" }));
                        }}
                        placeholder="e.g. Tailoring, stationery, hardware"
                      />
                      {shopErrors.customCategory && <small className="field-error">{shopErrors.customCategory}</small>}
                    </label>
                  )}
                </fieldset>

                <div className="form-row">
                  <label>
                    <span>Owner Name *</span>
                    <input value={shop.owner} onChange={(event) => setShop({ ...shop, owner: event.target.value })} placeholder="Owner's name" />
                    {shopErrors.owner && <small className="field-error">{shopErrors.owner}</small>}
                  </label>
                  <label>
                    <span>Shop Address <b>Optional</b></span>
                    <input value={shop.address} onChange={(event) => setShop({ ...shop, address: event.target.value })} placeholder="Area or full address" />
                  </label>
                </div>

                <label className="picture-upload">
                  <span>Owner Profile Picture</span>
                  {shop.picture ? (
                    <div className="picture-preview">
                      <img src={shop.picture} alt="Owner profile preview" />
                      <button type="button" onClick={(event) => { event.preventDefault(); setShop({ ...shop, picture: "" }); }}>Remove</button>
                    </div>
                  ) : (
                    <div className="upload-box">
                      <b>+</b>
                      <span>Upload owner photo</span>
                    </div>
                  )}
                  <input type="file" accept="image/*" onChange={handlePicture} />
                </label>
              </form>

              <aside className="shop-preview">
                <div className="preview-shape shape-yellow" />
                <div className="preview-shape shape-pink" />
                <p>Shop identity</p>
                <div className="preview-avatar">
                  {shop.picture ? <img src={shop.picture} alt="" /> : <Avatar name={shop.owner} />}
                </div>
                <h2>{shop.name || "Your Shop Name"}</h2>
                <span>{shop.category === "Other" ? (shop.customCategory || "Your business type") : (shop.category || "Choose category")}</span>
                <strong>{shop.owner || "Owner name"}</strong>
              </aside>
            </div>

            <div className="setup-actions">
              <BrutalButton onClick={nextFromShop} variant="purple">Continue</BrutalButton>
            </div>
          </section>
        )}

        {step === 1 && (
          <section className="setup-section voice-step">
            <div className="setup-intro split-intro">
              <div>
                <p className="setup-kicker">02 / Your Voice</p>
                <h1>Let&apos;s get familiar <em>with your voice.</em></h1>
              </div>
              <p>Chotu recognises who is speaking, so your business stays personal and secure.</p>
            </div>

            <div className="voice-layout">
              <article className="voice-card owner-voice">
                <div className="voice-card-heading">
                  <div>
                    <p>Owner voice</p>
                    <h2>Register My Voice</h2>
                  </div>
                  <span className={`voice-status status-${voiceStatus.toLowerCase().replace(/\s/g, "-")}`}>{voiceStatus}</span>
                </div>
                <div className={`waveform ${voiceStatus === "Recording" ? "recording" : ""}`} aria-hidden="true">
                  {Array.from({ length: 28 }).map((_, index) => <i key={index} style={{ "--bar": `${18 + ((index * 17) % 52)}px`, "--delay": `${(index % 7) * 60}ms` }} />)}
                </div>
                <div className="recording-row">
                  <strong>{formatTime(recordingSeconds)}</strong>
                  {voiceStatus === "Recording" ? (
                    <BrutalButton onClick={stopRecording} variant="red">Stop Recording</BrutalButton>
                  ) : (
                    <BrutalButton onClick={() => startRecording("owner")} variant={ownerRecordingUrl ? "lavender" : "purple"}>
                      {ownerRecordingUrl ? "Re-record" : "Start Recording"}
                    </BrutalButton>
                  )}
                  {ownerRecordingUrl && <audio controls src={ownerRecordingUrl} />}
                </div>
                <button type="button" className="text-action" onClick={saveOwnerVoice} disabled={!ownerRecordingUrl}>Save Voice Profile</button>
                <small className="integration-note">Speaker registration will persist when the existing voice-authentication API is connected.</small>
              </article>

              <article className="voice-card extra-voices">
                <div className="voice-card-heading">
                  <div>
                    <p>Authorised speakers</p>
                    <h2>Additional Voices</h2>
                  </div>
                  <b>{voices.length}</b>
                </div>

                {voices.map((voice, index) => (
                  <div className="speaker-row" key={`${voice.name}-${index}`}>
                    <Avatar name={voice.name} />
                    <div><strong>{voice.name}</strong><span>{voice.role || "Trusted speaker"}</span></div>
                    {voice.url && <audio controls src={voice.url} />}
                    <button type="button" onClick={() => setVoices((current) => current.filter((_, voiceIndex) => voiceIndex !== index))} aria-label={`Remove ${voice.name}`}>×</button>
                  </div>
                ))}

                {showVoiceForm ? (
                  <div className="extra-form">
                    <label><span>Person&apos;s Name</span><input value={extraVoice.name} onChange={(event) => setExtraVoice({ ...extraVoice, name: event.target.value })} /></label>
                    <label><span>Relationship / Role</span><input value={extraVoice.role} onChange={(event) => setExtraVoice({ ...extraVoice, role: event.target.value })} placeholder="Employee, family member..." /></label>
                    <div className="extra-record">
                      <span>{voiceStatusExtra}</span>
                      {voiceStatusExtra === "Recording" ? (
                        <BrutalButton onClick={stopRecording} variant="red">Stop</BrutalButton>
                      ) : (
                        <BrutalButton onClick={() => startRecording("extra")} variant="lavender">Record Voice</BrutalButton>
                      )}
                    </div>
                    <BrutalButton onClick={saveExtraVoice} variant="yellow">Save Speaker</BrutalButton>
                  </div>
                ) : (
                  <button type="button" className="add-voice" onClick={() => setShowVoiceForm(true)}>+ Add Another Voice</button>
                )}
              </article>
            </div>

            <section className="tts-section">
              <div className="tts-heading">
                <p className="setup-kicker">Text-to-speech voice</p>
                <h2>How should <em>Chotu sound?</em></h2>
                <p>Choose a familiar voice and configure how Chotu speaks.</p>
              </div>
              <div className="tts-layout">
                <div className="tts-options">
                  {[
                    ["Chetana", "Hindi / Kannada", "Warm, natural"],
                    ["Avinash", "Hindi / Kannada", "Warm, clear"],
                    ["Riya", "Hindi / English", "Friendly, youthful"],
                    ["Arjun", "Kannada / Hindi", "Confident, clear"]
                  ].map(([name, language, characteristics]) => (
                    <button type="button" className={`tts-card ${selectedTts === name ? "selected" : ""}`} onClick={() => setSelectedTts(name)} key={name}>
                      <span className="tts-radio" />
                      <div><strong>{name}</strong><b>{language}</b><small>{characteristics}</small></div>
                      {name === "Chetana" && <span className="preferred-tag">Preferred</span>}
                    </button>
                  ))}
                </div>
                <div className="tts-settings">
                  <fieldset>
                    <legend>Speaking Speed</legend>
                    <div className="speed-options">
                      {["Slow", "Normal", "Fast", "Custom"].map((item) => (
                        <button type="button" className={speed === item ? "selected" : ""} onClick={() => setSpeed(item)} key={item}>{item}</button>
                      ))}
                    </div>
                    {speed === "Custom" && (
                      <label className="speed-slider"><span>{customSpeed.toFixed(2)}×</span><input type="range" min="0.6" max="1.4" step="0.05" value={customSpeed} onChange={(event) => setCustomSpeed(Number(event.target.value))} /></label>
                    )}
                  </fieldset>
                  <fieldset>
                    <legend>Response Language</legend>
                    <div className="language-options">
                      {languages.map(([language, availability]) => (
                        <button type="button" className={responseLanguage === language ? "selected" : ""} onClick={() => availability === "Available" && setResponseLanguage(language)} disabled={availability !== "Available"} key={language}>
                          <span>{language}</span><small>{availability}</small>
                        </button>
                      ))}
                    </div>
                  </fieldset>
                  <label className="toggle-row">
                    <span><strong>Voice responses</strong><small>Speak Chotu&apos;s replies aloud</small></span>
                    <input type="checkbox" checked={voiceResponses} onChange={(event) => setVoiceResponses(event.target.checked)} />
                  </label>
                  <BrutalButton onClick={playVoice} variant="yellow" className={voiceResponses ? "" : "disabled-button"}>Play Sample</BrutalButton>
                </div>
              </div>
            </section>

            <div className="setup-actions split-actions">
              <BrutalButton onClick={() => navigateStep(0)} variant="lavender">Back</BrutalButton>
              <BrutalButton onClick={() => navigateStep(2)} variant="purple">Continue</BrutalButton>
            </div>
          </section>
        )}

        {step === 2 && (
          <section className="setup-section customers-step">
            <div className="setup-intro split-intro">
              <div>
                <p className="setup-kicker">03 / Your Customers</p>
                <h1>Let&apos;s add the people <em>who trust your shop.</em></h1>
              </div>
              <p>Create a customer list. Chotu will help you manage their credit records.</p>
            </div>

            <div className="customer-layout">
              <form className="customer-form" onSubmit={saveCustomer} noValidate>
                <p>{editingIndex !== null ? "Edit Customer" : "Add Customer"}</p>
                <label><span>Customer Name *</span><input value={customer.name} onChange={(event) => setCustomer({ ...customer, name: event.target.value })} placeholder="Full name" />{customerErrors.name && <small className="field-error">{customerErrors.name}</small>}</label>
                <label><span>WhatsApp Number *</span><input value={customer.phone} onChange={(event) => setCustomer({ ...customer, phone: event.target.value })} placeholder="10-digit mobile number" inputMode="numeric" />{customerErrors.phone && <small className="field-error">{customerErrors.phone}</small>}</label>
                <label>
                  <span>Maximum Udhaar Limit (₹) <b>Optional</b></span>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    inputMode="numeric"
                    value={customer.maxUdhaar}
                    onChange={(event) => setCustomer({ ...customer, maxUdhaar: event.target.value })}
                    placeholder="e.g. 5000"
                  />
                  {customerErrors.maxUdhaar && <small className="field-error">{customerErrors.maxUdhaar}</small>}
                </label>
                <label>
                  <span>Description <b>Optional</b></span>
                  <textarea
                    value={customer.description}
                    onChange={(event) => setCustomer({ ...customer, description: event.target.value })}
                    placeholder="Notes about this customer"
                    rows="3"
                  />
                </label>
                <BrutalButton type="submit" variant="purple">{editingIndex !== null ? "Save Customer" : "Add Customer"}</BrutalButton>
              </form>

              <div className="customer-table">
                <div className="table-heading"><strong>Customer</strong><strong>WhatsApp</strong><strong>Added</strong><strong>Actions</strong></div>
                {customers.length === 0 ? (
                  <div className="empty-customers"><span>＋</span><p>No customers added yet</p></div>
                ) : customers.map((item, index) => (
                  <div className="customer-row" key={`${item.name}-${index}`}>
                    <div className="customer-person">
                      <Avatar name={item.name} />
                      <div className="customer-person-copy">
                        <strong>{item.name}</strong>
                        {(item.maxUdhaar !== "" || item.description) && (
                          <span>
                            {item.maxUdhaar !== "" && `Limit ₹${Number(item.maxUdhaar).toLocaleString("en-IN")}`}
                            {item.maxUdhaar !== "" && item.description && " · "}
                            {item.description}
                          </span>
                        )}
                      </div>
                    </div>
                    <span>+91 {item.phone}</span>
                    <span>{item.date}</span>
                    <div className="row-actions">
                      <button type="button" onClick={() => { setEditingIndex(index); setCustomer({ name: item.name, phone: item.phone, maxUdhaar: item.maxUdhaar === "" ? "" : String(item.maxUdhaar), description: item.description || "" }); }}>Edit</button>
                      <button type="button" onClick={() => setDeleteIndex(index)}>Delete</button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <details className="preferences-card">
              <summary>Business &amp; voice preferences</summary>
              <div className="preferences-grid">
                <label><span>Preferred currency</span><select value={currency} onChange={(event) => setCurrency(event.target.value)}><option>INR (₹)</option></select></label>
                <label><span>Default transaction language</span><select value={responseLanguage} onChange={(event) => setResponseLanguage(event.target.value)}><option>Kannada</option><option>Hindi</option><option>English</option></select></label>
                <label><span>Opening time</span><input type="time" value={workingHours.open} onChange={(event) => setWorkingHours({ ...workingHours, open: event.target.value })} /></label>
                <label><span>Closing time</span><input type="time" value={workingHours.close} onChange={(event) => setWorkingHours({ ...workingHours, close: event.target.value })} /></label>
              </div>
            </details>

            <div className="setup-actions split-actions">
              <BrutalButton onClick={() => navigateStep(1)} variant="lavender">Back</BrutalButton>
              <BrutalButton onClick={() => navigateStep(3)} variant="yellow">Finish Setup</BrutalButton>
            </div>
          </section>
        )}

        {step === 3 && (
          <section className="success-step">
            <div className="success-art" aria-hidden="true">
              <div className="art-sun" />
              <div className="art-character"><span /><i /><b /></div>
              <div className="art-flower">✦</div>
            </div>
            <div className="success-copy">
              <p className="setup-kicker">04 / All Set!</p>
              <h1>Your business just got <em>a new voice.</em></h1>
              <p>Chotu is ready to help you keep your business organised, one conversation at a time.</p>
              <div className="success-summary">
                <div><span>Shop</span><strong>{shop.name || "Your Shop"}</strong></div>
                <div><span>Category</span><strong>{shop.category === "Other" ? (shop.customCategory || "Other") : (shop.category || "Not selected")}</strong></div>
                <div><span>Voice Profiles</span><strong>{voiceStatus === "Voice Registered" ? 1 + voices.length : voices.length}</strong></div>
                <div><span>Chotu Voice</span><strong>{selectedTts}</strong></div>
                <div><span>Language</span><strong>{responseLanguage}</strong></div>
                <div><span>Customers</span><strong>{customers.length}</strong></div>
              </div>
              <BrutalButton href="./index.html" variant="purple" className="dashboard-button">LET&apos;S MEET CHOTU</BrutalButton>
              <small>This prototype uses local state. Voice, customer and shop persistence require existing backend API integration.</small>
            </div>
          </section>
        )}
      </main>

      {deleteIndex !== null && (
        <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setDeleteIndex(null)}>
          <div className="delete-dialog" role="dialog" aria-modal="true" aria-labelledby="delete-title">
            <p>Remove customer</p>
            <h2 id="delete-title">Are you sure you want to remove this customer?</h2>
            <div>
              <BrutalButton onClick={() => setDeleteIndex(null)} variant="lavender">Cancel</BrutalButton>
              <BrutalButton onClick={() => { setCustomers((current) => current.filter((_, index) => index !== deleteIndex)); setDeleteIndex(null); }} variant="red">Delete Customer</BrutalButton>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
