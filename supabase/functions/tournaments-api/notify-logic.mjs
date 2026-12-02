// Pure helpers for the WhatsApp registration confirmations served by
// tournaments-api (GET /registrations/events, GET /registrations/:id).
//
// No Deno APIs and no dependencies: imported by index.ts and unit-tested under
// Node (tests/test-registration-notify-logic.mjs).
//
// Delivery is TEST mode unless WHATSAPP_NOTIFY_MODE = 'live': the message goes
// only to WHATSAPP_TEST_PHONE, never to the parent / guest. send_to = null
// means "do not send".

// '+7XXXXXXXXXX' for KZ numbers (8XXXXXXXXXX / 7XXXXXXXXXX / +7…); otherwise
// '+' + digits for 10–15 digits; else null. Spaces, dots, dashes and parens
// are ignored.
export function normalizePhone(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!/^\+?[0-9\s().-]+$/.test(s)) return null;
  const digits = s.replace(/\D/g, '');
  const plus = s[0] === '+';
  if (digits.length === 11 && (digits[0] === '7' || (!plus && digits[0] === '8'))) {
    return '+7' + digits.slice(1);
  }
  if (digits.length >= 10 && digits.length <= 15) return '+' + digits;
  return null;
}

export function deliveryFor(phone, { mode, testPhone } = {}) {
  const live = mode === 'live';
  const send_to = normalizePhone(live ? phone : testPhone);
  const delivery = { mode: live ? 'live' : 'test', send_to, original_phone: phone ?? null };
  if (!send_to) delivery.skip_reason = live ? 'no_phone' : 'test_phone_not_set';
  return delivery;
}

// '2026-12-05' → '05.12.2026'; null for anything else.
export function formatDateRu(date) {
  const m = typeof date === 'string' ? /^(\d{4})-(\d{2})-(\d{2})/.exec(date) : null;
  return m ? `${m[3]}.${m[2]}.${m[1]}` : null;
}

// '14:30' + 120 → '16:30' (wraps past midnight); null for a missing / bad time.
export function endTime(start, minutes) {
  const m = typeof start === 'string' ? /^(\d{1,2}):(\d{2})/.exec(start) : null;
  if (!m || !Number.isFinite(minutes)) return null;
  const total = (((Number(m[1]) * 60 + Number(m[2]) + minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

const text = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);

export function buildMessageRu(payload, eventType) {
  const p = payload || {};
  const t = p.tournament || {};
  const b = p.branch || {};
  const who = text(p.participant?.full_name) || 'Участник';
  const name = text(t.name) ? ` «${text(t.name)}»` : '';
  const date = formatDateRu(t.date);

  if (eventType === 'cancelled') {
    return `Здравствуйте! Регистрация ${who} на турнир${name}${date ? ` (${date})` : ''} отменена. Chess Empire`;
  }

  const league = text(t.league) ? ` (Лига ${text(t.league)})` : '';
  const address = text(b.address) ? ` (${text(b.address)})` : '';
  const branch = text(b.name) ? `, ${text(b.name)}${address}` : '';
  const start = text(t.start_time);
  const end = endTime(start, t.estimated_duration_minutes ?? 120);
  const when = date
    ? ` Дата: ${date}${start ? `, начало в ${start}` : ''}.`
    : (start ? ` Начало в ${start}.` : '');
  return `Здравствуйте! ${who} зарегистрирован(а) на турнир${name}${league}${branch}.${when}` +
    ` Продолжительность — около 2 часов${end ? ` (до ~${end})` : ''}. Chess Empire`;
}

export function decorateEvent(evt, opts) {
  return {
    ...evt,
    delivery: deliveryFor(evt.payload?.contact?.phone ?? null, opts),
    message: { ru: buildMessageRu(evt.payload, evt.event) },
  };
}
