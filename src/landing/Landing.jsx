import { useEffect, useRef, useState } from "react";
import ChotuLandingOrb from "./ChotuLandingOrb.jsx";

const greetings = [
  { text: "WELCOME", lang: "English", dir: "ltr" },
  { text: "স্বাগতম", lang: "অসমীয়া", dir: "ltr" },
  { text: "স্বাগতম", lang: "বাংলা", dir: "ltr" },
  { text: "जोबोर", lang: "बोड़ो", dir: "ltr" },
  { text: "तुहाडा स्वागत ऐ", lang: "डोगरी", dir: "ltr" },
  { text: "સ્વાગત છે", lang: "ગુજરાતી", dir: "ltr" },
  { text: "स्वागत है", lang: "हिन्दी", dir: "ltr" },
  { text: "ಸ್ವಾಗತ", lang: "ಕನ್ನಡ", dir: "ltr" },
  { text: "خٲش آمد", lang: "کٲشُر", dir: "rtl" },
  { text: "येवकार", lang: "कोंकणी", dir: "ltr" },
  { text: "स्वागत अछि", lang: "मैथिली", dir: "ltr" },
  { text: "സ്വാഗതം", lang: "മലയാളം", dir: "ltr" },
  { text: "ꯍꯥꯡꯒꯣ", lang: "ꯃꯩꯇꯩ", dir: "ltr" },
  { text: "स्वागत आहे", lang: "मराठी", dir: "ltr" },
  { text: "स्वागत छ", lang: "नेपाली", dir: "ltr" },
  { text: "ସ୍ୱାଗତ", lang: "ଓଡ଼ିଆ", dir: "ltr" },
  { text: "ਜੀ ਆਇਆਂ ਨੂੰ", lang: "ਪੰਜਾਬੀ", dir: "ltr" },
  { text: "स्वागतम्", lang: "संस्कृतम्", dir: "ltr" },
  { text: "ᱥᱟᱹᱜᱩᱱ ᱫᱟᱨᱟᱢ", lang: "ᱥᱟᱱᱛᱟᱞᱤ", dir: "ltr" },
  { text: "ڀلي ڪري آيا", lang: "سنڌي", dir: "rtl" },
  { text: "வரவேற்கிறோம்", lang: "தமிழ்", dir: "ltr" },
  { text: "స్వాగతం", lang: "తెలుగు", dir: "ltr" },
  { text: "خوش آمدید", lang: "اردو", dir: "rtl" }
];

const languageNames = [
  "অসমীয়া", "বাংলা", "बड़ो", "डोगरी", "ગુજરાતી", "हिन्दी",
  "ಕನ್ನಡ", "کٲشُر", "कोंकणी", "मैथिली", "മലയാളം", "ꯃꯩꯇꯩ",
  "मराठी", "नेपाली", "ଓଡ଼ିଆ", "ਪੰਜਾਬੀ", "संस्कृतम्",
  "ᱥᱟᱱᱛᱟᱞᱤ", "سنڌي", "தமிழ்", "తెలుగు", "اردو"
];


const APP = "./index.html";
const app = (hash = "") => `${APP}${hash ? `#${hash}` : ""}`;

