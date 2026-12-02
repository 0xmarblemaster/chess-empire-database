#!/usr/bin/env python3
"""
Real-Postgres tests for migration 113 (attendance visibility).

Spins up a throwaway Postgres cluster, creates a minimal stub of the tables the
migration touches, loads 113 twice (idempotent), and exercises the
student_slot_exclusions keep-earliest trigger and
get_attendance_history_students (branch filter, month window, coach-at-month
reconstruction from audit_log, permissions). Finally runs
113_attendance_visibility_verify.sql and requires every check to be ok.

Run: python3 tests/test_attendance_visibility_db.py   (needs psycopg2 + PG bins)
Exits 0 with a SKIP line when Postgres binaries are not installed.
"""

import glob
import os
import shutil
import socket
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MIG = os.path.join(ROOT, 'supabase', 'migrations')

passed = 0
failed = 0


def check(cond, msg):
    global passed, failed
    if cond:
        passed += 1
        print(f'  ✓ {msg}')
    else:
        failed += 1
        print(f'  ✗ FAIL: {msg}')


def pg_bin():
    for d in sorted(glob.glob('/usr/lib/postgresql/*/bin'), reverse=True):
        if os.path.exists(os.path.join(d, 'initdb')):
            return d
    return None


def free_port():
    s = socket.socket()
    s.bind(('127.0.0.1', 0))
    port = s.getsockname()[1]
    s.close()
    return port


STUB_SCHEMA = """
CREATE EXTENSION IF NOT EXISTS pgcrypto;
DO $$ BEGIN
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
  AS $$ SELECT NULLIF(current_setting('test.uid', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated;

CREATE TABLE students (id uuid PRIMARY KEY, coach_id uuid, branch_id uuid);
CREATE TABLE user_roles (user_id uuid, role text, can_edit_students boolean DEFAULT false, coach_id uuid);
CREATE TABLE attendance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid, branch_id uuid, attendance_date date, schedule_type text,
  time_slot text, status text
);
CREATE TABLE audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type text NOT NULL, entity_id uuid NOT NULL, action text NOT NULL,
  field_name text, old_value text, new_value text, changed_at timestamptz DEFAULT now()
);
CREATE TABLE student_slot_exclusions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL, branch_id uuid NOT NULL, schedule_type text NOT NULL,
  logical_slot_id uuid, time_slot_index int NOT NULL, active boolean NOT NULL DEFAULT TRUE
);
CREATE UNIQUE INDEX uq_student_slot_exclusions_slot
  ON student_slot_exclusions (student_id, branch_id, schedule_type, time_slot_index);
"""

HALYK, DEBUT, ALMATY = ('b1000000-0000-4000-8000-000000000001', 'b2000000-0000-4000-8000-000000000002',
                        'b3000000-0000-4000-8000-000000000003')
A, V, C = ('a0000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-00000000000b',
           'a0000000-0000-4000-8000-00000000000c')
ABYLAY, ELDAR, STAYER, NOAUDIT = ('c0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000002',
                                  'c0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000004')
ADMIN, COACH, STRANGER = ('e0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000002',
                          'e0000000-0000-4000-8000-000000000009')


def as_user(cur, uid):
    cur.execute("SELECT set_config('test.uid', %s, false)", (uid or '',))


def history(cur, branch, schedule, month):
    cur.execute('SELECT student_id::text, coach_id_at_month::text FROM get_attendance_history_students(%s, %s, %s) '
                'ORDER BY student_id', (branch, schedule, month))
    return cur.fetchall()


def raises(conn, fn, needle):
    cur = conn.cursor()
    cur.execute('SAVEPOINT sp')
    try:
        fn(cur)
    except Exception as e:  # noqa: BLE001 — any DB error is the expected outcome
        cur.execute('ROLLBACK TO SAVEPOINT sp')
        return needle in str(e)
    cur.execute('RELEASE SAVEPOINT sp')
    return False


