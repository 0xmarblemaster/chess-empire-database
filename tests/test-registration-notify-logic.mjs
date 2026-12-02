/**
 * PRD_REGISTRATION_EVENTS.md — supabase/functions/tournaments-api/notify-logic.mjs
 *
 *  - normalizePhone: KZ variants → +7XXXXXXXXXX, other 10–15 digits → +digits.
 *  - deliveryFor: test mode only ever targets the test phone; live targets the
 *    real phone; skip_reason when there is no target.
 *  - formatDateRu / endTime, null-safe.
 *  - buildMessageRu: created / cancelled, student + guest, missing fields never
 *    print 'null' / 'undefined'.
 *  - decorateEvent.
 *
 * Run: node tests/test-registration-notify-logic.mjs
 */
import assert from 'node:assert/strict';
import {
  normalizePhone, deliveryFor, formatDateRu, endTime, buildMessageRu, decorateEvent,
} from '../supabase/functions/tournaments-api/notify-logic.mjs';

let passed = 0;
function check(msg, fn) {
  fn();
  passed++;
  console.log(`  ✓ ${msg}`);
}

const STUDENT = {
  registration_id: '11111111-1111-1111-1111-111111111111',
  registered_at: '2026-12-01T10:00:00+00:00',
  source: 'web',
  participant: { type: 'student', student_id: 's1', student_code: 'CE-00452', first_name: 'Алия', last_name: 'Ким', full_name: 'Алия Ким', parent_name: 'Ирина' },
  contact: { phone: '8 (701) 123-45-67', phone_source: 'parent_phone', email: null },
  tournament: { id: 't1', name: 'Кубок Декабря', league: 'B', date: '2026-12-05', start_time: '14:30', time_format: '10+5', rounds: 7, status: 'open', estimated_duration_minutes: 120 },
  branch: { id: 'b1', name: 'Гагарина', address: 'пр. Гагарина 1' },
};
const GUEST = {
  ...STUDENT,
  participant: { type: 'guest', student_id: null, student_code: null, first_name: 'Гость', last_name: 'Тестов', full_name: 'Гость Тестов', parent_name: null },
  contact: { phone: '+7 702 000 00 02', phone_source: 'guest_contact', email: null },
  tournament: { ...STUDENT.tournament, league: null, start_time: null },
  branch: { id: null, name: null, address: null },
};
const noNullish = (s) => assert.ok(!/null|undefined/.test(s), `no null/undefined in: ${s}`);

console.log('\nnormalizePhone');
check('KZ 8XXXXXXXXXX with formatting', () => assert.equal(normalizePhone('8 (701) 123-45-67'), '+77011234567'));
check('KZ 7XXXXXXXXXX', () => assert.equal(normalizePhone('77011234567'), '+77011234567'));
check('KZ +7 with spaces', () => assert.equal(normalizePhone(' +7 701 123 45 67 '), '+77011234567'));
check('other 10–15 digits → +digits', () => {
  assert.equal(normalizePhone('+44 20 7946 0958'), '+442079460958');
  assert.equal(normalizePhone('+8 123 456 78 90'), '+81234567890');
});
check('too short / too long / letters / non-string → null', () => {
  assert.equal(normalizePhone('12345'), null);
  assert.equal(normalizePhone('1234567890123456'), null);
  assert.equal(normalizePhone('call me 8701'), null);
  assert.equal(normalizePhone(''), null);
  assert.equal(normalizePhone(null), null);
  assert.equal(normalizePhone(87011234567), null);
});

