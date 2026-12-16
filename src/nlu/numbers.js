// Deterministic number parsing. The LLM never gets to do arithmetic: this module decides
// the amount, in every input form we expect from shopkeepers (digits, Hinglish, Devanagari,
// Kannada script, mixed, fractions).
//
//   parseAmounts('Ramesh ka teen sau chalis udhaar')  -> [{ value: 340, ... }]
//   parseAmounts('ಮುನ್ನೂರ ನಲವತ್ತು ರೂಪಾಯಿ')            -> [{ value: 340, ... }]
//   parseAmounts('1,200')                              -> [{ value: 1200, ... }]
//
// It is intentionally separate from intent/customer detection so every layer can be tested
// on its own, and so the LLM cross-check has an independent number to compare against.

const DEVANAGARI_DIGITS = /[०-९]/g;
const KANNADA_DIGITS = /[೦-೯]/g;

export function normalizeDigits(text) {
  return String(text ?? '')
    .replace(DEVANAGARI_DIGITS, (d) => String(d.charCodeAt(0) - 0x0966))
    .replace(KANNADA_DIGITS, (d) => String(d.charCodeAt(0) - 0x0ce6));
}

/* ------------------------------------------------------------------ lexicons */

const HINDI_0_99 = [
  'shunya', 'ek', 'do', 'teen', 'char', 'paanch', 'chhe', 'saat', 'aath', 'nau',
  'das', 'gyarah', 'barah', 'terah', 'chaudah', 'pandrah', 'solah', 'satrah', 'atharah', 'unnis',
  'bees', 'ikkis', 'baais', 'teis', 'chaubis', 'pachchis', 'chhabbis', 'sattais', 'atthais', 'untis',
  'tees', 'ikattis', 'battis', 'taintis', 'chauntis', 'paintis', 'chhattis', 'saintis', 'adtis', 'untalis',
  'chalis', 'iktalis', 'bayalis', 'taintalis', 'chavalis', 'paintalis', 'chhiyalis', 'saitalis', 'artalis', 'unchas',
  'pachas', 'ikyavan', 'baavan', 'tirpan', 'chauvan', 'pachpan', 'chhappan', 'sattavan', 'atthavan', 'unsath',
  'saath', 'iksath', 'baasath', 'tirsath', 'chausath', 'painsath', 'chhiyasath', 'sadsath', 'adsath', 'unhattar',
  'sattar', 'ikhattar', 'bahattar', 'tihattar', 'chauhattar', 'pachhattar', 'chhihattar', 'satattar', 'atthattar', 'unasi',
  'assi', 'ikyasi', 'bayasi', 'tirasi', 'chaurasi', 'pachasi', 'chhiyasi', 'sattasi', 'atthasi', 'navasi',
  'nabbe', 'ikyanave', 'baanave', 'tiranave', 'chauranave', 'pachanave', 'chhiyanave', 'sattanave', 'atthanave', 'ninyanave'
];

const HINDI_ALIASES = {
  panch: 5, chaar: 4, pach: 5, che: 6, chah: 6, chhah: 6, aat: 8, nao: 9,
  chaalis: 40, chaaalis: 40, pachaas: 50, bis: 20, tis: 30, pachis: 25, pachchis: 25, pachees: 25,
  barah: 12, bara: 12, tera: 13, gyaarah: 11, pandra: 15, solah: 16, aath: 8
};

