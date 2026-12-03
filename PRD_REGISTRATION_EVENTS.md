# Tournament registration events feed (WhatsApp confirmations)

Goal: an external agent with the Chess Empire API key can, in ONE call, get every new
tournament registration and every cancellation (students AND guests, site AND admin),
with everything needed to write and send a WhatsApp confirmation: registration id,
created time, participant name, parent/guest phone, tournament (name, league = "group"),
branch + address, date, start time, ~2h duration. The DB/API only supplies data;
the external agent does the sending. (Update 2026-12-03: the test-mode gate was removed —
send_to is always the real normalized phone.)

Repo: this worktree (/tmp/ced-wa, branch feat/registration-events off origin/main).
DO NOT apply anything to the live database, do NOT deploy, do NOT push. Files + tests + commits only.
Never `git add -A`; add specific files. Conventional commit messages.

## Live schema facts (verified)
- tournament_registrations(id uuid pk, tournament_id uuid not null FK tournaments ON DELETE CASCADE,
  student_id uuid FK students ON DELETE CASCADE, registered_at timestamptz not null, player_name text,
  source text check in (web,telegram,whatsapp,online,admin), external_contact text, display_name text).
  Replica identity default. Currently NO user triggers on it.
- tournament_guest_contacts(registration_id uuid pk FK tournament_registrations ON DELETE CASCADE,
  first_name, last_name, rating int, age int, phone text not null, email text, created_at). RLS on.
  Guest contact row is inserted by admin RPCs in the SAME transaction but AFTER the registration row
  (so an AFTER INSERT trigger on registrations can't see it yet).
- tournaments(id, name, league text ('A'/'B'/'C'/null), tournament_date date, start_time time (nullable),
  time_format, rounds, status, capacity, branch_id).
- branches(id, name, location text = address).
- students(id, first_name, last_name, student_code, parent_name, parent_phone, parent_email, branch_id, status).
- Cancellation = hard DELETE of the registration row (from tournaments-api DELETE /registrations/:id,
  admin RPC admin_remove_tournament_registration, or cascades from tournament/student delete).

## Part 1 — migration `supabase/migrations/115_tournament_registration_events.sql` (+ `115_..._verify.sql`)
Follow the style of recent migrations (e.g. 114, 102). Idempotent (CREATE ... IF NOT EXISTS / OR REPLACE, DROP TRIGGER IF EXISTS).
1. Table `public.tournament_registration_events`:
   seq bigserial primary key, event text not null check (event in ('created','cancelled')),
   registration_id uuid not null, tournament_id uuid, student_id uuid, source text,
   occurred_at timestamptz not null default now(), snapshot jsonb.
   Index on (registration_id). RLS enabled, NO policies; REVOKE ALL from anon, authenticated
   (only service_role / the edge function reads it).
2. `public.registration_notification_payload(p_registration_id uuid) returns jsonb`
   STABLE, SECURITY DEFINER, `SET search_path = public`. Returns NULL if registration not found. Else:
   ```
   {
     registration_id, registered_at, source,
     participant: { type: 'student'|'guest', student_id, student_code, first_name, last_name,
                    full_name, parent_name },          -- guest: names from guest contact, else split player_name/display_name
     contact: { phone, phone_source: 'parent_phone'|'guest_contact'|null, email },
     tournament: { id, name, league, date (tournament_date), start_time ('HH24:MI' or null),
                   time_format, rounds, status, estimated_duration_minutes: 120 },
     branch: { id, name, address }
   }
   ```
   Student name: students.first_name/last_name; fallback to registration display_name/player_name.
3. Trigger function `public.tg_tournament_registration_events()` SECURITY DEFINER, search_path=public:
   - AFTER INSERT FOR EACH ROW → insert event 'created' with registration_id, tournament_id, student_id, source,
     snapshot = jsonb_build_object('registered_at', NEW.registered_at, 'player_name', NEW.player_name).
   - BEFORE DELETE FOR EACH ROW → insert event 'cancelled' with snapshot = registration_notification_payload(OLD.id)
     (BEFORE so the guest contact row still exists). RETURN OLD.
   Two triggers: `trg_tournament_registration_events_ins` (AFTER INSERT) and `trg_tournament_registration_events_del` (BEFORE DELETE).
   No backfill (feed starts empty; consumers start at seq 0).
4. `public.get_registration_events(p_since_seq bigint default 0, p_limit int default 100) returns jsonb`
   STABLE, SECURITY DEFINER, search_path=public. Clamp limit to 1..500. Returns
   `{ events: [...], last_seq: <max seq returned or p_since_seq>, has_more: bool }`, ordered by seq asc, seq > p_since_seq.
   Each event: `{ seq, event, occurred_at, registration_id, still_registered: bool, payload }` where
   payload = coalesce(live registration_notification_payload(registration_id),
                      snapshot of the latest 'cancelled' event for that registration_id,
                      the event's own snapshot).
   still_registered = registration row currently exists.
5. GRANT EXECUTE on the 2 read functions ONLY to service_role; REVOKE from public, anon, authenticated.
   Trigger fn: revoke execute from public/anon/authenticated.
6. Verify file `115_..._verify.sql`: wrapped in BEGIN … ROLLBACK, creates a temp tournament + a student
   registration + a guest registration (via direct inserts incl. guest contact), deletes one, asserts
   (RAISE EXCEPTION on failure) created/cancelled events exist with phone in cancelled snapshot, payload shape,
   get_registration_events since-filter + has_more, and that anon/authenticated have no SELECT on the table.
   Prints 'OK n/n' style NOTICE lines like other *_verify.sql files.

## Part 2 — notification logic `supabase/functions/tournaments-api/notify-logic.mjs` (pure, no Deno APIs)
Exports:
- `normalizePhone(raw)` → E.164-ish '+7XXXXXXXXXX' for KZ numbers (8XXXXXXXXXX / 7XXXXXXXXXX / +7…, strip spaces/()-),
  otherwise '+' + digits if 10–15 digits, else null.
- `deliveryFor(phone, { mode, testPhone })`: mode 'live' → send_to = normalized phone;
  any other mode (default 'test') → send_to = normalized testPhone or null (never the real phone).
  Returns `{ mode: 'live'|'test', send_to, original_phone }`. If send_to is null, `{ ..., skip_reason: 'no_phone'|'test_phone_not_set' }`.
- `formatDateRu('2026-12-05')` → '05.12.2026'; `endTime('14:30', 120)` → '16:30' (null-safe).
- `buildMessageRu(payload, eventType)`:
  created → "Здравствуйте! {full_name} зарегистрирован(а) на турнир «{name}»{ league? ` (Лига {league})`}{ branch? `, {branch name}{address? ` ({address})`}`}. Дата: {dd.mm.yyyy}{start? `, начало в {HH:MM}`}. Продолжительность — около 2 часов{start? ` (до ~{end})`}. Chess Empire"
  cancelled → "Здравствуйте! Регистрация {full_name} на турнир «{name}» ({dd.mm.yyyy}) отменена. Chess Empire"
  Missing fields must never print 'null'/'undefined'.
- `decorateEvent(evt, opts)` → evt + `{ delivery, message: { ru } }`.
Tests: `tests/test-registration-notify-logic.mjs` (node, assert) covering KZ phone variants, test/live modes,
missing start_time, guest payload, cancelled message, no 'null' in output.

## Part 3 — tournaments-api routes (`supabase/functions/tournaments-api/index.ts`)
Env: `WHATSAPP_NOTIFY_MODE` (default 'test'), `WHATSAPP_TEST_PHONE` (unset by default).
1. `GET /registrations/events?since_seq=N&limit=M` — key-gated (authorized(), 401 otherwise).
   since_seq must be a non-negative integer (400 invalid_input). Calls rpc get_registration_events,
   decorates each event with decorateEvent(). Response `{ ok:true, mode, events, last_seq, has_more }`.
2. `GET /registrations/{registration_id}` — key-gated; rpc registration_notification_payload; 404 not_found if null;
   response `{ ok:true, registration: payload, delivery, message }` (message for 'created').
   Make sure route order doesn't clash with `/registrations/events` (match events first).
3. Add both to OPENAPI_SPEC (schemas RegistrationEvent / NotificationPayload / Delivery), bump info.version to 1.1.0,
   and document the polling contract: store last_seq, poll every 60s, call again immediately while has_more.
   Also add `league` to the Tournament schema + select lists in listTournaments/getTournament (additive).
4. Extend `tests/test-tournaments-api.js` (static checks on index.ts like the existing ones) for the new routes,
   key gating, route order, and OpenAPI entries. Add a migration contract test `tests/test-registration-events-migration.js`
   (reads 115 SQL; asserts table, both triggers with correct timing, SECURITY DEFINER + search_path, grants/revokes, no policies for anon).
5. Add the 2 new tests to the `npm test` chain in package.json.

## Part 4 — docs
Update `README-API.md` with a "WhatsApp confirmations / registration events" section: endpoints, example
response, polling contract, test-mode semantics (send ONLY to delivery.send_to; null = do not send).

## Done when
`npm test` passes (run it; it's long — it's fine), all new files committed in small conventional commits.