console.log('\ndeliveryFor');
check('default mode is test and never targets the real phone', () => {
  assert.deepEqual(deliveryFor('87011234567', { testPhone: '+7 777 000 00 00' }),
    { mode: 'test', send_to: '+77770000000', original_phone: '87011234567' });
  assert.deepEqual(deliveryFor('87011234567'),
    { mode: 'test', send_to: null, original_phone: '87011234567', skip_reason: 'test_phone_not_set' });
});
check('unknown mode behaves as test', () => {
  assert.equal(deliveryFor('87011234567', { mode: 'LIVE', testPhone: null }).send_to, null);
  assert.equal(deliveryFor('87011234567', { mode: 'prod', testPhone: '87770000000' }).send_to, '+77770000000');
});
check('live mode targets the normalized real phone', () => {
  assert.deepEqual(deliveryFor('8 701 123 45 67', { mode: 'live', testPhone: '87770000000' }),
    { mode: 'live', send_to: '+77011234567', original_phone: '8 701 123 45 67' });
});
check('live mode without a usable phone → no_phone', () => {
  assert.deepEqual(deliveryFor(null, { mode: 'live' }),
    { mode: 'live', send_to: null, original_phone: null, skip_reason: 'no_phone' });
  assert.equal(deliveryFor('abc', { mode: 'live' }).skip_reason, 'no_phone');
});

console.log('\nformatDateRu / endTime');
check('formatDateRu', () => {
  assert.equal(formatDateRu('2026-12-05'), '05.12.2026');
  assert.equal(formatDateRu(null), null);
  assert.equal(formatDateRu('soon'), null);
});
check('endTime', () => {
  assert.equal(endTime('14:30', 120), '16:30');
  assert.equal(endTime('23:15', 120), '01:15');
  assert.equal(endTime('9:05', 120), '11:05');
  assert.equal(endTime(null, 120), null);
  assert.equal(endTime('14:30', undefined), null);
});

console.log('\nbuildMessageRu');
check('created, full student payload', () => {
  assert.equal(buildMessageRu(STUDENT, 'created'),
    'Здравствуйте! Алия Ким зарегистрирован(а) на турнир «Кубок Декабря» (Лига B), Гагарина (пр. Гагарина 1). ' +
    'Дата: 05.12.2026, начало в 14:30. Продолжительность — около 2 часов (до ~16:30). Chess Empire');
});
check('created, guest without league / start time / branch', () => {
  const msg = buildMessageRu(GUEST, 'created');
  assert.equal(msg,
    'Здравствуйте! Гость Тестов зарегистрирован(а) на турнир «Кубок Декабря». ' +
    'Дата: 05.12.2026. Продолжительность — около 2 часов. Chess Empire');
  noNullish(msg);
});
check('branch without address', () => {
  const msg = buildMessageRu({ ...STUDENT, branch: { name: 'Гагарина', address: null } }, 'created');
  assert.ok(msg.includes('(Лига B), Гагарина. Дата'));
});
check('cancelled', () => {
  assert.equal(buildMessageRu(STUDENT, 'cancelled'),
    'Здравствуйте! Регистрация Алия Ким на турнир «Кубок Декабря» (05.12.2026) отменена. Chess Empire');
});
check('empty / null payload never prints null or undefined', () => {
  for (const p of [null, undefined, {}, { participant: {}, tournament: {}, branch: {} }]) {
    noNullish(buildMessageRu(p, 'created'));
    noNullish(buildMessageRu(p, 'cancelled'));
  }
  assert.equal(buildMessageRu(null, 'cancelled'), 'Здравствуйте! Регистрация Участник на турнир отменена. Chess Empire');
});

console.log('\ndecorateEvent');
check('adds delivery + message, keeps the event fields', () => {
  const evt = { seq: 7, event: 'cancelled', occurred_at: 'x', registration_id: 'r', still_registered: false, payload: GUEST };
  const out = decorateEvent(evt, { mode: 'test', testPhone: '87770000000' });
  assert.equal(out.seq, 7);
  assert.equal(out.payload, GUEST);
  assert.deepEqual(out.delivery, { mode: 'test', send_to: '+77770000000', original_phone: '+7 702 000 00 02' });
  assert.equal(out.message.ru, buildMessageRu(GUEST, 'cancelled'));
  assert.ok(!('delivery' in evt), 'input event not mutated');
});
check('event without payload: no phone, still a message', () => {
  const out = decorateEvent({ seq: 1, event: 'created', payload: null }, { mode: 'live' });
  assert.equal(out.delivery.skip_reason, 'no_phone');
  noNullish(out.message.ru);
});

console.log(`\n=== Summary ===\n  passed: ${passed}\n`);