// Devanagari 0–99, as returned by hi-IN speech recognition.
const DEVANAGARI_NUM = {
  'शून्य': 0, 'एक': 1, 'दो': 2, 'तीन': 3, 'चार': 4, 'पाँच': 5, 'पांच': 5, 'छह': 6, 'छः': 6, 'सात': 7, 'आठ': 8, 'नौ': 9,
  'दस': 10, 'ग्यारह': 11, 'बारह': 12, 'तेरह': 13, 'चौदह': 14, 'पंद्रह': 15, 'पन्द्रह': 15, 'सोलह': 16, 'सत्रह': 17,
  'अठारह': 18, 'उन्नीस': 19, 'बीस': 20, 'इक्कीस': 21, 'बाईस': 22, 'तेईस': 23, 'चौबीस': 24, 'पच्चीस': 25,
  'छब्बीस': 26, 'सत्ताईस': 27, 'अट्ठाईस': 28, 'उनतीस': 29, 'तीस': 30, 'इकतीस': 31, 'बत्तीस': 32, 'तैंतीस': 33,
  'चौंतीस': 34, 'पैंतीस': 35, 'छत्तीस': 36, 'सैंतीस': 37, 'अड़तीस': 38, 'उनतालीस': 39, 'चालीस': 40,
  'इकतालीस': 41, 'बयालीस': 42, 'तैंतालीस': 43, 'चवालीस': 44, 'पैंतालीस': 45, 'छियालीस': 46,
  'सैंतालीस': 47, 'अड़तालीस': 48, 'उनचास': 49, 'पचास': 50, 'इक्यावन': 51, 'बावन': 52, 'तिरपन': 53,
  'चौवन': 54, 'पचपन': 55, 'छप्पन': 56, 'सत्तावन': 57, 'अट्ठावन': 58, 'उनसठ': 59, 'साठ': 60,
  'इकसठ': 61, 'बासठ': 62, 'तिरसठ': 63, 'चौंसठ': 64, 'पैंसठ': 65, 'छियासठ': 66, 'सड़सठ': 67,
  'अड़सठ': 68, 'उनहत्तर': 69, 'सत्तर': 70, 'इकहत्तर': 71, 'बहत्तर': 72, 'तिहत्तर': 73, 'चौहत्तर': 74,
  'पचहत्तर': 75, 'छिहत्तर': 76, 'सतहत्तर': 77, 'अठहत्तर': 78, 'उनासी': 79, 'अस्सी': 80, 'इक्यासी': 81,
  'बयासी': 82, 'तिरासी': 83, 'चौरासी': 84, 'पचासी': 85, 'छियासी': 86, 'सत्तासी': 87, 'अट्ठासी': 88,
  'नवासी': 89, 'नब्बे': 90, 'इक्यानवे': 91, 'बानवे': 92, 'तिरानवे': 93, 'चौरानवे': 94, 'पचानवे': 95,
  'छियानवे': 96, 'सत्तानवे': 97, 'अट्ठानवे': 98, 'निन्यानवे': 99
};

const ENGLISH_TENS = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90
};
const ENGLISH_UNITS = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19
};

// Kannada numerals, romanised and in script. Compound hundreds are single words,
// which is why 300/400/700 are listed explicitly.
const KANNADA_NUM = {
  ondu: 1, eradu: 2, mooru: 3, mūru: 3, nalku: 4, aidu: 5, aaru: 6, elu: 7, entu: 8,
  ombattu: 9, hattu: 10, hannondu: 11, hanneradu: 12, hadimooru: 13, hadinalku: 14, hadinaidu: 15,
  hadanaru: 16, hadinelu: 17, hadinentu: 18, hattombattu: 19, ippattu: 20, muvattu: 30,
  nalavattu: 40, aivattu: 50, aravattu: 60, eppattu: 70, embattu: 80, tombattu: 90,
  nooru: 100, innooru: 200, munnooru: 300, naanooru: 400, ainooru: 500, aaranooru: 600,
  elunooru: 700, entunooru: 800, ombainooru: 900, savira: 1000, laksha: 100000
};

