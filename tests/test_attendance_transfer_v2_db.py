#!/usr/bin/env python3
"""
Real-Postgres tests for migration 112 (attendance transfer v2).

Spins up a throwaway Postgres cluster, creates a minimal stub of the tables the
transfer touches (move_student_slot_manual / hide_student_versioned are stubs
that log their calls plus the student's coach at call time), loads 111 and then
112 twice (idempotent), and exercises transfer_student_v2, the v1 wrapper,
undo_attendance_transfer and get_pending_mark_transfer. Then runs
112_attendance_transfer_v2_verify.sql, applies 114 twice (display-only: marks
never move) and checks every attendance row stays byte-identical, placement
and undo still work, and 114_transfer_display_only_verify.sql is all ok.

Run: python3 tests/test_attendance_transfer_v2_db.py   (needs psycopg2 + PG bins)
Exits 0 with a SKIP line when Postgres binaries are not installed.
"""

import glob
import json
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

CREATE TABLE branches (id uuid PRIMARY KEY, name text);
CREATE TABLE coaches (id uuid PRIMARY KEY, first_name text, last_name text, branch_id uuid);
CREATE TABLE coach_branches (coach_id uuid, branch_id uuid, UNIQUE (coach_id, branch_id));
CREATE TABLE students (id uuid PRIMARY KEY, coach_id uuid, branch_id uuid);
CREATE TABLE user_roles (user_id uuid, role text, can_edit_students boolean DEFAULT false, coach_id uuid);
CREATE TABLE attendance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid, branch_id uuid, attendance_date date, schedule_type text,
  time_slot text, status text, notes text, created_by uuid, time_slot_id uuid,
  created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (student_id, attendance_date, schedule_type, time_slot)
);
CREATE TABLE student_time_slot_assignments (
  student_id uuid, branch_id uuid, schedule_type text, time_slot_index int,
  effective_from date, hidden boolean, logical_slot_id uuid
);
CREATE TABLE student_slot_exclusions (
  student_id uuid, branch_id uuid, schedule_type text, time_slot_index int,
  logical_slot_id uuid, active boolean
);
CREATE TABLE slot_calls (
  n serial, fn text, branch_id uuid, schedule text, slot_index int, logical uuid,
  coach_arg uuid, effective date, student_coach uuid
);