def exclusion_tests(cur):
    print('\nstudent_slot_exclusions.effective_from — earlier date wins while active')
    S = ABYLAY

    def delete_from(month):
        cur.execute('INSERT INTO student_slot_exclusions (student_id, branch_id, schedule_type, time_slot_index, '
                    'logical_slot_id, active, effective_from) VALUES (%s, %s, %s, 0, NULL, TRUE, %s) '
                    'ON CONFLICT (student_id, branch_id, schedule_type, time_slot_index) '
                    'DO UPDATE SET active = EXCLUDED.active, logical_slot_id = EXCLUDED.logical_slot_id, '
                    'effective_from = EXCLUDED.effective_from', (S, HALYK, 'tue_thu', month))

    def current():
        cur.execute('SELECT active, effective_from::text FROM student_slot_exclusions WHERE student_id = %s', (S,))
        return cur.fetchone()

    delete_from('2026-12-01')
    check(current() == (True, '2026-12-01'), 'first delete stores its month')
    delete_from('2026-11-01')
    check(current() == (True, '2026-11-01'), 're-delete in an earlier month moves the date back')
    delete_from('2027-01-01')
    check(current() == (True, '2026-11-01'), 're-delete in a later month keeps the earlier date')
    cur.execute('UPDATE student_slot_exclusions SET active = FALSE WHERE student_id = %s', (S,))
    check(current() == (False, '2026-11-01'), 're-add deactivates, date untouched')
    delete_from('2027-01-01')
    check(current() == (True, '2027-01-01'), 'delete after a re-add takes the new date')
    cur.execute('INSERT INTO student_slot_exclusions (student_id, branch_id, schedule_type, time_slot_index, active) '
                'VALUES (%s, %s, %s, 0, TRUE) ON CONFLICT (student_id, branch_id, schedule_type, time_slot_index) '
                'DO UPDATE SET active = EXCLUDED.active', (S, HALYK, 'tue_thu'))
    check(current() == (True, '2027-01-01'), 'old client (no effective_from) leaves the date alone')
    cur.execute('UPDATE student_slot_exclusions SET effective_from = NULL WHERE student_id = %s', (S,))
    delete_from('2026-12-01')
    check(current() == (True, None), 'legacy all-months row (NULL) stays all-months on re-delete')
    cur.execute('DELETE FROM student_slot_exclusions')


def history_tests(conn, cur):
    print('\nget_attendance_history_students')
    cur.execute('INSERT INTO students VALUES (%s, %s, %s), (%s, %s, %s), (%s, %s, %s), (%s, %s, %s)',
                (ABYLAY, V, DEBUT, ELDAR, C, ALMATY, STAYER, A, HALYK, NOAUDIT, V, DEBUT))
    cur.execute("INSERT INTO user_roles VALUES (%s, 'admin', false, NULL), (%s, 'coach', false, %s)",
                (ADMIN, COACH, A))
    marks = [
        (ABYLAY, HALYK, '2026-10-06', 'tue_thu'), (ABYLAY, HALYK, '2026-10-08', 'tue_thu'),
        (ABYLAY, HALYK, '2026-11-03', 'tue_thu'),
        (ABYLAY, DEBUT, '2026-11-24', 'tue_thu'),
        (ELDAR, HALYK, '2026-10-05', 'mon_wed'),
        (STAYER, HALYK, '2026-10-06', 'tue_thu'),
        (NOAUDIT, HALYK, '2026-10-31', 'tue_thu'), (NOAUDIT, HALYK, '2026-09-30', 'tue_thu'),
    ]
    for sid, branch, d, sched in marks:
        cur.execute("INSERT INTO attendance (student_id, branch_id, attendance_date, schedule_type, status) "
                    "VALUES (%s, %s, %s, %s, 'present')", (sid, branch, d, sched))
    # Abylay: coach A until 2026-11-20, then V (moved Halyk -> Debut).
    cur.execute("INSERT INTO audit_log (entity_type, entity_id, action, field_name, old_value, new_value, changed_at) "
                "VALUES ('students', %s, 'UPDATE', 'coach_id', %s, %s, '2026-11-20T10:00:00Z')", (ABYLAY, A, V))
    # Eldar: legacy 'student' entity type, coach changed C -> NULL -> C.
    cur.execute("INSERT INTO audit_log (entity_type, entity_id, action, field_name, old_value, new_value, changed_at) "
                "VALUES ('student', %s, 'UPDATE', 'coach_id', %s, NULL, '2026-10-15T10:00:00Z'), "
                "('student', %s, 'UPDATE', 'coach_id', NULL, %s, '2026-11-02T10:00:00Z')", (ELDAR, C, ELDAR, C))
    # Unrelated field changes are ignored.
    cur.execute("INSERT INTO audit_log (entity_type, entity_id, action, field_name, old_value, new_value, changed_at) "
                "VALUES ('students', %s, 'UPDATE', 'branch_id', %s, %s, '2026-09-01T00:00:00Z')", (NOAUDIT, A, C))

    as_user(cur, ADMIN)
    check(history(cur, HALYK, 'tue_thu', '2026-10-01') == [(ABYLAY, A), (NOAUDIT, V)],
          'Halyk Oct tue_thu: Abylay (coach A at Oct end) + student with no coach history (current coach)')
    check(history(cur, HALYK, 'tue_thu', '2026-10-17') == [(ABYLAY, A), (NOAUDIT, V)], 'any day of the month works')
    check(all(sid != STAYER for sid, _ in history(cur, HALYK, 'tue_thu', '2026-10-01')),
          'a student still in the branch is never returned')
    check(history(cur, HALYK, 'tue_thu', '2026-11-01') == [(ABYLAY, V)], 'change inside the month → new coach')
    check(history(cur, HALYK, 'tue_thu', '2026-10-01')[0] == (ABYLAY, A), 'change after the month end → old value')
    check(history(cur, HALYK, 'tue_thu', '2026-09-01') == [(NOAUDIT, V)], 'Sep: only the Sep 30 mark counts')
    check(history(cur, HALYK, 'tue_thu', '2026-12-01') == [], 'no marks → nobody')
    check(history(cur, DEBUT, 'tue_thu', '2026-11-01') == [], 'current branch is not history')
    check(history(cur, HALYK, 'mon_wed', '2026-10-01') == [(ELDAR, None)],
          "schedule filter + legacy 'student' entity type; coach cleared at Oct end → NULL, not the current coach")
    check(history(cur, HALYK, 'mon_wed', '2026-11-01') == [], 'other schedule marks do not leak')
    check(len(history(cur, HALYK, None, '2026-10-01')) == 3, 'NULL schedule = every schedule')

    print('\npermissions')
    as_user(cur, COACH)
    check(len(history(cur, HALYK, 'tue_thu', '2026-10-01')) == 2, 'a coach (any user_roles row) can read')
    as_user(cur, STRANGER)
    check(raises(conn, lambda c: history(c, HALYK, 'tue_thu', '2026-10-01'), 'permission denied'),
          'an authenticated user without a role is refused')
    as_user(cur, None)
    check(raises(conn, lambda c: history(c, HALYK, 'tue_thu', '2026-10-01'), 'permission denied'),
          'no auth.uid() is refused')

    def as_anon(c):
        c.execute('SET LOCAL ROLE anon')
        history(c, HALYK, 'tue_thu', '2026-10-01')
    check(raises(conn, as_anon, 'permission denied for function'), 'anon has no EXECUTE')
    as_user(cur, ADMIN)

    def as_authenticated(c):
        c.execute('SET LOCAL ROLE authenticated')
        return history(c, HALYK, 'tue_thu', '2026-10-01')
    cur.execute('SAVEPOINT auth')
    check(len(as_authenticated(cur)) == 2, 'authenticated role can EXECUTE (SECURITY DEFINER reads the tables)')
    cur.execute('ROLLBACK TO SAVEPOINT auth')