const KANNADA_SCRIPT_NUM = {
  'ಒಂದು': 1, 'ಎರಡು': 2, 'ಮೂರು': 3, 'ನಾಲ್ಕು': 4, 'ಐದು': 5, 'ಆರು': 6, 'ಏಳು': 7, 'ಎಂಟು': 8, 'ಒಂಬತ್ತು': 9,
  'ಹತ್ತು': 10, 'ಹನ್ನೊಂದು': 11, 'ಹನ್ನೆರಡು': 12, 'ಹದಿಮೂರು': 13, 'ಹದಿನಾಲ್ಕು': 14, 'ಹದಿನೈದು': 15,
  'ಹದಿನಾರು': 16, 'ಹದಿನೇಳು': 17, 'ಹದಿನೆಂಟು': 18, 'ಹತ್ತೊಂಬತ್ತು': 19, 'ಇಪ್ಪತ್ತು': 20, 'ಮೂವತ್ತು': 30,
  'ನಲವತ್ತು': 40, 'ಐವತ್ತು': 50, 'ಅರವತ್ತು': 60, 'ಎಪ್ಪತ್ತು': 70, 'ಎಂಬತ್ತು': 80, 'ತೊಂಬತ್ತು': 90,
  'ನೂರು': 100, 'ನೂರ': 100, 'ಇನ್ನೂರು': 200, 'ಮುನ್ನೂರು': 300, 'ಮುನ್ನೂರ': 300, 'ನಾನೂರು': 400,
  'ನಾನೂರ': 400, 'ಐನೂರು': 500, 'ಆರುನೂರು': 600, 'ಏಳುನೂರು': 700, 'ಎಂಟುನೂರು': 800,
  'ಒಂಬೈನೂರು': 900, 'ಸಾವಿರ': 1000, 'ಸಾವಿರದ': 1000, 'ಲಕ್ಷ': 100000
};

const MULTIPLIERS = {
  sau: 100, hundred: 100, nooru: 100, 'सौ': 100, 'ನೂರು': 100, 'ನೂರ': 100,
  hazaar: 1000, hazar: 1000, hajar: 1000, thousand: 1000, savira: 1000,
  'हज़ार': 1000, 'हजार': 1000, 'ಸಾವಿರ': 1000, 'ಸಾವಿರದ': 1000,
  lakh: 100000, lac: 100000, laksha: 100000, 'लाख': 100000, 'ಲಕ್ಷ': 100000,
  crore: 10000000, karod: 10000000, koti: 10000000, 'करोड़': 10000000, 'ಕೋಟಿ': 10000000
};

// frac = multiply the following chunk (1.5 sau = 150). add/sub adjust it (sadhe = +0.5).
const FRACTIONS = {
  dedh: { mode: 'mul', value: 1.5 }, derh: { mode: 'mul', value: 1.5 },
  dhai: { mode: 'mul', value: 2.5 }, dhaai: { mode: 'mul', value: 2.5 },
  adha: { mode: 'mul', value: 0.5 }, aadha: { mode: 'mul', value: 0.5 },
  sava: { mode: 'mul', value: 1.25 }, sawa: { mode: 'mul', value: 1.25 },
  paune: { mode: 'sub', value: 0.25 }, pone: { mode: 'sub', value: 0.25 },
  sadhe: { mode: 'add', value: 0.5 }, saade: { mode: 'add', value: 0.5 },
  mukkaal: { mode: 'mul', value: 0.75 }, mukkal: { mode: 'mul', value: 0.75 },
  'डेढ़': { mode: 'mul', value: 1.5 }, 'ढाई': { mode: 'mul', value: 2.5 },
  'आधा': { mode: 'mul', value: 0.5 }, 'सवा': { mode: 'mul', value: 1.25 },
  'पौने': { mode: 'sub', value: 0.25 }, 'साढ़े': { mode: 'add', value: 0.5 },
  'ಮುಕ್ಕಾಲ್': { mode: 'mul', value: 0.75 },
  // Kannada fractions: "ardha savira" = 500, "mooru kaalu savira" = 3250.
  ardha: { mode: 'fracadd', value: 0.5 }, 'ಅರ್ಧ': { mode: 'fracadd', value: 0.5 },
  kaalu: { mode: 'fracadd', value: 0.25 }, 'ಕಾಲು': { mode: 'fracadd', value: 0.25 },
  mukkaalu: { mode: 'fracadd', value: 0.75 }, 'ಮುಕ್ಕಾಲು': { mode: 'fracadd', value: 0.75 }
};

const JOINERS = new Set(['and', 'aur', 'और', 'ಮತ್ತು', 'plus']);

