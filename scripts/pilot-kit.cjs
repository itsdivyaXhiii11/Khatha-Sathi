// Phase 14.6 — builds docs/pilot-kit/*.docx.  Run: NODE_PATH=$(npm root -g) node scripts/pilot-kit.cjs
const fs = require('fs');
const { Document, Packer, Paragraph, TextRun, HeadingLevel, LevelFormat, PageBreak } = require('docx');

const L = {
  en: {
    consent: 'Pilot consent form', points: [
      'Khatha Sathi is a student project being tested. It may make mistakes, so please keep writing your paper khata during the pilot.',
      'The ledger is stored on this phone. To turn speech into text, your voice is sent to an online speech service.',
      'We collect counts: entries, corrections, questions asked, taps and reply time.',
      'We will not publish customer names or phone numbers. Tell us before we copy anything from your ledger.',
      'Taking part is your choice. You can stop at any time and ask us to delete the pilot data we hold.'],
    opts: ['I agree to take part in the two-week pilot.', 'My voice recordings may be used for testing (optional).', 'My voice recordings may be published for research (optional).'],
    sign: ['Shop', 'Name', 'Signature', 'Date', 'Team contact'],
    script: 'Onboarding script', steps: ['Explain that this is a test and the paper khata continues.', 'Read the consent form aloud. Get the signature before opening the app.', 'Set the language, shop name and PIN. The shopkeeper types the PIN privately.', 'Practise one udhaar, one repayment, one correction and one balance question with a made-up customer, then undo the practice entries.', 'Open Reports and tap Start pilot.', 'Every evening, note the number of paper khata entries in the app.'],
    guide: 'One-page guide', say: 'Press the mic and say:',
    phrases: [['Add udhaar', 'Ramesh ka 340 udhaar'], ['Repayment', 'Ramesh ne 200 diye'], ['Fix the amount', 'nahi, 430'], ['Undo', 'cancel that'], ['Balance', 'what is Ramesh balance']],
    tip: 'Listen to the app read the entry back. If it is wrong, correct it at once. If the mic fails, write it in the paper khata.'
  },
  hi: {
    consent: 'पायलट सहमति पत्र', points: [
      'खाता साथी एक छात्र प्रोजेक्ट है जिसकी जाँच हो रही है। इससे गलती हो सकती है, इसलिए पायलट के दौरान कागज़ का खाता भी लिखते रहें।',
      'हिसाब इसी फ़ोन में रहता है। आवाज़ को लिखावट में बदलने के लिए उसे एक ऑनलाइन सेवा को भेजा जाता है।',
      'हम गिनती जमा करते हैं: एंट्री, सुधार, पूछे गए सवाल, टैप और जवाब का समय।',
      'हम ग्राहकों के नाम या फ़ोन नंबर प्रकाशित नहीं करेंगे। आपके खाते से कुछ भी कॉपी करने से पहले आपको बताएँगे।',
      'भाग लेना आपकी मर्ज़ी है। आप कभी भी रुक सकते हैं और हमारे पास मौजूद पायलट डेटा हटाने को कह सकते हैं।'],
    opts: ['मैं दो हफ़्ते के पायलट में भाग लेने को सहमत हूँ।', 'मेरी आवाज़ की रिकॉर्डिंग जाँच के लिए इस्तेमाल हो सकती है (वैकल्पिक)।', 'मेरी आवाज़ की रिकॉर्डिंग शोध के लिए प्रकाशित हो सकती है (वैकल्पिक)।'],
    sign: ['दुकान', 'नाम', 'हस्ताक्षर', 'तारीख', 'टीम का संपर्क'],
    script: 'शुरू कराने की स्क्रिप्ट', steps: ['बताएँ कि यह जाँच है और कागज़ का खाता चलता रहेगा।', 'सहमति पत्र पढ़कर सुनाएँ। ऐप खोलने से पहले हस्ताक्षर लें।', 'भाषा, दुकान का नाम और PIN सेट करें। PIN दुकानदार खुद, अकेले में डालें।', 'एक काल्पनिक ग्राहक से उधार, वापसी, सुधार और बैलेंस का अभ्यास करें, फिर अभ्यास की एंट्री रद्द करें।', 'रिपोर्ट खोलकर "पायलट शुरू करें" दबाएँ।', 'हर शाम कागज़ के खाते की एंट्री की गिनती ऐप में भरें।'],
    guide: 'एक पन्ने की गाइड', say: 'माइक दबाएँ और बोलें:',
    phrases: [['उधार लिखना', 'रमेश का 340 उधार'], ['पैसे वापस', 'रमेश ने 200 दिए'], ['रकम सुधारना', 'नहीं, 430'], ['रद्द करना', 'रद्द करो'], ['बाकी पूछना', 'रमेश का बैलेंस कितना है']],
    tip: 'ऐप एंट्री पढ़कर सुनाए तो ध्यान से सुनें। गलत हो तो तुरंत सुधारें। माइक न चले तो कागज़ के खाते में लिखें।'
  },
  kn: {
    consent: 'ಪೈಲಟ್ ಒಪ್ಪಿಗೆ ಪತ್ರ', points: [
      'ಖಾತಾ ಸಾಥಿ ಪರೀಕ್ಷೆಯಲ್ಲಿರುವ ವಿದ್ಯಾರ್ಥಿ ಪ್ರಾಜೆಕ್ಟ್. ಇದು ತಪ್ಪು ಮಾಡಬಹುದು, ಆದ್ದರಿಂದ ಪೈಲಟ್ ಸಮಯದಲ್ಲಿ ಕಾಗದದ ಖಾತೆಯನ್ನೂ ಬರೆಯಿರಿ.',
      'ಲೆಕ್ಕ ಈ ಫೋನ್‌ನಲ್ಲೇ ಇರುತ್ತದೆ. ಮಾತನ್ನು ಬರಹವಾಗಿಸಲು ನಿಮ್ಮ ಧ್ವನಿಯನ್ನು ಆನ್‌ಲೈನ್ ಸೇವೆಗೆ ಕಳುಹಿಸಲಾಗುತ್ತದೆ.',
      'ನಾವು ಎಣಿಕೆಗಳನ್ನು ಸಂಗ್ರಹಿಸುತ್ತೇವೆ: ನಮೂದುಗಳು, ತಿದ್ದುಪಡಿಗಳು, ಕೇಳಿದ ಪ್ರಶ್ನೆಗಳು, ಟ್ಯಾಪ್‌ಗಳು ಮತ್ತು ಉತ್ತರದ ಸಮಯ.',
      'ಗ್ರಾಹಕರ ಹೆಸರು ಅಥವಾ ಫೋನ್ ಸಂಖ್ಯೆಯನ್ನು ಪ್ರಕಟಿಸುವುದಿಲ್ಲ. ನಿಮ್ಮ ಖಾತೆಯಿಂದ ಏನನ್ನಾದರೂ ನಕಲಿಸುವ ಮೊದಲು ತಿಳಿಸುತ್ತೇವೆ.',
      'ಭಾಗವಹಿಸುವುದು ನಿಮ್ಮ ಆಯ್ಕೆ. ಯಾವಾಗ ಬೇಕಾದರೂ ನಿಲ್ಲಿಸಬಹುದು ಮತ್ತು ನಮ್ಮ ಬಳಿಯ ಪೈಲಟ್ ಡೇಟಾ ಅಳಿಸಲು ಕೇಳಬಹುದು.'],
    opts: ['ಎರಡು ವಾರಗಳ ಪೈಲಟ್‌ನಲ್ಲಿ ಭಾಗವಹಿಸಲು ಒಪ್ಪುತ್ತೇನೆ.', 'ನನ್ನ ಧ್ವನಿ ಮುದ್ರಣಗಳನ್ನು ಪರೀಕ್ಷೆಗೆ ಬಳಸಬಹುದು (ಐಚ್ಛಿಕ).', 'ನನ್ನ ಧ್ವನಿ ಮುದ್ರಣಗಳನ್ನು ಸಂಶೋಧನೆಗಾಗಿ ಪ್ರಕಟಿಸಬಹುದು (ಐಚ್ಛಿಕ).'],
    sign: ['ಅಂಗಡಿ', 'ಹೆಸರು', 'ಸಹಿ', 'ದಿನಾಂಕ', 'ತಂಡದ ಸಂಪರ್ಕ'],
    script: 'ಪ್ರಾರಂಭಿಸುವ ಸ್ಕ್ರಿಪ್ಟ್', steps: ['ಇದು ಪರೀಕ್ಷೆ, ಕಾಗದದ ಖಾತೆ ಮುಂದುವರಿಯುತ್ತದೆ ಎಂದು ತಿಳಿಸಿ.', 'ಒಪ್ಪಿಗೆ ಪತ್ರವನ್ನು ಓದಿ ಹೇಳಿ. ಆ್ಯಪ್ ತೆರೆಯುವ ಮೊದಲು ಸಹಿ ಪಡೆಯಿರಿ.', 'ಭಾಷೆ, ಅಂಗಡಿ ಹೆಸರು ಮತ್ತು PIN ಹೊಂದಿಸಿ. PIN ಅನ್ನು ಅಂಗಡಿಯವರೇ ಖಾಸಗಿಯಾಗಿ ಹಾಕಲಿ.', 'ಕಾಲ್ಪನಿಕ ಗ್ರಾಹಕರೊಂದಿಗೆ ಉದ್ರಿ, ಮರುಪಾವತಿ, ತಿದ್ದುಪಡಿ ಮತ್ತು ಬಾಕಿ ಕೇಳುವುದನ್ನು ಅಭ್ಯಾಸ ಮಾಡಿ, ನಂತರ ಅಭ್ಯಾಸದ ನಮೂದುಗಳನ್ನು ರದ್ದು ಮಾಡಿ.', 'ವರದಿಗಳನ್ನು ತೆರೆದು "ಪೈಲಟ್ ಪ್ರಾರಂಭಿಸಿ" ಒತ್ತಿ.', 'ಪ್ರತಿ ಸಂಜೆ ಕಾಗದದ ಖಾತೆಯ ನಮೂದುಗಳ ಸಂಖ್ಯೆಯನ್ನು ಆ್ಯಪ್‌ನಲ್ಲಿ ಬರೆಯಿರಿ.'],
    guide: 'ಒಂದು ಪುಟದ ಮಾರ್ಗದರ್ಶಿ', say: 'ಮೈಕ್ ಒತ್ತಿ ಹೇಳಿ:',
    phrases: [['ಉದ್ರಿ ಬರೆಯಲು', 'ರಮೇಶನಿಗೆ 340 ಉಧಾರ'], ['ಹಣ ಬಂದಾಗ', 'ರಮೇಶ್ 200 ಕೊಟ್ಟರು'], ['ಮೊತ್ತ ತಿದ್ದಲು', 'ತಪ್ಪು, 430'], ['ರದ್ದು ಮಾಡಲು', 'ರದ್ದು ಮಾಡಿ'], ['ಬಾಕಿ ಕೇಳಲು', 'ರಮೇಶ್ ಬಾಕಿ ಎಷ್ಟು']],
    tip: 'ಆ್ಯಪ್ ನಮೂದನ್ನು ಓದಿ ಹೇಳುವಾಗ ಕೇಳಿ. ತಪ್ಪಿದ್ದರೆ ತಕ್ಷಣ ತಿದ್ದಿ. ಮೈಕ್ ಕೆಲಸ ಮಾಡದಿದ್ದರೆ ಕಾಗದದ ಖಾತೆಯಲ್ಲಿ ಬರೆಯಿರಿ.'
  }
};