CREATE FUNCTION move_student_slot_manual(
  p_student_id uuid, p_branch_id uuid, p_day_group text, p_to_slot_index int,
  p_to_logical_slot_id uuid DEFAULT NULL, p_from_slot_index int DEFAULT NULL,
  p_from_logical_slot_id uuid DEFAULT NULL, p_coach_id uuid DEFAULT NULL,
  p_effective_from date DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  INSERT INTO slot_calls (fn, branch_id, schedule, slot_index, logical, coach_arg, effective, student_coach)
  SELECT 'move', p_branch_id, p_day_group, p_to_slot_index, p_to_logical_slot_id, p_coach_id,
         p_effective_from, s.coach_id FROM students s WHERE s.id = p_student_id;
$$;

CREATE FUNCTION hide_student_versioned(
  p_student_id uuid, p_branch_id uuid, p_schedule_type text, p_time_slot_index int,
  p_effective_from date, p_logical_slot_id uuid DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  INSERT INTO slot_calls (fn, branch_id, schedule, slot_index, logical, effective, student_coach)
  SELECT 'hide', p_branch_id, p_schedule_type, p_time_slot_index, p_logical_slot_id,
         p_effective_from, s.coach_id FROM students s WHERE s.id = p_student_id;
  INSERT INTO student_time_slot_assignments VALUES
    (p_student_id, p_branch_id, p_schedule_type, p_time_slot_index, p_effective_from, TRUE, p_logical_slot_id);
$$;
"""

B1, B2 = 'b1000000-0000-4000-8000-000000000001', 'b2000000-0000-4000-8000-000000000002'
A, V, C = ('a0000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-00000000000b',
           'a0000000-0000-4000-8000-00000000000c')
S = 'c0000000-0000-4000-8000-000000000001'
ADMIN, COACH, EDITOR = ('e0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000002',
                        'e0000000-0000-4000-8000-000000000003')
L_A, L_V = 'f0000000-0000-4000-8000-00000000000a', 'f0000000-0000-4000-8000-00000000000b'
DEC = '2026-12-01'


def seed(cur):
    cur.execute("INSERT INTO branches VALUES (%s, 'Debut'), (%s, 'Gagarin Park')", (B1, B2))
    cur.execute("INSERT INTO coaches VALUES (%s, 'Azamat', 'A', %s), (%s, 'Vasily', 'V', %s), (%s, 'Chingis', 'C', %s)",
                (A, B1, V, B2, C, B1))
    cur.execute("INSERT INTO coach_branches VALUES (%s, %s), (%s, %s), (%s, %s)", (A, B1, V, B2, C, B1))
    cur.execute("INSERT INTO user_roles VALUES (%s, 'admin', false, NULL), (%s, 'coach', false, %s), "
                "(%s, 'coach', true, %s)", (ADMIN, COACH, A, EDITOR, V))


def reset(cur, marks):
    """Fresh student (coach A, branch B1) with the given (date, schedule, status, branch) marks."""
    for t in ('attendance', 'slot_calls', 'student_time_slot_assignments', 'attendance_transfers', 'students'):
        cur.execute(f'DELETE FROM {t}')
    cur.execute('INSERT INTO students VALUES (%s, %s, %s)', (S, A, B1))
    for d, sched, status, branch in marks:
        cur.execute('INSERT INTO attendance (student_id, branch_id, attendance_date, schedule_type, status) '
                    'VALUES (%s, %s, %s, %s, %s)', (S, branch, d, sched, status))


def as_user(cur, uid):
    cur.execute("SELECT set_config('test.uid', %s, false)", (uid,))


def v2(cur, **kw):
    args = dict(p_student_id=S, p_from_branch_id=B1, p_from_schedule='mon_wed',
                p_from_chains=json.dumps([{'index': 0, 'logical': L_A}]),
                p_to_branch_id=B2, p_to_coach_id=V, p_to_schedule='tue_thu',
                p_to_slot_index=1, p_to_logical_slot_id=L_V, p_month=DEC,
                p_dry_run=False, p_marks_only=False)
    args.update(kw)
    names = list(args)
    cur.execute('SELECT transfer_student_v2(' + ', '.join(f'{n} => %({n})s' for n in names) + ')', args)
    return cur.fetchone()[0]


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


def marks(cur):
    cur.execute('SELECT attendance_date::text, schedule_type, branch_id::text, status FROM attendance '
                'WHERE student_id = %s ORDER BY attendance_date, schedule_type', (S,))
    return cur.fetchall()


def student(cur):
    cur.execute('SELECT coach_id::text, branch_id::text FROM students WHERE id = %s', (S,))
    return cur.fetchone()


def calls(cur):
    cur.execute('SELECT fn, branch_id::text, schedule, slot_index, effective::text, student_coach::text '
                'FROM slot_calls ORDER BY n')
    return cur.fetchall()


def undo(cur, tid):
    cur.execute('SELECT undo_attendance_transfer(%s)', (tid,))
    return cur.fetchone()[0]


MW = [('2026-12-07', 'mon_wed', 'present', B1), ('2026-12-09', 'mon_wed', 'absent', B1)]


def all_attendance(cur):
    cur.execute('SELECT a::text FROM attendance a ORDER BY id')
    return cur.fetchall()


def run_114_tests(psycopg2, conn, cur):
    # A 112 transfer that moved marks, made before 114 is applied.
    conn.autocommit = False
    as_user(cur, ADMIN)
    reset(cur, MW)
    old_tid = v2(cur)['transfer_id']
    conn.commit()

    conn.autocommit = True
    for _ in range(2):
        cur.execute(open(os.path.join(MIG, '114_transfer_display_only.sql')).read())
    print('\nmigration 114 (twice) applied')
    conn.autocommit = False
    as_user(cur, ADMIN)

    print('\n114: undo of a 112 transfer still restores the moved marks')
    check(undo(cur, old_tid) == {'restored': 2, 'skipped': 0}, 'restored 2, skipped 0')
    check(marks(cur) == [('2026-12-07', 'mon_wed', B1, 'present'), ('2026-12-09', 'mon_wed', B1, 'absent')]
          and student(cur) == (A, B1), 'marks and placement back')

    # Another student's marks on the same dates must never be touched either.
    other = 'c0000000-0000-4000-8000-000000000002'

    def seed_marks():
        reset(cur, MW + [('2026-11-30', 'mon_wed', 'present', B1), ('2026-12-01', 'tue_thu', 'present', B2)])
        cur.execute('INSERT INTO attendance (student_id, branch_id, attendance_date, schedule_type, status) '
                    "VALUES (%s, %s, '2026-12-08', 'tue_thu', 'present')", (other, B2))

    print('\n114: dry run')
    seed_marks()
    before = all_attendance(cur)
    r = v2(cur, p_dry_run=True)
    check(r['moved'] == [] and r['overflow'] == [] and r['moved_count'] == 0 and r['overflow_count'] == 0,
          'nothing to move')
    check(r['marks_stay'] == 2, "marks_stay = the month's 2 source marks")
    check(r['from']['coach_name'] == 'Azamat A' and r['to']['branch_name'] == 'Gagarin Park', 'from / to kept')
    check(all_attendance(cur) == before and calls(cur) == [], 'dry run writes nothing')

    print('\n114: cross-branch + cross-coach + other days')
    seed_marks()
    before = all_attendance(cur)
    r = v2(cur)
    tid = r['transfer_id']
    check(set(r) >= {'transfer_id', 'moved', 'overflow', 'moved_count', 'overflow_count', 'marks_stay', 'from', 'to'},
          'same keys as 112 plus marks_stay')
    check(r['moved'] == [] and r['moved_count'] == 0 and r['marks_stay'] == 2, 'moved = [], marks_stay = 2')
    check(all_attendance(cur) == before, 'every attendance row byte-identical')
    check(student(cur) == (V, B2), 'students.coach_id / branch_id updated')
    check(calls(cur) == [('hide', B1, 'mon_wed', 0, DEC, A), ('move', B2, 'tue_thu', 1, DEC, V)],
          'source hidden from the month (old coach), target added (new coach)')
    cur.execute('SELECT from_branch_id::text, to_branch_id::text, from_coach_id::text, to_coach_id::text, mode, '
                'moved_count, overflow_count FROM attendance_transfers WHERE id = %s', (tid,))
    check(cur.fetchone() == (B1, B2, A, V, 'full', 0, 0), 'header logged for undo, counts 0')
    cur.execute('SELECT count(*) FROM attendance_transfer_marks WHERE transfer_id = %s', (tid,))
    check(cur.fetchone()[0] == 0, 'no mark log rows')

    print('\n114: undo restores placement only')
    check(undo(cur, tid) == {'restored': 0, 'skipped': 0}, 'restored 0, skipped 0')
    check(student(cur) == (A, B1), 'coach and branch restored')
    check(calls(cur)[2:] == [('hide', B2, 'tue_thu', 1, DEC, V), ('move', B1, 'mon_wed', 0, DEC, A)],
          'target slot hidden, source chain re-added')
    check(all_attendance(cur) == before, 'attendance still byte-identical after undo')

    print('\n114: same branch, days change')
    seed_marks()
    before = all_attendance(cur)
    r = v2(cur, p_to_branch_id=B1, p_to_coach_id=C, p_to_logical_slot_id=None, p_to_slot_index=2)
    check(all_attendance(cur) == before and r['marks_stay'] == 2, 'attendance untouched, marks_stay = 2')
    check(student(cur) == (C, B1), 'coach changed, branch kept')
    check(calls(cur) == [('hide', B1, 'mon_wed', 0, DEC, A), ('move', B1, 'tue_thu', 2, DEC, C)],
          'same slot writes as before')
    check(undo(cur, r['transfer_id']) == {'restored': 0, 'skipped': 0} and student(cur) == (A, B1),
          'undo restores the coach')

    print('\n114: many marks — no overflow, hide still from this month')
    weekdays = ['2026-12-%02d' % d for d in (1, 2, 3, 4, 7, 8, 9, 10, 11, 14)]
    reset(cur, [(d, 'mon_fri', 'present', B1) for d in weekdays])
    before = all_attendance(cur)
    r = v2(cur, p_from_schedule='mon_fri', p_to_schedule='sat_sun')
    check(r['overflow_count'] == 0 and r['marks_stay'] == 10, 'overflow 0, marks_stay = 10')
    check(all_attendance(cur) == before, 'attendance untouched')
    check(calls(cur)[0][:5] == ('hide', B1, 'mon_fri', 0, DEC), 'hide starts in the displayed month')

    print('\n114: marks-only is a no-op')
    seed_marks()
    cur.execute('UPDATE students SET coach_id = %s, branch_id = %s WHERE id = %s', (V, B2, S))
    before = all_attendance(cur)
    r = v2(cur, p_marks_only=True, p_from_chains='[]')
    check(r['ok'] is True and r['marks_only'] is True and r['moved'] == [] and r['marks_stay'] == 2,
          '{ok, marks_only, moved: [], marks_stay: 2}')
    check('transfer_id' not in r, 'no transfer id')
    cur.execute('SELECT count(*) FROM attendance_transfers')
    check(cur.fetchone()[0] == 0, 'no transfer logged')
    check(all_attendance(cur) == before and calls(cur) == [] and student(cur) == (V, B2), 'nothing written')

    print('\n114: v1 wrapper is placement-only too')
    seed_marks()
    before = all_attendance(cur)
    cur.execute('SELECT transfer_student_schedule(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)',
                (S, B1, 'mon_wed', json.dumps([{'index': 0, 'logical': L_A}]), 'tue_thu', 1, None, C, DEC, False, False))
    r = cur.fetchone()[0]
    check(r['moved_count'] == 0 and r['marks_stay'] == 2 and all_attendance(cur) == before, 'attendance untouched')
    check(student(cur) == (A, B1) and calls(cur) == [('hide', B1, 'mon_wed', 0, DEC, A), ('move', B1, 'tue_thu', 1, DEC, A)],
          'student row untouched, same slot writes')

    print('\n114: get_pending_mark_transfer')
    seed_marks()
    cur.execute('INSERT INTO student_time_slot_assignments VALUES (%s, %s, %s, 0, %s, TRUE, NULL)', (S, B1, 'mon_wed', DEC))
    cur.execute('SELECT get_pending_mark_transfer(%s, %s, %s, %s)', (S, B2, 'mon_wed', DEC))
    check(cur.fetchone()[0] == [], 'empty even with hidden marks elsewhere')
    as_user(cur, 'e0000000-0000-4000-8000-0000000000ff')
    check(raises(conn, lambda c: c.execute('SELECT get_pending_mark_transfer(%s, %s, %s, %s)', (S, B2, 'mon_wed', DEC)),
                 'permission denied'), 'still permission-checked')

    conn.rollback()
    conn.autocommit = True
    print('\n114 verify script')
    cur.execute(open(os.path.join(MIG, '114_transfer_display_only_verify.sql')).read())
    bad = [r for r in cur.fetchall() if not r[1]]
    check(not bad, f'114_transfer_display_only_verify.sql: all checks ok {bad or ""}')


def run_tests(psycopg2, port):
    conn = psycopg2.connect(host='127.0.0.1', port=port, user='postgres', dbname='postgres')
    conn.autocommit = True
    cur = conn.cursor()
    cur.execute(STUB_SCHEMA)
    for f in ('111_attendance_transfer.sql', '112_attendance_transfer_v2.sql', '112_attendance_transfer_v2.sql'):
        cur.execute(open(os.path.join(MIG, f)).read())
    print('\nmigrations 111 + 112 (twice) applied')
    seed(cur)
    conn.autocommit = False
    as_user(cur, ADMIN)

    print('\ndry run: Debut · Azamat Mon-Wed → Gagarin Park · Vasily Tue-Thu')
    reset(cur, MW)
    r = v2(cur, p_dry_run=True)
    check([(m['from_date'], m['to_date']) for m in r['moved']] == [('2026-12-07', '2026-12-01'), ('2026-12-09', '2026-12-03')],
          'Mon 7 → Tue 1, Wed 9 → Thu 3')
    check(r['from'] == {'branch_id': B1, 'branch_name': 'Debut', 'coach_id': A, 'coach_name': 'Azamat A', 'schedule': 'mon_wed'},
          'from = Debut / Azamat / mon_wed')
    check(r['to']['branch_name'] == 'Gagarin Park' and r['to']['coach_name'] == 'Vasily V' and r['to']['schedule'] == 'tue_thu',
          'to = Gagarin Park / Vasily / tue_thu')
    check('transfer_id' not in r and r['moved_count'] == 2 and r['overflow_count'] == 0, 'same shape as v1 dry run')
    check(marks(cur) == [('2026-12-07', 'mon_wed', B1, 'present'), ('2026-12-09', 'mon_wed', B1, 'absent')]
          and calls(cur) == [] and student(cur) == (A, B1), 'dry run writes nothing')
    cur.execute('SELECT count(*) FROM attendance_transfers')
    check(cur.fetchone()[0] == 0, 'dry run logs no transfer')

    print('\npermissions')
    as_user(cur, COACH)
    check(raises(conn, lambda c: v2(c, p_dry_run=True), 'not permitted'), 'plain coach cannot change branch/coach')
    check(v2(cur, p_dry_run=True, p_to_branch_id=B1, p_to_coach_id=A)['moved_count'] == 2,
          'plain coach may transfer within same coach + branch')
    as_user(cur, EDITOR)
    check(raises(conn, lambda c: v2(c, p_dry_run=True), 'not permitted'),
          "can_edit_students scoped to another coach cannot move this coach's student")
    cur.execute('UPDATE user_roles SET coach_id = NULL WHERE user_id = %s', (EDITOR,))
    check(v2(cur, p_dry_run=True)['moved_count'] == 2, 'unscoped can_edit_students may change branch/coach')
    as_user(cur, 'e0000000-0000-4000-8000-0000000000ff')
    check(raises(conn, lambda c: v2(c, p_dry_run=True, p_to_branch_id=B1, p_to_coach_id=A), 'permission denied'),
          'user without a role is denied')
    as_user(cur, ADMIN)

    print('\nvalidation')
    check(raises(conn, lambda c: v2(c, p_to_branch_id=B1, p_to_coach_id=A, p_to_schedule='mon_wed',
                                    p_to_slot_index=0, p_to_logical_slot_id=L_A), 'nothing to transfer'),
          'no-op (same branch, coach, schedule, slot) rejected')
    check(raises(conn, lambda c: v2(c, p_to_coach_id=A), 'does not work at branch'),
          'target coach must belong to the target branch')
    check(raises(conn, lambda c: v2(c, p_to_slot_index=None), 'p_to_slot_index is required'),
          'full transfer needs a slot')
    check(raises(conn, lambda c: v2(c, p_to_coach_id=None), 'p_to_coach_id is required'),
          'full transfer cannot clear the student\'s coach')

    print('\nlive cross-branch + cross-coach transfer')
    r = v2(cur)
    tid = r['transfer_id']
    check(marks(cur) == [('2026-12-01', 'tue_thu', B2, 'present'), ('2026-12-03', 'tue_thu', B2, 'absent')],
          'marks carry schedule, date and new branch_id')
    check(student(cur) == (V, B2), 'students.coach_id / branch_id updated')
    cs = calls(cur)
    check(cs == [('hide', B1, 'mon_wed', 0, DEC, A), ('move', B2, 'tue_thu', 1, DEC, V)],
          'source hidden in old branch (old coach), target added in new branch (new coach)')
    cur.execute('SELECT from_branch_id::text, to_branch_id::text, from_coach_id::text, to_coach_id::text, mode '
                'FROM attendance_transfers WHERE id = %s', (tid,))
    check(cur.fetchone() == (B1, B2, A, V, 'full'), 'header logs from/to branch and coach')
    cur.execute('SELECT count(*) FROM attendance_transfer_marks WHERE transfer_id = %s AND from_branch_id = %s '
                'AND to_branch_id = %s', (tid, B1, B2))
    check(cur.fetchone()[0] == 2, 'mark log keeps old branch per mark')

    print('\nundo restores marks, slots and placement')
    u = undo(cur, tid)
    check(u == {'restored': 2, 'skipped': 0}, 'restored 2, skipped 0')
    check(marks(cur) == [('2026-12-07', 'mon_wed', B1, 'present'), ('2026-12-09', 'mon_wed', B1, 'absent')],
          'marks back at (branch, schedule, date)')
    check(student(cur) == (A, B1), 'coach and branch restored')
    cs = calls(cur)[2:]
    check(cs == [('hide', B2, 'tue_thu', 1, DEC, V), ('move', B1, 'mon_wed', 0, DEC, A)],
          'target slot hidden, then source chain re-added in the old branch')
    check(raises(conn, lambda c: undo(c, tid), 'already undone'), 'second undo refused')

    print('\nundo refused after a later coach change')
    tid = v2(cur)['transfer_id']
    cur.execute('UPDATE students SET coach_id = %s WHERE id = %s', (C, S))
    check(raises(conn, lambda c: undo(c, tid), 'changed again'), 'clear error when coach changed since')
    cur.execute('SELECT undone_at FROM attendance_transfers WHERE id = %s', (tid,))
    check(cur.fetchone()[0] is None, 'refused undo leaves transfer open')

    print('\nsame days, other coach, same branch')
    reset(cur, MW)
    r = v2(cur, p_to_branch_id=B1, p_to_coach_id=C, p_to_schedule='mon_wed', p_to_logical_slot_id=None, p_to_slot_index=2)
    check([(m['from_date'], m['to_date']) for m in r['moved']] == [('2026-12-07', '2026-12-07'), ('2026-12-09', '2026-12-09')],
          'marks keep their dates')
    check(marks(cur) == [('2026-12-07', 'mon_wed', B1, 'present'), ('2026-12-09', 'mon_wed', B1, 'absent')]
          and student(cur) == (C, B1), 'marks in place, coach changed')

    print('\nsame days, other branch')
    reset(cur, MW)
    r = v2(cur, p_to_schedule='mon_wed')
    check(marks(cur) == [('2026-12-07', 'mon_wed', B2, 'present'), ('2026-12-09', 'mon_wed', B2, 'absent')],
          'same dates, branch_id updated')

    print('\ncollision → next free date, never a duplicate')
    reset(cur, MW + [('2026-12-01', 'tue_thu', 'present', B2)])
    r = v2(cur, p_dry_run=True)
    check([m['to_date'] for m in r['moved']] == ['2026-12-03', '2026-12-08'], 'occupied Tue 1 skipped')

    print('\noverflow stays and hides from next month')
    weekdays = ['2026-12-%02d' % d for d in (1, 2, 3, 4, 7, 8, 9, 10, 11, 14)]
    reset(cur, [(d, 'mon_fri', 'present', B1) for d in weekdays])
    r = v2(cur, p_from_schedule='mon_fri', p_to_schedule='sat_sun')
    check(r['moved_count'] == 8 and r['overflow_count'] == 2, '10 Mon-Fri marks → 8 Sat-Sun dates, 2 overflow')
    check(sum(1 for m in marks(cur) if m[1] == 'mon_fri' and m[2] == B1) == 2, 'overflow marks untouched')
    check(calls(cur)[0][:5] == ('hide', B1, 'mon_fri', 0, '2027-01-01'), 'hide starts next month')

    print('\nmarks-only after a profile save')
    reset(cur, MW)
    cur.execute('UPDATE students SET coach_id = %s, branch_id = %s WHERE id = %s', (V, B2, S))
    r = v2(cur, p_marks_only=True, p_from_chains='[]')
    check(marks(cur) == [('2026-12-01', 'tue_thu', B2, 'present'), ('2026-12-03', 'tue_thu', B2, 'absent')],
          'marks moved to the new placement')
    check(calls(cur) == [] and student(cur) == (V, B2), 'no slot writes, student row untouched')
    check(undo(cur, r['transfer_id']) == {'restored': 2, 'skipped': 0} and student(cur) == (V, B2),
          'undo restores marks only')
    check(raises(conn, lambda c: v2(c, p_marks_only=True, p_to_branch_id=B1, p_to_schedule='mon_wed'), 'nothing to transfer'),
          'marks-only to the same branch + schedule is a no-op')

    print('\nv1 wrapper keeps 111 behaviour')
    reset(cur, MW)

    def v1(c, to_schedule='tue_thu', dry=False):
        c.execute('SELECT transfer_student_schedule(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)',
                  (S, B1, 'mon_wed', json.dumps([{'index': 0, 'logical': L_A}]), to_schedule, 1, None, C, DEC, dry, False))
        return c.fetchone()[0]
    check(raises(conn, lambda c: v1(c, 'mon_wed'), 'source and target schedule are the same'), 'same schedule rejected')
    check(set(v1(cur, dry=True)) == {'moved', 'overflow', 'moved_count', 'overflow_count'}, 'dry run shape unchanged')
    r = v1(cur)
    check(set(r) == {'transfer_id', 'moved', 'overflow', 'moved_count', 'overflow_count'}, 'live result shape unchanged')
    check(student(cur) == (A, B1), 'student coach untouched even with another p_to_coach_id')
    check(calls(cur) == [('hide', B1, 'mon_wed', 0, DEC, A), ('move', B1, 'tue_thu', 1, DEC, A)], 'same slot writes as 111')
    cur.execute('SELECT to_branch_id, from_coach_id, to_coach_id::text FROM attendance_transfers WHERE id = %s',
                (r['transfer_id'],))
    check(cur.fetchone() == (None, None, C), 'v1 row: no placement columns, to_coach_id = slot coach')
    check(undo(cur, r['transfer_id'])['restored'] == 2 and student(cur) == (A, B1), 'v1 undo still works')

    print('\nget_pending_mark_transfer across branches')
    reset(cur, MW)
    cur.execute('INSERT INTO student_time_slot_assignments VALUES (%s, %s, %s, 0, %s, TRUE, NULL)', (S, B1, 'mon_wed', DEC))
    cur.execute('SELECT get_pending_mark_transfer(%s, %s, %s, %s)', (S, B2, 'mon_wed', DEC))
    check(cur.fetchone()[0] == [{'schedule': 'mon_wed', 'mark_count': 2, 'branch_id': B1, 'branch_name': 'Debut'}],
          'same day-group in another branch is detected')
    cur.execute('SELECT get_pending_mark_transfer(%s, %s, %s, %s)', (S, B1, 'mon_wed', DEC))
    check(cur.fetchone()[0] == [], 'the placement just added to is not pending')
    cur.execute('SELECT get_pending_mark_transfer(%s, %s, %s, %s)', (S, B1, 'tue_thu', DEC))
    check(len(cur.fetchone()[0]) == 1, 'same branch, other day-group still detected (111 behaviour)')

    conn.rollback()
    conn.autocommit = True
    print('\nverify script')
    cur.execute(open(os.path.join(MIG, '112_attendance_transfer_v2_verify.sql')).read())
    bad = [r for r in cur.fetchall() if not r[1]]
    check(not bad, f'112_attendance_transfer_v2_verify.sql: all checks ok {bad or ""}')

    run_114_tests(psycopg2, conn, cur)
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

    tmp = tempfile.mkdtemp(prefix='transfer-v2-pg-')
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