function buildNumberWords() {
  const map = new Map();
  const put = (word, value) => {
    if (!word || word.endsWith('_BAD')) return;
    if (!map.has(word)) map.set(word, value);
  };
  HINDI_0_99.forEach((w, i) => put(w, i));
  Object.entries(HINDI_ALIASES).forEach(([w, v]) => put(w, v));
  Object.entries(DEVANAGARI_NUM).forEach(([w, v]) => put(w, v));
  Object.entries(ENGLISH_UNITS).forEach(([w, v]) => put(w, v));
  Object.entries(ENGLISH_TENS).forEach(([w, v]) => put(w, v));
  Object.entries(KANNADA_NUM).forEach(([w, v]) => put(w, v));
  Object.entries(KANNADA_SCRIPT_NUM).forEach(([w, v]) => put(w, v));
  // Kannada fused compounds 21-99 ("ippattaidu" / "ಇಪ್ಪತ್ತೈದು" = 25): tens stem + unit.
  // Both the sandhi-joined and the plainly joined spellings map to the same value.
  const knTens = [
    [20, 'ippatta', 'ಇಪ್ಪತ್ತ'], [30, 'moovatta', 'ಮೂವತ್ತ'], [40, 'nalavatta', 'ನಲವತ್ತ'],
    [50, 'aivatta', 'ಐವತ್ತ'], [60, 'aravatta', 'ಅರವತ್ತ'], [70, 'eppatta', 'ಎಪ್ಪತ್ತ'],
    [80, 'embatta', 'ಎಂಬತ್ತ'], [90, 'tombatta', 'ತೊಂಬತ್ತ']
  ];
  const knUnits = [
    [1, 'ondu', 'ೊಂದು'], [2, 'eradu', 'ೆರಡು'], [3, 'mooru', 'ಮೂರು'], [4, 'naalku', 'ನಾಲ್ಕು'],
    [5, 'aidu', 'ೈದು'], [6, 'aaru', 'ಾರು'], [7, 'elu', 'ೇಳು'], [8, 'entu', 'ೆಂಟು'], [9, 'ombattu', 'ೊಂಬತ್ತು']
  ];
  for (const [tens, stemRoman, stemScript] of knTens) {
    for (const [unit, roman, scriptSuffix] of knUnits) {
      put(stemRoman + roman, tens + unit);
      put(stemRoman.slice(0, -1) + roman, tens + unit); // sandhi spelling ("tombattombattu")
      put(stemScript + scriptSuffix, tens + unit);
    }
  }
  // Sandhi spellings for the commonest roman forms.
  for (const [word, value] of Object.entries({
    ippattondu: 21, ippatteradu: 22, ippattamooru: 23, ippattaidu: 25, ippattaaru: 26,
    moovattandondu: 31, moovattanderadu: 32, moovattamooru: 33
  })) put(word, value);
  return map;
}

const NUMBER_WORDS = buildNumberWords();

function classify(tok) {
  if (!tok) return null;
  if (tok in FRACTIONS) return { kind: 'frac', ...FRACTIONS[tok] };
  if (tok in MULTIPLIERS) return { kind: 'mult', value: MULTIPLIERS[tok] };
  if (NUMBER_WORDS.has(tok)) return { kind: 'num', value: NUMBER_WORDS.get(tok) };
  return null;
}

/* ------------------------------------------------------------------ evaluation */

