// Tiny local voice relay for Gnani. The browser can neither set Gnani's auth header nor
// open the vendor WebSocket directly, so this process holds the key and forwards bytes.
//
//   npm run voice:relay   (reads .env / .env.local automatically)
//   VITE_GNANI_RELAY_URL=http://localhost:8787 npm run dev
//
// Endpoints:
//   WS  /stt?language_code=hi-IN&model=prisma-v3.0&keyterms=[...]
//   POST /tts   { text, language, voice, model, audio_config }
//   POST /llm/parse { prompt } -> { text }   (OpenAI-compatible chat completions;
//        LLM_API_KEY + LLM_MODEL + optional LLM_BASE_URL stay server-side)
//   POST /receipt/send { to, body, channel } -> { ok, providerId }
//        whatsapp: Meta WhatsApp Cloud API (WHATSAPP_TOKEN + WHATSAPP_PHONE_ID)
//        sms: generic JSON provider (SMS_BASE_URL + SMS_API_KEY, POST /send)
//   GET  /health
//
// This is intentionally small and auditable. It is not a multi-tenant service: add your own
// auth/rate limits before exposing it publicly.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';

// Load local env files so `npm run voice:relay` works without extra flags.
// Real shell env always wins; .env.local overrides .env (same as Vite).
for (const file of ['.env', '.env.local']) {
  try {
    const text = fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq < 1) continue;
      const key = trimmed.slice(0, eq).trim();
      let value = trimmed.slice(eq + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      if (process.env[key] === undefined) process.env[key] = value;
    }
  } catch { /* file optional */ }
}

const PORT = Number(process.env.VOICE_RELAY_PORT || 8787);
const GNANI_KEY = String(process.env.GNANI_API_KEY || '').trim();
const GROQ_KEY = String(process.env.GROQ_API_KEY || '').trim();
const GROQ_MODEL = String(process.env.GROQ_MODEL || 'openai/gpt-oss-20b').trim();
const GNANI_STT_MODEL = String(process.env.GNANI_STT_MODEL || 'prisma-v3.0').trim();
const GNANI_TTS_MODEL = String(process.env.GNANI_TTS_MODEL || 'timbre-v3.0').trim();
const GNANI_TTS_VOICE = String(process.env.GNANI_TTS_VOICE || 'Shivani').trim();
const LLM_KEY = String(process.env.LLM_API_KEY || GROQ_KEY || '').trim();
const LLM_BASE_URL = String(
  process.env.LLM_BASE_URL || (process.env.LLM_API_KEY ? 'https://api.openai.com/v1' : 'https://api.groq.com/openai/v1')
).replace(/\/+$/, '');
const LLM_MODEL = String(process.env.LLM_MODEL || (process.env.LLM_API_KEY ? '' : GROQ_MODEL) || '').trim();
const WHATSAPP_TOKEN = String(process.env.WHATSAPP_TOKEN || '').trim();
const WHATSAPP_PHONE_ID = String(process.env.WHATSAPP_PHONE_ID || '').trim();
const WHATSAPP_BASE_URL = String(process.env.WHATSAPP_BASE_URL || 'https://graph.facebook.com/v21.0').replace(/\/+$/, '');
// Optional template for business-initiated WhatsApp messages (outside the 24h
// customer-service window Meta requires an approved template). Leave empty to
// send plain text inside an open conversation.
const WHATSAPP_TEMPLATE_NAME = String(process.env.WHATSAPP_TEMPLATE_NAME || '').trim();
const WHATSAPP_TEMPLATE_LANG = String(process.env.WHATSAPP_TEMPLATE_LANG || 'en').trim();
const SMS_API_KEY = String(process.env.SMS_API_KEY || '').trim();
const SMS_BASE_URL = String(process.env.SMS_BASE_URL || '').replace(/\/+$/, '');

