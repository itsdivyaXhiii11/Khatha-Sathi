# 19 — Reminder calls & notifications

Voice-call style due reminders, planned into the app design (no new page):
when a promise falls due or breaks, or a balance crosses 30 days, the app
"calls" — a full-screen call card speaks the reminder aloud (Gnani TTS via
the local Chotu service when configured, otherwise the browser voice).

## Pieces

| Piece | File |
|---|---|
| Due detection (promises via `annotatePromises`, overdue balances, snoozes) | `src/app/lib/reminders.js` |
| Call screen (incoming reminder + outbound customer call, spoken sentence, WhatsApp deep link) | `src/app/components/ReminderCall.jsx` |
| Auto-check wiring (on open + every minute, only while idle) | `src/app/App.jsx` |
| Browser notifications (SW registration or page Notification) | `reminders.js` (`showReminderNotification`) |
| Web Push handling for a future backend sender | `public/sw.js` (`push` + `notificationclick`) |
| Settings toggles + test call | `src/app/screens/Settings.jsx` |
| Per-customer "Call to remind" | `src/app/screens/Customers.jsx` (detail actions) |

## Behavior

- **Triggers**: promise due today, promise overdue (broken), balance ≥ 30 days
  with no open promise reminder. Ranked broken → due → overdue.
- **Done** snoozes that reminder for 24h; **Later** snoozes 4h (persisted in
  `localStorage`, survives reloads).
- **Notifications** are opt-in (Settings → Reminder calls → Browser
  notifications) because they need a permission prompt; the call itself is on
  by default and can be turned off there too.
- **WhatsApp button** opens `wa.me` with the reminder prefilled to the
  customer (shopkeeper taps Send — nothing is sent automatically).

## Honest limits

- There is **no telephony**: the "call" happens inside the app/browser on
  this device. A real outbound phone call needs a backend telephony
  provider (e.g. Twilio) with keys and cost — out of scope for the local PWA.
- **Web Push** needs a server with VAPID keys to send while the app is
  closed. The service worker handlers are in place; locally shown
  notifications work while the app has run at least once (SW installed).
- Spoken reminders use the same TTS stack as the rest of the app (Gnani
  via the local Chotu service when configured, else browser speech).