function evaluateRun(run) {
  let total = 0;
  let chunk = 0;
  let frac = null;

  for (const t of run) {
    if (t.kind === 'frac') {
      frac = t;
      continue;
    }
    if (t.kind === 'num') {
      let v = t.value;
      if (frac) {
        if (frac.mode === 'mul') v = v * frac.value;
        else if (frac.mode === 'add') v = v + frac.value;
        else v = v - frac.value;
        frac = null;
      }
      chunk += v;
      continue;
    }
    if (t.kind === 'mult') {
      let base = chunk;
      if (frac) {
        // "dedh sau" / "mukkaal sau": the fraction scales the multiplier itself.
        // "mooru kaalu savira": an integer already read adds the fraction (3.25 x 1000).
        if (frac.mode === 'fracadd') {
          base = (chunk || 0) + frac.value;
        } else {
          base = base || 1;
          base *= frac.mode === 'mul' ? frac.value : 1;
          if (frac.mode === 'add') base += frac.value;
          if (frac.mode === 'sub') base -= frac.value;
        }
        frac = null;
      }
      if (t.value === 100) {
        chunk = (base || 1) * 100;
      } else {
        total += (base || 1) * t.value;
        chunk = 0;
      }
    }
  }
  if (frac) chunk += frac.value !== undefined ? (frac.mode === 'sub' ? -frac.value : frac.value) : 0;
  return Math.round(total + chunk);
}

/* ------------------------------------------------------------------ public */

const isNumericToken = (tok) => /^\d+(?:[.,]\d+)?$/.test(tok);

/**
 * All plausible amounts in the text, in reading order.
 * @returns {Array<{value:number, start:number, end:number, text:string, kind:'digits'|'words', confidence:number}>}
 */
export function parseAmounts(text) {
  // Speech/typed Hinglish often glues the currency word to the number: "200rs", "100rupees".
  const normalized = normalizeDigits(String(text ?? ''))
    .toLowerCase()
    .replace(/(\d)\s*(?:rs\.?|rupees?|rupaye?|inr)(?=\s|$|[^\p{L}])/giu, '$1 ')
    .replace(/(\d)\s*(?:रुपये|रुपया|रुपए|ರೂಪಾಯಿ)/gu, '$1 ');
  const rawTokens = normalized.split(/\s+/).filter(Boolean);
  if (!rawTokens.length) return [];

  const out = [];
  let run = [];
  let runStart = -1;
  let runText = [];

  const flush = () => {
    if (!run.length) return;
    const value = evaluateRun(run);
    if (value > 0) {
      const hasDigits = /[0-9]/.test(runText.join(' '));
      out.push({
        value,
        start: runStart,
        end: runStart + runText.length,
        text: runText.join(' '),
        kind: hasDigits ? 'digits' : 'words',
        confidence: hasDigits ? 0.99 : 0.9
      });
    }
    run = [];
    runStart = -1;
    runText = [];
  };

  rawTokens.forEach((raw, i) => {
    const tok = raw.replace(/^[^\p{L}\p{N}\p{M}]+|[^\p{L}\p{N}\p{M}]+$/gu, '');
    if (!tok) { flush(); return; }

    const numeric = isNumericToken(tok);
    if (numeric) {
      // Digits stand alone; a word run before them is flushed ("Ramesh 340").
      flush();
      run = [{ kind: 'num', value: Math.round(parseFloat(tok.replace(/,/g, ''))) }];
      runStart = i;
      runText = [tok];
      flush();
      return;
    }

    const c = classify(tok);
    if (c) {
      // "do" after "de/kar/le" is a verb ("de do"), not the number two.
      if (tok === 'do' && ['de', 'kar', 'le', 'dedo', 'likh'].includes(rawTokens[i - 1])) { flush(); return; }
      if (!run.length) runStart = i;
      run.push(c);
      runText.push(tok);
      return;
    }

    if (JOINERS.has(tok) && run.length) return;
    flush();
  });
  flush();

  return out;
}

/** The amount the parser is most confident about, or null. */
export function parseAmount(text) {
  const found = parseAmounts(text);
  if (!found.length) return null;
  // Prefer an explicit digit; otherwise the largest word amount ("do sau" beats "do").
  const digits = found.filter((c) => c.kind === 'digits');
  const pool = digits.length ? digits : found;
  return pool.reduce((best, c) => (c.value > best.value ? c : best)).value;
}

/** Amount for read-back in Hinglish. */
export function amountToSpeech(n) {
  return `${Number(n).toLocaleString('en-IN')} rupaye`;
}

export const _lexicons = { NUMBER_WORDS, MULTIPLIERS, FRACTIONS };