/** Normalise an Indian mobile number to WhatsApp's digits-only international form. */
function normalisePhone(raw) {
  let to = String(raw || '').replace(/[^\d+]/g, '');
  if (to.startsWith('+')) to = to.slice(1);
  if (to.length === 11 && to.startsWith('0')) to = to.slice(1); // 09876543210 -> 9876543210
  if (to.length === 10) to = `91${to}`;
  if (to.length === 13 && to.startsWith('091')) to = to.slice(1);
  return /^\d{10,15}$/.test(to) ? to : '';
}
const STT_URL = 'wss://api.vachana.ai/stt/v3/stream';
const TTS_URL = 'https://api.vachana.ai/api/v1/tts/inference';
const LANGUAGES = new Set(['hi-IN', 'kn-IN', 'en-IN', 'indic-auto']);

/** Compact STT lifecycle logging: message types only, never audio or transcripts. */
function logStt(...parts) {
  console.log(`[stt ${new Date().toISOString()}]`, ...parts);
}

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function asciiJson(value) {
  return String(value).replace(/[^\x00-\x7f]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

function readBody(req, limit = 32_000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  cors(res);
  const url = new URL(req.url || '/', `http://localhost:${PORT}`);

  if (req.method === 'OPTIONS') {
    res.writeHead(204).end();
    return;
  }

  if (url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      configured: Boolean(GNANI_KEY),
      llm: Boolean(LLM_KEY && LLM_MODEL),
      receipts: {
        whatsapp: Boolean(WHATSAPP_TOKEN && WHATSAPP_PHONE_ID),
        whatsappTemplate: WHATSAPP_TEMPLATE_NAME || null,
        sms: Boolean(SMS_API_KEY && SMS_BASE_URL)
      },
      providers: {
        gnani: Boolean(GNANI_KEY),
        groq: Boolean(GROQ_KEY)
      },
      models: {
        llm: LLM_MODEL || null,
        groq: GROQ_MODEL,
        gnaniStt: GNANI_STT_MODEL,
        gnaniTts: GNANI_TTS_MODEL,
        gnaniTtsVoice: GNANI_TTS_VOICE
      }
    }));
    return;
  }

  if (url.pathname === '/llm/parse' && req.method === 'POST') {
    if (!LLM_KEY || !LLM_MODEL) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'LLM_API_KEY/LLM_MODEL are not set' }));
      return;
    }
    try {
      const payload = JSON.parse(await readBody(req, 64_000) || '{}');
      const prompt = String(payload.prompt || '');
      if (!prompt) throw new Error('bad prompt');
      const upstream = await fetch(`${LLM_BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${LLM_KEY}` },
        body: JSON.stringify({
          model: LLM_MODEL,
          temperature: 0,
          messages: [{ role: 'user', content: prompt }]
        })
      });
      if (!upstream.ok) {
        const detail = await upstream.text().catch(() => '');
        res.writeHead(upstream.status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'llm failed', detail: detail.slice(0, 300) }));
        return;
      }
      const data = await upstream.json();
      const text = data?.choices?.[0]?.message?.content || '';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ text }));
    } catch (err) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: String(err?.message || err) }));
    }
    return;
  }

  if (url.pathname === '/receipt/send' && req.method === 'POST') {
    try {
      const payload = JSON.parse(await readBody(req, 32_000) || '{}');
      const channel = String(payload.channel || 'whatsapp').toLowerCase();
      const body = String(payload.body || '').trim();
      if (!body || body.length > 1000) throw new Error('bad body');
      const to = normalisePhone(payload.to);
      if (!to) throw new Error('bad phone number');

      if (channel === 'whatsapp') {
        if (!WHATSAPP_TOKEN || !WHATSAPP_PHONE_ID) {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'WHATSAPP_TOKEN/WHATSAPP_PHONE_ID are not set' }));
          return;
        }
        const template = payload.template && typeof payload.template === 'object' ? payload.template : {};
        const templateName = String(template.name || WHATSAPP_TEMPLATE_NAME || '').trim();
        const templateLang = String(template.language || WHATSAPP_TEMPLATE_LANG || 'en').trim();
        const params = Array.isArray(template.params) ? template.params : Array.isArray(payload.params) ? payload.params : [body];
        let message;
        if (templateName) {
          message = {
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to,
            type: 'template',
            template: {
              name: templateName,
              language: { code: templateLang },
              ...(params.length ? { components: [{ type: 'body', parameters: params.map((text) => ({ type: 'text', text: String(text).slice(0, 1000) })) }] } : {})
            }
          };
        } else {
          message = {
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to,
            type: 'text',
            text: { body }
          };
        }
        const upstream = await fetch(`${WHATSAPP_BASE_URL}/${WHATSAPP_PHONE_ID}/messages`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${WHATSAPP_TOKEN}` },
          body: JSON.stringify(message)
        });
        const data = await upstream.json().catch(() => ({}));
        if (!upstream.ok) {
          const detail = data?.error?.message || JSON.stringify(data).slice(0, 300);
          res.writeHead(upstream.status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'whatsapp send failed', detail }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, channel, mode: templateName ? 'template' : 'text', providerId: data?.messages?.[0]?.id || null }));
        return;
      }

      if (channel === 'sms') {
        if (!SMS_API_KEY || !SMS_BASE_URL) {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'SMS_API_KEY/SMS_BASE_URL are not set' }));
          return;
        }
        const upstream = await fetch(`${SMS_BASE_URL}/send`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SMS_API_KEY}` },
          body: JSON.stringify({ to, body })
        });
        const data = await upstream.json().catch(() => ({}));
        if (!upstream.ok) {
          res.writeHead(upstream.status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'sms send failed', detail: JSON.stringify(data).slice(0, 300) }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, channel, providerId: data?.id || data?.messageId || null }));
        return;
      }

      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'bad channel' }));
    } catch (err) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: String(err?.message || err) }));
    }
    return;
  }

  if (url.pathname === '/tts' && req.method === 'POST') {
    if (!GNANI_KEY) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'GNANI_API_KEY is not set' }));
      return;
    }
    try {
      const raw = await readBody(req);
      const payload = JSON.parse(raw || '{}');
      if (!payload.text || String(payload.text).length > 2048) throw new Error('bad text');
      const upstream = await fetch(TTS_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key-ID': GNANI_KEY
        },
        body: JSON.stringify({
          text: String(payload.text),
          voice: payload.voice || GNANI_TTS_VOICE,
          model: payload.model || GNANI_TTS_MODEL,
          language: payload.language || 'hi-IN',
          audio_config: payload.audio_config || { sample_rate: 48000, container: 'mp3', bitrate: '128k' }
        })
      });
      if (!upstream.ok) {
        const detail = await upstream.text().catch(() => '');
        res.writeHead(upstream.status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'tts failed', detail: detail.slice(0, 300) }));
        return;
      }
      const audio = Buffer.from(await upstream.arrayBuffer());
      res.writeHead(200, {
        'Content-Type': upstream.headers.get('content-type') || 'audio/mpeg',
        'Content-Length': audio.length,
        'Cache-Control': 'no-store'
      });
      res.end(audio);
    } catch (err) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: String(err?.message || err) }));
    }
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'not found' }));
});

