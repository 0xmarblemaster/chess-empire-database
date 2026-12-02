/**
 * Supabase Data Layer
 * Replaces data.js localStorage with Supabase database queries
 */

// Check if Supabase client is available
if (typeof window.supabaseClient === 'undefined') {
    console.error('Supabase client not initialized. Please load supabase-client.js first.');
}

// Does a search query hit a Student ID (students.student_code, e.g. CE-00452)?
// Only queries containing a digit are compared, so typing a name like "Ce…"
// never matches every code. "CE-00452", "ce-00452", "00452" and "452" all hit.
function studentCodeMatches(code, query) {
    const q = String(query || '').trim().toLowerCase();
    if (!code || !/[0-9]/.test(q)) return false;
    return String(code).toLowerCase().includes(q);
}
window.studentCodeMatches = studentCodeMatches;

// Student profile schedule chips: resolve ONE student's assignment rows into
// visible slots, per (branch_id, schedule_type) group. Same rules as
// getTimeSlotAssignments: a latest -1 row hides the whole group, dedupe by
// logical_slot_id || idx:<index> keeping the latest, skip hidden=true.
// `rows` must be ordered effective_from DESC, updated_at DESC.
function resolveStudentScheduleSlots(rows) {
    const groupSeen = new Set();
    const groupHidden = new Set();
    const seen = new Set();
    const slots = [];
    for (const d of rows || []) {
        const group = `${d.branch_id}|${d.schedule_type}`;
        if (!groupSeen.has(group)) {
            groupSeen.add(group);
            if (d.time_slot_index === -1) groupHidden.add(group);
        }
        if (groupHidden.has(group) || d.time_slot_index < 0) continue;
        const key = `${group}|${d.logical_slot_id || `idx:${d.time_slot_index}`}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (d.hidden === true) continue;
        slots.push({
            studentId: d.student_id,
            branchId: d.branch_id,
            scheduleType: d.schedule_type,
            timeSlotIndex: d.time_slot_index,
            logicalSlotId: d.logical_slot_id || null
        });
    }
    return slots;
}
window.resolveStudentScheduleSlots = resolveStudentScheduleSlots;

// Map resolved slots to start/end times from time_slots rows (all versions with
// effective_from <= month end). Latest version wins and a tombstoned latest
// version (deleted_at) means the slot is gone. Match by logical_slot_id first
// (students placed in another coach's slot), else by the student's coach +
// branch + schedule + slot_index.
function mapStudentScheduleTimes(slots, timeSlotRows, coachId) {
    const ordered = [...(timeSlotRows || [])].sort((a, b) =>
        String(b.effective_from).localeCompare(String(a.effective_from)));
    const byLogical = new Map();
    const byIndex = new Map();
    for (const row of ordered) {
        if (row.logical_slot_id && !byLogical.has(row.logical_slot_id)) byLogical.set(row.logical_slot_id, row);
        const idxKey = `${row.branch_id}|${row.coach_id}|${row.schedule_type}|${row.slot_index}`;
        if (!byIndex.has(idxKey)) byIndex.set(idxKey, row);
    }
    const out = [];
    for (const slot of slots) {
        const row = (slot.logicalSlotId && byLogical.get(slot.logicalSlotId))
            || byIndex.get(`${slot.branchId}|${coachId}|${slot.scheduleType}|${slot.timeSlotIndex}`);
        if (!row || row.deleted_at) continue;
        out.push({
            scheduleType: slot.scheduleType,
            startTime: row.start_time,
            endTime: row.end_time,
            logicalSlotId: slot.logicalSlotId
        });
    }
    return out;
}
window.mapStudentScheduleTimes = mapStudentScheduleTimes;

// Bulk twin of supabaseData._applySlotExclusions: same rules (logical-id match
// when both sides carry one, legacy index exclusions always apply, index match
// for slots with no logical id, month scope) but keyed per
// branch|schedule|student because `resolved` (from resolveStudentScheduleSlots)
// spans every group at once.
function filterExcludedSlots(resolved, exclusionRows, monthEnd = null) {
    const excludedByLogical = new Set();
    const excludedByIndex = new Set();
    const excludedByIndexLegacy = new Set();
    for (const e of exclusionRows || []) {
        if (!exclusionAppliesToMonth(e, monthEnd)) continue;
        const scope = `${e.branch_id}|${e.schedule_type}|${e.student_id}`;
        const idxKey = `${scope}|idx:${e.time_slot_index}`;
        if (e.logical_slot_id) excludedByLogical.add(`${scope}|${e.logical_slot_id}`);
        else excludedByIndexLegacy.add(idxKey);
        excludedByIndex.add(idxKey);
    }
    return (resolved || []).filter(r => {
        const scope = `${r.branchId}|${r.scheduleType}|${r.studentId}`;
        const idxKey = `${scope}|idx:${r.timeSlotIndex}`;
        if (r.logicalSlotId) {
            return !excludedByLogical.has(`${scope}|${r.logicalSlotId}`) && !excludedByIndexLegacy.has(idxKey);
        }
        return !excludedByIndex.has(idxKey);
    });
}
window.filterExcludedSlots = filterExcludedSlots;

// Migration 113: an exclusion applies from its effective_from (the month the
// student was deleted in) onward; NULL = legacy row, every month. No monthEnd
// = no month scope.
function exclusionAppliesToMonth(exclusion, monthEnd) {
    return !monthEnd || !exclusion.effective_from || exclusion.effective_from <= monthEnd;
}

// students column lists. Migration 107 revokes anon SELECT on the private
// (staff-only) columns, so any logged-out query naming one of them — or using
// `*` — fails with 42501. Public pages must select STUDENT_PUBLIC_COLUMNS.
const STUDENT_PUBLIC_COLUMNS = 'id, first_name, last_name, age, date_of_birth, gender, photo_url, '
    + 'branch_id, coach_id, razryad, status, current_level, current_lesson, total_lessons, '
    + 'created_at, updated_at, chesster_registered_at, student_code';
const STUDENT_STAFF_COLUMNS = STUDENT_PUBLIC_COLUMNS
    + ', parent_name, parent_phone, parent_email, chesster_email, amocrm_customer_id';
window.STUDENT_PUBLIC_COLUMNS = STUDENT_PUBLIC_COLUMNS;
window.STUDENT_STAFF_COLUMNS = STUDENT_STAFF_COLUMNS;

// Staff columns only with a real Supabase Auth session (sessionStorage
// userRole is UI-only); any error falls back to the public list.
async function studentColumnsForSession() {
    try {
        const { data } = await window.supabaseClient.auth.getSession();
        return data && data.session ? STUDENT_STAFF_COLUMNS : STUDENT_PUBLIC_COLUMNS;
    } catch (_e) {
        return STUDENT_PUBLIC_COLUMNS;
    }
}
window.studentColumnsForSession = studentColumnsForSession;

const supabaseData = {
    /**
     * STUDENTS
     */

    // Get all students.
    // Paginates client-side because PostgREST enforces db-max-rows=1000
    // server-side regardless of Range header / limit param. Loop fetches
    // 1000-row pages until a short page signals end-of-data.
    async getStudents() {
        const PAGE = 1000;
        const HARD_CEILING = 50;          // refuse to loop more than 50 * 1000 = 50k rows
        const columns = await studentColumnsForSession();
        const rows = [];
        for (let page = 0; page < HARD_CEILING; page++) {
            const from = page * PAGE;
            const to   = from + PAGE - 1;
            const { data, error } = await window.supabaseClient
                .from('students')
                .select(`
                    ${columns},
                    branch:branches(id, name, location),
                    coach:coaches(id, first_name, last_name)
                `)
                .order('created_at', { ascending: false })
                .range(from, to);

            if (error) {
                console.error('Error fetching students:', error);
                return [];
            }
            if (!data || data.length === 0) break;
            rows.push(...data);
            if (data.length < PAGE) break;
        }

        // Transform to match data.js format
        return rows.map(student => ({
            id: student.id,
            studentCode: student.student_code || null,
            firstName: student.first_name,
            lastName: student.last_name,
            age: student.age,
            dateOfBirth: student.date_of_birth,
            gender: student.gender,
            photoUrl: student.photo_url,
            branch: student.branch?.name || '',
            branchId: student.branch_id,
            coach: student.coach ? `${student.coach.first_name} ${student.coach.last_name}` : '',
            coachId: student.coach_id,
            razryad: student.razryad,            status: student.status,
            currentLevel: student.current_level,
            currentLesson: student.current_lesson,
            totalLessons: student.total_lessons,
            parentName: student.parent_name ?? null,
            parentPhone: student.parent_phone ?? null,
            parentEmail: student.parent_email ?? null,
            amocrmCustomerId: student.amocrm_customer_id ?? null
        }));
    },

    // Get student by ID
    async getStudentById(id) {
        const columns = await studentColumnsForSession();
        const { data, error } = await window.supabaseClient
            .from('students')
            .select(`
                ${columns},
                branch:branches(id, name, location),
                coach:coaches(id, first_name, last_name)
            `)
            .eq('id', id)
            .single();

        if (error) {
            console.error('Error fetching student:', error);
            return null;
        }

        return {
            id: data.id,
            studentCode: data.student_code || null,
            firstName: data.first_name,
            lastName: data.last_name,
            age: data.age,
            dateOfBirth: data.date_of_birth,
            gender: data.gender,
            photoUrl: data.photo_url,
            branch: data.branch?.name || '',
            branchId: data.branch_id,
            coach: data.coach ? `${data.coach.first_name} ${data.coach.last_name}` : '',
            coachId: data.coach_id,
            razryad: data.razryad,            status: data.status,
            currentLevel: data.current_level,
            currentLesson: data.current_lesson,
            totalLessons: data.total_lessons,
            parentName: data.parent_name ?? null,
            parentPhone: data.parent_phone ?? null,
            parentEmail: data.parent_email ?? null,
            // Chesster app registration timestamp (migration 088) + the email the
            // student registered with (migration 089). Either may be undefined if
            // the column has not been applied yet — the student card treats a
            // missing timestamp as "not registered" and a missing email as "no
            // email line".
            chessterRegisteredAt: data.chesster_registered_at || null,
            chessterEmail: data.chesster_email || null,
            amocrmCustomerId: data.amocrm_customer_id ?? null
        };
    },

    // Add new student
    async addStudent(studentData) {
        const { data, error } = await window.supabaseClient
            .from('students')
            .insert([{
                first_name: studentData.firstName,
                last_name: studentData.lastName,
                age: studentData.age,
                date_of_birth: studentData.dateOfBirth,
                gender: studentData.gender,
                photo_url: studentData.photoUrl,
                branch_id: studentData.branchId,
                coach_id: studentData.coachId,
                razryad: studentData.razryad || 'none',                status: studentData.status || 'active',
                current_level: studentData.currentLevel || 1,
                current_lesson: studentData.currentLesson || 1,
                total_lessons: studentData.totalLessons || 120,
                parent_name: studentData.parentName,
                parent_phone: studentData.parentPhone,
                parent_email: studentData.parentEmail
            }])
            .select(`
                *,
                branch:branches(id, name, location),
                coach:coaches(id, first_name, last_name)
            `)
            .single();

        if (error) {
            console.error('Error adding student:', error);
            throw error;
        }

        // Transform to match data.js format
        return {
            id: data.id,
            studentCode: data.student_code || null,
            firstName: data.first_name,
            lastName: data.last_name,
            age: data.age,
            dateOfBirth: data.date_of_birth,
            gender: data.gender,
            photoUrl: data.photo_url,
            branch: data.branch?.name || '',
            branchId: data.branch_id,
            coach: data.coach ? `${data.coach.first_name} ${data.coach.last_name}` : '',
            coachId: data.coach_id,
            razryad: data.razryad,            status: data.status,
            currentLevel: data.current_level,
            currentLesson: data.current_lesson,
            totalLessons: data.total_lessons,
            parentName: data.parent_name,
            parentPhone: data.parent_phone,
            parentEmail: data.parent_email
        };
    },

    // Update student
    async updateStudent(id, studentData) {
        // Capture the prior status so we can record a 'manual' status-history
        // row ONLY on a real change (mirrors migration 022's trigger). This
        // feeds the students-api 3-day manual guard. Best-effort — a failed
        // read must never block the update.
        let priorStatus = null;
        try {
            const { data: prev } = await window.supabaseClient
                .from('students').select('status').eq('id', id).single();
            priorStatus = prev ? prev.status : null;
        } catch (_e) { /* non-fatal */ }

        const { data, error } = await window.supabaseClient
            .from('students')
            .update({
                first_name: studentData.firstName,
                last_name: studentData.lastName,
                age: studentData.age,
                date_of_birth: studentData.dateOfBirth,
                gender: studentData.gender,
                photo_url: studentData.photoUrl,
                branch_id: studentData.branchId,
                coach_id: studentData.coachId,
                razryad: studentData.razryad,                status: studentData.status,
                current_level: studentData.currentLevel,
                current_lesson: studentData.currentLesson,
                total_lessons: studentData.totalLessons,
                parent_name: studentData.parentName,
                parent_phone: studentData.parentPhone,
                parent_email: studentData.parentEmail
            })
            .eq('id', id)
            .select(`
                *,
                branch:branches(id, name, location),
                coach:coaches(id, first_name, last_name)
            `)
            .single();

        if (error) {
            console.error('Error updating student:', error);
            throw error;
        }

        // Event-driven freeze/thaw to Chesster. Fire-and-forget (no await) so a
        // failed/slow sync never blocks or rolls back the status change.
        this.pokeChessterFreezeThaw(id, studentData.status);

        // Record a 'manual' status-history row when the status actually changed,
        // so the students-api 3-day guard (coaches win over automation) has data.
        // Fire-and-forget (no await) — never blocks or rolls back the update.
        if (priorStatus !== data.status) {
            this.recordManualStatusChange(id, priorStatus, data.status);
        }

        // Transform to match data.js format
        return {
            id: data.id,
            studentCode: data.student_code || null,
            firstName: data.first_name,
            lastName: data.last_name,
            age: data.age,
            dateOfBirth: data.date_of_birth,
            gender: data.gender,
            photoUrl: data.photo_url,
            branch: data.branch?.name || '',
            branchId: data.branch_id,
            coach: data.coach ? `${data.coach.first_name} ${data.coach.last_name}` : '',
            coachId: data.coach_id,
            razryad: data.razryad,            status: data.status,
            currentLevel: data.current_level,
            currentLesson: data.current_lesson,
            totalLessons: data.total_lessons,
            parentName: data.parent_name,
            parentPhone: data.parent_phone,
            parentEmail: data.parent_email
        };
    },

    // Delete student
    async deleteStudent(id) {
        const { error } = await window.supabaseClient
            .from('students')
            .delete()
            .eq('id', id);

        if (error) {
            console.error('Error deleting student:', error);
            throw error;
        }

        return true;
    },

    /**
     * BRANCHES
     */

    async getBranches() {
        const { data, error } = await window.supabaseClient
            .from('branches')
            .select('*')
            .order('name');

        if (error) {
            console.error('Error fetching branches:', error);
            return [];
        }

        return data.map(branch => ({
            id: branch.id,
            name: branch.name,
            location: branch.location,
            phone: branch.phone,
            email: branch.email,
            is_online: branch.is_online || false,
            coach_optional: branch.coach_optional || false
        }));
    },

    async addBranch(branchData) {
        const { data, error } = await window.supabaseClient
            .from('branches')
            .insert([{
                name: branchData.name,
                location: branchData.location,
                phone: branchData.phone,
                email: branchData.email,
                is_online: branchData.is_online || false,
                coach_optional: branchData.coach_optional || false
            }])
            .select()
            .single();

        if (error) {
            console.error('Error adding branch:', error);
            throw error;
        }

        // Transform to match data.js format
        return {
            id: data.id,
            name: data.name,
            location: data.location,
            phone: data.phone,
            email: data.email,
            is_online: data.is_online || false,
            coach_optional: data.coach_optional || false
        };
    },

    async updateBranch(id, branchData) {
        const { data, error} = await window.supabaseClient
            .from('branches')
            .update({
                name: branchData.name,
                location: branchData.location,
                phone: branchData.phone,
                email: branchData.email
            })
            .eq('id', id)
            .select()
            .single();

        if (error) {
            console.error('Error updating branch:', error);
            throw error;
        }

        // Transform to match data.js format
        return {
            id: data.id,
            name: data.name,
            location: data.location,
            phone: data.phone,
            email: data.email
        };
    },

    async deleteBranch(id) {
        const { error } = await window.supabaseClient
            .from('branches')
            .delete()
            .eq('id', id);

        if (error) {
            console.error('Error deleting branch:', error);
            throw error;
        }

        return true;
    },

    /**
     * COACHES
     */

    async getCoaches() {
        const { data, error } = await window.supabaseClient
            .from('coaches')
            .select(`
                *,
                coach_branches(
                    branch_id,
                    branch:branches(id, name, location)
                )
            `)
            .order('last_name');

        if (error) {
            console.error('Error fetching coaches:', error);
            return [];
        }

        // Group by coach and aggregate branches
        const coachesMap = new Map();

        data.forEach(row => {
            const coachId = row.id;

            if (!coachesMap.has(coachId)) {
                coachesMap.set(coachId, {
                    id: row.id,
                    firstName: row.first_name,
                    lastName: row.last_name,
                    fullName: `${row.first_name} ${row.last_name}`,
                    phone: row.phone,
                    email: row.email,
                    photoUrl: row.photo_url,
                    bio: row.bio,
                    instagramUrl: row.instagram_url,
                    whatsappUrl: row.whatsapp_url,
                    branches: [], // NEW: Array of branch objects
                    branchIds: [], // NEW: Array of branch IDs
                    branchNames: [], // NEW: Array of branch names
                    // Backwards compatibility
                    branch: '',
                    branchName: '',
                    branchId: null
                });
            }

            const coach = coachesMap.get(coachId);

            // Add branches from junction table
            if (row.coach_branches && row.coach_branches.length > 0) {
                row.coach_branches.forEach(cb => {
                    if (cb.branch) {
                        coach.branches.push({
                            id: cb.branch.id,
                            name: cb.branch.name,
                            location: cb.branch.location
                        });
                        coach.branchIds.push(cb.branch.id);
                        coach.branchNames.push(cb.branch.name);
                    }
                });
            }
        });

        // Convert map to array and set first branch for backwards compat
        const result = Array.from(coachesMap.values()).map(coach => {
            if (coach.branches.length > 0) {
                coach.branch = coach.branches[0].name;
                coach.branchName = coach.branches[0].name;
                coach.branchId = coach.branches[0].id;
            }
            return coach;
        });

        // Surface coach records with no branchNames so the attendance coach
        // dropdown's empty-options bug (caused by a missing coach_branches
        // join) is noisy in the console instead of silent.
        const orphaned = result.filter(c => !c.branchNames || c.branchNames.length === 0);
        if (orphaned.length > 0) {
            console.warn('[supabase-data] getCoaches: %d coach record(s) loaded with empty branchNames:',
                orphaned.length,
                orphaned.map(c => ({ id: c.id, name: c.fullName, email: c.email })));
        }

        return result;
    },

    async getCoachById(coachId) {
        const { data, error } = await window.supabaseClient
            .from('coaches')
            .select(`
                *,
                branch:branches(id, name)
            `)
            .eq('id', coachId)
            .single();

        if (error) {
            console.error('Error fetching coach by ID:', error);
            return null;
        }

        return {
            id: data.id,
            firstName: data.first_name,
            lastName: data.last_name,
            fullName: `${data.first_name} ${data.last_name}`,
            phone: data.phone,
            email: data.email,
            photoUrl: data.photo_url,
            bio: data.bio,
            instagramUrl: data.instagram_url,
            whatsappUrl: data.whatsapp_url,
            branch: data.branch?.name || '',
            branchName: data.branch?.name || '',
            branchId: data.branch_id
        };
    },

    async searchCoaches(searchTerm) {
        const { data, error } = await window.supabaseClient
            .from('coaches')
            .select(`
                *,
                branch:branches(id, name)
            `)
            .or(`first_name.ilike.%${searchTerm}%,last_name.ilike.%${searchTerm}%`)
            .order('last_name')
            .limit(5);

        if (error) {
            console.error('Error searching coaches:', error);
            return [];
        }

        return data.map(coach => ({
            id: coach.id,
            firstName: coach.first_name,
            lastName: coach.last_name,
            fullName: `${coach.first_name} ${coach.last_name}`,
            phone: coach.phone,
            email: coach.email,
            photoUrl: coach.photo_url,
            bio: coach.bio,
            instagramUrl: coach.instagram_url,
            whatsappUrl: coach.whatsapp_url,
            branch: coach.branch?.name || '',
            branchName: coach.branch?.name || '',
            branchId: coach.branch_id
        }));
    },

    async addCoach(coachData) {
        const { data, error } = await window.supabaseClient
            .from('coaches')
            .insert([{
                first_name: coachData.firstName,
                last_name: coachData.lastName,
                phone: coachData.phone,
                email: coachData.email,
                photo_url: coachData.photoUrl || null,
                bio: coachData.bio || null,
                instagram_url: coachData.instagramUrl || null,
                whatsapp_url: coachData.whatsappUrl || null,
                branch_id: coachData.branchId
            }])
            .select(`
                *,
                branch:branches(id, name)
            `)
            .single();

        if (error) {
            console.error('Error adding coach:', error);
            throw error;
        }

        // The attendance dropdown resolves branch assignments exclusively from
        // coach_branches (see getCoaches), so the junction row must be created
        // alongside the legacy branch_id column or the coach stays invisible there.
        if (data.branch_id) {
            const { error: junctionError } = await window.supabaseClient
                .from('coach_branches')
                .insert([{ coach_id: data.id, branch_id: data.branch_id }]);
            if (junctionError) {
                console.error('Error syncing coach_branches on add:', junctionError);
            }
        }

        // Transform to match data.js format
        return {
            id: data.id,
            firstName: data.first_name,
            lastName: data.last_name,
            fullName: `${data.first_name} ${data.last_name}`,
            phone: data.phone,
            email: data.email,
            photoUrl: data.photo_url,
            bio: data.bio,
            instagramUrl: data.instagram_url,
            whatsappUrl: data.whatsapp_url,
            branch: data.branch?.name || '',
            branchId: data.branch_id
        };
    },

    async updateCoach(id, coachData) {
        const updateData = {
            first_name: coachData.firstName,
            last_name: coachData.lastName,
            phone: coachData.phone,
            email: coachData.email,
            branch_id: coachData.branchId
        };

        // Only include optional fields if they are provided
        if (coachData.photoUrl !== undefined) updateData.photo_url = coachData.photoUrl;
        if (coachData.bio !== undefined) updateData.bio = coachData.bio;
        if (coachData.instagramUrl !== undefined) updateData.instagram_url = coachData.instagramUrl;
        if (coachData.whatsappUrl !== undefined) updateData.whatsapp_url = coachData.whatsappUrl;

        const { data, error } = await window.supabaseClient
            .from('coaches')
            .update(updateData)
            .eq('id', id)
            .select(`
                *,
                branch:branches(id, name)
            `)
            .single();

        if (error) {
            console.error('Error updating coach:', error);
            throw error;
        }

        // Keep coach_branches aligned with the (single-select) branch UI so the
        // attendance dropdown reflects branch changes; junction failure is
        // non-fatal since the coach row itself was already updated.
        if (data.branch_id) {
            try {
                await this.updateCoachBranches(id, [data.branch_id]);
            } catch (junctionError) {
                console.error('Error syncing coach_branches on update:', junctionError);
            }
        }

        // Transform to match data.js format
        return {
            id: data.id,
            firstName: data.first_name,
            lastName: data.last_name,
            fullName: `${data.first_name} ${data.last_name}`,
            phone: data.phone,
            email: data.email,
            photoUrl: data.photo_url,
            bio: data.bio,
            instagramUrl: data.instagram_url,
            whatsappUrl: data.whatsapp_url,
            branch: data.branch?.name || '',
            branchId: data.branch_id
        };
    },

    async deleteCoach(id) {
        const { error } = await window.supabaseClient
            .from('coaches')
            .delete()
            .eq('id', id);

        if (error) {
            console.error('Error deleting coach:', error);
            throw error;
        }

        return true;
    },

    /**
     * COACH-BRANCH ASSIGNMENTS (Many-to-Many)
     */

    // Get coaches assigned to a specific branch
    async getCoachesByBranchId(branchId) {
        const { data, error } = await window.supabaseClient
            .from('coach_branches')
            .select(`
                coach:coaches(
                    id,
                    first_name,
                    last_name,
                    phone,
                    email,
                    photo_url,
                    bio,
                    instagram_url,
                    whatsapp_url
                )
            `)
            .eq('branch_id', branchId)
            .order('coach.last_name');

        if (error) {
            console.error('Error fetching coaches for branch:', error);
            return [];
        }

        return data.map(row => ({
            id: row.coach.id,
            firstName: row.coach.first_name,
            lastName: row.coach.last_name,
            fullName: `${row.coach.first_name} ${row.coach.last_name}`,
            phone: row.coach.phone,
            email: row.coach.email,
            photoUrl: row.coach.photo_url,
            bio: row.coach.bio,
            instagramUrl: row.coach.instagram_url,
            whatsappUrl: row.coach.whatsapp_url
        }));
    },

    // Add coach to branch
    async addCoachToBranch(coachId, branchId) {
        const { data, error } = await window.supabaseClient
            .from('coach_branches')
            .insert([{ coach_id: coachId, branch_id: branchId }])
            .select()
            .single();

        if (error) {
            console.error('Error adding coach to branch:', error);
            throw error;
        }

        return data;
    },

    // Remove coach from branch
    async removeCoachFromBranch(coachId, branchId) {
        const { error } = await window.supabaseClient
            .from('coach_branches')
            .delete()
            .eq('coach_id', coachId)
            .eq('branch_id', branchId);

        if (error) {
            console.error('Error removing coach from branch:', error);
            throw error;
        }

        return true;
    },

    // Get all branches for a coach
    async getCoachBranches(coachId) {
        const { data, error } = await window.supabaseClient
            .from('coach_branches')
            .select(`
                branch:branches(id, name, location, phone, email)
            `)
            .eq('coach_id', coachId);

        if (error) {
            console.error('Error fetching coach branches:', error);
            return [];
        }

        return data.map(row => row.branch);
    },

    // Update all branch assignments for a coach (replaces existing)
    async updateCoachBranches(coachId, branchIds) {
        // Delete existing assignments
        await window.supabaseClient
            .from('coach_branches')
            .delete()
            .eq('coach_id', coachId);

        // Insert new assignments
        if (branchIds && branchIds.length > 0) {
            const assignments = branchIds.map(branchId => ({
                coach_id: coachId,
                branch_id: branchId
            }));

            const { error } = await window.supabaseClient
                .from('coach_branches')
                .insert(assignments);

            if (error) {
                console.error('Error updating coach branches:', error);
                throw error;
            }
        }

        return true;
    },

    /**
     * PHOTO UPLOAD
     */

    // Upload student photo to Supabase Storage
    async uploadStudentPhoto(file, studentId) {
        if (!file) {
            console.error('No file provided for upload');
            return null;
        }

        // Generate unique filename with student ID and timestamp
        const fileExt = file.name.split('.').pop();
        const fileName = `${studentId}_${Date.now()}.${fileExt}`;
        const filePath = `students/${fileName}`;

        console.log('📤 Uploading photo to Supabase Storage:', filePath);

        const { data, error } = await window.supabaseClient
            .storage
            .from('student-photos')
            .upload(filePath, file, {
                cacheControl: '3600',
                upsert: false
            });

        if (error) {
            console.error('Error uploading photo:', error);
            throw error;
        }

        // Get public URL for the uploaded file
        const { data: urlData } = window.supabaseClient
            .storage
            .from('student-photos')
            .getPublicUrl(filePath);

        console.log('✅ Photo uploaded successfully:', urlData.publicUrl);
        return urlData.publicUrl;
    },

    // Delete student photo from Supabase Storage
    async deleteStudentPhoto(photoUrl) {
        if (!photoUrl) return true;

        try {
            // Extract file path from URL
            // URL format: https://xxx.supabase.co/storage/v1/object/public/student-photos/students/filename.jpg
            const urlParts = photoUrl.split('/student-photos/');
            if (urlParts.length < 2) {
                console.warn('Could not parse photo URL for deletion:', photoUrl);
                return true;
            }

            const filePath = urlParts[1];
            console.log('Deleting photo from storage:', filePath);

            const { error } = await window.supabaseClient
                .storage
                .from('student-photos')
                .remove([filePath]);

            if (error) {
                console.error('Error deleting photo:', error);
                // Don't throw - photo deletion failure shouldn't block other operations
                return false;
            }

            console.log('Photo deleted successfully');
            return true;
        } catch (err) {
            console.error('Error in deleteStudentPhoto:', err);
            return false;
        }
    },

    // Upload coach photo to Supabase Storage
    async uploadCoachPhoto(file, coachId) {
        if (!file) {
            console.error('No file provided for upload');
            return null;
        }

        // Generate unique filename with coach ID and timestamp
        const fileExt = file.name.split('.').pop();
        const fileName = `${coachId}_${Date.now()}.${fileExt}`;
        const filePath = `coaches/${fileName}`;

        console.log('Uploading coach photo to Supabase Storage:', filePath);

        const { data, error } = await window.supabaseClient
            .storage
            .from('coach-photos')
            .upload(filePath, file, {
                cacheControl: '3600',
                upsert: false
            });

        if (error) {
            console.error('Error uploading coach photo:', error);
            throw error;
        }

        // Get public URL for the uploaded file
        const { data: urlData } = window.supabaseClient
            .storage
            .from('coach-photos')
            .getPublicUrl(filePath);

        console.log('Coach photo uploaded successfully:', urlData.publicUrl);
        return urlData.publicUrl;
    },

    // Delete coach photo from Supabase Storage
    async deleteCoachPhoto(photoUrl) {
        if (!photoUrl) return true;

        try {
            // Extract file path from URL
            const urlParts = photoUrl.split('/coach-photos/');
            if (urlParts.length < 2) {
                console.warn('Could not parse coach photo URL for deletion:', photoUrl);
                return true;
            }

            const filePath = urlParts[1];
            console.log('Deleting coach photo from storage:', filePath);

            const { error } = await window.supabaseClient
                .storage
                .from('coach-photos')
                .remove([filePath]);

            if (error) {
                console.error('Error deleting coach photo:', error);
                return false;
            }

            console.log('Coach photo deleted successfully');
            return true;
        } catch (err) {
            console.error('Error in deleteCoachPhoto:', err);
            return false;
        }
    },

    /**
     * SEARCH
     */

    async searchStudents(query) {
        const columns = await studentColumnsForSession();
        const { data, error } = await window.supabaseClient
            .from('students')
            .select(`
                ${columns},
                branch:branches(name),
                coach:coaches(first_name, last_name)
            `)
            .or(`first_name.ilike.%${query}%,last_name.ilike.%${query}%`
                + (/[0-9]/.test(query) ? `,student_code.ilike.%${query}%` : ''))
            .limit(50);

        if (error) {
            console.error('Error searching students:', error);
            return [];
        }

        const results = data.map(student => ({
            id: student.id,
            studentCode: student.student_code || null,
            firstName: student.first_name,
            lastName: student.last_name,
            branch: student.branch?.name || '',
            coach: student.coach ? `${student.coach.first_name} ${student.coach.last_name}` : '',
            razryad: student.razryad,            status: student.status
        }));

        // Prioritized search sorting:
        // 1. Surname starts with query
        // 2. First name starts with query
        // 3. Contains query anywhere
        const queryLower = query.toLowerCase();

        return results.sort((a, b) => {
            // Priority 0: exact Student ID (e.g. "CE-00452")
            const aCode = (a.studentCode || '').toLowerCase() === queryLower;
            const bCode = (b.studentCode || '').toLowerCase() === queryLower;
            if (aCode !== bCode) return aCode ? -1 : 1;

            const aLastLower = a.lastName.toLowerCase();
            const bLastLower = b.lastName.toLowerCase();
            const aFirstLower = a.firstName.toLowerCase();
            const bFirstLower = b.firstName.toLowerCase();

            // Priority 1: Surname starts with query
            const aLastStarts = aLastLower.startsWith(queryLower);
            const bLastStarts = bLastLower.startsWith(queryLower);

            if (aLastStarts && !bLastStarts) return -1;
            if (!aLastStarts && bLastStarts) return 1;

            // If both surnames start with query, sort alphabetically by surname
            if (aLastStarts && bLastStarts) {
                return aLastLower.localeCompare(bLastLower);
            }

            // Priority 2: First name starts with query
            const aFirstStarts = aFirstLower.startsWith(queryLower);
            const bFirstStarts = bFirstLower.startsWith(queryLower);

            if (aFirstStarts && !bFirstStarts) return -1;
            if (!aFirstStarts && bFirstStarts) return 1;

            // If both first names start with query, sort alphabetically by first name
            if (aFirstStarts && bFirstStarts) {
                return aFirstLower.localeCompare(bFirstLower);
            }

            // Priority 3: Contains query anywhere (both are equal priority here)
            // Sort alphabetically by last name, then first name
            const lastNameCompare = aLastLower.localeCompare(bLastLower);
            if (lastNameCompare !== 0) return lastNameCompare;

            return aFirstLower.localeCompare(bFirstLower);
        }).slice(0, 10);
    },

    // ============================================
    // STUDENT RATINGS
    // ============================================

    // Get all rating history for a student
    async getStudentRatings(studentId) {
        const { data, error } = await window.supabaseClient
            .from('student_ratings')
            .select('*')
            .eq('student_id', studentId)
            .order('rating_date', { ascending: false });

        if (error) {
            console.error('Error fetching student ratings:', error);
            return [];
        }

        return data.map(r => ({
            id: r.id,
            studentId: r.student_id,
            rating: r.rating,
            ratingDate: r.rating_date,
            source: r.source,
            notes: r.notes,
            createdAt: r.created_at
        }));
    },

    // Helper function to calculate league from rating
    // Thresholds: 800+ A, 451-800 B, 0-450 C
    _calculateLeague(rating) {
        if (rating > 800) return { league: 'League A', leagueTier: 'gold' };
        if (rating > 450) return { league: 'League B', leagueTier: 'silver' };
        return { league: 'League C', leagueTier: 'bronze' };
    },

    // Get current (latest) rating for a student
    async getCurrentRating(studentId) {
        try {
            // Query student_ratings table directly instead of view to avoid 406 errors
            const { data, error } = await window.supabaseClient
                .from('student_ratings')
                .select('student_id, rating, rating_date')
                .eq('student_id', studentId)
                .order('rating_date', { ascending: false })
                .limit(1);

            if (error || !data || data.length === 0) {
                // No rating found - return defaults silently
                return { rating: 0, league: 'Beginner', leagueTier: 'none', ratingDate: null };
            }

            const row = data[0];
            const { league, leagueTier } = this._calculateLeague(row.rating);

            return {
                studentId: row.student_id,
                rating: row.rating,
                ratingDate: row.rating_date,
                league: league,
                leagueTier: leagueTier
            };
        } catch (e) {
            // No rating or error - return defaults silently
            return { rating: 0, league: 'Beginner', leagueTier: 'none', ratingDate: null };
        }
    },

    /**
     * Commit a Swiss-Manager tournament upload: header row in tournaments_uploads
     * + per-student rows in tournament_results + a mirrored student_ratings
     * upsert per row. Idempotent on tournament_results unique violations so
     * re-running the same upload does not error.
     *
     *   header: { kind, tournament_date, rounds, source_filename }
     *   rows:   [{ studentId, rank, score, games_played, avg_opp_rating,
     *              rating_before, rating_delta }, ...]
     *
     * Throws an Error with a clean message when the tournaments_uploads /
     * tournament_results tables do not exist — the caller surfaces it as a
     * modal toast.
     */
    async addTournamentUpload(header, rows, onProgress) {
        if (!header || !header.kind || !header.tournament_date) {
            throw new Error('addTournamentUpload requires header.kind and header.tournament_date');
        }
        const reportProgress = typeof onProgress === 'function' ? onProgress : null;
        // Fixed-rounds kinds only. 'rated' is intentionally omitted: caller
        // must pass header.rounds explicitly (derived from max(games_played)
        // by the parser, or entered by the admin).
        const ROUNDS_BY_KIND = { league_c: 6, league_b: 6, razryad_4: 10, razryad_3: 9 };

        // RLS on tournaments_uploads rejects anonymous inserts, so a dead
        // session must fail here with a clear message — not as a confusing
        // row-level security error from PostgREST.
        let uploadedBy = null;
        try {
            const { data: { user } } = await window.supabaseClient.auth.getUser();
            uploadedBy = user?.id || null;
        } catch (_) { uploadedBy = null; }
        if (!uploadedBy) {
            throw new Error('Session expired — please log out and log back in, then retry the upload.');
        }

        const resolvedRounds = header.rounds || ROUNDS_BY_KIND[header.kind] || null;
        if (header.kind === 'rated' && (!Number.isInteger(resolvedRounds) || resolvedRounds < 1 || resolvedRounds > 20)) {
            throw new Error('Rated tournaments require header.rounds between 1 and 20');
        }

        const payload = {
            kind: header.kind,
            tournament_date: header.tournament_date,
            rounds: resolvedRounds,
            source_filename: header.source_filename || null,
            uploaded_by: uploadedBy,
        };

        const { data: uploadRow, error: uploadErr } = await window.supabaseClient
            .from('tournaments_uploads')
            .insert(payload)
            .select()
            .single();

        if (uploadErr) {
            const code = uploadErr.code;
            const msg  = (uploadErr.message || '').toLowerCase();
            // PostgREST returns 42P01 (undefined_table) or PGRST205 when the
            // table is missing. Surface a clean message so the admin knows.
            if (code === '42P01' || code === 'PGRST205' || msg.includes('does not exist') || msg.includes('not found')) {
                throw new Error('Tournament tables not initialized — apply migration 039 (tournaments_uploads / tournament_results) in Supabase.');
            }
            throw uploadErr;
        }

        const upload_id = uploadRow.id;
        const allRows = Array.isArray(rows) ? rows : [];
        const total = allRows.length;
        let inserted = 0;
        for (let i = 0; i < allRows.length; i++) {
            const r = allRows[i];
            if (!r || !r.studentId) {
                if (reportProgress) reportProgress(i + 1, total, 'import');
                continue;
            }
            const resultRow = {
                upload_id,
                student_id: r.studentId,
                rank: r.rank,
                score: r.score,
                games_played: r.games_played,
                avg_opp_rating: r.avg_opp_rating,
                rating_before: r.rating_before,
                rating_delta: r.rating_delta || 0,
            };
            const { error: resErr } = await window.supabaseClient
                .from('tournament_results')
                .insert(resultRow);
            if (resErr) {
                if (resErr.code === '23505') {
                    if (reportProgress) reportProgress(i + 1, total, 'import');
                    continue; // unique violation = already inserted
                }
                if (resErr.code === '42P01' || resErr.code === 'PGRST205') {
                    throw new Error('Tournament tables not initialized — apply migration 039 (tournaments_uploads / tournament_results) in Supabase.');
                }
                throw resErr;
            }

            // Mirror the new rating into student_ratings so the rest of the app
            // (rating history, league transitions in 038) sees it.
            const rating_after = (r.rating_before || 0) + (r.rating_delta || 0);
            const { error: ratingErr } = await window.supabaseClient
                .from('student_ratings')
                .upsert({
                    student_id: r.studentId,
                    rating: rating_after,
                    rating_date: header.tournament_date,
                    source: 'tournament',
                }, { onConflict: 'student_id,rating_date' });
            if (ratingErr) {
                console.error('student_ratings upsert failed for', r.studentId, ratingErr);
            }

            inserted++;
            if (reportProgress) reportProgress(i + 1, total, 'import');
        }

        // All rows committed — poke Chesster to sync XP/coins now. Fire-and-forget
        // (no await) so the upload result is never blocked or failed by the poke.
        this.pokeGamificationSync();

        return { upload_id, inserted };
    },

    // Fire-and-forget freeze/thaw poke to Chesster after a student status flip.
    // Lets Chesster freeze/thaw that one student immediately instead of waiting
    // for its hourly reconcile cron (which stays as the safety net). Only fires
    // for 'active'/'frozen' and only when a service token is configured in
    // supabase-config.js (window.supabaseConfig.chessterSyncToken) — never
    // hardcoded. Non-blocking: a failure shows a toast but never throws into the
    // caller, so the status change is never rolled back.
    async pokeChessterFreezeThaw(studentId, status) {
        try {
            if (status !== 'active' && status !== 'frozen') return;
            const cfg = window.supabaseConfig || {};
            const token = cfg.chessterSyncToken;
            if (!token) return; // not configured — hourly cron is the safety net
            const url = cfg.chessterSyncUrl
                || 'https://chesster.io/api/chess-empire/sync/freeze-thaw';
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 4000);
            try {
                const res = await fetch(url, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': 'Bearer ' + token,
                    },
                    body: JSON.stringify({ external_student_id: studentId, status }),
                    signal: controller.signal,
                });
                if (!res.ok) {
                    console.warn('Chesster freeze/thaw sync returned', res.status);
                    if (typeof showToast === 'function') {
                        showToast('Chesster sync delayed — will retry hourly', 'warning');
                    }
                }
            } finally {
                clearTimeout(timer);
            }
        } catch (e) {
            console.warn('Chesster freeze/thaw sync failed (non-fatal):', e);
            if (typeof showToast === 'function') {
                showToast('Chesster sync delayed — will retry hourly', 'warning');
            }
        }
    },

    // Record a dashboard-originated ('manual') student status change into
    // student_status_history. This is what the students-api 3-day guard reads to
    // let coaches win over automation. Non-fatal: wrapped in try/catch so a
    // failed insert (e.g. RLS) never throws into updateStudent and never rolls
    // back the status change. Pins changed_by_type/source to satisfy the
    // insert RLS policy (migration 091).
    async recordManualStatusChange(studentId, oldStatus, newStatus) {
        try {
            const { error } = await window.supabaseClient
                .from('student_status_history')
                .insert([{
                    student_id: studentId,
                    old_status: oldStatus,
                    new_status: newStatus,
                    changed_by_type: 'manual',
                    source: 'dashboard',
                }]);
            if (error) {
                console.warn('Manual status-history insert failed (non-fatal):', error);
            }
        } catch (e) {
            console.warn('Manual status-history insert failed (non-fatal):', e);
        }
    },

    // Trigger Chesster's pull-based gamification sync after a tournament upload.
    // Authenticates with the CE admin's Supabase access token. Non-fatal: never
    // throws into the caller.
    async pokeGamificationSync() {
        try {
            const { data: { session } } = await window.supabaseClient.auth.getSession();
            const token = session?.access_token;
            if (!token) return;
            await fetch('https://chesster.io/api/chess-empire/gamification/sync-request', {
                method: 'POST',
                headers: { 'Authorization': 'Bearer ' + token },
            });
        } catch (e) {
            console.warn('Gamification sync poke failed (non-fatal):', e);
        }
    },

    // Add or update a rating entry for a student (upsert - one rating per student per day)
    async addStudentRating(studentId, rating, source = 'manual', notes = '') {
        const today = new Date().toISOString().split('T')[0]; // YYYY-MM-DD format

        const { data, error } = await window.supabaseClient
            .from('student_ratings')
            .upsert({
                student_id: studentId,
                rating: rating,
                rating_date: today,
                source: source,
                notes: notes
            })
            .select()
            .single();

        if (error) {
            console.error('Error adding/updating student rating:', error);
            throw error;
        }

        return {
            id: data.id,
            studentId: data.student_id,
            rating: data.rating,
            ratingDate: data.rating_date,
            source: data.source,
            notes: data.notes
        };
    },

    // Get rating change history with deltas for a student
    async getStudentRatingChanges(studentId) {
        const { data, error } = await window.supabaseClient
            .from('student_rating_changes')
            .select('*')
            .eq('student_id', studentId)
            .order('change_date', { ascending: false });

        if (error) {
            console.error('Error fetching student rating changes:', error);
            return [];
        }

        return data.map(r => ({
            id: r.id,
            studentId: r.student_id,
            currentRating: r.current_rating,
            previousRating: r.previous_rating,
            ratingChange: r.rating_change,
            changeType: r.change_type,
            changeDate: r.change_date,
            previousDate: r.previous_rating_date,
            source: r.source,
            notes: r.notes,
            createdAt: r.created_at
        }));
    },

    // Get rating trend summary for a student (30-day default)
    async getRatingTrendSummary(studentId, days = 30) {
        const cutoffDate = new Date();
        cutoffDate.setDate(cutoffDate.getDate() - days);
        const cutoffDateStr = cutoffDate.toISOString().split('T')[0];

        const { data, error } = await window.supabaseClient
            .from('student_rating_changes')
            .select('*')
            .eq('student_id', studentId)
            .gte('change_date', cutoffDateStr)
            .order('change_date', { ascending: true });

        if (error || !data || data.length === 0) {
            return {
                totalChanges: 0,
                netChange: 0,
                averageChange: 0,
                biggestGain: 0,
                biggestLoss: 0,
                increases: 0,
                decreases: 0,
                period: days
            };
        }

        const changes = data.filter(r => r.rating_change !== 0);
        const increases = changes.filter(r => r.rating_change > 0);
        const decreases = changes.filter(r => r.rating_change < 0);

        const netChange = data[data.length - 1].current_rating - (data[0].previous_rating || data[0].current_rating);
        const averageChange = changes.length > 0
            ? changes.reduce((sum, r) => sum + Math.abs(r.rating_change), 0) / changes.length
            : 0;

        return {
            totalChanges: changes.length,
            netChange,
            averageChange: Math.round(averageChange),
            biggestGain: increases.length > 0 ? Math.max(...increases.map(r => r.rating_change)) : 0,
            biggestLoss: decreases.length > 0 ? Math.min(...decreases.map(r => r.rating_change)) : 0,
            increases: increases.length,
            decreases: decreases.length,
            period: days
        };
    },

    // Get all current ratings (latest rating for each student) - much more efficient than individual queries
    async getAllCurrentRatings() {
        try {
            // Get all ratings ordered by date descending
            const { data, error } = await window.supabaseClient
                .from('student_ratings')
                .select('student_id, rating, rating_date')
                .order('rating_date', { ascending: false });

            if (error) {
                console.error('Error fetching all ratings:', error);
                return new Map();
            }

            // Build a map of student_id -> latest rating (first occurrence since sorted by date desc)
            const ratingsMap = new Map();
            for (const row of data) {
                if (!ratingsMap.has(row.student_id)) {
                    const { league, leagueTier } = this._calculateLeague(row.rating);
                    ratingsMap.set(row.student_id, {
                        studentId: row.student_id,
                        rating: row.rating,
                        ratingDate: row.rating_date,
                        league: league,
                        leagueTier: leagueTier
                    });
                }
            }

            return ratingsMap;
        } catch (e) {
            console.error('Error in getAllCurrentRatings:', e);
            return new Map();
        }
    },

    // Bulk import ratings (from CSV)
    async bulkImportRatings(ratingsArray) {
        // Back-compat shim; new callers should use importStudentRatings.
        return this.importStudentRatings(ratingsArray);
    },

    async importStudentRatings(ratingsArray, sourceFilename) {
        // ratingsArray: [{studentId, rating, ratingDate?, source?, notes?}]
        const insertData = (Array.isArray(ratingsArray) ? ratingsArray : []).map(r => ({
            student_id: r.studentId,
            rating: r.rating,
            rating_date: r.ratingDate || new Date().toISOString().split('T')[0],
            source: r.source || 'csv_import',
            notes: r.notes || ''
        }));

        if (insertData.length === 0) {
            return { upload_id: null, inserted: 0, count: 0 };
        }

        // Create a rating_uploads header row so this batch shows up in the
        // Upload History tab. If the table is missing (migration 041 not
        // applied) we log + continue with no upload_id rather than blocking.
        let upload_id = null;
        try {
            let uploadedBy = null;
            try {
                const { data: { user } } = await window.supabaseClient.auth.getUser();
                uploadedBy = user?.id || null;
            } catch (_) { /* anonymous fallback */ }

            const headerPayload = {
                source_filename: sourceFilename || null,
                rating_date: insertData[0].rating_date,
                row_count: insertData.length,
                uploaded_by: uploadedBy,
            };

            const { data: uploadRow, error: uploadErr } = await window.supabaseClient
                .from('rating_uploads')
                .insert(headerPayload)
                .select()
                .single();

            if (uploadErr) {
                const code = uploadErr.code;
                const msg = (uploadErr.message || '').toLowerCase();
                if (code === '42P01' || code === 'PGRST205' || msg.includes('does not exist') || msg.includes('not found')) {
                    console.warn('rating_uploads table missing — apply migration 041 for upload history.');
                } else {
                    console.error('rating_uploads insert failed:', uploadErr);
                }
            } else if (uploadRow && uploadRow.id) {
                upload_id = uploadRow.id;
            }
        } catch (err) {
            console.error('Could not create rating_uploads header:', err);
        }

        if (upload_id) {
            for (const row of insertData) row.upload_id = upload_id;
        }

        const { data, error } = await window.supabaseClient
            .from('student_ratings')
            .upsert(insertData, { onConflict: 'student_id,rating_date' })
            .select();

        if (error) {
            // If upload_id column is missing (migration 041 not applied), retry without it.
            const msg = (error.message || '').toLowerCase();
            if (upload_id && (msg.includes('upload_id') || error.code === 'PGRST204')) {
                for (const row of insertData) delete row.upload_id;
                const retry = await window.supabaseClient
                    .from('student_ratings')
                    .upsert(insertData, { onConflict: 'student_id,rating_date' })
                    .select();
                if (retry.error) {
                    console.error('Error importing student ratings (retry):', retry.error);
                    throw retry.error;
                }
                return { upload_id: null, inserted: retry.data.length, count: retry.data.length };
            }
            console.error('Error importing student ratings:', error);
            throw error;
        }

        return { upload_id, inserted: data.length, count: data.length };
    },

    // Delete a rating entry
    async deleteStudentRating(ratingId) {
        const { error } = await window.supabaseClient
            .from('student_ratings')
            .delete()
            .eq('id', ratingId);

        if (error) {
            console.error('Error deleting rating:', error);
            throw error;
        }

        return true;
    },

    // ============================================
    // BOT BATTLES
    // ============================================

    // Get all bot battles for a student
    async getStudentBotBattles(studentId) {
        const { data, error } = await window.supabaseClient
            .from('bot_battles')
            .select('*')
            .eq('student_id', studentId)
            .order('bot_rating', { ascending: true });

        if (error) {
            console.error('Error fetching bot battles:', error);
            return [];
        }

        return data.map(b => ({
            id: b.id,
            studentId: b.student_id,
            botName: b.bot_name,
            botRating: b.bot_rating,
            defeatedAt: b.defeated_at,
            timeControl: b.time_control,
            notes: b.notes
        }));
    },

    // Get bot battle progress summary for a student
    async getStudentBotProgress(studentId) {
        try {
            const { data, error } = await window.supabaseClient
                .from('student_bot_progress')
                .select('*')
                .eq('student_id', studentId)
                .maybeSingle();

            if (error || !data) {
                // No progress found - return defaults
                return { botsDefeated: 0, highestBotRating: 0, defeatedBots: [] };
            }

            return {
                botsDefeated: data.bots_defeated,
                highestBotRating: data.highest_bot_rating,
                defeatedBots: data.defeated_bots || []
            };
        } catch (err) {
            // Silently handle missing table/view
            return { botsDefeated: 0, highestBotRating: 0, defeatedBots: [] };
        }
    },

    // Add a bot battle win
    async addBotBattleWin(studentId, botName, botRating, timeControl = null, notes = '') {
        const { data, error } = await window.supabaseClient
            .from('bot_battles')
            .insert([{
                student_id: studentId,
                bot_name: botName,
                bot_rating: botRating,
                time_control: timeControl,
                notes: notes
            }])
            .select()
            .single();

        if (error) {
            // Check if it's a duplicate error (already defeated this bot)
            if (error.code === '23505') {
                console.warn('Bot already defeated:', botName);
                return null;
            }
            console.error('Error adding bot battle:', error);
            throw error;
        }

        return {
            id: data.id,
            studentId: data.student_id,
            botName: data.bot_name,
            botRating: data.bot_rating,
            defeatedAt: data.defeated_at
        };
    },

    // Remove a bot battle win
    async removeBotBattleWin(studentId, botName) {
        const { error } = await window.supabaseClient
            .from('bot_battles')
            .delete()
            .eq('student_id', studentId)
            .eq('bot_name', botName);

        if (error) {
            console.error('Error removing bot battle:', error);
            throw error;
        }

        return true;
    },

    // ============================================
    // SURVIVAL SCORES
    // ============================================

    // Get all survival scores for a student
    async getStudentSurvivalScores(studentId, mode = null) {
        try {
            let query = window.supabaseClient
                .from('survival_scores')
                .select('*')
                .eq('student_id', studentId)
                .order('score', { ascending: false });

            if (mode) {
                query = query.eq('mode', mode);
            }

            const { data, error } = await query;

            if (error || !data) {
                return [];
            }

            return data.map(s => ({
                id: s.id,
                studentId: s.student_id,
                score: s.score,
                mode: s.mode,
                achievedAt: s.achieved_at,
                notes: s.notes
            }));
        } catch (err) {
            // Silently handle missing table
            return [];
        }
    },

    // Get best survival score for a student
    async getBestSurvivalScore(studentId, mode = 'survival_3') {
        try {
            const { data, error } = await window.supabaseClient
                .from('student_best_survival')
                .select('*')
                .eq('student_id', studentId)
                .eq('mode', mode)
                .maybeSingle();

            if (error || !data) {
                return { bestScore: 0, achievedAt: null };
            }

            return {
                bestScore: data.best_score,
                achievedAt: data.achieved_at
            };
        } catch (err) {
            // Silently handle missing table/view
            return { bestScore: 0, achievedAt: null };
        }
    },

    // Add a new survival score
    async addSurvivalScore(studentId, score, mode = 'survival_3', notes = '') {
        const { data, error } = await window.supabaseClient
            .from('survival_scores')
            .insert([{
                student_id: studentId,
                score: score,
                mode: mode,
                notes: notes
            }])
            .select()
            .single();

        if (error) {
            console.error('Error adding survival score:', error);
            throw error;
        }

        return {
            id: data.id,
            studentId: data.student_id,
            score: data.score,
            mode: data.mode,
            achievedAt: data.achieved_at
        };
    },

    // Delete a survival score
    async deleteSurvivalScore(scoreId) {
        const { error } = await window.supabaseClient
            .from('survival_scores')
            .delete()
            .eq('id', scoreId);

        if (error) {
            console.error('Error deleting survival score:', error);
            throw error;
        }

        return true;
    },

    // ============================================
    // RANKINGS
    // ============================================

    // Get student's ranking within their branch
    // TODO: Implement get_student_branch_rank() function in database
    async getStudentBranchRank(studentId) {
        // Function not implemented in database yet - return defaults
        return { totalInBranch: 0, rankInBranch: 0, percentile: 0 };
    },

    // Get student's school-wide ranking
    // TODO: Implement get_student_school_rank() function in database
    async getStudentSchoolRank(studentId) {
        // Function not implemented in database yet - return defaults
        return { totalInSchool: 0, rankInSchool: 0, percentile: 0 };
    },

    // Get student's survival mode ranking
    // TODO: Implement get_student_survival_rank() function in database
    async getStudentSurvivalRank(studentId, mode = 'survival_3') {
        // Function not implemented in database yet - return defaults
        return { totalPlayers: 0, rank: 0, percentile: 0, bestScore: 0 };
    },

    // Get all rankings for a student (convenience method)
    async getStudentRankings(studentId) {
        const [branchRank, schoolRank, survivalRank, branchLevelRank, schoolLevelRank] = await Promise.all([
            this.getStudentBranchRank(studentId),
            this.getStudentSchoolRank(studentId),
            this.getStudentSurvivalRank(studentId),
            this.getStudentBranchLevelRank(studentId),
            this.getStudentSchoolLevelRank(studentId)
        ]);

        return {
            branch: branchRank,
            school: schoolRank,
            survival: survivalRank,
            branchLevel: branchLevelRank,
            schoolLevel: schoolLevelRank
        };
    },

    // Get student's LEVEL-based ranking within their branch
    // Returns rank position (e.g., 5 out of 70) based on Level and Lesson
    async getStudentBranchLevelRank(studentId) {
        const { data, error } = await window.supabaseClient
            .rpc('get_student_branch_level_rank', { p_student_id: studentId });

        if (error) {
            console.error('Error fetching branch level rank:', error);
            return { totalInBranch: 0, rankInBranch: 0, currentLevel: 0, currentLesson: 0 };
        }

        const result = data?.[0] || {};
        return {
            totalInBranch: result.total_in_branch || 0,
            rankInBranch: result.rank_in_branch || 0,
            currentLevel: result.current_level || 0,
            currentLesson: result.current_lesson || 0
        };
    },

    // Get student's LEVEL-based school-wide ranking
    // Returns rank position (e.g., 50 out of 618) based on Level and Lesson
    async getStudentSchoolLevelRank(studentId) {
        const { data, error } = await window.supabaseClient
            .rpc('get_student_school_level_rank', { p_student_id: studentId });

        if (error) {
            console.error('Error fetching school level rank:', error);
            return { totalInSchool: 0, rankInSchool: 0, currentLevel: 0, currentLesson: 0 };
        }

        const result = data?.[0] || {};
        return {
            totalInSchool: result.total_in_school || 0,
            rankInSchool: result.rank_in_school || 0,
            currentLevel: result.current_level || 0,
            currentLesson: result.current_lesson || 0
        };
    },

    // ============================================
    // PUZZLE SCORE RANKINGS
    // ============================================

    // Get student's PUZZLE SCORE ranking within their branch
    // Returns rank position based on best puzzle/survival score
    async getStudentBranchPuzzleRank(studentId) {
        try {
            const { data, error } = await window.supabaseClient
                .rpc('get_student_branch_puzzle_rank', { p_student_id: studentId });

            if (error) {
                // Silently handle 406 (function not found) - not a critical error
                if (error.code !== '42883' && error.message?.indexOf('406') === -1) {
                    console.error('Error fetching branch puzzle rank:', error);
                }
                return { totalInBranch: 0, rankInBranch: 0, bestScore: 0 };
            }

            const result = data?.[0] || {};
            return {
                totalInBranch: result.total_in_branch || 0,
                rankInBranch: result.rank_in_branch || 0,
                bestScore: result.best_score || 0
            };
        } catch (err) {
            // Silently fail - function may not exist yet
            return { totalInBranch: 0, rankInBranch: 0, bestScore: 0 };
        }
    },

    // Get student's PUZZLE SCORE school-wide ranking
    // Returns rank position based on best puzzle/survival score
    async getStudentSchoolPuzzleRank(studentId) {
        try {
            const { data, error } = await window.supabaseClient
                .rpc('get_student_school_puzzle_rank', { p_student_id: studentId });

            if (error) {
                // Silently handle 406 (function not found) - not a critical error
                if (error.code !== '42883' && error.message?.indexOf('406') === -1) {
                    console.error('Error fetching school puzzle rank:', error);
                }
                return { totalInSchool: 0, rankInSchool: 0, bestScore: 0 };
            }

            const result = data?.[0] || {};
            return {
                totalInSchool: result.total_in_school || 0,
                rankInSchool: result.rank_in_school || 0,
                bestScore: result.best_score || 0
            };
        } catch (err) {
            // Silently fail - function may not exist yet
            return { totalInSchool: 0, rankInSchool: 0, bestScore: 0 };
        }
    },

    // Get both puzzle rankings at once (convenience method)
    async getStudentPuzzleRankings(studentId) {
        const [branchPuzzle, schoolPuzzle] = await Promise.all([
            this.getStudentBranchPuzzleRank(studentId),
            this.getStudentSchoolPuzzleRank(studentId)
        ]);

        return {
            branchPuzzle,
            schoolPuzzle
        };
    },

    // ============================================
    // ACHIEVEMENTS
    // ============================================

    // Get all achievement definitions
    async getAchievements() {
        const { data, error } = await window.supabaseClient
            .from('achievements')
            .select('*')
            .order('sort_order');

        if (error) {
            console.error('Error fetching achievements:', error);
            return [];
        }

        return data.map(a => ({
            id: a.id,
            code: a.code,
            nameEn: a.name_en,
            nameRu: a.name_ru,
            nameKk: a.name_kk,
            descriptionEn: a.description_en,
            descriptionRu: a.description_ru,
            descriptionKk: a.description_kk,
            category: a.category,
            icon: a.icon,
            color: a.color,
            tier: a.tier,
            thresholdValue: a.threshold_value,
            sortOrder: a.sort_order
        }));
    },

    // Get achievements earned by a student
    // TODO: Implement student_achievements table in database
    async getStudentAchievements(studentId) {
        // Table not implemented in database yet - return empty array
        return [];
    },

    // Award an achievement to a student
    async awardAchievement(studentId, achievementCode, notes = '') {
        // First get the achievement ID
        const { data: achievement, error: fetchError } = await window.supabaseClient
            .from('achievements')
            .select('id')
            .eq('code', achievementCode)
            .single();

        if (fetchError || !achievement) {
            console.error('Achievement not found:', achievementCode);
            return null;
        }

        // Insert the student achievement
        const { data, error } = await window.supabaseClient
            .from('student_achievements')
            .insert([{
                student_id: studentId,
                achievement_id: achievement.id,
                notes: notes
            }])
            .select(`
                *,
                achievement:achievements(*)
            `)
            .single();

        if (error) {
            // Duplicate - already has this achievement
            if (error.code === '23505') {
                console.warn('Student already has achievement:', achievementCode);
                return null;
            }
            console.error('Error awarding achievement:', error);
            throw error;
        }

        return {
            id: data.id,
            studentId: data.student_id,
            achievementId: data.achievement_id,
            earnedAt: data.earned_at,
            achievement: data.achievement ? {
                code: data.achievement.code,
                nameEn: data.achievement.name_en,
                nameRu: data.achievement.name_ru,
                icon: data.achievement.icon,
                tier: data.achievement.tier
            } : null
        };
    },

    // Remove an achievement from a student
    async removeAchievement(studentId, achievementCode) {
        // First get the achievement ID
        const { data: achievement } = await window.supabaseClient
            .from('achievements')
            .select('id')
            .eq('code', achievementCode)
            .single();

        if (!achievement) return true;

        const { error } = await window.supabaseClient
            .from('student_achievements')
            .delete()
            .eq('student_id', studentId)
            .eq('achievement_id', achievement.id);

        if (error) {
            console.error('Error removing achievement:', error);
            throw error;
        }

        return true;
    },

    // ============================================
    // LEADERBOARDS
    // ============================================

    // Get survival mode leaderboard
    async getSurvivalLeaderboard(mode = 'survival_3', limit = 20) {
        const { data, error } = await window.supabaseClient
            .from('student_best_survival')
            .select(`
                student_id,
                best_score,
                achieved_at
            `)
            .eq('mode', mode)
            .order('best_score', { ascending: false })
            .limit(limit);

        if (error) {
            console.error('Error fetching survival leaderboard:', error);
            return [];
        }

        // Fetch student details for each entry
        const studentIds = data.map(d => d.student_id);
        const { data: students } = await window.supabaseClient
            .from('students')
            .select('id, student_code, first_name, last_name, branch:branches(name)')
            .in('id', studentIds);

        const studentMap = new Map(students?.map(s => [s.id, s]) || []);

        return data.map((entry, index) => {
            const student = studentMap.get(entry.student_id);
            return {
                rank: index + 1,
                studentId: entry.student_id,
                studentCode: student?.student_code || null,
                firstName: student?.first_name || '',
                lastName: student?.last_name || '',
                branch: student?.branch?.name || '',
                bestScore: entry.best_score,
                achievedAt: entry.achieved_at
            };
        });
    },

    // Get rating leaderboard
    async getRatingLeaderboard(branchId = null, limit = 20) {
        try {
            // Query student_ratings table directly and get latest rating per student
            // Using RPC or manual distinct logic since we can't use DISTINCT ON via REST API
            const { data: allRatings, error } = await window.supabaseClient
                .from('student_ratings')
                .select('student_id, rating, rating_date')
                .order('rating_date', { ascending: false });

            if (error || !allRatings) {
                return [];
            }

            // Get latest rating per student (manual DISTINCT ON)
            const latestRatings = new Map();
            for (const r of allRatings) {
                if (!latestRatings.has(r.student_id)) {
                    latestRatings.set(r.student_id, r);
                }
            }

            // Sort by rating descending and limit
            const sortedRatings = Array.from(latestRatings.values())
                .sort((a, b) => b.rating - a.rating)
                .slice(0, limit);

            if (sortedRatings.length === 0) {
                return [];
            }

            // Fetch student details
            const studentIds = sortedRatings.map(d => d.student_id);
            let studentsQuery = window.supabaseClient
                .from('students')
                .select('id, student_code, first_name, last_name, branch_id, branch:branches(name)')
                .in('id', studentIds);

            if (branchId) {
                studentsQuery = studentsQuery.eq('branch_id', branchId);
            }

            const { data: students } = await studentsQuery;
            const studentMap = new Map(students?.map(s => [s.id, s]) || []);

            return sortedRatings
                .filter(entry => studentMap.has(entry.student_id))
                .map((entry, index) => {
                    const student = studentMap.get(entry.student_id);
                    const { league, leagueTier } = this._calculateLeague(entry.rating);
                    return {
                        rank: index + 1,
                        studentId: entry.student_id,
                        studentCode: student?.student_code || null,
                        firstName: student?.first_name || '',
                        lastName: student?.last_name || '',
                        branch: student?.branch?.name || '',
                        rating: entry.rating,
                        league: league,
                        leagueTier: leagueTier
                    };
                });
        } catch (e) {
            console.error('Error fetching rating leaderboard:', e);
            return [];
        }
    },

    // Get bot battle leaderboard (most bots defeated)
    async getBotBattleLeaderboard(limit = 20) {
        const { data, error } = await window.supabaseClient
            .from('student_bot_progress')
            .select('*')
            .order('bots_defeated', { ascending: false })
            .order('highest_bot_rating', { ascending: false })
            .limit(limit);

        if (error) {
            console.error('Error fetching bot battle leaderboard:', error);
            return [];
        }

        // Fetch student details
        const studentIds = data.map(d => d.student_id);
        const { data: students } = await window.supabaseClient
            .from('students')
            .select('id, student_code, first_name, last_name, branch:branches(name)')
            .in('id', studentIds);

        const studentMap = new Map(students?.map(s => [s.id, s]) || []);

        return data.map((entry, index) => {
            const student = studentMap.get(entry.student_id);
            return {
                rank: index + 1,
                studentId: entry.student_id,
                studentCode: student?.student_code || null,
                firstName: student?.first_name || '',
                lastName: student?.last_name || '',
                branch: student?.branch?.name || '',
                botsDefeated: entry.bots_defeated,
                highestBotRating: entry.highest_bot_rating,
                defeatedBots: entry.defeated_bots || []
            };
        });
    },

    // ============================================
    // COMPREHENSIVE STUDENT DATA (for profile page)
    // ============================================

    // Get all ranking/achievement data for a student
    async getStudentFullProfile(studentId) {
        const [
            basicInfo,
            currentRating,
            ratingHistory,
            botBattles,
            botProgressRaw,
            survivalScores,
            bestSurvivalRaw,
            rankings,
            achievements
        ] = await Promise.all([
            this.getStudentById(studentId),
            this.getCurrentRating(studentId),
            this.getStudentRatings(studentId),
            this.getStudentBotBattles(studentId),
            this.getStudentBotProgress(studentId),
            this.getStudentSurvivalScores(studentId),
            this.getBestSurvivalScore(studentId, 'puzzle_rush'),
            this.getStudentRankings(studentId),
            this.getStudentAchievements(studentId)
        ]);

        // Transform botProgress to expected format
        const botProgress = {
            count: botProgressRaw.botsDefeated || 0,
            total: window.TOTAL_BOTS || 17,
            defeated: (botProgressRaw.defeatedBots || []).map(name => ({ bot_name: name })),
            highestRating: botProgressRaw.highestBotRating || 0
        };

        // Transform bestSurvival to expected format
        const survival = {
            best: {
                score: bestSurvivalRaw.bestScore || 0,
                achievedAt: bestSurvivalRaw.achievedAt
            },
            scores: survivalScores.slice(0, 10) // Last 10 scores
        };

        return {
            ...basicInfo,
            rating: currentRating,
            ratings: { current: currentRating, history: ratingHistory.slice(0, 10) }, // Nested structure for compatibility
            ratingHistory: ratingHistory.slice(0, 10), // Last 10 ratings (kept for backward compatibility)
            botBattles,
            botProgress,
            survivalScores: survivalScores.slice(0, 10), // Last 10 scores (kept for compatibility)
            survival,
            rankings,
            achievements
        };
    },

    // ============================================
    // ATTENDANCE TRACKING
    // ============================================

    /**
     * Get students with their attendance for a specific branch/schedule/month
     * Returns a structure optimized for calendar rendering
     */
    async getAttendanceCalendarData(branchId, scheduleType, year, month, coachId = null, allowCrossCoach = false) {
        // Calculate date range
        const startDate = `${year}-${String(month).padStart(2, '0')}-01`;
        // Calculate last day of month without timezone conversion
        const lastDay = new Date(year, month, 0).getDate();
        const endDate = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;

        // Build attendance query.
        // Order ascending by updated_at so older rows are processed first and the
        // most-recently-updated row wins the final overwrite in attendanceMap.
        // Without this, a duplicate (student_id, date, schedule_type) group with
        // NULL time_slot collapses to whichever row Postgres' heap scan returns
        // last, which can be the stale row instead of the latest click. (Postgres
        // treats NULLs as distinct in UNIQUE constraints, so dup rows accumulate.)
        //
        // PostgREST caps every response at max_rows=1000. A busy branch+schedule
        // month (Debut tue_thu Nov 2026: 1074 rows) silently lost its NEWEST
        // marks to that cap, so coaches saw fresh check marks vanish on reload.
        // Page through everything; `id` is a tiebreaker so page boundaries are
        // stable when many rows share an updated_at.
        const makeAttendanceQuery = () => {
            let q = window.supabaseClient
                .from('attendance')
                .select('*')
                .eq('branch_id', branchId)
                .gte('attendance_date', startDate)
                .lte('attendance_date', endDate);
            if (scheduleType) {
                q = q.eq('schedule_type', scheduleType);
            }
            return q
                .order('updated_at', { ascending: true, nullsFirst: true })
                .order('id', { ascending: true });
        };
        const attendanceQuery = this._fetchAllPages(makeAttendanceQuery)
            .then(data => ({ data, error: null }), error => ({ data: null, error }));

        // Build students query
        let studentsQuery = window.supabaseClient
            .from('students')
            .select('id, student_code, first_name, last_name, coach_id')
            .eq('branch_id', branchId)
            .eq('status', 'active')
            .order('last_name');

        // Apply coach filter if provided
        if (coachId === 'unassigned') {
            studentsQuery = studentsQuery.is('coach_id', null);
        } else if (coachId && coachId !== 'all') {
            if (allowCrossCoach) {
                // Cross-coach visibility (Halyk Arena only): a coach must see (and
                // be able to add) any active branch student assigned to THIS
                // branch+schedule, even when that student's coach_id belongs to a
                // different coach. We union the coach's own students with the
                // schedule-assigned set. This is a read-only visibility change —
                // no student's coach_id is modified. Every other branch keeps
                // strict per-coach separation via the else branch below.
                let assignedIds = [];
                if (scheduleType) {
                    const { data: assignmentRows } = await window.supabaseClient
                        .from('student_time_slot_assignments')
                        .select('student_id')
                        .eq('branch_id', branchId)
                        .eq('schedule_type', scheduleType);
                    if (assignmentRows) {
                        assignedIds = [...new Set(
                            assignmentRows
                                .map(r => r.student_id)
                                .filter(id => id != null)
                        )];
                    }
                }
                if (assignedIds.length > 0) {
                    studentsQuery = studentsQuery.or(
                        `coach_id.eq.${coachId},id.in.(${assignedIds.join(',')})`
                    );
                } else {
                    // Empty set: never emit an empty in.() — invalid PostgREST syntax.
                    studentsQuery = studentsQuery.eq('coach_id', coachId);
                }
            } else {
                // Strict per-coach separation (default, all non-Halyk branches).
                studentsQuery = studentsQuery.eq('coach_id', coachId);
            }
        }

        // Migration 113: students with marks in this branch+schedule+month who
        // have since left the branch (the queries above only see the current
        // branch). Same-branch coach changes already show under the current coach.
        const historyQuery = scheduleType && coachId !== 'unassigned'
            ? this._getAttendanceHistoryStudents(branchId, scheduleType, startDate, coachId)
            : Promise.resolve([]);

        // Run the queries in parallel for faster loading
        const [studentsResult, attendanceResult, historyStudents] = await Promise.all([
            studentsQuery,
            attendanceQuery,
            historyQuery
        ]);

        const { data: students, error: studentsError } = studentsResult;
        const { data: attendanceRecords, error: attendanceError } = attendanceResult;

        if (studentsError) {
            console.error('Error fetching students:', studentsError);
            return { students: [], attendance: {}, carried: {} };
        }

        // PRD_ATTENDANCE_CARRYOVER.md: display-only marks from the table a
        // current student moved out of. Never written back.
        const carried = scheduleType
            ? await this._getCarriedMarks(branchId, scheduleType, year, month,
                new Date(Date.UTC(year, month - 3, 1)).toISOString().slice(0, 10), students.map(s => s.id))
            : {};

        // Build attendance map: { studentId: { 'YYYY-MM-DD': { status, timeSlot } } }
        const attendanceMap = {};
        if (!attendanceError && attendanceRecords) {
            attendanceRecords.forEach(record => {
                if (!attendanceMap[record.student_id]) {
                    attendanceMap[record.student_id] = {};
                }
                const key = record.time_slot
                    ? `${record.attendance_date}_${record.time_slot}`
                    : record.attendance_date;
                attendanceMap[record.student_id][key] = {
                    id: record.id,
                    status: record.status,
                    timeSlot: record.time_slot,
                    notes: record.notes
                };
            });
        } else if (attendanceError) {
            console.error('Error fetching attendance records:', attendanceError);
        }

        const currentIds = new Set(students.map(s => s.id));
        return {
            students: [
                ...students.map(s => ({
                    id: s.id,
                    studentCode: s.student_code || null,
                    firstName: s.first_name,
                    lastName: s.last_name
                })),
                ...historyStudents.filter(s => !currentIds.has(s.id)).map(s => ({
                    id: s.id,
                    studentCode: s.student_code || null,
                    firstName: s.first_name,
                    lastName: s.last_name,
                    historical: true
                }))
            ],
            attendance: attendanceMap,
            carried
        };
    },

    /**
     * Read-only input for AttendanceCarryover.computeCarriedMarks: every mark
     * of `studentIds` dated >= startDate (3-month lookback) in any branch/schedule,
     * plus their slot assignment rows and active exclusions. Fail-open: any error
     * returns {} so the table behaves exactly as without carry-over.
     */
    async _getCarriedMarks(branchId, scheduleType, year, month, startDate, studentIds) {
        try {
            const carryover = window.AttendanceCarryover;
            if (!carryover || studentIds.length === 0) return {};
            const marks = [];
            const slotAsg = [], slotExc = [];
            for (let i = 0; i < studentIds.length; i += 100) {
                const ids = studentIds.slice(i, i + 100);
                const [attendanceRows, hiddenRows, exclusionRows] = await Promise.all([
                    this._fetchAllPages(() => window.supabaseClient
                        .from('attendance')
                        .select('student_id, branch_id, schedule_type, attendance_date, status, time_slot')
                        .in('student_id', ids)
                        .gte('attendance_date', startDate)
                        .order('updated_at', { ascending: true, nullsFirst: true })
                        .order('id', { ascending: true })),
                    this._fetchAllPages(() => window.supabaseClient
                        .from('student_time_slot_assignments')
                        .select('student_id, branch_id, schedule_type, effective_from, hidden, time_slot_index, logical_slot_id')
                        .in('student_id', ids)
                        .order('id', { ascending: true })),
                    this._fetchAllPages(() => window.supabaseClient
                        .from('student_slot_exclusions')
                        .select('student_id, branch_id, schedule_type, effective_from, time_slot_index, logical_slot_id')
                        .in('student_id', ids)
                        .eq('active', true)
                        .order('id', { ascending: true }))
                ]);
                marks.push(...attendanceRows);
                slotAsg.push(...hiddenRows); slotExc.push(...exclusionRows);
            }
            return carryover.computeCarriedMarks({
                branchId, scheduleType, year, month,
                students: studentIds.map(id => ({ id })), marks,
                slots: { assignments: slotAsg, exclusions: slotExc }
            });
        } catch (e) {
            console.warn('Attendance carry-over unavailable:', e);
            return {};
        }
    },

    /**
     * Migration 113: students with marks in this branch+schedule in the month
     * of `monthStart` whose CURRENT branch differs. Coach view keeps only those
     * whose coach as of that month was `coachId`; 'all' (null) keeps everyone.
     * Fail-open: any error (RPC not deployed yet) returns [] = today's list.
     */
    async _getAttendanceHistoryStudents(branchId, scheduleType, monthStart, coachId) {
        try {
            const { data, error } = await window.supabaseClient.rpc('get_attendance_history_students', {
                p_branch_id: branchId,
                p_schedule_type: scheduleType,
                p_month: monthStart
            });
            if (error || !Array.isArray(data)) return [];
            const ids = data
                .filter(r => !coachId || coachId === 'all' || r.coach_id_at_month === coachId)
                .map(r => r.student_id);
            if (ids.length === 0) return [];
            const { data: rows, error: studentsError } = await window.supabaseClient
                .from('students')
                .select('id, student_code, first_name, last_name')
                .in('id', ids)
                .order('last_name');
            return studentsError || !rows ? [] : rows;
        } catch (e) {
            return [];
        }
    },

    /**
     * Upsert a single attendance record
     * Uses ON CONFLICT to update if exists, insert if new
     */
    async upsertAttendance(attendanceData) {
        const { studentId, branchId, attendanceDate, scheduleType, timeSlot, timeSlotId, status, notes } = attendanceData;

        const row = {
            student_id: studentId,
            branch_id: branchId,
            attendance_date: attendanceDate,
            schedule_type: scheduleType,
            time_slot: timeSlot || null,
            status: status,
            notes: notes || null,
            updated_at: new Date().toISOString()
        };
        // Only set time_slot_id when known, so a null never overwrites an
        // existing value on conflict.
        if (timeSlotId) row.time_slot_id = timeSlotId;

        const { data, error } = await window.supabaseClient
            .from('attendance')
            .upsert([row], {
                onConflict: 'student_id,attendance_date,schedule_type,time_slot'
            })
            .select()
            .single();

        if (error) {
            console.error('Error upserting attendance:', error);
            throw error;
        }

        return {
            id: data.id,
            studentId: data.student_id,
            branchId: data.branch_id,
            attendanceDate: data.attendance_date,
            scheduleType: data.schedule_type,
            timeSlot: data.time_slot,
            status: data.status,
            notes: data.notes
        };
    },

    /**
     * Bulk upsert attendance records (for Excel import)
     * @param {Array} records - Array of attendance records
     * @returns {Object} { inserted: number, updated: number, errors: Array }
     */
    async bulkUpsertAttendance(records) {
        if (!records || records.length === 0) {
            return { inserted: 0, updated: 0, errors: [] };
        }

        const insertData = records.map(r => ({
            student_id: r.studentId,
            branch_id: r.branchId,
            attendance_date: r.attendanceDate,
            schedule_type: r.scheduleType,
            time_slot: r.timeSlot || null,
            status: r.status || 'present',
            notes: r.notes || null,
            updated_at: new Date().toISOString()
        }));

        const { data, error } = await window.supabaseClient
            .from('attendance')
            .upsert(insertData, {
                onConflict: 'student_id,attendance_date,schedule_type,time_slot'
            })
            .select();

        if (error) {
            console.error('Error bulk upserting attendance:', error);
            return { inserted: 0, updated: 0, errors: [error.message] };
        }

        return {
            inserted: data.length,
            updated: 0, // Supabase doesn't distinguish, but all were processed
            errors: []
        };
    },

    /**
     * Delete an attendance record
     */
    async deleteAttendance(attendanceId) {
        const { data, error } = await window.supabaseClient
            .from('attendance')
            .delete()
            .eq('id', attendanceId)
            .select();  // Request deleted rows to verify deletion

        if (error) {
            console.error('Error deleting attendance:', error);
            throw error;
        }

        // Record already gone (e.g. double-click) — not an error
        if (!data || data.length === 0) {
            console.warn('Attendance record already deleted or not found:', attendanceId);
            return true;
        }

        console.log('Successfully deleted attendance record:', attendanceId);
        return true;
    },

    // Delete attendance by composite key (fallback when ID is not available)
    async deleteAttendanceByKey(studentId, attendanceDate, scheduleType, timeSlot) {
        let query = window.supabaseClient
            .from('attendance')
            .delete()
            .eq('student_id', studentId)
            .eq('attendance_date', attendanceDate)
            .eq('schedule_type', scheduleType);

        // Handle time_slot: can be null or a specific value
        if (timeSlot) {
            query = query.eq('time_slot', timeSlot);
        } else {
            query = query.is('time_slot', null);
        }

        // Add .select() to verify deletion
        query = query.select();

        const { data, error } = await query;

        if (error) {
            console.error('Error deleting attendance by key:', error);
            throw error;
        }

        // Record already gone (e.g. double-click) — not an error
        if (!data || data.length === 0) {
            console.warn('Attendance record already deleted or not found:', { studentId, attendanceDate, scheduleType, timeSlot });
            return true;
        }

        console.log('Successfully deleted attendance record by key');
        return true;
    },

    // ============================================
    // STUDENT NAME ALIASES (for Excel import matching)
    // ============================================

    /**
     * Get all student name aliases
     * Used for matching Russian names from Excel to students
     */
    async getStudentNameAliases() {
        const { data, error } = await window.supabaseClient
            .from('student_name_aliases')
            .select(`
                *,
                student:students(id, student_code, first_name, last_name)
            `)
            .order('alias_name');

        if (error) {
            console.error('Error fetching name aliases:', error);
            return [];
        }

        return data.map(alias => ({
            id: alias.id,
            studentId: alias.student_id,
            aliasName: alias.alias_name,
            studentFirstName: alias.student?.first_name || '',
            studentLastName: alias.student?.last_name || '',
            createdAt: alias.created_at
        }));
    },

    /**
     * Add a new student name alias
     * Used to save successful name matches for future imports
     */
    async addStudentNameAlias(studentId, aliasName) {
        // Check if alias already exists
        const { data: existing } = await window.supabaseClient
            .from('student_name_aliases')
            .select('id')
            .eq('alias_name', aliasName)
            .single();

        if (existing) {
            // Update existing alias to point to new student
            const { data, error } = await window.supabaseClient
                .from('student_name_aliases')
                .update({ student_id: studentId })
                .eq('alias_name', aliasName)
                .select()
                .single();

            if (error) {
                console.error('Error updating name alias:', error);
                throw error;
            }

            return { id: data.id, studentId: data.student_id, aliasName: data.alias_name };
        }

        // Insert new alias
        const { data, error } = await window.supabaseClient
            .from('student_name_aliases')
            .insert([{
                student_id: studentId,
                alias_name: aliasName
            }])
            .select()
            .single();

        if (error) {
            console.error('Error adding name alias:', error);
            throw error;
        }

        return {
            id: data.id,
            studentId: data.student_id,
            aliasName: data.alias_name
        };
    },

    /**
     * Delete a student name alias
     */
    async deleteStudentNameAlias(aliasId) {
        const { error } = await window.supabaseClient
            .from('student_name_aliases')
            .delete()
            .eq('id', aliasId);

        if (error) {
            console.error('Error deleting name alias:', error);
            throw error;
        }

        return true;
    },

    /**
     * Find student by alias name (for Excel import)
     */
    async findStudentByAlias(aliasName) {
        const { data, error } = await window.supabaseClient
            .from('student_name_aliases')
            .select(`
                student_id,
                student:students(id, student_code, first_name, last_name, branch_id)
            `)
            .eq('alias_name', aliasName)
            .single();

        if (error || !data) {
            return null;
        }

        return {
            studentId: data.student_id,
            firstName: data.student?.first_name || '',
            lastName: data.student?.last_name || '',
            branchId: data.student?.branch_id
        };
    },

    // ============================================
    // ATTENDANCE STATISTICS
    // ============================================

    /**
     * Get attendance rates for students in a branch
     * Uses the student_attendance_rates view
     */
    async getStudentAttendanceRates(branchId, scheduleType = null) {
        try {
            let query = window.supabaseClient
                .from('student_attendance_rates')
                .select('*')
                .eq('branch_id', branchId);

            if (scheduleType) {
                query = query.eq('schedule_type', scheduleType);
            }

            const { data, error } = await query.order('attendance_rate', { ascending: true });

            if (error) {
                // View might not exist - return empty silently
                return [];
            }

            return data.map(r => ({
                studentId: r.student_id,
                firstName: r.first_name,
                lastName: r.last_name,
                branchId: r.branch_id,
                scheduleType: r.schedule_type,
                totalSessions: r.total_sessions,
                presentCount: r.present_count,
                attendanceRate: r.attendance_rate
            }));
        } catch (e) {
            // View might not exist - return empty silently
            return [];
        }
    },

    /**
     * Get branch attendance summary
     * @param {string} branchId - Branch UUID
     * @param {number} year - Year (e.g., 2025)
     * @param {number} month - Month (1-12)
     */
    async getBranchAttendanceSummary(branchId, year, month) {
        // Calculate start and end dates from year and month
        const startDate = `${year}-${String(month).padStart(2, '0')}-01`;
        const endDate = new Date(year, month, 0).toISOString().split('T')[0]; // Last day of month

        const { data, error } = await window.supabaseClient
            .rpc('get_branch_attendance_summary', {
                p_branch_id: branchId,
                p_start_date: startDate,
                p_end_date: endDate
            });

        if (error) {
            console.error('Error fetching branch attendance summary:', error);
            return null;
        }

        // The function returns a single row, not an array
        if (data && data.length > 0) {
            const r = data[0];
            return {
                totalStudents: r.total_students || 0,
                totalSessions: r.total_sessions || 0,
                avgAttendanceRate: r.avg_attendance_rate || 0,
                studentsBelow70: r.students_below_70 || 0
            };
        }

        return {
            totalStudents: 0,
            totalSessions: 0,
            avgAttendanceRate: 0,
            studentsBelow70: 0
        };
    },

    /**
     * Get low attendance alerts (students below threshold)
     * @param {string} branchId - Branch UUID
     * @param {number} threshold - Attendance rate threshold (default 70%)
     */
    async getLowAttendanceAlerts(branchId, threshold = 70) {
        const rates = await this.getStudentAttendanceRates(branchId);

        return rates
            .filter(r => r.totalSessions >= 3 && r.attendanceRate < threshold)
            .sort((a, b) => a.attendanceRate - b.attendanceRate);
    },

    // ============================================
    // STUDENT TIME SLOT ASSIGNMENTS
    // ============================================

    /**
     * Get time slot assignments for students in a branch/schedule, resolved to
     * the version effective on/before the displayed month. Mirrors the
     * effective-dating pattern from migration 049 (time_slots) — see
     * migrations 051 (per-schedule versioning) and 061 (per-slot versioning
     * + multi-slot membership) plus COACH_MULTI_GROUP_PRD.md.
     *
     * @param {string} branchId - Branch UUID
     * @param {string} scheduleType - 'mon_wed', 'tue_thu', or 'sat_sun'
     * @param {number} [year] - Displayed calendar year (e.g. 2026)
     * @param {number} [month] - Displayed calendar month, 0-indexed (e.g. 4 for May)
     * @returns {{assignments: Array<{studentId: string, timeSlotIndex: number}>, hiddenStudentIds: string[]}}
     *   `assignments`: one row per visible (student, slot) pair, carrying the
     *   slot index from the latest version with effective_from <= month-end
     *   (a hide dated after day 1 falls back to the version before it).
     *   A student in multiple slots returns multiple rows; the caller
     *   (admin-v2.js loadAttendanceData) groups by studentId into
     *   student.timeSlotIndexes.
     *
     *   `hiddenStudentIds`: student IDs that have rows in this branch+schedule
     *   but contribute zero entries to `assignments` after dedupe. Covers both
     *   the legacy schedule-wide -1 hide and the new per-slot hidden=TRUE
     *   path (migration 061). admin-v2.js must filter
     *   `attendanceCalendarData` by this list so Halyk auto-seed cannot
     *   resurrect an intentionally-hidden student. See
     *   PRD_ATTENDANCE_DELETE_FIX.md for the regression that motivated the
     *   shape change.
     */
    async getTimeSlotAssignments(branchId, scheduleType, year, month) {
        try {
            if (typeof year !== 'number' || typeof month !== 'number') {
                const d = new Date();
                year = d.getFullYear();
                month = d.getMonth();
            }
            const mm = String(month + 1).padStart(2, '0');
            const monthStart = `${year}-${mm}-01`;
            const monthEnd = `${year}-${mm}-${String(new Date(year, month + 1, 0).getDate()).padStart(2, '0')}`;
            // A hide dated after day 1 (a move in the middle of the month)
            // does not hide this month: the student still had the slot for
            // part of it, so the previous version in the chain decides.
            // Hides dated on/before day 1 hide the whole month.
            const hidesWholeMonth = d => d.effective_from <= monthStart;

            // Paged: versioned rows accumulate per branch+schedule and would
            // otherwise be truncated at PostgREST's 1000-row cap.
            let data, error = null;
            try {
                data = await this._fetchAllPages(() => window.supabaseClient
                    .from('student_time_slot_assignments')
                    .select('student_id, time_slot_index, effective_from, hidden, logical_slot_id')
                    .eq('branch_id', branchId)
                    .eq('schedule_type', scheduleType)
                    .lte('effective_from', monthEnd)
                    .order('student_id')
                    .order('effective_from', { ascending: false })
                    .order('updated_at', { ascending: false })
                    .order('id', { ascending: true }));
            } catch (e) {
                error = e;
            }

            if (error) {
                // Table might not exist yet - return empty silently
                console.log('Time slot assignments table not available:', error.message);
                return { assignments: [], hiddenStudentIds: [] };
            }

            // Pre-migration-061 "hide entirely from this schedule" markers
            // (time_slot_index = -1) predate per-slot hides and carry no slot
            // identity. Honour their original semantic: if the student's
            // latest row across every slot is one of those -1 rows, the
            // student is schedule-wide hidden for this month.
            const scheduleWideHidden = new Set();
            const latestSeenForStudent = new Set();
            // Slots shown only because a mid-month hide was skipped. The
            // caller keeps them only when the student has marks this month,
            // so a moved student does not linger as an empty row.
            const midMonthWide = new Set();
            const midMonthKeys = new Set();
            for (const d of data) {
                if (latestSeenForStudent.has(d.student_id)) continue;
                if (d.time_slot_index === -1 && !hidesWholeMonth(d)) {
                    midMonthWide.add(d.student_id);
                    continue;
                }
                latestSeenForStudent.add(d.student_id);
                if (d.time_slot_index === -1) {
                    scheduleWideHidden.add(d.student_id);
                }
            }

            // Dedupe by (student_id, logical_slot_id) — keep the latest version
            // per (student, logical slot) pair via effective_from DESC. Migration
            // 077: shadow by the STABLE logical_slot_id so a stale duplicate at a
            // different positional index (tombstone skew) can't keep a student
            // visible after their real slot's latest row is a hide. Legacy rows
            // with no logical id fall back to the positional index. Skip hidden
            // rows and the legacy -1 sentinel rows; the latter were already
            // accounted for by the schedule-wide hide pass.
            const seen = new Set();
            let resolved = [];
            for (const d of data) {
                if (d.time_slot_index < 0) continue;
                const slotKey = d.logical_slot_id || `idx:${d.time_slot_index}`;
                const key = `${d.student_id}|${slotKey}`;
                if (seen.has(key)) continue;
                if (d.hidden === true && !hidesWholeMonth(d)) {
                    midMonthKeys.add(key);
                    continue;
                }
                seen.add(key);
                if (d.hidden === true) continue;
                if (scheduleWideHidden.has(d.student_id)) continue;
                resolved.push({
                    studentId: d.student_id,
                    timeSlotIndex: d.time_slot_index,
                    // Migration 076: stable slot identity. The caller prefers
                    // this over timeSlotIndex to stay renumber-safe; NULL for
                    // legacy rows falls back to the positional index.
                    logicalSlotId: d.logical_slot_id || null,
                    midMonthOnly: midMonthWide.has(d.student_id) || midMonthKeys.has(key)
                });
            }

            // Migration 086: HARD exclusion filter — the FINAL step after all
            // dedupe/shadow logic. An active student_slot_exclusions row means
            // the student can NEVER render in that slot, regardless of what
            // stale/garbage assignment rows exist. A resolved slot is dropped
            // if EITHER its stable logical_slot_id OR its physical index matches
            // an active exclusion for that student. Fail open: if the table is
            // absent (not yet migrated) the query errors and we skip filtering,
            // so the frontend can deploy before the migration is applied.
            resolved = await this._applySlotExclusions(resolved, branchId, scheduleType, monthEnd);

            // Recompute the set of students that still contribute a visible slot
            // AFTER exclusions, so hiddenStudentIds below stays correct.
            const contributingStudents = new Set();
            for (const r of resolved) {
                contributingStudents.add(r.studentId);
            }

            // hiddenStudentIds: every student that has at least one row in
            // this branch+schedule but no visible slot in `resolved`. Covers
            // (a) legacy schedule-wide -1 latest-row students and (b)
            // per-slot hidden=TRUE students whose last visible slot was
            // drained. Students with at least one visible slot are excluded.
            // Genuinely-new students (no rows at all) never appear here, so
            // Halyk auto-seed still works for them.
            const studentsWithRows = new Set();
            for (const d of data) {
                studentsWithRows.add(d.student_id);
            }
            const hiddenStudentIds = [];
            for (const id of studentsWithRows) {
                if (!contributingStudents.has(id)) {
                    hiddenStudentIds.push(id);
                }
            }

            return { assignments: resolved, hiddenStudentIds };
        } catch (e) {
            // Table might not exist - return empty silently
            return { assignments: [], hiddenStudentIds: [] };
        }
    },

    /**
     * Lesson schedule for the student profile card, CURRENT month.
     * Read-only. Never throws — any error returns [] so the profile still renders.
     * @param {string} studentId
     * @param {string} [coachId] - student's coach (skips a lookup when known)
     * @returns {Promise<Array<{scheduleType, startTime, endTime, logicalSlotId}>>}
     */
    async getStudentSchedule(studentId, coachId) {
        try {
            const d = new Date();
            const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
            const monthEnd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;

            const [assignRes, studentRes] = await Promise.all([
                window.supabaseClient
                    .from('student_time_slot_assignments')
                    .select('student_id, branch_id, schedule_type, time_slot_index, effective_from, hidden, logical_slot_id')
                    .eq('student_id', studentId)
                    .lte('effective_from', monthEnd)
                    .order('effective_from', { ascending: false })
                    .order('updated_at', { ascending: false }),
                coachId !== undefined
                    ? Promise.resolve({ data: { coach_id: coachId } })
                    : window.supabaseClient.from('students').select('coach_id').eq('id', studentId).single()
            ]);
            if (assignRes.error || !assignRes.data) return [];

            const slots = resolveStudentScheduleSlots(assignRes.data);
            if (slots.length === 0) return [];

            const groups = [...new Set(slots.map(s => `${s.branchId}|${s.scheduleType}`))];
            const branchIds = [...new Set(slots.map(s => s.branchId))];
            const [timeSlotsRes, ...perGroup] = await Promise.all([
                window.supabaseClient
                    .from('time_slots')
                    .select('branch_id, coach_id, schedule_type, slot_index, start_time, end_time, effective_from, deleted_at, logical_slot_id')
                    .in('branch_id', branchIds)
                    .lte('effective_from', monthEnd)
                    .order('effective_from', { ascending: false }),
                ...groups.map(g => {
                    const [branchId, scheduleType] = g.split('|');
                    return this._applySlotExclusions(
                        slots.filter(s => s.branchId === branchId && s.scheduleType === scheduleType),
                        branchId, scheduleType, monthEnd);
                })
            ]);
            if (timeSlotsRes.error || !timeSlotsRes.data) return [];

            return mapStudentScheduleTimes(perGroup.flat(), timeSlotsRes.data, studentRes?.data?.coach_id || null);
        } catch (e) {
            return [];
        }
    },

    /**
     * Admin students table «Рейтинг» column: latest rating per student from the
     * student_current_ratings view. Paged (PostgREST caps at 1000 rows). Never
     * throws — on error returns what was collected so far.
     * @returns {Promise<Map<string, {rating, ratingDate, leagueTier}>>}
     */
    async getStudentTableRatings() {
        const PAGE = 1000;
        const HARD_CEILING = 50;
        const out = new Map();
        try {
            for (let page = 0; page < HARD_CEILING; page++) {
                const from = page * PAGE;
                const { data, error } = await window.supabaseClient
                    .from('student_current_ratings')
                    .select('student_id, rating, rating_date, league_tier')
                    .order('student_id', { ascending: true })
                    .range(from, from + PAGE - 1);
                if (error) {
                    console.warn('getStudentTableRatings:', error);
                    break;
                }
                if (!data || data.length === 0) break;
                for (const r of data) {
                    if (r.rating == null || r.rating <= 0) continue;
                    out.set(r.student_id, { rating: r.rating, ratingDate: r.rating_date, leagueTier: r.league_tier });
                }
                if (data.length < PAGE) break;
            }
        } catch (e) {
            console.warn('getStudentTableRatings:', e);
        }
        return out;
    },

    // Fetch every page of a query built by makeQuery(); throws on error.
    async _fetchAllPages(makeQuery) {
        const PAGE = 1000;
        const HARD_CEILING = 50;
        const rows = [];
        for (let page = 0; page < HARD_CEILING; page++) {
            const from = page * PAGE;
            const { data, error } = await makeQuery().range(from, from + PAGE - 1);
            if (error) throw error;
            if (!data || data.length === 0) break;
            rows.push(...data);
            if (data.length < PAGE) break;
        }
        return rows;
    },

    /**
     * Admin students table «Расписание» column: bulk getStudentSchedule for the
     * CURRENT month. Never throws — assignment/time_slots errors return an empty
     * Map; an exclusions error fails open (no exclusions).
     * @param {Array<{id, coachId}>} students
     * @returns {Promise<Map<string, Array<{scheduleType, startTime, endTime, logicalSlotId}>>>}
     */
    async getAllStudentSchedules(students) {
        const out = new Map();
        try {
            const d = new Date();
            const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
            const monthEnd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;

            const [assignRows, timeSlotRows, exclusionRows] = await Promise.all([
                this._fetchAllPages(() => window.supabaseClient
                    .from('student_time_slot_assignments')
                    .select('id, student_id, branch_id, schedule_type, time_slot_index, effective_from, hidden, logical_slot_id, updated_at')
                    .lte('effective_from', monthEnd)
                    .order('effective_from', { ascending: false })
                    .order('updated_at', { ascending: false })
                    .order('id', { ascending: true })),
                this._fetchAllPages(() => window.supabaseClient
                    .from('time_slots')
                    .select('branch_id, coach_id, schedule_type, slot_index, start_time, end_time, effective_from, deleted_at, logical_slot_id')
                    .lte('effective_from', monthEnd)
                    .order('effective_from', { ascending: false })
                    .order('id', { ascending: true })),
                this._fetchAllPages(() => window.supabaseClient
                    .from('student_slot_exclusions')
                    .select('*')
                    .eq('active', true)
                    .order('id', { ascending: true }))
                    .catch(() => [])
            ]);

            const rowsByStudent = new Map();
            for (const r of assignRows) {
                if (!rowsByStudent.has(r.student_id)) rowsByStudent.set(r.student_id, []);
                rowsByStudent.get(r.student_id).push(r);
            }
            for (const s of students || []) {
                const rows = rowsByStudent.get(s.id);
                if (!rows) continue;
                const slots = filterExcludedSlots(resolveStudentScheduleSlots(rows), exclusionRows, monthEnd);
                const times = mapStudentScheduleTimes(slots, timeSlotRows, s.coachId || null);
                if (times.length) out.set(s.id, times);
            }
            return out;
        } catch (e) {
            console.warn('getAllStudentSchedules:', e);
            return new Map();
        }
    },

    /**
     * Migration 086: drop any resolved slot that matches an ACTIVE exclusion
     * for the student, by logical_slot_id OR physical index. Fail-open: if the
     * student_slot_exclusions table is absent or the query errors, return the
     * input unchanged so the read path keeps working pre-migration.
     * Migration 113: exclusions dated after `monthEnd` do not apply to that
     * month. select('*') so a missing effective_from column (pre-113) reads
     * as a legacy all-months exclusion instead of an error.
     * @param {Array} resolved - [{ studentId, timeSlotIndex, logicalSlotId }]
     * @param {string} [monthEnd] - 'YYYY-MM-DD' last day of the rendered month
     * @returns {Promise<Array>} filtered resolved list
     */
    async _applySlotExclusions(resolved, branchId, scheduleType, monthEnd = null) {
        try {
            const { data, error } = await window.supabaseClient
                .from('student_slot_exclusions')
                .select('*')
                .eq('branch_id', branchId)
                .eq('schedule_type', scheduleType)
                .eq('active', true);

            if (error || !data) return resolved; // fail open (table missing etc.)

            // Physical indexes are only unique per coach, not per branch+schedule
            // (Gagarin: coach A sat_sun idx 1 and coach B sat_sun idx 1 are
            // different slots). So when BOTH the row and the exclusion carry a
            // logical id, compare logical ids only — an index match there is a
            // cross-coach collision, not the same slot. The index fallback is
            // kept for legacy rows/exclusions with no logical id.
            const excludedByLogical = new Set();
            const excludedByIndex = new Set();          // any exclusion, by index
            const excludedByIndexLegacy = new Set();    // exclusions with no logical id
            for (const e of data) {
                if (!exclusionAppliesToMonth(e, monthEnd)) continue;
                const idxKey = `${e.student_id}|idx:${e.time_slot_index}`;
                if (e.logical_slot_id) {
                    excludedByLogical.add(`${e.student_id}|${e.logical_slot_id}`);
                } else {
                    excludedByIndexLegacy.add(idxKey);
                }
                excludedByIndex.add(idxKey);
            }

            return resolved.filter(r => {
                const idxKey = `${r.studentId}|idx:${r.timeSlotIndex}`;
                if (r.logicalSlotId) {
                    if (excludedByLogical.has(`${r.studentId}|${r.logicalSlotId}`)) return false;
                    if (excludedByIndexLegacy.has(idxKey)) return false;
                    return true;
                }
                if (excludedByIndex.has(idxKey)) {
                    return false;
                }
                return true;
            });
        } catch (e) {
            return resolved; // fail open
        }
    },

    /**
     * Migration 086: record a HARD exclusion so a deleted student can never
     * resurrect in a slot. Upserts one row per (student, branch, schedule,
     * physical slot), carrying the logical id when known. Fail-open: swallow
     * the error if the table is absent so delete still succeeds pre-migration.
     * Migration 113: `effectiveFrom` (first day of the displayed month) scopes
     * the exclusion to that month onward; on re-delete the DB keeps the
     * earlier date. Pre-113 (no column) the write retries without it.
     */
    async addStudentSlotExclusion(studentId, branchId, scheduleType, timeSlotIndex, logicalSlotId = null, effectiveFrom = null) {
        try {
            const row = {
                student_id: studentId,
                branch_id: branchId,
                schedule_type: scheduleType,
                time_slot_index: timeSlotIndex,
                active: true
            };
            if (logicalSlotId) row.logical_slot_id = logicalSlotId;
            if (effectiveFrom) row.effective_from = effectiveFrom;
            const upsert = () => window.supabaseClient
                .from('student_slot_exclusions')
                .upsert([row], {
                    onConflict: 'student_id,branch_id,schedule_type,time_slot_index'
                });
            let { error } = await upsert();
            if (error && row.effective_from) {
                delete row.effective_from;
                ({ error } = await upsert());
            }
            if (error) {
                console.log('student_slot_exclusions not available (skipping exclusion write):', error.message);
                return false;
            }
            return true;
        } catch (e) {
            return false; // fail open
        }
    },

    /**
     * Migration 086: clear the exclusion for a slot when a student is
     * explicitly re-added. Deactivates by logical id when known (renumber
     * safe), else by physical index. Fail-open when the table is absent.
     */
    async deactivateStudentSlotExclusion(studentId, branchId, scheduleType, timeSlotIndex, logicalSlotId = null) {
        try {
            let query = window.supabaseClient
                .from('student_slot_exclusions')
                .update({ active: false })
                .eq('student_id', studentId)
                .eq('branch_id', branchId)
                .eq('schedule_type', scheduleType);
            query = logicalSlotId
                ? query.eq('logical_slot_id', logicalSlotId)
                : query.eq('time_slot_index', timeSlotIndex);
            const { error } = await query;
            if (error) {
                console.log('student_slot_exclusions not available (skipping exclusion clear):', error.message);
                return false;
            }
            return true;
        } catch (e) {
            return false; // fail open
        }
    },

    /**
     * Update or create a time slot assignment for a student
     * @param {string} studentId - Student UUID
     * @param {string} branchId - Branch UUID
     * @param {string} scheduleType - 'mon_wed', 'tue_thu', or 'sat_sun'
     * @param {number} timeSlotIndex - The time slot index (0-based)
     * @returns {Object} The upserted assignment
     */
    async upsertTimeSlotAssignment(studentId, branchId, scheduleType, timeSlotIndex, logicalSlotId = null) {
        // Effective-dating: writes from non-hide paths (drag-drop, initial seeding)
        // target the 1970-01-01 baseline row so they apply across all months
        // historically — same semantic as before migration 051. Multi-slot
        // membership (migration 061) means each (student, branch, schedule,
        // slot) row is independent — adding a student to a new slot leaves
        // their existing slot assignments untouched. Hiding is the only
        // path that scopes a change to a specific month onward; see
        // deleteStudentFromCalendar in admin-v2.js.
        // Migration 085: never mint a legacy NULL-logical row. If the caller
        // could not resolve the stable logical_slot_id (cache miss), re-fetch it
        // from the time_slots chain now, before the insert. The DB also carries
        // a BEFORE INSERT trigger that backfills this, but resolving here keeps
        // the returned object and the hide-cleanup scoping below correct.
        if (!logicalSlotId) {
            logicalSlotId = await this._resolveLogicalSlotId(studentId, branchId, scheduleType, timeSlotIndex);
        }
        // Migration 076: carry the stable logical_slot_id when the caller can
        // resolve it. Only include the column when provided so a cache-miss
        // (null) never overwrites an existing backfilled value on conflict.
        const row = {
            student_id: studentId,
            branch_id: branchId,
            schedule_type: scheduleType,
            time_slot_index: timeSlotIndex,
            effective_from: '1970-01-01',
            hidden: false,
            updated_at: new Date().toISOString()
        };
        if (logicalSlotId) row.logical_slot_id = logicalSlotId;
        const { data, error } = await window.supabaseClient
            .from('student_time_slot_assignments')
            .upsert([row], {
                onConflict: 'student_id,branch_id,schedule_type,time_slot_index,effective_from'
            })
            .select()
            .single();

        if (error) {
            console.error('Error upserting time slot assignment:', error);
            throw error;
        }

        // Clear any future per-slot hide rows for THIS slot (migration 061
        // hidden=TRUE rows). Migration 077: scope by the stable logical_slot_id
        // when known, so re-adding to one slot only un-hides that SAME logical
        // slot — never a sibling/repair hide row that happens to share the
        // numeric index under tombstone skew. Legacy rows (no logical id) fall
        // back to the positional time_slot_index.
        let clearSlotHidesQuery = window.supabaseClient
            .from('student_time_slot_assignments')
            .delete()
            .eq('student_id', studentId)
            .eq('branch_id', branchId)
            .eq('schedule_type', scheduleType)
            .eq('hidden', true)
            .gt('effective_from', '1970-01-01');
        clearSlotHidesQuery = logicalSlotId
            ? clearSlotHidesQuery.eq('logical_slot_id', logicalSlotId)
            : clearSlotHidesQuery.eq('time_slot_index', timeSlotIndex);
        const { error: clearSlotHidesError } = await clearSlotHidesQuery;

        if (clearSlotHidesError) {
            console.error('Error clearing future per-slot hide rows after upsert:', clearSlotHidesError);
            throw clearSlotHidesError;
        }

        // Clear any legacy schedule-wide hide markers (pre-migration-061
        // rows with time_slot_index = -1 from the old single-slot hide
        // path). Explicitly adding a student to a slot contradicts the
        // "hidden from the entire schedule" semantic those rows carry, so
        // remove them. Scoped to (student_id, branch_id, schedule_type,
        // time_slot_index = -1) so sibling schedules are untouched.
        const { error: clearLegacyHidesError } = await window.supabaseClient
            .from('student_time_slot_assignments')
            .delete()
            .eq('student_id', studentId)
            .eq('branch_id', branchId)
            .eq('schedule_type', scheduleType)
            .eq('time_slot_index', -1);

        if (clearLegacyHidesError) {
            console.error('Error clearing legacy schedule-wide hide rows after upsert:', clearLegacyHidesError);
            throw clearLegacyHidesError;
        }

        // Migration 086: explicitly re-adding a student to a slot contradicts
        // any prior exclusion — clear it so the read-path hard filter stops
        // shadowing them. Fail-open (helper swallows a missing-table error).
        await this.deactivateStudentSlotExclusion(
            studentId, branchId, scheduleType, timeSlotIndex,
            data.logical_slot_id || logicalSlotId || null);

        return {
            id: data.id,
            studentId: data.student_id,
            branchId: data.branch_id,
            scheduleType: data.schedule_type,
            timeSlotIndex: data.time_slot_index,
            logicalSlotId: data.logical_slot_id || null
        };
    },

    /**
     * Migration 085: resolve a slot's stable logical_slot_id from the
     * time_slots chain (student's coach + schedule + slot_index). Best-effort;
     * returns null on any miss/error so the caller can still write the row (the
     * DB trigger backfills authoritatively).
     */
    async _resolveLogicalSlotId(studentId, branchId, scheduleType, timeSlotIndex) {
        try {
            if (typeof timeSlotIndex !== 'number' || timeSlotIndex < 0) return null;
            let coachId = null;
            const { data: s } = await window.supabaseClient
                .from('students')
                .select('coach_id')
                .eq('id', studentId)
                .single();
            coachId = s?.coach_id || null;

            let q = window.supabaseClient
                .from('time_slots')
                .select('logical_slot_id')
                .eq('branch_id', branchId)
                .eq('schedule_type', scheduleType)
                .eq('slot_index', timeSlotIndex)
                .order('effective_from', { ascending: false })
                .limit(1);
            if (coachId) q = q.eq('coach_id', coachId);
            const { data } = await q;
            return data && data[0] ? (data[0].logical_slot_id || null) : null;
        } catch (e) {
            return null;
        }
    },

    /**
     * Bulk upsert time slot assignments (for initializing or importing)
     * @param {Array} assignments - Array of { studentId, branchId, scheduleType, timeSlotIndex }
     * @returns {Object} { success: number, errors: Array }
     */
    async bulkUpsertTimeSlotAssignments(assignments) {
        if (!assignments || assignments.length === 0) {
            return { success: 0, errors: [] };
        }

        const insertData = assignments.map(a => {
            const row = {
                student_id: a.studentId,
                branch_id: a.branchId,
                schedule_type: a.scheduleType,
                time_slot_index: a.timeSlotIndex,
                effective_from: '1970-01-01',
                hidden: false,
                updated_at: new Date().toISOString()
            };
            // Migration 076: carry stable slot identity when available.
            if (a.logicalSlotId) row.logical_slot_id = a.logicalSlotId;
            return row;
        });

        const { data, error } = await window.supabaseClient
            .from('student_time_slot_assignments')
            .upsert(insertData, {
                onConflict: 'student_id,branch_id,schedule_type,time_slot_index,effective_from'
            })
            .select();

        if (error) {
            console.error('Error bulk upserting time slot assignments:', error);
            return { success: 0, errors: [error.message] };
        }

        return {
            success: data.length,
            errors: []
        };
    },

    /**
     * Delete a time slot assignment
     * @param {string} studentId - Student UUID
     * @param {string} branchId - Branch UUID
     * @param {string} scheduleType - 'mon_wed', 'tue_thu', or 'sat_sun'
     */
    async deleteTimeSlotAssignment(studentId, branchId, scheduleType) {
        const { error } = await window.supabaseClient
            .from('student_time_slot_assignments')
            .delete()
            .eq('student_id', studentId)
            .eq('branch_id', branchId)
            .eq('schedule_type', scheduleType);

        if (error) {
            console.error('Error deleting time slot assignment:', error);
            throw error;
        }

        return true;
    },

    /**
     * ===================================
     * AUDIT LOG METHODS
     * ===================================
     */

    /**
     * Get audit log entries with filtering and pagination
     * @param {Object} filters - Filter options
     * @param {string} filters.entityType - Filter by entity type ('students', 'coaches', 'branches')
     * @param {string} filters.entityId - Filter by specific entity UUID
     * @param {string} filters.action - Filter by action type ('CREATE', 'UPDATE', 'DELETE')
     * @param {string} filters.fieldName - Filter by specific field name
     * @param {string} filters.changedByEmail - Filter by user email
     * @param {string} filters.fromDate - Filter from date (ISO string)
     * @param {string} filters.toDate - Filter to date (ISO string)
     * @param {number} filters.limit - Number of results (default 50, max 500)
     * @param {number} filters.offset - Pagination offset (default 0)
     * @returns {Promise<Array>} Array of audit log entries
     */
    async getAuditLog(filters = {}) {
        try {
            let query = window.supabaseClient
                .from('audit_log')
                .select('*', { count: 'exact' });

            // Apply filters
            if (filters.entityType) {
                query = query.eq('entity_type', filters.entityType);
            }
            if (filters.entityId) {
                query = query.eq('entity_id', filters.entityId);
            }
            if (filters.action) {
                query = query.eq('action', filters.action);
            }
            if (filters.fieldName) {
                query = query.eq('field_name', filters.fieldName);
            }
            if (filters.changedByEmail) {
                query = query.ilike('changed_by_email', `%${filters.changedByEmail}%`);
            }
            if (filters.fromDate) {
                query = query.gte('changed_at', filters.fromDate);
            }
            if (filters.toDate) {
                query = query.lte('changed_at', filters.toDate);
            }

            // Apply pagination
            const limit = Math.min(filters.limit || 50, 500);
            const offset = filters.offset || 0;
            query = query.order('changed_at', { ascending: false })
                        .range(offset, offset + limit - 1);

            const { data, error, count } = await query;

            if (error) {
                console.error('Error fetching audit log:', error);
                return { entries: [], total: 0 };
            }

            // Transform to camelCase
            const entries = (data || []).map(entry => ({
                id: entry.id,
                entityType: entry.entity_type,
                entityId: entry.entity_id,
                action: entry.action,
                fieldName: entry.field_name,
                oldValue: entry.old_value,
                newValue: entry.new_value,
                changedBy: entry.changed_by,
                changedByEmail: entry.changed_by_email,
                changedAt: entry.changed_at,
                ipAddress: entry.ip_address,
                userAgent: entry.user_agent
            }));

            return {
                entries,
                total: count || 0,
                limit,
                offset
            };
        } catch (error) {
            console.error('Error in getAuditLog:', error);
            return { entries: [], total: 0 };
        }
    },

    /**
     * Get complete audit history for a specific entity
     * @param {string} entityType - Entity type ('students', 'coaches', 'branches')
     * @param {string} entityId - Entity UUID
     * @returns {Promise<Array>} Array of audit log entries for this entity
     */
    async getEntityAuditLog(entityType, entityId) {
        try {
            const { data, error } = await window.supabaseClient
                .rpc('get_entity_audit_history', {
                    p_entity_type: entityType,
                    p_entity_id: entityId
                });

            if (error) {
                console.error('Error fetching entity audit history:', error);
                return [];
            }

            // Transform to camelCase
            return (data || []).map(entry => ({
                id: entry.id,
                action: entry.action,
                fieldName: entry.field_name,
                oldValue: entry.old_value,
                newValue: entry.new_value,
                changedByEmail: entry.changed_by_email,
                changedAt: entry.changed_at
            }));
        } catch (error) {
            console.error('Error in getEntityAuditLog:', error);
            return [];
        }
    },

    /**
     * Get recent audit activity (last 24 hours by default)
     * @param {number} limit - Maximum number of entries (default 50)
     * @returns {Promise<Array>} Array of recent audit log entries
     */
    async getRecentAuditActivity(limit = 50) {
        try {
            const { data, error } = await window.supabaseClient
                .rpc('get_recent_audit_activity', {
                    p_limit: limit
                });

            if (error) {
                console.error('Error fetching recent audit activity:', error);
                return [];
            }

            // Transform to camelCase
            return (data || []).map(entry => ({
                id: entry.id,
                entityType: entry.entity_type,
                entityId: entry.entity_id,
                action: entry.action,
                fieldName: entry.field_name,
                oldValue: entry.old_value,
                newValue: entry.new_value,
                changedByEmail: entry.changed_by_email,
                changedAt: entry.changed_at
            }));
        } catch (error) {
            console.error('Error in getRecentAuditActivity:', error);
            return [];
        }
    },

    /**
     * Export audit log to CSV format
     * @param {Object} filters - Same filters as getAuditLog
     * @returns {Promise<string>} CSV string
     */
    async exportAuditLogCSV(filters = {}) {
        try {
            // Get all matching entries (up to 5000 for export)
            const result = await this.getAuditLog({
                ...filters,
                limit: 5000,
                offset: 0
            });

            const entries = result.entries || [];

            // CSV header
            let csv = 'Timestamp,Entity Type,Entity ID,Action,Field,Old Value,New Value,Changed By\n';

            // CSV rows
            entries.forEach(entry => {
                const row = [
                    entry.changedAt,
                    entry.entityType,
                    entry.entityId,
                    entry.action,
                    entry.fieldName || '',
                    entry.oldValue || '',
                    entry.newValue || '',
                    entry.changedByEmail
                ].map(val => {
                    // Escape quotes and wrap in quotes if contains comma/newline
                    const str = String(val || '');
                    if (str.includes(',') || str.includes('\n') || str.includes('"')) {
                        return '"' + str.replace(/"/g, '""') + '"';
                    }
                    return str;
                }).join(',');

                csv += row + '\n';
            });

            return csv;
        } catch (error) {
            console.error('Error exporting audit log to CSV:', error);
            return '';
        }
    },

    /**
     * ===================================
     * STATUS HISTORY METHODS
     * ===================================
     */

    /**
     * Get status history for a specific student
     * @param {string} studentId - Student UUID
     * @returns {Promise<Array>} Array of status changes
     */
    async getStudentStatusHistory(studentId) {
        try {
            const { data, error } = await window.supabaseClient
                .rpc('get_student_status_history', {
                    p_student_id: studentId
                });

            if (error) {
                console.error('Error fetching student status history:', error);
                return [];
            }

            return (data || []).map(entry => ({
                id: entry.id,
                oldStatus: entry.old_status,
                newStatus: entry.new_status,
                changedAt: entry.changed_at,
                changedByEmail: entry.changed_by_email,
                reason: entry.reason,
                notes: entry.notes
            }));
        } catch (error) {
            console.error('Error in getStudentStatusHistory:', error);
            return [];
        }
    },

    /**
     * Get all status history with filtering
     * @param {Object} filters - Filter options
     * @param {string} filters.studentId - Filter by student UUID
     * @param {string} filters.oldStatus - Filter by old status
     * @param {string} filters.newStatus - Filter by new status
     * @param {string} filters.fromDate - Filter from date (ISO string)
     * @param {string} filters.toDate - Filter to date (ISO string)
     * @param {number} filters.limit - Number of results (default 100)
     * @returns {Promise<Array>} Array of status change entries
     */
    async getStatusHistory(filters = {}) {
        try {
            let query = window.supabaseClient
                .from('student_status_history')
                .select(`
                    *,
                    student:students(id, student_code, first_name, last_name, branch:branches(name))
                `);

            // Apply filters
            if (filters.studentId) {
                query = query.eq('student_id', filters.studentId);
            }
            if (filters.oldStatus) {
                if (filters.oldStatus === 'new') {
                    query = query.is('old_status', null);
                } else {
                    query = query.eq('old_status', filters.oldStatus);
                }
            }
            if (filters.newStatus) {
                query = query.eq('new_status', filters.newStatus);
            }
            if (filters.fromDate) {
                query = query.gte('changed_at', filters.fromDate);
            }
            if (filters.toDate) {
                query = query.lte('changed_at', filters.toDate);
            }

            const limit = filters.limit || 100;
            query = query.order('changed_at', { ascending: false }).limit(limit);

            const { data, error } = await query;

            if (error) {
                console.error('Error fetching status history:', error);
                return [];
            }

            return (data || []).map(entry => ({
                id: entry.id,
                studentId: entry.student_id,
                studentName: entry.student ? `${entry.student.first_name} ${entry.student.last_name}` : '',
                studentBranch: entry.student?.branch?.name || '',
                oldStatus: entry.old_status,
                newStatus: entry.new_status,
                changedAt: entry.changed_at,
                changedByEmail: entry.changed_by_email,
                reason: entry.reason,
                notes: entry.notes
            }));
        } catch (error) {
            console.error('Error in getStatusHistory:', error);
            return [];
        }
    },

    /**
     * Get freeze periods for a student
     * @param {string} studentId - Student UUID
     * @returns {Promise<Array>} Array of freeze periods
     */
    async getStudentFreezePeriods(studentId) {
        try {
            const { data, error } = await window.supabaseClient
                .rpc('get_student_freeze_periods', {
                    p_student_id: studentId
                });

            if (error) {
                console.error('Error fetching freeze periods:', error);
                return [];
            }

            return (data || []).map(period => ({
                freezeStart: period.freeze_start,
                freezeEnd: period.freeze_end,
                durationDays: period.duration_days,
                isCurrentlyFrozen: period.is_currently_frozen
            }));
        } catch (error) {
            console.error('Error in getStudentFreezePeriods:', error);
            return [];
        }
    },

    /**
     * Get status transition statistics
     * @param {string} fromDate - Start date (ISO string, default 30 days ago)
     * @returns {Promise<Array>} Array of transition statistics
     */
    async getStatusTransitionStats(fromDate = null) {
        try {
            const params = {};
            if (fromDate) {
                params.p_from_date = fromDate;
            }

            const { data, error } = await window.supabaseClient
                .rpc('get_status_transition_stats', params);

            if (error) {
                console.error('Error fetching status transition stats:', error);
                return [];
            }

            return (data || []).map(stat => ({
                oldStatus: stat.old_status,
                newStatus: stat.new_status,
                transitionCount: stat.transition_count,
                avgDaysInOldStatus: stat.avg_days_in_old_status
            }));
        } catch (error) {
            console.error('Error in getStatusTransitionStats:', error);
            return [];
        }
    },

    /**
     * ===================================
     * USER SESSION METHODS
     * ===================================
     */

    /**
     * Log user login
     * @param {string} sessionToken - Optional session token from Supabase auth
     * @param {string} ipAddress - IP address (optional, requires Edge Function)
     * @param {string} userAgent - Browser user agent string
     * @returns {Promise<string>} Session UUID
     */
    async logLogin(sessionToken = null, ipAddress = null, userAgent = null) {
        try {
            // Get user agent from browser if not provided
            const ua = userAgent || navigator.userAgent;

            const { data, error } = await window.supabaseClient
                .rpc('log_user_login', {
                    p_session_token: sessionToken,
                    p_ip_address: ipAddress,
                    p_user_agent: ua
                });

            if (error) {
                console.error('Error logging user login:', error);
                return null;
            }

            return data; // Returns session UUID
        } catch (error) {
            console.error('Error in logLogin:', error);
            return null;
        }
    },

    /**
     * Log user logout
     * @param {string} sessionId - Optional specific session UUID to logout
     * @returns {Promise<boolean>} Success status
     */
    async logLogout(sessionId = null) {
        try {
            const { error } = await window.supabaseClient
                .rpc('log_user_logout', {
                    p_session_id: sessionId
                });

            if (error) {
                console.error('Error logging user logout:', error);
                return false;
            }

            return true;
        } catch (error) {
            console.error('Error in logLogout:', error);
            return false;
        }
    },

    /**
     * Get user sessions with filtering
     * @param {Object} filters - Filter options
     * @param {string} filters.userId - Filter by user UUID
     * @param {string} filters.status - Filter by status ('active', 'expired', 'logged_out')
     * @param {string} filters.deviceType - Filter by device type
     * @param {string} filters.fromDate - Filter from date (ISO string)
     * @param {string} filters.toDate - Filter to date (ISO string)
     * @param {number} filters.limit - Number of results (default 50)
     * @returns {Promise<Array>} Array of session entries
     */
    async getUserSessions(filters = {}) {
        try {
            let query = window.supabaseClient
                .from('user_sessions')
                .select('*');

            // Apply filters
            if (filters.userId) {
                query = query.eq('user_id', filters.userId);
            }
            if (filters.status) {
                query = query.eq('status', filters.status);
            }
            if (filters.deviceType) {
                query = query.eq('device_type', filters.deviceType);
            }
            if (filters.userEmail) {
                query = query.eq('user_email', filters.userEmail);
            }
            if (filters.fromDate) {
                query = query.gte('login_at', filters.fromDate);
            }
            if (filters.toDate) {
                query = query.lte('login_at', filters.toDate);
            }

            const limit = filters.limit || 50;
            query = query.order('login_at', { ascending: false }).limit(limit);

            const { data, error } = await query;

            if (error) {
                console.error('Error fetching user sessions:', error);
                return [];
            }

            return (data || []).map(session => ({
                id: session.id,
                userId: session.user_id,
                userEmail: session.user_email,
                sessionToken: session.session_token,
                loginAt: session.login_at,
                logoutAt: session.logout_at,
                ipAddress: session.ip_address,
                userAgent: session.user_agent,
                deviceType: session.device_type,
                browser: session.browser,
                browserVersion: session.browser_version,
                os: session.os,
                osVersion: session.os_version,
                status: session.status,
                sessionDurationMinutes: session.session_duration_minutes
            }));
        } catch (error) {
            console.error('Error in getUserSessions:', error);
            return [];
        }
    },

    /**
     * Get current user's active sessions
     * @returns {Promise<Array>} Array of active session entries
     */
    async getMyActiveSessions() {
        try {
            const { data, error } = await window.supabaseClient
                .rpc('get_user_active_sessions');

            if (error) {
                console.error('Error fetching active sessions:', error);
                return [];
            }

            return (data || []).map(session => ({
                id: session.id,
                loginAt: session.login_at,
                deviceType: session.device_type,
                browser: session.browser,
                os: session.os,
                ipAddress: session.ip_address
            }));
        } catch (error) {
            console.error('Error in getMyActiveSessions:', error);
            return [];
        }
    },

    /**
     * Get session statistics
     * @param {string} fromDate - Start date (ISO string)
     * @param {string} toDate - End date (ISO string)
     * @returns {Promise<Object>} Session statistics
     */
    async getSessionStats(fromDate = null, toDate = null) {
        try {
            const params = {};
            if (fromDate) params.p_from_date = fromDate;
            if (toDate) params.p_to_date = toDate;

            const { data, error } = await window.supabaseClient
                .rpc('get_session_stats', params);

            if (error) {
                console.error('Error fetching session stats:', error);
                return null;
            }

            if (!data || data.length === 0) return null;

            const stats = data[0];
            return {
                totalSessions: stats.total_sessions,
                uniqueUsers: stats.unique_users,
                avgSessionDurationMinutes: stats.avg_session_duration_minutes,
                desktopSessions: stats.desktop_sessions,
                mobileSessions: stats.mobile_sessions,
                tabletSessions: stats.tablet_sessions,
                topBrowser: stats.top_browser,
                topOs: stats.top_os
            };
        } catch (error) {
            console.error('Error in getSessionStats:', error);
            return null;
        }
    },

    // ============================================
    // USER ACTIVITY ANALYTICS METHODS
    // ============================================

    /**
     * Get admin and coach users for dropdown
     */
    async getAdminAndCoachUsers() {
        try {
            const { data, error } = await window.supabaseClient
                .rpc('get_admin_and_coach_users');

            if (error) {
                console.error('Error fetching admin and coach users:', error);
                return [];
            }

            return data || [];
        } catch (error) {
            console.error('Error in getAdminAndCoachUsers:', error);
            return [];
        }
    },

    /**
     * Get user activity statistics for a date range
     */
    async getUserActivityStats(userEmail, fromDate, toDate) {
        try {
            const { data, error } = await window.supabaseClient
                .rpc('get_user_activity_stats', {
                    p_user_email: userEmail,
                    p_from_date: fromDate,
                    p_to_date: toDate
                });

            if (error) {
                console.error('Error fetching user activity stats:', error);
                return [];
            }

            return data || [];
        } catch (error) {
            console.error('Error in getUserActivityStats:', error);
            return [];
        }
    },

    /**
     * Get all actions for a specific session
     */
    async getUserSessionWithActions(sessionId) {
        try {
            const { data, error } = await window.supabaseClient
                .rpc('get_user_session_with_actions', {
                    p_session_id: sessionId
                });

            if (error) {
                console.error('Error fetching session actions:', error);
                return [];
            }

            return data || [];
        } catch (error) {
            console.error('Error in getUserSessionWithActions:', error);
            return [];
        }
    },

    /**
     * Get user summary statistics
     */
    async getUserSummary(userEmail) {
        try {
            const { data, error } = await window.supabaseClient
                .rpc('get_user_summary', {
                    p_user_email: userEmail
                });

            if (error) {
                console.error('Error fetching user summary:', error);
                return [];
            }

            return data || [];
        } catch (error) {
            console.error('Error in getUserSummary:', error);
            return [];
        }
    },

    /**
     * Get own activity summary (self-scoped, no email needed)
     */
    async getMyActivitySummary() {
        try {
            const { data, error } = await window.supabaseClient
                .rpc('get_my_activity_summary');
            if (error) { console.error('Error fetching my activity summary:', error); return []; }
            return data || [];
        } catch (error) { console.error('Error in getMyActivitySummary:', error); return []; }
    },

    /**
     * Get own activity stats (self-scoped, no email needed)
     */
    async getMyActivityStats(fromDate, toDate) {
        try {
            const { data, error } = await window.supabaseClient
                .rpc('get_my_activity_stats', { p_from_date: fromDate, p_to_date: toDate });
            if (error) { console.error('Error fetching my activity stats:', error); return []; }
            return data || [];
        } catch (error) { console.error('Error in getMyActivityStats:', error); return []; }
    },

    /**
     * Set session context for Postgres triggers (links audit_log entries to current session)
     * Must be called periodically since Supabase uses connection pooling
     */
    async setSessionContext(sessionId) {
        if (!sessionId) return false;
        try {
            const { error } = await window.supabaseClient
                .rpc('set_session_context', { p_session_id: sessionId });
            if (error) {
                console.error('Error setting session context:', error);
                return false;
            }
            return true;
        } catch (error) {
            console.error('Error in setSessionContext:', error);
            return false;
        }
    },

    /**
     * Send session heartbeat - updates updated_at and refreshes session context
     */
    async sessionHeartbeat(sessionId) {
        if (!sessionId) return false;
        try {
            // Update session's updated_at
            const { error } = await window.supabaseClient
                .from('user_sessions')
                .update({ updated_at: new Date().toISOString() })
                .eq('id', sessionId);
            if (error) {
                console.error('Error in session heartbeat:', error);
                return false;
            }
            // Also refresh session context for audit triggers
            await this.setSessionContext(sessionId);
            return true;
        } catch (error) {
            console.error('Error in sessionHeartbeat:', error);
            return false;
        }
    },

    /**
     * Get user sessions with action counts (enhanced version of existing sessions query)
     */
    async getUserSessions(userEmail, limit = 10) {
        try {
            // First get the sessions
            const { data: sessions, error: sessionsError } = await window.supabaseClient
                .from('user_sessions')
                .select('*')
                .eq('user_email', userEmail)
                .order('login_at', { ascending: false })
                .limit(limit);

            if (sessionsError) {
                console.error('Error fetching user sessions:', sessionsError);
                return [];
            }

            // For each session, get the action count
            const sessionsWithActions = await Promise.all(
                sessions.map(async (session) => {
                    const { data: actionCount } = await window.supabaseClient
                        .from('audit_log')
                        .select('id', { count: 'exact', head: true })
                        .eq('session_id', session.id);

                    return {
                        ...session,
                        actions_count: actionCount || 0
                    };
                })
            );

            return sessionsWithActions;
        } catch (error) {
            console.error('Error in getUserSessions:', error);
            return [];
        }
    }
};

// Make it available globally
window.supabaseData = supabaseData;