const h = (text) => new Paragraph({ text, heading: HeadingLevel.HEADING_1 });
const p = (text) => new Paragraph({ children: [new TextRun(text)] });
const item = (text, reference = 'b') => new Paragraph({ text, numbering: { reference, level: 0 } });
const font = { ascii: 'Arial', hAnsi: 'Arial', cs: 'Nirmala UI' };
const level = (format, text) => [{ level: 0, format, text, style: { paragraph: { indent: { left: 720, hanging: 360 } } } }];

for (const [lang, t] of Object.entries(L)) {
  const doc = new Document({
    styles: {
      default: { document: { run: { font, size: 24 }, paragraph: { spacing: { after: 140 } } }, heading1: { run: { font, size: 32, bold: true }, paragraph: { spacing: { before: 0, after: 200 }, keepNext: true } } }
    },
    numbering: { config: [{ reference: 'b', levels: level(LevelFormat.BULLET, '•') }, { reference: 'n', levels: level(LevelFormat.DECIMAL, '%1.') }] },
    sections: [{ children: [
      h(t.consent), ...t.points.map((x) => item(x)), ...t.opts.map((x) => p(`☐  ${x}`)), ...t.sign.map((x) => p(`${x}: ______________________`)),
      new Paragraph({ children: [new PageBreak()] }),
      h(t.script), ...t.steps.map((x) => item(x, 'n')),
      new Paragraph({ children: [new PageBreak()] }),
      h(t.guide), p(t.say), ...t.phrases.map(([k, v]) => new Paragraph({ children: [new TextRun({ text: `${k}: `, bold: true }), new TextRun(`“${v}”`)] })), p(t.tip)
    ] }]
  });
  Packer.toBuffer(doc).then((b) => fs.writeFileSync(`docs/pilot-kit/pilot-kit-${lang}.docx`, b));
}