const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url || '/', `http://localhost:${PORT}`);
  if (url.pathname !== '/stt') {
    socket.destroy();
    return;
  }
  if (!GNANI_KEY) {
    socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
    socket.destroy();
    return;
  }

  const language = url.searchParams.get('language_code') || 'hi-IN';
  const model = String(process.env.GNANI_STT_MODEL || '').trim() || url.searchParams.get('model') || GNANI_STT_MODEL;
  const keyterms = url.searchParams.get('keyterms') || '';
  if (!LANGUAGES.has(language)) {
    socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
    socket.destroy();
    return;
  }

  const headers = {
    'x-api-key-id': GNANI_KEY,
    model,
    language_code: language,
    'x-sample-rate': '16000',
    format: 'transcribe',
    'x-idle-timeout-sec': '30',
    'x-vad-threshold': '0.5',
    // 500 ms cut people off mid-sentence whenever they paused for a breath.
    'x-min-silence-ms': '900'
  };
  if (keyterms) headers.keyterms = asciiJson(keyterms);

  wss.handleUpgrade(req, socket, head, (browser) => {
    const upstream = new WebSocket(STT_URL, { headers });
    const queue = [];
    let opened = false;
    logStt('browser connected', { language, model, keyterms: keyterms ? keyterms.length : 0 });

    const sendUpstream = (data, binary) => {
      if (upstream.readyState === WebSocket.OPEN) {
        upstream.send(data, { binary });
      } else if (binary && queue.length < 200) {
        queue.push(data);
      }
    };

    browser.on('message', (data, isBinary) => {
      if (isBinary) {
        sendUpstream(data, true);
        return;
      }
      // The page needs `commit`; all other control frames stay blocked.
      try {
        const msg = JSON.parse(data.toString());
        if (msg?.type === 'commit') sendUpstream(JSON.stringify(msg), false);
      } catch { /* ignore malformed text */ }
    });

    upstream.on('open', () => {
      opened = true;
      logStt('upstream open', { queued: queue.length });
      for (const frame of queue.splice(0)) upstream.send(frame, { binary: true });
    });

    upstream.on('message', (data, isBinary) => {
      if (browser.readyState !== WebSocket.OPEN) return;
      if (!isBinary) {
        try {
          const msg = JSON.parse(data.toString());
          if (msg?.type) {
            logStt('upstream message', msg.type, msg.type === 'error' ? String(msg.message || msg.error || '') : '');
          }
        } catch { /* forward non-JSON control frames as-is */ }
        browser.send(data.toString());
      }
    });

    upstream.on('error', (err) => {
      logStt('upstream error', err?.message || 'unknown');
      try { browser.send(JSON.stringify({ type: 'error', message: 'STT upstream error' })); } catch { /* ignore */ }
      try { browser.close(1011, 'upstream error'); } catch { /* ignore */ }
    });

    upstream.on('close', (code, reason) => {
      logStt('upstream close', code, reason?.toString() || '');
      try { browser.close(1000, 'upstream closed'); } catch { /* ignore */ }
    });

    browser.on('close', (code, reason) => {
      logStt('browser close', code, reason?.toString() || '');
      try { upstream.close(); } catch { /* ignore */ }
    });

    browser.on('error', (err) => {
      logStt('browser error', err?.message || 'unknown');
      try { upstream.close(); } catch { /* ignore */ }
    });

    if (!opened) {
      // `opened` is only informational; frames queue until the upstream opens.
    }
  });
});

server.listen(PORT, () => {
  console.log(`Voice relay listening on http://localhost:${PORT}`);
  console.log(GNANI_KEY ? 'Gnani key: loaded (server-side only)' : 'Gnani key: missing — set GNANI_API_KEY');
  console.log(`Gnani STT model: ${GNANI_STT_MODEL} · TTS model/voice: ${GNANI_TTS_MODEL}/${GNANI_TTS_VOICE}`);
  console.log(LLM_KEY && LLM_MODEL ? `LLM: ${LLM_MODEL} via ${LLM_BASE_URL} (server-side only)` : 'LLM: missing — set LLM_API_KEY/LLM_MODEL or GROQ_API_KEY');
  console.log(WHATSAPP_TOKEN && WHATSAPP_PHONE_ID ? 'WhatsApp receipts: configured (server-side only)' : 'WhatsApp receipts: missing — set WHATSAPP_TOKEN and WHATSAPP_PHONE_ID');
  console.log(SMS_API_KEY && SMS_BASE_URL ? 'SMS receipts: configured (server-side only)' : 'SMS receipts: missing — set SMS_API_KEY and SMS_BASE_URL');
});