// Every built feature, featured — each card opens the real screen in the app.
const FEATURES = [
  { title: "Voice Khata", text: "Speak \u201cRamesh ka teen sau chalis udhaar\u201d in Hindi, Kannada or English. Amounts in words and digits are parsed exactly — then read back before anything saves.", href: app() },
  { title: "Balance Ask", text: "\u201cLakshmi ka kitna baaki hai?\u201d is answered from the ledger itself — spoken aloud and shown on screen, never guessed.", href: app("/ask") },
  { title: "Customers & Ageing", text: "Every customer’s balance, advances and 0–7 / 8–30 / 30+ day ageing in one list — fuzzy names are clarified, duplicates merged safely.", href: app("/customers") },
  { title: "Corrections & Audit Trail", text: "Mistakes are fixed by new signed entries, never edits. The whole khata sits in a tamper-evident hash chain you can verify any time.", href: app("/audit") },
  { title: "Reports & Exports", text: "Outstanding totals, ageing buckets, CSV/JSON export and a spoken summary — plus a large-text mode for tired eyes.", href: app("/reports") },
  { title: "Statements", text: "A running-balance statement for any customer — sent on WhatsApp with one tap or printed to PDF from the browser.", href: app("/customers") },
  { title: "Bahi Import", text: "Photograph the paper khata or paste its text. Entries are proposed, matched and checked — nothing is saved until you review.", href: app("/bahi") },
  { title: "Supplier Khata", text: "The reverse khata: what you owe suppliers, with the same voice flow — \u201csupplier Stock se 1200 liye\u201d, \u201c500 diye\u201d.", href: app("/khata") },
  { title: "Bulk Entry Review", text: "Several name–amount pairs in one sentence open a review list. Check each entry, see the total, then commit only what you kept.", href: app() },
  { title: "Collections Promises", text: "Record a customer’s spoken promise — \u201ckal dunga\u201d — and track due dates, kept promises and broken ones in ledger order.", href: app("/customers") },
  { title: "Private & Offline", text: "PIN lock, encrypted storage on your phone, structured backups with verified restore — and it keeps working without network.", href: app("/settings") },
  { title: "Disputes, Staff & Speaker", text: "A disputes inbox for \u201cgalat hai\u201d claims, staff mode with owner approvals, and speaker enrolment for the shop’s own voices.", href: app("/disputes") }
];

function Logo({ inverse = false }) {
  return (
    <a className={`brand ${inverse ? "brand-inverse" : ""}`} href="#home" aria-label="Chotu.ai home">
      <img src="/chotu-logo.png" alt="Chotu.ai" />
    </a>
  );
}

function RippleButton({ children, href, variant = "primary", className = "" }) {
  const handleClick = (event) => {
    const button = event.currentTarget;
    const rect = button.getBoundingClientRect();
    const ripple = document.createElement("span");
    const size = Math.max(rect.width, rect.height);
    ripple.className = "ripple";
    ripple.style.width = `${size}px`;
    ripple.style.height = `${size}px`;
    ripple.style.left = `${event.clientX - rect.left - size / 2}px`;
    ripple.style.top = `${event.clientY - rect.top - size / 2}px`;
    button.appendChild(ripple);
    window.setTimeout(() => ripple.remove(), 650);
  };

  return (
    <a className={`button button-${variant} ${className}`} href={href} onClick={handleClick}>
      <span>{children}</span>
    </a>
  );
}

function useReveal() {
  useEffect(() => {
    const elements = document.querySelectorAll("[data-reveal]");
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12 }
    );
    elements.forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, []);
}