def run_tests(psycopg2, port):
    conn = psycopg2.connect(host='127.0.0.1', port=port, user='postgres', dbname='postgres')
    conn.autocommit = True
    cur = conn.cursor()
    cur.execute(STUB_SCHEMA)
    for _ in range(2):
        cur.execute(open(os.path.join(MIG, '113_attendance_visibility.sql')).read())
    print('\nmigration 113 (twice) applied')
    conn.autocommit = False

    exclusion_tests(cur)
    history_tests(conn, cur)

    conn.rollback()
    conn.autocommit = True
    print('\nverify script')
    cur.execute(open(os.path.join(MIG, '113_attendance_visibility_verify.sql')).read())
    bad = [r for r in cur.fetchall() if not r[1]]
    check(not bad, f'113_attendance_visibility_verify.sql: all checks ok {bad or ""}')
    conn.close()

    print(f'\n{passed} passed, {failed} failed')
    return 1 if failed else 0


def main():
    try:
        import psycopg2
    except ImportError:
        print('SKIP: psycopg2 not installed')
        return 0
    bindir = pg_bin()
    if not bindir:
        print('SKIP: no Postgres binaries under /usr/lib/postgresql')
        return 0

    tmp = tempfile.mkdtemp(prefix='visibility-pg-')
    datadir = os.path.join(tmp, 'data')
    as_root = os.geteuid() == 0
    prefix = ['runuser', '-u', 'postgres', '--'] if as_root else []
    if as_root:
        shutil.chown(tmp, 'postgres')
    port = free_port()
    subprocess.run(prefix + [f'{bindir}/initdb', '-D', datadir, '-U', 'postgres', '-A', 'trust'],
                   check=True, stdout=subprocess.DEVNULL)
    subprocess.run(prefix + [f'{bindir}/pg_ctl', '-D', datadir, '-o', f'-p {port} -k {tmp} -c listen_addresses=127.0.0.1',
                             '-l', os.path.join(tmp, 'log'), '-w', 'start'],
                   check=True, stdout=subprocess.DEVNULL)
    try:
        return run_tests(psycopg2, port)
    finally:
        subprocess.run(prefix + [f'{bindir}/pg_ctl', '-D', datadir, '-m', 'immediate', 'stop'],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == '__main__':
    sys.exit(main())