function Counter({ value, suffix = "", label }) {
  const ref = useRef(null);
  const [count, setCount] = useState(0);

  useEffect(() => {
    const node = ref.current;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        const numericValue = typeof value === "number" ? value : 95;
        const duration = 1400;
        const start = performance.now();
        const tick = (now) => {
          const progress = Math.min((now - start) / duration, 1);
          const eased = 1 - Math.pow(1 - progress, 3);
          setCount(Math.round(numericValue * eased));
          if (progress < 1) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        observer.disconnect();
      },
      { threshold: 0.5 }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [value]);

  return (
    <div className="stat" ref={ref}>
      <div className="stat-number">
        {typeof value === "number" ? `${count}${suffix}` : value}
      </div>
      <p>{label}</p>
    </div>
  );
}

function App() {
  const [greetingIndex, setGreetingIndex] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useReveal();

  useEffect(() => {
    const interval = window.setInterval(() => {
      setGreetingIndex((index) => (index + 1) % greetings.length);
    }, 1500);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const greeting = greetings[greetingIndex];

  return (
    <div className="site-shell">
      <header className={`nav-wrap ${scrolled ? "nav-scrolled" : ""}`}>
        <nav className="nav" aria-label="Primary navigation">
          <Logo />
          <button
            className={`menu-button ${menuOpen ? "menu-open" : ""}`}
            type="button"
            aria-label="Toggle navigation"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <span />
            <span />
          </button>
          <div className={`nav-links ${menuOpen ? "nav-links-open" : ""}`}>
            <a href="#home" onClick={() => setMenuOpen(false)}>Home</a>
            <a href="#about" onClick={() => setMenuOpen(false)}>About</a>
            <a href="#features" onClick={() => setMenuOpen(false)}>Features</a>
            <a href="#how-it-works" onClick={() => setMenuOpen(false)}>How It Works</a>
            <a href="#contact" onClick={() => setMenuOpen(false)}>Contact</a>
          </div>
          <div className="nav-actions">
            <a className="nav-signin" href="./index.html#/settings">Sign In</a>
            <RippleButton href="#/setup" variant="nav" className="nav-get-started">Get Started</RippleButton>
          </div>
        </nav>
      </header>

      <main>
        <section className="hero" id="home">
          <div className="hero-media" aria-label="Chotu.ai promotional video">
            <video
              autoPlay
              muted
              loop
              playsInline
              preload="metadata"
              poster="/chotu-logo.png"
            >
              <source src="/chotu-hero.mp4" type="video/mp4" />
            </video>
          </div>

          <div className="hero-glass" data-reveal>
            <div className="welcome-stage" key={greetingIndex} dir={greeting.dir}>
              <span className="welcome-kicker">{greeting.lang}</span>
              <span className="welcome-text">{greeting.text}</span>
            </div>
            <h1>
              <span>Your Business Never Stops.</span>
              <span>Neither Should <em>Your Khata.</em></span>
            </h1>
            <p className="hero-copy">
              Meet Chotu — your voice-powered business companion. Record transactions,
              manage your daily accounts and stay in control, simply by speaking.
            </p>
            <div className="hero-actions">
              <RippleButton href="#/setup" variant="primary">Get Started</RippleButton>
              <RippleButton href="#features" variant="secondary">Discover Chotu</RippleButton>
            </div>
          </div>
        </section>

        <section className="targets" id="about">
          <div className="targets-heading" data-reveal>
            <p className="eyebrow light">Built for everyday business</p>
            <h2>Small Business.<br />Big Possibilities.</h2>
            <span className="target-label">Development targets</span>
          </div>
          <div className="stats-grid">
            <Counter value={0} label="Target manual taps per transaction." />
            <Counter value={95} suffix="%" label="Target entry accuracy after confirmation." />
            <div className="stat" data-reveal>
              <div className="stat-number">&lt;2 <small>sec</small></div>
              <p>Target time to first spoken reply.</p>
            </div>
            <div className="stat" data-reveal>
              <div className="stat-number">22</div>
              <p>Languages in India's Eighth Schedule.</p>
            </div>
          </div>
        </section>

        <section className="problems section-pad" id="features">
          <div className="section-heading" data-reveal>
            <p className="eyebrow">Why Chotu</p>
            <h2>Running a business is hard enough.<br /><em>Managing accounts shouldn’t be.</em></h2>
          </div>
          <div className="problem-grid">
            {FEATURES.map((feature, index) => (
              <a
                className="problem-card feature-card"
                data-reveal
                style={{ "--delay": `${(index % 3) * 90}ms` }}
                key={feature.title}
                href={feature.href}
              >
                <div className="problem-image feature-image">
                  <span>{String(index + 1).padStart(2, "0")}</span>
                </div>
                <h3>{feature.title}</h3>
                <p>{feature.text}</p>
                <span className="feature-open">Open in app →</span>
              </a>
            ))}
          </div>
        </section>

        <section className="workflow section-pad" id="how-it-works">
          <div className="section-heading" data-reveal>
            <p className="eyebrow">How it works</p>
            <h2>Just Speak. <em>Chotu Takes Care of the Khata.</em></h2>
          </div>
          <div className="workflow-grid">
            {[
              ["01", "Speak", "The shopkeeper speaks naturally in their preferred language."],
              ["02", "Understand", "Chotu processes the spoken transaction."],
              ["03", "Confirm", "The shopkeeper reviews and confirms the transaction."],
              ["04", "Save", "The confirmed transaction is recorded in the digital khata."]
            ].map(([number, title, text], index) => (
              <article className="workflow-step" data-reveal style={{ "--delay": `${index * 110}ms` }} key={title}>
                <div className="step-top">
                  <span>{number}</span>
                  <i />
                </div>
                <h3>{title}</h3>
                <p>{text}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="businesses section-pad">
          <div className="section-heading" data-reveal>
            <p className="eyebrow">Built for real work</p>
            <h2>One Assistant. <em>Different Businesses.</em></h2>
          </div>
          <div className="business-list">
            {[
              {
                name: "Kirana Stores",
                text: "From groceries to daily credit entries, keep your khata moving while the counter stays busy.",
                image: "https://images.unsplash.com/photo-1604719312566-8912e9227c6a?auto=format&fit=crop&w=1500&q=88"
              },
              {
                name: "Cafes & Restaurants",
                text: "Handle everyday transactions without interrupting the rhythm of your business.",
                image: "https://images.unsplash.com/photo-1554118811-1e0d58224f24?auto=format&fit=crop&w=1500&q=88"
              },
              {
                name: "Medical Stores",
                text: "Keep everyday sales and credit records organised while serving customers.",
                image: "https://images.unsplash.com/photo-1584982751601-97dcc096659c?auto=format&fit=crop&w=1500&q=88"
              }
            ].map((business, index) => (
              <article className="business-card" data-reveal style={{ "--delay": `${index * 100}ms` }} key={business.name}>
                <div className="business-image">
                  <img src={business.image} alt={business.name} loading="lazy" />
                </div>
                <div className="business-copy">
                  <p>{String(index + 1).padStart(2, "0")}</p>
                  <h3>{business.name}</h3>
                  <span>{business.text}</span>
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className="languages section-pad">
          <div className="language-heading" data-reveal>
            <p className="eyebrow">Voice-first, by design</p>
            <h2>Your Language.<br />Your Business. <em>Your Comfort.</em></h2>
            <p>
              Chotu is designed around a multilingual voice-first approach, so people can
              interact naturally in the language they prefer. Broader language coverage
              remains a development goal.
            </p>
          </div>
          <div className="language-grid" aria-label="Indian language names">
            {languageNames.map((language, index) => (
              <div className="language-name" data-reveal style={{ "--delay": `${(index % 6) * 60}ms` }} key={language}>
                {language}
              </div>
            ))}
          </div>
        </section>

        <section className="closing" id="contact">
          <div className="closing-inner" data-reveal>
            <p className="eyebrow light">Start simpler</p>
            <h2>Your Khata Deserves<br />a Smarter Way.</h2>
            <p>Less paperwork. More time for what matters.</p>
            <RippleButton href="#/setup" variant="light">Get Started with Chotu</RippleButton>
          </div>
        </section>
      </main>

      <footer>
        <div className="footer-main">
          <div className="footer-brand">
            <Logo inverse />
            <p>A voice-powered business companion for easier everyday accounting.</p>
          </div>
          <div className="footer-column">
            <h3>Explore</h3>
            <a href="#home">Home</a>
            <a href="#about">About</a>
            <a href="#features">Features</a>
            <a href="#how-it-works">How It Works</a>
            <a href="#contact">Contact</a>
          </div>
          <div className="footer-column">
            <h3>Account</h3>
            <a href="./index.html#/settings">Sign In</a>
            <a href="#/setup">Sign Up</a>
          </div>
          <div className="footer-column">
            <h3>Legal</h3>
            <a href="./index.html#/settings">Privacy Policy</a>
            <a href="./index.html#/settings">Terms &amp; Conditions</a>
          </div>
        </div>
        <div className="footer-bottom">
          <span>© {new Date().getFullYear()} Chotu.ai</span>
          <span>Built for Indian small businesses</span>
        </div>
      </footer>
      <ChotuLandingOrb />
    </div>
  );
}

export default App;
