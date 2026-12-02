// Admin Dashboard JavaScript

// Pagination state
const STUDENTS_PER_PAGE = 50;
let currentStudentPage = 1;
let totalStudentPages = 1;

// Students table «Рейтинг» / «Расписание» columns, loaded after the table first
// renders (null = still loading).
let studentRatingMap = null;     // Map<studentId, {rating, ratingDate, leagueTier}>
let studentScheduleMap = null;   // Map<studentId, [{scheduleType, startTime, endTime}]>
let studentRatingSort = 'none';  // 'none' -> 'desc' -> 'asc' -> 'none'
let studentTableExtrasToken = 0;

// Calculate age from date of birth
function calculateAge(dateOfBirth) {
    if (!dateOfBirth) return null;
    const today = new Date();
    const birth = new Date(dateOfBirth);
    let age = today.getFullYear() - birth.getFullYear();
    const monthDiff = today.getMonth() - birth.getMonth();
    if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birth.getDate())) {
        age--;
    }
    return age;
}

// Update age display when date of birth changes
function updateAgeDisplay(dateInputId, ageDisplayId) {
    const dateInput = document.getElementById(dateInputId);
    const ageDisplay = document.getElementById(ageDisplayId);
    if (!dateInput || !ageDisplay) return;

    const dateOfBirth = dateInput.value;
    if (dateOfBirth) {
        const age = calculateAge(dateOfBirth);
        ageDisplay.textContent = t('student.calculatedAge', { count: age });
        ageDisplay.style.display = 'block';
    } else {
        ageDisplay.textContent = '';
        ageDisplay.style.display = 'none';
    }
}

// Current filters
let currentFilters = {
    status: 'all',
    branch: 'all',
    coach: 'all',
    level: 'all',
    amocrm: 'all',
    search: ''
};

function applyAdminTranslations() {
    applyTranslations();
    updateLevelFilterLabels();
    updateAmocrmFilterLabels();
    updateResultCount();
}

// True iff the student has a real amoCRM customer ID (positive integer, number or numeric string)
function isAmocrmLinked(student) {
    const id = student?.amocrmCustomerId;
    if (id === null || id === undefined || id === '') return false;
    const n = Number(id);
    return Number.isInteger(n) && n > 0;
}

// Linked / not-linked counts among students passing every filter except the amoCRM one
function getAmocrmFilterCounts() {
    const base = getFilteredStudents(true);
    const linked = base.filter(isAmocrmLinked).length;
    return { linked, unlinked: base.length - linked };
}

function updateAmocrmFilterLabels() {
    const select = document.getElementById('amocrmFilter');
    if (!select) return;
    const { linked, unlinked } = getAmocrmFilterCounts();
    select.querySelector('option[value="linked"]').textContent = t('admin.filters.amocrm.linkedCount', { count: linked });
    select.querySelector('option[value="unlinked"]').textContent = t('admin.filters.amocrm.unlinkedCount', { count: unlinked });
}

function updateLevelFilterLabels() {
    const levelOptions = document.querySelectorAll('#levelFilter option[data-level]');
    levelOptions.forEach(option => {
        const level = option.getAttribute('data-level');
        option.textContent = t('admin.filters.level.option', { level });
    });
}

function updateResultCount(count = null) {
    const resultCountEl = document.getElementById('resultCount');
    if (!resultCountEl) return;

    const filteredCount = count !== null ? count : getFilteredStudents().length;
    resultCountEl.textContent = t('common.showingResults', {
        count: filteredCount,
        total: students.length
    });
}

// Only admins may create students (RLS migration 105). Coaches with
// can_edit_students keep edit/delete. API keys create via students-api.
function canCreateStudents() {
    return window.supabaseAuth?.getCurrentUserRole()?.role === 'admin';
}

// Update menu visibility based on user permissions
function updateMenuVisibility() {
    const userRole = window.supabaseAuth?.getCurrentUserRole();

    // "Add Student" buttons (sidebar header + mobile nav) are hidden in the
    // markup and only revealed for admins.
    const addStudentBtn = document.getElementById('addStudentBtn');
    const mobileAddStudentBtn = document.getElementById('mobileAddStudentBtn');
    if (addStudentBtn) addStudentBtn.style.display = canCreateStudents() ? '' : 'none';
    if (mobileAddStudentBtn) mobileAddStudentBtn.style.display = canCreateStudents() ? '' : 'none';

    if (!userRole) {
        console.warn('No user role found, hiding all management menus');
        return;
    }

    console.log('User role:', userRole);

    // Show/hide menu items based on permissions
    const menuRatings = document.getElementById('menuRatings');
    const menuAppAccess = document.getElementById('menuAppAccess');
    const menuManageCoaches = document.getElementById('menuManageCoaches');
    const menuManageBranches = document.getElementById('menuManageBranches');
    const menuDataManagement = document.getElementById('menuDataManagement');
    const managementSectionTitle = document.getElementById('managementSectionTitle');

    // Get attendance menu item
    const menuAttendance = document.getElementById('menuAttendance');

    const menuCoachPerformance = document.getElementById('menuCoachPerformance');

    // Coach Performance — PRD §6 transparency: admins and coaches can view.
    // Policy lives in coach-kpi-role-lock.canViewCoachKpi.
    const kpiRoleInfo = {
        isAdmin: userRole.role === 'admin',
        isCoach: userRole.role === 'coach',
        coachId: userRole.coachId || null
    };
    const canViewKpi = !!(window.coachKpiRoleLock
        && window.coachKpiRoleLock.canViewCoachKpi(kpiRoleInfo));
    if (menuCoachPerformance && canViewKpi) {
        menuCoachPerformance.style.display = 'flex';
    }
    const moreMenuCoachKpi = document.getElementById('moreMenuCoachKpi');
    if (moreMenuCoachKpi && canViewKpi) {
        moreMenuCoachKpi.style.display = 'flex';
    }

    // Mobile More-menu twins for Management items
    const moreMenuRatings = document.getElementById('moreMenuRatings');
    const moreMenuAppAccess = document.getElementById('moreMenuAppAccess');
    const moreMenuManageCoaches = document.getElementById('moreMenuManageCoaches');
    const moreMenuManageBranches = document.getElementById('moreMenuManageBranches');
    const moreMenuDataManagement = document.getElementById('moreMenuDataManagement');
    const moreMenuSessions = document.getElementById('moreMenuSessions');
    const menuTournamentsAdmin = document.getElementById('menuTournamentsAdmin');
    const moreMenuTournamentsAdmin = document.getElementById('moreMenuTournamentsAdmin');
    const menuArticles = document.getElementById('menuArticles');
    const moreMenuArticles = document.getElementById('moreMenuArticles');

    // Admins see everything
    if (userRole.role === 'admin') {
        if (menuRatings) menuRatings.style.display = 'flex';
        if (menuAppAccess) menuAppAccess.style.display = 'flex';
        if (menuManageCoaches) menuManageCoaches.style.display = 'flex';
        if (menuManageBranches) menuManageBranches.style.display = 'flex';
        if (menuDataManagement) menuDataManagement.style.display = 'flex';
        if (menuAttendance) menuAttendance.style.display = 'flex';
        if (menuTournamentsAdmin) menuTournamentsAdmin.style.display = 'flex';
        if (managementSectionTitle) managementSectionTitle.style.display = 'block';

        // Articles are granted per user, admins included
        if (userRole.can_manage_articles === true) {
            if (menuArticles) menuArticles.style.display = 'flex';
            if (moreMenuArticles) moreMenuArticles.style.display = 'flex';
        }

        // Mirror onto mobile More-menu twins
        if (moreMenuRatings) moreMenuRatings.style.display = 'flex';
        if (moreMenuAppAccess) moreMenuAppAccess.style.display = 'flex';
        if (moreMenuManageCoaches) moreMenuManageCoaches.style.display = 'flex';
        if (moreMenuManageBranches) moreMenuManageBranches.style.display = 'flex';
        if (moreMenuDataManagement) moreMenuDataManagement.style.display = 'flex';
        if (moreMenuTournamentsAdmin) moreMenuTournamentsAdmin.style.display = 'flex';

        // Analytics - Grant access to specific admin emails
        const userEmail = sessionStorage.getItem('userEmail');
        const analyticsAllowedEmails = [
            '0xmarblemaster@gmail.com',
            'dysonsphere01@proton.me',
            'nurgalimov.chingis@gmail.com'
        ];

        if (analyticsAllowedEmails.includes(userEmail)) {
            const menuStatusHistory = document.getElementById('menuStatusHistory');
            const menuSessions = document.getElementById('menuSessions');
            const menuUserActivity = document.getElementById('menuUserActivity');
            const menuCoachActivity = document.getElementById('menuCoachActivity');
            const analyticsSectionTitle = document.getElementById('analyticsSectionTitle');
            if (menuStatusHistory) menuStatusHistory.style.display = 'flex';
            if (menuSessions) menuSessions.style.display = 'flex';
            // User Activity hidden — functionality merged into Coach Activity
            // if (menuUserActivity) menuUserActivity.style.display = 'flex';
            if (menuCoachActivity) menuCoachActivity.style.display = 'flex';
            if (analyticsSectionTitle) analyticsSectionTitle.style.display = 'block';

            // Mirror Sessions onto mobile More-menu twin
            if (moreMenuSessions) moreMenuSessions.style.display = 'flex';
        }

        return;
    }

    // User Activity hidden — functionality merged into Coach Activity
    // const menuUserActivityCoach = document.getElementById('menuUserActivity');
    const analyticsSectionTitleCoach = document.getElementById('analyticsSectionTitle');
    // if (menuUserActivityCoach) menuUserActivityCoach.style.display = 'flex';
    if (analyticsSectionTitleCoach) analyticsSectionTitleCoach.style.display = 'block';

    // For non-admins, show based on specific permissions
    let hasAnyManagementAccess = false;

    // App Access management
    if (userRole.can_manage_app_access === true) {
        if (menuAppAccess) {
            menuAppAccess.style.display = 'flex';
            hasAnyManagementAccess = true;
        }
        if (moreMenuAppAccess) moreMenuAppAccess.style.display = 'flex';
    }

    // Coach management
    if (userRole.can_manage_coaches === true) {
        if (menuManageCoaches) {
            menuManageCoaches.style.display = 'flex';
            hasAnyManagementAccess = true;
        }
        if (moreMenuManageCoaches) moreMenuManageCoaches.style.display = 'flex';
    }

    // Branch management
    if (userRole.can_manage_branches === true) {
        if (menuManageBranches) {
            menuManageBranches.style.display = 'flex';
            hasAnyManagementAccess = true;
        }
        if (moreMenuManageBranches) moreMenuManageBranches.style.display = 'flex';
    }

    // Ratings management
    if (userRole.can_manage_ratings === true) {
        if (menuRatings) {
            menuRatings.style.display = 'flex';
            hasAnyManagementAccess = true;
        }
        if (moreMenuRatings) moreMenuRatings.style.display = 'flex';
    }

    // Data management
    if (userRole.can_manage_data === true) {
        if (menuDataManagement) {
            menuDataManagement.style.display = 'flex';
            hasAnyManagementAccess = true;
        }
        if (moreMenuDataManagement) moreMenuDataManagement.style.display = 'flex';
    }

    // Attendance management
    if (userRole.can_manage_attendance === true) {
        if (menuAttendance) {
            menuAttendance.style.display = 'flex';
            hasAnyManagementAccess = true;
        }
    }

    // Tournaments management
    if (userRole.can_manage_tournaments === true) {
        if (menuTournamentsAdmin) {
            menuTournamentsAdmin.style.display = 'flex';
            hasAnyManagementAccess = true;
        }
        if (moreMenuTournamentsAdmin) moreMenuTournamentsAdmin.style.display = 'flex';
    }

    // Articles management
    if (userRole.can_manage_articles === true) {
        if (menuArticles) {
            menuArticles.style.display = 'flex';
            hasAnyManagementAccess = true;
        }
        if (moreMenuArticles) moreMenuArticles.style.display = 'flex';
    }

    // Coach Performance counts toward Management section title visibility
    // when the canViewCoachKpi gate (above) showed the nav item.
    if (menuCoachPerformance && canViewKpi) {
        hasAnyManagementAccess = true;
    }

    // Show/hide Management section title based on whether user has any management access
    if (managementSectionTitle) {
        managementSectionTitle.style.display = hasAnyManagementAccess ? 'block' : 'none';
    }

}

// Initialize dashboard
document.addEventListener('DOMContentLoaded', async () => {
    document.title = t('admin.title');

    // Wait for data to load from Supabase
    const initFn = (typeof window.initializeData === 'function') ? window.initializeData :
                   (typeof initializeData === 'function') ? initializeData : null;

    if (initFn) {
        await initFn();
        // initializeData() already calls refreshAllUIComponents()
        // which populates dropdowns and loads students
    } else {
        // Fallback if initializeData doesn't exist
        loadStatistics();
        populateFilterDropdowns();
        populateBranchDropdown();
        populateCoachDropdown();
        loadStudents();
        loadStudentTableExtras();
    }

    // Fire-and-forget: warm the time slots cache once auth/role is resolved.
    // Call sites tolerate fallback to hard-coded arrays while this is in flight.
    loadTimeSlotsCache().catch(e => console.error('time_slots cache boot failed', e));

    // Update menu visibility based on user permissions
    updateMenuVisibility();

    // Apply translations and setup
    applyAdminTranslations();
    setupEventListeners();
    // Note: lucide.createIcons() is called by loadStudents() - no need to call here

    // Restore section from URL hash (for browser back button support)
    restoreSectionFromHash();
});

// Handle browser back/forward buttons
window.addEventListener('popstate', (event) => {
    if (event.state && event.state.section) {
        navigateToSection(event.state.section);
    } else {
        // Check URL hash as fallback
        restoreSectionFromHash();
    }
});

// Restore section based on URL hash
function restoreSectionFromHash() {
    const hash = window.location.hash.replace('#', '');
    if (hash) {
        navigateToSection(hash);
    }
}

// Navigate to a section without pushing to history (used by popstate)
function navigateToSection(sectionName) {
    switch (sectionName) {
        case 'students':
            switchToSection('students', false);
            break;
        case 'branches':
        case 'branchesList':
            showBranchesListView(false);
            break;
        case 'coaches':
        case 'coachesList':
            showCoachesListView(false);
            break;
        case 'ratings':
            showRatingsManagement(false);
            break;
        case 'attendance':
            showAttendanceManagement(false);
            break;
        case 'manageCoaches':
            showCoachesManagement();
            break;
        case 'manageBranches':
            showBranchesManagement();
            break;
        case 'manageData':
            showDataManagement();
            break;
        case 'appAccess':
            showAppAccessManagement();
            break;
        case 'tournamentsAdmin':
            showTournamentManagement(false);
            break;
        case 'articlesAdmin':
            showArticlesManagement(false);
            break;
        default:
            // Default to students section
            switchToSection('students', false);
    }
}

document.addEventListener('languagechange', () => {
    document.title = t('admin.title');
    applyAdminTranslations();
    loadStatistics();
    populateFilterDropdowns();
    populateBranchDropdown();
    populateCoachDropdown();
    loadStudents();
    if (typeof renderTournamentsAdminTable === 'function'
        && Array.isArray(tournamentsAdminList)
        && tournamentsAdminList.length > 0) {
        renderTournamentsAdminTable();
        _populateTournamentsAdminRegDropdown();
    }
    lucide.createIcons();
});

// Load statistics
function loadStatistics() {
    const totalStudents = students.length;
    const totalCoaches = coaches.length;
    const uniqueBranches = [...new Set(branches.map(b => b.name))];
    const totalBranches = uniqueBranches.length;
    const activeStudents = students.filter(s => s.status === 'active').length;

    // Update main stats
    const totalStudentsElement = document.getElementById('totalStudents');
    const totalCoachesElement = document.getElementById('totalCoaches');
    const totalBranchesElement = document.getElementById('totalBranches');
    const activeStudentsElement = document.getElementById('activeStudents');

    if (totalStudentsElement) totalStudentsElement.textContent = totalStudents;
    if (totalCoachesElement) totalCoachesElement.textContent = totalCoaches;
    if (totalBranchesElement) totalBranchesElement.textContent = totalBranches;
    if (activeStudentsElement) activeStudentsElement.textContent = activeStudents;

    // Update nav badge (show only active students)
    const studentCountBadge = document.getElementById('studentCount');
    if (studentCountBadge) {
        studentCountBadge.textContent = activeStudents;
    }
}

// Alias for loadStatistics (for compatibility)
function updateStats() {
    loadStatistics();
}

// Populate filter dropdowns
function populateFilterDropdowns() {
    // Branch filter
    const branchFilter = document.getElementById('branchFilter');
    const currentBranchValue = branchFilter.value;
    branchFilter.querySelectorAll('option[data-branch]').forEach(option => option.remove());
    const branches = [...new Set(students.map(s => s.branch).filter(b => b && String(b).trim()))];
    branches.forEach(branch => {
        const option = document.createElement('option');
        option.value = branch;
        option.textContent = i18n.translateBranchName(branch);
        option.dataset.branch = branch;
        branchFilter.appendChild(option);
    });
    if (currentBranchValue) {
        branchFilter.value = currentBranchValue;
    }

    // Coach filter
    const coachFilter = document.getElementById('coachFilter');
    const currentCoachValue = coachFilter.value;
    coachFilter.querySelectorAll('option[data-coach]').forEach(option => option.remove());
    const coachNames = [...new Set(students.map(s => s.coach).filter(c => c && String(c).trim()))];
    coachNames.forEach(coach => {
        const option = document.createElement('option');
        option.value = coach;
        option.textContent = coach;
        option.dataset.coach = coach;
        coachFilter.appendChild(option);
    });
    if (currentCoachValue) {
        coachFilter.value = currentCoachValue;
    }
}

// Get filtered students (ignoreAmocrm skips the amoCRM filter, used for its option counts)
function getFilteredStudents(ignoreAmocrm = false) {
    return students.filter(student => {
        // Status filter
        if (currentFilters.status !== 'all' && student.status !== currentFilters.status) {
            return false;
        }

        // Branch filter
        if (currentFilters.branch !== 'all' && student.branch !== currentFilters.branch) {
            return false;
        }

        // Coach filter
        if (currentFilters.coach !== 'all' && student.coach !== currentFilters.coach) {
            return false;
        }

        // Level filter
        if (currentFilters.level !== 'all' && student.currentLevel !== parseInt(currentFilters.level)) {
            return false;
        }

        // amoCRM link filter
        const amocrm = ignoreAmocrm ? 'all' : currentFilters.amocrm;
        if (amocrm === 'linked' && !isAmocrmLinked(student)) {
            return false;
        }
        if (amocrm === 'unlinked' && isAmocrmLinked(student)) {
            return false;
        }

        // Search filter
        if (currentFilters.search) {
            const searchTerm = currentFilters.search.toLowerCase();
            const fullName = `${student.firstName} ${student.lastName}`.toLowerCase();
            if (!fullName.includes(searchTerm) && !studentCodeMatches(student.studentCode, searchTerm)) {
                return false;
            }
        }

        return true;
    });
}

// Fetch ratings + schedules for the students table in the background, then
// re-render. Re-run after every students reload; a newer run wins.
async function loadStudentTableExtras() {
    const token = ++studentTableExtrasToken;
    let ratings = new Map();
    let schedules = new Map();
    if (window.supabaseData) {
        const list = (window.students || []).map(s => ({ id: s.id, coachId: s.coachId }));
        [ratings, schedules] = await Promise.all([
            window.supabaseData.getStudentTableRatings(),
            window.supabaseData.getAllStudentSchedules(list)
        ]);
    }
    if (token !== studentTableExtrasToken) return;
    studentRatingMap = ratings;
    studentScheduleMap = schedules;
    loadStudents();
}
window.loadStudentTableExtras = loadStudentTableExtras;

function renderStudentAgeCell(age) {
    return age === null || age === undefined ? '<span class="st-muted">—</span>' : escapeHtml(age);
}

const STUDENT_LEAGUE_KEYS = { gold: 'leagues.leagueA', silver: 'leagues.leagueB', bronze: 'leagues.leagueC' };

function renderStudentRatingCell(studentId) {
    if (!studentRatingMap) return '<span class="st-muted">…</span>';
    const entry = studentRatingMap.get(studentId);
    if (!entry) return '<span class="st-muted">—</span>';
    const leagueKey = STUDENT_LEAGUE_KEYS[entry.leagueTier];
    const league = leagueKey
        ? `<span class="st-league ${entry.leagueTier}">${escapeHtml(t(leagueKey))}</span>`
        : '';
    return `<div class="st-rating"><b>${escapeHtml(entry.rating)}</b>${league}</div>`;
}

function renderStudentScheduleCell(studentId) {
    if (!studentScheduleMap) return '<span class="st-muted">…</span>';
    const chips = sortScheduleChips(studentScheduleMap.get(studentId));
    if (chips.length === 0) return `<span class="st-muted">${escapeHtml(t('admin.table.scheduleNone'))}</span>`;
    return `<div class="st-sched">${chips.map(s => {
        const days = SCHEDULE_CHIP_DAYS[s.scheduleType].map(d => t(`student.schedule.days.${d}`)).join(' · ');
        const end = formatScheduleTime(s.endTime);
        const range = end ? `${formatScheduleTime(s.startTime)}–${end}` : formatScheduleTime(s.startTime);
        return `<span class="st-chip"><span class="st-chip-days">${escapeHtml(days)}</span><span class="st-chip-time">${escapeHtml(range)}</span></span>`;
    }).join('')}</div>`;
}

// Stable sort by rating; unrated students always go last.
function sortStudentsByRating(list, direction, ratingMap) {
    if (direction !== 'desc' && direction !== 'asc') return list;
    const sign = direction === 'desc' ? -1 : 1;
    const ratingOf = (s) => (ratingMap && ratingMap.get(s.id) ? ratingMap.get(s.id).rating : null);
    return [...list].sort((a, b) => {
        const ra = ratingOf(a);
        const rb = ratingOf(b);
        if (ra === null || rb === null) return (ra === null) - (rb === null);
        return sign * (ra - rb);
    });
}

const RATING_SORT_NEXT = { none: 'desc', desc: 'asc', asc: 'none' };
const RATING_SORT_ICONS = { none: 'arrow-down-up', desc: 'arrow-down', asc: 'arrow-up' };
const RATING_SORT_ARIA = { none: 'none', desc: 'descending', asc: 'ascending' };

function toggleStudentRatingSort() {
    studentRatingSort = RATING_SORT_NEXT[studentRatingSort];
    currentStudentPage = 1;
    const header = document.getElementById('ratingSortHeader');
    const icon = document.getElementById('ratingSortIcon');
    if (header) header.setAttribute('aria-sort', RATING_SORT_ARIA[studentRatingSort]);
    if (icon) {
        icon.innerHTML = `<i data-lucide="${RATING_SORT_ICONS[studentRatingSort]}"></i>`;
        if (typeof lucide !== 'undefined') lucide.createIcons({ nodes: [icon] });
    }
    loadStudents();
}

// Load and display students in table
function loadStudents() {
    const tbody = document.getElementById('studentTableBody');
    const filteredStudents = sortStudentsByRating(getFilteredStudents(), studentRatingSort, studentRatingMap);

    // Calculate pagination
    totalStudentPages = Math.ceil(filteredStudents.length / STUDENTS_PER_PAGE);
    if (currentStudentPage > totalStudentPages) currentStudentPage = 1;

    const startIndex = (currentStudentPage - 1) * STUDENTS_PER_PAGE;
    const endIndex = startIndex + STUDENTS_PER_PAGE;
    const paginatedStudents = filteredStudents.slice(startIndex, endIndex);

    if (filteredStudents.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="11" style="text-align: center; padding: 3rem; color: #94a3b8;">
                    <i data-lucide="users" style="width: 48px; height: 48px; margin-bottom: 1rem;"></i>
                    <div style="font-size: 1.125rem; font-weight: 600; margin-bottom: 0.5rem;">${t('admin.empty.table')}</div>
                    <div style="font-size: 0.875rem;">${t('admin.empty.hint')}</div>
                </td>
            </tr>
        `;
        renderPagination(0);
    } else {
        tbody.innerHTML = paginatedStudents.map((student, index) => {
            // Calculate the actual row number based on pagination
            const rowNumber = startIndex + index + 1;

            // Create avatar HTML - use photo if available, otherwise initials
            const avatarHTML = student.photoUrl
                ? `<div class="student-avatar" style="background: none; padding: 0; overflow: hidden;">
                       <img src="${student.photoUrl}" alt="${student.firstName}" style="width: 100%; height: 100%; object-fit: cover; border-radius: 50%;">
                   </div>`
                : `<div class="student-avatar">${student.firstName[0]}${student.lastName[0]}</div>`;

            return `
            <tr>
                <td style="text-align: center; font-weight: 500; color: #64748b;">${rowNumber}</td>
                <td>
                    <div class="student-cell">
                        ${avatarHTML}
                        <div>
                            <div class="student-name clickable" onclick="viewStudent('${student.id}')" style="cursor: pointer; color: #d97706;" onmouseover="this.style.textDecoration='underline'" onmouseout="this.style.textDecoration='none'">${student.firstName} ${student.lastName}</div>
                            ${student.studentCode ? `<div class="student-code">${student.studentCode}</div>` : ''}
                        </div>
                    </div>
                </td>`;
        }).map((rowStart, index) => {
            const student = paginatedStudents[index];
            return rowStart + `
                <td>${renderStudentAgeCell(student.age)}</td>
                <td>
                    <a href="branch.html?branch=${encodeURIComponent(student.branch)}"
                       style="color: #d97706; text-decoration: none; font-weight: 500;"
                       onmouseover="this.style.textDecoration='underline'"
                       onmouseout="this.style.textDecoration='none'">
                        ${i18n.translateBranchName(student.branch)}
                    </a>
                </td>
                <td>${student.coach}</td>
                <td>${renderStudentRatingCell(student.id)}</td>
                <td>${renderStudentScheduleCell(student.id)}</td>
                <td><span class="level-badge">${t('admin.studentCard.level', { level: student.currentLevel })}</span></td>
                <td>${translateRazryad(student.razryad || 'None')}</td>
                <td><span class="status-badge ${student.status}">${translateStatus(student.status)}</span></td>
                <td>
                    <div class="action-buttons">
                        <button class="icon-button" onclick="viewStudent('${student.id}')" title="${t('admin.studentCard.view')}">
                            <i data-lucide="eye"></i>
                        </button>
                        <button class="icon-button" onclick="editStudent('${student.id}')" title="${t('admin.studentCard.edit')}">
                            <i data-lucide="edit"></i>
                        </button>
                        <button class="icon-button" onclick="deleteStudentConfirm('${student.id}')" title="Delete Student" style="color: #dc2626;">
                            <i data-lucide="trash-2"></i>
                        </button>
                    </div>
                </td>
            </tr>`;
        }).join('');

        // Render pagination controls
        renderPagination(filteredStudents.length);
    }

    // Update result count
    updateResultCount(filteredStudents.length);
    updateAmocrmFilterLabels();

    // Only render mobile cards on mobile/tablet devices (performance optimization)
    if (window.innerWidth <= 768) {
        requestAnimationFrame(() => {
            renderMobileStudentCards(paginatedStudents);
        });
    }

    // Initialize icons within the table body only (required after search/filter re-renders)
    if (typeof lucide !== 'undefined' && tbody) {
        lucide.createIcons({ nodes: [tbody] });
    }
}

// Render pagination controls
function renderPagination(totalCount) {
    let paginationContainer = document.getElementById('paginationContainer');

    // Create pagination container if it doesn't exist
    if (!paginationContainer) {
        const tableWrapper = document.querySelector('.students-table-wrapper') || document.querySelector('.table-wrapper');
        if (tableWrapper) {
            paginationContainer = document.createElement('div');
            paginationContainer.id = 'paginationContainer';
            paginationContainer.style.cssText = 'display: flex; justify-content: center; align-items: center; gap: 1rem; padding: 1rem; border-top: 1px solid #e5e7eb;';
            tableWrapper.appendChild(paginationContainer);
        }
    }

    if (!paginationContainer) return;

    // Hide pagination if only one page
    if (totalStudentPages <= 1) {
        paginationContainer.style.display = 'none';
        return;
    }

    paginationContainer.style.display = 'flex';

    const startIndex = (currentStudentPage - 1) * STUDENTS_PER_PAGE + 1;
    const endIndex = Math.min(currentStudentPage * STUDENTS_PER_PAGE, totalCount);

    paginationContainer.innerHTML = `
        <button class="btn-secondary" onclick="goToStudentPage(${currentStudentPage - 1})" ${currentStudentPage === 1 ? 'disabled' : ''} style="padding: 0.5rem 1rem; ${currentStudentPage === 1 ? 'opacity: 0.5; cursor: not-allowed;' : ''}">
            <i data-lucide="chevron-left" style="width: 16px; height: 16px;"></i>
        </button>
        <span style="color: #64748b; font-size: 0.875rem;">
            ${startIndex}-${endIndex} of ${totalCount}
        </span>
        <button class="btn-secondary" onclick="goToStudentPage(${currentStudentPage + 1})" ${currentStudentPage === totalStudentPages ? 'disabled' : ''} style="padding: 0.5rem 1rem; ${currentStudentPage === totalStudentPages ? 'opacity: 0.5; cursor: not-allowed;' : ''}">
            <i data-lucide="chevron-right" style="width: 16px; height: 16px;"></i>
        </button>
    `;
    // Initialize icons only within the pagination container (much faster than full document)
    if (typeof lucide !== 'undefined') {
        lucide.createIcons({ nodes: [paginationContainer] });
    }
}

// Navigate to specific student page
function goToStudentPage(page) {
    if (page < 1 || page > totalStudentPages) return;
    currentStudentPage = page;
    loadStudents();
    // Scroll to top of table
    const tableWrapper = document.querySelector('.students-table-wrapper') || document.querySelector('.table-wrapper');
    if (tableWrapper) {
        tableWrapper.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
}

// Reset pagination when filters change
function resetPagination() {
    currentStudentPage = 1;
}

// Render mobile student cards
function renderMobileStudentCards(students) {
    const mobileCardsContainer = document.getElementById('mobileStudentCards');
    if (!mobileCardsContainer) return;

    if (students.length === 0) {
        mobileCardsContainer.innerHTML = `
            <div style="text-align: center; padding: 3rem 1rem; color: #94a3b8;">
                <i data-lucide="users" style="width: 48px; height: 48px; margin-bottom: 1rem;"></i>
                <div style="font-size: 1.125rem; font-weight: 600; margin-bottom: 0.5rem;">${t('admin.empty.table')}</div>
                <div style="font-size: 0.875rem;">${t('admin.empty.hint')}</div>
            </div>
        `;
    } else {
        mobileCardsContainer.innerHTML = students.map(student => {
            // Create avatar HTML - use photo if available, otherwise initials
            const mobileAvatarHTML = student.photoUrl
                ? `<div class="mobile-card-avatar" style="background: none; padding: 0; overflow: hidden;">
                       <img src="${student.photoUrl}" alt="${student.firstName}" style="width: 100%; height: 100%; object-fit: cover; border-radius: 50%;">
                   </div>`
                : `<div class="mobile-card-avatar">${student.firstName[0]}${student.lastName[0]}</div>`;

            return `
            <div class="mobile-student-card">
                <div class="mobile-card-header">
                    ${mobileAvatarHTML}
                    <div class="mobile-card-info">
                        <div class="mobile-card-name clickable" onclick="viewStudent('${student.id}')" style="cursor: pointer; color: #d97706;" onmouseover="this.style.textDecoration='underline'" onmouseout="this.style.textDecoration='none'">${student.firstName} ${student.lastName}</div>
                        <div class="mobile-card-meta">${student.studentCode ? `${student.studentCode} • ` : ''}${student.age === null || student.age === undefined ? '' : `${escapeHtml(student.age)} ${t('common.years')} • `}${student.coach}</div>
                    </div>
                    <span class="mobile-card-status ${student.status}">${translateStatus(student.status)}</span>
                </div>
                
                <div class="mobile-card-details">
                    <div class="mobile-card-detail">
                        <div class="mobile-card-detail-label">${t('admin.table.branch')}</div>
                        <div class="mobile-card-detail-value">${i18n.translateBranchName(student.branch)}</div>
                    </div>
                    <div class="mobile-card-detail">
                        <div class="mobile-card-detail-label">${t('admin.table.level')}</div>
                        <div class="mobile-card-detail-value">${t('admin.studentCard.level', { level: student.currentLevel })}</div>
                    </div>
                    <div class="mobile-card-detail">
                        <div class="mobile-card-detail-label">${t('admin.table.razryad')}</div>
                        <div class="mobile-card-detail-value">${translateRazryad(student.razryad || 'None')}</div>
                    </div>
                    <div class="mobile-card-detail">
                        <div class="mobile-card-detail-label">${t('admin.modals.edit.currentLesson')}</div>
                        <div class="mobile-card-detail-value">${student.currentLesson || '-'}</div>
                    </div>
                    <div class="mobile-card-detail">
                        <div class="mobile-card-detail-label">${t('admin.table.rating')}</div>
                        <div class="mobile-card-detail-value">${renderStudentRatingCell(student.id)}</div>
                    </div>
                    <div class="mobile-card-detail mobile-card-detail-full">
                        <div class="mobile-card-detail-label">${t('admin.table.schedule')}</div>
                        <div class="mobile-card-detail-value">${renderStudentScheduleCell(student.id)}</div>
                    </div>
                </div>
                
                <div class="mobile-card-actions">
                    <button class="mobile-card-action-btn" onclick="viewStudent('${student.id}')">
                        <i data-lucide="eye" style="width: 18px; height: 18px;"></i>
                        ${t('admin.studentCard.view')}
                    </button>
                    <button class="mobile-card-action-btn primary" onclick="editStudent('${student.id}')">
                        <i data-lucide="edit" style="width: 18px; height: 18px;"></i>
                        ${t('admin.studentCard.edit')}
                    </button>
                    <button class="mobile-card-action-btn danger" onclick="deleteStudentConfirm('${student.id}')">
                        <i data-lucide="trash-2" style="width: 18px; height: 18px;"></i>
                    </button>
                </div>
            </div>`;
        }).join('');
    }

    // Note: lucide.createIcons() is called by parent loadStudents() function
    // to avoid duplicate icon initialization
}

// Setup event listeners
function setupEventListeners() {
    const ratingSortHeader = document.getElementById('ratingSortHeader');
    if (ratingSortHeader) {
        ratingSortHeader.addEventListener('click', toggleStudentRatingSort);
        ratingSortHeader.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                toggleStudentRatingSort();
            }
        });
    }

    // Filter change listeners
    document.getElementById('statusFilter').addEventListener('change', (e) => {
        currentFilters.status = e.target.value;
        loadStudents();
    });

    document.getElementById('branchFilter').addEventListener('change', (e) => {
        currentFilters.branch = e.target.value;
        loadStudents();
    });

    document.getElementById('coachFilter').addEventListener('change', (e) => {
        currentFilters.coach = e.target.value;
        loadStudents();
    });

    document.getElementById('levelFilter').addEventListener('change', (e) => {
        currentFilters.level = e.target.value;
        loadStudents();
    });

    document.getElementById('amocrmFilter').addEventListener('change', (e) => {
        currentFilters.amocrm = e.target.value;
        loadStudents();
    });

    // Search input listener with debouncing
    let searchTimeout;
    const searchInput = document.getElementById('searchInput');
    const clearSearchBtn = document.getElementById('clearSearch');

    searchInput.addEventListener('input', (e) => {
        clearTimeout(searchTimeout);

        // Show/hide clear button
        if (e.target.value) {
            clearSearchBtn.style.display = 'block';
        } else {
            clearSearchBtn.style.display = 'none';
        }

        searchTimeout = setTimeout(() => {
            currentFilters.search = e.target.value;
            loadStudents();
        }, 300);
    });

    // Clear search button
    clearSearchBtn.addEventListener('click', () => {
        searchInput.value = '';
        clearSearchBtn.style.display = 'none';
        currentFilters.search = '';
        loadStudents();
    });

    // Mobile menu toggle
    const menuToggle = document.getElementById('menuToggle');
    const sidebar = document.querySelector('.sidebar');
    if (menuToggle) {
        menuToggle.addEventListener('click', () => {
            sidebar.classList.toggle('mobile-open');
        });
    }

    // Navigation items
    document.querySelectorAll('.nav-item').forEach(item => {
        item.addEventListener('click', function(e) {
            // Remove active class from all items
            document.querySelectorAll('.nav-item').forEach(i => i.classList.remove('active'));
            // Add active class to clicked item
            this.classList.add('active');
        });
    });
}

// View student profile
function viewStudent(studentId) {
    localStorage.setItem('selectedStudentId', studentId);
    window.location.href = 'student.html';
}

// Note: editStudent, addNewStudent, and deleteStudentConfirm are defined in crud-handlers.js

// Add new student (placeholder for legacy code)
function addNewStudentLegacy() {
    showToast(t('admin.alert.addStudent'), 'info');
}

// Export data (placeholder)
function exportData() {
    showToast(t('admin.alert.export'), 'info');
}

// Reset all filters
function resetFilters() {
    currentFilters = {
        status: 'all',
        branch: 'all',
        coach: 'all',
        level: 'all',
        amocrm: 'all',
        search: ''
    };

    document.getElementById('statusFilter').value = 'all';
    document.getElementById('branchFilter').value = 'all';
    document.getElementById('coachFilter').value = 'all';
    document.getElementById('levelFilter').value = 'all';
    document.getElementById('amocrmFilter').value = 'all';
    document.getElementById('searchInput').value = '';

    loadStudents();
}

// Show different sections
function showSection(section) {
    console.log(`Switching to ${section} section...`);

    if (section === 'students') {
        switchToSection('students');
        // Clear branch selection when returning to students
        currentlySelectedBranch = null;
        updateBranchDropdownSelection();
    } else if (section === 'branches') {
        // Show branches list view
        showBranchesListView();
    } else if (section === 'coaches') {
        // Show coaches list view
        showCoachesListView();
    } else if (section === 'attendance') {
        // Show attendance management
        showAttendanceManagement();
    } else if (section === 'statusHistory') {
        // Show status history
        switchToSection('statusHistory');
        loadStatusHistory();
    } else if (section === 'sessions') {
        // Show user sessions
        switchToSection('sessions');
        loadSessionUsers();
        loadSessions();
    } else if (section === 'userActivity') {
        // Show user activity analytics
        switchToSection('userActivity');
        loadUserActivityUsers();
    } else if (section === 'settings' || section === 'moreMenu') {
        switchToSection('moreMenu');
        // Re-initialize lucide icons for the more menu
        if (typeof lucide !== 'undefined') {
            lucide.createIcons();
        }
    } else if (section === 'ratings') {
        // Wire to handler so data loads (used by deep-link/hash routing too)
        if (typeof showRatingsManagement === 'function') {
            showRatingsManagement(false);
        } else {
            switchToSection('ratings');
        }
    } else if (section === 'appAccess') {
        if (typeof showAppAccessManagement === 'function') {
            showAppAccessManagement();
        }
    } else if (section === 'manageCoaches') {
        if (typeof showCoachesManagement === 'function') {
            showCoachesManagement();
        }
    } else if (section === 'manageBranches') {
        if (typeof showBranchesManagement === 'function') {
            showBranchesManagement();
        }
    } else if (section === 'dataManagement') {
        if (typeof showDataManagement === 'function') {
            showDataManagement();
        }
    } else if (section === 'coachActivity') {
        switchToSection('coachActivity');
        initCoachActivity();
    } else if (section === 'tournamentsAdmin') {
        if (typeof showTournamentManagement === 'function') {
            showTournamentManagement();
        }
    } else if (section === 'articlesAdmin') {
        if (typeof showArticlesManagement === 'function') {
            showArticlesManagement();
        }
    }

    // Update mobile bottom nav active state
    updateMobileBottomNav(section);

    // Close mobile menu if open
    closeMobileMenu();
}

// Show branches list view
function showBranchesListView(updateHash = true) {
    // Hide all sections
    document.querySelectorAll('.content-section').forEach(section => {
        section.classList.remove('active');
    });
    
    // Show a temporary branches list view or create one
    let branchesListSection = document.getElementById('branchesListSection');
    
    if (!branchesListSection) {
        // Create branches list section dynamically
        const mainContent = document.querySelector('.main-content');
        const branchesHTML = `
            <div id="branchesListSection" class="content-section">
                <div class="header">
                    <h1 class="header-title" data-i18n="admin.sidebar.branches">Branches</h1>
                </div>
                
                <div class="stats-grid" style="margin-bottom: 2rem;">
                    <div class="stat-card">
                        <div class="stat-header">
                            <div>
                                <div class="stat-value">${branches.length}</div>
                                <div class="stat-label">Total Branches</div>
                            </div>
                            <div class="stat-icon blue">
                                <i data-lucide="building" style="width: 24px; height: 24px;"></i>
                            </div>
                        </div>
                    </div>
                </div>
                
                <div class="mobile-student-cards" id="mobileBranchCards">
                    ${branches.map(branch => `
                        <div class="mobile-student-card" onclick="viewBranch('${branch.name}')">
                            <div class="mobile-card-header">
                                <div class="mobile-card-avatar" style="background: linear-gradient(135deg, #3b82f6 0%, #1d4ed8 100%);">
                                    <i data-lucide="${branch.is_online ? 'globe' : 'building'}" style="width: 28px; height: 28px;"></i>
                                </div>
                                <div class="mobile-card-info">
                                    <div class="mobile-card-name">${i18n.translateBranchName(branch.name)}</div>
                                    <div class="mobile-card-meta">${branch.is_online ? i18n.translateBranchName(branch.name) : (branch.location || 'Almaty')}</div>
                                </div>
                                <span class="mobile-card-status active">${students.filter(s => s.branch === branch.name).length} students</span>
                            </div>
                            ${branch.is_online ? '' : `
                            <div class="mobile-card-details">
                                <div class="mobile-card-detail">
                                    <div class="mobile-card-detail-label">Phone</div>
                                    <div class="mobile-card-detail-value">${branch.phone || '+7 (700) 123-45-67'}</div>
                                </div>
                                <div class="mobile-card-detail">
                                    <div class="mobile-card-detail-label">Email</div>
                                    <div class="mobile-card-detail-value">${branch.email || 'branch@chessempire.kz'}</div>
                                </div>
                            </div>
                            `}
                        </div>
                    `).join('')}
                </div>
            </div>
        `;
        
        mainContent.insertAdjacentHTML('beforeend', branchesHTML);
        branchesListSection = document.getElementById('branchesListSection');
        lucide.createIcons();
    }

    branchesListSection.classList.add('active');

    // Update URL hash for browser history
    if (updateHash) {
        history.pushState({ section: 'branchesList' }, '', '#branchesList');
    }
}

// Show coaches list view
function showCoachesListView(updateHash = true) {
    // Hide all sections
    document.querySelectorAll('.content-section').forEach(section => {
        section.classList.remove('active');
    });

    // Show a temporary coaches list view or create one
    let coachesListSection = document.getElementById('coachesListSection');

    if (!coachesListSection) {
        // Create coaches list section dynamically
        const mainContent = document.querySelector('.main-content');
        coachesListSection = createCoachesListSection(mainContent);
    }

    // Refresh coaches display with current data
    refreshCoachesListView();
    coachesListSection.classList.add('active');

    // Update URL hash for browser history
    if (updateHash) {
        history.pushState({ section: 'coachesList' }, '', '#coachesList');
    }
}

// Create coaches list section HTML structure
function createCoachesListSection(mainContent) {
    const coachesHTML = `
        <div id="coachesListSection" class="content-section">
            <div class="header">
                <h1 class="header-title" data-i18n="admin.sidebar.coaches">Coaches</h1>
            </div>

            <div class="stats-grid" style="margin-bottom: 2rem;">
                <div class="stat-card">
                    <div class="stat-header">
                        <div>
                            <div class="stat-value" id="coachesListCount">0</div>
                            <div class="stat-label">Total Coaches</div>
                        </div>
                        <div class="stat-icon amber">
                            <i data-lucide="award" style="width: 24px; height: 24px;"></i>
                        </div>
                    </div>
                </div>
            </div>

            <div class="mobile-student-cards" id="mobileCoachCards">
                <!-- Coaches will be loaded here -->
            </div>
        </div>
    `;

    mainContent.insertAdjacentHTML('beforeend', coachesHTML);
    lucide.createIcons();
    return document.getElementById('coachesListSection');
}

// Refresh coaches list view with current data
function refreshCoachesListView() {
    const coachesListCount = document.getElementById('coachesListCount');
    const mobileCoachCards = document.getElementById('mobileCoachCards');

    if (!mobileCoachCards) return;

    // Safely access global arrays
    const coachesArray = window.coaches || [];
    const studentsArray = window.students || [];

    // Update count
    if (coachesListCount) {
        coachesListCount.textContent = coachesArray.length;
    }

    // Render coaches cards
    if (coachesArray.length === 0) {
        mobileCoachCards.innerHTML = `
            <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 3rem; color: #94a3b8;">
                <i data-lucide="users" style="width: 64px; height: 64px; margin-bottom: 1rem;"></i>
                <p style="font-size: 1.25rem; font-weight: 500; margin: 0;">${t('admin.coaches.noCoaches') || 'No coaches found'}</p>
                <p style="font-size: 0.95rem; margin: 0.5rem 0 0;">${t('admin.coaches.loadingData') || 'Coaches data is loading...'}</p>
            </div>
        `;
        lucide.createIcons();
        return;
    }

    mobileCoachCards.innerHTML = `<div class="coach-cards-grid">${coachesArray.map(coach => {
        const coachFullName = `${coach.firstName} ${coach.lastName}`;
        const studentCount = studentsArray.filter(s => s.coach === coachFullName && s.status === 'active').length;

        // Avatar: photo or initials fallback
        const avatarContent = coach.photoUrl
            ? `<img src="${coach.photoUrl}" alt="${coach.firstName}" style="width: 100%; height: 100%; object-fit: cover; border-radius: 50%;">`
            : `${coach.firstName[0]}${coach.lastName[0]}`;

        // Bio: truncate or show placeholder
        const bioText = coach.bio
            ? coach.bio
            : t('admin.coaches.defaultBio') || 'Chess coach at Chess Empire';

        // Social links HTML - only show if URLs exist
        let socialsHTML = '';
        if (coach.instagramUrl || coach.whatsappUrl) {
            socialsHTML = `<div class="mobile-coach-socials">`;
            if (coach.instagramUrl) {
                socialsHTML += `
                    <a href="${coach.instagramUrl}" target="_blank" rel="noopener noreferrer"
                       class="mobile-coach-social-btn instagram" onclick="event.stopPropagation();">
                        <i data-lucide="instagram"></i>
                        Instagram
                    </a>`;
            }
            if (coach.whatsappUrl) {
                socialsHTML += `
                    <a href="${coach.whatsappUrl}" target="_blank" rel="noopener noreferrer"
                       class="mobile-coach-social-btn whatsapp" onclick="event.stopPropagation();">
                        <i data-lucide="message-circle"></i>
                        WhatsApp
                    </a>`;
            }
            socialsHTML += `</div>`;
        }

        return `
            <div class="mobile-coach-card" onclick="navigateToCoachProfile('${coach.id}')">
                <div class="mobile-coach-header">
                    <div class="mobile-coach-avatar">
                        ${avatarContent}
                    </div>
                    <div class="mobile-coach-info">
                        <div class="mobile-coach-name">${coachFullName}</div>
                        <div class="mobile-coach-branch-badge">
                            <i data-lucide="map-pin"></i>
                            ${i18n.translateBranchName(coach.branch || t('admin.coaches.unassigned') || 'Unassigned')}
                        </div>
                    </div>
                    <button class="mobile-coach-edit-btn" onclick="event.stopPropagation(); navigateToCoachProfile('${coach.id}', true);" title="${t('coach.edit') || 'Edit'}">
                        <i data-lucide="edit"></i>
                    </button>
                </div>

                <div class="mobile-coach-bio">${bioText}</div>

                <div class="mobile-coach-stats">
                    <div class="mobile-coach-stat">
                        <div class="mobile-coach-stat-value">${studentCount}</div>
                        <div class="mobile-coach-stat-label">${t('admin.coaches.students') || 'Students'}</div>
                    </div>
                </div>

                <div class="mobile-coach-contacts">
                    ${coach.phone ? `
                        <div class="mobile-coach-contact">
                            <i data-lucide="phone"></i>
                            ${coach.phone}
                        </div>
                    ` : ''}
                    ${coach.email ? `
                        <div class="mobile-coach-contact">
                            <i data-lucide="mail"></i>
                            ${coach.email}
                        </div>
                    ` : ''}
                </div>

                ${socialsHTML}
            </div>
        `;
    }).join('')}</div>`;

    lucide.createIcons();
}

// Update mobile bottom navigation active state
function updateMobileBottomNav(activeSection) {
    const moreSubSections = ['userActivity', 'statusHistory', 'sessions', 'ratings', 'coachActivity', 'coachKpi', 'moreMenu', 'appAccess', 'manageCoaches', 'manageBranches', 'dataManagement', 'tournamentsAdmin', 'articlesAdmin'];
    const effectiveSection = moreSubSections.includes(activeSection) ? 'settings' : activeSection;
    
    const mobileNavItems = document.querySelectorAll('.mobile-nav-item');
    mobileNavItems.forEach(item => {
        const itemSection = item.getAttribute('data-section');
        if (itemSection === effectiveSection) {
            item.classList.add('active');
        } else {
            item.classList.remove('active');
        }
    });
}

// Track currently selected branch
let currentlySelectedBranch = null;

// View branch inline (replaced redirect)
function viewBranch(branchName) {
    // Find branch data
    const branch = branches.find(b => b.name === branchName);
    if (!branch) return;

    // Switch to branch section
    switchToSection('branch');

    // Load branch data
    loadBranchView(branch);

    // Update selected branch tracking
    currentlySelectedBranch = branchName;

    // Update dropdown item highlighting
    updateBranchDropdownSelection();

    // Keep dropdown open - removed auto-close behavior
    // User can click elsewhere or click Branches button again to close
}

// Populate branch dropdown
function populateBranchDropdown() {
    const dropdown = document.getElementById('branchDropdown');

    const dropdownHTML = branches.map(branch => {
        const studentCount = students.filter(s => s.branch === branch.name && s.status === 'active').length;
        const displayName = i18n.translateBranchName(branch.name);
        return `
            <div class="dropdown-item" data-branch-name="${branch.name}" onclick="event.stopPropagation(); viewBranch('${branch.name}')">
                <i data-lucide="map-pin" class="dropdown-item-icon"></i>
                <span class="dropdown-item-text">${displayName}</span>
                <span style="font-size: 0.75rem; color: #94a3b8;">${studentCount}</span>
            </div>
        `;
    }).join('');

    dropdown.innerHTML = dropdownHTML;
    lucide.createIcons();
}

// Update branch dropdown selection highlighting
function updateBranchDropdownSelection() {
    // Remove 'selected' class from all dropdown items
    document.querySelectorAll('.dropdown-item').forEach(item => {
        item.classList.remove('selected');
    });

    // Add 'selected' class to current branch
    if (currentlySelectedBranch) {
        const selectedItem = document.querySelector(`.dropdown-item[data-branch-name="${currentlySelectedBranch}"]`);
        if (selectedItem) {
            selectedItem.classList.add('selected');
        }
    }
}

// Toggle branch dropdown
function toggleBranchDropdown(event) {
    event.stopPropagation();

    const navItem = event.currentTarget;
    const dropdown = document.getElementById('branchDropdown');

    // Toggle classes
    navItem.classList.toggle('dropdown-open');
    dropdown.classList.toggle('open');

    // Close dropdown when clicking outside
    if (dropdown.classList.contains('open')) {
        document.addEventListener('click', closeBranchDropdownOutside);
    } else {
        document.removeEventListener('click', closeBranchDropdownOutside);
    }
}

// Close dropdown when clicking outside
function closeBranchDropdownOutside(event) {
    const dropdown = document.getElementById('branchDropdown');
    const navItem = document.querySelector('.nav-item-with-dropdown');

    if (!dropdown.contains(event.target) && !navItem.contains(event.target)) {
        navItem.classList.remove('dropdown-open');
        dropdown.classList.remove('open');
        document.removeEventListener('click', closeBranchDropdownOutside);
    }
}

// Switch between sections with animation
function switchToSection(sectionName, updateHash = true) {
    // Hide all sections
    document.querySelectorAll('.content-section').forEach(section => {
        section.classList.remove('active');
    });

    // Show selected section
    const targetSection = document.getElementById(`${sectionName}Section`);
    if (targetSection) {
        // Small delay for smooth transition
        setTimeout(() => {
            targetSection.classList.add('active');
            lucide.createIcons();
        }, 50);
    }

    // Update nav items
    document.querySelectorAll('.nav-item').forEach(item => {
        item.classList.remove('active');
    });

    // Clear selections when returning to Students
    if (sectionName === 'students') {
        currentlySelectedBranch = null;
        currentlySelectedCoach = null;
        updateBranchDropdownSelection();
        updateCoachDropdownSelection();
    }

    // Update URL hash for browser history (allows back button to work correctly)
    if (updateHash) {
        history.pushState({ section: sectionName }, '', `#${sectionName}`);
    }
}

// Load branch view with all data
let branchCharts = {};
let currentBranchStudents = [];
let currentLevelFilter = null;
let currentAgeFilter = null;

// Age groups for Age Distribution chart
const AGE_GROUPS = [
    { label: '5-6', min: 5, max: 6 },
    { label: '7-8', min: 7, max: 8 },
    { label: '9-10', min: 9, max: 10 },
    { label: '11-12', min: 11, max: 12 },
    { label: '13-14', min: 13, max: 14 },
    { label: '15-16', min: 15, max: 16 },
    { label: '17+', min: 17, max: 99 }
];

function loadBranchView(branch) {
    // Reset filters when loading new branch
    currentLevelFilter = null;
    currentAgeFilter = null;

    // Get students and coaches for this branch
    const branchStudents = students.filter(s => s.branch === branch.name);
    const branchCoaches = coaches.filter(c => c.branch === branch.name);

    // Filter for active students only (exclude 'left' and 'frozen' for charts/tables)
    const activeStudentsOnly = branchStudents.filter(s => s.status === 'active');

    // Store active branch students globally for filtering (Level and Age charts)
    currentBranchStudents = activeStudentsOnly;

    // Update header
    document.getElementById('branchViewName').textContent = i18n.translateBranchName(branch.name);
    document.getElementById('branchViewLocation').textContent = i18n.translateBranchLocation(branch.location);
    document.getElementById('branchViewPhone').textContent = branch.phone;
    document.getElementById('branchViewEmail').textContent = branch.email;

    // Update statistics (use all students for total count, active for avgLevel)
    const activeStudentsCount = branchStudents.filter(s => s.status === 'active').length;
    const avgLevel = activeStudentsOnly.length > 0
        ? (activeStudentsOnly.reduce((sum, s) => sum + s.currentLevel, 0) / activeStudentsOnly.length).toFixed(1)
        : 0;

    document.getElementById('branchTotalStudents').textContent = branchStudents.length;
    document.getElementById('branchActiveStudents').textContent = activeStudentsCount;
    document.getElementById('branchTotalCoaches').textContent = branchCoaches.length;
    document.getElementById('branchAvgLevel').textContent = avgLevel;

    // Load coaches list (show all students per coach)
    loadBranchCoaches(branchCoaches, branchStudents);

    // Load students list (active students only for Level Distribution)
    loadBranchStudents(activeStudentsOnly);

    // Update students list heading with count (active only)
    updateStudentsListHeading(null, activeStudentsOnly.length);

    // Load charts (active students only)
    loadBranchCharts(activeStudentsOnly);

    // Load age students list (active students only)
    loadAgeStudents(activeStudentsOnly);
    updateAgeStudentsHeading(null, activeStudentsOnly.length);

    // Refresh lucide icons for dynamically added elements
    lucide.createIcons();
}

// Load branch coaches list
function loadBranchCoaches(branchCoaches, branchStudents) {
    const coachesList = document.getElementById('branchCoachesList');

    if (branchCoaches.length === 0) {
        coachesList.innerHTML = `<div style="text-align: center; color: #94a3b8; padding: 2rem;">${t('branch.noCoaches')}</div>`;
        return;
    }

    coachesList.innerHTML = branchCoaches.map(coach => {
        const coachStudents = branchStudents.filter(s =>
            s.coach === `${coach.firstName} ${coach.lastName}`
        );
        return `
            <div class="branch-coach-item">
                <div class="branch-coach-avatar">${coach.firstName[0]}${coach.lastName[0]}</div>
                <div class="branch-coach-info">
                    <div class="branch-coach-name">${coach.firstName} ${coach.lastName}</div>
                    <div class="branch-coach-meta">${coach.email}</div>
                </div>
                <div class="branch-coach-count">${t('branch.coachCount', { count: coachStudents.length })}</div>
            </div>
        `;
    }).join('');
}

// Load branch students list
function loadBranchStudents(branchStudents) {
    const studentsList = document.getElementById('branchStudentsList');

    if (branchStudents.length === 0) {
        studentsList.innerHTML = `<div style="text-align: center; color: #94a3b8; padding: 2rem;">${t('branch.noStudents')}</div>`;
        return;
    }

    studentsList.innerHTML = branchStudents.map(student => {
        return `
            <div class="branch-student-item" onclick="viewStudent('${student.id}')">
                <div class="branch-student-avatar">${student.firstName[0]}${student.lastName[0]}</div>
                <div class="branch-student-info">
                    <div class="branch-student-name">${student.firstName} ${student.lastName}</div>
                    <div class="branch-student-meta">${t('branch.studentMeta', { age: student.age, coach: student.coach })}</div>
                </div>
                <div class="branch-student-level">${t('branch.studentLevel', { level: student.currentLevel })}</div>
            </div>
        `;
    }).join('');
}

// Filter students by level (called when clicking chart bar)
function filterStudentsByLevel(level) {
    if (currentLevelFilter === level) {
        // Click same level again = reset to all students
        currentLevelFilter = null;
        loadBranchStudents(currentBranchStudents);
        updateStudentsListHeading(null, currentBranchStudents.length);
        highlightChartBar(null);
    } else {
        // Filter by selected level
        currentLevelFilter = level;
        const filtered = currentBranchStudents.filter(s => s.currentLevel === level);
        loadBranchStudents(filtered);
        updateStudentsListHeading(level, filtered.length);
        highlightChartBar(level);
    }
}

// Update students list heading based on filter
function updateStudentsListHeading(level, count) {
    // Find the heading span in the same card as branchStudentsList
    const studentsListContainer = document.getElementById('branchStudentsList');
    if (!studentsListContainer) return;

    const parentCard = studentsListContainer.closest('.branch-card');
    if (!parentCard) return;

    const headingSpan = parentCard.querySelector('.card-title-inline span');
    if (headingSpan) {
        const countText = count !== undefined ? ` (${count})` : '';
        if (level === null) {
            headingSpan.textContent = t('branch.students') + countText;
        } else {
            headingSpan.textContent = (t('branch.studentsAtLevel', { level }) || `${t('branch.studentLevel', { level })}`) + countText;
        }
    }
}

// Highlight selected bar in level chart
function highlightChartBar(selectedLevel) {
    if (!branchCharts.level) return;

    const baseColors = [
        '#e0f2fe', '#bfdbfe', '#93c5fd', '#60a5fa',
        '#3b82f6', '#2563eb', '#1d4ed8', '#1e40af'
    ];

    const newColors = baseColors.map((color, index) => {
        if (selectedLevel === null) return color; // Reset all
        return (index + 1 === selectedLevel) ? color : `${color}40`; // Fade unselected
    });

    branchCharts.level.data.datasets[0].backgroundColor = newColors;
    branchCharts.level.update();
}

// Load age students list
function loadAgeStudents(studentsToShow) {
    const container = document.getElementById('ageStudentsList');
    if (!container) return;

    if (studentsToShow.length === 0) {
        container.innerHTML = `<div class="empty-state">${t('branch.noStudents')}</div>`;
        return;
    }

    container.innerHTML = studentsToShow.map(student => {
        const age = calculateAge(student.dateOfBirth) || student.age || '?';
        return `
            <div class="branch-student-item" onclick="viewStudent('${student.id}')">
                <div class="branch-student-avatar">${student.firstName[0]}${student.lastName[0]}</div>
                <div class="branch-student-info">
                    <div class="branch-student-name">${student.firstName} ${student.lastName}</div>
                    <div class="branch-student-meta">${t('branch.studentMeta', { age, coach: student.coach })}</div>
                </div>
                <div class="branch-student-level">${t('branch.studentLevel', { level: student.currentLevel })}</div>
            </div>
        `;
    }).join('');
}

// Filter students by age group (called when clicking age chart bar)
function filterStudentsByAge(groupIndex) {
    const group = AGE_GROUPS[groupIndex];

    if (currentAgeFilter === groupIndex) {
        // Click same age group again = reset to all students
        currentAgeFilter = null;
        loadAgeStudents(currentBranchStudents);
        updateAgeStudentsHeading(null, currentBranchStudents.length);
        highlightAgeChartBar(null);
    } else {
        // Filter by selected age group
        currentAgeFilter = groupIndex;
        const filtered = currentBranchStudents.filter(s => {
            const age = calculateAge(s.dateOfBirth) || s.age;
            return age >= group.min && age <= group.max;
        });
        loadAgeStudents(filtered);
        updateAgeStudentsHeading(group.label, filtered.length);
        highlightAgeChartBar(groupIndex);
    }
}

// Update age students list heading based on filter
function updateAgeStudentsHeading(ageGroup, count) {
    const heading = document.getElementById('ageStudentsHeading');
    if (!heading) return;

    const countText = count !== undefined ? ` (${count})` : '';

    if (ageGroup === null) {
        heading.textContent = t('branch.students') + countText;
    } else {
        heading.textContent = (t('branch.studentsAtAge', { age: ageGroup }) || `Age ${ageGroup} Students`) + countText;
    }
}

// Highlight selected bar in age chart
function highlightAgeChartBar(selectedIndex) {
    if (!branchCharts.age) return;

    const baseColors = [
        '#dcfce7', '#bbf7d0', '#86efac', '#4ade80',
        '#22c55e', '#16a34a', '#15803d'
    ];

    const newColors = baseColors.map((color, index) => {
        if (selectedIndex === null) return color; // Reset all
        return index === selectedIndex ? color : `${color}40`; // Fade unselected
    });

    branchCharts.age.data.datasets[0].backgroundColor = newColors;
    branchCharts.age.update();
}

// Load branch charts
function loadBranchCharts(branchStudents) {
    // Destroy existing charts
    if (branchCharts.razryad) {
        branchCharts.razryad.destroy();
    }
    if (branchCharts.level) {
        branchCharts.level.destroy();
    }

    // Load Razryad Chart
    const razryadCounts = {
        KMS: 0,
        '1st': 0,
        '2nd': 0,
        '3rd': 0,
        '4th': 0,
        None: 0
    };

    branchStudents.forEach(student => {
        const razryad = student.razryad || 'None';
        if (razryadCounts[razryad] !== undefined) {
            razryadCounts[razryad]++;
        }
    });

    // Calculate total students (including all categories)
    const totalStudents = razryadCounts.KMS + razryadCounts['1st'] +
                          razryadCounts['2nd'] + razryadCounts['3rd'] +
                          razryadCounts['4th'] + razryadCounts.None;

    // Update the count display
    const branchRazryadCountElement = document.getElementById('branchRazryadCount');
    if (branchRazryadCountElement) {
        branchRazryadCountElement.textContent = `(${totalStudents})`;
    }

    const razryadCtx = document.getElementById('branchRazryadChart');
    const razryadLabels = t('branch.chart.razryadLabels');
    const razryadData = [
        razryadCounts.KMS,
        razryadCounts['1st'],
        razryadCounts['2nd'],
        razryadCounts['3rd'],
        razryadCounts['4th'],
        razryadCounts.None
    ];

    branchCharts.razryad = new Chart(razryadCtx, {
        type: 'doughnut',
        data: {
            labels: razryadLabels,
            datasets: [{
                data: razryadData,
                backgroundColor: [
                    '#d97706',  // KMS - amber
                    '#3b82f6',  // 1st - blue
                    '#10b981',  // 2nd - green
                    '#8b5cf6',  // 3rd - purple
                    '#ec4899',  // 4th - pink
                    '#94a3b8'   // None - gray
                ],
                borderWidth: 0
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    position: 'bottom',
                    labels: {
                        padding: 12,
                        font: {
                            size: 11,
                            family: "'Inter', sans-serif"
                        },
                        usePointStyle: true,
                        pointStyle: 'circle'
                    }
                },
                tooltip: {
                    callbacks: {
                        label: (context) => {
                            const value = context.parsed || 0;
                            const total = razryadData.reduce((sum, val) => sum + val, 0);
                            const percent = total > 0 ? ((value / total) * 100).toFixed(1) : 0;
                            const label = razryadLabels[context.dataIndex] || '';
                            return t('branch.chart.tooltipWithPercent', {
                                label,
                                value,
                                percent
                            });
                        }
                    }
                }
            }
        }
    });

    // Load Level Chart
    const levelCounts = {
        1: 0, 2: 0, 3: 0, 4: 0,
        5: 0, 6: 0, 7: 0, 8: 0
    };

    branchStudents.forEach(student => {
        if (levelCounts[student.currentLevel] !== undefined) {
            levelCounts[student.currentLevel]++;
        }
    });

    const levelCtx = document.getElementById('branchLevelChart');
    const levelLabels = Array.from({ length: 8 }, (_, index) => t('branch.chart.levelLabel', { level: index + 1 }));
    const levelData = Object.values(levelCounts);

    branchCharts.level = new Chart(levelCtx, {
        type: 'bar',
        data: {
            labels: levelLabels,
            datasets: [{
                label: t('branch.chart.studentsLabel'),
                data: levelData,
                backgroundColor: [
                    '#e0f2fe',
                    '#bfdbfe',
                    '#93c5fd',
                    '#60a5fa',
                    '#3b82f6',
                    '#2563eb',
                    '#1d4ed8',
                    '#1e40af'
                ],
                borderRadius: 6,
                borderSkipped: false
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            onClick: (event, elements) => {
                if (elements.length > 0) {
                    const levelIndex = elements[0].index;
                    const level = levelIndex + 1; // Levels are 1-8
                    filterStudentsByLevel(level);
                }
            },
            onHover: (event, elements) => {
                event.native.target.style.cursor = elements.length ? 'pointer' : 'default';
            },
            plugins: {
                legend: {
                    display: false
                },
                tooltip: {
                    callbacks: {
                        label: (context) => t('branch.chart.tooltip', { count: context.parsed.y })
                    }
                }
            },
            scales: {
                y: {
                    beginAtZero: true,
                    ticks: {
                        stepSize: 1,
                        font: {
                            family: "'Inter', sans-serif",
                            size: 11
                        }
                    },
                    grid: {
                        color: '#f1f5f9'
                    }
                },
                x: {
                    ticks: {
                        font: {
                            family: "'Inter', sans-serif",
                            size: 11
                        }
                    },
                    grid: {
                        display: false
                    }
                }
            }
        }
    });

    // Load Age Distribution Chart
    if (branchCharts.age) {
        branchCharts.age.destroy();
    }

    // Count students per age group
    const ageCounts = AGE_GROUPS.map(group => {
        return branchStudents.filter(s => {
            const age = calculateAge(s.dateOfBirth) || s.age;
            return age >= group.min && age <= group.max;
        }).length;
    });

    const ageCtx = document.getElementById('branchAgeChart');
    if (ageCtx) {
        const ageLabels = AGE_GROUPS.map(g => g.label);

        branchCharts.age = new Chart(ageCtx, {
            type: 'bar',
            data: {
                labels: ageLabels,
                datasets: [{
                    label: t('branch.chart.studentsLabel'),
                    data: ageCounts,
                    backgroundColor: [
                        '#dcfce7',
                        '#bbf7d0',
                        '#86efac',
                        '#4ade80',
                        '#22c55e',
                        '#16a34a',
                        '#15803d'
                    ],
                    borderRadius: 6,
                    borderSkipped: false
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                onClick: (event, elements) => {
                    if (elements.length > 0) {
                        const groupIndex = elements[0].index;
                        filterStudentsByAge(groupIndex);
                    }
                },
                onHover: (event, elements) => {
                    event.native.target.style.cursor = elements.length ? 'pointer' : 'default';
                },
                plugins: {
                    legend: {
                        display: false
                    },
                    tooltip: {
                        callbacks: {
                            label: (context) => t('branch.chart.tooltip', { count: context.parsed.y })
                        }
                    }
                },
                scales: {
                    y: {
                        beginAtZero: true,
                        ticks: {
                            stepSize: 1,
                            font: {
                                family: "'Inter', sans-serif",
                                size: 11
                            }
                        },
                        grid: {
                            color: '#f1f5f9'
                        }
                    },
                    x: {
                        ticks: {
                            font: {
                                family: "'Inter', sans-serif",
                                size: 11
                            }
                        },
                        grid: {
                            display: false
                        }
                    }
                }
            }
        });
    }
}

// ============================================
// COACH FUNCTIONS
// ============================================

let currentlySelectedCoach = null;
let coachCharts = {};

// Populate coach dropdown
function populateCoachDropdown() {
    const dropdown = document.getElementById('coachDropdown');

    const dropdownHTML = coaches.map(coach => {
        const coachFullName = `${coach.firstName} ${coach.lastName}`;
        const studentCount = students.filter(s => s.coach === coachFullName && s.status === 'active').length;
        return `
            <div class="dropdown-item" data-coach-name="${coachFullName}" onclick="event.stopPropagation(); viewCoach('${coachFullName}')">
                <i data-lucide="user" class="dropdown-item-icon"></i>
                <div class="dropdown-item-text" style="display: flex; flex-direction: column; gap: 0.125rem; flex: 1;">
                    <div style="font-weight: 500;">${coach.firstName}</div>
                    <div style="font-weight: 500;">${coach.lastName}</div>
                </div>
                <span style="font-size: 0.75rem; color: #94a3b8; margin-left: auto;">${studentCount}</span>
            </div>
        `;
    }).join('');

    dropdown.innerHTML = dropdownHTML;
    lucide.createIcons();
}

// Toggle coach dropdown
function toggleCoachDropdown(event) {
    event.stopPropagation();

    const navItem = event.currentTarget;
    const dropdown = document.getElementById('coachDropdown');

    navItem.classList.toggle('dropdown-open');
    dropdown.classList.toggle('open');

    if (dropdown.classList.contains('open')) {
        document.addEventListener('click', closeCoachDropdownOutside);
    } else {
        document.removeEventListener('click', closeCoachDropdownOutside);
    }
}

// Close coach dropdown when clicking outside
function closeCoachDropdownOutside(event) {
    const dropdown = document.getElementById('coachDropdown');
    const navItem = document.querySelector('.nav-item-with-dropdown:has(+ #coachDropdown)');

    if (!dropdown.contains(event.target) && !navItem.contains(event.target)) {
        dropdown.classList.remove('open');
        navItem.classList.remove('dropdown-open');
        document.removeEventListener('click', closeCoachDropdownOutside);
    }
}

// Update coach dropdown selection highlighting
function updateCoachDropdownSelection() {
    document.querySelectorAll('#coachDropdown .dropdown-item').forEach(item => {
        item.classList.remove('selected');
    });

    if (currentlySelectedCoach) {
        const selectedItem = document.querySelector(`#coachDropdown .dropdown-item[data-coach-name="${currentlySelectedCoach}"]`);
        if (selectedItem) {
            selectedItem.classList.add('selected');
        }
    }
}

// Navigate to coach profile page
function navigateToCoachProfile(coachId, openEdit = false) {
    if (!coachId) {
        showToast(t('admin.coaches.notFound') || 'Coach not found', 'error');
        return;
    }
    localStorage.setItem('selectedCoachId', coachId);
    if (openEdit) {
        localStorage.setItem('openCoachEdit', 'true');
    }
    window.location.href = 'coach.html';
}

// View coach details (inline view in dashboard)
function viewCoach(coachFullName) {
    const coach = coaches.find(c => `${c.firstName} ${c.lastName}` === coachFullName);
    if (!coach) return;

    switchToSection('coach');
    loadCoachView(coach);
    populateCoachDropdown();  // Refresh sidebar counts to match current data

    currentlySelectedCoach = coachFullName;
    updateCoachDropdownSelection();
}

// Load coach view with data
function loadCoachView(coach) {
    const coachFullName = `${coach.firstName} ${coach.lastName}`;
    const coachStudents = students.filter(s => s.coach === coachFullName);
    const activeCoachStudents = coachStudents.filter(s => s.status === 'active');

    // Update header
    document.getElementById('coachViewName').textContent = coachFullName;
    document.getElementById('coachViewBranch').textContent = coach.branch;
    document.getElementById('coachViewPhone').textContent = coach.phone;
    document.getElementById('coachViewEmail').textContent = coach.email;

    // Calculate statistics (active students only for avgLevel and razryadники)
    const activeStudents = activeCoachStudents.length;
    const avgLevel = activeCoachStudents.length > 0
        ? (activeCoachStudents.reduce((sum, s) => sum + s.currentLevel, 0) / activeCoachStudents.length).toFixed(1)
        : 0;
    // Count active students with any razryad (excluding 'none' and null)
    const kmsStudents = activeCoachStudents.filter(s => s.razryad && s.razryad !== 'none' && s.razryad !== 'None').length;

    // Update statistics
    document.getElementById('coachTotalStudents').textContent = coachStudents.length;
    document.getElementById('coachActiveStudents').textContent = activeStudents;
    document.getElementById('coachAvgLevel').textContent = avgLevel;
    document.getElementById('coachKMSStudents').textContent = kmsStudents;

    loadCoachStudents(coachStudents);
    loadCoachCharts(activeCoachStudents);
}

// Load coach students list
function loadCoachStudents(coachStudents) {
    const studentsList = document.getElementById('coachStudentsList');

    if (coachStudents.length === 0) {
        studentsList.innerHTML = `<p style="text-align: center; color: #94a3b8; padding: 2rem;">${t('admin.coach.noStudents')}</p>`;
        return;
    }

    const studentsHTML = coachStudents.map(student => {
        const statusClass = student.status === 'active' ? 'success' : 'danger';
        const razryadDisplay = translateRazryad(student.razryad || 'None');

        return `
            <div class="branch-student-item" onclick="viewStudentProfile(${student.id})">
                <div class="branch-student-info">
                    <div class="branch-student-name">${student.firstName} ${student.lastName}</div>
                    <div class="branch-student-meta">
                        <span>${t('student.age')}: ${student.age}</span>
                        <span>•</span>
                        <span>${t('admin.studentCard.level', { level: student.currentLevel })}</span>
                        <span>•</span>
                        <span>${t('common.razryad')}: ${razryadDisplay}</span>
                    </div>
                </div>
                <span class="badge badge-${statusClass}">${translateStatus(student.status)}</span>
            </div>
        `;
    }).join('');

    studentsList.innerHTML = studentsHTML;
}

// Load coach charts
function loadCoachCharts(coachStudents) {
    // Destroy existing charts
    if (coachCharts.razryad) {
        coachCharts.razryad.destroy();
    }
    if (coachCharts.level) {
        coachCharts.level.destroy();
    }

    // Razryad Chart
    const razryadCounts = {
        KMS: 0, '1st': 0, '2nd': 0, '3rd': 0, '4th': 0, None: 0
    };

    coachStudents.forEach(student => {
        const razryad = student.razryad || 'None';
        if (razryadCounts[razryad] !== undefined) {
            razryadCounts[razryad]++;
        }
    });

    // Calculate total students (including all categories)
    const totalCoachStudents = razryadCounts.KMS + razryadCounts['1st'] +
                                razryadCounts['2nd'] + razryadCounts['3rd'] +
                                razryadCounts['4th'] + razryadCounts.None;

    // Update the count display
    const coachRazryadCountElement = document.getElementById('coachRazryadCount');
    if (coachRazryadCountElement) {
        coachRazryadCountElement.textContent = `(${totalCoachStudents})`;
    }

    const razryadCtx = document.getElementById('coachRazryadChart');
    const razryadLabels = t('branch.chart.razryadLabels');
    const razryadData = [
        razryadCounts.KMS,
        razryadCounts['1st'],
        razryadCounts['2nd'],
        razryadCounts['3rd'],
        razryadCounts['4th'],
        razryadCounts.None
    ];

    coachCharts.razryad = new Chart(razryadCtx, {
        type: 'doughnut',
        data: {
            labels: razryadLabels,
            datasets: [{
                data: razryadData,
                backgroundColor: ['#d97706', '#3b82f6', '#10b981', '#8b5cf6', '#ec4899', '#94a3b8'],
                borderWidth: 0
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    position: 'bottom',
                    labels: {
                        padding: 12,
                        font: {
                            size: 11,
                            family: "'Inter', sans-serif"
                        },
                        usePointStyle: true,
                        pointStyle: 'circle'
                    }
                },
                tooltip: {
                    callbacks: {
                        label: (context) => {
                            const value = context.parsed || 0;
                            const total = razryadData.reduce((sum, val) => sum + val, 0);
                            const percent = total > 0 ? ((value / total) * 100).toFixed(1) : 0;
                            const label = razryadLabels[context.dataIndex] || '';
                            return t('branch.chart.tooltipWithPercent', {
                                label,
                                value,
                                percent
                            });
                        }
                    }
                }
            }
        }
    });

    // Level Chart
    const levelCounts = {};
    for (let i = 1; i <= 8; i++) {
        levelCounts[i] = 0;
    }

    coachStudents.forEach(student => {
        if (student.currentLevel >= 1 && student.currentLevel <= 8) {
            levelCounts[student.currentLevel]++;
        }
    });

    const levelCtx = document.getElementById('coachLevelChart');
    const levelLabels = Array.from({ length: 8 }, (_, index) => t('branch.chart.levelLabel', { level: index + 1 }));
    const levelData = [
        levelCounts[1], levelCounts[2], levelCounts[3], levelCounts[4],
        levelCounts[5], levelCounts[6], levelCounts[7], levelCounts[8]
    ];

    coachCharts.level = new Chart(levelCtx, {
        type: 'bar',
        data: {
            labels: levelLabels,
            datasets: [{
                label: t('branch.chart.studentsLabel'),
                data: levelData,
                backgroundColor: '#d97706'
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    display: false
                },
                tooltip: {
                    callbacks: {
                        label: (context) => t('branch.chart.tooltip', { count: context.parsed.y })
                    }
                }
            },
            scales: {
                y: {
                    beginAtZero: true,
                    ticks: {
                        stepSize: 1,
                        font: {
                            family: "'Inter', sans-serif",
                            size: 11
                        }
                    },
                    grid: {
                        color: '#f1f5f9'
                    }
                },
                x: {
                    ticks: {
                        font: {
                            family: "'Inter', sans-serif",
                            size: 11
                        }
                    },
                    grid: {
                        display: false
                    }
                }
            }
        }
    });
}

// ========================================
// ADD STUDENT FUNCTIONALITY
// ========================================

// Open Add Student Modal
function addNewStudent() {
    if (!canCreateStudents()) {
        showToast(t('students.createAdminOnly'), 'error');
        return;
    }
    const modal = document.getElementById('addStudentModal');
    modal.classList.add('active');

    // Populate branches dropdown
    populateBranchesDropdown();

    // Reset form
    document.getElementById('addStudentForm').reset();
    document.getElementById('photoPreview').innerHTML = '<i data-lucide="user" style="width: 64px; height: 64px; color: #94a3b8;"></i>';

    // Clear stored photo file
    window.addPhotoFile = null;

    // Reinitialize icons
    setTimeout(() => lucide.createIcons(), 100);
}

// Close Add Student Modal
function closeAddStudentModal() {
    const modal = document.getElementById('addStudentModal');
    modal.classList.remove('active');
}

// Populate Branches Dropdown
function populateBranchesDropdown() {
    const branchSelect = document.getElementById('branchSelect');
    const uniqueBranches = [...new Set(branches.map(b => b.name))];
    
    branchSelect.innerHTML = `<option value="">${t('admin.modals.add.branchSelect')}</option>`;
    uniqueBranches.forEach(branchName => {
        const option = document.createElement('option');
        option.value = branchName;
        option.textContent = i18n.translateBranchName(branchName);
        branchSelect.appendChild(option);
    });
}

// Update Coach Options based on selected Branch
function updateCoachOptions() {
    const branchSelect = document.getElementById('branchSelect');
    const coachSelect = document.getElementById('coachSelect');
    const selectedBranch = branchSelect.value;
    
    if (!selectedBranch) {
        coachSelect.innerHTML = `<option value="">${t('admin.modals.add.coachSelect')}</option>`;
        return;
    }
    
    // Filter coaches by selected branch (NEW: check branchNames array)
    const branchCoaches = coaches.filter(coach => {
        return coach.branchNames && coach.branchNames.includes(selectedBranch);
    });
    
    coachSelect.innerHTML = `<option value="">${t('admin.modals.add.coachSelect')}</option>`;
    branchCoaches.forEach(coach => {
        const coachFullName = `${coach.firstName} ${coach.lastName}`;
        const option = document.createElement('option');
        option.value = coachFullName;
        option.textContent = coachFullName;
        coachSelect.appendChild(option);
    });

    // Coach is optional for branches flagged coach_optional (e.g. Детский Дом)
    const branch = window.branches?.find(b => b.name === selectedBranch);
    if (branch?.coach_optional) {
        coachSelect.removeAttribute('required');
    } else {
        coachSelect.setAttribute('required', '');
    }
}

// Compress and resize image before upload
// Returns a Promise that resolves to a compressed File object
async function compressImage(file, maxWidth = 400, maxHeight = 400, quality = 0.8) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = function(e) {
            const img = new Image();
            img.onload = function() {
                // Calculate new dimensions while maintaining aspect ratio
                let width = img.width;
                let height = img.height;

                if (width > height) {
                    if (width > maxWidth) {
                        height = Math.round((height * maxWidth) / width);
                        width = maxWidth;
                    }
                } else {
                    if (height > maxHeight) {
                        width = Math.round((width * maxHeight) / height);
                        height = maxHeight;
                    }
                }

                // Create canvas and draw resized image
                const canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = height;

                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, width, height);

                // Convert to blob
                canvas.toBlob(
                    (blob) => {
                        if (!blob) {
                            reject(new Error('Canvas to Blob conversion failed'));
                            return;
                        }

                        // Create new File from blob
                        const compressedFile = new File([blob], file.name.replace(/\.[^/.]+$/, '.jpg'), {
                            type: 'image/jpeg',
                            lastModified: Date.now()
                        });

                        console.log(`📸 Image compressed: ${(file.size / 1024).toFixed(1)}KB → ${(compressedFile.size / 1024).toFixed(1)}KB (${width}x${height})`);
                        resolve(compressedFile);
                    },
                    'image/jpeg',
                    quality
                );
            };
            img.onerror = () => reject(new Error('Failed to load image'));
            img.src = e.target.result;
        };
        reader.onerror = () => reject(new Error('Failed to read file'));
        reader.readAsDataURL(file);
    });
}

// Preview Photo Upload
async function previewPhoto(event) {
    const file = event.target.files[0];
    if (!file) return;

    // Check file size (max 10MB for original, will be compressed)
    if (file.size > 10 * 1024 * 1024) {
        showToast(t('admin.form.fileTooLarge'), 'error');
        event.target.value = '';
        return;
    }

    // Check file type
    if (!file.type.match('image.*')) {
        showToast(t('admin.form.imageRequired'), 'error');
        event.target.value = '';
        return;
    }

    try {
        // Compress the image
        const compressedFile = await compressImage(file);

        // Preview compressed image
        const reader = new FileReader();
        reader.onload = function(e) {
            const photoPreview = document.getElementById('photoPreview');
            photoPreview.innerHTML = `<img src="${e.target.result}" alt="Preview">`;
        };
        reader.readAsDataURL(compressedFile);

        // Store compressed file for upload
        window.addPhotoFile = compressedFile;
    } catch (error) {
        console.error('Error compressing image:', error);
        showToast(t('admin.form.imageRequired'), 'error');
        event.target.value = '';
    }
}

// Preview photo for Edit Student Modal
async function previewEditPhoto(event) {
    const file = event.target.files[0];
    if (!file) return;

    // Check file size (max 10MB for original, will be compressed)
    if (file.size > 10 * 1024 * 1024) {
        showToast(t('admin.form.fileTooLarge'), 'error');
        event.target.value = '';
        return;
    }

    // Check file type
    if (!file.type.match('image.*')) {
        showToast(t('admin.form.imageRequired'), 'error');
        event.target.value = '';
        return;
    }

    try {
        // Compress the image
        const compressedFile = await compressImage(file);

        // Preview compressed image
        const reader = new FileReader();
        reader.onload = function(e) {
            const photoPreview = document.getElementById('editPhotoPreview');
            photoPreview.innerHTML = `<img src="${e.target.result}" alt="Preview" style="width: 100%; height: 100%; object-fit: cover; border-radius: 12px;">`;
        };
        reader.readAsDataURL(compressedFile);

        // Store compressed file for upload and show remove button
        window.editPhotoFile = compressedFile;
        window.editPhotoRemoved = false;
        document.getElementById('editRemovePhotoBtn').style.display = 'inline-flex';
        setTimeout(() => lucide.createIcons(), 50);
    } catch (error) {
        console.error('Error compressing image:', error);
        showToast(t('admin.form.imageRequired'), 'error');
        event.target.value = '';
    }
}

// Remove photo in Edit Student Modal
function removeEditPhoto() {
    const photoPreview = document.getElementById('editPhotoPreview');
    photoPreview.innerHTML = '<i data-lucide="user" style="width: 64px; height: 64px; color: #94a3b8;"></i>';

    // Clear file input
    document.getElementById('editPhotoUpload').value = '';
    document.getElementById('editRemovePhotoBtn').style.display = 'none';

    // Mark photo for removal
    window.editPhotoRemoved = true;
    window.editPhotoFile = null;

    setTimeout(() => lucide.createIcons(), 50);
}

// In-flight guard for submitAddStudent: a double click (or Enter + click)
// must never insert the same child twice (seen in prod: identical rows 1–3s apart).
let addStudentInFlight = false;

// Submit Add Student Form
async function submitAddStudent(event) {
    event.preventDefault();
    if (addStudentInFlight) return;

    // Get form data
    const form = document.getElementById('addStudentForm');
    const formData = new FormData(form);

    // Get branch and coach names
    const branchName = formData.get('branch');
    const coachName = formData.get('coach');

    // Find branch and coach IDs
    const branch = window.branches?.find(b => b.name === branchName);
    const coach = window.coaches?.find(c => `${c.firstName} ${c.lastName}` === coachName);

    if (!branch) {
        showToast('Branch not found', 'error');
        return;
    }

    // Coach is optional for branches flagged coach_optional (e.g. Детский Дом)
    const coachOptional = !!branch?.coach_optional;

    if (!coach && !coachOptional) {
        showToast('Coach not found', 'error');
        return;
    }

    // Create student data object with IDs
    const studentData = {
        firstName: formData.get('firstName'),
        lastName: formData.get('lastName'),
        age: parseInt(formData.get('age')) || null,
        dateOfBirth: formData.get('dateOfBirth') || null,
        gender: (formData.get('gender') || '').toLowerCase() || null,
        branch: branchName,
        branchId: branch.id,
        coach: coach ? coachName : null,
        coachId: coach ? coach.id : null,
        razryad: formData.get('razryad') || 'none',
        status: (formData.get('status') || 'active').toLowerCase(),
        currentLevel: parseInt(formData.get('currentLevel')) || 1,
        currentLesson: parseInt(formData.get('currentLesson')) || 1,
        totalLessons: parseInt(formData.get('totalLessons')) || 120,
        parentName: formData.get('parentName') || null,
        parentPhone: formData.get('parentPhone') || null,
        parentEmail: formData.get('parentEmail') || null,
        photoUrl: null // Will be set after upload
    };

    // Validate required fields: Name, Surname, Age, Coach, Branch
    if (!studentData.firstName || !studentData.lastName || !studentData.age || !studentData.branchId || (!studentData.coachId && !coachOptional)) {
        showToast(t('admin.form.requiredFields'), 'error');
        return;
    }

    const submitButton = document.querySelector('button[type="submit"][form="addStudentForm"]');
    addStudentInFlight = true;
    if (submitButton) submitButton.disabled = true;

    try {
        // First create the student to get their ID
        const result = await createStudent(studentData);

        if (result.success && result.student) {
            // If a photo was selected, upload it now that we have the student ID
            if (window.addPhotoFile) {
                try {
                    const photoUrl = await window.supabaseData.uploadStudentPhoto(window.addPhotoFile, result.student.id);
                    // Update student with photo URL in database
                    await window.supabaseData.updateStudent(result.student.id, { ...studentData, photoUrl: photoUrl });
                    // Also update local cache immediately
                    const studentIndex = window.students.findIndex(s => String(s.id) === String(result.student.id));
                    if (studentIndex !== -1) {
                        window.students[studentIndex].photoUrl = photoUrl;
                    }
                } catch (photoError) {
                    console.error('⚠️ Photo upload failed, student created without photo:', photoError);
                    showToast(t('admin.form.photoUploadFailed'), 'warning');
                }
                // Clear the stored file
                window.addPhotoFile = null;
            }
        }

        // Continue with original success handling
        const originalResult = result;

        if (result.success) {
            // Close modal
            closeAddStudentModal();

            // Show success message
            showToast(t('admin.form.addSuccess'), 'success');

            // Refresh the UI
            loadStudents();
            updateStats();
            // Refresh filter dropdowns so a newly-added student's branch/coach
            // (e.g. the first student in a brand-new branch) appears immediately
            // without requiring a manual page reload.
            if (typeof populateFilterDropdowns === 'function') {
                populateFilterDropdowns();
            }
        } else {
            const err = new Error(result.error || 'Failed to create student');
            err.code = result.code;
            throw err;
        }
    } catch (error) {
        console.error('❌ Error adding student:', error);
        showToast(error.code === '42501' ? t('students.createAdminOnly') : (error.message || 'Failed to add student'), 'error');
    } finally {
        addStudentInFlight = false;
        if (submitButton) submitButton.disabled = false;
    }
}

// Show Success Message (wrapper for showToast)
function showSuccessMessage(message) {
    showToast(message, 'success');
}

// Close modal when clicking outside
document.addEventListener('click', function(event) {
    const modal = document.getElementById('addStudentModal');
    if (event.target === modal) {
        closeAddStudentModal();
    }
});

// Close modal with Escape key
document.addEventListener('keydown', function(event) {
    if (event.key === 'Escape') {
        const modal = document.getElementById('addStudentModal');
        if (modal.classList.contains('active')) {
            closeAddStudentModal();
        }
    }
});


// ========================================
// EDIT STUDENT FUNCTIONALITY
// ========================================

// Open Edit Student Modal
function editStudent(studentId) {
    // Student IDs from Supabase are strings (UUIDs), so compare as strings
    const student = students.find(s => String(s.id) === String(studentId));
    if (!student) {
        console.error('❌ Student not found with ID:', studentId);
        showToast(t('admin.error.studentNotFound'), 'error');
        return;
    }

    const modal = document.getElementById('editStudentModal');
    modal.classList.add('active');

    // Populate form with student data
    document.getElementById('editStudentId').value = student.id;
    document.getElementById('editFirstName').value = student.firstName;
    document.getElementById('editLastName').value = student.lastName;
    // Set date of birth and update age display
    const dateOfBirthInput = document.getElementById('editDateOfBirth');
    if (student.dateOfBirth) {
        dateOfBirthInput.value = student.dateOfBirth;
    } else {
        dateOfBirthInput.value = '';
    }
    updateAgeDisplay('editDateOfBirth', 'editAgeDisplay');

    // Add event listener for date change
    dateOfBirthInput.addEventListener('change', () => updateAgeDisplay('editDateOfBirth', 'editAgeDisplay'));

    document.getElementById('editGender').value = student.gender || '';
    document.getElementById('editRazryadSelect').value = student.razryad || '';
    document.getElementById('editStatusSelect').value = student.status || 'active';
    document.getElementById('editCurrentLevel').value = student.currentLevel || '';
    document.getElementById('editCurrentLesson').value = student.currentLesson || '';

    // Populate branches dropdown
    populateEditBranchesDropdown();

    // Set branch and wait for coaches to load
    setTimeout(() => {
        document.getElementById('editBranchSelect').value = student.branch;
        updateEditCoachOptions();

        // Set coach after coaches are loaded
        setTimeout(() => {
            document.getElementById('editCoachSelect').value = student.coach;
        }, 100);
    }, 100);

    // Set photo preview
    const photoPreview = document.getElementById('editPhotoPreview');
    const removePhotoBtn = document.getElementById('editRemovePhotoBtn');
    const currentPhotoUrlInput = document.getElementById('editCurrentPhotoUrl');

    if (student.photoUrl) {
        photoPreview.innerHTML = `<img src="${student.photoUrl}" alt="${student.firstName}" style="width: 100%; height: 100%; object-fit: cover; border-radius: 12px;">`;
        currentPhotoUrlInput.value = student.photoUrl;
        removePhotoBtn.style.display = 'inline-flex';
    } else {
        photoPreview.innerHTML = '<i data-lucide="user" style="width: 64px; height: 64px; color: #94a3b8;"></i>';
        currentPhotoUrlInput.value = '';
        removePhotoBtn.style.display = 'none';
    }

    // Clear file input
    document.getElementById('editPhotoUpload').value = '';

    // Store flag for photo removal
    window.editPhotoRemoved = false;
    window.editPhotoFile = null;

    // Load and populate bot progress and puzzle rush data
    loadEditStudentProgressData(studentId);

    // Reinitialize icons
    setTimeout(() => lucide.createIcons(), 150);
}

// Close Edit Student Modal
function closeEditStudentModal() {
    const modal = document.getElementById('editStudentModal');
    modal.classList.remove('active');
    // Clear cached progress data
    window.editStudentProgressData = null;
}

// Load student bot progress and puzzle rush data for edit modal
async function loadEditStudentProgressData(studentId) {
    try {
        // Fetch bot progress
        let botProgress = { defeated: [], highestRating: 0 };
        if (window.supabaseData && typeof window.supabaseData.getStudentBotBattles === 'function') {
            const botBattles = await window.supabaseData.getStudentBotBattles(studentId);
            botProgress = {
                defeated: botBattles,
                highestRating: botBattles.length > 0 ? Math.max(...botBattles.map(b => b.botRating || 0)) : 0
            };
        }

        // Fetch survival/puzzle rush data
        let survivalBest = null;
        if (window.supabaseData && typeof window.supabaseData.getStudentSurvivalScores === 'function') {
            const scores = await window.supabaseData.getStudentSurvivalScores(studentId);
            if (scores && scores.length > 0) {
                survivalBest = scores.reduce((best, s) => (!best || s.score > best.score) ? s : best, null);
            }
        }

        // Fetch current chess rating
        let currentRating = { rating: 0 };
        if (window.supabaseData && typeof window.supabaseData.getCurrentRating === 'function') {
            currentRating = await window.supabaseData.getCurrentRating(studentId);
        }

        // Cache the data for saving later
        window.editStudentProgressData = {
            botProgress: botProgress,
            survival: { best: survivalBest },
            rating: currentRating
        };

        // Populate the bot grid
        populateEditBotGrid(botProgress.defeated);

        // Set puzzle rush score
        const scoreInput = document.getElementById('editPuzzleRushScore');
        if (scoreInput) {
            scoreInput.value = survivalBest?.score || '';
        }

        // Set chess rating
        const ratingInput = document.getElementById('editChessRating');
        if (ratingInput) {
            ratingInput.value = currentRating.rating || '';
            ratingInput.dataset.originalRating = currentRating.rating || 0;
        }
    } catch (error) {
        console.error('Error loading student progress data:', error);
        // Still populate empty grid
        populateEditBotGrid([]);
    }
}

// Populate bot grid in edit modal with checkboxes
function populateEditBotGrid(defeatedBots) {
    const bots = window.CHESS_BOTS || [];
    const defeatedSet = new Set((defeatedBots || []).map(b => (b.bot_name || b.botName || '').toLowerCase()));

    const container = document.getElementById('editBotGrid');
    if (!container) return;

    // Group bots by tier
    const tiers = {
        beginner: { label: t('bots.tiers.beginner') || 'Beginner', bots: [] },
        intermediate: { label: t('bots.tiers.intermediate') || 'Intermediate', bots: [] },
        advanced: { label: t('bots.tiers.advanced') || 'Advanced', bots: [] },
        master: { label: t('bots.tiers.master') || 'Master', bots: [] }
    };

    bots.forEach(bot => {
        if (tiers[bot.tier]) {
            tiers[bot.tier].bots.push(bot);
        }
    });

    let html = '';

    Object.entries(tiers).forEach(([tierKey, tierData]) => {
        if (tierData.bots.length === 0) return;

        html += `<div class="edit-bot-tier">
            <div class="edit-bot-tier-label" style="color: ${tierData.bots[0]?.color || '#64748b'}">${tierData.label}</div>
            <div class="edit-bot-tier-bots">`;

        tierData.bots.forEach(bot => {
            const isDefeated = defeatedSet.has(bot.name.toLowerCase());
            html += `
                <label class="edit-bot-checkbox ${isDefeated ? 'checked' : ''}">
                    <input type="checkbox"
                           name="bot_${bot.name}"
                           value="${bot.name}"
                           data-rating="${bot.rating}"
                           ${isDefeated ? 'checked' : ''}>
                    <span class="edit-bot-avatar" style="background: ${bot.color}">${bot.avatar}</span>
                    <span class="edit-bot-name">${bot.name}</span>
                    <span class="edit-bot-rating">${bot.rating}</span>
                </label>`;
        });

        html += `</div></div>`;
    });

    container.innerHTML = html;

    // Add change listeners to update visual state
    container.querySelectorAll('input[type="checkbox"]').forEach(checkbox => {
        checkbox.addEventListener('change', function() {
            this.closest('.edit-bot-checkbox').classList.toggle('checked', this.checked);
        });
    });
}

// Save bot progress changes from edit modal
async function saveBotProgressFromModal(studentId) {
    const container = document.getElementById('editBotGrid');
    if (!container || !window.supabaseData) return;

    const defeatedBots = window.editStudentProgressData?.botProgress?.defeated || [];
    const previouslyDefeatedSet = new Set(defeatedBots.map(b => (b.bot_name || b.botName || '').toLowerCase()));

    const checkboxes = container.querySelectorAll('input[type="checkbox"]');

    for (const checkbox of checkboxes) {
        const botName = checkbox.value;
        const botRating = parseInt(checkbox.dataset.rating) || 0;
        const isChecked = checkbox.checked;
        const wasDefeated = previouslyDefeatedSet.has(botName.toLowerCase());

        // If state changed, update in database
        if (isChecked && !wasDefeated) {
            // Add bot win
            try {
                await window.supabaseData.addBotBattleWin(studentId, botName, botRating);
            } catch (error) {
                console.error(`Error adding bot win for ${botName}:`, error);
            }
        } else if (!isChecked && wasDefeated) {
            // Remove bot win
            try {
                await window.supabaseData.removeBotBattleWin(studentId, botName);
            } catch (error) {
                console.error(`Error removing bot win for ${botName}:`, error);
            }
        }
    }
}

// Save puzzle rush score from edit modal
async function savePuzzleRushFromModal(studentId) {
    const scoreInput = document.getElementById('editPuzzleRushScore');
    if (!scoreInput || !window.supabaseData) return;

    const newScore = parseInt(scoreInput.value) || 0;
    const currentBestScore = window.editStudentProgressData?.survival?.best?.score || 0;

    // Only save if score is greater than current best (or if there's no current score)
    if (newScore > 0 && newScore !== currentBestScore) {
        try {
            await window.supabaseData.addSurvivalScore(studentId, newScore, 'puzzle_rush', 'Updated via admin edit form');
        } catch (error) {
            console.error('Error saving puzzle rush score:', error);
        }
    }
}

// Save chess rating from edit modal
async function saveChessRatingFromModal(studentId) {
    const ratingInput = document.getElementById('editChessRating');
    if (!ratingInput || !window.supabaseData) return;

    const newRating = parseInt(ratingInput.value) || 0;
    const originalRating = parseInt(ratingInput.dataset.originalRating) || 0;

    // Only save if rating changed and is valid
    if (newRating > 0 && newRating !== originalRating) {
        try {
            await window.supabaseData.addStudentRating(studentId, newRating, 'manual');
        } catch (error) {
            console.error('Error saving chess rating:', error);
        }
    }
}

// Populate Branches Dropdown for Edit Modal
function populateEditBranchesDropdown() {
    const branchSelect = document.getElementById('editBranchSelect');
    const uniqueBranches = [...new Set(branches.map(b => b.name))];
    
    branchSelect.innerHTML = `<option value="">${t('admin.modals.add.branchSelect')}</option>`;
    uniqueBranches.forEach(branchName => {
        const option = document.createElement('option');
        option.value = branchName;
        option.textContent = i18n.translateBranchName(branchName);
        branchSelect.appendChild(option);
    });
}

// Update Coach Options for Edit Modal based on selected Branch
function updateEditCoachOptions() {
    const branchSelect = document.getElementById('editBranchSelect');
    const coachSelect = document.getElementById('editCoachSelect');
    const selectedBranch = branchSelect.value;
    
    if (!selectedBranch) {
        coachSelect.innerHTML = `<option value="">${t('admin.modals.add.coachSelect')}</option>`;
        return;
    }
    
    // Filter coaches by selected branch (NEW: check branchNames array)
    const branchCoaches = coaches.filter(coach => {
        return coach.branchNames && coach.branchNames.includes(selectedBranch);
    });
    
    coachSelect.innerHTML = `<option value="">${t('admin.modals.add.coachSelect')}</option>`;
    branchCoaches.forEach(coach => {
        const coachFullName = `${coach.firstName} ${coach.lastName}`;
        const option = document.createElement('option');
        option.value = coachFullName;
        option.textContent = coachFullName;
        coachSelect.appendChild(option);
    });

    // Coach is optional for branches flagged coach_optional (e.g. Детский Дом)
    const branch = window.branches?.find(b => b.name === selectedBranch);
    if (branch?.coach_optional) {
        coachSelect.removeAttribute('required');
    } else {
        coachSelect.setAttribute('required', '');
    }
}

// Submit Edit Student Form
async function submitEditStudent(event) {
    event.preventDefault();

    // Get form data
    const form = document.getElementById('editStudentForm');
    const formData = new FormData(form);
    // Student IDs from Supabase are strings (UUIDs), keep as string - don't use parseInt!
    const studentId = document.getElementById('editStudentId').value;

    // Validate student exists
    const student = window.students.find(s => String(s.id) === String(studentId));
    if (!student) {
        console.error('❌ Student not found with ID:', studentId);
        showToast(t('admin.error.studentNotFound'), 'error');
        return;
    }

    // Get branch and coach names from form
    const branchName = formData.get('branch');
    const coachName = formData.get('coach');

    // Convert branch name to ID
    const branch = window.branches.find(b => b.name === branchName);
    const branchId = branch ? branch.id : null;

    // Convert coach name to ID
    const coach = window.coaches.find(c => `${c.firstName} ${c.lastName}` === coachName);
    const coachId = coach ? coach.id : null;

    // Get date of birth and calculate age
    const dateOfBirth = formData.get('dateOfBirth') || null;
    const calculatedAge = dateOfBirth ? calculateAge(dateOfBirth) : null;

    // Prepare student data with IDs (Supabase format)
    const studentData = {
        firstName: formData.get('firstName'),
        lastName: formData.get('lastName'),
        dateOfBirth: dateOfBirth,
        age: calculatedAge,
        gender: formData.get('gender') || null,
        branchId: branchId,
        coachId: coachId,
        razryad: formData.get('razryad') || 'none',
        status: formData.get('status') || 'active',
        currentLevel: parseInt(formData.get('currentLevel')) || student.currentLevel,
        currentLesson: parseInt(formData.get('currentLesson')) || student.currentLesson,
        parentName: formData.get('parentName') || null,
        parentPhone: formData.get('parentPhone') || null,
        parentEmail: formData.get('parentEmail') || null,
        photoUrl: student.photoUrl // Keep existing photo by default
    };

    // Validate required fields
    if (!studentData.firstName || !studentData.lastName) {
        showToast(t('admin.form.requiredFields'), 'error');
        return;
    }

    // Level can't change without the lesson number changing too
    const levelCheck = validateLevelLessonChange(
        { level: student.currentLevel, lesson: student.currentLesson },
        { level: studentData.currentLevel, lesson: studentData.currentLesson }
    );
    if (!levelCheck.ok) {
        showToast(t('admin.form.levelNeedsLesson'), 'warning', 6000);
        flagLessonField('editCurrentLesson');
        return;
    }

    try {
        // Handle photo upload/removal
        const currentPhotoUrl = document.getElementById('editCurrentPhotoUrl').value;

        // If photo was removed
        if (window.editPhotoRemoved) {
            // Delete old photo from storage
            if (currentPhotoUrl) {
                await window.supabaseData.deleteStudentPhoto(currentPhotoUrl);
            }
            studentData.photoUrl = null;
        }
        // If new photo was selected
        else if (window.editPhotoFile) {
            // Delete old photo first
            if (currentPhotoUrl) {
                await window.supabaseData.deleteStudentPhoto(currentPhotoUrl);
            }
            // Upload new photo
            const newPhotoUrl = await window.supabaseData.uploadStudentPhoto(window.editPhotoFile, studentId);
            studentData.photoUrl = newPhotoUrl;
        }

        // Placement before the save — for the mark-transfer offer below.
        const before = { branchId: student.branchId, coachId: student.coachId };

        // Update student in Supabase
        const result = await updateStudent(studentId, studentData);

        if (result.success) {
            // Save bot progress changes
            await saveBotProgressFromModal(studentId);

            // Save puzzle rush score if changed
            await savePuzzleRushFromModal(studentId);

            // Save chess rating if changed
            await saveChessRatingFromModal(studentId);

            // Close modal
            closeEditStudentModal();

            // Show success message
            showSuccessMessage(t('admin.form.editSuccess'));

            // Refresh the UI
            loadStudents();
            loadStatistics();

            // If viewing a specific branch or coach, refresh that view
            const branchSection = document.getElementById('branchSection');
            const coachSection = document.getElementById('coachSection');

            if (branchSection && branchSection.classList.contains('active')) {
                const currentBranch = document.querySelector('.branch-view-title')?.textContent;
                if (currentBranch) {
                    viewBranch(currentBranch);
                }
            }

            if (coachSection && coachSection.classList.contains('active')) {
                const currentCoach = document.querySelector('.coach-view-title')?.textContent;
                if (currentCoach) {
                    viewCoach(currentCoach);
                }
            }

            // PRD_ATTENDANCE_TRANSFER_V2.md P3: offer to carry this month's marks.
            await offerProfileMarkTransfer(studentId, `${studentData.firstName} ${studentData.lastName}`,
                before, { branchId: studentData.branchId, coachId: studentData.coachId });
        } else {
            // Show error message
            showToast(result.error || t('admin.error.updateFailed'), 'error');
        }
    } catch (error) {
        console.error('❌ Error updating student:', error);
        showToast(t('admin.error.updateFailed') + ': ' + error.message, 'error');
    }
}

// Close modal when clicking outside
document.addEventListener('click', function(event) {
    const editModal = document.getElementById('editStudentModal');
    if (event.target === editModal) {
        closeEditStudentModal();
    }
});

// Close modal with Escape key
document.addEventListener('keydown', function(event) {
    if (event.key === 'Escape') {
        const editModal = document.getElementById('editStudentModal');
        if (editModal && editModal.classList.contains('active')) {
            closeEditStudentModal();
        }
    }
});

// ========================================
// MOBILE NAVIGATION & UI FUNCTIONS
// ========================================

// Mobile section titles for header
const mobileSectionTitles = {
    students: 'admin.header.students',
    coaches: 'admin.header.coaches',
    attendance: 'admin.header.attendance',
    settings: 'admin.header.settings',
    userActivity: 'admin.userActivity.title',
    statusHistory: 'admin.statusHistory.title',
    sessions: 'admin.sessions.title',
    ratings: 'admin.ratings.title',
    coachActivity: 'admin.coachActivity.title',
    coachKpi: 'admin.sidebar.coachPerformance',
    appAccess: 'access.sidebar.appAccess',
    manageCoaches: 'admin.sidebar.manageCoaches',
    manageBranches: 'admin.sidebar.manageBranches',
    dataManagement: 'admin.sidebar.dataManagement',
    tournamentsAdmin: 'admin.tournaments.title',
    articlesAdmin: 'admin.articles.title'
};

// Show mobile section (called from bottom nav)
function showMobileSection(section, event) {
    if (event) {
        event.preventDefault();
    }

    // Update mobile header title
    updateMobileHeaderTitle(section);

    // Update mobile bottom nav active state
    const mobileNavItems = document.querySelectorAll('.mobile-nav-item');
    mobileNavItems.forEach(item => {
        item.classList.remove('active');
        if (item.getAttribute('data-section') === section) {
            item.classList.add('active');
        }
    });

    // Show/hide mobile search based on section
    const mobileSearchContainer = document.getElementById('mobileSearchContainer');
    if (mobileSearchContainer) {
        if (section === 'students' || section === 'coaches') {
            mobileSearchContainer.style.display = 'block';
        } else {
            mobileSearchContainer.style.display = 'none';
        }
    }

    // Hide filters when switching sections
    const filters = document.querySelector('.filters');
    if (filters) {
        filters.classList.remove('mobile-expanded');
    }

    // Call the existing showSection function
    showSection(section);

    // For sub-sections of More, keep More tab highlighted
    const moreSubSections = ['userActivity', 'statusHistory', 'sessions', 'ratings', 'coachActivity', 'coachKpi', 'moreMenu', 'settings', 'appAccess', 'manageCoaches', 'manageBranches', 'dataManagement', 'tournamentsAdmin', 'articlesAdmin'];
    if (moreSubSections.includes(section)) {
        const moreBtn = document.querySelector('.mobile-nav-item[data-section="settings"]');
        if (moreBtn) {
            document.querySelectorAll('.mobile-nav-item').forEach(i => i.classList.remove('active'));
            moreBtn.classList.add('active');
        }
    }
}

// Update mobile header title
function updateMobileHeaderTitle(section) {
    const mobileHeaderTitle = document.getElementById('mobileHeaderTitle');
    if (mobileHeaderTitle) {
        const titleKey = mobileSectionTitles[section] || 'admin.header.students';
        mobileHeaderTitle.textContent = t(titleKey);
        mobileHeaderTitle.setAttribute('data-i18n', titleKey);
    }
}

// Toggle mobile filters visibility
function toggleMobileFilters() {
    const filters = document.querySelector('.filters');
    const filterBtn = document.getElementById('mobileFilterBtn');

    if (filters) {
        filters.classList.toggle('mobile-expanded');

        // Update button state
        if (filterBtn) {
            if (filters.classList.contains('mobile-expanded')) {
                filterBtn.classList.add('active');
            } else {
                filterBtn.classList.remove('active');
            }
        }
    }
}

// Toggle mobile language menu
function toggleMobileLanguageMenu(event) {
    if (event) {
        event.stopPropagation();
    }
    const menu = document.getElementById('mobileLanguageMenu');
    if (menu) {
        menu.classList.toggle('open');

        // Update active state based on current language
        const currentLang = localStorage.getItem('ce_language') || localStorage.getItem('chess-empire-language') || localStorage.getItem('language') || 'ru';
        menu.querySelectorAll('.language-option').forEach(btn => {
            btn.classList.remove('active');
            const lang = btn.getAttribute('data-lang') || btn.getAttribute('onclick')?.match(/'(\w+)'/)?.[1] || '';
            if (lang === currentLang) {
                btn.classList.add('active');
            } else if ((!lang) && (
                (currentLang === 'en' && btn.textContent.includes('English')) ||
                (currentLang === 'ru' && btn.textContent.includes('Русский')) ||
                (currentLang === 'kk' && btn.textContent.includes('Қазақ'))
            )) {
                btn.classList.add('active');
            }
        });
    }
}

// Close mobile language menu
function closeMobileLanguageMenu() {
    const menu = document.getElementById('mobileLanguageMenu');
    if (menu) {
        menu.classList.remove('open');
    }
}

// Close mobile language menu when clicking outside
document.addEventListener('click', function(event) {
    const menu = document.getElementById('mobileLanguageMenu');
    const btn = document.getElementById('mobileLanguageBtn');
    if (menu && menu.classList.contains('open')) {
        if (!menu.contains(event.target) && event.target !== btn && !btn.contains(event.target)) {
            closeMobileLanguageMenu();
        }
    }
});

// Close mobile menu (legacy sidebar)
function closeMobileMenu() {
    const sidebar = document.querySelector('.sidebar');
    const overlay = document.querySelector('.mobile-overlay');

    if (sidebar) {
        sidebar.classList.remove('mobile-open');
    }
    if (overlay) {
        overlay.classList.remove('active');
    }
}

// Sync mobile search with desktop search
function initMobileSearch() {
    const mobileSearchInput = document.getElementById('mobileSearchInput');
    const desktopSearchInput = document.getElementById('searchInput');

    if (mobileSearchInput && desktopSearchInput) {
        // Sync mobile search to desktop
        mobileSearchInput.addEventListener('input', (e) => {
            const value = e.target.value;
            desktopSearchInput.value = value;

            // Trigger the search
            clearTimeout(window.mobileSearchTimeout);
            window.mobileSearchTimeout = setTimeout(() => {
                currentFilters.search = value.toLowerCase();
                loadStudents();
            }, 300);
        });

        // Sync desktop search to mobile
        desktopSearchInput.addEventListener('input', () => {
            mobileSearchInput.value = desktopSearchInput.value;
        });
    }
}

// Initialize mobile UI on page load
function initMobileUI() {
    // Check if on mobile
    const isMobile = window.innerWidth <= 768;

    if (isMobile) {
        // Set initial header title
        updateMobileHeaderTitle('students');

        // Hide mobile search initially (will show for students)
        const mobileSearchContainer = document.getElementById('mobileSearchContainer');
        if (mobileSearchContainer) {
            mobileSearchContainer.style.display = 'block';
        }
    }

    // Initialize mobile search sync
    initMobileSearch();

    // Refresh Lucide icons for mobile nav
    if (typeof lucide !== 'undefined') {
        setTimeout(() => lucide.createIcons(), 100);
    }
}

// Call initMobileUI when DOM is ready
document.addEventListener('DOMContentLoaded', function() {
    initMobileUI();
});

// Also initialize on window resize (in case user rotates device)
window.addEventListener('resize', function() {
    const isMobile = window.innerWidth <= 768;
    const mobileBottomNav = document.getElementById('mobileBottomNav');
    const mobileHeader = document.getElementById('mobileHeader');

    if (mobileBottomNav) {
        mobileBottomNav.style.display = isMobile ? 'block' : 'none';
    }
    if (mobileHeader) {
        mobileHeader.style.display = isMobile ? 'flex' : 'none';
    }
});

// ========================================
// RATINGS MANAGEMENT FUNCTIONALITY
// ========================================

// CSV/Excel data storage for import
let csvParsedData = null;
let unmatchedStudentsData = [];
let csvAmbiguousCount = 0;
// Current import kind — 'rating' or one of TOURNAMENT_KINDS (league_c/league_b/razryad_4/razryad_3).
let csvImportKind = 'rating';
// Parsed tournament-kind payload (header + rows) — null for rating kind.
let csvTournamentParsed = null;

// Thin wrapper around the shared frontend/student-match.js module. Kept as a
// function so legacy call sites (`fuzzyMatchStudent(...)`) keep working.
function fuzzyMatchStudent(name, students) {
    if (typeof window !== 'undefined' && window.studentMatch && typeof window.studentMatch.fuzzyMatchStudent === 'function') {
        return window.studentMatch.fuzzyMatchStudent(name, students);
    }
    // Defensive fallback — module load failed. Treat as no-match so the user
    // sees an unmatched-row error rather than a silent crash.
    return { matched: false, student: null, confidence: 0 };
}

// Build student description for disambiguation dropdown
function getStudentDisambiguationLabel(student) {
    const name = `${student.firstName} ${student.lastName}`;
    const parts = [name];
    if (student.age) parts.push(`${t('admin.ratings.disambiguateAge')}: ${student.age}`);
    if (student.dateOfBirth) parts.push(`${t('admin.ratings.disambiguateDob')}: ${student.dateOfBirth}`);
    if (student.currentLevel) parts.push(`${t('admin.ratings.disambiguateLevel')}: ${student.currentLevel}`);
    if (student.branch) {
        const branchName = typeof i18n !== 'undefined' && i18n.translateBranchName
            ? i18n.translateBranchName(student.branch)
            : student.branch;
        parts.push(`${t('admin.ratings.disambiguateBranch')}: ${branchName}`);
    }
    if (student.coach) parts.push(`${t('admin.ratings.disambiguateCoach')}: ${student.coach}`);
    return parts.join(' | ');
}

// Column configs per kind. Tournament rows render Rank|Name|Score|Games|ΔRating|Status,
// rating rows stay Name|Rating|Date|Status.
const CSV_PREVIEW_COLUMNS = {
    rating: ['name', 'rating', 'date', 'status'],
    tournament: ['rank', 'name', 'score', 'games', 'delta', 'status'],
};

function cellHtml(column, row, today) {
    const td = (v) => `<td style="padding: 0.5rem; border-bottom: 1px solid #f1f5f9;">${v}</td>`;
    switch (column) {
        case 'name':   return td(row.name);
        case 'rating': return td(row.rating === undefined || row.rating === null ? '-' : row.rating);
        case 'date':   return td(today);
        case 'rank':   return td(row.rank ?? '-');
        case 'score':  return td(row.score ?? '-');
        case 'games':  return td(row.games_played ?? '-');
        case 'delta':  return td(formatRatingDeltaSigned(row.rating_delta));
        default:       return '';
    }
}

function formatRatingDeltaSigned(n) {
    if (n === null || n === undefined) return '-';
    if (n > 0) return `+${n}`;
    return String(n);
}

// Process matched rows — shared by both CSV parsing paths. `opts.kind` selects
// the column layout: 'rating' for the legacy ratings CSV, anything else for
// tournament rows (which also carry rank / score / games / delta).
function processMatchedRows(rows, opts) {
    opts = opts || {};
    const isTournament = opts.kind && opts.kind !== 'rating';
    const columns = isTournament ? CSV_PREVIEW_COLUMNS.tournament : CSV_PREVIEW_COLUMNS.rating;

    const parsedData = [];
    const unmatched = [];
    let validCount = 0;
    let warningCount = 0;
    let errorCount = 0;
    let ambiguousCount = 0;

    const previewRows = [];
    const today = new Date().toISOString().split('T')[0];
    let rowIndex = 0;

    for (const row of rows) {
        if (!row.name) continue;

        const matchResult = fuzzyMatchStudent(row.name, window.students);

        let statusText = '';
        let statusColor = '#10b981';
        let statusIcon = '✓';
        let extraHtml = '';

        if (!matchResult.matched) {
            statusText = t('admin.ratings.unmatched');
            statusColor = '#ef4444';
            statusIcon = '✗';
            errorCount++;
            unmatched.push({ rowNum: row.rowNum, name: row.name, rating: row.rating });
        } else if (matchResult.ambiguous) {
            statusText = t('admin.ratings.ambiguousMatch');
            statusColor = '#f97316';
            statusIcon = '⚠';
            ambiguousCount++;

            const candidates = matchResult.candidates;
            const selectId = `ambiguous-select-${rowIndex}`;
            let options = `<option value="" selected disabled>${t('admin.ratings.selectCorrectStudent')}</option>`;
            for (const c of candidates) {
                const label = getStudentDisambiguationLabel(c);
                options += `<option value="${c.id}">${label}</option>`;
            }
            options += `<option value="" disabled>─────</option>`;
            options += `<option value="__skip__">${t('admin.uploads.skipRow')}</option>`;
            if (canCreateStudents()) {
                options += `<option value="__new__">${t('admin.uploads.createNewStudent')}</option>`;
            }
            const colspan = columns.length;
            const datasetRow = isTournament
                ? `data-row-rank="${row.rank ?? ''}" data-row-score="${row.score ?? ''}" data-row-games="${row.games_played ?? ''}" data-row-delta="${row.rating_delta ?? 0}" data-row-rating-before="${row.rating_before ?? ''}" data-row-avg-opp="${row.avg_opp_rating ?? ''}"`
                : `data-row-rating="${row.rating}"`;
            extraHtml = `
                <tr data-ambiguous-row="${rowIndex}">
                    <td colspan="${colspan}" style="padding: 0.25rem 0.5rem 0.5rem; border-bottom: 1px solid #f1f5f9; background: #fff7ed;">
                        <select id="${selectId}" class="ambiguous-select"
                            data-row-index="${rowIndex}"
                            data-row-name="${row.name}"
                            data-row-kind="${opts.kind || 'rating'}"
                            ${datasetRow}
                            data-row-date="${today}"
                            onchange="resolveAmbiguousRow(this)"
                            style="width: 100%; padding: 0.375rem 0.5rem; border: 1px solid #f97316; border-radius: 0.375rem; font-size: 0.8rem; background: white;">
                            ${options}
                        </select>
                        <div id="new-student-form-${rowIndex}" class="new-student-form" data-row-index="${rowIndex}" style="display:none;"></div>
                    </td>
                </tr>`;
        } else if (!isTournament && (isNaN(row.rating) || row.rating < 0 || row.rating > 3000)) {
            statusText = t('admin.ratings.invalidRating');
            statusColor = '#f59e0b';
            statusIcon = '⚠';
            warningCount++;
        } else {
            statusText = t('admin.ratings.matched');
            if (matchResult.confidence < 100) {
                statusText += ` (${matchResult.confidence}%)`;
                statusColor = '#22c55e';
            }
            validCount++;
            if (isTournament) {
                parsedData.push({
                    studentId: matchResult.student.id,
                    studentName: row.name,
                    matchedName: `${matchResult.student.firstName} ${matchResult.student.lastName}`,
                    rank: row.rank,
                    score: row.score,
                    games_played: row.games_played,
                    avg_opp_rating: row.avg_opp_rating,
                    rating_before: row.rating_before,
                    rating_delta: row.rating_delta,
                });
            } else {
                parsedData.push({
                    studentId: matchResult.student.id,
                    studentName: row.name,
                    matchedName: `${matchResult.student.firstName} ${matchResult.student.lastName}`,
                    rating: row.rating,
                    date: today
                });
            }
        }

        const cells = columns.map(col => {
            if (col === 'status') {
                return `<td style="padding: 0.5rem; border-bottom: 1px solid #f1f5f9; color: ${statusColor};"><span style="font-weight: 600;">${statusIcon}</span> ${statusText}</td>`;
            }
            return cellHtml(col, row, today);
        }).join('');
        previewRows.push(`<tr>${cells}</tr>`);
        if (extraHtml) previewRows.push(extraHtml);

        rowIndex++;
    }

    return { csvParsedData: parsedData, unmatchedStudentsData: unmatched, previewRows, validCount, warningCount, errorCount, ambiguousCount };
}

function csvPreviewHeaderHtml(kind) {
    const columns = (kind && kind !== 'rating') ? CSV_PREVIEW_COLUMNS.tournament : CSV_PREVIEW_COLUMNS.rating;
    const labels = {
        name:   t('admin.ratings.colName')   !== 'admin.ratings.colName'   ? t('admin.ratings.colName')   : 'Student',
        rating: t('admin.ratings.colRating') !== 'admin.ratings.colRating' ? t('admin.ratings.colRating') : 'Rating',
        date:   t('admin.ratings.colDate')   !== 'admin.ratings.colDate'   ? t('admin.ratings.colDate')   : 'Date',
        status: t('admin.ratings.colStatus') !== 'admin.ratings.colStatus' ? t('admin.ratings.colStatus') : 'Status',
        rank:   t('admin.coachKpi.rank'),
        // Tournament-points column in the CSV preview — distinct from the
        // retired Coach KPI composite score, so use a local label.
        score:  t('admin.ratings.colScore') !== 'admin.ratings.colScore' ? t('admin.ratings.colScore') : 'Score',
        games:  t('admin.ratings.colGames')  !== 'admin.ratings.colGames'  ? t('admin.ratings.colGames')  : 'Games',
        delta:  t('admin.ratings.colDelta')  !== 'admin.ratings.colDelta'  ? t('admin.ratings.colDelta')  : 'ΔRating',
    };
    return columns.map(c => `<th style="padding: 0.5rem; text-align: left;">${labels[c] || c}</th>`).join('');
}

// Update the ambiguous counter display
function updateAmbiguousCounter(count) {
    let span = document.getElementById('csvAmbiguousCount');
    if (!span) {
        // Insert the ambiguous counter after the error counter
        const statsContainer = document.getElementById('csvErrorCount')?.parentElement?.parentElement;
        if (statsContainer) {
            const ambiguousSpan = document.createElement('span');
            ambiguousSpan.style.color = '#f97316';
            ambiguousSpan.innerHTML = `<strong id="csvAmbiguousCount">${count}</strong> ${t('admin.ratings.ambiguous')}`;
            ambiguousSpan.id = 'csvAmbiguousCountContainer';
            statsContainer.appendChild(ambiguousSpan);
        }
    } else {
        span.textContent = count;
    }
    const container = document.getElementById('csvAmbiguousCountContainer');
    if (container) {
        container.style.display = count > 0 ? '' : 'none';
    }
}

// Split a raw "Surname Firstname" string per Russian Фамилия Имя convention:
// first token → last name, remaining tokens → first name.
function parseNamePrefill(rawName) {
    const parts = String(rawName || '').trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return { lastName: '', firstName: '' };
    if (parts.length === 1) return { lastName: parts[0], firstName: '' };
    return { lastName: parts[0], firstName: parts.slice(1).join(' ') };
}

// Build the inline "create new student" sub-form. `rowIndex` ties it to the
// rating-CSV preview row that owns it. Branch is required; coach is optional
// and filtered to the chosen branch.
function renderNewStudentFormHtml(rowIndex, rawName) {
    const prefill = parseNamePrefill(rawName);
    const branches = (window.branches || []);
    const branchOptions = [`<option value="">— ${t('admin.uploads.selectBranch')} —</option>`]
        .concat(branches.map(b => `<option value="${b.id}">${_escapeHtml(b.name)}</option>`))
        .join('');
    return `
        <div style="margin-top:0.5rem; padding:0.5rem; background:#fff; border:1px dashed #f97316; border-radius:0.375rem;">
            <div style="display:grid; grid-template-columns:repeat(2,1fr); gap:0.5rem; margin-bottom:0.5rem;">
                <input type="text" class="new-student-firstname" placeholder="${t('admin.uploads.firstNameLabel')}" value="${_escapeHtml(prefill.firstName)}" style="padding:0.25rem 0.5rem; border:1px solid #cbd5e1; border-radius:0.375rem; font-size:0.85rem;">
                <input type="text" class="new-student-lastname" placeholder="${t('admin.uploads.lastNameLabel')}" value="${_escapeHtml(prefill.lastName)}" style="padding:0.25rem 0.5rem; border:1px solid #cbd5e1; border-radius:0.375rem; font-size:0.85rem;">
                <select class="new-student-branch" onchange="onNewStudentBranchChange(this, ${rowIndex})" style="padding:0.25rem 0.5rem; border:1px solid #cbd5e1; border-radius:0.375rem; font-size:0.85rem;">${branchOptions}</select>
                <select class="new-student-coach" disabled style="padding:0.25rem 0.5rem; border:1px solid #cbd5e1; border-radius:0.375rem; font-size:0.85rem;">
                    <option value="">${t('admin.uploads.coachOptional')}</option>
                </select>
            </div>
            <div style="display:flex; align-items:center; gap:0.5rem;">
                <button type="button" class="new-student-confirm" onclick="confirmNewStudentRow(this, ${rowIndex})" disabled
                    style="padding:0.25rem 0.75rem; background:#10b981; color:#fff; border:none; border-radius:0.375rem; font-size:0.8rem; cursor:pointer; opacity:0.5;">
                    ${t('admin.uploads.confirmNewStudent')}
                </button>
                <span class="new-student-msg" style="color:#dc2626; font-size:0.75rem;"></span>
            </div>
        </div>`;
}

// Filter the coach <select> in a new-student form to the branch the admin
// picked. Empty branch ⇒ coach disabled. Also flips the Confirm button.
function onNewStudentBranchChange(branchSel, rowIndex) {
    const form = branchSel.closest('.new-student-form') || document.getElementById(`new-student-form-${rowIndex}`);
    if (!form) return;
    const coachSel = form.querySelector('.new-student-coach');
    const confirmBtn = form.querySelector('.new-student-confirm');
    const branchId = branchSel.value;
    if (!branchId) {
        coachSel.disabled = true;
        coachSel.innerHTML = `<option value="">${t('admin.uploads.coachOptional')}</option>`;
        if (confirmBtn) { confirmBtn.disabled = true; confirmBtn.style.opacity = '0.5'; }
        return;
    }
    const coaches = (window.coaches || []).filter(c => {
        if (Array.isArray(c.branchIds) && c.branchIds.length) return c.branchIds.some(id => String(id) === String(branchId));
        return String(c.branchId || '') === String(branchId);
    });
    let opts = `<option value="">${t('admin.uploads.coachOptional')}</option>`;
    for (const c of coaches) {
        const label = c.fullName || `${c.firstName || ''} ${c.lastName || ''}`.trim();
        opts += `<option value="${c.id}">${_escapeHtml(label)}</option>`;
    }
    coachSel.innerHTML = opts;
    coachSel.disabled = false;
    if (confirmBtn) { confirmBtn.disabled = false; confirmBtn.style.opacity = '1'; }
}

// Confirm a new-student row in the rating CSV preview. Pushes a
// __pendingStudent-flagged entry into csvParsedData so the commit step inserts
// the student first, then the rating row.
function confirmNewStudentRow(btn, rowIndex) {
    if (!canCreateStudents()) {
        showToast(t('students.createAdminOnly'), 'error');
        return;
    }
    const form = btn.closest('.new-student-form') || document.getElementById(`new-student-form-${rowIndex}`);
    if (!form) return;
    const firstName = form.querySelector('.new-student-firstname').value.trim();
    const lastName  = form.querySelector('.new-student-lastname').value.trim();
    const branchSel = form.querySelector('.new-student-branch');
    const coachSel  = form.querySelector('.new-student-coach');
    const msg = form.querySelector('.new-student-msg');
    if (!branchSel.value) {
        if (msg) msg.textContent = t('admin.uploads.branchRequired');
        return;
    }
    if (!firstName && !lastName) {
        if (msg) msg.textContent = t('admin.uploads.firstNameLabel');
        return;
    }
    if (msg) msg.textContent = '';

    // Find the ambiguous-row select that lives next to this form.
    const cell = form.closest('td');
    const selectEl = cell ? cell.querySelector('.ambiguous-select') : null;
    if (!selectEl) return;

    const rowName = selectEl.dataset.rowName;
    const rowKind = selectEl.dataset.rowKind || 'rating';
    const rowDate = selectEl.dataset.rowDate;
    const pending = {
        firstName,
        lastName,
        branchId: branchSel.value,
        coachId: coachSel.value || null,
        rawName: rowName,
    };

    if (rowKind === 'rating') {
        const rowRating = parseInt(selectEl.dataset.rowRating);
        csvParsedData.push({
            __pendingStudent: pending,
            studentId: null,
            studentName: rowName,
            matchedName: `${firstName} ${lastName}`.trim(),
            rating: rowRating,
            date: rowDate,
        });
    } else {
        const intOrNull = (v) => { if (v === undefined || v === null || v === '') return null; const n = parseInt(v, 10); return Number.isFinite(n) ? n : null; };
        const numOrNull = (v) => { if (v === undefined || v === null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
        csvParsedData.push({
            __pendingStudent: pending,
            studentId: null,
            studentName: rowName,
            matchedName: `${firstName} ${lastName}`.trim(),
            rank:           intOrNull(selectEl.dataset.rowRank),
            score:          numOrNull(selectEl.dataset.rowScore),
            games_played:   intOrNull(selectEl.dataset.rowGames),
            avg_opp_rating: intOrNull(selectEl.dataset.rowAvgOpp),
            rating_before:  intOrNull(selectEl.dataset.rowRatingBefore),
            rating_delta:   intOrNull(selectEl.dataset.rowDelta) || 0,
        });
    }

    // Mark resolved visually + lock the inputs.
    form.querySelectorAll('input, select, button').forEach(el => { el.disabled = true; });
    selectEl.disabled = true;
    const tr = selectEl.closest('tr');
    if (tr) tr.style.background = '#f0fdf4';
    const statusRow = tr?.previousElementSibling;
    if (statusRow) {
        const statusCell = statusRow.querySelector('td:last-child');
        if (statusCell) {
            statusCell.style.color = '#10b981';
            statusCell.innerHTML = `<span style="font-weight: 600;">✓</span> ${t('admin.uploads.newStudentReady')} → ${firstName} ${lastName}`;
        }
    }
    csvAmbiguousCount--;
    updateAmbiguousCounter(csvAmbiguousCount);
    const validCountEl = document.getElementById('csvValidCount');
    if (validCountEl) validCountEl.textContent = parseInt(validCountEl.textContent) + 1;
    const importBtn = document.getElementById('importCSVBtn');
    if (importBtn && csvAmbiguousCount <= 0) importBtn.disabled = csvParsedData.length === 0;
}

// Mark the row as skipped: no commit row, no valid-count bump, but it stops
// blocking the import button.
function skipAmbiguousRow(selectEl) {
    selectEl.disabled = true;
    const tr = selectEl.closest('tr');
    if (tr) { tr.style.background = '#f8fafc'; tr.style.opacity = '0.6'; }
    const statusRow = tr?.previousElementSibling;
    if (statusRow) {
        statusRow.style.opacity = '0.6';
        const statusCell = statusRow.querySelector('td:last-child');
        if (statusCell) {
            statusCell.style.color = '#94a3b8';
            statusCell.innerHTML = `<span style="font-weight: 600;">⊘</span> ${t('admin.uploads.skipped')}`;
        }
    }
    csvAmbiguousCount--;
    updateAmbiguousCounter(csvAmbiguousCount);
    const importBtn = document.getElementById('importCSVBtn');
    if (importBtn && csvAmbiguousCount <= 0) importBtn.disabled = csvParsedData.length === 0;
}

// Handle disambiguation dropdown selection
function resolveAmbiguousRow(selectEl) {
    const value = selectEl.value;
    if (!value) return;

    const rowIndex = selectEl.dataset.rowIndex;
    const formEl = rowIndex !== undefined ? document.getElementById(`new-student-form-${rowIndex}`) : null;

    if (value === '__skip__') {
        if (formEl) formEl.style.display = 'none';
        skipAmbiguousRow(selectEl);
        return;
    }

    if (value === '__new__') {
        if (!canCreateStudents()) {
            showToast(t('students.createAdminOnly'), 'error');
            selectEl.value = '';
            return;
        }
        if (formEl) {
            formEl.innerHTML = renderNewStudentFormHtml(rowIndex, selectEl.dataset.rowName);
            formEl.style.display = 'block';
        }
        return;
    }

    if (formEl) formEl.style.display = 'none';

    const studentId = value;
    const rowName = selectEl.dataset.rowName;
    const rowKind = selectEl.dataset.rowKind || 'rating';
    const rowDate = selectEl.dataset.rowDate;

    const student = window.students.find(s => String(s.id) === String(studentId));
    if (!student) return;

    if (rowKind === 'rating') {
        const rowRating = parseInt(selectEl.dataset.rowRating);
        csvParsedData.push({
            studentId: student.id,
            studentName: rowName,
            matchedName: `${student.firstName} ${student.lastName}`,
            rating: rowRating,
            date: rowDate
        });
    } else {
        const intOrNull = (v) => {
            if (v === undefined || v === null || v === '') return null;
            const n = parseInt(v, 10);
            return Number.isFinite(n) ? n : null;
        };
        const numOrNull = (v) => {
            if (v === undefined || v === null || v === '') return null;
            const n = Number(v);
            return Number.isFinite(n) ? n : null;
        };
        csvParsedData.push({
            studentId: student.id,
            studentName: rowName,
            matchedName: `${student.firstName} ${student.lastName}`,
            rank:           intOrNull(selectEl.dataset.rowRank),
            score:          numOrNull(selectEl.dataset.rowScore),
            games_played:   intOrNull(selectEl.dataset.rowGames),
            avg_opp_rating: intOrNull(selectEl.dataset.rowAvgOpp),
            rating_before:  intOrNull(selectEl.dataset.rowRatingBefore),
            rating_delta:   intOrNull(selectEl.dataset.rowDelta) || 0,
        });
    }

    // Fire-and-forget alias insert: admin just told us this raw name maps to
    // this student, so future imports can short-circuit the fuzzy match. Never
    // let an alias failure block the commit.
    if (window.supabaseData && typeof window.supabaseData.addStudentNameAlias === 'function') {
        try {
            const alias = String(rowName || '').trim().toLowerCase();
            if (alias) {
                Promise.resolve(window.supabaseData.addStudentNameAlias(student.id, alias))
                    .catch(err => console.warn('alias insert failed (non-fatal):', err));
            }
        } catch (err) { console.warn('alias insert threw (non-fatal):', err); }
    }

    // Mark this row as resolved visually
    const tr = selectEl.closest('tr');
    if (tr) {
        tr.style.background = '#f0fdf4';
        selectEl.style.borderColor = '#10b981';
    }
    // Update the status cell in the row above
    const statusRow = tr?.previousElementSibling;
    if (statusRow) {
        const statusCell = statusRow.querySelector('td:last-child');
        if (statusCell) {
            statusCell.style.color = '#10b981';
            statusCell.innerHTML = `<span style="font-weight: 600;">✓</span> ${t('admin.ratings.matched')} → ${student.firstName} ${student.lastName}`;
        }
    }

    // Decrement ambiguous count and update button state
    csvAmbiguousCount--;
    updateAmbiguousCounter(csvAmbiguousCount);

    // Update valid count display
    const validCountEl = document.getElementById('csvValidCount');
    if (validCountEl) {
        validCountEl.textContent = parseInt(validCountEl.textContent) + 1;
    }

    // Disable the select to prevent re-selection
    selectEl.disabled = true;

    // Enable import button if no more ambiguous rows
    const importBtn = document.getElementById('importCSVBtn');
    if (importBtn && csvAmbiguousCount <= 0) {
        importBtn.disabled = csvParsedData.length === 0;
    }
}

// Show a disambiguation modal for selecting the correct student from candidates.
// Returns a Promise that resolves with the selected student, or null if cancelled.
function showDisambiguationModal(excelName, candidates) {
    return new Promise((resolve) => {
        // Remove existing modal if any
        let modal = document.getElementById('disambiguationModal');
        if (modal) modal.remove();

        const rows = candidates.map(c => {
            const age = calculateAge(c.dateOfBirth) ?? c.age ?? '—';
            const branchName = typeof i18n !== 'undefined' && i18n.translateBranchName
                ? i18n.translateBranchName(c.branch || '')
                : (c.branch || '—');
            return `
                <tr class="disambiguation-row" data-student-id="${c.id}" style="cursor: pointer; transition: background 0.15s;">
                    <td style="padding: 0.75rem;">${c.firstName} ${c.lastName}</td>
                    <td style="padding: 0.75rem; text-align: center;">${age}</td>
                    <td style="padding: 0.75rem;">${branchName}</td>
                    <td style="padding: 0.75rem;">${c.coach || '—'}</td>
                    <td style="padding: 0.75rem; text-align: center;">${c.currentLevel ?? '—'}</td>
                </tr>`;
        }).join('');

        modal = document.createElement('div');
        modal.id = 'disambiguationModal';
        modal.className = 'modal active';
        modal.innerHTML = `
            <div class="modal-overlay" onclick="closeDisambiguationModal()"></div>
            <div class="modal-content" style="max-width: 700px;">
                <div class="modal-header">
                    <h2 class="modal-title">${t('admin.ratings.disambiguateTitle') !== 'admin.ratings.disambiguateTitle' ? t('admin.ratings.disambiguateTitle') : 'Select Student'}</h2>
                    <button class="modal-close" onclick="closeDisambiguationModal()">
                        <i data-lucide="x" style="width: 20px; height: 20px;"></i>
                    </button>
                </div>
                <div class="modal-body">
                    <p style="margin-bottom: 1rem; color: #64748b;">
                        ${t('admin.ratings.disambiguatePrompt') !== 'admin.ratings.disambiguatePrompt'
                            ? t('admin.ratings.disambiguatePrompt').replace('{name}', `<strong>${excelName}</strong>`)
                            : `Multiple students match <strong>${excelName}</strong>. Select the correct one:`}
                    </p>
                    <table style="width: 100%; border-collapse: collapse;">
                        <thead>
                            <tr style="border-bottom: 2px solid #e2e8f0; text-align: left;">
                                <th style="padding: 0.5rem 0.75rem; font-weight: 600; color: #475569;">${t('admin.ratings.disambiguateName') !== 'admin.ratings.disambiguateName' ? t('admin.ratings.disambiguateName') : 'Name'}</th>
                                <th style="padding: 0.5rem 0.75rem; font-weight: 600; color: #475569; text-align: center;">${t('admin.ratings.disambiguateAge')}</th>
                                <th style="padding: 0.5rem 0.75rem; font-weight: 600; color: #475569;">${t('admin.ratings.disambiguateBranch')}</th>
                                <th style="padding: 0.5rem 0.75rem; font-weight: 600; color: #475569;">${t('admin.ratings.disambiguateCoach')}</th>
                                <th style="padding: 0.5rem 0.75rem; font-weight: 600; color: #475569; text-align: center;">${t('admin.ratings.disambiguateLevel')}</th>
                            </tr>
                        </thead>
                        <tbody>${rows}</tbody>
                    </table>
                </div>
            </div>`;
        document.body.appendChild(modal);

        // Style hover and click for rows
        const tableRows = modal.querySelectorAll('.disambiguation-row');
        tableRows.forEach(tr => {
            tr.addEventListener('mouseenter', () => { tr.style.background = '#f0fdf4'; });
            tr.addEventListener('mouseleave', () => { tr.style.background = ''; });
            tr.addEventListener('click', () => {
                const studentId = tr.dataset.studentId;
                const selected = candidates.find(c => String(c.id) === String(studentId));
                modal.remove();
                resolve(selected || null);
            });
        });

        // Store resolve so closeDisambiguationModal can call it
        window._disambiguationResolve = resolve;

        if (typeof lucide !== 'undefined') lucide.createIcons();
    });
}

function closeDisambiguationModal() {
    const modal = document.getElementById('disambiguationModal');
    if (modal) modal.remove();
    if (window._disambiguationResolve) {
        window._disambiguationResolve(null);
        window._disambiguationResolve = null;
    }
}

// Show Ratings Management section
function showRatingsManagement(updateHash = true) {
    // Switch to ratings section
    switchToSection('ratings', updateHash);

    // Update nav items
    document.querySelectorAll('.nav-item').forEach(item => {
        item.classList.remove('active');
    });
    const ratingsMenuItem = document.getElementById('menuRatings');
    if (ratingsMenuItem) {
        ratingsMenuItem.classList.add('active');
    }

    // Load ratings data
    loadRatingsData();

    // Populate student dropdown
    populateRatingStudentDropdown();

    // Set default date to today
    const dateInput = document.getElementById('ratingDate');
    if (dateInput) {
        dateInput.value = new Date().toISOString().split('T')[0];
    }

    _wireRatingsUploadDropZone();

    lucide.createIcons();
}

function _wireRatingsUploadDropZone() {
    if (window.__ratingsDropZoneWired) return;
    const dz = document.getElementById('ratingsUploadDropZone');
    if (!dz) return;

    const setHover = (on) => {
        dz.style.borderColor = on ? '#3b82f6' : '#cbd5e1';
        dz.style.background = on ? '#eff6ff' : '';
    };

    dz.addEventListener('click', () => openCSVImportModal());

    ['dragenter', 'dragover'].forEach(ev => {
        dz.addEventListener(ev, (e) => {
            e.preventDefault();
            e.stopPropagation();
            setHover(true);
        });
    });

    dz.addEventListener('dragleave', (e) => {
        e.preventDefault();
        e.stopPropagation();
        setHover(false);
    });

    dz.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        setHover(false);
        const files = e.dataTransfer && e.dataTransfer.files;
        if (!files || files.length === 0) return;
        openCSVImportModal();
        const input = document.getElementById('csvFileInput');
        if (input) {
            input.files = files;
            input.dispatchEvent(new Event('change', { bubbles: true }));
        }
    });

    window.__ratingsDropZoneWired = true;
}

// Load ratings data and populate table
async function loadRatingsData() {
    try {
        // Get all current ratings in one efficient query
        let ratingsMap = new Map();
        if (window.supabaseData && typeof window.supabaseData.getAllCurrentRatings === 'function') {
            ratingsMap = await window.supabaseData.getAllCurrentRatings();
        }

        // Build students with ratings list
        const studentsWithRatings = [];
        let ratedCount = 0;
        let totalRating = 0;
        let leagueACount = 0;
        let recentUpdates = 0;
        const oneWeekAgo = new Date();
        oneWeekAgo.setDate(oneWeekAgo.getDate() - 7);

        // Only count active students for ratings stats
        const activeStudents = window.students.filter(s => s.status === 'active');
        for (const student of activeStudents) {
            let currentRating = null;
            let lastUpdated = null;
            let leagueName = t('rankings.beginner');
            let leagueTier = 'none';

            // Look up rating from the pre-fetched map
            const ratingData = ratingsMap.get(student.id);
            if (ratingData && ratingData.rating > 0) {
                currentRating = ratingData.rating;
                lastUpdated = ratingData.ratingDate;

                // Get league info
                const leagueInfo = getLeagueFromRating(currentRating);
                leagueName = leagueInfo.name;
                leagueTier = leagueInfo.tier;
            }

            studentsWithRatings.push({
                ...student,
                currentRating,
                lastUpdated,
                leagueName,
                leagueTier
            });

            if (currentRating !== null && currentRating > 0) {
                ratedCount++;
                totalRating += currentRating;

                // Check if League A or A+
                if (currentRating >= 900) {
                    leagueACount++;
                }

                // Check recent updates
                if (lastUpdated && new Date(lastUpdated) >= oneWeekAgo) {
                    recentUpdates++;
                }
            }
        }

        // Update stats
        document.getElementById('ratedStudentsCount').textContent = ratedCount;
        document.getElementById('avgRating').textContent = ratedCount > 0 ? Math.round(totalRating / ratedCount) : 0;
        document.getElementById('leagueACount').textContent = leagueACount;
        document.getElementById('recentUpdates').textContent = recentUpdates;

        // Populate table
        renderRatingsTable(studentsWithRatings);

        // Setup search
        setupRatingsSearch(studentsWithRatings);

    } catch (error) {
        console.error('Error loading ratings data:', error);
    }
}

// Get league info from rating
function getLeagueFromRating(rating) {
    if (!rating || rating < 400) {
        return { name: t('rankings.beginner'), tier: 'none', color: '#94a3b8' };
    } else if (rating < 900) {
        return { name: t('leagues.leagueC'), tier: 'bronze', color: '#cd7f32' };
    } else if (rating < 1200) {
        return { name: t('leagues.leagueB'), tier: 'silver', color: '#c0c0c0' };
    } else if (rating < 1500) {
        return { name: t('leagues.leagueA'), tier: 'gold', color: '#ffd700' };
    } else {
        return { name: t('leagues.leagueAPlus'), tier: 'diamond', color: '#0ea5e9' };
    }
}

// Render ratings table
function renderRatingsTable(studentsWithRatings) {
    const tbody = document.getElementById('ratingsTableBody');
    if (!tbody) return;

    // Filter to only students with ratings, then sort by rating (highest first)
    const sorted = [...studentsWithRatings]
        .filter(s => s.currentRating !== null && s.currentRating > 0)
        .sort((a, b) => b.currentRating - a.currentRating);

    // Show empty state if no students have ratings
    if (sorted.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="7" style="text-align: center; padding: 3rem 1rem; color: #64748b;">
                    <i data-lucide="trophy" style="width: 48px; height: 48px; margin: 0 auto 1rem; display: block; opacity: 0.3;"></i>
                    <p style="font-size: 1rem; margin-bottom: 0.5rem;">${t('admin.ratings.noRatingsYet') || 'No students with ratings yet'}</p>
                    <p style="font-size: 0.875rem;">${t('admin.ratings.importHint') || 'Import ratings from Excel/CSV or add them manually above'}</p>
                </td>
            </tr>
        `;
        lucide.createIcons();
        return;
    }

    const htmlContent = sorted.map((student, index) => {
        const rank = index + 1;
        const leagueInfo = getLeagueFromRating(student.currentRating);
        const branchName = i18n.translateBranchName(student.branch || '');

        return `
            <tr>
                <td style="font-weight: 600; color: #64748b; text-align: center;">${rank}</td>
                <td>
                    <div style="display: flex; align-items: center; gap: 0.75rem;">
                        <div class="student-avatar" style="width: 36px; height: 36px; border-radius: 50%; background: #f1f5f9; display: flex; align-items: center; justify-content: center; overflow: hidden;">
                            ${student.photoUrl
                                ? `<img src="${student.photoUrl}" alt="" style="width: 100%; height: 100%; object-fit: cover;">`
                                : `<i data-lucide="user" style="width: 18px; height: 18px; color: #94a3b8;"></i>`
                            }
                        </div>
                        <div>
                            <div style="font-weight: 500; color: #1e293b;">${student.firstName} ${student.lastName}</div>
                        </div>
                    </div>
                </td>
                <td>
                    <span style="font-weight: 600; color: ${student.currentRating ? '#1e293b' : '#94a3b8'};">
                        ${student.currentRating || '-'}
                    </span>
                </td>
                <td>
                    <span class="league-badge league-badge--${leagueInfo.tier}" style="display: inline-flex; align-items: center; gap: 0.25rem; padding: 0.25rem 0.5rem; border-radius: 0.5rem; font-size: 0.75rem; font-weight: 500; background: ${leagueInfo.tier !== 'none' ? leagueInfo.color + '20' : '#f1f5f9'}; color: ${leagueInfo.tier !== 'none' ? leagueInfo.color : '#64748b'}; border: 1px solid ${leagueInfo.tier !== 'none' ? leagueInfo.color + '40' : '#e2e8f0'};">
                        ${leagueInfo.name}
                    </span>
                </td>
                <td style="color: #64748b; font-size: 0.875rem;">
                    ${student.lastUpdated ? formatDate(student.lastUpdated) : '-'}
                </td>
                <td style="color: #64748b;">
                    ${branchName}
                </td>
                <td>
                    <div style="display: flex; gap: 0.5rem;">
                        <button class="btn-icon" onclick="viewRatingHistory('${student.id}')" title="${t('admin.ratings.viewHistory')}">
                            <i data-lucide="history" style="width: 16px; height: 16px;"></i>
                        </button>
                        <button class="btn-icon" onclick="quickEditRating('${student.id}', '${student.firstName} ${student.lastName}', ${student.currentRating || 0})" title="${t('admin.ratings.edit')}">
                            <i data-lucide="edit-2" style="width: 16px; height: 16px;"></i>
                        </button>
                    </div>
                </td>
            </tr>
        `;
    }).join('');

    tbody.innerHTML = htmlContent;
    lucide.createIcons();
}

// Format date for display
function formatDate(dateStr) {
    if (!dateStr) return '-';
    const date = new Date(dateStr);
    const lang = (typeof i18n !== 'undefined' && i18n.getCurrentLanguage) ? i18n.getCurrentLanguage() : 'en';
    return date.toLocaleDateString(lang === 'ru' ? 'ru-RU' : 'en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric'
    });
}

// Setup ratings search
function setupRatingsSearch(studentsWithRatings) {
    const searchInput = document.getElementById('ratingsSearchInput');
    if (!searchInput) return;

    searchInput.addEventListener('input', (e) => {
        const query = e.target.value.toLowerCase();
        const filtered = studentsWithRatings.filter(s =>
            `${s.firstName} ${s.lastName}`.toLowerCase().includes(query) ||
            (s.branch && s.branch.toLowerCase().includes(query))
        );
        renderRatingsTable(filtered);
    });
}

// Populate student dropdown for rating entry
function populateRatingStudentDropdown() {
    const select = document.getElementById('ratingStudentSelect');
    if (!select) return;

    // Sort students by name
    const sortedStudents = [...window.students].sort((a, b) =>
        `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`)
    );

    select.innerHTML = `
        <option value="">${t('admin.ratings.selectStudentPlaceholder')}</option>
        ${sortedStudents.map(s => `
            <option value="${s.id}">${s.firstName} ${s.lastName}</option>
        `).join('')}
    `;
}

// Handle student selection change
async function onRatingStudentChange() {
    const studentId = document.getElementById('ratingStudentSelect').value;
    const display = document.getElementById('currentRatingDisplay');

    if (!studentId) {
        display.style.display = 'none';
        return;
    }

    // Try to get current rating
    if (window.supabaseData && typeof window.supabaseData.getCurrentRating === 'function') {
        try {
            const ratingData = await window.supabaseData.getCurrentRating(studentId);
            if (ratingData && ratingData.rating) {
                const leagueInfo = getLeagueFromRating(ratingData.rating);

                document.getElementById('currentRatingValue').textContent = `${t('admin.ratings.currentRating')}: ${ratingData.rating}`;
                document.getElementById('currentRatingDate').textContent = `${t('admin.ratings.lastUpdated')}: ${formatDate(ratingData.rating_date)}`;
                document.getElementById('currentRatingBadge').textContent = leagueInfo.name;
                document.getElementById('currentRatingBadge').style.cssText = `
                    display: inline-flex;
                    padding: 0.25rem 0.75rem;
                    border-radius: 0.5rem;
                    font-size: 0.875rem;
                    font-weight: 500;
                    background: ${leagueInfo.color}20;
                    color: ${leagueInfo.color};
                    border: 1px solid ${leagueInfo.color}40;
                `;

                display.style.display = 'block';
            } else {
                document.getElementById('currentRatingValue').textContent = t('admin.ratings.noRatingYet');
                document.getElementById('currentRatingDate').textContent = '';
                document.getElementById('currentRatingBadge').textContent = t('rankings.beginner');
                document.getElementById('currentRatingBadge').style.cssText = `
                    display: inline-flex;
                    padding: 0.25rem 0.75rem;
                    border-radius: 0.5rem;
                    font-size: 0.875rem;
                    font-weight: 500;
                    background: #f1f5f9;
                    color: #64748b;
                    border: 1px solid #e2e8f0;
                `;
                display.style.display = 'block';
            }
        } catch (e) {
            console.warn('Error fetching current rating:', e);
            display.style.display = 'none';
        }
    }
}

// Submit new rating
async function submitRating() {
    const studentId = document.getElementById('ratingStudentSelect').value;
    const rating = parseInt(document.getElementById('ratingValue').value);
    const date = document.getElementById('ratingDate').value;

    if (!studentId) {
        showToast(t('admin.ratings.selectStudentError'), 'error');
        return;
    }

    if (!rating || rating < 100 || rating > 3000) {
        showToast(t('admin.ratings.invalidRating'), 'error');
        return;
    }

    if (!date) {
        showToast(t('admin.ratings.selectDateError'), 'error');
        return;
    }

    try {
        if (window.supabaseData && typeof window.supabaseData.addStudentRating === 'function') {
            await window.supabaseData.addStudentRating(studentId, rating, date);
            showToast(t('admin.ratings.ratingAdded'), 'success');

            // Reset form
            document.getElementById('ratingStudentSelect').value = '';
            document.getElementById('ratingValue').value = '';
            document.getElementById('currentRatingDisplay').style.display = 'none';

            // Reload ratings data
            loadRatingsData();
        } else {
            showToast(t('admin.ratings.functionNotAvailable'), 'error');
        }
    } catch (error) {
        console.error('Error adding rating:', error);
        showToast(t('admin.ratings.addError') + ': ' + error.message, 'error');
    }
}

// Quick edit rating (from table action)
function quickEditRating(studentId, studentName, currentRating) {
    document.getElementById('ratingStudentSelect').value = studentId;
    document.getElementById('ratingValue').value = currentRating || '';

    // Scroll to the form
    document.querySelector('.branch-card')?.scrollIntoView({ behavior: 'smooth' });

    // Trigger change to show current rating
    onRatingStudentChange();
}

// View rating history
async function viewRatingHistory(studentId) {
    const student = window.students.find(s => String(s.id) === String(studentId));
    if (!student) return;

    const modal = document.getElementById('ratingHistoryModal');
    const title = document.getElementById('ratingHistoryTitle');
    const content = document.getElementById('ratingHistoryContent');

    title.textContent = `${student.firstName} ${student.lastName} - ${t('admin.ratings.ratingHistory')}`;
    content.innerHTML = '<div style="text-align: center; padding: 2rem;"><i data-lucide="loader" class="spin" style="width: 24px; height: 24px;"></i></div>';

    modal.classList.add('active');
    lucide.createIcons();

    try {
        const changes = await window.supabaseData.getStudentRatingChanges(studentId);
        const trendSummary = await window.supabaseData.getRatingTrendSummary(studentId, 30);

        if (changes && changes.length > 0) {
            content.innerHTML = `
                <!-- Trend Summary Card -->
                <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
                            padding: 1.5rem; border-radius: 12px; margin-bottom: 1.5rem; color: white;">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1rem;">
                        <h3 style="margin: 0; font-size: 1.25rem;">30-Day Trend</h3>
                        <button onclick="exportRatingHistory('${studentId}')"
                                style="background: rgba(255,255,255,0.2); border: 1px solid rgba(255,255,255,0.3);
                                       padding: 0.5rem 1rem; border-radius: 6px;
                                       color: white; cursor: pointer; font-weight: 600; font-size: 0.875rem;
                                       display: flex; align-items: center; gap: 0.5rem;">
                            <i data-lucide="download" style="width: 16px; height: 16px;"></i> Export
                        </button>
                    </div>
                    <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 1rem;">
                        <div>
                            <div style="font-size: 0.85rem; opacity: 0.9;">Net Change</div>
                            <div style="font-size: 1.8rem; font-weight: 700;">
                                ${trendSummary.netChange > 0 ? '+' : ''}${trendSummary.netChange}
                            </div>
                        </div>
                        <div>
                            <div style="font-size: 0.85rem; opacity: 0.9;">Increases</div>
                            <div style="font-size: 1.8rem; font-weight: 700; color: #4ade80;">
                                ${trendSummary.increases}
                            </div>
                        </div>
                        <div>
                            <div style="font-size: 0.85rem; opacity: 0.9;">Decreases</div>
                            <div style="font-size: 1.8rem; font-weight: 700; color: #f87171;">
                                ${trendSummary.decreases}
                            </div>
                        </div>
                    </div>
                </div>

                <!-- Rating History Table -->
                <div style="max-height: 400px; overflow-y: auto;">
                    <table style="width: 100%; border-collapse: collapse;">
                        <thead style="position: sticky; top: 0; background: white; z-index: 1;">
                            <tr style="background: #f8fafc;">
                                <th style="padding: 0.75rem; text-align: left; border-bottom: 2px solid #e2e8f0;">${t('admin.ratings.date')}</th>
                                <th style="padding: 0.75rem; text-align: left; border-bottom: 2px solid #e2e8f0;">${t('admin.ratings.rating')}</th>
                                <th style="padding: 0.75rem; text-align: left; border-bottom: 2px solid #e2e8f0;">Change</th>
                                <th style="padding: 0.75rem; text-align: left; border-bottom: 2px solid #e2e8f0;">${t('admin.ratings.league')}</th>
                                <th style="padding: 0.75rem; text-align: left; border-bottom: 2px solid #e2e8f0;">${t('admin.ratings.source')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${changes.map(r => {
                                const leagueInfo = getLeagueFromRating(r.currentRating);
                                const changeDisplay = r.changeType === 'initial'
                                    ? '<span style="color: #94a3b8; font-style: italic;">Initial</span>'
                                    : r.ratingChange > 0
                                        ? `<span style="color: #22c55e; font-weight: 700;">+${r.ratingChange}</span>`
                                        : r.ratingChange < 0
                                            ? `<span style="color: #ef4444; font-weight: 700;">${r.ratingChange}</span>`
                                            : '<span style="color: #94a3b8;">0</span>';

                                return `
                                    <tr>
                                        <td style="padding: 0.75rem; border-bottom: 1px solid #f1f5f9; color: #64748b;">
                                            ${formatDate(r.changeDate)}
                                        </td>
                                        <td style="padding: 0.75rem; border-bottom: 1px solid #f1f5f9; font-weight: 600;">
                                            ${r.currentRating}
                                        </td>
                                        <td style="padding: 0.75rem; border-bottom: 1px solid #f1f5f9;">
                                            ${changeDisplay}
                                        </td>
                                        <td style="padding: 0.75rem; border-bottom: 1px solid #f1f5f9;">
                                            <span style="padding: 0.125rem 0.5rem; border-radius: 0.25rem;
                                                         font-size: 0.75rem; background: ${leagueInfo.color}20;
                                                         color: ${leagueInfo.color};">
                                                ${leagueInfo.name}
                                            </span>
                                        </td>
                                        <td style="padding: 0.75rem; border-bottom: 1px solid #f1f5f9; color: #94a3b8; font-size: 0.875rem;">
                                            ${r.source || 'manual'}
                                        </td>
                                    </tr>
                                `;
                            }).join('')}
                        </tbody>
                    </table>
                </div>
            `;
            lucide.createIcons();
        } else {
            content.innerHTML = `<p style="text-align: center; color: #94a3b8; padding: 2rem;">${t('admin.ratings.noHistory')}</p>`;
        }
    } catch (error) {
        console.error('Error loading rating history:', error);
        content.innerHTML = `<p style="text-align: center; color: #ef4444; padding: 2rem;">${t('admin.ratings.loadError')}</p>`;
    }
}

// Export rating history to CSV
async function exportRatingHistory(studentId) {
    const student = window.students.find(s => String(s.id) === String(studentId));
    if (!student) {
        showToast('Student not found', 'error');
        return;
    }

    try {
        const changes = await window.supabaseData.getStudentRatingChanges(studentId);

        if (!changes || changes.length === 0) {
            showToast('No rating history to export', 'warning');
            return;
        }

        // CSV Headers
        const headers = ['Date', 'Rating', 'Previous Rating', 'Change', 'League', 'Source'];

        // CSV Rows
        const rows = changes.map(r => {
            const leagueInfo = getLeagueFromRating(r.currentRating);
            return [
                r.changeDate,
                r.currentRating,
                r.previousRating || '-',
                r.changeType === 'initial' ? 'Initial' : r.ratingChange,
                leagueInfo.name,
                r.source || 'manual'
            ];
        });

        // Build CSV
        const csvContent = [
            `Rating History - ${student.firstName} ${student.lastName}`,
            `Exported: ${new Date().toISOString().split('T')[0]}`,
            '',
            headers.join(','),
            ...rows.map(row => row.map(cell => `"${cell}"`).join(','))
        ].join('\n');

        // Download
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const link = document.createElement('a');
        const url = URL.createObjectURL(blob);
        link.setAttribute('href', url);
        link.setAttribute('download',
            `rating_history_${student.firstName}_${student.lastName}_${new Date().toISOString().split('T')[0]}.csv`);
        link.style.visibility = 'hidden';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);

        showToast('Rating history exported successfully', 'success');
    } catch (error) {
        console.error('Error exporting rating history:', error);
        showToast('Export failed: ' + error.message, 'error');
    }
}

// Close rating history modal
function closeRatingHistoryModal() {
    const modal = document.getElementById('ratingHistoryModal');
    if (modal) {
        modal.classList.remove('active');
    }
}

// ========================================
// CSV IMPORT FUNCTIONALITY
// ========================================

// Open CSV import modal
function openCSVImportModal() {
    const modal = document.getElementById('csvImportModal');
    if (modal) {
        modal.classList.add('active');
        // Reset state
        csvParsedData = null;
        csvTournamentParsed = null;
        csvImportKind = 'rating';
        const kindSelect = document.getElementById('csvUploadKind');
        if (kindSelect) kindSelect.value = 'rating';
        document.getElementById('csvFileInput').value = '';
        document.getElementById('csvFileName').textContent = 'No file selected';
        document.getElementById('csvPreviewSection').style.display = 'none';
        document.getElementById('importCSVBtn').disabled = true;
        // Reset tournament meta visibility / values.
        const meta = document.getElementById('csvTournamentMeta');
        if (meta) meta.style.display = 'none';
        const dateEl = document.getElementById('csvTournamentDate');
        if (dateEl) dateEl.value = '';
        const roundsEl = document.getElementById('csvTournamentRounds');
        if (roundsEl) roundsEl.value = '';
        const srcEl = document.getElementById('csvSourceFilename');
        if (srcEl) srcEl.value = '';
    }
    lucide.createIcons();
}

// Close CSV import modal
function closeCSVImportModal() {
    const modal = document.getElementById('csvImportModal');
    if (modal) {
        modal.classList.remove('active');
    }
}

// Kind selector handler — toggles the tournament meta row and seeds rounds
// from ROUNDS_BY_KIND. Wired from admin-v2.html csvImportModal.
function onCsvUploadKindChange() {
    const kindSelect = document.getElementById('csvUploadKind');
    if (!kindSelect) return;
    csvImportKind = kindSelect.value || 'rating';

    const meta = document.getElementById('csvTournamentMeta');
    const ratingHelp = document.getElementById('csvRatingHelp');
    const isTournament = csvImportKind !== 'rating';
    if (meta) meta.style.display = isTournament ? '' : 'none';
    if (ratingHelp) ratingHelp.style.display = isTournament ? 'none' : '';

    if (isTournament) {
        const roundsByKind = (window.tournamentParse && window.tournamentParse.ROUNDS_BY_KIND) || {};
        const roundsEl = document.getElementById('csvTournamentRounds');
        if (roundsEl) {
            // Fixed-rounds kinds get their canonical value seeded and locked
            // to prevent a constraint violation at commit. 'rated' clears the
            // field and stays editable so the parser's max(games_played) (or
            // the admin) supplies the value.
            if (roundsByKind[csvImportKind]) {
                roundsEl.value = roundsByKind[csvImportKind];
                roundsEl.readOnly = true;
                roundsEl.disabled = true;
            } else {
                roundsEl.value = '';
                roundsEl.readOnly = false;
                roundsEl.disabled = false;
            }
        }
    }

    // Reset preview + parsed state when kind changes mid-modal — old preview
    // is meaningless under the new schema.
    csvParsedData = null;
    csvTournamentParsed = null;
    document.getElementById('csvPreviewSection').style.display = 'none';
    document.getElementById('importCSVBtn').disabled = true;
}

// Dispatch the file picker between the rating CSV path and the tournament
// Swiss-Manager path based on the selected kind.
async function previewRatingFile(event) {
    const file = event.target.files[0];
    if (!file) return;

    window.csvImportFile = file;
    document.getElementById('csvFileName').textContent = file.name;

    if (csvImportKind && csvImportKind !== 'rating') {
        return previewTournamentFile(file, csvImportKind);
    }
    return previewRatingCsvFile(file);
}

// Rating-CSV preview path — formerly the body of previewRatingFile().
async function previewRatingCsvFile(file) {
    try {
        const fileExt = file.name.split('.').pop().toLowerCase();
        let rows = [];

        if (fileExt === 'xlsx' || fileExt === 'xls') {
            const data = await file.arrayBuffer();
            const workbook = XLSX.read(data, { type: 'array' });
            const sheetName = workbook.SheetNames[0];
            const worksheet = workbook.Sheets[sheetName];
            const jsonData = XLSX.utils.sheet_to_json(worksheet, { header: 1 });

            for (let i = 1; i < jsonData.length; i++) {
                const row = jsonData[i];
                if (row && row[0]) {
                    rows.push({
                        name: String(row[0] || '').trim(),
                        rating: parseInt(row[1]) || 0,
                        rowNum: i + 1
                    });
                }
            }
        } else {
            const text = await file.text();
            const lines = text.split('\n').filter(line => line.trim());

            if (lines.length < 2) {
                showToast(t('admin.ratings.csvEmpty'), 'error');
                return;
            }

            const headers = lines[0].split(',').map(h => h.trim().toLowerCase());
            const nameIndex = headers.findIndex(h => h === 'student_name' || h === 'name');
            const firstNameIndex = headers.findIndex(h => h === 'first_name' || h === 'firstname');
            const lastNameIndex = headers.findIndex(h => h === 'last_name' || h === 'lastname');
            const ratingIndex = headers.findIndex(h => h === 'rating');

            if (ratingIndex === -1) {
                showToast(t('admin.ratings.csvMissingRating'), 'error');
                return;
            }
            if (nameIndex === -1 && (firstNameIndex === -1 || lastNameIndex === -1)) {
                showToast(t('admin.ratings.csvMissingName'), 'error');
                return;
            }

            for (let i = 1; i < lines.length; i++) {
                const values = lines[i].split(',').map(v => v.trim());
                let studentName;
                if (nameIndex !== -1) studentName = values[nameIndex];
                else studentName = `${values[firstNameIndex]} ${values[lastNameIndex]}`;
                rows.push({
                    name: studentName,
                    rating: parseInt(values[ratingIndex]) || 0,
                    rowNum: i + 1
                });
            }
        }

        if (rows.length === 0) {
            showToast(t('admin.ratings.csvEmpty'), 'error');
            return;
        }

        renderCsvPreview(rows, 'rating');
    } catch (error) {
        console.error('Error parsing file:', error);
        showToast(t('admin.ratings.csvParseError'), 'error');
    }
}

// Tournament-kind preview path — Swiss-Manager .xlsx / .html / .xls export.
async function previewTournamentFile(file, kind) {
    const parse = window.tournamentParse;
    if (!parse) {
        showToast(t('admin.ratings.csvParseError'), 'error');
        return;
    }
    try {
        const text = await parse.extractText(file, typeof XLSX !== 'undefined' ? XLSX : null);
        const parsed = parse.parseTournamentExport(text, { kind, filename: file.name });
        csvTournamentParsed = parsed;

        const dateEl = document.getElementById('csvTournamentDate');
        const roundsEl = document.getElementById('csvTournamentRounds');
        const srcEl = document.getElementById('csvSourceFilename');
        if (dateEl && parsed.tournament_date) dateEl.value = parsed.tournament_date;
        if (roundsEl && parsed.rounds) roundsEl.value = parsed.rounds;
        if (srcEl) srcEl.value = parsed.source_filename || file.name;

        const validation = parse.validateParsedUpload(parsed);
        // Eligible rows feed the existing matched-row renderer. We map the
        // upload row shape into the {name, rowNum, ...} the renderer expects.
        const rows = validation.eligibleRows.map((r, i) => Object.assign({}, r, {
            name: r.raw_name,
            rowNum: i + 1,
        }));

        if (rows.length === 0) {
            // Surface the parser's reason instead of a generic "file is empty".
            const reasons = validation.warnings.slice();
            if (parsed.results.length > 0) reasons.push('All players have 0 games played');
            const detail = reasons.length ? `: ${reasons.join('; ')}` : '';
            showToast(t('admin.ratings.csvParseError') + detail, 'error');
            return;
        }

        renderCsvPreview(rows, kind);
    } catch (error) {
        console.error('Error parsing tournament file:', error);
        showToast(t('admin.ratings.csvParseError'), 'error');
    }
}

// Shared preview renderer — populates the modal preview table from the matched
// rows. Caller passes the kind so the right column layout is used.
function renderCsvPreview(rows, kind) {
    const result = processMatchedRows(rows, { kind });
    csvParsedData = result.csvParsedData;
    unmatchedStudentsData = result.unmatchedStudentsData;
    csvAmbiguousCount = result.ambiguousCount;

    // Repaint the preview table headers to match the kind.
    const previewSection = document.getElementById('csvPreviewSection');
    if (previewSection) {
        const thead = previewSection.querySelector('thead tr');
        if (thead) thead.innerHTML = csvPreviewHeaderHtml(kind);
    }

    document.getElementById('csvPreviewBody').innerHTML = result.previewRows.join('');
    document.getElementById('csvValidCount').textContent = result.validCount;
    document.getElementById('csvWarningCount').textContent = result.warningCount;
    document.getElementById('csvErrorCount').textContent = result.errorCount;
    document.getElementById('csvPreviewSection').style.display = 'block';

    updateAmbiguousCounter(result.ambiguousCount);

    document.getElementById('importCSVBtn').disabled = result.validCount === 0 || result.ambiguousCount > 0;
}

// Legacy function name for backward compatibility
async function previewCSVFile(event) {
    return previewRatingFile(event);
}

// Process rating file (extracted for reuse by file upload and Google Sheets loader)
async function processRatingFile(file, fileName = null) {
    const displayName = fileName || file.name;
    document.getElementById('csvFileName').textContent = displayName;

    try {
        const fileExt = displayName.split('.').pop().toLowerCase();
        let rows = [];

        if (fileExt === 'xlsx' || fileExt === 'xls') {
            // Parse Excel file using SheetJS
            const data = await file.arrayBuffer();
            const workbook = XLSX.read(data, { type: 'array' });
            const sheetName = workbook.SheetNames[0];
            const worksheet = workbook.Sheets[sheetName];
            const jsonData = XLSX.utils.sheet_to_json(worksheet, { header: 1 });

            // Excel format: Column A = Name, Column B = Rating
            // Skip header row (row 0)
            for (let i = 1; i < jsonData.length; i++) {
                const row = jsonData[i];
                if (row && row[0]) {
                    rows.push({
                        name: String(row[0] || '').trim(),
                        rating: parseInt(row[1]) || 0,
                        rowNum: i + 1
                    });
                }
            }
        } else {
            // Parse CSV file
            const text = await file.text();
            const lines = text.split('\n').filter(line => line.trim());

            if (lines.length < 2) {
                showToast(t('admin.ratings.csvEmpty'), 'error');
                return false;
            }

            // Parse header
            const headers = lines[0].split(',').map(h => h.trim().toLowerCase());
            const nameIndex = headers.findIndex(h => h === 'student_name' || h === 'name');
            const firstNameIndex = headers.findIndex(h => h === 'first_name' || h === 'firstname');
            const lastNameIndex = headers.findIndex(h => h === 'last_name' || h === 'lastname');
            const ratingIndex = headers.findIndex(h => h === 'rating');

            if (ratingIndex === -1) {
                showToast(t('admin.ratings.csvMissingRating'), 'error');
                return false;
            }

            if (nameIndex === -1 && (firstNameIndex === -1 || lastNameIndex === -1)) {
                showToast(t('admin.ratings.csvMissingName'), 'error');
                return false;
            }

            for (let i = 1; i < lines.length; i++) {
                const values = lines[i].split(',').map(v => v.trim());
                let studentName;
                if (nameIndex !== -1) {
                    studentName = values[nameIndex];
                } else {
                    studentName = `${values[firstNameIndex]} ${values[lastNameIndex]}`;
                }
                rows.push({
                    name: studentName,
                    rating: parseInt(values[ratingIndex]) || 0,
                    rowNum: i + 1
                });
            }
        }

        if (rows.length === 0) {
            showToast(t('admin.ratings.csvEmpty'), 'error');
            return false;
        }

        // Google Sheets path is rating-only — pass the rating kind explicitly.
        renderCsvPreview(rows, 'rating');
        return true;

    } catch (error) {
        console.error('Error parsing file:', error);
        showToast(t('admin.ratings.csvParseError'), 'error');
        return false;
    }
}

// Parse Google Sheets URL and extract spreadsheet ID and gid
function parseGoogleSheetsUrl(url) {
    // Match patterns like:
    // https://docs.google.com/spreadsheets/d/SPREADSHEET_ID/edit?gid=SHEET_GID#gid=SHEET_GID
    // https://docs.google.com/spreadsheets/d/SPREADSHEET_ID/edit#gid=SHEET_GID
    const spreadsheetMatch = url.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
    const gidMatch = url.match(/gid=(\d+)/);

    if (!spreadsheetMatch) {
        return null;
    }

    return {
        spreadsheetId: spreadsheetMatch[1],
        gid: gidMatch ? gidMatch[1] : '0' // Default to first sheet
    };
}

// Load Google Sheet and process it
async function loadGoogleSheet() {
    const urlInput = document.getElementById('googleSheetUrl');
    const url = urlInput.value.trim();

    if (!url) {
        showToast(t('admin.ratings.enterUrl') || 'Please enter a Google Sheets URL', 'error');
        return;
    }

    const parsed = parseGoogleSheetsUrl(url);
    if (!parsed) {
        showToast(t('admin.ratings.invalidUrl') || 'Invalid Google Sheets URL', 'error');
        return;
    }

    // Construct export URL
    const exportUrl = `https://docs.google.com/spreadsheets/d/${parsed.spreadsheetId}/export?format=xlsx&gid=${parsed.gid}`;

    // Show loading state on button
    const loadBtn = document.getElementById('loadGoogleSheetBtn');
    const originalContent = loadBtn.innerHTML;
    loadBtn.disabled = true;
    loadBtn.innerHTML = '<i data-lucide="loader" class="spin" style="width: 18px; height: 18px;"></i>';
    if (typeof lucide !== 'undefined') lucide.createIcons();

    try {
        // Show loading toast
        showToast(t('admin.ratings.loading') || 'Loading spreadsheet...', 'info');

        // Fetch the XLSX file
        const response = await fetch(exportUrl);
        if (!response.ok) {
            throw new Error(t('admin.ratings.fetchFailed') || 'Failed to fetch spreadsheet. Make sure it is publicly accessible.');
        }

        const blob = await response.blob();

        // Create a File object from the blob
        const file = new File([blob], 'google-sheet.xlsx', {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });

        // Use the reusable processing function
        // Pass null to use the file's actual name (google-sheet.xlsx) for extension detection
        // The display name is set separately
        document.getElementById('csvFileName').textContent = 'Google Sheet';
        const success = await processRatingFile(file, null);

        if (success) {
            showToast(t('admin.ratings.loadSuccess') || 'Spreadsheet loaded successfully', 'success');
        }

    } catch (error) {
        console.error('Error loading Google Sheet:', error);
        showToast(error.message || t('admin.ratings.loadFailed') || 'Failed to load spreadsheet', 'error');
    } finally {
        // Restore button state
        loadBtn.disabled = false;
        loadBtn.innerHTML = originalContent;
        if (typeof lucide !== 'undefined') lucide.createIcons();
    }
}

// Import CSV/Excel ratings or tournament results. Dispatches by csvImportKind.
async function importCSVRatings() {
    if (!csvParsedData || csvParsedData.length === 0) {
        showToast(t('admin.ratings.noValidData'), 'error');
        return;
    }
    // Non-admins cannot create students: drop any pending new-student rows so
    // the commit paths never call addStudent() (they are skipped instead).
    if (!canCreateStudents() && csvParsedData.some(item => item.__pendingStudent)) {
        csvParsedData = csvParsedData.filter(item => !item.__pendingStudent);
        showToast(t('students.createAdminOnly'), 'warning');
        if (csvParsedData.length === 0) return;
    }
    if (csvImportKind && csvImportKind !== 'rating') {
        return commitTournamentUpload(csvImportKind);
    }
    return commitRatingUpload();
}

async function commitRatingUpload() {
    const importBtn = document.getElementById('importCSVBtn');
    const cancelBtn = document.querySelector('#csvImportModal .btn-secondary');
    importBtn.disabled = true;
    if (cancelBtn) cancelBtn.disabled = true;
    importBtn.innerHTML = '<i data-lucide="loader" class="spin" style="width: 18px; height: 18px;"></i> Importing...';

    const progressContainer = document.getElementById('importProgressContainer');
    const progressBar = document.getElementById('importProgressBar');
    const progressPercent = document.getElementById('importProgressPercent');
    const progressCount = document.getElementById('importProgressCount');
    const progressStatus = document.getElementById('importProgressStatus');
    const progressText = document.getElementById('importProgressText');

    if (progressContainer) {
        progressContainer.style.display = 'block';
        progressBar.style.width = '0%';
        progressPercent.textContent = '0%';
        progressCount.textContent = `0 / ${csvParsedData.length}`;
        progressStatus.textContent = t('admin.ratings.processing') || 'Processing...';
        progressText.textContent = t('admin.ratings.importingRatings') || 'Importing ratings...';
    }

    try {
        let successCount = 0;
        let errorCount = 0;
        const total = csvParsedData.length;

        // First pass: materialize any __pendingStudent rows so every item has a real studentId.
        for (let i = 0; i < csvParsedData.length; i++) {
            const item = csvParsedData[i];
            if (item.__pendingStudent) {
                try {
                    const created = await window.supabaseData.addStudent({
                        firstName: item.__pendingStudent.firstName,
                        lastName: item.__pendingStudent.lastName,
                        branchId: item.__pendingStudent.branchId,
                        coachId: item.__pendingStudent.coachId,
                        status: 'active',
                    });
                    item.studentId = created.id;
                    if (Array.isArray(window.students)) window.students.push(created);
                    delete item.__pendingStudent;
                } catch (err) {
                    console.error(`Failed to create new student "${item.studentName}":`, err);
                    errorCount++;
                }
            }
            const progress = Math.round(((i + 1) / total) * 100);
            if (progressContainer) {
                progressBar.style.width = `${progress}%`;
                progressPercent.textContent = `${progress}%`;
                progressCount.textContent = `${i + 1} / ${total}`;
                progressStatus.textContent = errorCount > 0 ? `✗ ${errorCount}` : '';
            }
        }

        // Build the bulk payload from rows that resolved to a studentId.
        const ratingsToImport = csvParsedData
            .filter(item => item.studentId && item.rating)
            .map(item => ({
                studentId: item.studentId,
                rating: item.rating,
                ratingDate: item.ratingDate || null,
                source: 'csv_import',
            }));

        const sourceFilename =
            (window.csvImportFile && window.csvImportFile.name) ||
            (document.getElementById('csvFileName')?.textContent || '').trim() ||
            null;

        const result = ratingsToImport.length > 0 && window.supabaseData
            && typeof window.supabaseData.importStudentRatings === 'function'
            ? await window.supabaseData.importStudentRatings(ratingsToImport, sourceFilename)
            : { inserted: 0 };

        successCount = (result && typeof result.inserted === 'number') ? result.inserted : ratingsToImport.length;

        if (progressContainer) {
            progressBar.style.background = 'linear-gradient(90deg, #10b981, #059669)';
            progressBar.style.width = '100%';
            progressPercent.textContent = '100%';
            progressCount.textContent = `${total} / ${total}`;
            progressText.textContent = t('admin.ratings.importComplete') || 'Import complete!';
            progressStatus.textContent = `✓ ${successCount} imported | ✗ ${errorCount} failed`;
        }

        const unmatchedCount = unmatchedStudentsData.length;
        showToast(t('admin.ratings.importSummary', { matched: successCount, unmatched: unmatchedCount }), 'success');

        setTimeout(() => {
            closeCSVImportModal();
            loadRatingsData();
            if (unmatchedStudentsData.length > 0) showUnmatchedStudentsModal();
        }, 1500);

    } catch (error) {
        console.error('=== IMPORT FAILED ===', error);
        showToast(t('admin.ratings.importError'), 'error');
        if (progressContainer) {
            progressBar.style.background = '#ef4444';
            progressText.textContent = t('admin.ratings.importFailed') || 'Import failed!';
        }
    } finally {
        importBtn.disabled = false;
        if (cancelBtn) cancelBtn.disabled = false;
        importBtn.innerHTML = `<i data-lucide="upload" style="width: 18px; height: 18px;"></i> ${t('admin.ratings.import')}`;
        lucide.createIcons();
    }
}

// Commit a tournament-kind upload: header (kind/date/rounds/source) +
// per-student result rows. Backed by supabaseData.addTournamentUpload.
async function commitTournamentUpload(kind) {
    const importBtn = document.getElementById('importCSVBtn');
    const cancelBtn = document.querySelector('#csvImportModal .btn-secondary');
    importBtn.disabled = true;
    if (cancelBtn) cancelBtn.disabled = true;
    importBtn.innerHTML = '<i data-lucide="loader" class="spin" style="width: 18px; height: 18px;"></i> Importing...';

    const progressContainer = document.getElementById('importProgressContainer');
    const progressBar = document.getElementById('importProgressBar');
    const progressPercent = document.getElementById('importProgressPercent');
    const progressCount = document.getElementById('importProgressCount');
    const progressStatus = document.getElementById('importProgressStatus');
    const progressText = document.getElementById('importProgressText');

    if (progressContainer) {
        progressContainer.style.display = 'block';
        progressBar.style.background = '';
        progressBar.style.width = '0%';
        progressPercent.textContent = '0%';
        progressCount.textContent = `0 / ${csvParsedData.length}`;
        progressStatus.textContent = t('admin.ratings.processing') || 'Processing...';
        progressText.textContent = t('admin.ratings.importingTournament') || 'Importing tournament results...';
    }

    try {
        const dateEl = document.getElementById('csvTournamentDate');
        const roundsEl = document.getElementById('csvTournamentRounds');
        const srcEl = document.getElementById('csvSourceFilename');
        const tournament_date = (dateEl && dateEl.value) ? dateEl.value : (csvTournamentParsed && csvTournamentParsed.tournament_date) || null;
        const rounds = roundsEl && roundsEl.value ? parseInt(roundsEl.value, 10) : (csvTournamentParsed && csvTournamentParsed.rounds) || null;
        const source_filename = srcEl && srcEl.value ? srcEl.value : (csvTournamentParsed && csvTournamentParsed.source_filename) || null;

        if (!tournament_date) {
            showToast(t('admin.imports.dateRequired') || 'Tournament date is required', 'error');
            if (progressContainer) progressContainer.style.display = 'none';
            return;
        }

        // 'rated' has no canonical rounds — must be derived from the file or
        // entered by the admin. Reject the commit if neither produced one.
        if (kind === 'rated' && (!Number.isInteger(rounds) || rounds < 1 || rounds > 20)) {
            showToast(t('admin.imports.roundsRequired') || 'Rounds required for rated tournaments (1–20)', 'error');
            if (progressContainer) progressContainer.style.display = 'none';
            return;
        }

        // Fixed-kind tournaments must match their canonical round count or
        // the DB CHECK constraint will reject the insert.
        const roundsByKind = (window.tournamentParse && window.tournamentParse.ROUNDS_BY_KIND) || {};
        if (roundsByKind[kind] && rounds !== roundsByKind[kind]) {
            showToast(t('admin.imports.roundsFixedMismatch') || `This tournament type requires exactly ${roundsByKind[kind]} rounds`, 'error');
            if (progressContainer) progressContainer.style.display = 'none';
            return;
        }

        // Materialize any __pendingStudent rows into real students before the
        // tournament upload. Per-row failures are skipped, not fatal.
        const pendingIndices = [];
        for (let i = 0; i < csvParsedData.length; i++) {
            if (csvParsedData[i].__pendingStudent) pendingIndices.push(i);
        }
        const pendingTotal = pendingIndices.length;
        let newStudentFailures = 0;
        const finalRows = [];

        if (pendingTotal > 0 && progressContainer) {
            progressText.textContent = t('admin.ratings.creatingNewStudents') || 'Creating new students...';
            progressBar.style.width = '0%';
            progressPercent.textContent = '0%';
            progressCount.textContent = `0 / ${pendingTotal}`;
            progressStatus.textContent = '';
        }

        let pendingDone = 0;
        for (const item of csvParsedData) {
            if (item.__pendingStudent) {
                try {
                    const created = await window.supabaseData.addStudent({
                        firstName: item.__pendingStudent.firstName,
                        lastName: item.__pendingStudent.lastName,
                        branchId: item.__pendingStudent.branchId,
                        coachId: item.__pendingStudent.coachId,
                        status: 'active',
                    });
                    item.studentId = created.id;
                    if (Array.isArray(window.students)) window.students.push(created);
                    delete item.__pendingStudent;
                } catch (err) {
                    console.error(`Failed to create new student "${item.studentName}":`, err);
                    newStudentFailures++;
                    pendingDone++;
                    if (progressContainer && pendingTotal > 0) {
                        const pct = Math.round((pendingDone / pendingTotal) * 100);
                        progressBar.style.width = `${pct}%`;
                        progressPercent.textContent = `${pct}%`;
                        progressCount.textContent = `${pendingDone} / ${pendingTotal}`;
                        progressStatus.textContent = `✗ ${newStudentFailures}`;
                    }
                    continue;
                }
                pendingDone++;
                if (progressContainer && pendingTotal > 0) {
                    const pct = Math.round((pendingDone / pendingTotal) * 100);
                    progressBar.style.width = `${pct}%`;
                    progressPercent.textContent = `${pct}%`;
                    progressCount.textContent = `${pendingDone} / ${pendingTotal}`;
                    progressStatus.textContent = newStudentFailures > 0 ? `✗ ${newStudentFailures}` : '';
                }
            }
            if (item.studentId) finalRows.push(item);
        }
        if (newStudentFailures > 0) {
            showToast(`${newStudentFailures} new student(s) could not be created`, 'error');
        }

        if (progressContainer) {
            progressText.textContent = t('admin.ratings.importingTournament') || 'Importing tournament results...';
            progressBar.style.width = '0%';
            progressPercent.textContent = '0%';
            progressCount.textContent = `0 / ${finalRows.length}`;
            progressStatus.textContent = t('admin.ratings.processing') || 'Processing...';
        }

        const header = { kind, tournament_date, rounds, source_filename };
        const result = await window.supabaseData.addTournamentUpload(header, finalRows, (done, total) => {
            if (!progressContainer || !total) return;
            const pct = Math.round((done / total) * 100);
            progressBar.style.width = `${pct}%`;
            progressPercent.textContent = `${pct}%`;
            progressCount.textContent = `${done} / ${total}`;
        });

        if (progressContainer) {
            progressBar.style.background = 'linear-gradient(90deg, #10b981, #059669)';
            progressText.textContent = t('admin.ratings.importComplete') || 'Import complete!';
            const insertedCount = (result && typeof result.inserted === 'number') ? result.inserted : finalRows.length;
            progressStatus.textContent = `✓ ${insertedCount} imported`;
        }

        showToast(t('admin.coachKpi.uploadSuccess') || 'Upload committed — leaderboard refreshed', 'success');
        if (typeof window.dispatchEvent === 'function') {
            window.dispatchEvent(new CustomEvent('coachKpiUploadCommitted', { detail: { kind, upload_id: result && result.upload_id } }));
        }

        setTimeout(() => {
            closeCSVImportModal();
            loadRatingsData();
        }, 1500);

    } catch (error) {
        console.error('Tournament upload failed:', error);
        const msg = (error && error.message) || t('admin.coachKpi.uploadError') || 'Could not upload tournament';
        showToast(msg, 'error');
        if (progressContainer) {
            progressBar.style.background = '#ef4444';
            progressText.textContent = t('admin.ratings.importFailed') || 'Import failed!';
        }
    } finally {
        importBtn.disabled = false;
        if (cancelBtn) cancelBtn.disabled = false;
        importBtn.innerHTML = `<i data-lucide="upload" style="width: 18px; height: 18px;"></i> ${t('admin.ratings.import')}`;
        lucide.createIcons();
    }
}

// =============================================================
// Upload History tab (Ratings Management)
// =============================================================
const UPLOAD_HISTORY_CACHE_TTL_MS = 60 * 1000;
let _uploadHistoryCache = null;     // { rows, uploadersById, fetchedAt }
let _uploadHistoryActiveDetailId = null;

function switchRatingsView(view) {
    const main = document.getElementById('ratingsViewMain');
    const uploads = document.getElementById('ratingsViewUploads');
    if (!main || !uploads) return;

    if (view === 'uploads') {
        main.style.display = 'none';
        uploads.style.display = '';
        loadUploadHistory();
    } else {
        main.style.display = '';
        uploads.style.display = 'none';
    }

    document.querySelectorAll('#ratingsSection .kpi-view-btn[data-ratings-view]').forEach(btn => {
        const isActive = btn.getAttribute('data-ratings-view') === view;
        btn.classList.toggle('is-active', isActive);
        btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
    });

    if (typeof lucide !== 'undefined') lucide.createIcons();
}

function _setUploadHistoryStatus(message, color) {
    const tbody = document.getElementById('uploadHistoryTableBody');
    const cards = document.getElementById('mobileUploadHistoryCards');
    const safe = escapeHtml(message);
    if (tbody) {
        tbody.innerHTML = `<tr><td colspan="8" style="text-align: center; padding: 2rem; color: ${color};">${safe}</td></tr>`;
    }
    if (cards) {
        cards.innerHTML = `<div class="mobile-upload-empty" style="color: ${color};">${safe}</div>`;
    }
}

async function loadUploadHistory(forceRefresh = false) {
    const tbody = document.getElementById('uploadHistoryTableBody');
    if (!tbody) return;

    const now = Date.now();
    if (!forceRefresh && _uploadHistoryCache && (now - _uploadHistoryCache.fetchedAt) < UPLOAD_HISTORY_CACHE_TTL_MS) {
        renderUploadHistory();
        return;
    }

    _setUploadHistoryStatus('Loading…', '#94a3b8');

    try {
        const { data: rows, error } = await window.supabaseClient
            .from('unified_uploads')
            .select('*')
            .order('uploaded_at', { ascending: false })
            .limit(200);

        if (error) {
            const msg = (error.message || '').toLowerCase();
            if (error.code === '42P01' || error.code === 'PGRST205' || msg.includes('does not exist') || msg.includes('not found')) {
                _setUploadHistoryStatus('unified_uploads view missing — apply migration 041_upload_history.sql in Supabase.', '#b45309');
                return;
            }
            throw error;
        }

        const uploaderIds = Array.from(new Set((rows || []).map(r => r.uploaded_by).filter(Boolean)));
        let uploadersById = {};
        if (uploaderIds.length > 0) {
            const { data: users, error: usersErr } = await window.supabaseClient
                .from('users')
                .select('id,email')
                .in('id', uploaderIds);
            if (!usersErr && Array.isArray(users)) {
                for (const u of users) uploadersById[u.id] = u.email;
            }
        }

        _uploadHistoryCache = { rows: rows || [], uploadersById, fetchedAt: Date.now() };
        renderUploadHistory();
    } catch (err) {
        console.error('loadUploadHistory failed:', err);
        _setUploadHistoryStatus(`Failed to load: ${err && err.message ? err.message : 'unknown error'}`, '#ef4444');
    }
}

function _uploadHistoryViewModel(r, idx, uploadersById, unknownUser) {
    const isTournament = r.type === 'tournament';
    const docName = r.source_filename || r.label || '—';
    const typeText = isTournament ? (r.label || 'tournament') : 'rating_csv';
    const typeBadgeStyle = isTournament
        ? 'background:#dbeafe;color:#1d4ed8;'
        : 'background:#fef3c7;color:#92400e;';
    const effDate = r.effective_date ? formatUploadDate(r.effective_date) : '—';
    const uploadedAt = r.uploaded_at ? formatUploadDateTime(r.uploaded_at) : '—';
    const hasUploader = !!r.uploaded_by;
    const uploaderText = hasUploader
        ? (uploadersById[r.uploaded_by] || r.uploaded_by.slice(0, 8) + '…')
        : unknownUser;
    const rowCount = (r.row_count !== null && r.row_count !== undefined) ? String(r.row_count) : '—';
    return {
        idx: idx + 1,
        id: r.id,
        type: r.type,
        label: r.source_filename || r.label || '',
        docName,
        typeText,
        typeBadgeStyle,
        effDate,
        uploadedAt,
        uploaderText,
        hasUploader,
        rowCount
    };
}

function renderUploadHistory() {
    const tbody = document.getElementById('uploadHistoryTableBody');
    const cards = document.getElementById('mobileUploadHistoryCards');
    if (!tbody || !_uploadHistoryCache) return;

    const filterEl = document.getElementById('uploadHistoryFilter');
    const filter = filterEl ? filterEl.value : 'all';
    const rows = _uploadHistoryCache.rows.filter(r => filter === 'all' || r.type === filter);

    if (rows.length === 0) {
        const empty = t('admin.ratings.empty') || 'No uploads yet';
        _setUploadHistoryStatus(empty, '#94a3b8');
        if (typeof lucide !== 'undefined') lucide.createIcons();
        return;
    }

    const unknownUser = t('admin.ratings.unknownUser') || 'Unknown';
    const openLabel = t('admin.ratings.openBatch') || 'Open';
    const uploadersById = _uploadHistoryCache.uploadersById || {};

    const vm = rows.map((r, idx) => _uploadHistoryViewModel(r, idx, uploadersById, unknownUser));

    tbody.innerHTML = vm.map(v => {
        const uploaderCell = v.hasUploader
            ? escapeHtml(v.uploaderText)
            : `<span style="color:#94a3b8;">${escapeHtml(v.uploaderText)}</span>`;
        return `
            <tr>
                <td>${v.idx}</td>
                <td style="font-weight: 500;">${escapeHtml(v.docName)}</td>
                <td><span class="status-badge active" style="${v.typeBadgeStyle}">${escapeHtml(v.typeText)}</span></td>
                <td>${escapeHtml(v.effDate)}</td>
                <td>${uploaderCell}</td>
                <td>${escapeHtml(v.uploadedAt)}</td>
                <td>${escapeHtml(v.rowCount)}</td>
                <td>
                    <button class="btn btn-secondary upload-history-open-btn" style="padding: 0.35rem 0.75rem; font-size: 0.85rem;"
                            data-upload-id="${escapeHtml(v.id)}"
                            data-upload-type="${escapeHtml(v.type)}"
                            data-upload-label="${escapeHtml(v.label)}">
                        <i data-lucide="external-link" style="width: 14px; height: 14px;"></i>
                        <span>${escapeHtml(openLabel)}</span>
                    </button>
                </td>
            </tr>
        `;
    }).join('');

    if (cards) {
        cards.innerHTML = vm.map(v => {
            const rowsLabel = t('admin.ratings.colRows') || 'Rows';
            const uploadedLabel = t('admin.ratings.colUploadedAt') || 'Uploaded';
            const effLabel = t('admin.ratings.colEffectiveDate') || 'Effective';
            return `
                <div class="mobile-upload-card upload-history-open-btn"
                     role="button" tabindex="0"
                     data-upload-id="${escapeHtml(v.id)}"
                     data-upload-type="${escapeHtml(v.type)}"
                     data-upload-label="${escapeHtml(v.label)}">
                    <div class="mobile-upload-card-top">
                        <div class="mobile-upload-card-title">${escapeHtml(v.docName)}</div>
                        <span class="mobile-upload-card-type" style="${v.typeBadgeStyle}">${escapeHtml(v.typeText)}</span>
                    </div>
                    <div class="mobile-upload-card-meta">
                        <span class="mobile-upload-card-meta-item">${escapeHtml(effLabel)}: ${escapeHtml(v.effDate)}</span>
                        <span class="mobile-upload-card-meta-sep">·</span>
                        <span class="mobile-upload-card-meta-item">${escapeHtml(rowsLabel)}: ${escapeHtml(v.rowCount)}</span>
                    </div>
                    <div class="mobile-upload-card-meta">
                        <span class="mobile-upload-card-meta-item">${escapeHtml(uploadedLabel)}: ${escapeHtml(v.uploadedAt)}</span>
                    </div>
                    <div class="mobile-upload-card-meta mobile-upload-card-meta-faint">
                        <span class="mobile-upload-card-meta-item">${escapeHtml(v.uploaderText)}</span>
                    </div>
                    <div class="mobile-upload-card-actions">
                        <span class="mobile-upload-card-cta">
                            <i data-lucide="external-link" style="width: 14px; height: 14px;"></i>
                            ${escapeHtml(openLabel)}
                        </span>
                    </div>
                </div>
            `;
        }).join('');
    }

    const triggers = document.querySelectorAll('.upload-history-open-btn');
    triggers.forEach(el => {
        const handler = (e) => {
            e.preventDefault();
            openUploadDetail(
                el.getAttribute('data-upload-id'),
                el.getAttribute('data-upload-type'),
                el.getAttribute('data-upload-label')
            );
        };
        el.addEventListener('click', handler);
        if (el.classList.contains('mobile-upload-card')) {
            el.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') handler(e);
            });
        }
    });

    if (typeof lucide !== 'undefined') lucide.createIcons();
}

function formatUploadDate(d) {
    try {
        return new Date(d).toLocaleDateString();
    } catch (_) { return String(d); }
}
function formatUploadDateTime(d) {
    try {
        const dt = new Date(d);
        return dt.toLocaleString();
    } catch (_) { return String(d); }
}

function escapeHtml(s) {
    if (s === null || s === undefined) return '';
    return String(s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

async function openUploadDetail(uploadId, type, label) {
    _uploadHistoryActiveDetailId = uploadId;
    const modal = document.getElementById('uploadDetailModal');
    const tbody = document.getElementById('uploadDetailTbody');
    const thead = document.getElementById('uploadDetailThead');
    const titleEl = document.getElementById('uploadDetailTitle');
    const metaEl = document.getElementById('uploadDetailMeta');
    if (!modal || !tbody || !thead) return;

    titleEl.textContent = label || (type === 'tournament' ? 'Tournament upload' : 'Rating CSV');
    metaEl.textContent = `ID: ${uploadId}`;
    thead.innerHTML = '';
    tbody.innerHTML = '<tr><td style="text-align: center; padding: 2rem; color: #94a3b8;">Loading…</td></tr>';
    modal.classList.add('active');

    try {
        const studentNameById = buildStudentNameLookup();

        if (type === 'tournament') {
            const { data, error } = await window.supabaseClient
                .from('tournament_results')
                .select('rank,score,games_played,rating_before,rating_delta,avg_opp_rating,earned_razryad,student_id')
                .eq('upload_id', uploadId)
                .order('rank', { ascending: true });
            if (error) throw error;

            thead.innerHTML = `
                <tr>
                    <th>#</th>
                    <th>Student</th>
                    <th>Score</th>
                    <th>Games</th>
                    <th>Rating before</th>
                    <th>Δ</th>
                    <th>Avg opp</th>
                    <th>Razryad</th>
                </tr>`;
            if (!data || data.length === 0) {
                tbody.innerHTML = '<tr><td colspan="8" style="text-align: center; padding: 2rem; color: #94a3b8;">No rows</td></tr>';
            } else {
                tbody.innerHTML = data.map(r => `
                    <tr>
                        <td>${r.rank ?? '—'}</td>
                        <td>${escapeHtml(studentNameById[r.student_id] || r.student_id.slice(0, 8) + '…')}</td>
                        <td>${r.score ?? '—'}</td>
                        <td>${r.games_played ?? '—'}</td>
                        <td>${r.rating_before ?? '—'}</td>
                        <td>${r.rating_delta > 0 ? '+' : ''}${r.rating_delta ?? '—'}</td>
                        <td>${r.avg_opp_rating ?? '—'}</td>
                        <td>${escapeHtml(r.earned_razryad || '—')}</td>
                    </tr>
                `).join('');
            }
        } else {
            const { data, error } = await window.supabaseClient
                .from('student_ratings')
                .select('student_id,rating,rating_date,source')
                .eq('upload_id', uploadId)
                .order('rating', { ascending: false });
            if (error) throw error;

            thead.innerHTML = `
                <tr>
                    <th>#</th>
                    <th>Student</th>
                    <th>Rating</th>
                    <th>Date</th>
                    <th>Source</th>
                </tr>`;
            if (!data || data.length === 0) {
                tbody.innerHTML = '<tr><td colspan="5" style="text-align: center; padding: 2rem; color: #94a3b8;">No rows</td></tr>';
            } else {
                tbody.innerHTML = data.map((r, i) => `
                    <tr>
                        <td>${i + 1}</td>
                        <td>${escapeHtml(studentNameById[r.student_id] || r.student_id.slice(0, 8) + '…')}</td>
                        <td>${r.rating ?? '—'}</td>
                        <td>${r.rating_date ? formatUploadDate(r.rating_date) : '—'}</td>
                        <td>${escapeHtml(r.source || '—')}</td>
                    </tr>
                `).join('');
            }
        }
    } catch (err) {
        console.error('openUploadDetail failed:', err);
        tbody.innerHTML = `<tr><td colspan="8" style="text-align: center; padding: 2rem; color: #ef4444;">Failed to load: ${escapeHtml(err && err.message ? err.message : 'unknown error')}</td></tr>`;
    }

    if (typeof lucide !== 'undefined') lucide.createIcons();
}

function closeUploadDetailModal() {
    const modal = document.getElementById('uploadDetailModal');
    if (modal) modal.classList.remove('active');
    _uploadHistoryActiveDetailId = null;
}

function buildStudentNameLookup() {
    const map = {};
    if (Array.isArray(window.students)) {
        for (const s of window.students) {
            const first = s.firstName || s.first_name || '';
            const last  = s.lastName  || s.last_name  || '';
            map[s.id] = `${last} ${first}`.trim() || s.name || s.id;
        }
    }
    return map;
}

// Show unmatched students modal
function showUnmatchedStudentsModal() {
    const modal = document.getElementById('unmatchedStudentsModal');
    if (!modal) return;

    const listContainer = document.getElementById('unmatchedStudentsList');
    const countElement = document.getElementById('unmatchedCount');

    // Build the list HTML
    let listHtml = '<table style="width: 100%; border-collapse: collapse;">';
    listHtml += `
        <thead>
            <tr style="background: #f8fafc;">
                <th style="padding: 0.75rem; text-align: left; border-bottom: 2px solid #e2e8f0; font-weight: 600;">#</th>
                <th style="padding: 0.75rem; text-align: left; border-bottom: 2px solid #e2e8f0; font-weight: 600;">Name</th>
                <th style="padding: 0.75rem; text-align: right; border-bottom: 2px solid #e2e8f0; font-weight: 600;">Rating</th>
            </tr>
        </thead>
        <tbody>
    `;

    for (const student of unmatchedStudentsData) {
        listHtml += `
            <tr>
                <td style="padding: 0.5rem 0.75rem; border-bottom: 1px solid #f1f5f9; color: #64748b;">${student.rowNum}</td>
                <td style="padding: 0.5rem 0.75rem; border-bottom: 1px solid #f1f5f9;">${student.name}</td>
                <td style="padding: 0.5rem 0.75rem; border-bottom: 1px solid #f1f5f9; text-align: right; font-weight: 500;">${student.rating}</td>
            </tr>
        `;
    }

    listHtml += '</tbody></table>';

    listContainer.innerHTML = listHtml;
    countElement.textContent = unmatchedStudentsData.length;

    modal.classList.add('active');
    lucide.createIcons();
}

// Close unmatched students modal
function closeUnmatchedModal() {
    const modal = document.getElementById('unmatchedStudentsModal');
    if (modal) {
        modal.classList.remove('active');
    }
}

// Copy unmatched students list to clipboard
function copyUnmatchedList() {
    if (!unmatchedStudentsData || unmatchedStudentsData.length === 0) return;

    const text = unmatchedStudentsData
        .map(s => `${s.rowNum}. ${s.name} - ${s.rating}`)
        .join('\n');

    navigator.clipboard.writeText(text).then(() => {
        showToast(t('admin.ratings.listCopied'), 'success');
    }).catch(err => {
        console.error('Failed to copy:', err);
    });
}

// ========================================
// ATTENDANCE MANAGEMENT
// ========================================

// Attendance state variables
let attendanceCurrentBranch = null;
let attendanceCurrentSchedule = 'mon_wed';
let attendanceCurrentYear = new Date().getFullYear();
let attendanceCurrentMonth = new Date().getMonth(); // 0-indexed
let attendanceCurrentTimeSlot = 'all';
let attendanceCurrentCoach = 'all'; // 'all', coachId UUID, or 'unassigned'
let attendanceCurrentCoachName = null; // Full coach name for coach-specific time slot logic
let attendanceRoleInfo = null; // { isAdmin, coachId, email } — resolved on first attendance-tab init

/**
 * Resolve and cache the auth user's role for the attendance tab.
 * When the user is a coach (not admin) the tab is locked to their coach id —
 * see attendance-role-lock.js for the policy.
 */
async function loadAttendanceRoleInfo() {
    if (attendanceRoleInfo) return attendanceRoleInfo;
    try {
        if (window.supabaseAuth && typeof window.supabaseAuth.getRoleInfo === 'function') {
            attendanceRoleInfo = await window.supabaseAuth.getRoleInfo();
        } else {
            attendanceRoleInfo = { isAdmin: false, coachId: null, email: null };
        }
    } catch (e) {
        console.warn('attendance: role lookup failed, defaulting to unlocked', e);
        attendanceRoleInfo = { isAdmin: false, coachId: null, email: null };
    }
    return attendanceRoleInfo;
}
let attendanceCalendarData = [];
let attendanceStudentAliases = [];
let attendanceExcelParsedData = null;
let attendanceImportCurrentStep = 1;
let attendanceMatchedNames = [];
let attendanceSearchQuery = ''; // Search filter for student names
let attendanceStudentScheduleAssignments = {}; // { studentId: 'mon_wed' | 'tue_thu' | 'sat_sun' | null }
let attendanceCurrentScheduleStudents = new Set(); // Students with time slot assignments in CURRENT schedule
// Migration 076/077: records every assignment chain that contributes a student
// to a DISPLAYED slot index, keyed `${studentId}:${slotIdx}` → array of
// { logicalSlotId, physicalIndex }. Cleared and rebuilt on every
// loadAttendanceData run. deleteStudentFromCalendar consults it so a student on
// a tombstoned logical slot is hidden by that orphan chain's own logical id +
// physical index (which the displayed-position resolution can no longer reach),
// instead of the displayed slot's chain. See RALPH_TASK_tombstone-delete-anywhere.md.
let _assignmentChainsBySlot = {};
let attendanceHideEmptyRows = true; // Hide empty placeholder rows by default
let attendanceCurrentMode = 'present'; // Current attendance marking mode: 'present', 'excused', or 'absent'
let mobileCalendarOffset = 0; // Mobile: tracks which 4-day chunk (0, 4, 8, 12...)

/**
 * Find an attendance record matching date AND current time slot filter.
 * When timeSlot filter is 'all' or empty, matches any record for that date.
 * Otherwise, matches only records whose time_slot matches the filter (or null).
 */
function findAttendanceRecord(attendanceArray, dateStr) {
    const slotFilter = attendanceCurrentTimeSlot;
    if (!slotFilter || slotFilter === 'all') {
        return attendanceArray.find(a => a.attendance_date === dateStr);
    }
    // Prefer exact time_slot match; fall back to null time_slot record
    const exact = attendanceArray.find(a => a.attendance_date === dateStr && a.time_slot === slotFilter);
    if (exact) return exact;
    return attendanceArray.find(a => a.attendance_date === dateStr && !a.time_slot);
}

function findAttendanceIndex(attendanceArray, dateStr) {
    const slotFilter = attendanceCurrentTimeSlot;
    if (!slotFilter || slotFilter === 'all') {
        return attendanceArray.findIndex(a => a.attendance_date === dateStr);
    }
    const exact = attendanceArray.findIndex(a => a.attendance_date === dateStr && a.time_slot === slotFilter);
    if (exact !== -1) return exact;
    return attendanceArray.findIndex(a => a.attendance_date === dateStr && !a.time_slot);
}

// Save attendance filter state to localStorage
function saveAttendanceFilterState() {
    try {
        const state = {
            branch: attendanceCurrentBranch,
            schedule: attendanceCurrentSchedule,
            timeSlot: attendanceCurrentTimeSlot,
            coach: attendanceCurrentCoach,
            year: attendanceCurrentYear,
            month: attendanceCurrentMonth
        };
        localStorage.setItem('attendanceFilterState', JSON.stringify(state));
    } catch (error) {
        console.error('Error saving attendance filter state:', error);
    }
}

// Load attendance filter state from localStorage
function loadAttendanceFilterState() {
    try {
        const savedState = localStorage.getItem('attendanceFilterState');
        if (savedState) {
            const state = JSON.parse(savedState);
            return state;
        }
    } catch (error) {
        console.error('Error loading attendance filter state:', error);
    }
    return null;
}

// Time slots cache: loaded from `time_slots` table (P2 + versioning in migration 049).
// Key shape: `${branchName.toLowerCase()}|${coachName.toLowerCase()}|${scheduleType}|${YYYY-MM}`
// Value: array of { id, logicalSlotId, time: "H:MM-H:MM", label, slotIndex } sorted by slotIndex,
// containing the *latest* slot version with effective_from <= last day of YYYY-MM.
// null cache = not yet loaded for ANY month; bucket miss = fallback to ATTENDANCE_TIME_SLOTS_* arrays.
let TIME_SLOTS_CACHE = null;
const TIME_SLOTS_CACHE_LOADING = {};   // monthKey -> Promise
const TIME_SLOTS_CACHE_LOADED = {};    // monthKey -> true once a successful load completed

function _currentAttendanceMonthKey() {
    // attendanceCurrentYear/Month are top-level `let`s declared further down the file.
    // Use a try/catch to dodge the temporal dead zone during boot.
    try {
        if (typeof attendanceCurrentYear === 'number' && typeof attendanceCurrentMonth === 'number') {
            return `${attendanceCurrentYear}-${String(attendanceCurrentMonth + 1).padStart(2, '0')}`;
        }
    } catch (_) { /* TDZ */ }
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function _monthKeyFromYM(year, month) {
    return `${year}-${String(month + 1).padStart(2, '0')}`;
}

function _monthEndDate(year, month) {
    const lastDay = new Date(year, month + 1, 0).getDate();
    return `${year}-${String(month + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
}

async function loadTimeSlotsCache(year, month) {
    // Default to attendance view month if globals are initialized, else today.
    let targetYear = year;
    let targetMonth = month;
    if (targetYear === undefined || targetMonth === undefined) {
        try {
            if (typeof attendanceCurrentYear === 'number' && typeof attendanceCurrentMonth === 'number') {
                targetYear = attendanceCurrentYear;
                targetMonth = attendanceCurrentMonth;
            }
        } catch (_) { /* TDZ */ }
        if (targetYear === undefined || targetMonth === undefined) {
            const d = new Date();
            targetYear = d.getFullYear();
            targetMonth = d.getMonth();
        }
    }
    const monthKey = _monthKeyFromYM(targetYear, targetMonth);
    const monthEnd = _monthEndDate(targetYear, targetMonth);

    if (TIME_SLOTS_CACHE_LOADING[monthKey]) return TIME_SLOTS_CACHE_LOADING[monthKey];
    if (TIME_SLOTS_CACHE && TIME_SLOTS_CACHE_LOADED[monthKey]) return TIME_SLOTS_CACHE;

    TIME_SLOTS_CACHE_LOADING[monthKey] = (async () => {
        try {
            // Load all versions whose effective_from <= the displayed month's last day,
            // then keep only the latest version per (branch, coach, schedule, slot_index).
            const { data, error } = await window.supabaseClient
                .from('time_slots')
                .select(`
                    id, branch_id, coach_id, schedule_type, slot_index,
                    start_time, end_time, label, effective_from, deleted_at,
                    logical_slot_id,
                    branches!inner(name),
                    coaches!time_slots_coach_id_fkey(first_name, last_name)
                `)
                .lte('effective_from', monthEnd)
                .order('branch_id')
                .order('coach_id')
                .order('schedule_type')
                .order('slot_index')
                .order('effective_from', { ascending: false });
            if (error) throw error;

            if (TIME_SLOTS_CACHE === null) TIME_SLOTS_CACHE = {};

            // Drop any previously cached entries for this month (we're refreshing it).
            for (const k of Object.keys(TIME_SLOTS_CACHE)) {
                if (k.endsWith(`|${monthKey}`)) delete TIME_SLOTS_CACHE[k];
            }

            const seenSlot = new Set();
            const fmt = (t) => {
                const [h, m] = t.split(':');
                return `${parseInt(h, 10)}:${m}`;
            };
            for (const row of data || []) {
                const slotKey = `${row.branch_id}|${row.coach_id}|${row.schedule_type}|${row.slot_index}`;
                if (seenSlot.has(slotKey)) continue; // earlier (later effective_from) wins
                seenSlot.add(slotKey);
                // Tombstone wins: if the latest version is soft-deleted, hide the
                // slot for this month — don't fall through to older versions.
                if (row.deleted_at) continue;
                const branchName = (row.branches?.name || '').toLowerCase();
                const coachFirst = row.coaches?.first_name || '';
                const coachLast = row.coaches?.last_name || '';
                const coachName = `${coachFirst} ${coachLast}`.trim().toLowerCase();
                const cacheKey = `${branchName}|${coachName}|${row.schedule_type}|${monthKey}`;
                if (!TIME_SLOTS_CACHE[cacheKey]) TIME_SLOTS_CACHE[cacheKey] = [];
                TIME_SLOTS_CACHE[cacheKey].push({
                    id: row.id,
                    logicalSlotId: row.logical_slot_id || null,
                    time: `${fmt(row.start_time)}-${fmt(row.end_time)}`,
                    label: row.label,
                    slotIndex: row.slot_index
                });
            }
            // Render order: chronological by start time, slot_index only as
            // tiebreaker. Indexes reflect creation history, so a slot created
            // after its chronological neighbors (e.g. a new 9:00-10:00 that
            // sorts to render position 0 while carrying the HIGHEST slot_index)
            // would otherwise display out of order. Reordering here cannot
            // re-home students: rows with a logical_slot_id resolve it ->
            // current array position (migration 076); legacy no-logical-id rows
            // resolve their stored time_slot_index (== slot_index) -> current
            // array position via getSlotPositionForSlotIndex. NOTE: prod data
            // disproved the old assumption that legacy rows only live on
            // fallback-only schedules — Halyk carries 133 such rows on DB-mode
            // buckets, so the positional resolution above is load-bearing
            // (specs/slot-empty-fix-20260903.md).
            const _slotStartMin = (t) => {
                const m = /^(\d{1,2}):(\d{2})/.exec(t || '');
                return m ? (parseInt(m[1], 10) * 60 + parseInt(m[2], 10)) : Number.MAX_SAFE_INTEGER;
            };
            for (const k of Object.keys(TIME_SLOTS_CACHE)) {
                if (k.endsWith(`|${monthKey}`)) {
                    TIME_SLOTS_CACHE[k].sort((a, b) =>
                        (_slotStartMin(a.time) - _slotStartMin(b.time)) || (a.slotIndex - b.slotIndex));
                }
            }
            TIME_SLOTS_CACHE_LOADED[monthKey] = true;
            const bucketCount = Object.keys(TIME_SLOTS_CACHE).filter(k => k.endsWith(`|${monthKey}`)).length;
            console.log('[time_slots] cache loaded for', monthKey, ':', bucketCount, 'buckets');
            return TIME_SLOTS_CACHE;
        } catch (err) {
            console.error('[time_slots] cache load failed for', monthKey, '; falling back to hard-coded arrays', err);
            if (TIME_SLOTS_CACHE === null) TIME_SLOTS_CACHE = {};
            return TIME_SLOTS_CACHE;
        } finally {
            delete TIME_SLOTS_CACHE_LOADING[monthKey];
        }
    })();
    return TIME_SLOTS_CACHE_LOADING[monthKey];
}

async function reloadTimeSlotsCache(year, month) {
    // Invalidate just the target month (defaults to current attendance month).
    let targetYear = year;
    let targetMonth = month;
    if (targetYear === undefined || targetMonth === undefined) {
        try {
            if (typeof attendanceCurrentYear === 'number' && typeof attendanceCurrentMonth === 'number') {
                targetYear = attendanceCurrentYear;
                targetMonth = attendanceCurrentMonth;
            }
        } catch (_) { /* TDZ */ }
        if (targetYear === undefined || targetMonth === undefined) {
            const d = new Date();
            targetYear = d.getFullYear();
            targetMonth = d.getMonth();
        }
    }
    const monthKey = _monthKeyFromYM(targetYear, targetMonth);
    delete TIME_SLOTS_CACHE_LOADED[monthKey];
    delete TIME_SLOTS_CACHE_LOADING[monthKey];
    if (TIME_SLOTS_CACHE) {
        for (const k of Object.keys(TIME_SLOTS_CACHE)) {
            if (k.endsWith(`|${monthKey}`)) delete TIME_SLOTS_CACHE[k];
        }
    }
    return loadTimeSlotsCache(targetYear, targetMonth);
}
window.reloadTimeSlotsCache = reloadTimeSlotsCache;

function getTimeSlotLabel(branchName, scheduleType, coachName, timeString, monthKey) {
    if (!TIME_SLOTS_CACHE) return null;
    const mk = monthKey || _currentAttendanceMonthKey();
    const key = `${(branchName || '').toLowerCase()}|${(coachName || '').toLowerCase()}|${scheduleType}|${mk}`;
    const bucket = TIME_SLOTS_CACHE[key];
    if (!bucket) return null;
    const match = bucket.find(s => s.time === timeString);
    return match?.label || null;
}
window.getTimeSlotLabel = getTimeSlotLabel;

function getTimeSlotIdForTime(branchName, scheduleType, coachName, timeString, monthKey) {
    if (!TIME_SLOTS_CACHE) return null;
    const mk = monthKey || _currentAttendanceMonthKey();
    const key = `${(branchName || '').toLowerCase()}|${(coachName || '').toLowerCase()}|${scheduleType}|${mk}`;
    const bucket = TIME_SLOTS_CACHE[key];
    if (!bucket) return null;
    const match = bucket.find(s => s.time === timeString);
    return match?.id || null;
}
window.getTimeSlotIdForTime = getTimeSlotIdForTime;

// Stable logical_slot_id (migration 076) for the slot matching `timeString`.
// Attendance marks store this — NOT the per-version time_slots.id — so a mark
// survives slot re-timing/renumbering.
function getLogicalSlotIdForTime(branchName, scheduleType, coachName, timeString, monthKey) {
    if (!TIME_SLOTS_CACHE) return null;
    const mk = monthKey || _currentAttendanceMonthKey();
    const key = `${(branchName || '').toLowerCase()}|${(coachName || '').toLowerCase()}|${scheduleType}|${mk}`;
    const bucket = TIME_SLOTS_CACHE[key];
    if (!bucket) return null;
    const match = bucket.find(s => s.time === timeString);
    return match?.logicalSlotId || null;
}
window.getLogicalSlotIdForTime = getLogicalSlotIdForTime;

// Logical_slot_id (migration 076) for the slot at display position `position`
// in a coach's bucket. `position` is the render-order index used by the
// calendar (drag-drop / add-student / hide), which equals the array position
// in the compacted, slotIndex-sorted bucket. Best-effort: null when the cache
// bucket is missing so callers fall back to the positional index.
function getLogicalSlotIdForPosition(branchName, scheduleType, coachName, position, monthKey) {
    if (!TIME_SLOTS_CACHE || typeof position !== 'number' || position < 0) return null;
    const mk = monthKey || _currentAttendanceMonthKey();
    const key = `${(branchName || '').toLowerCase()}|${(coachName || '').toLowerCase()}|${scheduleType}|${mk}`;
    const bucket = TIME_SLOTS_CACHE[key];
    if (!bucket) return null;
    return bucket[position]?.logicalSlotId || null;
}
window.getLogicalSlotIdForPosition = getLogicalSlotIdForPosition;

// Reverse of getLogicalSlotIdForPosition: the current render position of the
// slot carrying `logicalSlotId` in a coach's bucket. This is the renumber-safe
// membership resolver — an assignment's stored time_slot_index may be stale
// after a restructure, but its logical_slot_id always finds the slot's current
// display position. Returns null when the slot is absent (e.g. tombstoned this
// month); the caller then falls back to the stored positional index so the
// student stays visible where they were, and records the orphan chain so delete
// can still hide it by its own logical id. See RALPH_TASK_tombstone-delete-anywhere.md.
function getSlotPositionForLogicalId(branchName, scheduleType, coachName, logicalSlotId, monthKey) {
    if (!TIME_SLOTS_CACHE || !logicalSlotId) return null;
    const mk = monthKey || _currentAttendanceMonthKey();
    const key = `${(branchName || '').toLowerCase()}|${(coachName || '').toLowerCase()}|${scheduleType}|${mk}`;
    const bucket = TIME_SLOTS_CACHE[key];
    if (!bucket) return null;
    const pos = bucket.findIndex(s => s.logicalSlotId === logicalSlotId);
    return pos >= 0 ? pos : null;
}
window.getSlotPositionForLogicalId = getSlotPositionForLogicalId;

// Current render position of the slot whose PHYSICAL slot_index === `slotIndex`
// in a coach's bucket. This is the renumber-safe resolver for legacy assignment
// rows that never got a logical_slot_id (migration 076 left them NULL because
// their bucket was in fallback mode when it ran). Their stored time_slot_index
// equals the slot's stable slot_index (that is how 076 backfilled), NOT a render
// position — so a new earlier slot that shifts the chronological order must not
// be treated as their slot. Map slot_index -> the slot carrying it -> its
// current array position. Returns null when the cache bucket is missing (true
// fallback schedules) or the index has no live slot, so callers keep the stored
// index. See specs/slot-empty-fix-20260903.md.
function getSlotPositionForSlotIndex(branchName, scheduleType, coachName, slotIndex, monthKey) {
    if (!TIME_SLOTS_CACHE || typeof slotIndex !== 'number' || slotIndex < 0) return null;
    const mk = monthKey || _currentAttendanceMonthKey();
    const key = `${(branchName || '').toLowerCase()}|${(coachName || '').toLowerCase()}|${scheduleType}|${mk}`;
    const bucket = TIME_SLOTS_CACHE[key];
    if (!bucket) return null;
    const pos = bucket.findIndex(s => s.slotIndex === slotIndex);
    return pos >= 0 ? pos : null;
}
window.getSlotPositionForSlotIndex = getSlotPositionForSlotIndex;

// Physical time_slots.slot_index of the slot at display position `position`.
// Write paths (add / drag / hide) store this — NOT the render position — as
// student_time_slot_assignments.time_slot_index, so the value matches how
// migration 076 backfilled assignments (a.time_slot_index = ts.slot_index) and
// so the RPC's legacy-index fallback resolves the right row when display
// position ≠ physical index (tombstone skew). Null on cache miss so callers
// fall back to the display position (legacy schedules with no cache bucket).
function getSlotIndexForPosition(branchName, scheduleType, coachName, position, monthKey) {
    if (!TIME_SLOTS_CACHE || typeof position !== 'number' || position < 0) return null;
    const mk = monthKey || _currentAttendanceMonthKey();
    const key = `${(branchName || '').toLowerCase()}|${(coachName || '').toLowerCase()}|${scheduleType}|${mk}`;
    const bucket = TIME_SLOTS_CACHE[key];
    if (!bucket) return null;
    const slot = bucket[position];
    return (slot && typeof slot.slotIndex === 'number') ? slot.slotIndex : null;
}
window.getSlotIndexForPosition = getSlotIndexForPosition;

function canEditCurrentSlots() {
    if (!attendanceRoleInfo) return false;
    // A specific coach must be selected — time_slots rows are keyed per-coach,
    // so "All Coaches" / "Unassigned" has no single row to edit.
    if (!attendanceCurrentCoachName) return false;
    // Migration 079: any dashboard user (admin, coach, or can_edit_students)
    // may edit slots on ANY coach's calendar. RLS enforces the actual
    // permission; the only UI requirement left is that a concrete coach
    // context is selected above.
    return true;
}

function editButtonHiddenReason() {
    if (!attendanceRoleInfo) return null;
    // Any dashboard user can edit slots once a concrete coach is picked, so the
    // "select a coach first" hint now applies to everyone (migration 079).
    if (!attendanceCurrentCoachName) return 'no_coach_selected';
    return null;
}

let editingTimeSlotContext = null;

async function openEditTimeSlotModal(timeSlot) {
    // Ensure cache is loaded for the currently displayed month before resolving
    // the slot id. A click during page load (cache=null) would otherwise hit
    // the fallback-id alert even when the row exists in the DB.
    try {
        const mk = _currentAttendanceMonthKey();
        if (TIME_SLOTS_CACHE === null || !TIME_SLOTS_CACHE_LOADED[mk]) {
            await loadTimeSlotsCache();
        }
    } catch (_) { /* fall through; we'll alert below if still null */ }

    const id = getTimeSlotIdForTime(
        attendanceCurrentBranch,
        attendanceCurrentSchedule,
        attendanceCurrentCoachName,
        timeSlot
    );
    if (!id) {
        alert(t('admin.attendance.editTimeSlot.notAvailable') || 'This slot has no DB id (likely a fallback row). Edits are not available yet.');
        return;
    }
    const monthKey = _currentAttendanceMonthKey();
    const key = `${(attendanceCurrentBranch || '').toLowerCase()}|${(attendanceCurrentCoachName || '').toLowerCase()}|${attendanceCurrentSchedule}|${monthKey}`;
    const bucket = TIME_SLOTS_CACHE?.[key] || [];
    const row = bucket.find(s => s.id === id);

    const [startStr, endStr] = (row?.time || timeSlot).split('-');
    const padTime = (t) => {
        const [h, m] = t.split(':');
        return `${String(h).padStart(2, '0')}:${m}`;
    };

    document.getElementById('editTimeSlotId').value = id;
    document.getElementById('editTimeSlotStart').value = padTime(startStr);
    document.getElementById('editTimeSlotEnd').value = padTime(endStr);
    document.getElementById('editTimeSlotLabel').value = row?.label || '';
    document.getElementById('editTimeSlotError').style.display = 'none';

    // UX guard: tell the user which month the change applies to (P5).
    const noteEl = document.getElementById('editTimeSlotEffectiveFromNote');
    if (noteEl) {
        const lang = (typeof getLanguage === 'function') ? getLanguage() : 'en';
        const monthNames = lang === 'ru'
            ? ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь']
            : lang === 'kk'
            ? ['Қаңтар', 'Ақпан', 'Наурыз', 'Сәуір', 'Мамыр', 'Маусым', 'Шілде', 'Тамыз', 'Қыркүйек', 'Қазан', 'Қараша', 'Желтоқсан']
            : ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
        const monthLabel = `${monthNames[attendanceCurrentMonth]} ${attendanceCurrentYear}`;
        const tpl = t('admin.attendance.editTimeSlot.effectiveFromNote') ||
            'Changes apply to {month} onward. Previous months remain unchanged.';
        noteEl.textContent = tpl.replace('{month}', monthLabel);
    }

    editingTimeSlotContext = {
        id,
        branch: attendanceCurrentBranch,
        schedule: attendanceCurrentSchedule,
        coachName: attendanceCurrentCoachName
    };

    document.getElementById('editTimeSlotModal').classList.add('active');
    if (window.lucide?.createIcons) window.lucide.createIcons();
}
window.openEditTimeSlotModal = openEditTimeSlotModal;

function closeEditTimeSlotModal() {
    document.getElementById('editTimeSlotModal').classList.remove('active');
    editingTimeSlotContext = null;
}
window.closeEditTimeSlotModal = closeEditTimeSlotModal;

// NEVER .update() time_slots directly — use edit_time_slot_versioned RPC. See migration 049.
async function saveTimeSlotEdit() {
    const errEl = document.getElementById('editTimeSlotError');
    errEl.style.display = 'none';
    if (!editingTimeSlotContext) return;

    const id = document.getElementById('editTimeSlotId').value;
    const startVal = document.getElementById('editTimeSlotStart').value;
    const endVal   = document.getElementById('editTimeSlotEnd').value;
    const labelVal = (document.getElementById('editTimeSlotLabel').value || '').trim();

    if (!startVal || !endVal) {
        errEl.textContent = t('admin.attendance.editTimeSlot.errBothTimes') || 'Please enter both start and end time.';
        errEl.style.display = 'block';
        return;
    }
    if (startVal >= endVal) {
        errEl.textContent = t('admin.attendance.editTimeSlot.errEndAfterStart') || 'End time must be after start time.';
        errEl.style.display = 'block';
        return;
    }

    // Effective-from = first day of the displayed attendance month. Past months
    // viewed via the calendar continue to render the previous version; only the
    // displayed month onward sees this change.
    const currentMonthStart = `${attendanceCurrentYear}-${String(attendanceCurrentMonth + 1).padStart(2, '0')}-01`;

    try {
        const { data, error } = await window.supabaseClient
            .rpc('edit_time_slot_versioned', {
                p_slot_id: id,
                p_start: `${startVal}:00`,
                p_end:   `${endVal}:00`,
                p_label: labelVal || null,
                p_effective_from: currentMonthStart
            });
        if (error) throw error;
        if (!data) {
            throw new Error(t('admin.attendance.editTimeSlot.errPermission') || 'You do not have permission to edit this slot. Contact an admin.');
        }

        await window.reloadTimeSlotsCache(attendanceCurrentYear, attendanceCurrentMonth);
        closeEditTimeSlotModal();
        // Re-resolve every student's slot membership against the fresh slot cache
        // BEFORE re-rendering. Rendering alone would draw stale
        // student.timeSlotIndexes (computed in loadAttendanceData) against the new
        // chronological slot order, shifting groups by one slot. loadAttendanceData
        // ends in renderAttendanceCalendar(), so this is a single re-render.
        if (typeof loadAttendanceData === 'function') {
            await loadAttendanceData();
        }
    } catch (err) {
        console.error('[time_slots] save failed', err);
        errEl.textContent = err?.message || t('admin.attendance.editTimeSlot.errSaveFailed') || 'Save failed.';
        errEl.style.display = 'block';
    }
}
window.saveTimeSlotEdit = saveTimeSlotEdit;

async function deleteTimeSlot() {
    if (!editingTimeSlotContext) return;
    const id = document.getElementById('editTimeSlotId').value;
    if (!confirm(t('admin.attendance.editTimeSlot.deleteConfirm') || 'Delete this time slot? Any students assigned to this index will lose their slot mapping.')) return;
    const errEl = document.getElementById('editTimeSlotError');
    errEl.style.display = 'none';
    // Soft-delete: insert a tombstone version effective from the displayed
    // month's first day. Past months keep showing the prior version, current
    // and future months hide the slot. Hard DELETE would erase history and
    // leave a silent gap in the calendar (see migration 065).
    const currentMonthStart = `${attendanceCurrentYear}-${String(attendanceCurrentMonth + 1).padStart(2, '0')}-01`;
    try {
        const { data, error } = await window.supabaseClient
            .rpc('delete_time_slot_versioned', {
                p_slot_id: id,
                p_effective_from: currentMonthStart
            });
        if (error) throw error;
        if (!data) {
            throw new Error(t('admin.attendance.editTimeSlot.errPermission') || 'You do not have permission to edit this slot. Contact an admin.');
        }
        await window.reloadTimeSlotsCache(attendanceCurrentYear, attendanceCurrentMonth);
        closeEditTimeSlotModal();
        // Re-resolve slot membership against the fresh cache before rendering, so
        // groups at/after the deleted slot don't render one position out of place.
        // loadAttendanceData ends in renderAttendanceCalendar() — single re-render.
        if (typeof loadAttendanceData === 'function') {
            await loadAttendanceData();
        }
    } catch (err) {
        console.error('[time_slots] delete failed', err);
        errEl.textContent = err?.message || t('admin.attendance.editTimeSlot.errDeleteFailed') || 'Delete failed.';
        errEl.style.display = 'block';
    }
}
window.deleteTimeSlot = deleteTimeSlot;

// ---------------------------------------------------------------------------
// Add Time Slot (migration 078). Creates a NEW slot for the currently viewed
// (branch, coach, schedule) bucket via the add_time_slot_versioned RPC. A
// concrete coach must be selected — time_slots rows are keyed per-coach, so
// "All Coaches" has no single bucket to add to.
// ---------------------------------------------------------------------------

// Localized "{Month} {Year}" label for the effective-from note.
function _attendanceMonthLabel() {
    const lang = (typeof getLanguage === 'function') ? getLanguage() : 'en';
    const monthNames = lang === 'ru'
        ? ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь']
        : lang === 'kk'
        ? ['Қаңтар', 'Ақпан', 'Наурыз', 'Сәуір', 'Мамыр', 'Маусым', 'Шілде', 'Тамыз', 'Қыркүйек', 'Қазан', 'Қараша', 'Желтоқсан']
        : ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    return `${monthNames[attendanceCurrentMonth]} ${attendanceCurrentYear}`;
}

// Render-format a "HH:MM"/"H:MM" time the way getTimeSlotsForBranch does
// (strip a leading zero on the hour) so duplicate checks compare like-for-like.
function _fmtSlotTime(hm) {
    const [h, m] = hm.split(':');
    return `${parseInt(h, 10)}:${m}`;
}

async function openAddTimeSlotModal() {
    // A concrete coach + schedule must be selected.
    if (!attendanceCurrentCoachName ||
        attendanceCurrentCoach === 'all' ||
        attendanceCurrentCoach === 'unassigned') {
        alert(t('admin.attendance.addTimeSlot.selectCoachFirst') || 'Select a specific coach first to add a time slot.');
        return;
    }
    if (!attendanceCurrentSchedule || attendanceCurrentSchedule === 'all') {
        alert(t('admin.attendance.addTimeSlot.selectScheduleFirst') || 'Select a specific schedule first to add a time slot.');
        return;
    }
    if (!attendanceCurrentBranch) {
        alert(t('admin.attendance.addTimeSlot.selectBranchFirst') || 'Select a branch first to add a time slot.');
        return;
    }

    // Ensure the cache is loaded so submit can tell DB buckets from fallback ones.
    try {
        const mk = _currentAttendanceMonthKey();
        if (TIME_SLOTS_CACHE === null || !TIME_SLOTS_CACHE_LOADED[mk]) {
            await loadTimeSlotsCache();
        }
    } catch (_) { /* fall through */ }

    document.getElementById('addTimeSlotStart').value = '';
    document.getElementById('addTimeSlotEnd').value = '';
    document.getElementById('addTimeSlotLabel').value = '';
    document.getElementById('addTimeSlotError').style.display = 'none';

    const noteEl = document.getElementById('addTimeSlotEffectiveFromNote');
    if (noteEl) {
        const tpl = t('admin.attendance.addTimeSlot.appliesFromNote') ||
            'Applies from {month} onward.';
        noteEl.textContent = tpl.replace('{month}', _attendanceMonthLabel());
    }

    document.getElementById('addTimeSlotModal').classList.add('active');
    if (window.lucide?.createIcons) window.lucide.createIcons();
}
window.openAddTimeSlotModal = openAddTimeSlotModal;

function closeAddTimeSlotModal() {
    document.getElementById('addTimeSlotModal').classList.remove('active');
}
window.closeAddTimeSlotModal = closeAddTimeSlotModal;

// Mobile-only "+ Add" dropdown for the attendance calendar header. The menu is
// rendered as a position:fixed element on document.body so the sticky/scrolling
// table cannot clip it. See admin-styles.css .attendance-add-menu-btn/dropdown.
function closeAttendanceAddMenu() {
    const menu = document.getElementById('attendanceAddMenuDropdown');
    if (menu) menu.remove();
    document.removeEventListener('click', _attendanceAddMenuOutside, true);
    document.removeEventListener('keydown', _attendanceAddMenuKeydown, true);
    const scroller = document.getElementById('attendanceCalendarContainer');
    if (scroller) scroller.removeEventListener('scroll', closeAttendanceAddMenu);
    window.removeEventListener('scroll', closeAttendanceAddMenu, true);
    window.removeEventListener('resize', closeAttendanceAddMenu);
}
window.closeAttendanceAddMenu = closeAttendanceAddMenu;

function _attendanceAddMenuOutside(e) {
    const menu = document.getElementById('attendanceAddMenuDropdown');
    if (menu && menu.contains(e.target)) return;
    if (e.target.closest && e.target.closest('.attendance-add-menu-btn')) return;
    closeAttendanceAddMenu();
}

function _attendanceAddMenuKeydown(e) {
    if (e.key === 'Escape') closeAttendanceAddMenu();
}

function toggleAttendanceAddMenu(event) {
    if (event) event.stopPropagation();
    // Toggle off if already open.
    if (document.getElementById('attendanceAddMenuDropdown')) {
        closeAttendanceAddMenu();
        return;
    }

    const btn = event && event.currentTarget ? event.currentTarget : null;
    const rect = btn ? btn.getBoundingClientRect() : { left: 0, bottom: 0 };

    const menu = document.createElement('div');
    menu.id = 'attendanceAddMenuDropdown';
    menu.className = 'attendance-add-menu-dropdown';
    menu.style.top = `${rect.bottom + 4}px`;
    menu.style.left = `${rect.left}px`;
    menu.innerHTML = `
        <button type="button" class="attendance-add-menu-item" data-action="student">${t('admin.attendance.addMenu.student') || 'Student'}</button>
        <button type="button" class="attendance-add-menu-item" data-action="timeSlot">${t('admin.attendance.addMenu.timeSlot') || 'Time Slot'}</button>
    `;
    menu.querySelector('[data-action="student"]').addEventListener('click', () => {
        closeAttendanceAddMenu();
        openAddStudentToCalendarModal();
    });
    menu.querySelector('[data-action="timeSlot"]').addEventListener('click', () => {
        closeAttendanceAddMenu();
        openAddTimeSlotModal();
    });
    document.body.appendChild(menu);

    // Close on outside click/tap, Escape, scroll, resize.
    document.addEventListener('click', _attendanceAddMenuOutside, true);
    document.addEventListener('keydown', _attendanceAddMenuKeydown, true);
    const scroller = document.getElementById('attendanceCalendarContainer');
    if (scroller) scroller.addEventListener('scroll', closeAttendanceAddMenu);
    window.addEventListener('scroll', closeAttendanceAddMenu, true);
    window.addEventListener('resize', closeAttendanceAddMenu);
}
window.toggleAttendanceAddMenu = toggleAttendanceAddMenu;

// NEVER INSERT into time_slots directly — use add_time_slot_versioned RPC. See migration 078.
async function submitAddTimeSlot() {
    const errEl = document.getElementById('addTimeSlotError');
    errEl.style.display = 'none';

    if (!attendanceCurrentCoachName ||
        attendanceCurrentCoach === 'all' ||
        attendanceCurrentCoach === 'unassigned' ||
        !attendanceCurrentSchedule || attendanceCurrentSchedule === 'all' ||
        !attendanceCurrentBranch) {
        errEl.textContent = t('admin.attendance.addTimeSlot.selectCoachFirst') || 'Select a specific coach first to add a time slot.';
        errEl.style.display = 'block';
        return;
    }

    const startVal = document.getElementById('addTimeSlotStart').value;
    const endVal   = document.getElementById('addTimeSlotEnd').value;
    const labelVal = (document.getElementById('addTimeSlotLabel').value || '').trim();

    if (!startVal || !endVal) {
        errEl.textContent = t('admin.attendance.addTimeSlot.errBothTimes') || 'Please enter both start and end time.';
        errEl.style.display = 'block';
        return;
    }
    if (startVal >= endVal) {
        errEl.textContent = t('admin.attendance.addTimeSlot.errEndAfterStart') || 'End time must be after start time.';
        errEl.style.display = 'block';
        return;
    }

    // Duplicate check against the currently rendered slots for this bucket.
    const renderedSlots = getTimeSlotsForBranch(
        attendanceCurrentBranch, attendanceCurrentSchedule, attendanceCurrentCoachName) || [];
    const candidate = `${_fmtSlotTime(startVal)}-${_fmtSlotTime(endVal)}`;
    if (renderedSlots.includes(candidate)) {
        errEl.textContent = t('admin.attendance.addTimeSlot.errDuplicate') || 'A slot with this start and end time already exists.';
        errEl.style.display = 'block';
        return;
    }

    // Resolve branch id from name.
    const branchObj = (window.branches || []).find(b => b.name === attendanceCurrentBranch);
    if (!branchObj) {
        errEl.textContent = t('admin.attendance.branchNotFound') || 'Branch not found';
        errEl.style.display = 'block';
        return;
    }

    // If this bucket has NO DB rows it is fallback-only; seed the currently
    // rendered fallback slots so they survive the flip to DB mode.
    const monthKey = _currentAttendanceMonthKey();
    const cacheKey = `${(attendanceCurrentBranch || '').toLowerCase()}|${(attendanceCurrentCoachName || '').toLowerCase()}|${attendanceCurrentSchedule}|${monthKey}`;
    const bucket = TIME_SLOTS_CACHE?.[cacheKey];
    const isFallbackOnly = !bucket || bucket.length === 0;
    let seedSlots = null;
    if (isFallbackOnly) {
        seedSlots = renderedSlots.map(slot => {
            const [s, e] = slot.split('-');
            const pad = (t2) => {
                const [h, m] = t2.split(':');
                return `${String(h).padStart(2, '0')}:${m}`;
            };
            return { start: `${pad(s)}:00`, end: `${pad(e)}:00`, label: null };
        });
    }

    const currentMonthStart = `${attendanceCurrentYear}-${String(attendanceCurrentMonth + 1).padStart(2, '0')}-01`;

    try {
        const { data, error } = await window.supabaseClient
            .rpc('add_time_slot_versioned', {
                p_branch: branchObj.id,
                p_coach: attendanceCurrentCoach,
                p_schedule: attendanceCurrentSchedule,
                p_start_time: `${startVal}:00`,
                p_end_time: `${endVal}:00`,
                p_label: labelVal || null,
                p_effective_from: currentMonthStart,
                p_seed_slots: seedSlots
            });
        if (error) throw error;
        if (!data) {
            throw new Error(t('admin.attendance.editTimeSlot.errPermission') || 'You do not have permission to edit this slot. Contact an admin.');
        }

        await window.reloadTimeSlotsCache(attendanceCurrentYear, attendanceCurrentMonth);
        closeAddTimeSlotModal();
        // Re-resolve slot membership against the fresh cache before rendering. A
        // new earlier slot shifts the chronological order; without re-resolving,
        // every group at/after it would draw one slot too early (and marks/drags
        // would then write the WRONG slot's id). loadAttendanceData ends in
        // renderAttendanceCalendar() — single re-render, no assignment-row writes.
        if (typeof loadAttendanceData === 'function') {
            await loadAttendanceData();
        }
    } catch (err) {
        console.error('[time_slots] add failed', err);
        errEl.textContent = err?.message || t('admin.attendance.addTimeSlot.errSaveFailed') || 'Add failed.';
        errEl.style.display = 'block';
    }
}
window.submitAddTimeSlot = submitAddTimeSlot;

// Time slot configuration: 8 slots, 10 students per slot
// Default slots for all branches (9:00 - 18:00)
const ATTENDANCE_TIME_SLOTS_DEFAULT = [
    '9:00-10:00',
    '10:00-11:00',
    '11:00-12:00',
    '12:00-13:00',
    '14:00-15:00',
    '15:00-16:00',
    '16:00-17:00',
    '17:00-18:00'
];

// Halyk Arena has different slots (10:00 - 19:00, no 9am, has 18-19pm)
const ATTENDANCE_TIME_SLOTS_HALYK = [
    '10:00-11:00',
    '11:00-12:00',
    '12:00-13:00',
    '14:00-15:00',
    '15:00-16:00',
    '16:00-17:00',
    '17:00-18:00',
    '18:00-19:00'
];

// Debut branch has extended slots including 18:00-19:30 for coach Asyklhan Agbaevich
const ATTENDANCE_TIME_SLOTS_DEBUT = [
    '9:00-10:00',
    '10:00-11:00',
    '11:00-12:00',
    '12:00-13:00',
    '14:00-15:00',
    '15:00-16:30',
    '16:30-17:30',
    '17:30-18:30',
    '18:30-19:30'
];

// Debut branch Mon-Wed schedule: extended midday slot (11:00-12:30) for coach Asylkhan Agbaevich
const ATTENDANCE_TIME_SLOTS_DEBUT_MON_WED = [
    '9:00-10:00',
    '10:00-11:00',
    '11:00-12:30',  // Extended from 11:00-12:00 to 11:00-12:30 for Mon-Wed
    '12:00-13:00',
    '14:00-15:00',
    '15:00-16:30',
    '16:30-17:30',
    '17:30-18:30',
    '18:30-19:30'
];

// Debut branch Mon-Wed-Fri schedule: regular slots for coach Nail Ildusovich and others
const ATTENDANCE_TIME_SLOTS_DEBUT_MON_WED_FRI = [
    '9:00-10:00',
    '10:00-11:00',
    '11:00-12:00',  // Regular 1-hour slot (not extended like Mon-Wed)
    '12:00-13:00',
    '14:00-15:00',
    '15:00-16:30',
    '16:30-17:30',
    '17:30-18:30',
    '18:30-19:30'
];

// Saturday-Sunday slots (9:00 - 14:00, shorter day - last slot ends at 14:00)
const ATTENDANCE_TIME_SLOTS_SAT_SUN = [
    '9:00-10:00',
    '10:00-11:00',
    '11:00-12:00',
    '12:00-13:00',
    '13:00-14:00'
];

// Debut branch Mon-Wed-Fri schedule: standard 1h slots for coach Nail Ildusovich
const ATTENDANCE_TIME_SLOTS_DEBUT_MON_WED_FRI_NAIL = [
    '9:00-10:00',
    '10:00-11:00',
    '11:00-12:00',
    '12:00-13:00',
    '14:00-15:00',
    '15:00-16:00',
    '16:00-17:00',
    '17:00-18:00',
    '18:00-19:00'
];

// Debut branch Saturday-Sunday schedule: extended slots for coach Nail Ildusovich (14:00-18:00 added)
const ATTENDANCE_TIME_SLOTS_DEBUT_SAT_SUN_NAIL = [
    '9:00-10:00',
    '10:00-11:00',
    '11:00-12:00',
    '12:00-13:00',
    '13:00-14:00',
    '14:00-15:00',
    '15:00-16:00',
    '16:00-17:00',
    '17:00-18:00'
];

// Debut branch Tuesday-Thursday schedule for coach Nail Ildusovich
const ATTENDANCE_TIME_SLOTS_DEBUT_TUE_THU_NAIL = [
    '9:00-10:00',
    '10:00-11:00',
    '11:00-12:00',
    '12:00-13:00',
    '14:00-15:00',
    '15:00-16:00',
    '16:00-17:00',
    '17:00-18:00',
    '18:00-19:30'
];

// Debut branch Tuesday-Thursday schedule for coach Assylkhan Agbaevich
const ATTENDANCE_TIME_SLOTS_DEBUT_TUE_THU_ASYLKHAN = [
    '15:00-16:30',
    '16:30-18:00',
    '18:00-19:30'
];

// Debut branch Saturday-Sunday schedule: extended slots for coach Asylkhan Agbaevich
const ATTENDANCE_TIME_SLOTS_DEBUT_SAT_SUN_ASYLKHAN = [
    '9:00-10:30',
    '10:30-12:00',
    '12:00-13:30'
];

// Debut branch Monday-Wednesday schedule for coach Azamat Alemkhanovich:
// same full day as his Tue-Thu (9:00-19:00, hourly).
const ATTENDANCE_TIME_SLOTS_DEBUT_MON_WED_AZAMAT = [
    '9:00-10:00',
    '10:00-11:00',
    '11:00-12:00',
    '12:00-13:00',
    '13:00-14:00',
    '14:00-15:00',
    '15:00-16:00',
    '16:00-17:00',
    '17:00-18:00',
    '18:00-19:00'
];

// Debut branch Tuesday-Thursday schedule for coach Azamat Alemkhanovich:
// full day 9:00-19:00, hourly. Slots may be empty but must stay visible.
const ATTENDANCE_TIME_SLOTS_DEBUT_TUE_THU_AZAMAT = [
    '9:00-10:00',
    '10:00-11:00',
    '11:00-12:00',
    '12:00-13:00',
    '13:00-14:00',
    '14:00-15:00',
    '15:00-16:00',
    '16:00-17:00',
    '17:00-18:00',
    '18:00-19:00'
];

// Debut branch Saturday-Sunday schedule for coach Azamat Alemkhanovich:
// mornings only, 9:00-13:00 hourly.
const ATTENDANCE_TIME_SLOTS_DEBUT_SAT_SUN_AZAMAT = [
    '9:00-10:00',
    '10:00-11:00',
    '11:00-12:00',
    '12:00-13:00'
];

// Gagarin Park Saturday-Sunday schedule (сб-вс)
const ATTENDANCE_TIME_SLOTS_GAGARIN_SAT_SUN = [
    '9:00-10:30',
    '10:30-12:00',
    '12:00-13:00',
    '13:00-14:00'
];

// Gagarin Park Tuesday-Thursday schedule (вт-чт)
const ATTENDANCE_TIME_SLOTS_GAGARIN_TUE_THU = [
    '9:00-10:00',
    '10:00-11:30',
    '11:30-12:30',
    '12:30-13:30',
    '14:00-15:00',
    '15:00-16:00',
    '16:00-17:30',
    '17:30-19:00'
];

// Gagarin Park Tuesday-Thursday schedule for Coach Vasily Mikhaylovich (вт-чт)
const ATTENDANCE_TIME_SLOTS_GAGARIN_TUE_THU_VASILY = [
    '9:00-10:00',
    '10:00-11:00',
    '11:00-12:00',
    '12:00-13:00',
    '14:00-15:00',
    '15:00-16:00',
    '16:00-17:00',
    '17:00-18:00'
];

// Gagarin Park Saturday-Sunday schedule for Coach Vasily Mikhaylovich (сб-вс)
const ATTENDANCE_TIME_SLOTS_GAGARIN_SAT_SUN_VASILY = [
    '9:00-10:00',
    '10:00-11:00',
    '11:00-12:00',
    '12:00-13:00'
];

// Gagarin Park Monday-Wednesday schedule for Coach Vasily Mikhaylovich (пн-ср)
const ATTENDANCE_TIME_SLOTS_GAGARIN_MON_WED_VASILY = [
    '9:00-10:00',
    '10:00-11:00',
    '11:00-12:00',
    '12:00-13:00',
    '13:00-14:00',
    '14:00-15:00',
    '15:00-16:00',
    '16:00-17:00',
    '17:00-18:00',
    '18:00-19:00'
];

// Gagarin Park Monday-Wednesday schedule (пн-ср)
const ATTENDANCE_TIME_SLOTS_GAGARIN_MON_WED = [
    '9:00-10:00',
    '10:00-11:00',
    '11:00-12:00',
    '12:00-13:00',
    '13:00-14:00',
    '15:00-16:00',
    '16:00-17:00',
    '17:00-18:00',
    '18:00-19:00'
];

// Gagarin Park schedules for Coach Chingis Baurzhanovich (Nurgalimov Chingis).
// Same as the generic Gagarin lists but with the 18:00-19:00 slot appended at the
// bottom of each day. The filter keeps 18:00-19:00 appearing exactly once (the
// generic Mon-Wed list already ends with it) so we never emit a duplicate slot.
const ATTENDANCE_TIME_SLOTS_GAGARIN_MON_WED_CHINGIS = [
    ...ATTENDANCE_TIME_SLOTS_GAGARIN_MON_WED.filter(s => s !== '18:00-19:00'),
    '18:00-19:00'
];
const ATTENDANCE_TIME_SLOTS_GAGARIN_TUE_THU_CHINGIS = [
    ...ATTENDANCE_TIME_SLOTS_GAGARIN_TUE_THU.filter(s => s !== '18:00-19:00'),
    '18:00-19:00'
];

const DEFAULT_TIME_SLOT_ROWS = 10;      // Default visible rows
const MAX_TIME_SLOT_CAPACITY = 15;      // Maximum students per slot
const DEBUT_DEFAULT_TIME_SLOT_ROWS = 20; // Default visible rows (Debut branch)
const DEBUT_MAX_TIME_SLOT_CAPACITY = 20; // Maximum students per slot (Debut branch)
const VASILY_MAX_TIME_SLOT_CAPACITY = 16; // Maximum students per slot (coach Vasily Mikhaylovich, any branch)

function isVasilyCoach(coachName) {
    const name = (coachName || '').toLowerCase().trim();
    return name.includes('vasily') || name.includes('василий');
}

function isDebutCurrentBranch() {
    const name = (attendanceCurrentBranch || '').toLowerCase();
    return name.includes('debut') || name.includes('дебют');
}

function getDefaultRows() {
    return isDebutCurrentBranch() ? DEBUT_DEFAULT_TIME_SLOT_ROWS : DEFAULT_TIME_SLOT_ROWS;
}

function getMaxCapacity(coachName = attendanceCurrentCoachName) {
    if (isVasilyCoach(coachName)) return VASILY_MAX_TIME_SLOT_CAPACITY;
    return isDebutCurrentBranch() ? DEBUT_MAX_TIME_SLOT_CAPACITY : MAX_TIME_SLOT_CAPACITY;
}

// Get students assigned to a specific time slot index.
// Migration 061: a student can be in multiple slots — match if any slot in
// student.timeSlotIndexes equals the requested slotIndex.
function getStudentsForTimeSlot(slotIndex, filteredData) {
    return filteredData.filter(student =>
        Array.isArray(student.timeSlotIndexes) && student.timeSlotIndexes.includes(slotIndex)
    );
}

// Get time slots for a specific branch, schedule type, and coach.
// `monthKey` is "YYYY-MM" and selects which versioned slots to return; defaults
// to the displayed attendance month. Saturday-Sunday has shorter hours (last
// slot 13:00-14:00) for ALL branches in the hard-coded fallback.
function getTimeSlotsForBranch(branchName, scheduleType = null, coachName = null, monthKey = null) {
    // DB-driven path (P2 + versioning in migration 049). Falls through to the
    // hard-coded switch on any miss.
    if (TIME_SLOTS_CACHE && branchName && scheduleType && coachName) {
        const mk = monthKey || _currentAttendanceMonthKey();
        const key = `${branchName.toLowerCase()}|${coachName.toLowerCase()}|${scheduleType}|${mk}`;
        const bucket = TIME_SLOTS_CACHE[key];
        if (bucket && bucket.length > 0) {
            return bucket.map(s => s.time);
        }
    }
    if (!branchName) return ATTENDANCE_TIME_SLOTS_DEFAULT;

    // Online branches have NO schedule and are excluded from attendance — never
    // seed the default physical slot grid for them (belt-and-suspenders; the
    // attendance branch dropdowns already filter online branches out).
    const _allBranches = (typeof window !== 'undefined' && window.branches) || [];
    const branchObj = _allBranches.find(b => b.name === branchName);
    if (branchObj && branchObj.is_online) return [];

    const normalizedName = branchName.toLowerCase().trim();

    if (normalizedName.includes('halyk') || normalizedName.includes('khalyk')) {
        return ATTENDANCE_TIME_SLOTS_HALYK;
    }

    if (normalizedName.includes('gagarin') || normalizedName.includes('гагарин')) {
        // Coach-specific handling for Gagarin Park
        const normalizedCoach = coachName ? coachName.toLowerCase().trim() : '';

        // Coach Vasily Mikhaylovich has custom slots for all schedules
        if (normalizedCoach.includes('vasily') || normalizedCoach.includes('василий')) {
            if (scheduleType === 'tue_thu') {
                return ATTENDANCE_TIME_SLOTS_GAGARIN_TUE_THU_VASILY;
            }
            if (scheduleType === 'sat_sun') {
                return ATTENDANCE_TIME_SLOTS_GAGARIN_SAT_SUN_VASILY;
            }
            if (scheduleType === 'mon_wed') {
                return ATTENDANCE_TIME_SLOTS_GAGARIN_MON_WED_VASILY;
            }
        }

        // Coach Chingis Baurzhanovich (Nurgalimov Chingis) — generic Gagarin
        // slots plus a 18:00-19:00 slot at the bottom of Mon-Wed and Tue-Thu.
        if (normalizedCoach.includes('chingis') ||
            normalizedCoach.includes('чингис') ||
            normalizedCoach.includes('чингиз')) {
            if (scheduleType === 'mon_wed') {
                return ATTENDANCE_TIME_SLOTS_GAGARIN_MON_WED_CHINGIS;
            }
            if (scheduleType === 'tue_thu') {
                return ATTENDANCE_TIME_SLOTS_GAGARIN_TUE_THU_CHINGIS;
            }
        }

        // Gagarin Park has different schedules for Mon-Wed, Tue-Thu, and Sat-Sun
        if (scheduleType === 'mon_wed') {
            return ATTENDANCE_TIME_SLOTS_GAGARIN_MON_WED;
        }
        if (scheduleType === 'tue_thu') {
            return ATTENDANCE_TIME_SLOTS_GAGARIN_TUE_THU;
        }
        if (scheduleType === 'sat_sun') {
            return ATTENDANCE_TIME_SLOTS_GAGARIN_SAT_SUN;
        }
        // Fallback to default if schedule type not specified
        return ATTENDANCE_TIME_SLOTS_DEFAULT;
    }

    if (normalizedName.includes('debut') || normalizedName.includes('дебют')) {
        // Coach-specific handling for Debut branch
        const normalizedCoach = coachName ? coachName.toLowerCase().trim() : '';

        // Coach Nail Ildusovich has custom slots
        if (normalizedCoach.includes('nail') || normalizedCoach.includes('наиль')) {
            if (scheduleType === 'tue_thu') {
                return ATTENDANCE_TIME_SLOTS_DEBUT_TUE_THU_NAIL;
            }
            if (scheduleType === 'sat_sun') {
                return ATTENDANCE_TIME_SLOTS_DEBUT_SAT_SUN_NAIL;
            }
            if (scheduleType === 'mon_wed_fri') {
                return ATTENDANCE_TIME_SLOTS_DEBUT_MON_WED_FRI_NAIL;
            }
        }

        // Coach Azamat Alemkhanovich works Mon-Wed + Tue-Thu (9:00-19:00) and Sat-Sun (9:00-13:00)
        if (normalizedCoach.includes('azamat') || normalizedCoach.includes('азамат')) {
            if (scheduleType === 'mon_wed') {
                return ATTENDANCE_TIME_SLOTS_DEBUT_MON_WED_AZAMAT;
            }
            if (scheduleType === 'tue_thu') {
                return ATTENDANCE_TIME_SLOTS_DEBUT_TUE_THU_AZAMAT;
            }
            if (scheduleType === 'sat_sun') {
                return ATTENDANCE_TIME_SLOTS_DEBUT_SAT_SUN_AZAMAT;
            }
        }

        // Coach Asylkhan Agbaevich has custom time slots for multiple schedules
        if (normalizedCoach.includes('sylkhan') || normalizedCoach.includes('асылхан')) {
            // Tue-Thu: Afternoon slots only
            if (scheduleType === 'tue_thu') {
                return ATTENDANCE_TIME_SLOTS_DEBUT_TUE_THU_ASYLKHAN;
            }
            // Sat-Sun: Extended slots (9:00-10:30, 10:30-12:00)
            if (scheduleType === 'sat_sun') {
                return ATTENDANCE_TIME_SLOTS_DEBUT_SAT_SUN_ASYLKHAN;
            }
            // Mon-Wed: Extended midday slot (11:00-12:30)
            if (scheduleType === 'mon_wed') {
                return ATTENDANCE_TIME_SLOTS_DEBUT_MON_WED;
            }
        }

        // Coach Nail Ildusovich and others use Mon-Wed-Fri (3-day) with regular 11:00-12:00
        if (scheduleType === 'mon_wed_fri') {
            return ATTENDANCE_TIME_SLOTS_DEBUT_MON_WED_FRI;
        }

        // Default Debut slots (for other schedules like tue_thu, or sat_sun for other coaches)
        if (scheduleType === 'sat_sun') {
            return ATTENDANCE_TIME_SLOTS_SAT_SUN;
        }
        return ATTENDANCE_TIME_SLOTS_DEBUT;
    }

    // Saturday-Sunday schedule: use shorter time slots (9:00-14:00) for all other branches
    if (scheduleType === 'sat_sun') {
        return ATTENDANCE_TIME_SLOTS_SAT_SUN;
    }

    return ATTENDANCE_TIME_SLOTS_DEFAULT;
}

// Russian-to-English transliteration map
const CYRILLIC_TO_LATIN = {
    'а': 'a', 'б': 'b', 'в': 'v', 'г': 'g', 'д': 'd', 'е': 'e', 'ё': 'yo',
    'ж': 'zh', 'з': 'z', 'и': 'i', 'й': 'y', 'к': 'k', 'л': 'l', 'м': 'm',
    'н': 'n', 'о': 'o', 'п': 'p', 'р': 'r', 'с': 's', 'т': 't', 'у': 'u',
    'ф': 'f', 'х': 'kh', 'ц': 'ts', 'ч': 'ch', 'ш': 'sh', 'щ': 'shch',
    'ъ': '', 'ы': 'y', 'ь': '', 'э': 'e', 'ю': 'yu', 'я': 'ya',
    'А': 'A', 'Б': 'B', 'В': 'V', 'Г': 'G', 'Д': 'D', 'Е': 'E', 'Ё': 'Yo',
    'Ж': 'Zh', 'З': 'Z', 'И': 'I', 'Й': 'Y', 'К': 'K', 'Л': 'L', 'М': 'M',
    'Н': 'N', 'О': 'O', 'П': 'P', 'Р': 'R', 'С': 'S', 'Т': 'T', 'У': 'U',
    'Ф': 'F', 'Х': 'Kh', 'Ц': 'Ts', 'Ч': 'Ch', 'Ш': 'Sh', 'Щ': 'Shch',
    'Ъ': '', 'Ы': 'Y', 'Ь': '', 'Э': 'E', 'Ю': 'Yu', 'Я': 'Ya'
};

// Show Attendance Management section
async function showAttendanceManagement(updateHash = true) {
    // Switch to attendance section
    switchToSection('attendance', updateHash);

    // Update nav items
    document.querySelectorAll('.nav-item').forEach(item => {
        item.classList.remove('active');
    });
    const attendanceMenuItem = document.getElementById('menuAttendance');
    if (attendanceMenuItem) {
        attendanceMenuItem.classList.add('active');
    }

    // Resolve role before reading saved coach filter — a coach must always be
    // pinned to their own id regardless of what's in localStorage.
    const roleInfo = await loadAttendanceRoleInfo();

    // Load saved filter state from localStorage
    const savedState = loadAttendanceFilterState();
    if (savedState) {
        // Restore saved state
        if (savedState.branch) attendanceCurrentBranch = savedState.branch;
        if (savedState.schedule) attendanceCurrentSchedule = savedState.schedule;
        if (savedState.timeSlot) attendanceCurrentTimeSlot = savedState.timeSlot;
        if (savedState.coach) attendanceCurrentCoach = savedState.coach;
        if (savedState.year !== undefined) attendanceCurrentYear = savedState.year;
        if (savedState.month !== undefined) attendanceCurrentMonth = savedState.month;

        // Validate restored ids against live data. A deleted coach/branch id
        // left in localStorage otherwise leaves the corresponding <select>
        // silently blank (no matching <option>, so `select.value = <stale-id>`
        // is a no-op) and downstream code can't resolve
        // attendanceCurrentCoachName — breaking the time-slot cache key and
        // the edit-slot pencil logic.
        const liveCoaches = Array.isArray(window.coaches) ? window.coaches : [];
        const liveBranches = Array.isArray(window.branches) ? window.branches : [];
        let cleaned = false;
        if (attendanceCurrentCoach
            && attendanceCurrentCoach !== 'all'
            && attendanceCurrentCoach !== 'unassigned'
            && !liveCoaches.some(c => c && c.id === attendanceCurrentCoach)) {
            attendanceCurrentCoach = (roleInfo && roleInfo.isAdmin === false && roleInfo.coachId)
                ? roleInfo.coachId
                : 'all';
            cleaned = true;
        }
        if (attendanceCurrentBranch
            && !liveBranches.some(b => b && b.name === attendanceCurrentBranch)) {
            attendanceCurrentBranch = null;
            cleaned = true;
        }
        if (cleaned) saveAttendanceFilterState();
    }

    // Coach lock: discard a saved branch that's outside the coach's
    // coach_branches assignments — the dropdown defaults will pick a valid one.
    // The coach filter is resolved later, once the branch is settled, because
    // it depends on which branch we land on (single- vs multi-coach).
    if (window.attendanceRoleLock) {
        const allowedBranches = window.attendanceRoleLock.coachAllowedBranchNames(
            roleInfo, window.coaches
        );
        if (Array.isArray(allowedBranches) && attendanceCurrentBranch
            && !allowedBranches.includes(attendanceCurrentBranch)) {
            attendanceCurrentBranch = null;
        }
    }

    // Populate branch dropdown (both desktop and mobile)
    populateAttendanceBranchDropdown();
    populateMobileBranchFilter();

    // Branch is now settled — resolve the coach filter against it. Locked
    // coaches at multi-coach branches keep a saved peer; everywhere else this
    // falls back to the original lock / saved-value preservation.
    if (window.attendanceRoleLock) {
        if (window.attendanceRoleLock.isCoachLocked(roleInfo)) {
            attendanceCurrentCoach = window.attendanceRoleLock.resolveCoachFilterForBranch(
                roleInfo, window.coaches, attendanceCurrentBranch, attendanceCurrentCoach
            );
        } else {
            attendanceCurrentCoach = window.attendanceRoleLock.resolveCoachFilter(
                roleInfo, attendanceCurrentCoach
            );
        }
    }

    // Populate coach dropdown based on branch. Must run BEFORE the schedule
    // dropdown: it can auto-pin a coach (admin single-coach / first-coach pin),
    // and coach-aware branches (Halyk, Debut/Azamat) derive their schedule
    // options from the pinned coach. Populating schedules first left them empty
    // for Halyk after a branch restore — the Aleksandr missing-Mon-Wed bug.
    populateAttendanceCoachDropdown();

    // Apply saved coach selection to dropdown and resolve coach name
    const coachSelect = document.getElementById('attendanceCoachFilter');
    if (coachSelect && attendanceCurrentCoach) {
        coachSelect.value = attendanceCurrentCoach;
        // Resolve coach name for time slot logic (not set by localStorage restore)
        if (attendanceCurrentCoach !== 'all' && attendanceCurrentCoach !== 'unassigned') {
            const coach = window.coaches.find(c => c.id === attendanceCurrentCoach);
            attendanceCurrentCoachName = coach ? `${coach.firstName} ${coach.lastName}` : null;
        }
    }

    // Populate schedule dropdown based on branch + (now settled) coach
    populateAttendanceScheduleDropdown();

    // Apply saved schedule selection to dropdown
    const scheduleSelect = document.getElementById('attendanceScheduleFilter');
    if (scheduleSelect) {
        if (attendanceCurrentSchedule) {
            scheduleSelect.value = attendanceCurrentSchedule;
        } else {
            attendanceCurrentSchedule = scheduleSelect.value || '';
        }
    }

    // Sanitize a saved schedule that is invalid for the settled coach
    // (e.g. saved tue_thu but the coach only works mon_wed).
    applyHalykScheduleResetForCoach();
    applyDebutScheduleResetForCoach();

    // Populate time slots based on schedule
    populateAttendanceTimeSlots();

    // Apply saved time slot selection to dropdown
    const timeSlotSelect = document.getElementById('attendanceTimeSlotFilter');
    if (timeSlotSelect) {
        if (attendanceCurrentTimeSlot) {
            timeSlotSelect.value = attendanceCurrentTimeSlot;
        } else {
            attendanceCurrentTimeSlot = timeSlotSelect.value || '';
        }
    }

    // Update month display with saved year/month
    updateAttendanceMonthDisplay();

    // Load student aliases for name matching
    loadStudentAliases();

    // Update month display
    updateAttendanceMonthDisplay();

    // Populate time slot dropdown
    populateAttendanceTimeSlots();

    // Load attendance data if branch is selected
    if (attendanceCurrentBranch) {
        loadAttendanceData();
    }

    lucide.createIcons();
}

// Populate branch dropdown for attendance
function populateAttendanceBranchDropdown() {
    const select = document.getElementById('attendanceBranchFilter');
    if (!select) return;

    // Get unique branches from students
    let uniqueBranches = [...new Set(window.students.map(s => s.branch))].filter(Boolean);

    // Online branches have no schedule and are excluded from attendance marking.
    const onlineBranchNames = new Set(
        (window.branches || []).filter(b => b.is_online).map(b => b.name)
    );
    uniqueBranches = uniqueBranches.filter(b => !onlineBranchNames.has(b));

    // Coach lock: restrict the dropdown to branches the coach is assigned to
    // in coach_branches (migration 019). Prevents auto-jumping into — or even
    // selecting — a branch outside the coach's scope.
    const allowedBranches = window.attendanceRoleLock
        ? window.attendanceRoleLock.coachAllowedBranchNames(attendanceRoleInfo, window.coaches)
        : null;
    if (Array.isArray(allowedBranches)) {
        uniqueBranches = uniqueBranches.filter(b => allowedBranches.includes(b));
    }

    select.innerHTML = `
        <option value="">${t('admin.attendance.selectBranch')}</option>
        ${uniqueBranches.map(branch => `
            <option value="${branch}" ${attendanceCurrentBranch === branch ? 'selected' : ''}>
                ${i18n.translateBranchName(branch)}
            </option>
        `).join('')}
    `;

    // Pick a default branch, respecting the coach lock (no auto-jump out of scope).
    const resolved = window.attendanceRoleLock
        ? window.attendanceRoleLock.resolveBranchSelection(
            attendanceRoleInfo, allowedBranches, attendanceCurrentBranch, uniqueBranches)
        : (attendanceCurrentBranch || uniqueBranches[0] || null);

    if (resolved !== attendanceCurrentBranch) {
        attendanceCurrentBranch = resolved;
    }
    if (resolved) {
        select.value = resolved;
    }
}

// Populate coach dropdown for attendance
//
// Role-agnostic: every role (admin, locked coach) sees the same wrapper —
// always visible, always seeded with "All Coaches" plus every coach assigned
// to the currently selected branch. Branch-scoping for locked coaches is
// handled by the branch dropdown, not by hiding this one.
function populateAttendanceCoachDropdown() {
    const select = document.getElementById('attendanceCoachFilter');
    const filterGroup = document.getElementById('attendanceCoachFilterGroup');
    if (!select) return;

    if (filterGroup) filterGroup.style.display = 'flex';
    select.innerHTML = `<option value="all">${t('admin.attendance.allCoaches')}</option>`;

    if (!attendanceCurrentBranch) {
        select.disabled = true;
        syncMobileCoachFilter();
        return;
    }

    const branchObj = window.branches.find(b => b.name === attendanceCurrentBranch);
    if (!branchObj) {
        select.disabled = true;
        syncMobileCoachFilter();
        return;
    }

    const branchCoaches = window.coaches.filter(c =>
        c.branchIds && c.branchIds.includes(branchObj.id)
    );

    if (branchCoaches.length === 0) {
        select.disabled = true;
        attendanceCurrentCoachName = null;
        syncMobileCoachFilter();
        return;
    }

    select.disabled = false;

    const isAdmin = !!(attendanceRoleInfo && attendanceRoleInfo.isAdmin);

    // Admin auto-pin: at a single-coach branch always pin so the edit-time-slot
    // pencil works; at multi-coach branches pin only when the current selection
    // is empty or 'all' (so a previously chosen coach is preserved).
    if (isAdmin && branchCoaches.length === 1) {
        const only = branchCoaches[0];
        attendanceCurrentCoach = only.id;
        attendanceCurrentCoachName = `${only.firstName} ${only.lastName}`;
    } else if (isAdmin && branchCoaches.length > 1
        && (!attendanceCurrentCoach || attendanceCurrentCoach === 'all')) {
        const firstCoach = branchCoaches[0];
        attendanceCurrentCoach = firstCoach.id;
        attendanceCurrentCoachName = `${firstCoach.firstName} ${firstCoach.lastName}`;
    }

    branchCoaches.forEach(coach => {
        const option = document.createElement('option');
        option.value = coach.id;
        option.textContent = `${coach.firstName} ${coach.lastName}`;
        if (attendanceCurrentCoach === coach.id) option.selected = true;
        select.appendChild(option);
    });

    const hasUnassignedStudents = window.students.some(
        s => s.branchId === branchObj.id && !s.coachId && s.status === 'active'
    );
    if (hasUnassignedStudents) {
        const option = document.createElement('option');
        option.value = 'unassigned';
        option.textContent = t('admin.attendance.unassignedCoach') || 'Unassigned';
        select.appendChild(option);
    }

    if (attendanceCurrentCoach) select.value = attendanceCurrentCoach;

    syncMobileCoachFilter();
}

// Load student name aliases
async function loadStudentAliases() {
    if (window.supabaseData && typeof window.supabaseData.getStudentNameAliases === 'function') {
        try {
            attendanceStudentAliases = await window.supabaseData.getStudentNameAliases();
        } catch (e) {
            console.warn('Could not load student aliases:', e);
            attendanceStudentAliases = [];
        }
    }
}

// Populate schedule dropdown based on selected branch
// Halyk Arena coach ids (see TASK_halyk_coach_days.md). Matched by prefix so a
// truncated or full UUID both work; coach name is the fallback when the id is
// out of scope. Aleksandr Olegovich works Mon–Wed; Andrei Olegovich works
// Tue-Thu and Sat-Sun.
const HALYK_COACH_ALEKSANDR_ID = 'de188ac1';
const HALYK_COACH_ANDREI_ID = '3a6d5a08';

// Debut coach Azamat Alemkhanovich (28c56c39-7318-41f1-8f8b-a996dd721f02):
// works Mon-Wed, Tue-Thu and Sat-Sun only. Matched by id prefix with name fallback,
// same convention as the Halyk coach ids above.
const DEBUT_COACH_AZAMAT_ID = '28c56c39';

function isHalykBranch(branchName) {
    if (!branchName) return false;
    const n = branchName.toLowerCase();
    return n.includes('halyk') || n.includes('khalyk') ||
           n.includes('халык') || n.includes('халық');
}

// Map a schedule type to its i18n label key.
function scheduleTypeI18nKey(scheduleType) {
    switch (scheduleType) {
        case 'mon_wed': return 'admin.attendance.monWed';
        case 'mon_wed_fri': return 'admin.attendance.monWedFri';
        case 'tue_thu': return 'admin.attendance.tueThu';
        case 'wed_fri': return 'admin.attendance.wedFri';
        case 'sat_sun': return 'admin.attendance.satSun';
        case 'mon_fri': return 'admin.attendance.monFri';
        default: return '';
    }
}

// Which schedule types Halyk Arena offers for a given coach:
//   Aleksandr Olegovich → ['mon_wed']
//   Andrei Olegovich    → ['tue_thu', 'sat_sun']
// No/unknown coach → [] (placeholder only, so an operator must pick a coach).
function getHalykScheduleTypesForCoach(coachId, coachName) {
    const id = (coachId || '').toLowerCase();
    const name = (coachName || '').toLowerCase();
    const isAleksandr = id.startsWith(HALYK_COACH_ALEKSANDR_ID) ||
        name.includes('aleksandr') || name.includes('александр');
    const isAndrei = id.startsWith(HALYK_COACH_ANDREI_ID) ||
        name.includes('andrei') || name.includes('андрей');
    if (isAleksandr) return ['mon_wed'];
    if (isAndrei) return ['tue_thu', 'sat_sun'];
    return [];
}

// Which schedule types Debut offers for a given coach:
//   Azamat Alemkhanovich → ['mon_wed', 'tue_thu', 'sat_sun'] (his only working days)
//   Anyone else / no coach / "all" → null, meaning "use the generic Debut list".
// Unlike Halyk, Debut stays non-coach-aware for everyone except Azamat.
function getDebutScheduleTypesForCoach(coachId, coachName) {
    const id = (coachId || '').toLowerCase();
    const name = (coachName || '').toLowerCase();
    const isAzamat = id.startsWith(DEBUT_COACH_AZAMAT_ID) ||
        name.includes('azamat') || name.includes('азамат');
    if (isAzamat) return ['mon_wed', 'tue_thu', 'sat_sun'];
    return null;
}

// Build <option> HTML for a list of schedule types.
function scheduleOptionsHtml(types) {
    return types.map(ty => {
        const key = scheduleTypeI18nKey(ty);
        return `<option value="${ty}" data-i18n="${key}">${t(key)}</option>`;
    }).join('');
}

// Halyk Arena: after the coach changes, reset the selected schedule if it is no
// longer valid for the new coach (e.g. Andrei's tue_thu → Aleksandr's mon_wed),
// then sync both schedule <select> values. The empty "All Schedules" filter
// value stays valid. Returns nothing; mutates attendanceCurrentSchedule.
function applyHalykScheduleResetForCoach() {
    if (!isHalykBranch(attendanceCurrentBranch)) return;
    const types = getHalykScheduleTypesForCoach(attendanceCurrentCoach, attendanceCurrentCoachName);
    if (attendanceCurrentSchedule !== '' && !types.includes(attendanceCurrentSchedule)) {
        attendanceCurrentSchedule = types.length ? types[0] : '';
    }
    const desktopSelect = document.getElementById('attendanceScheduleFilter');
    const mobileSelect = document.getElementById('mobileScheduleFilter');
    if (desktopSelect) desktopSelect.value = attendanceCurrentSchedule;
    if (mobileSelect) mobileSelect.value = attendanceCurrentSchedule;
}

// Debut counterpart of the Halyk reset: only kicks in when the selected coach
// is schedule-restricted (Azamat). E.g. switching from Nail (mon_wed_fri) to
// Azamat resets the schedule to mon_wed. The empty "All Schedules" value stays.
function applyDebutScheduleResetForCoach() {
    if (!attendanceCurrentBranch) return;
    const n = attendanceCurrentBranch.toLowerCase();
    if (!n.includes('debut') && !n.includes('дебют')) return;
    const types = getDebutScheduleTypesForCoach(attendanceCurrentCoach, attendanceCurrentCoachName);
    if (types) {
        if (attendanceCurrentSchedule !== '' && !types.includes(attendanceCurrentSchedule)) {
            attendanceCurrentSchedule = types.length ? types[0] : '';
        }
    } else if (attendanceCurrentSchedule === 'mon_wed_fri') {
        // mon_wed_fri was retired from the generic Debut list (migration 083):
        // a previously-saved selection falls back to mon_wed rather than
        // persisting an option that no longer exists.
        attendanceCurrentSchedule = 'mon_wed';
    } else {
        return;
    }
    const desktopSelect = document.getElementById('attendanceScheduleFilter');
    const mobileSelect = document.getElementById('mobileScheduleFilter');
    if (desktopSelect) desktopSelect.value = attendanceCurrentSchedule;
    if (mobileSelect) mobileSelect.value = attendanceCurrentSchedule;
}

function populateAttendanceScheduleDropdown() {
    const desktopSelect = document.getElementById('attendanceScheduleFilter');
    const mobileSelect = document.getElementById('mobileScheduleFilter');
    const addStudentSelect = document.getElementById('addStudentScheduleSelect');

    // Halyk Arena is coach-aware: schedule options depend on the selected coach.
    const isHalyk = isHalykBranch(attendanceCurrentBranch);
    const halykScheduleTypes = isHalyk
        ? getHalykScheduleTypesForCoach(attendanceCurrentCoach, attendanceCurrentCoachName)
        : null;

    // Determine which schedule types to show based on branch
    const isDebutBranch = attendanceCurrentBranch && attendanceCurrentBranch.toLowerCase().includes('debut');
    // Debut is coach-aware for Azamat only (Mon-Wed + Tue-Thu + Sat-Sun); null keeps the
    // generic Debut list for every other coach / no coach selected.
    const debutScheduleTypes = isDebutBranch
        ? getDebutScheduleTypesForCoach(attendanceCurrentCoach, attendanceCurrentCoachName)
        : null;
    const isNishBranch = attendanceCurrentBranch && (
        attendanceCurrentBranch.toLowerCase().includes('ниш') ||
        attendanceCurrentBranch.toLowerCase().includes('nish')
    );

    // Update desktop dropdown
    if (desktopSelect) {
        const currentValue = desktopSelect.value;

        if (isHalyk) {
            // Halyk Arena: coach-aware schedule options (empty until a coach is picked).
            desktopSelect.innerHTML = `
                <option value="" data-i18n="admin.attendance.allSchedules">All Schedules</option>
                ${scheduleOptionsHtml(halykScheduleTypes)}
            `;
        } else if (isDebutBranch && debutScheduleTypes) {
            // Debut coach-aware (Azamat): only his own days.
            desktopSelect.innerHTML = `
                <option value="" data-i18n="admin.attendance.allSchedules">All Schedules</option>
                ${scheduleOptionsHtml(debutScheduleTypes)}
            `;
        } else if (isDebutBranch) {
            // Debut generic list: mon_wed (Asylkhan) + tue_thu + sat_sun.
            // (mon_wed_fri was retired — see migration 083.)
            desktopSelect.innerHTML = `
                <option value="" data-i18n="admin.attendance.allSchedules">All Schedules</option>
                <option value="mon_wed" data-i18n="admin.attendance.monWed">${t('admin.attendance.monWed')}</option>
                <option value="tue_thu" data-i18n="admin.attendance.tueThu">${t('admin.attendance.tueThu')}</option>
                <option value="sat_sun" data-i18n="admin.attendance.satSun">${t('admin.attendance.satSun')}</option>
            `;
        } else if (isNishBranch) {
            // НИШ branch: mon_wed (Arman) and wed_fri (Assylbek)
            desktopSelect.innerHTML = `
                <option value="" data-i18n="admin.attendance.allSchedules">All Schedules</option>
                <option value="mon_wed" data-i18n="admin.attendance.monWed">${t('admin.attendance.monWed')}</option>
                <option value="wed_fri" data-i18n="admin.attendance.wedFri">${t('admin.attendance.wedFri')}</option>
                <option value="tue_thu" data-i18n="admin.attendance.tueThu">${t('admin.attendance.tueThu')}</option>
                <option value="sat_sun" data-i18n="admin.attendance.satSun">${t('admin.attendance.satSun')}</option>
            `;
        } else {
            // Other branches use mon_wed as the 2-day schedule
            desktopSelect.innerHTML = `
                <option value="" data-i18n="admin.attendance.allSchedules">All Schedules</option>
                <option value="mon_wed" data-i18n="admin.attendance.monWed">${t('admin.attendance.monWed')}</option>
                <option value="tue_thu" data-i18n="admin.attendance.tueThu">${t('admin.attendance.tueThu')}</option>
                <option value="sat_sun" data-i18n="admin.attendance.satSun">${t('admin.attendance.satSun')}</option>
            `;
        }

        // Restore previous selection if valid
        if (currentValue) {
            desktopSelect.value = currentValue;
        }
    }

    // Update mobile dropdown
    if (mobileSelect) {
        const currentValue = mobileSelect.value;

        if (isHalyk) {
            // Halyk Arena: coach-aware schedule options (empty until a coach is picked).
            mobileSelect.innerHTML = `
                <option value="" data-i18n="admin.attendance.allSchedules">All Schedules</option>
                ${scheduleOptionsHtml(halykScheduleTypes)}
            `;
        } else if (isDebutBranch && debutScheduleTypes) {
            // Debut coach-aware (Azamat): only his own days.
            mobileSelect.innerHTML = `
                <option value="" data-i18n="admin.attendance.allSchedules">All Schedules</option>
                ${scheduleOptionsHtml(debutScheduleTypes)}
            `;
        } else if (isDebutBranch) {
            // Debut generic list: mon_wed (Asylkhan) + tue_thu + sat_sun.
            // (mon_wed_fri was retired — see migration 083.)
            mobileSelect.innerHTML = `
                <option value="" data-i18n="admin.attendance.allSchedules">All Schedules</option>
                <option value="mon_wed" data-i18n="admin.attendance.monWed">${t('admin.attendance.monWed')}</option>
                <option value="tue_thu" data-i18n="admin.attendance.tueThu">${t('admin.attendance.tueThu')}</option>
                <option value="sat_sun" data-i18n="admin.attendance.satSun">${t('admin.attendance.satSun')}</option>
            `;
        } else if (isNishBranch) {
            // НИШ branch: mon_wed (Arman) and wed_fri (Assylbek)
            mobileSelect.innerHTML = `
                <option value="" data-i18n="admin.attendance.allSchedules">All Schedules</option>
                <option value="mon_wed" data-i18n="admin.attendance.monWed">${t('admin.attendance.monWed')}</option>
                <option value="wed_fri" data-i18n="admin.attendance.wedFri">${t('admin.attendance.wedFri')}</option>
                <option value="tue_thu" data-i18n="admin.attendance.tueThu">${t('admin.attendance.tueThu')}</option>
                <option value="sat_sun" data-i18n="admin.attendance.satSun">${t('admin.attendance.satSun')}</option>
            `;
        } else {
            // Other branches use mon_wed as the 2-day schedule
            mobileSelect.innerHTML = `
                <option value="" data-i18n="admin.attendance.allSchedules">All Schedules</option>
                <option value="mon_wed" data-i18n="admin.attendance.monWed">${t('admin.attendance.monWed')}</option>
                <option value="tue_thu" data-i18n="admin.attendance.tueThu">${t('admin.attendance.tueThu')}</option>
                <option value="sat_sun" data-i18n="admin.attendance.satSun">${t('admin.attendance.satSun')}</option>
            `;
        }

        // Restore previous selection if valid
        if (currentValue) {
            mobileSelect.value = currentValue;
        }
    }

    // Update add student modal dropdown
    if (addStudentSelect) {
        const currentValue = addStudentSelect.value;

        if (isHalyk) {
            // Halyk Arena: coach-aware schedule options (no "All"; a student is
            // assigned exactly one schedule). Empty placeholder until a coach is picked.
            addStudentSelect.innerHTML = halykScheduleTypes.length
                ? scheduleOptionsHtml(halykScheduleTypes)
                : `<option value="" data-i18n="admin.attendance.allSchedules">All Schedules</option>`;
        } else if (isDebutBranch && debutScheduleTypes) {
            // Debut coach-aware (Azamat): only his own days (no "All"; a student
            // is assigned exactly one schedule).
            addStudentSelect.innerHTML = scheduleOptionsHtml(debutScheduleTypes);
        } else if (isDebutBranch) {
            // Debut generic list: mon_wed (Asylkhan) + tue_thu + sat_sun.
            // (mon_wed_fri was retired — see migration 083.)
            addStudentSelect.innerHTML = `
                <option value="mon_wed" data-i18n="admin.attendance.monWed">${t('admin.attendance.monWed')}</option>
                <option value="tue_thu" data-i18n="admin.attendance.tueThu">${t('admin.attendance.tueThu')}</option>
                <option value="sat_sun" data-i18n="admin.attendance.satSun">${t('admin.attendance.satSun')}</option>
            `;
        } else if (isNishBranch) {
            // НИШ branch: mon_wed (Arman) and wed_fri (Assylbek)
            addStudentSelect.innerHTML = `
                <option value="mon_wed" data-i18n="admin.attendance.monWed">${t('admin.attendance.monWed')}</option>
                <option value="wed_fri" data-i18n="admin.attendance.wedFri">${t('admin.attendance.wedFri')}</option>
                <option value="tue_thu" data-i18n="admin.attendance.tueThu">${t('admin.attendance.tueThu')}</option>
                <option value="sat_sun" data-i18n="admin.attendance.satSun">${t('admin.attendance.satSun')}</option>
            `;
        } else {
            // Other branches use mon_wed as the 2-day schedule
            addStudentSelect.innerHTML = `
                <option value="mon_wed" data-i18n="admin.attendance.monWed">${t('admin.attendance.monWed')}</option>
                <option value="tue_thu" data-i18n="admin.attendance.tueThu">${t('admin.attendance.tueThu')}</option>
                <option value="sat_sun" data-i18n="admin.attendance.satSun">${t('admin.attendance.satSun')}</option>
            `;
        }

        // Restore previous selection if valid
        if (currentValue) {
            addStudentSelect.value = currentValue;
        }
    }
}

// Handle branch filter change
function onAttendanceBranchChange() {
    const select = document.getElementById('attendanceBranchFilter');
    const requested = select.value;

    // Coach lock: only accept branches the coach is assigned to. The dropdown
    // is already filtered, but guard programmatic / stale selections too.
    if (window.attendanceRoleLock) {
        const allowedBranches = window.attendanceRoleLock.coachAllowedBranchNames(
            attendanceRoleInfo, window.coaches
        );
        if (Array.isArray(allowedBranches) && requested && !allowedBranches.includes(requested)) {
            select.value = attendanceCurrentBranch || '';
            return;
        }
    }
    attendanceCurrentBranch = requested;

    // Reset coach filter to 'all' for admins; for locked coaches use the
    // branch-aware resolver — at single-coach branches it pins to self, at
    // multi-coach branches it preserves a previously-selected peer if they're
    // also at the new branch, otherwise defaults to self.
    if (window.attendanceRoleLock && window.attendanceRoleLock.isCoachLocked(attendanceRoleInfo)) {
        attendanceCurrentCoach = window.attendanceRoleLock.resolveCoachFilterForBranch(
            attendanceRoleInfo, window.coaches, attendanceCurrentBranch, attendanceCurrentCoach
        );
    } else {
        attendanceCurrentCoach = window.attendanceRoleLock
            ? window.attendanceRoleLock.coachOnBranchChange(attendanceRoleInfo)
            : 'all';
    }

    // Reset mobile calendar offset to first chunk
    mobileCalendarOffset = 0;

    // Save filter state
    saveAttendanceFilterState();

    // Populate coach dropdown for new branch FIRST — it can auto-pin a coach,
    // and the schedule options depend on that coach at coach-aware branches
    // (Halyk, Debut/Azamat).
    populateAttendanceCoachDropdown();

    // Populate schedule dropdown based on branch + pinned coach, then reset
    // a schedule that is invalid for the new coach.
    populateAttendanceScheduleDropdown();
    applyHalykScheduleResetForCoach();
    applyDebutScheduleResetForCoach();

    populateAttendanceTimeSlots();
    loadAttendanceData();
}

// Handle schedule filter change
function onAttendanceScheduleChange() {
    const select = document.getElementById('attendanceScheduleFilter');
    attendanceCurrentSchedule = select.value;

    // Reset mobile calendar offset to first chunk
    mobileCalendarOffset = 0;

    // Save filter state
    saveAttendanceFilterState();

    populateAttendanceTimeSlots();
    loadAttendanceData();
}

// Handle time slot filter change
function onAttendanceTimeSlotChange() {
    const select = document.getElementById('attendanceTimeSlotFilter');
    attendanceCurrentTimeSlot = select.value;

    // Save filter state
    saveAttendanceFilterState();

    loadAttendanceData();
}

// Handle coach filter change
function onAttendanceCoachChange() {
    const select = document.getElementById('attendanceCoachFilter');
    attendanceCurrentCoach = select.value;

    // Get coach name for time slot logic
    if (attendanceCurrentCoach && attendanceCurrentCoach !== 'all' && attendanceCurrentCoach !== 'unassigned') {
        const coach = window.coaches.find(c => c.id === attendanceCurrentCoach);
        attendanceCurrentCoachName = coach ? `${coach.firstName} ${coach.lastName}` : null;
    } else {
        attendanceCurrentCoachName = null;
    }

    // Reset time slot filter (different coaches may have different slots)
    attendanceCurrentTimeSlot = 'all';
    const timeSlotSelect = document.getElementById('attendanceTimeSlotFilter');
    if (timeSlotSelect) {
        timeSlotSelect.value = 'all';
    }

    // Sync mobile filter
    const mobileSelect = document.getElementById('mobileCoachFilter');
    if (mobileSelect) {
        mobileSelect.value = attendanceCurrentCoach;
    }

    // Halyk Arena: schedule options are coach-aware. Refresh the dropdown and
    // reset the selected schedule if it's no longer valid for the new coach.
    populateAttendanceScheduleDropdown();
    applyHalykScheduleResetForCoach();
    applyDebutScheduleResetForCoach();

    // Repopulate time slots with coach-specific slots
    populateAttendanceTimeSlots();

    // Save filter state
    saveAttendanceFilterState();

    // Reload data
    loadAttendanceData();
}

// Mobile filter handlers - sync with desktop filters
function onMobileAttendanceBranchChange() {
    const mobileSelect = document.getElementById('mobileBranchFilter');
    const desktopSelect = document.getElementById('attendanceBranchFilter');

    const requested = mobileSelect.value;

    // Coach lock: reject branches outside coach_branches scope.
    if (window.attendanceRoleLock) {
        const allowedBranches = window.attendanceRoleLock.coachAllowedBranchNames(
            attendanceRoleInfo, window.coaches
        );
        if (Array.isArray(allowedBranches) && requested && !allowedBranches.includes(requested)) {
            mobileSelect.value = attendanceCurrentBranch || '';
            return;
        }
    }

    attendanceCurrentBranch = requested;
    if (desktopSelect) desktopSelect.value = mobileSelect.value;

    // Coach filter on branch change — see onAttendanceBranchChange for the full
    // rationale: admins reset to 'all'; locked coaches preserve a peer at the
    // new branch if possible, otherwise default to self.
    if (window.attendanceRoleLock && window.attendanceRoleLock.isCoachLocked(attendanceRoleInfo)) {
        attendanceCurrentCoach = window.attendanceRoleLock.resolveCoachFilterForBranch(
            attendanceRoleInfo, window.coaches, attendanceCurrentBranch, attendanceCurrentCoach
        );
    } else {
        attendanceCurrentCoach = window.attendanceRoleLock
            ? window.attendanceRoleLock.coachOnBranchChange(attendanceRoleInfo)
            : 'all';
    }

    // Reset mobile calendar offset to first chunk
    mobileCalendarOffset = 0;

    // Save filter state
    saveAttendanceFilterState();

    // Populate coach dropdown for new branch FIRST — it can auto-pin a coach,
    // and the schedule options depend on that coach at coach-aware branches
    // (Halyk, Debut/Azamat).
    populateAttendanceCoachDropdown();

    // Populate schedule dropdown based on branch + pinned coach, then reset
    // a schedule that is invalid for the new coach.
    populateAttendanceScheduleDropdown();
    applyHalykScheduleResetForCoach();
    applyDebutScheduleResetForCoach();

    // Also populate mobile schedule filter if needed
    populateMobileAttendanceSchedules();
    populateAttendanceTimeSlots();
    loadAttendanceData();
}

function onMobileAttendanceScheduleChange() {
    const mobileSelect = document.getElementById('mobileScheduleFilter');
    const desktopSelect = document.getElementById('attendanceScheduleFilter');

    attendanceCurrentSchedule = mobileSelect.value;
    if (desktopSelect) desktopSelect.value = mobileSelect.value;

    // Reset mobile calendar offset to first chunk
    mobileCalendarOffset = 0;

    // Save filter state
    saveAttendanceFilterState();

    populateAttendanceTimeSlots();
    loadAttendanceData();
}

function onMobileAttendanceCoachChange() {
    const mobileSelect = document.getElementById('mobileCoachFilter');
    const desktopSelect = document.getElementById('attendanceCoachFilter');

    attendanceCurrentCoach = mobileSelect.value;
    if (desktopSelect) desktopSelect.value = mobileSelect.value;

    // Resolve coach name (used by the coach-aware schedule + time-slot logic).
    if (attendanceCurrentCoach && attendanceCurrentCoach !== 'all' && attendanceCurrentCoach !== 'unassigned') {
        const coach = window.coaches.find(c => c.id === attendanceCurrentCoach);
        attendanceCurrentCoachName = coach ? `${coach.firstName} ${coach.lastName}` : null;
    } else {
        attendanceCurrentCoachName = null;
    }

    // Reset time slot filter
    attendanceCurrentTimeSlot = 'all';
    const timeSlotSelect = document.getElementById('attendanceTimeSlotFilter');
    if (timeSlotSelect) {
        timeSlotSelect.value = 'all';
    }

    // Halyk Arena: schedule options are coach-aware. Refresh the dropdown and
    // reset the selected schedule if it's no longer valid for the new coach.
    populateAttendanceScheduleDropdown();
    applyHalykScheduleResetForCoach();
    applyDebutScheduleResetForCoach();
    populateAttendanceTimeSlots();

    // Save filter state
    saveAttendanceFilterState();

    loadAttendanceData();
}

// Sync mobile coach filter with desktop. Mobile mirrors desktop unconditionally
// — copy options, sync value, always visible.
function syncMobileCoachFilter() {
    const mobileSelect = document.getElementById('mobileCoachFilter');
    const desktopSelect = document.getElementById('attendanceCoachFilter');
    const mobileCard = document.getElementById('mobileCoachFilterCard');

    if (!mobileSelect || !desktopSelect) return;

    mobileSelect.innerHTML = desktopSelect.innerHTML;
    mobileSelect.value = attendanceCurrentCoach;
    mobileSelect.disabled = desktopSelect.disabled;
    if (mobileCard) mobileCard.style.display = 'block';
}

// Populate mobile branch filter
function populateMobileBranchFilter() {
    const select = document.getElementById('mobileBranchFilter');
    if (!select) return;

    // Get unique branches from students (same as desktop)
    let uniqueBranches = [...new Set(window.students.map(s => s.branch))].filter(Boolean);

    // Online branches have no schedule and are excluded from attendance marking.
    const onlineBranchNames = new Set(
        (window.branches || []).filter(b => b.is_online).map(b => b.name)
    );
    uniqueBranches = uniqueBranches.filter(b => !onlineBranchNames.has(b));

    // Coach lock: restrict to coach_branches assignments (parity with desktop).
    const allowedBranches = window.attendanceRoleLock
        ? window.attendanceRoleLock.coachAllowedBranchNames(attendanceRoleInfo, window.coaches)
        : null;
    if (Array.isArray(allowedBranches)) {
        uniqueBranches = uniqueBranches.filter(b => allowedBranches.includes(b));
    }

    select.innerHTML = `
        <option value="">${t('admin.attendance.selectBranch')}</option>
        ${uniqueBranches.map(branch => `
            <option value="${branch}" ${attendanceCurrentBranch === branch ? 'selected' : ''}>
                ${i18n.translateBranchName(branch)}
            </option>
        `).join('')}
    `;

    // Sync with desktop dropdown
    if (attendanceCurrentBranch) {
        select.value = attendanceCurrentBranch;
    }
}

// Populate mobile schedule filter (no changes needed, options are static in HTML)
function populateMobileAttendanceSchedules() {
    // Schedules are already in HTML, no need to populate
}

// Populate time slots dropdown based on current branch and schedule
async function populateAttendanceTimeSlots() {
    const select = document.getElementById('attendanceTimeSlotFilter');
    if (!select || !attendanceCurrentBranch) return;

    select.innerHTML = `<option value="all">${t('admin.attendance.allTimeSlots')}</option>`;

    // Use client-side time slot logic with coach-specific handling
    const timeSlots = getTimeSlotsForBranch(attendanceCurrentBranch, attendanceCurrentSchedule, attendanceCurrentCoachName);
    timeSlots.forEach(slot => {
        if (slot) {
            const label = (typeof window.getTimeSlotLabel === 'function')
                ? window.getTimeSlotLabel(attendanceCurrentBranch, attendanceCurrentSchedule, attendanceCurrentCoachName, slot)
                : null;
            const display = label ? `${slot} · ${label}` : slot;
            select.innerHTML += `<option value="${slot}">${display}</option>`;
        }
    });
}

// Navigate month backward
function attendancePrevMonth() {
    attendanceCurrentMonth--;
    if (attendanceCurrentMonth < 0) {
        attendanceCurrentMonth = 11;
        attendanceCurrentYear--;
    }

    // Save filter state
    saveAttendanceFilterState();

    updateAttendanceMonthDisplay();
    loadAttendanceData();
}

// Navigate month forward
function attendanceNextMonth() {
    attendanceCurrentMonth++;
    if (attendanceCurrentMonth > 11) {
        attendanceCurrentMonth = 0;
        attendanceCurrentYear++;
    }

    // Save filter state
    saveAttendanceFilterState();

    updateAttendanceMonthDisplay();
    loadAttendanceData();
}

// Navigate attendance month (called from HTML onclick)
function navigateAttendanceMonth(direction) {
    if (direction < 0) {
        attendancePrevMonth();
    } else {
        attendanceNextMonth();
    }
}

// Navigate mobile calendar by 4-day chunks
function navigateMobileCalendar(direction) {
    const isMobile = window.innerWidth <= 768;
    if (!isMobile) {
        // Desktop: use old month-switching behavior
        navigateAttendanceMonth(direction);
        return;
    }

    // Get all matching dates for current month
    const targetDays = getScheduleDaysOfWeek(attendanceCurrentSchedule);
    const allDates = getAllMatchingDatesInMonth(
        attendanceCurrentYear,
        attendanceCurrentMonth,
        targetDays
    );

    if (direction > 0) {
        // Next: advance by 4
        mobileCalendarOffset += 4;

        // If offset exceeds available dates, go to next month
        if (mobileCalendarOffset >= allDates.length) {
            attendanceCurrentMonth++;
            if (attendanceCurrentMonth > 11) {
                attendanceCurrentMonth = 0;
                attendanceCurrentYear++;
            }
            mobileCalendarOffset = 0;

            // Save filter state
            saveAttendanceFilterState();

            updateAttendanceMonthDisplay();
            loadAttendanceData();
        } else {
            // Stay in same month, just re-render with new offset
            renderAttendanceCalendar();
        }
    } else {
        // Previous: go back by 4
        mobileCalendarOffset -= 4;

        // If offset is negative, go to previous month's last chunk
        if (mobileCalendarOffset < 0) {
            attendanceCurrentMonth--;
            if (attendanceCurrentMonth < 0) {
                attendanceCurrentMonth = 11;
                attendanceCurrentYear--;
            }

            // Calculate offset for last 4-day chunk of previous month
            const prevMonthDates = getAllMatchingDatesInMonth(
                attendanceCurrentYear,
                attendanceCurrentMonth,
                targetDays
            );
            const chunks = Math.ceil(prevMonthDates.length / 4);
            mobileCalendarOffset = (chunks - 1) * 4;

            // Save filter state
            saveAttendanceFilterState();

            updateAttendanceMonthDisplay();
            loadAttendanceData();
        } else {
            // Stay in same month, just re-render with new offset
            renderAttendanceCalendar();
        }
    }
}

// Update month display
function updateAttendanceMonthDisplay() {
    // Try both possible element IDs
    const display = document.getElementById('attendanceMonthTitle') || document.getElementById('attendanceMonthDisplay');
    if (!display) return;

    const lang = getLanguage();
    const monthNames = lang === 'ru'
        ? ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь']
        : lang === 'kk'
        ? ['Қаңтар', 'Ақпан', 'Наурыз', 'Сәуір', 'Мамыр', 'Маусым', 'Шілде', 'Тамыз', 'Қыркүйек', 'Қазан', 'Қараша', 'Желтоқсан']
        : ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

    display.textContent = `${monthNames[attendanceCurrentMonth]} ${attendanceCurrentYear}`;
}

// Load attendance data
async function loadAttendanceData() {
    if (!attendanceCurrentBranch) {
        renderEmptyAttendanceCalendar();
        return;
    }

    // Find branch ID
    const branchObj = window.branches.find(b => b.name === attendanceCurrentBranch);
    if (!branchObj) {
        console.error('Branch not found:', attendanceCurrentBranch);
        return;
    }

    try {
        // Pass null for schedule if "all" or empty string
        const scheduleFilter = attendanceCurrentSchedule && attendanceCurrentSchedule !== 'all' && attendanceCurrentSchedule !== ''
            ? attendanceCurrentSchedule
            : null;

        // Run all independent API calls in parallel for faster loading.
        // loadTimeSlotsCache(year, month) fetches the version set effective for
        // the displayed month — so navigating to a past month shows that month's
        // labels/times, not today's. See migration 049.
        const [scheduleAssignmentsResult, calendarDataResult, timeSlotAssignmentsResult, statsResult, alertsResult, _slotsResult] = await Promise.allSettled([
            loadStudentScheduleAssignments(branchObj.id),
            window.supabaseData?.getAttendanceCalendarData?.(
                branchObj.id,
                scheduleFilter,
                attendanceCurrentYear,
                attendanceCurrentMonth + 1,
                attendanceCurrentCoach === 'all' ? null : attendanceCurrentCoach,
                isHalykBranch(branchObj.name)
            ),
            // Load saved time slot assignments resolved to the displayed month
            // (effective-dating from migration 051 — past months see prior versions).
            scheduleFilter ? window.supabaseData?.getTimeSlotAssignments?.(branchObj.id, scheduleFilter, attendanceCurrentYear, attendanceCurrentMonth) : Promise.resolve([]),
            loadAttendanceStats(branchObj.id),
            loadLowAttendanceAlerts(branchObj.id),
            loadTimeSlotsCache(attendanceCurrentYear, attendanceCurrentMonth)
        ]);

        // Process calendar data result
        if (calendarDataResult.status === 'fulfilled' && calendarDataResult.value) {
            const rawData = calendarDataResult.value;
            console.log('Calendar data: got', rawData?.students?.length || 0, 'students from branch');
            // Transform data: merge students with their attendance records
            // rawData = { students: [...], attendance: { studentId: { date: {...} } } }
            if (rawData && rawData.students) {
                attendanceCalendarData = rawData.students.map(student => {
                    const studentAttendance = rawData.attendance[student.id] || {};
                    // Convert attendance map to array for the student
                    const attendanceArray = Object.entries(studentAttendance).map(([dateKey, record]) => ({
                        attendance_date: dateKey.split('_')[0], // Handle date_timeSlot keys
                        status: record.status,
                        time_slot: record.timeSlot,
                        notes: record.notes,
                        id: record.id
                    }));
                    // PRD_ATTENDANCE_CARRYOVER.md: marks from the table the
                    // student moved out of, shown read-only where there is no
                    // own record. Never saved here.
                    if (!student.historical) {
                        for (const c of (rawData.carried || {})[student.id] || []) {
                            if (attendanceArray.some(a => a.attendance_date === c.date)) continue;
                            attendanceArray.push({
                                attendance_date: c.date,
                                status: c.status,
                                time_slot: null,
                                notes: null,
                                id: null,
                                carried: true,
                                sourceDate: c.sourceDate,
                                sourceBranchId: c.sourceBranchId,
                                sourceSchedule: c.sourceSchedule
                            });
                        }
                    }

                    return {
                        id: student.id,
                        first_name: student.firstName,
                        last_name: student.lastName,
                        attendance: attendanceArray,
                        // Set of time slot indices this student is assigned to in
                        // the current branch+schedule. Empty until populated from
                        // getTimeSlotAssignments (migration 061: multi-slot per
                        // schedule). Students are never auto-placed into a slot:
                        // without a saved assignment they stay unassigned.
                        timeSlotIndexes: [],
                        // Migration 113: marks saved here before the student
                        // left this branch (see the fallback below).
                        historical: student.historical === true
                    };
                });
            } else {
                attendanceCalendarData = [];
            }
        } else {
            attendanceCalendarData = [];
        }

        // Apply saved time slot assignments from database.
        // Migration 061: getTimeSlotAssignments returns
        //   { assignments, hiddenStudentIds }
        // - assignments: one row per visible (student, slot) pair (already
        //   filtered to non-hidden, non-legacy-schedule-wide-hide). Group by
        //   studentId into a Set so a student in multiple slots appears in
        //   each.
        // - hiddenStudentIds: students with rows in this branch+schedule but
        //   no visible slot (covers legacy -1 schedule-wide hides AND new
        //   per-slot hidden=TRUE rows). Filtered out of
        //   attendanceCalendarData (PRD_ATTENDANCE_DELETE_FIX.md).
        // Reset the global set for current schedule students
        attendanceCurrentScheduleStudents = new Set();

        if (timeSlotAssignmentsResult.status === 'fulfilled' && timeSlotAssignmentsResult.value) {
            const { assignments: allSavedAssignments = [], hiddenStudentIds = [] } =
                timeSlotAssignmentsResult.value || { assignments: [], hiddenStudentIds: [] };
            // A slot kept only by a mid-month move stays in this month's
            // table only while the student has marks in it. Carried marks
            // are display-only and never decide membership.
            const _studentsWithMarks = new Set(attendanceCalendarData
                .filter(s => (s.attendance || []).some(a => !a.carried)).map(s => s.id));
            const savedAssignments = allSavedAssignments.filter(a =>
                !a.midMonthOnly || _studentsWithMarks.has(a.studentId));

            // Build studentId → Set<slotIndex> map for quick lookup.
            // Migration 076: prefer the assignment's stable logical_slot_id,
            // resolving it to the slot's CURRENT render position, so a
            // restructure (renumber/re-time/tombstone) does not re-home
            // students. Fall back to the stored positional time_slot_index for
            // legacy rows with no logical_slot_id (nothing breaks pre-migration).
            // Resolution needs a specific coach's bucket; in "all coaches" mode
            // the calendar uses fallback slot arrays, so we keep the positional
            // index there (identical to pre-076 behavior).
            const _logicalMonthKey = _monthKeyFromYM(attendanceCurrentYear, attendanceCurrentMonth);
            const assignmentMap = new Map();
            // Rebuild the chain map for this era from scratch. Supersedes
            // cb63d57's skip approach: a row whose logical_slot_id is tombstoned
            // must STILL render (via its positional index) and STILL be
            // deletable, so we record its chain here rather than dropping it.
            _assignmentChainsBySlot = {};
            for (const a of savedAssignments) {
                let slotIdx = a.timeSlotIndex;
                if (a.logicalSlotId && attendanceCurrentCoachName) {
                    const pos = getSlotPositionForLogicalId(
                        attendanceCurrentBranch, scheduleFilter,
                        attendanceCurrentCoachName, a.logicalSlotId, _logicalMonthKey
                    );
                    // pos !== null: the logical slot resolves to a live render
                    // position — use it (renumber/re-time safe). pos === null:
                    // the logical slot is tombstoned this era; fall back to the
                    // stored positional index so the student stays visible
                    // exactly where they were (zero visual change), and record
                    // the orphan chain below so delete can reach it.
                    if (pos !== null) slotIdx = pos;
                } else if (!a.logicalSlotId && attendanceCurrentCoachName) {
                    // Legacy row (no logical_slot_id — migration 076 left it NULL
                    // because its bucket was fallback-mode then). Its stored
                    // time_slot_index is the slot's PHYSICAL slot_index, not a
                    // render position. Map slot_index -> the slot carrying it ->
                    // its CURRENT render position, so a new earlier slot that
                    // shifts the chronological order does not re-home the student
                    // (specs/slot-empty-fix-20260903.md). pos === null (cache
                    // miss / index has no live slot): keep the stored index.
                    const pos = getSlotPositionForSlotIndex(
                        attendanceCurrentBranch, scheduleFilter,
                        attendanceCurrentCoachName, a.timeSlotIndex, _logicalMonthKey
                    );
                    if (pos !== null) slotIdx = pos;
                }
                if (!assignmentMap.has(a.studentId)) {
                    assignmentMap.set(a.studentId, new Set());
                }
                assignmentMap.get(a.studentId).add(slotIdx);

                // Record the chain that placed this student at this displayed
                // slot index. Rows with a logicalSlotId (both live-resolving and
                // tombstoned-fallback) carry it; legacy rows record a null
                // logical id with their positional physicalIndex.
                const chainKey = `${a.studentId}:${slotIdx}`;
                if (!_assignmentChainsBySlot[chainKey]) _assignmentChainsBySlot[chainKey] = [];
                _assignmentChainsBySlot[chainKey].push({
                    logicalSlotId: a.logicalSlotId || null,
                    physicalIndex: a.timeSlotIndex
                });
            }

            attendanceCalendarData.forEach(student => {
                if (assignmentMap.has(student.id)) {
                    student.timeSlotIndexes = Array.from(assignmentMap.get(student.id));
                    attendanceCurrentScheduleStudents.add(student.id);
                }
            });

            // Filter out students intentionally hidden from this schedule —
            // either a legacy -1 schedule-wide hide row OR a per-slot
            // hidden=TRUE row that drained their last visible slot
            // (PRD_ATTENDANCE_DELETE_FIX.md).
            if (hiddenStudentIds.length > 0) {
                const hiddenIdSet = new Set(hiddenStudentIds);
                attendanceCalendarData = attendanceCalendarData.filter(s => !hiddenIdSet.has(s.id) || s.historical);
                // Match the pre-061 cleanup at the old splice site: clear
                // any cached schedule assignment for the removed students so
                // capacity checks and the "Add Student" modal do not see
                // stale state.
                for (const id of hiddenIdSet) {
                    delete attendanceStudentScheduleAssignments[id];
                }
                console.log(`Filtered out ${hiddenIdSet.size} hidden students from attendanceCalendarData`);
            }

            console.log(`Applied ${savedAssignments.length} saved time slot assignments across ${assignmentMap.size} students`);
        }

        // Students without a saved assignment are NOT placed into any slot —
        // coaches add students to the attendance grid manually only.
        // Exception (migration 113): a student who has since left this branch
        // has no way to be re-added here, so their marks for this month render
        // in their slot as of the month, else in the first slot.
        for (const student of attendanceCalendarData) {
            if (student.historical && student.timeSlotIndexes.length === 0) {
                student.timeSlotIndexes = [0];
                attendanceCurrentScheduleStudents.add(student.id);
            }
        }

        // Render calendar (only after calendar data is processed)
        renderAttendanceCalendar();

    } catch (error) {
        console.error('Error loading attendance data:', error);
        showToast(t('admin.attendance.loadError'), 'error');
    }
}

// Load student schedule assignments (determine which schedule each student belongs to)
// This is based on attendance records - students are assigned to the schedule they attend most
async function loadStudentScheduleAssignments(branchId) {
    try {
        // Query attendance records to determine schedule assignments.
        // Paged: a branch has 10k+ present rows and PostgREST returns at most
        // 1000 per request, which silently skewed the per-student counts.
        // The first page carries an exact count so the remaining pages can be
        // fetched in parallel (Debut would otherwise take ~14 round trips).
        const PAGE = 1000;
        const buildQuery = (withCount) => window.supabaseClient
            .from('attendance')
            .select('student_id, schedule_type', withCount ? { count: 'exact' } : undefined)
            .eq('branch_id', branchId)
            .eq('status', 'present')
            .order('id', { ascending: true });

        const first = await buildQuery(true).range(0, PAGE - 1);
        if (first.error) {
            console.error('Error loading schedule assignments:', first.error);
            return;
        }
        const data = [...(first.data || [])];
        const total = typeof first.count === 'number' ? first.count : data.length;
        const restPages = [];
        for (let from = PAGE; from < total; from += PAGE) {
            restPages.push(buildQuery(false).range(from, from + PAGE - 1));
        }
        for (const page of await Promise.all(restPages)) {
            if (page.error) {
                console.error('Error loading schedule assignments:', page.error);
                return;
            }
            data.push(...(page.data || []));
        }

        // Build assignment map: track how many records per schedule per student
        attendanceStudentScheduleAssignments = {};
        const studentScheduleCounts = {};

        data.forEach(record => {
            const studentId = record.student_id;
            const scheduleType = record.schedule_type;

            if (!studentScheduleCounts[studentId]) {
                studentScheduleCounts[studentId] = {};
            }
            studentScheduleCounts[studentId][scheduleType] = (studentScheduleCounts[studentId][scheduleType] || 0) + 1;
        });

        // Assign each student to their most used schedule (or first one if tied)
        Object.entries(studentScheduleCounts).forEach(([studentId, schedules]) => {
            let maxCount = 0;
            let assignedSchedule = null;

            Object.entries(schedules).forEach(([schedule, count]) => {
                if (count > maxCount) {
                    maxCount = count;
                    assignedSchedule = schedule;
                }
            });

            if (assignedSchedule) {
                attendanceStudentScheduleAssignments[studentId] = assignedSchedule;
            }
        });

        console.log('Loaded schedule assignments for', Object.keys(attendanceStudentScheduleAssignments).length, 'students');
    } catch (error) {
        console.error('Error in loadStudentScheduleAssignments:', error);
    }
}

// Load attendance statistics
async function loadAttendanceStats(branchId) {
    try {
        // Get DOM elements with null checks
        const totalSessionsEl = document.getElementById('attendanceTotalSessions');
        const avgRateEl = document.getElementById('attendanceAvgRate');
        const lowCountEl = document.getElementById('attendanceLowCount');
        const studentsCountEl = document.getElementById('attendanceStudentsCount');

        // Try to get summary from database function (may not exist yet)
        if (window.supabaseData && typeof window.supabaseData.getBranchAttendanceSummary === 'function') {
            try {
                const summary = await window.supabaseData.getBranchAttendanceSummary(
                    branchId,
                    attendanceCurrentYear,
                    attendanceCurrentMonth + 1
                );

                if (summary) {
                    if (totalSessionsEl) totalSessionsEl.textContent = summary.totalSessions || 0;
                    if (avgRateEl) avgRateEl.textContent = summary.avgAttendanceRate ? `${Math.round(summary.avgAttendanceRate)}%` : '0%';
                    if (lowCountEl) lowCountEl.textContent = summary.studentsBelow70 || 0;
                    if (studentsCountEl) studentsCountEl.textContent = summary.totalStudents || 0;
                }
            } catch (dbError) {
                // Database function may not exist yet - use fallback
                console.warn('getBranchAttendanceSummary not available, using fallback');
                if (totalSessionsEl) totalSessionsEl.textContent = '0';
                if (avgRateEl) avgRateEl.textContent = '0%';
                if (lowCountEl) lowCountEl.textContent = '0';
                if (studentsCountEl) studentsCountEl.textContent = '0';
            }
        }
    } catch (e) {
        console.warn('Could not load attendance stats:', e);
    }
}

// Load low attendance alerts
async function loadLowAttendanceAlerts(branchId) {
    const container = document.getElementById('lowAttendanceAlerts');
    if (!container) return;

    try {
        if (window.supabaseData && typeof window.supabaseData.getLowAttendanceAlerts === 'function') {
            const alerts = await window.supabaseData.getLowAttendanceAlerts(branchId, 70);

            if (alerts.length === 0) {
                container.innerHTML = `
                    <div style="color: #64748b; font-size: 0.875rem;">
                        ${t('admin.attendance.noLowAttendance')}
                    </div>
                `;
            } else {
                container.innerHTML = alerts.map(alert => `
                    <div class="low-attendance-alert">
                        <i data-lucide="alert-triangle" style="width: 16px; height: 16px; color: #f59e0b;"></i>
                        <span>${alert.first_name} ${alert.last_name}</span>
                        <span class="attendance-rate-badge low">${Math.round(alert.attendance_rate)}%</span>
                    </div>
                `).join('');
                lucide.createIcons();
            }
        }
    } catch (e) {
        console.warn('Could not load low attendance alerts:', e);
    }
}

// Helper function to get all matching dates in a month for given days of week
function getAllMatchingDatesInMonth(year, month, targetDays) {
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const dates = [];
    for (let day = 1; day <= daysInMonth; day++) {
        const date = new Date(year, month, day);
        if (targetDays.includes(date.getDay())) {
            dates.push(day);
        }
    }
    return dates;
}

// Helper function to get day-of-week numbers for a schedule type
function getScheduleDaysOfWeek(scheduleType) {
    switch (scheduleType) {
        case 'mon_wed': return [1, 3]; // Monday, Wednesday
        case 'mon_wed_fri': return [1, 3, 5]; // Monday, Wednesday, Friday (Debut only)
        case 'tue_thu': return [2, 4]; // Tuesday, Thursday
        case 'wed_fri': return [3, 5]; // Wednesday, Friday (NIS only)
        case 'sat_sun': return [0, 6]; // Saturday, Sunday
        case 'mon_fri': return [1, 2, 3, 4, 5]; // Monday–Friday (Halyk Arena — Aleksandr Olegovich)
        default: return [];
    }
}

// Helper function to get dates for a specific schedule type in a given month
function getScheduleDates(year, month, scheduleType, offset = 0) {
    const isMobile = window.innerWidth <= 768;
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    // Define which days of week correspond to each schedule
    // 0 = Sunday, 1 = Monday, 2 = Tuesday, 3 = Wednesday, 4 = Thursday, 5 = Friday, 6 = Saturday
    let targetDays = [];

    switch (scheduleType) {
        case 'mon_wed':
            targetDays = [1, 3]; // Monday, Wednesday
            break;
        case 'mon_wed_fri':
            targetDays = [1, 3, 5]; // Monday, Wednesday, Friday (Debut only)
            break;
        case 'tue_thu':
            targetDays = [2, 4]; // Tuesday, Thursday
            break;
        case 'wed_fri':
            targetDays = [3, 5]; // Wednesday, Friday (NIS only)
            break;
        case 'sat_sun':
            targetDays = [0, 6]; // Saturday, Sunday
            break;
        case 'mon_fri':
            targetDays = [1, 2, 3, 4, 5]; // Monday–Friday (Halyk Arena — Aleksandr Olegovich)
            break;
        default:
            // If no schedule selected, return all days (or limited on mobile with offset)
            const allDays = [];
            for (let day = 1; day <= daysInMonth; day++) {
                allDays.push(day);
            }
            // On mobile, return 4-date window based on offset
            if (isMobile) {
                return allDays.slice(offset, offset + 4);
            }
            return allDays;
    }

    // Collect ALL matching dates for the month
    const allMatchingDates = [];
    for (let day = 1; day <= daysInMonth; day++) {
        const date = new Date(year, month, day);
        if (targetDays.includes(date.getDay())) {
            allMatchingDates.push(day);
        }
    }

    // On mobile, return 4-date window based on offset
    if (isMobile) {
        return allMatchingDates.slice(offset, offset + 4);
    }

    return allMatchingDates; // Desktop: all dates
}

// Render empty attendance calendar
function renderEmptyAttendanceCalendar() {
    const placeholder = document.getElementById('attendanceCalendarPlaceholder');
    const table = document.getElementById('attendanceCalendarTable');

    if (placeholder) {
        placeholder.style.display = 'block';
    }
    if (table) {
        table.style.display = 'none';
    }
}

// Render attendance calendar
function renderAttendanceCalendar(preFilteredData = null) {
    const placeholder = document.getElementById('attendanceCalendarPlaceholder');
    const table = document.getElementById('attendanceCalendarTable');
    const thead = document.getElementById('attendanceCalendarHead');
    const tbody = document.getElementById('attendanceCalendarBody');

    if (!table || !thead || !tbody) {
        console.error('Attendance calendar elements not found');
        return;
    }

    // Get dates filtered by schedule type
    const scheduleDates = getScheduleDates(attendanceCurrentYear, attendanceCurrentMonth, attendanceCurrentSchedule, mobileCalendarOffset);

    // If pre-filtered data is provided (e.g., after drag-and-drop), use it directly
    // and skip re-filtering to preserve the drag-and-drop order
    let filteredData;
    const skipFiltering = preFilteredData !== null;

    if (skipFiltering) {
        // Use the pre-filtered data directly (order already modified by drag-and-drop)
        filteredData = preFilteredData;
    } else {
        // Apply standard filtering from source data
        filteredData = attendanceCalendarData;

        if (attendanceCurrentTimeSlot && attendanceCurrentTimeSlot !== 'all' && attendanceCurrentTimeSlot !== '') {
            filteredData = filteredData.filter(s =>
                s.attendance.some(a => a.time_slot === attendanceCurrentTimeSlot) ||
                s.attendance.every(a => a.carried)
            );
        }

        // Filter by schedule assignment: only show students who are assigned to current schedule OR unassigned
        // This ensures students only appear in their assigned schedule slot
        if (attendanceCurrentSchedule && attendanceCurrentSchedule !== 'all' && attendanceCurrentSchedule !== '') {
            const beforeFilter = filteredData.length;
            filteredData = filteredData.filter(student => {
                // Always show students who have a time slot assignment in the CURRENT schedule
                // This ensures newly-added students appear even before they have attendance records
                if (attendanceCurrentScheduleStudents.has(student.id)) {
                    return true;
                }
                const assignedSchedule = attendanceStudentScheduleAssignments[student.id];
                // Show student if: not assigned to any schedule yet, OR assigned to current schedule
                return !assignedSchedule || assignedSchedule === attendanceCurrentSchedule;
            });
            console.log('Schedule filter:', attendanceCurrentSchedule, '- kept', filteredData.length, 'of', beforeFilter, 'students');
        }

        // Search query no longer filters table - dropdown navigation is used instead
        // See handleAttendanceSearchDropdown() for search functionality
    }

    // Store filtered data globally for drag-and-drop access
    window.attendanceFilteredData = filteredData;

    // Get time slots for current branch and schedule type (Sat-Sun has different slots).
    // Needed BEFORE the empty check: a coach with zero students must still see his
    // slot rows and the Add Student button, or he can never add anyone.
    const timeSlots = getTimeSlotsForBranch(attendanceCurrentBranch, attendanceCurrentSchedule, attendanceCurrentCoachName);

    if (filteredData.length === 0 && timeSlots.length === 0) {
        // Show placeholder with "no students" message
        if (placeholder) {
            const noStudentsMsg = attendanceCurrentCoachName
                ? t('admin.attendance.noStudentsForCoach')
                : t('admin.attendance.noStudents');
            placeholder.innerHTML = `
                <i data-lucide="users" style="width: 48px; height: 48px; margin-bottom: 1rem; opacity: 0.5;"></i>
                <p>${noStudentsMsg}</p>
            `;
            placeholder.style.display = 'block';
        }
        table.style.display = 'none';
        lucide.createIcons();
        return;
    }

    // Hide placeholder, show table
    if (placeholder) {
        placeholder.style.display = 'none';
    }
    table.style.display = 'table';

    // Get day names for header
    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const dayNamesRu = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
    const dayNamesKk = ['Жс', 'Дс', 'Сс', 'Ср', 'Бс', 'Жм', 'Сб'];

    // Build header row with only filtered dates - include Add Student button in student column
    let headerHtml = `
        <tr>
            <th class="attendance-student-header">
                <button class="attendance-add-student-btn attendance-header-desktop-btn" onclick="openAddStudentToCalendarModal()">
                    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"></path>
                        <circle cx="9" cy="7" r="4"></circle>
                        <line x1="19" y1="8" x2="19" y2="14"></line>
                        <line x1="22" y1="11" x2="16" y2="11"></line>
                    </svg>
                    ${t('admin.attendance.addStudent') || 'Add Student'}
                </button>
                <button class="attendance-add-student-btn attendance-header-desktop-btn" onclick="openAddTimeSlotModal()" style="margin-top: 0.375rem;">
                    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <circle cx="12" cy="12" r="10"></circle>
                        <line x1="12" y1="8" x2="12" y2="16"></line>
                        <line x1="8" y1="12" x2="16" y2="12"></line>
                    </svg>
                    ${t('admin.attendance.addTimeSlot.button') || 'Add Time Slot'}
                </button>
                <button class="attendance-add-menu-btn" onclick="toggleAttendanceAddMenu(event)">+ ${t('admin.attendance.addMenu.button') || 'Add'} ▾</button>
            </th>
    `;

    // Add day headers only for filtered dates
    scheduleDates.forEach(day => {
        const date = new Date(attendanceCurrentYear, attendanceCurrentMonth, day);
        const dayOfWeek = date.getDay();
        const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;

        // Get localized day name
        let dayName = dayNames[dayOfWeek];
        const currentLang = getLanguage();
        if (currentLang === 'ru') {
            dayName = dayNamesRu[dayOfWeek];
        } else if (currentLang === 'kk') {
            dayName = dayNamesKk[dayOfWeek];
        }

        headerHtml += `
            <th class="attendance-day-header ${isWeekend ? 'weekend' : ''}">
                <div style="display: flex; flex-direction: column; align-items: center; gap: 2px;">
                    <span style="font-size: 0.65rem; color: #94a3b8; font-weight: 500;">${dayName}</span>
                    <span>${day}</span>
                </div>
            </th>
        `;
    });

    headerHtml += `
        </tr>
    `;
    thead.innerHTML = headerHtml;

    // Build body rows grouped by time slots (timeSlots resolved above, before the empty check)
    let bodyHtml = '';

    const totalColumns = scheduleDates.length + 1; // Student column + date columns

    // Group students into time slot sections by their timeSlotIndexes set.
    // Migration 061 multi-slot: a student in multiple slots renders in each.
    // Always show ALL time slots, even if empty
    timeSlots.forEach((timeSlot, slotIndex) => {
        // Get students assigned to this time slot via their timeSlotIndexes
        const slotStudents = getStudentsForTimeSlot(slotIndex, filteredData);

        // Create a unique slot ID for collapse functionality
        const slotId = `time-slot-${slotIndex}`;
        const isExpanded = attendanceExpandedSlots[slotId] !== false; // Default to expanded

        // Always add time slot header row (even for empty slots)
        const studentCount = slotStudents.length;

        // Build time slot header row with sticky label cell + individual date cells
        const slotLabel = (typeof window.getTimeSlotLabel === 'function')
            ? window.getTimeSlotLabel(attendanceCurrentBranch, attendanceCurrentSchedule, attendanceCurrentCoachName, timeSlot)
            : null;
        let editBtnHtml = '';
        if (canEditCurrentSlots()) {
            editBtnHtml = `<button type="button" class="time-slot-edit-btn" data-slot-time="${timeSlot}" title="${t('admin.attendance.editTimeSlot.title') || 'Edit time slot'}" onclick="event.stopPropagation(); openEditTimeSlotModal('${timeSlot}')">
                    <i data-lucide="pencil" style="width: 14px; height: 14px;"></i>
                </button>`;
        } else if (editButtonHiddenReason() === 'no_coach_selected') {
            // Render a disabled pencil with a tooltip so admins know the action
            // exists and how to enable it (pick a specific coach in the filter).
            const hint = (t('admin.attendance.editTimeSlot.selectCoachToEdit') || 'Select a coach to edit slots').replace(/"/g, '&quot;');
            editBtnHtml = `<button type="button" class="time-slot-edit-btn" disabled title="${hint}" style="opacity:0.4;cursor:not-allowed;" onclick="event.stopPropagation()">
                    <i data-lucide="pencil" style="width: 14px; height: 14px;"></i>
                </button>`;
        }
        bodyHtml += `
            <tr class="attendance-time-slot-header"
                data-slot-id="${slotId}"
                data-slot-index="${slotIndex}"
                ondragover="handleSlotDragOver(event, '${slotId}')"
                ondragleave="handleSlotDragLeave(event)"
                ondrop="handleSlotDrop(event, '${slotId}', ${slotIndex})"
                style="cursor: pointer;">
                <td class="attendance-time-slot-cell attendance-time-slot-label-cell"
                    onclick="toggleTimeSlotExpanded('${slotId}')">
                    <div class="time-slot-label">
                        <svg class="time-slot-chevron ${isExpanded ? 'expanded' : ''}" xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <polyline points="9 18 15 12 9 6"></polyline>
                        </svg>
                        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <circle cx="12" cy="12" r="10"></circle>
                            <polyline points="12 6 12 12 16 14"></polyline>
                        </svg>
                        <span>${timeSlot}</span>
                        ${slotLabel ? `<span class="time-slot-name">· ${escapeHtml(slotLabel)}</span>` : ''}
                        <span class="time-slot-count">(${studentCount}/${getMaxCapacity()})</span>
                        ${editBtnHtml}
                    </div>
                </td>
        `;

        // Add empty cells for each date column
        scheduleDates.forEach(() => {
            bodyHtml += `<td class="attendance-time-slot-cell attendance-time-slot-date-cell"></td>`;
        });

        bodyHtml += `</tr>`;


        // Calculate how many rows to render for this slot
        const actualStudentCount = slotStudents.length;
        const rowsToRender = Math.max(getDefaultRows(), Math.min(actualStudentCount, getMaxCapacity()));

        // Render student slots (filled with actual students or empty placeholders)
        for (let rowIndex = 0; rowIndex < rowsToRender; rowIndex++) {
            const student = slotStudents[rowIndex];

            if (student) {
                // Render actual student row
                const firstName = student.first_name || '';
                const lastName = student.last_name || '';
                const initials = (firstName[0] || '?') + (lastName[0] || '?');

                bodyHtml += `
                    <tr class="time-slot-student-row"
                        data-slot-id="${slotId}"
                        data-slot-index="${slotIndex}"
                        data-student-id="${student.id}"
                        draggable="true"
                        ondragstart="handleStudentDragStart(event, '${student.id}', '${slotId}')"
                        ondragend="handleStudentDragEnd(event)"
                        ondragover="handleStudentRowDragOver(event, '${slotId}')"
                        ondragleave="handleStudentRowDragLeave(event)"
                        ondrop="handleSlotDrop(event, '${slotId}', ${slotIndex})"
                        style="${isExpanded ? '' : 'display: none;'}">
                        <td class="attendance-student-cell">
                            <div style="display: flex; align-items: center; gap: 0.5rem; width: 100%;">
                                <span style="min-width: 20px; text-align: right; font-size: 0.75rem; color: #94a3b8; font-weight: 500;">${rowIndex + 1}</span>
                                <div class="drag-handle-container" style="position: relative;">
                                    <div class="drag-handle"
                                         style="cursor: grab; color: #94a3b8; display: flex; align-items: center;"
                                         onclick="event.stopPropagation(); toggleStudentMenu(event, '${student.id}', '${firstName} ${lastName}', ${slotIndex})">
                                        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                            <circle cx="9" cy="5" r="1"></circle>
                                            <circle cx="9" cy="12" r="1"></circle>
                                            <circle cx="9" cy="19" r="1"></circle>
                                            <circle cx="15" cy="5" r="1"></circle>
                                            <circle cx="15" cy="12" r="1"></circle>
                                            <circle cx="15" cy="19" r="1"></circle>
                                        </svg>
                                    </div>
                                    <div id="student-menu-${student.id}-slot-${slotIndex}" class="student-action-menu" style="display: none;">
                                        <button style="color: #1e293b;" onclick="event.stopPropagation(); openTransferStudentModal('${student.id}', '${firstName} ${lastName}', ${slotIndex}); closeStudentMenu('${student.id}', ${slotIndex})">
                                            <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                                <path d="M5 12h14"></path>
                                                <path d="m12 5 7 7-7 7"></path>
                                            </svg>
                                            <span>${t('admin.attendance.transfer.menu') || 'Transfer'}</span>
                                        </button>
                                        <button onclick="event.stopPropagation(); deleteStudentFromCalendar('${student.id}', '${firstName} ${lastName}', ${slotIndex}); closeStudentMenu('${student.id}', ${slotIndex})">
                                            <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                                <path d="M3 6h18"></path>
                                                <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path>
                                                <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"></path>
                                                <line x1="10" y1="11" x2="10" y2="17"></line>
                                                <line x1="14" y1="11" x2="14" y2="17"></line>
                                            </svg>
                                            <span>${t('admin.attendance.deleteFromCalendar') || 'Delete'}</span>
                                        </button>
                                    </div>
                                </div>
                                <div class="student-avatar" style="width: 28px; height: 28px; font-size: 0.75rem;">
                                    ${initials}
                                </div>
                                <a href="student.html?id=${student.id}" class="student-name-text student-name-link" draggable="false" onclick="return handleStudentNameClick(event)" style="flex: 1;"><span class="first-name">${firstName}</span> <span class="last-name">${lastName}</span></a>
                            </div>
                        </td>
                `;

                let presentCount = 0;
                const LESSONS_PER_MONTH = 8; // Fixed: every student is eligible for 8 lessons per month

                // Add day cells only for filtered dates
                scheduleDates.forEach(day => {
                    const dateStr = `${attendanceCurrentYear}-${String(attendanceCurrentMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
                    const attendance = findAttendanceRecord(student.attendance, dateStr);

                    const status = attendance?.status || '';

                    // Count present for attendance rate
                    if (status === 'present') {
                        presentCount++;
                    }

                    // Determine checkbox state class and icon
                    let checkboxClass = '';
                    let checkboxIcon = '';

                    if (status === 'present') {
                        checkboxClass = 'checked';
                        checkboxIcon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>';
                    } else if (status === 'excused') {
                        checkboxClass = 'excused';
                        checkboxIcon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>';
                    } else if (status === 'absent') {
                        checkboxClass = 'absent';
                        checkboxIcon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';
                    } else if (status === 'no_homework') {
                        checkboxClass = 'no_homework';
                        checkboxIcon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>';
                    }

                    const carriedAttrs = attendance?.carried
                        ? ` carried" title="${escapeHtml(carriedMarkTitle(attendance))}`
                        : '';
                    bodyHtml += `
                        <td class="attendance-checkbox-cell${carriedAttrs}"
                            data-student-id="${student.id}"
                            data-date="${dateStr}"
                            data-time-slot="${timeSlot}"
                            onclick="toggleAttendanceCheckbox('${student.id}', '${dateStr}', this)">
                            <div class="attendance-checkbox ${checkboxClass}">
                                ${checkboxIcon}
                            </div>
                        </td>
                    `;
                });

                bodyHtml += `
                    </tr>
                `;
            } else {
                // Skip rendering empty placeholder rows if hideEmptyRows is enabled
                if (attendanceHideEmptyRows) {
                    continue;
                }

                // Render empty placeholder row - also a drop target
                bodyHtml += `
                    <tr class="time-slot-student-row time-slot-empty-row"
                        data-slot-id="${slotId}"
                        data-slot-index="${slotIndex}"
                        ondragover="handleEmptyRowDragOver(event, '${slotId}')"
                        ondragleave="handleEmptyRowDragLeave(event)"
                        ondrop="handleSlotDrop(event, '${slotId}', ${slotIndex})"
                        style="${isExpanded ? '' : 'display: none;'}">
                        <td class="attendance-student-cell">
                            <div style="display: flex; align-items: center; gap: 0.5rem; opacity: 0.4;">
                                <span style="min-width: 20px; text-align: right; font-size: 0.75rem; color: #94a3b8; font-weight: 500;">${rowIndex + 1}</span>
                                <div class="student-avatar" style="width: 28px; height: 28px; font-size: 0.75rem; background: #e2e8f0; color: #94a3b8;">
                                    --
                                </div>
                                <span style="color: #94a3b8; font-style: italic;">Empty slot</span>
                            </div>
                        </td>
                `;

                // Add empty day cells for placeholder
                scheduleDates.forEach(day => {
                    bodyHtml += `
                        <td class="attendance-checkbox-cell" style="opacity: 0.3;">
                            <div class="attendance-checkbox" style="background: #f1f5f9; border-color: #e2e8f0;"></div>
                        </td>
                    `;
                });

                bodyHtml += `
                    </tr>
                `;
            }
        }
    });

    tbody.innerHTML = bodyHtml;
    if (window.lucide?.createIcons) window.lucide.createIcons();
}

// Track which time slots are expanded/collapsed
let attendanceExpandedSlots = {};

// ============================================
// DRAG AND DROP FOR STUDENT TIME SLOT ASSIGNMENT
// ============================================

// Drag state
let draggedStudentRow = null;
let draggedStudentId = null;
let draggedFromSlotId = null;

// Handle drag start on student row
function handleStudentDragStart(event, studentId, slotId) {
    draggedStudentRow = event.target.closest('tr');
    draggedStudentId = studentId;
    draggedFromSlotId = slotId;

    // Set drag data
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', studentId);

    // Add dragging class for visual feedback
    setTimeout(() => {
        draggedStudentRow.classList.add('dragging');
    }, 0);

    // Highlight all drop targets (time slot headers, empty rows, and student rows in other slots)
    document.querySelectorAll('.attendance-time-slot-header').forEach(header => {
        header.classList.add('drop-target-available');
    });
    document.querySelectorAll('.time-slot-empty-row').forEach(row => {
        row.classList.add('drop-target-available');
    });
    // Highlight student rows in OTHER time slots (not the source slot)
    document.querySelectorAll('.time-slot-student-row').forEach(row => {
        if (row.dataset.slotId !== slotId && row.dataset.studentId !== studentId) {
            row.classList.add('drop-target-available');
        }
    });
}

// Handle drag end
function handleStudentDragEnd(event) {
    if (draggedStudentRow) {
        draggedStudentRow.classList.remove('dragging');
    }

    // Remove all drop target highlights from headers
    document.querySelectorAll('.attendance-time-slot-header').forEach(header => {
        header.classList.remove('drop-target-available', 'drop-target-hover');
    });

    // Remove all drop target highlights from empty rows
    document.querySelectorAll('.time-slot-empty-row').forEach(row => {
        row.classList.remove('drop-target-available', 'drop-target-hover');
    });

    // Remove all drop target highlights from student rows
    document.querySelectorAll('.time-slot-student-row').forEach(row => {
        row.classList.remove('drop-target-available', 'drop-target-hover');
    });

    // Reset drag state
    draggedStudentRow = null;
    draggedStudentId = null;
    draggedFromSlotId = null;

    // Mark that a drag just ended so an immediately-following click on the
    // student-name anchor doesn't navigate after a sloppy drop. Cleared shortly
    // after, so a deliberate click still works.
    window.__attendanceDragJustEnded = true;
    setTimeout(() => { window.__attendanceDragJustEnded = false; }, 150);
}

// Click guard for the student-name anchor. Suppresses accidental navigation
// right after a drag-move, but never blocks a normal click (so native
// navigation, Ctrl+click, and middle-click new-tab all keep working).
function handleStudentNameClick(event) {
    if (window.__attendanceDragJustEnded) {
        event.preventDefault();
        return false;
    }
    return true;
}

// Handle drag over on time slot header (allow drop)
function handleSlotDragOver(event, slotId) {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';

    // Don't highlight if dropping on same slot
    if (slotId !== draggedFromSlotId) {
        event.target.closest('.attendance-time-slot-header')?.classList.add('drop-target-hover');
    }
}

// Handle drag leave on time slot header
function handleSlotDragLeave(event) {
    event.target.closest('.attendance-time-slot-header')?.classList.remove('drop-target-hover');
}

// Handle drag over on empty row (allow drop)
function handleEmptyRowDragOver(event, slotId) {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';

    // Don't highlight if dropping on same slot
    if (slotId !== draggedFromSlotId) {
        const emptyRow = event.target.closest('.time-slot-empty-row');
        if (emptyRow) {
            emptyRow.classList.add('drop-target-hover');
        }
    }
}

// Handle drag leave on empty row
function handleEmptyRowDragLeave(event) {
    event.target.closest('.time-slot-empty-row')?.classList.remove('drop-target-hover');
}

// Handle drag over on student row (allow drop to transfer to same time slot)
function handleStudentRowDragOver(event, slotId) {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';

    // Don't highlight if dropping on same slot or on the dragged row itself
    if (slotId !== draggedFromSlotId) {
        const studentRow = event.target.closest('.time-slot-student-row');
        if (studentRow && studentRow.dataset.studentId !== draggedStudentId) {
            studentRow.classList.add('drop-target-hover');
        }
    }
}

// Handle drag leave on student row
function handleStudentRowDragLeave(event) {
    event.target.closest('.time-slot-student-row')?.classList.remove('drop-target-hover');
}

// Handle drop on time slot header, empty row, or student row
function handleSlotDrop(event, targetSlotId, targetSlotIndex) {
    event.preventDefault();
    event.stopPropagation();

    // Remove hover class from header
    const header = event.target.closest('.attendance-time-slot-header');
    if (header) {
        header.classList.remove('drop-target-hover');
    }

    // Remove hover class from empty row
    const emptyRow = event.target.closest('.time-slot-empty-row');
    if (emptyRow) {
        emptyRow.classList.remove('drop-target-hover');
    }

    // Remove hover class from student row (when dropped on another student's row)
    const studentRow = event.target.closest('.time-slot-student-row');
    if (studentRow) {
        studentRow.classList.remove('drop-target-hover');
    }

    // Don't do anything if dropping on same slot
    if (targetSlotId === draggedFromSlotId) {
        return;
    }

    if (!draggedStudentId) {
        return;
    }

    // Migration 061 multi-slot: derive fromSlotIndex from the source slot
    // DOM id (`time-slot-N`) so the move knows which slot to remove the
    // student from (vs. which to add to). Without this, dragging from
    // slot A to slot C while the student is also in B would leak both A
    // and B into the rendered slot membership.
    const fromSlotIndex = (() => {
        if (!draggedFromSlotId) return null;
        const m = String(draggedFromSlotId).match(/time-slot-(\d+)/);
        return m ? parseInt(m[1], 10) : null;
    })();

    moveStudentToTimeSlot(draggedStudentId, fromSlotIndex, targetSlotId, targetSlotIndex);
}

// Move student from one time slot to another (migration 061 multi-slot:
// removes fromSlotIndex from the student's slot set, adds toSlotIndex —
// other slots they belong to are untouched).
async function moveStudentToTimeSlot(studentId, fromSlotIndex, toSlotId, toSlotIndex) {
    // Find the student in the source data (attendanceCalendarData)
    const student = attendanceCalendarData.find(s => s.id === studentId);
    if (!student) {
        console.error('Student not found in calendar data:', studentId);
        return;
    }

    const studentName = `${student.first_name} ${student.last_name}`;

    if (typeof fromSlotIndex !== 'number' || fromSlotIndex < 0) {
        console.warn('moveStudentToTimeSlot called without a valid fromSlotIndex; skipping hide-from-source step');
    }

    // No-op when source and target are the same.
    if (fromSlotIndex === toSlotIndex) {
        console.log('Student already in target slot, no move needed');
        return;
    }

    // Check if target slot has room (max 15 students per slot).
    // Exclude the dragged student if they're somehow already in the
    // target slot, so re-rendering the same membership doesn't trigger
    // the capacity guard.
    const timeSlots = getTimeSlotsForBranch(attendanceCurrentBranch, attendanceCurrentSchedule, attendanceCurrentCoachName);
    const filteredData = window.attendanceFilteredData || [];
    const targetSlotStudents = getStudentsForTimeSlot(toSlotIndex, filteredData)
        .filter(s => s.id !== studentId);

    const maxCapacity = getMaxCapacity();
    if (targetSlotStudents.length >= maxCapacity) {
        showToast(
            (t('admin.attendance.slotFull') || 'Time slot {slot} is full ({max} students max)')
                .replace('{slot}', timeSlots[toSlotIndex] || `Slot ${toSlotIndex + 1}`)
                .replace('{max}', maxCapacity.toString()),
            'error'
        );
        return;
    }

    // Update the student's slot membership locally: remove fromSlotIndex,
    // add toSlotIndex.
    const applyLocalMove = (s) => {
        if (!Array.isArray(s.timeSlotIndexes)) s.timeSlotIndexes = [];
        const next = new Set(s.timeSlotIndexes);
        if (typeof fromSlotIndex === 'number' && fromSlotIndex >= 0) {
            next.delete(fromSlotIndex);
        }
        next.add(toSlotIndex);
        s.timeSlotIndexes = Array.from(next);
    };
    applyLocalMove(student);

    // Also update in filtered data if the student exists there
    const filteredStudent = filteredData.find(s => s.id === studentId);
    if (filteredStudent && filteredStudent !== student) {
        applyLocalMove(filteredStudent);
    }

    console.log(`Moving ${studentName}: slot ${fromSlotIndex} → slot ${toSlotIndex}`);

    // Re-render the calendar to reflect changes immediately
    renderAttendanceCalendar(filteredData);

    // Save to database via the SINGLE manual-move RPC (migration 081). It hides
    // the student from the source slot and assigns them to the target slot in one
    // transaction, setting the app.manual_slot_move flag the guard trigger + RLS
    // require. No automatic/buggy path can move a student — a student only moves
    // through an explicit user action like this drag.
    const branchObj = window.branches?.find(b => b.name === attendanceCurrentBranch);
    const branchId = branchObj?.id;
    const scheduleType = attendanceCurrentSchedule;

    if (branchId && scheduleType) {
        // Resolve from/to logical ids + physical slot_index from the ACTUAL
        // rendered slot positions involved in the drag (fromSlotIndex/toSlotIndex
        // came from the DOM `time-slot-N` ids) — never from index arithmetic.
        const hasSource = typeof fromSlotIndex === 'number' && fromSlotIndex >= 0;
        const fromLogicalId = hasSource
            ? getLogicalSlotIdForPosition(attendanceCurrentBranch, scheduleType, attendanceCurrentCoachName, fromSlotIndex)
            : null;
        const fromPhysicalIndex = hasSource
            ? getSlotIndexForPosition(attendanceCurrentBranch, scheduleType, attendanceCurrentCoachName, fromSlotIndex)
            : null;
        const toLogicalId = getLogicalSlotIdForPosition(
            attendanceCurrentBranch, scheduleType, attendanceCurrentCoachName, toSlotIndex);
        const toPhysicalIndex = getSlotIndexForPosition(
            attendanceCurrentBranch, scheduleType, attendanceCurrentCoachName, toSlotIndex);
        const displayedMonthStart = `${attendanceCurrentYear}-${String(attendanceCurrentMonth + 1).padStart(2, '0')}-01`;
        const coachId = (attendanceCurrentCoach && attendanceCurrentCoach !== 'all' && attendanceCurrentCoach !== 'unassigned')
            ? attendanceCurrentCoach : null;
        try {
            const { error } = await window.supabaseClient.rpc('move_student_slot_manual', {
                p_student_id: studentId,
                p_branch_id: branchId,
                p_day_group: scheduleType,
                p_to_slot_index: toPhysicalIndex !== null ? toPhysicalIndex : toSlotIndex,
                p_to_logical_slot_id: toLogicalId,
                p_from_slot_index: hasSource ? (fromPhysicalIndex !== null ? fromPhysicalIndex : fromSlotIndex) : null,
                p_from_logical_slot_id: fromLogicalId,
                p_coach_id: coachId,
                p_effective_from: displayedMonthStart
            });
            if (error) throw error;
            // Migration 086: moving a student INTO a slot is an explicit re-add
            // for the destination — clear any exclusion there so the read-path
            // hard filter stops shadowing them. Fail-open (no-op pre-migration).
            await window.supabaseData?.deactivateStudentSlotExclusion?.(
                studentId, branchId, scheduleType,
                toPhysicalIndex !== null ? toPhysicalIndex : toSlotIndex, toLogicalId);
            console.log(`Saved time slot move via move_student_slot_manual: ${studentName} → slot ${toSlotIndex}`);
        } catch (error) {
            console.error('Failed to save time slot move to database:', error);
            // The DB rejected the move (e.g. the no-auto-move guard). Surface a
            // clear error and resync the calendar with DB truth so the optimistic
            // local move is not left stranded in a shifted/incorrect state.
            showToast(
                (t('admin.attendance.moveFailed') || 'Could not move student. The change was not saved.'),
                'error'
            );
            await loadAttendanceData();
            return;
        }
    }

    // Show success notification
    const targetTimeSlot = timeSlots[toSlotIndex] || `Slot ${toSlotIndex + 1}`;
    showToast(
        (t('admin.attendance.studentMoved') || 'Moved {name} to {slot}')
            .replace('{name}', studentName)
            .replace('{slot}', targetTimeSlot),
        'success'
    );

    console.log(`Moved ${studentName} from slot ${fromSlotIndex} to slot ${toSlotIndex}`);
}

// Toggle hide/show empty rows in time slots
function toggleHideEmptyRows() {
    const toggle = document.getElementById('hideEmptyRowsToggle');
    attendanceHideEmptyRows = toggle ? toggle.checked : !attendanceHideEmptyRows;

    // Re-render the calendar with the new setting
    const filteredData = window.attendanceFilteredData || [];
    renderAttendanceCalendar(filteredData);
}

// Toggle time slot expand/collapse
function toggleTimeSlotExpanded(slotId) {
    // Toggle the state (default is expanded = true)
    attendanceExpandedSlots[slotId] = attendanceExpandedSlots[slotId] === false ? true : false;
    const isExpanded = attendanceExpandedSlots[slotId];

    // Find all student rows for this slot and show/hide them
    const rows = document.querySelectorAll(`tr.time-slot-student-row[data-slot-id="${slotId}"]`);
    rows.forEach(row => {
        row.style.display = isExpanded ? '' : 'none';
    });

    // Update the chevron icon
    const headers = document.querySelectorAll('.attendance-time-slot-header');
    headers.forEach(header => {
        const chevron = header.querySelector('.time-slot-chevron');
        if (chevron && header.getAttribute('onclick')?.includes(slotId)) {
            if (isExpanded) {
                chevron.classList.add('expanded');
            } else {
                chevron.classList.remove('expanded');
            }
        }
    });
}

// Toggle attendance status on cell click
// PRD_ATTENDANCE_CARRYOVER.md: tooltip for a mark shown from the old table.
function carriedMarkTitle(record) {
    const branch = (window.branches || []).find(b => b.id === record.sourceBranchId);
    const daysKey = scheduleTypeI18nKey(record.sourceSchedule);
    const [y, m, d] = record.sourceDate.split('-');
    return t('admin.attendance.carried.title', {
        branch: branch ? branch.name : '',
        days: daysKey ? t(daysKey) : record.sourceSchedule,
        date: `${d}.${m}.${y}`
    });
}

// Carried marks are read-only: true (and a toast) when the cell shows one.
function isCarriedAttendanceCell(studentId, dateStr) {
    const studentData = attendanceCalendarData.find(s => s.id === studentId);
    const record = studentData ? findAttendanceRecord(studentData.attendance, dateStr) : null;
    if (!record?.carried) return false;
    showToast(t('admin.attendance.carried.readOnly'), 'info');
    return true;
}

async function toggleAttendanceStatus(studentId, dateStr, cell) {
    if (!attendanceCurrentBranch) return;
    if (isCarriedAttendanceCell(studentId, dateStr)) return;

    // Find branch ID
    const branchObj = window.branches.find(b => b.name === attendanceCurrentBranch);
    if (!branchObj) return;

    // Status cycle: empty -> present -> absent -> late -> excused -> no_homework -> empty
    const statusCycle = ['', 'present', 'absent', 'late', 'excused', 'no_homework'];
    const charMap = { '': '', 'present': 'V', 'absent': 'X', 'late': 'L', 'excused': 'E', 'no_homework': 'H' };

    // Get current status from cell
    const currentChar = cell.textContent.trim();
    let currentIndex = statusCycle.findIndex(s => charMap[s] === currentChar);
    if (currentIndex === -1) currentIndex = 0;

    // Move to next status
    const nextIndex = (currentIndex + 1) % statusCycle.length;
    const newStatus = statusCycle[nextIndex];

    // Update cell immediately for responsiveness
    cell.textContent = charMap[newStatus];
    cell.className = `attendance-cell ${newStatus}`;

    // Save to database
    try {
        const slotStr = attendanceCurrentTimeSlot !== 'all' ? attendanceCurrentTimeSlot : null;
        // Migration 076: attendance.time_slot_id holds the STABLE logical_slot_id,
        // not the per-version time_slots.id, so a mark survives slot re-timing.
        const slotId = slotStr
            ? getLogicalSlotIdForTime(attendanceCurrentBranch, attendanceCurrentSchedule, attendanceCurrentCoachName, slotStr)
            : null;

        if (newStatus === '') {
            // Delete attendance record
            if (window.supabaseData && typeof window.supabaseData.deleteAttendance === 'function') {
                await window.supabaseData.deleteAttendance(studentId, dateStr, attendanceCurrentSchedule);
            }
        } else {
            // Upsert attendance record
            if (window.supabaseData && typeof window.supabaseData.upsertAttendance === 'function') {
                await window.supabaseData.upsertAttendance({
                    student_id: studentId,
                    branch_id: branchObj.id,
                    attendance_date: dateStr,
                    schedule_type: attendanceCurrentSchedule,
                    time_slot: slotStr,
                    time_slot_id: slotId,
                    status: newStatus
                });
            }
        }

        // Update local data — match by date AND time_slot
        const studentData = attendanceCalendarData.find(s => s.id === studentId);
        if (studentData) {
            const existingIndex = findAttendanceIndex(studentData.attendance, dateStr);
            if (newStatus === '') {
                if (existingIndex !== -1) {
                    studentData.attendance.splice(existingIndex, 1);
                }
            } else {
                if (existingIndex !== -1) {
                    studentData.attendance[existingIndex].status = newStatus;
                } else {
                    studentData.attendance.push({
                        attendance_date: dateStr,
                        status: newStatus,
                        time_slot: slotStr,
                        time_slot_id: slotId
                    });
                }
            }
        }

    } catch (error) {
        console.error('Error saving attendance:', error);
        showToast(t('admin.attendance.saveError'), 'error');
        // Revert cell on error
        cell.textContent = currentChar;
        cell.className = `attendance-cell ${statusCycle[currentIndex]}`;
    }
}

/**
 * Set the current attendance marking mode
 * @param {string} mode - The mode to set: 'present', 'excused', or 'absent'
 */
function setAttendanceMode(mode) {
    // Validate mode
    const validModes = ['present', 'excused', 'absent', 'no_homework'];
    if (!validModes.includes(mode)) {
        console.error('Invalid attendance mode:', mode);
        return;
    }

    // Update mode
    attendanceCurrentMode = mode;

    // Update button states
    document.querySelectorAll('.attendance-mode-btn').forEach(btn => {
        btn.classList.remove('active');
        btn.setAttribute('aria-pressed', 'false');
    });

    // Convert no_homework to NoHomework for ID
    const modeCamelCase = mode === 'no_homework' ? 'NoHomework' : mode.charAt(0).toUpperCase() + mode.slice(1);
    const activeBtn = document.getElementById(`attendanceMode${modeCamelCase}`);
    if (activeBtn) {
        activeBtn.classList.add('active');
        activeBtn.setAttribute('aria-pressed', 'true');
    }

    console.log('Attendance mode set to:', mode);
}

/**
 * Helper function to update checkbox UI based on status
 * @param {HTMLElement} checkbox - The checkbox div element
 * @param {string} status - The status: '', 'present', 'excused', 'absent', or 'no_homework'
 */
function updateCheckboxUI(checkbox, status) {
    // Remove all status classes
    checkbox.classList.remove('checked', 'excused', 'absent', 'no_homework');

    if (status === '') {
        // Unchecked state
        checkbox.innerHTML = '';
    } else if (status === 'present') {
        // Green checkmark
        checkbox.classList.add('checked');
        checkbox.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>';
    } else if (status === 'excused') {
        // Blue checkmark
        checkbox.classList.add('excused');
        checkbox.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>';
    } else if (status === 'absent') {
        // Red X
        checkbox.classList.add('absent');
        checkbox.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';
    } else if (status === 'no_homework') {
        // Yellow checkmark
        checkbox.classList.add('no_homework');
        checkbox.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>';
    }
}

// Toggle attendance checkbox (simplified present/absent toggle)
async function toggleAttendanceCheckbox(studentId, dateStr, cell) {
    if (!attendanceCurrentBranch) return;
    if (isCarriedAttendanceCell(studentId, dateStr)) return;
    if (cell.dataset.processing === 'true') return;
    cell.dataset.processing = 'true';

    // Find branch ID
    const branchObj = window.branches.find(b => b.name === attendanceCurrentBranch);
    if (!branchObj) return;

    // Get the checkbox div inside the cell
    const checkbox = cell.querySelector('.attendance-checkbox');
    if (!checkbox) return;

    // Check current state from data (not CSS class) — match by date AND time_slot
    const studentData = attendanceCalendarData.find(s => s.id === studentId);
    const attendanceRecord = studentData ? findAttendanceRecord(studentData.attendance, dateStr) : null;
    const currentStatus = attendanceRecord?.status || '';

    // Determine new status based on current mode and current status
    let newStatus;
    if (currentStatus === attendanceCurrentMode) {
        // If clicking the same status, clear it (uncheck)
        newStatus = '';
    } else {
        // Otherwise, set to current mode
        newStatus = attendanceCurrentMode;
    }

    // Update UI immediately for responsiveness
    updateCheckboxUI(checkbox, newStatus);

    // Save to database
    try {
        if (newStatus === '') {
            // Delete attendance record
            if (window.supabaseData) {
                try {
                    // Primary method: Delete by ID if available
                    if (attendanceRecord && attendanceRecord.id && typeof window.supabaseData.deleteAttendance === 'function') {
                        console.log(`Deleting attendance by ID: ${attendanceRecord.id}`);
                        await window.supabaseData.deleteAttendance(attendanceRecord.id);
                    }
                    // Fallback method: Delete by composite key
                    else if (typeof window.supabaseData.deleteAttendanceByKey === 'function') {
                        console.warn('Attendance record ID not found in local data, using composite key deletion');
                        await window.supabaseData.deleteAttendanceByKey(
                            studentId,
                            dateStr,
                            attendanceCurrentSchedule || 'mon_wed',
                            attendanceCurrentTimeSlot !== 'all' ? attendanceCurrentTimeSlot : null
                        );
                    } else {
                        throw new Error('No deletion method available');
                    }
                } catch (deleteError) {
                    console.error('Failed to delete attendance:', {
                        error: deleteError,
                        method: attendanceRecord?.id ? 'deleteAttendance(id)' : 'deleteAttendanceByKey',
                        studentId: studentId,
                        date: dateStr,
                        attendanceId: attendanceRecord?.id,
                        hasRecord: !!attendanceRecord,
                        hasId: !!attendanceRecord?.id,
                        scheduleType: attendanceCurrentSchedule || 'mon_wed',
                        timeSlot: attendanceCurrentTimeSlot !== 'all' ? attendanceCurrentTimeSlot : null
                    });
                    throw deleteError; // Re-throw to trigger catch block below
                }
            }

            // Update local data (only after successful deletion) — match by date AND time_slot
            if (studentData) {
                const existingIndex = findAttendanceIndex(studentData.attendance, dateStr);
                if (existingIndex !== -1) {
                    studentData.attendance.splice(existingIndex, 1);
                }
            }
        } else {
            // Upsert attendance record
            if (window.supabaseData && typeof window.supabaseData.upsertAttendance === 'function') {
                const slotStr = attendanceCurrentTimeSlot !== 'all' ? attendanceCurrentTimeSlot : null;
                // Migration 076: store the stable logical_slot_id (not the
                // per-version time_slots.id) in attendance.time_slot_id.
                const slotId = slotStr
                    ? getLogicalSlotIdForTime(attendanceCurrentBranch, attendanceCurrentSchedule || 'mon_wed', attendanceCurrentCoachName, slotStr)
                    : null;

                // Capture the result with ID
                const result = await window.supabaseData.upsertAttendance({
                    studentId: studentId,
                    branchId: branchObj.id,
                    attendanceDate: dateStr,
                    scheduleType: attendanceCurrentSchedule || 'mon_wed',
                    timeSlot: slotStr,
                    timeSlotId: slotId,
                    status: newStatus
                });

                // Store the returned ID
                const returnedId = result?.id;

                // Update local data — match by date AND time_slot
                const studentData = attendanceCalendarData.find(s => s.id === studentId);
                if (studentData) {
                    const existingIndex = findAttendanceIndex(studentData.attendance, dateStr);
                    if (existingIndex !== -1) {
                        // Update existing record
                        studentData.attendance[existingIndex].status = newStatus;
                        studentData.attendance[existingIndex].id = returnedId; // Update ID
                    } else {
                        // Include ID in new record
                        studentData.attendance.push({
                            id: returnedId,  // ID now included
                            attendance_date: dateStr,
                            status: newStatus,
                            time_slot: slotStr,
                            time_slot_id: slotId
                        });
                    }
                }
            }
        }

        // Update schedule assignment: when marking present, assign student to current schedule
        if (newStatus === 'present' && attendanceCurrentSchedule && attendanceCurrentSchedule !== 'all') {
            // Only assign if student doesn't already have an assignment
            if (!attendanceStudentScheduleAssignments[studentId]) {
                attendanceStudentScheduleAssignments[studentId] = attendanceCurrentSchedule;
                console.log(`Assigned student ${studentId} to schedule ${attendanceCurrentSchedule}`);
            }
        }

        // Recalculate and update the rate for this row
        updateRowAttendanceRate(studentId);

    } catch (error) {
        console.error('Error saving attendance:', error);

        // Provide specific error messages based on error type
        let errorMsg = t('admin.attendance.saveError');
        if (error.message && error.message.includes('insufficient permissions')) {
            errorMsg = t('admin.attendance.permissionDenied');
        } else if (error.message && error.message.includes('not found')) {
            errorMsg = t('admin.attendance.recordNotFound');
        }

        showToast(errorMsg, 'error');
        // Revert checkbox on error
        updateCheckboxUI(checkbox, currentStatus);
    } finally {
        cell.dataset.processing = '';
    }
}

// Global variable for dropdown state
let attendanceSearchDropdownVisible = false;

// Handle attendance search dropdown — searches ALL students school-wide via
// window.students (not the currently-loaded calendar slice). Coaches see only
// students in branches they're assigned to; admins see all.
async function handleAttendanceSearchDropdown(query) {
    const dropdown = document.getElementById('attendanceSearchDropdown');
    if (!dropdown) return;

    // If empty query, hide dropdown
    if (!query || query.trim() === '') {
        dropdown.style.display = 'none';
        attendanceSearchDropdownVisible = false;
        return;
    }

    const searchLower = query.toLowerCase().trim();

    // Resolve role so the coach-lock filter applies to search results too.
    await loadAttendanceRoleInfo();
    const coachLocked = window.attendanceRoleLock &&
        window.attendanceRoleLock.isCoachLocked(attendanceRoleInfo);
    const allowedBranches = coachLocked
        ? window.attendanceRoleLock.coachAllowedBranchNames(attendanceRoleInfo, window.coaches)
        : null;

    const allStudents = Array.isArray(window.students) ? window.students : [];

    // Coach-lock filter: only students whose branch is in coach's allowed list.
    const scoped = coachLocked
        ? allStudents.filter(s => Array.isArray(allowedBranches) && allowedBranches.includes(s.branch))
        : allStudents;

    const matches = scoped.filter(s => {
        const fullName = `${s.firstName || ''} ${s.lastName || ''}`.toLowerCase();
        return fullName.includes(searchLower) || studentCodeMatches(s.studentCode, searchLower);
    });

    if (matches.length === 0) {
        dropdown.innerHTML = `<div class="attendance-search-no-results">${t('admin.attendance.noStudentsFound') || 'No students found'}</div>`;
    } else {
        const displayMatches = matches.slice(0, 10);
        const branches = Array.isArray(window.branches) ? window.branches : [];
        const coaches = Array.isArray(window.coaches) ? window.coaches : [];
        dropdown.innerHTML = displayMatches.map(s => {
            const branchName = s.branch
                || branches.find(b => b.id === s.branchId)?.name
                || '—';
            const coachName = s.coach
                || (() => {
                    const c = coaches.find(c => c.id === s.coachId);
                    return c ? `${c.firstName || ''} ${c.lastName || ''}`.trim() : '—';
                })();
            const translatedBranch = (typeof i18n !== 'undefined' && i18n.translateBranchName)
                ? i18n.translateBranchName(branchName)
                : branchName;
            return `
                <div class="attendance-search-result"
                     onmousedown="navigateToAttendanceStudent('${s.id}')">
                    <span class="attendance-search-result-name">${s.firstName || ''} ${s.lastName || ''}</span>
                    <span class="attendance-search-result-slot">${translatedBranch} · ${coachName}</span>
                </div>
            `;
        }).join('');

        if (matches.length > 10) {
            dropdown.innerHTML += `<div class="attendance-search-more">+${matches.length - 10} ${t('admin.attendance.more') || 'more'}...</div>`;
        }
    }

    // Position the dropdown using fixed positioning relative to the search input
    const searchInput = document.getElementById('attendanceStudentSearch');
    if (searchInput) {
        const rect = searchInput.getBoundingClientRect();
        dropdown.style.top = `${rect.bottom + 4}px`;
        dropdown.style.left = `${rect.left}px`;
        dropdown.style.width = `${Math.max(rect.width, 250)}px`;
    }

    dropdown.style.display = 'block';
    attendanceSearchDropdownVisible = true;
}

// Old search handler - kept for backwards compatibility
function handleAttendanceSearch(query) {
    // Now just delegates to dropdown handler
    handleAttendanceSearchDropdown(query);
}

// Navigate to a student from the global search dropdown. Auto-switches branch,
// coach, schedule, and time slot, expands the slot group, scrolls and applies
// the standard yellow pulse highlight.
async function navigateToAttendanceStudent(studentId) {
    // 1. Close dropdown + clear input
    const dropdown = document.getElementById('attendanceSearchDropdown');
    if (dropdown) {
        dropdown.style.display = 'none';
    }
    attendanceSearchDropdownVisible = false;
    const searchInput = document.getElementById('attendanceStudentSearch');
    if (searchInput) {
        searchInput.value = '';
    }

    const student = (window.students || []).find(s => String(s.id) === String(studentId));
    if (!student) return;

    // 2. Resolve role and apply coach-lock guardrails.
    await loadAttendanceRoleInfo();
    const coachLocked = window.attendanceRoleLock &&
        window.attendanceRoleLock.isCoachLocked(attendanceRoleInfo);

    // 3. Branch switch
    if (coachLocked) {
        const allowedBranches = window.attendanceRoleLock.coachAllowedBranchNames(
            attendanceRoleInfo, window.coaches
        );
        if (!Array.isArray(allowedBranches) || !allowedBranches.includes(student.branch)) {
            if (typeof showToast === 'function') {
                showToast(
                    t('admin.attendance.searchOutOfScope') || 'This student is outside your assigned branches',
                    'error'
                );
            }
            return;
        }
    }
    if (student.branch) {
        attendanceCurrentBranch = student.branch;
        const branchSelect = document.getElementById('attendanceBranchFilter');
        if (branchSelect) branchSelect.value = student.branch;
        const mobileBranchSelect = document.getElementById('mobileBranchFilter');
        if (mobileBranchSelect) mobileBranchSelect.value = student.branch;
    }

    // 4. Coach switch — locked coaches stay pinned to self.
    populateAttendanceCoachDropdown();
    if (coachLocked) {
        attendanceCurrentCoach = attendanceRoleInfo.coachId;
        const lockedCoach = window.coaches?.find(c => c.id === attendanceRoleInfo.coachId);
        attendanceCurrentCoachName = lockedCoach
            ? `${lockedCoach.firstName} ${lockedCoach.lastName}`
            : null;
    } else if (student.coachId && Array.isArray(window.coaches)) {
        const coach = window.coaches.find(c => c.id === student.coachId);
        if (coach) {
            attendanceCurrentCoach = coach.id;
            attendanceCurrentCoachName = `${coach.firstName} ${coach.lastName}`;
        } else {
            attendanceCurrentCoach = 'all';
            attendanceCurrentCoachName = null;
        }
    } else {
        attendanceCurrentCoach = 'all';
        attendanceCurrentCoachName = null;
    }
    const coachSelect = document.getElementById('attendanceCoachFilter');
    if (coachSelect) coachSelect.value = attendanceCurrentCoach;
    const mobileCoachSelect = document.getElementById('mobileCoachFilter');
    if (mobileCoachSelect) mobileCoachSelect.value = attendanceCurrentCoach;

    // 5. Reset schedule to load schedule assignments first.
    attendanceCurrentSchedule = '';
    const scheduleSelect = document.getElementById('attendanceScheduleFilter');
    if (scheduleSelect) scheduleSelect.value = '';
    const mobileScheduleSelect = document.getElementById('mobileScheduleFilter');
    if (mobileScheduleSelect) mobileScheduleSelect.value = '';
    populateAttendanceScheduleDropdown();
    populateAttendanceTimeSlots();
    saveAttendanceFilterState();
    await loadAttendanceData();

    // 6. Now look up the student's actual schedule and reload with it selected.
    const studentSchedule = attendanceStudentScheduleAssignments?.[studentId];
    if (studentSchedule) {
        attendanceCurrentSchedule = studentSchedule;
        if (scheduleSelect) scheduleSelect.value = studentSchedule;
        if (mobileScheduleSelect) mobileScheduleSelect.value = studentSchedule;
        saveAttendanceFilterState();
        await loadAttendanceData();
    }

    // 7. Expand the student's time slot group(s). Migration 061 multi-slot:
    //    expand every slot they're in for the current schedule.
    const calendarEntry = (attendanceCalendarData || []).find(s => String(s.id) === String(studentId));
    const slotsForExpand = Array.isArray(calendarEntry?.timeSlotIndexes)
        ? calendarEntry.timeSlotIndexes
        : [];
    if (slotsForExpand.length > 0) {
        for (const idx of slotsForExpand) {
            attendanceExpandedSlots[`slot-${idx}`] = true;
        }
        renderAttendanceCalendar();
    }

    // 8. Scroll to the student row and apply 2s yellow pulse.
    setTimeout(() => {
        const studentRow = document.querySelector(`tr[data-student-id="${studentId}"]`);
        if (studentRow) {
            studentRow.scrollIntoView({ behavior: 'smooth', block: 'center' });
            studentRow.classList.add('attendance-row-highlight');
            setTimeout(() => {
                studentRow.classList.remove('attendance-row-highlight');
            }, 2000);
        }
    }, 100);
}

// ========================================
// ADD STUDENT TO CALENDAR MODAL
// ========================================

let addStudentSearchDropdownVisible = false;
let addStudentBranchStudents = []; // Students for the selected branch

// Open the Add Student to Calendar modal
function openAddStudentToCalendarModal() {
    const modal = document.getElementById('addStudentToCalendarModal');
    if (!modal) return;

    // Populate branch dropdown
    populateAddStudentBranchDropdown();

    // Set current branch if one is selected in attendance view
    const branchSelect = document.getElementById('addStudentBranchSelect');
    if (attendanceCurrentBranch && branchSelect) {
        branchSelect.value = attendanceCurrentBranch;
        onAddStudentBranchChange();
    }

    // Set current schedule if one is selected in attendance view
    const scheduleSelect = document.getElementById('addStudentScheduleSelect');
    if (attendanceCurrentSchedule && scheduleSelect) {
        scheduleSelect.value = attendanceCurrentSchedule;
        onAddStudentScheduleChange();
    }

    // Clear any previous selection
    clearSelectedStudent();

    // Show modal
    modal.classList.add('active');

    // Re-initialize Lucide icons
    if (typeof lucide !== 'undefined') {
        lucide.createIcons();
    }
}

// Close the Add Student to Calendar modal
function closeAddStudentToCalendarModal() {
    const modal = document.getElementById('addStudentToCalendarModal');
    if (modal) {
        modal.classList.remove('active');
    }
    // Close dropdown if open
    const dropdown = document.getElementById('addStudentSearchDropdown');
    if (dropdown) {
        dropdown.style.display = 'none';
    }
    addStudentSearchDropdownVisible = false;
}

// Populate branch dropdown in modal
function populateAddStudentBranchDropdown() {
    const select = document.getElementById('addStudentBranchSelect');
    if (!select || !window.branches) return;

    // Get unique branch names
    const branchNames = [...new Set(window.branches.map(b => b.name))].sort();

    select.innerHTML = `
        <option value="">${t('admin.attendance.selectBranch') || 'Select Branch'}</option>
        ${branchNames.map(name => `
            <option value="${name}">${i18n.translateBranchName(name)}</option>
        `).join('')}
    `;
}

// Handle branch change in Add Student modal
function onAddStudentBranchChange() {
    const branchSelect = document.getElementById('addStudentBranchSelect');
    const selectedBranch = branchSelect?.value;

    // Clear student selection when branch changes
    clearSelectedStudent();
    document.getElementById('addStudentSearchInput').value = '';

    // Filter students by selected branch (only active students)
    if (selectedBranch && window.students) {
        addStudentBranchStudents = window.students
            .filter(s => s.branch === selectedBranch && s.status === 'active')
            .sort((a, b) => `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`));
    } else {
        addStudentBranchStudents = [];
    }

    // Update time slots based on branch and schedule
    onAddStudentScheduleChange();
}

// Handle schedule change in Add Student modal
function onAddStudentScheduleChange() {
    const branchSelect = document.getElementById('addStudentBranchSelect');
    const scheduleSelect = document.getElementById('addStudentScheduleSelect');
    const timeSlotSelect = document.getElementById('addStudentTimeSlotSelect');

    const selectedBranch = branchSelect?.value;
    const selectedSchedule = scheduleSelect?.value;

    if (!timeSlotSelect) return;

    // Get coach name from selected student, or fall back to the currently active coach in the attendance view
    let coachName = attendanceCurrentCoachName || null;
    const studentId = document.getElementById('addStudentSelectedId')?.value;
    if (studentId) {
        const student = window.students?.find(s => s.id === studentId);
        if (student && student.coachId) {
            const coach = window.coaches?.find(c => c.id === student.coachId);
            if (coach) coachName = `${coach.firstName} ${coach.lastName}`;
        }
    }

    // Get time slots for the selected branch and schedule
    const timeSlots = getTimeSlotsForBranch(selectedBranch, selectedSchedule, coachName);

    timeSlotSelect.innerHTML = `
        <option value="">${t('admin.attendance.selectTimeSlot') || 'Select Time Slot'}</option>
        ${timeSlots.map((slot, index) => {
            const label = (typeof window.getTimeSlotLabel === 'function')
                ? window.getTimeSlotLabel(selectedBranch, selectedSchedule, coachName, slot)
                : null;
            const display = label ? `${slot} · ${label}` : slot;
            return `<option value="${index}">${display}</option>`;
        }).join('')}
    `;
}

// Handle student search in Add Student modal
function handleAddStudentSearch(query) {
    const dropdown = document.getElementById('addStudentSearchDropdown');
    if (!dropdown) return;

    // If empty query, hide dropdown
    if (!query || query.trim() === '') {
        dropdown.style.display = 'none';
        addStudentSearchDropdownVisible = false;
        return;
    }

    const searchLower = query.toLowerCase().trim();

    // Check if branch is selected
    const branchSelect = document.getElementById('addStudentBranchSelect');
    if (!branchSelect?.value) {
        dropdown.innerHTML = `<div class="add-student-search-no-results">${t('admin.attendance.selectBranchFirst') || 'Please select a branch first'}</div>`;
        dropdown.style.display = 'block';
        addStudentSearchDropdownVisible = true;
        return;
    }

    // Filter students by search query
    const matches = addStudentBranchStudents.filter(student => {
        const fullName = `${student.firstName || ''} ${student.lastName || ''}`.toLowerCase();
        return fullName.includes(searchLower) || studentCodeMatches(student.studentCode, searchLower);
    });

    // Render dropdown
    if (matches.length === 0) {
        dropdown.innerHTML = `<div class="add-student-search-no-results">${t('admin.attendance.noStudentsFound') || 'No students found'}</div>`;
    } else {
        // Limit to first 10 matches for performance
        const displayMatches = matches.slice(0, 10);
        dropdown.innerHTML = displayMatches.map(student => `
            <div class="add-student-search-result" onclick="selectStudentForCalendar('${student.id}', '${student.firstName}', '${student.lastName}')">
                <span class="add-student-search-result-name">${student.firstName} ${student.lastName}</span>
            </div>
        `).join('');

        if (matches.length > 10) {
            dropdown.innerHTML += `<div class="add-student-search-more">+${matches.length - 10} ${t('admin.attendance.more') || 'more'}...</div>`;
        }
    }

    // Position dropdown
    const searchInput = document.getElementById('addStudentSearchInput');
    if (searchInput) {
        const rect = searchInput.getBoundingClientRect();
        dropdown.style.top = `${rect.bottom + 4}px`;
        dropdown.style.left = `${rect.left}px`;
        dropdown.style.width = `${rect.width}px`;
    }

    dropdown.style.display = 'block';
    addStudentSearchDropdownVisible = true;
}

// Select a student from the dropdown
function selectStudentForCalendar(studentId, firstName, lastName) {
    // Set hidden input
    document.getElementById('addStudentSelectedId').value = studentId;

    // Show selected display
    const selectedDisplay = document.getElementById('addStudentSelectedDisplay');
    const selectedName = document.getElementById('addStudentSelectedName');
    const searchInput = document.getElementById('addStudentSearchInput');

    if (selectedDisplay && selectedName) {
        selectedName.textContent = `${firstName} ${lastName}`;
        selectedDisplay.style.display = 'flex';
    }

    // Hide search input
    if (searchInput) {
        searchInput.style.display = 'none';
        searchInput.value = '';
    }

    // Close dropdown
    const dropdown = document.getElementById('addStudentSearchDropdown');
    if (dropdown) {
        dropdown.style.display = 'none';
    }
    addStudentSearchDropdownVisible = false;

    // Re-initialize Lucide icons for the clear button
    if (typeof lucide !== 'undefined') {
        lucide.createIcons();
    }
}

// Clear the selected student
function clearSelectedStudent() {
    document.getElementById('addStudentSelectedId').value = '';

    const selectedDisplay = document.getElementById('addStudentSelectedDisplay');
    const searchInput = document.getElementById('addStudentSearchInput');

    if (selectedDisplay) {
        selectedDisplay.style.display = 'none';
    }
    if (searchInput) {
        searchInput.style.display = 'block';
        searchInput.value = '';
    }
}

// Submit the Add Student form
async function submitAddStudentToCalendar() {
    const branchSelect = document.getElementById('addStudentBranchSelect');
    const studentId = document.getElementById('addStudentSelectedId').value;
    const scheduleSelect = document.getElementById('addStudentScheduleSelect');
    const timeSlotSelect = document.getElementById('addStudentTimeSlotSelect');

    const selectedBranch = branchSelect?.value;
    const selectedSchedule = scheduleSelect?.value;
    const selectedTimeSlotIndex = timeSlotSelect?.value;

    // Validation
    if (!selectedBranch) {
        showToast(t('admin.attendance.selectBranchError') || 'Please select a branch', 'error');
        return;
    }
    if (!studentId) {
        showToast(t('admin.attendance.selectStudentError') || 'Please select a student', 'error');
        return;
    }
    if (!selectedSchedule) {
        showToast(t('admin.attendance.selectScheduleError') || 'Please select a schedule', 'error');
        return;
    }
    if (selectedTimeSlotIndex === '' || selectedTimeSlotIndex === null) {
        showToast(t('admin.attendance.selectTimeSlotError') || 'Please select a time slot', 'error');
        return;
    }

    try {
        // Find branch ID
        const branchObj = window.branches.find(b => b.name === selectedBranch);
        if (!branchObj) {
            showToast(t('admin.attendance.branchNotFound') || 'Branch not found', 'error');
            return;
        }

        // Check slot capacity before adding.
        // Migration 061 multi-slot: a student can be in several slots per
        // schedule, so `assignments[selectedSchedule]` is treated as an
        // array (or Set) of slot indices; fall back to the legacy scalar
        // shape for compatibility while the in-memory window.students
        // representation catches up. Exclude the current student so adding
        // them to a NEW slot doesn't trip the cap; adding them again to
        // their existing slot is also a no-op.
        const timeSlotIndex = parseInt(selectedTimeSlotIndex);
        const studentsInSlot = (window.students || []).filter(s => {
            const assignments = s.timeSlotAssignments || {};
            const slotsForSchedule = assignments[selectedSchedule];
            const inThisSlot = Array.isArray(slotsForSchedule)
                ? slotsForSchedule.includes(timeSlotIndex)
                : slotsForSchedule instanceof Set
                    ? slotsForSchedule.has(timeSlotIndex)
                    : slotsForSchedule === timeSlotIndex;
            return s.branchId === branchObj.id &&
                   s.status === 'active' &&
                   inThisSlot &&
                   s.id !== studentId;
        });

        // Get coach name for the selected student — used for the capacity
        // check below and for logical_slot_id resolution on save.
        const student = window.students?.find(s => s.id === studentId);
        let coachName = null;
        if (student && student.coachId) {
            const coach = window.coaches?.find(c => c.id === student.coachId);
            coachName = coach ? `${coach.firstName} ${coach.lastName}` : null;
        }

        const selectedBranchName = (selectedBranch || '').toLowerCase();
        const selectedBranchIsDebut = selectedBranchName.includes('debut') || selectedBranchName.includes('дебют');
        const selectedBranchMaxCapacity = isVasilyCoach(coachName)
            ? VASILY_MAX_TIME_SLOT_CAPACITY
            : (selectedBranchIsDebut ? DEBUT_MAX_TIME_SLOT_CAPACITY : MAX_TIME_SLOT_CAPACITY);

        if (studentsInSlot.length >= selectedBranchMaxCapacity) {
            const timeSlots = getTimeSlotsForBranch(selectedBranch, selectedSchedule, coachName);
            const slotTime = timeSlots[timeSlotIndex];
            const slotLabel = slotTime && typeof window.getTimeSlotLabel === 'function'
                ? window.getTimeSlotLabel(selectedBranch, selectedSchedule, coachName, slotTime)
                : null;
            const slotName = slotTime
                ? (slotLabel ? `${slotTime} · ${slotLabel}` : slotTime)
                : `Slot ${timeSlotIndex + 1}`;
            showToast(
                `Time slot ${slotName} is full (${selectedBranchMaxCapacity} students max). Please select a different time slot.`,
                'error'
            );
            return;
        }

        // Save the first-time assignment via the manual-move RPC (migration 081,
        // p_from_* NULL = a brand-new assignment, not a move). Direct assignment
        // upserts are forbidden by the no-auto-move guard; this explicit,
        // single-student user action is the sanctioned path. Migration 076/077:
        // carry the target slot's stable logical_slot_id + real physical index.
        let addedSlot = null;
        if (window.supabaseClient?.rpc) {
            const targetSlotIndex = parseInt(selectedTimeSlotIndex);
            const targetLogicalId = getLogicalSlotIdForPosition(
                selectedBranch, selectedSchedule, coachName, targetSlotIndex);
            const targetPhysicalIndex = getSlotIndexForPosition(
                selectedBranch, selectedSchedule, coachName, targetSlotIndex);
            const { error: addError } = await window.supabaseClient.rpc('move_student_slot_manual', {
                p_student_id: studentId,
                p_branch_id: branchObj.id,
                p_day_group: selectedSchedule,
                p_to_slot_index: targetPhysicalIndex !== null ? targetPhysicalIndex : targetSlotIndex,
                p_to_logical_slot_id: targetLogicalId,
                p_from_slot_index: null,
                p_from_logical_slot_id: null,
                p_coach_id: student?.coachId || null
            });
            if (addError) {
                console.error('Failed to add student to calendar:', addError);
                showToast(t('admin.attendance.addStudentFailed') || 'Could not add the student to the calendar. The change was not saved.', 'error');
                return;
            }
            // Migration 086: an explicit add clears any hard exclusion for that
            // slot so the read-path filter stops shadowing them. Fail-open.
            await window.supabaseData?.deactivateStudentSlotExclusion?.(
                studentId, branchObj.id, selectedSchedule,
                targetPhysicalIndex !== null ? targetPhysicalIndex : targetSlotIndex,
                targetLogicalId);
            addedSlot = {
                index: targetPhysicalIndex !== null ? targetPhysicalIndex : targetSlotIndex,
                logical: targetLogicalId
            };
        }

        // Close modal
        closeAddStudentToCalendarModal();

        // Update the current attendance view if the branch/schedule matches
        if (selectedBranch === attendanceCurrentBranch &&
            (selectedSchedule === attendanceCurrentSchedule || attendanceCurrentSchedule === 'all')) {
            // Reload attendance data to reflect the new assignment
            await loadAttendanceData();
        } else {
            // Switch to the branch and schedule where the student was added
            attendanceCurrentBranch = selectedBranch;
            attendanceCurrentSchedule = selectedSchedule;

            // Update the filter dropdowns
            const branchFilter = document.getElementById('attendanceBranchFilter');
            const scheduleFilter = document.getElementById('attendanceScheduleFilter');
            if (branchFilter) branchFilter.value = selectedBranch;
            if (scheduleFilter) scheduleFilter.value = selectedSchedule;

            // Reload attendance data
            await loadAttendanceData();
        }

        // Show success message
        const studentName = student ? `${student.firstName} ${student.lastName}` : 'Student';
        showToast(t('admin.attendance.studentAddedSuccess', { name: studentName }) || `${studentName} added to calendar`, 'success');

        // PRD_ATTENDANCE_TRANSFER.md P3: catch a delete + re-add this month.
        if (addedSlot) {
            await offerPendingMarkTransfer(studentId, studentName, branchObj.id, selectedSchedule, addedSlot);
        }

    } catch (error) {
        console.error('Error adding student to calendar:', error);
        showToast(t('admin.attendance.addStudentError') || 'Error adding student', 'error');
    }
}

// Close dropdown when clicking outside (for Add Student modal)
document.addEventListener('click', function(event) {
    if (!addStudentSearchDropdownVisible) return;

    const dropdown = document.getElementById('addStudentSearchDropdown');
    const searchInput = document.getElementById('addStudentSearchInput');

    if (dropdown && searchInput &&
        !dropdown.contains(event.target) &&
        !searchInput.contains(event.target)) {
        dropdown.style.display = 'none';
        addStudentSearchDropdownVisible = false;
    }
});

// Toggle student action menu (shows delete option in drag handle dropdown)
function toggleStudentMenu(event, studentId, studentName, slotIndex) {
    event.stopPropagation();
    // Migration 061: a student can appear in multiple slots, so each row
    // has its own menu element keyed by (studentId, slotIndex).
    const menuId = `student-menu-${studentId}-slot-${slotIndex}`;
    const menu = document.getElementById(menuId);
    if (!menu) return;

    // Close all other open menus first and return them to their original parents
    document.querySelectorAll('.student-action-menu').forEach(m => {
        if (m.id !== menuId) {
            m.style.display = 'none';
        }
    });

    // Toggle current menu
    if (menu.style.display === 'none' || menu.style.display === '') {
        // Move menu to body to escape overflow:hidden clipping from parent cells
        if (menu.parentElement !== document.body) {
            document.body.appendChild(menu);
        }

        // Position the menu near the click using fixed positioning
        const rect = event.currentTarget.getBoundingClientRect();
        menu.style.display = 'block';
        menu.style.position = 'fixed';
        menu.style.left = `${rect.left}px`;
        menu.style.top = `${rect.bottom + 4}px`;
        menu.style.zIndex = '99999';

        // Ensure menu doesn't go off-screen
        const menuRect = menu.getBoundingClientRect();
        if (menuRect.right > window.innerWidth) {
            menu.style.left = `${window.innerWidth - menuRect.width - 10}px`;
        }
        if (menuRect.bottom > window.innerHeight) {
            menu.style.top = `${rect.top - menuRect.height - 4}px`;
        }
    } else {
        menu.style.display = 'none';
    }
}

// Close student action menu (slot-scoped per migration 061 multi-slot).
function closeStudentMenu(studentId, slotIndex) {
    const menu = document.getElementById(`student-menu-${studentId}-slot-${slotIndex}`);
    if (menu) {
        menu.style.display = 'none';
    }
}

// Close all student menus when clicking outside
document.addEventListener('click', (event) => {
    if (!event.target.closest('.drag-handle-container')) {
        document.querySelectorAll('.student-action-menu').forEach(menu => {
            menu.style.display = 'none';
        });
    }
});

// Hide a student from ONE specific time slot in the attendance calendar
// from the displayed month onward (migration 061 multi-slot: removes from
// THAT group only, not from every group the student is in). Past months
// keep their schedule and attendance.
// NEVER .delete() attendance rows or .update({time_slot_index: -1}) directly
// from this path — both retroactively rewrite history. Use the
// hide_student_versioned RPC from migration 051 (refined per-slot in 061).
// See COACH_MULTI_GROUP_PRD.md and PRD_STUDENT_ASSIGNMENTS_VERSIONING.md.
async function deleteStudentFromCalendar(studentId, studentName, slotIndex) {
    const lang = (typeof getLanguage === 'function') ? getLanguage() : 'en';
    const monthNames = lang === 'ru'
        ? ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь']
        : lang === 'kk'
        ? ['Қаңтар', 'Ақпан', 'Наурыз', 'Сәуір', 'Мамыр', 'Маусым', 'Шілде', 'Тамыз', 'Қыркүйек', 'Қазан', 'Қараша', 'Желтоқсан']
        : ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const monthLabel = `${monthNames[attendanceCurrentMonth]} ${attendanceCurrentYear}`;

    const message = t('admin.attendance.confirmHideStudent', { name: studentName, month: monthLabel }) ||
                    `Hide "${studentName}" from ${monthLabel} onward? Previous months will keep their schedule.`;

    showDeleteConfirmation(message, async () => {
        try {
            const studentIndex = attendanceCalendarData.findIndex(s => s.id === studentId);
            if (studentIndex === -1) {
                console.error('Student not found in calendar data:', studentId);
                showError(t('admin.attendance.studentNotFound') || 'Student not found');
                return;
            }

            if (!attendanceCurrentBranch || !attendanceCurrentSchedule) {
                showError(t('admin.attendance.deleteError') || 'Failed to hide student');
                return;
            }

            if (typeof slotIndex !== 'number' || slotIndex < 0) {
                console.error('deleteStudentFromCalendar called without a valid slotIndex:', slotIndex);
                showError(t('admin.attendance.deleteError') || 'Failed to hide student');
                return;
            }

            const branchObj = window.branches?.find(b => b.name === attendanceCurrentBranch);
            if (!branchObj?.id) {
                showError(t('admin.attendance.deleteError') || 'Failed to hide student');
                return;
            }

            const displayedMonthStart = `${attendanceCurrentYear}-${String(attendanceCurrentMonth + 1).padStart(2, '0')}-01`;

            // Migration 076/077 + RALPH_TASK_tombstone-delete-anywhere.md:
            // hide every assignment chain that actually contributes this student
            // to the displayed slot, using each chain's OWN logical id + stored
            // physical index. This reaches rows on tombstoned logical slots —
            // whose chain the displayed-position resolution below can no longer
            // find (getLogicalSlotIdForPosition returns the LIVE slot's id, not
            // the orphan's), which is what made those students undeletable.
            const recordedChains = _assignmentChainsBySlot[`${studentId}:${slotIndex}`];
            if (Array.isArray(recordedChains) && recordedChains.length > 0) {
                for (const chain of recordedChains) {
                    const { error } = await window.supabaseClient.rpc('hide_student_versioned', {
                        p_student_id: studentId,
                        p_branch_id: branchObj.id,
                        p_schedule_type: attendanceCurrentSchedule,
                        p_time_slot_index: chain.physicalIndex !== null ? chain.physicalIndex : slotIndex,
                        p_effective_from: displayedMonthStart,
                        p_logical_slot_id: chain.logicalSlotId
                    });
                    if (error) {
                        console.error('Error hiding student via RPC:', error);
                        showError(t('admin.attendance.deleteError') || 'Failed to hide student');
                        return;
                    }
                    // Migration 086: also record a HARD exclusion for this
                    // chain so the student can never resurrect via a stale row
                    // the shadow logic missed. Fail-open (no-op pre-migration).
                    // Migration 113: dated like the hide, so earlier months
                    // keep the student and their marks.
                    await window.supabaseData?.addStudentSlotExclusion?.(
                        studentId, branchObj.id, attendanceCurrentSchedule,
                        chain.physicalIndex !== null ? chain.physicalIndex : slotIndex,
                        chain.logicalSlotId, displayedMonthStart);
                }
            } else {
                // Safety fallback: no recorded chain for this displayed slot
                // (e.g. an all-coaches / legacy path that never ran the build).
                // Resolve the logical id + physical index from the displayed
                // position, exactly as before.
                const hideLogicalId = getLogicalSlotIdForPosition(
                    attendanceCurrentBranch, attendanceCurrentSchedule, attendanceCurrentCoachName, slotIndex);
                const hidePhysicalIndex = getSlotIndexForPosition(
                    attendanceCurrentBranch, attendanceCurrentSchedule, attendanceCurrentCoachName, slotIndex);

                const { error } = await window.supabaseClient.rpc('hide_student_versioned', {
                    p_student_id: studentId,
                    p_branch_id: branchObj.id,
                    p_schedule_type: attendanceCurrentSchedule,
                    p_time_slot_index: hidePhysicalIndex !== null ? hidePhysicalIndex : slotIndex,
                    p_effective_from: displayedMonthStart,
                    p_logical_slot_id: hideLogicalId
                });
                if (error) {
                    console.error('Error hiding student via RPC:', error);
                    showError(t('admin.attendance.deleteError') || 'Failed to hide student');
                    return;
                }
                // Migration 086: hard exclusion for the resolved slot too.
                await window.supabaseData?.addStudentSlotExclusion?.(
                    studentId, branchObj.id, attendanceCurrentSchedule,
                    hidePhysicalIndex !== null ? hidePhysicalIndex : slotIndex,
                    hideLogicalId, displayedMonthStart);
            }

            // Remove only this slot from the student's local timeSlotIndexes.
            // If the student is no longer in any slot for this schedule, drop
            // them from attendanceCalendarData so the row vanishes entirely.
            const student = attendanceCalendarData[studentIndex];
            if (student && Array.isArray(student.timeSlotIndexes)) {
                student.timeSlotIndexes = student.timeSlotIndexes.filter(i => i !== slotIndex);
                if (student.timeSlotIndexes.length === 0) {
                    attendanceCalendarData.splice(studentIndex, 1);
                    if (attendanceStudentScheduleAssignments[studentId]) {
                        delete attendanceStudentScheduleAssignments[studentId];
                    }
                }
            } else {
                attendanceCalendarData.splice(studentIndex, 1);
            }

            renderAttendanceCalendar();

            showSuccess(t('admin.attendance.studentHidden', { name: studentName, month: monthLabel }) ||
                       `"${studentName}" hidden from ${monthLabel} onward`);

        } catch (error) {
            console.error('Error hiding student from calendar:', error);
            showError(t('admin.attendance.deleteError') || 'Failed to hide student from calendar');
        }
    });
}

// ========================================
// TRANSFER STUDENT (PRD_ATTENDANCE_TRANSFER.md + PRD_ATTENDANCE_TRANSFER_V2.md)
// ========================================
// Moves a student to another branch / coach / day-group / slot and carries the
// month's marks over via transfer_student_v2 (migration 112). The SQL function
// owns the mapping; the modal only renders its dry-run result. Selects cascade
// Branch → Coach → Days → Time slot, each defaulting to the student's current
// placement.

let _transferCtx = null;
let _transferPreviewSeq = 0;

// Schedule types the Add-Student modal offers for a branch + coach (same
// sources as the addStudentScheduleSelect branch of
// populateAttendanceScheduleDropdown).
function getAddStudentScheduleTypes(branchName, coachId, coachName) {
    if (isHalykBranch(branchName)) return getHalykScheduleTypesForCoach(coachId, coachName);
    const n = (branchName || '').toLowerCase();
    if (n.includes('debut')) {
        return getDebutScheduleTypesForCoach(coachId, coachName) || ['mon_wed', 'tue_thu', 'sat_sun'];
    }
    if (n.includes('ниш') || n.includes('nish')) return ['mon_wed', 'wed_fri', 'tue_thu', 'sat_sun'];
    return ['mon_wed', 'tue_thu', 'sat_sun'];
}

// Branches the user may manage: the attendance branch filter's scope (online
// branches excluded, locked coaches limited to their coach_branches).
function getTransferBranches() {
    const allowed = window.attendanceRoleLock
        ? window.attendanceRoleLock.coachAllowedBranchNames(attendanceRoleInfo, window.coaches)
        : null;
    return (window.branches || []).filter(b =>
        !b.is_online && (!Array.isArray(allowed) || allowed.includes(b.name)));
}

function _transferSelectedBranch() {
    const branchId = document.getElementById('transferBranchSelect')?.value;
    return (window.branches || []).find(b => b.id === branchId) || null;
}

function _transferSelectedCoach() {
    const coachId = document.getElementById('transferCoachSelect')?.value;
    return (window.coaches || []).find(c => c.id === coachId) || null;
}

function _transferCoachName(coach) {
    return coach ? `${coach.firstName} ${coach.lastName}` : null;
}

function _transferMonthStart(year, monthIndex) {
    return `${year}-${String(monthIndex + 1).padStart(2, '0')}-01`;
}

// From the attendance row menu: source = the displayed branch / schedule / slot.
// From the profile hook (prefill): source = the old placement's marks only —
// { fromBranchId, fromSchedule, monthStart, branchId, coachId } where
// branchId / coachId are the student's new placement already saved.
function openTransferStudentModal(studentId, studentName, slotIndex, prefill = null) {
    const modal = document.getElementById('transferStudentModal');
    const fromBranchObj = prefill
        ? window.branches?.find(b => b.id === prefill.fromBranchId)
        : window.branches?.find(b => b.name === attendanceCurrentBranch);
    const fromSchedule = prefill ? prefill.fromSchedule : attendanceCurrentSchedule;
    if (!modal || !fromBranchObj?.id || !fromSchedule ||
        (!prefill && (typeof slotIndex !== 'number' || slotIndex < 0))) {
        showToast(t('admin.attendance.transfer.error'), 'error');
        return;
    }

    // Source chains: same resolution as deleteStudentFromCalendar — every chain
    // that contributes the student to this displayed slot, else the displayed
    // position's chain. Marks-only transfers hide nothing.
    let fromChains = [];
    if (!prefill) {
        const recordedChains = _assignmentChainsBySlot[`${studentId}:${slotIndex}`];
        if (Array.isArray(recordedChains) && recordedChains.length > 0) {
            fromChains = recordedChains.map(chain => ({
                index: chain.physicalIndex !== null ? chain.physicalIndex : slotIndex,
                logical: chain.logicalSlotId
            }));
        } else {
            const physicalIndex = getSlotIndexForPosition(
                attendanceCurrentBranch, attendanceCurrentSchedule, attendanceCurrentCoachName, slotIndex);
            fromChains = [{
                index: physicalIndex !== null ? physicalIndex : slotIndex,
                logical: getLogicalSlotIdForPosition(
                    attendanceCurrentBranch, attendanceCurrentSchedule, attendanceCurrentCoachName, slotIndex)
            }];
        }
    }

    const student = window.students?.find(s => s.id === studentId);
    _transferCtx = {
        studentId,
        studentName,
        fromBranchObj,
        fromSchedule,
        fromChains,
        fromSlotIndex: prefill ? null : slotIndex,
        // The student's current placement — the defaults and the no-op check.
        currentBranchId: prefill ? prefill.branchId : (student?.branchId || fromBranchObj.id),
        currentCoachId: prefill ? prefill.coachId : (student?.coachId || null),
        marksOnly: !!prefill,
        monthStart: prefill ? prefill.monthStart : _transferMonthStart(attendanceCurrentYear, attendanceCurrentMonth)
    };

    document.getElementById('transferStudentName').textContent = studentName;
    const marksOnlyNote = document.getElementById('transferMarksOnlyNote');
    if (marksOnlyNote) marksOnlyNote.style.display = prefill ? '' : 'none';

    const branches = getTransferBranches();
    const branchSelect = document.getElementById('transferBranchSelect');
    branchSelect.innerHTML = branches
        .map(b => `<option value="${b.id}">${escapeHtml(i18n.translateBranchName(b.name))}</option>`)
        .join('');
    const defaultBranchId = [_transferCtx.currentBranchId, fromBranchObj.id]
        .find(id => branches.some(b => b.id === id));
    if (defaultBranchId) branchSelect.value = defaultBranchId;

    document.getElementById('transferCoachSelect').innerHTML = '';
    document.getElementById('transferScheduleSelect').innerHTML = '';
    onTransferBranchChange();

    modal.classList.add('active');
    if (typeof lucide !== 'undefined') lucide.createIcons();
}

function closeTransferStudentModal() {
    document.getElementById('transferStudentModal')?.classList.remove('active');
    _transferCtx = null;
    _transferPreviewSeq++;
}

// Branch drives the coach list (coaches of that branch, as in the add flow).
function onTransferBranchChange() {
    if (!_transferCtx) return;
    const branch = _transferSelectedBranch();
    const coachSelect = document.getElementById('transferCoachSelect');
    const previous = coachSelect.value;
    const coaches = (window.coaches || []).filter(c =>
        branch && c.branchIds && c.branchIds.includes(branch.id));
    coachSelect.innerHTML = coaches
        .map(c => `<option value="${c.id}">${escapeHtml(`${c.firstName} ${c.lastName}`)}</option>`)
        .join('');
    const defaultCoachId = [previous, _transferCtx.currentCoachId, attendanceCurrentCoach]
        .find(id => coaches.some(c => c.id === id));
    if (defaultCoachId) coachSelect.value = defaultCoachId;
    onTransferCoachChange();
}

// Coach drives which schedules exist (Halyk / Debut are coach-aware).
function onTransferCoachChange() {
    if (!_transferCtx) return;
    const branch = _transferSelectedBranch();
    const coach = _transferSelectedCoach();
    const scheduleSelect = document.getElementById('transferScheduleSelect');
    const previous = scheduleSelect.value;
    const weekdays = window.attendanceTransfer?.TRANSFER_SCHEDULE_WEEKDAYS || {};
    const types = branch
        ? getAddStudentScheduleTypes(branch.name, coach?.id, _transferCoachName(coach)).filter(ty => weekdays[ty])
        : [];

    scheduleSelect.innerHTML = types.length
        ? scheduleOptionsHtml(types)
        : `<option value="">${t('admin.attendance.transfer.noSchedules')}</option>`;
    const defaultSchedule = [previous, _transferCtx.fromSchedule].find(ty => types.includes(ty));
    if (defaultSchedule) scheduleSelect.value = defaultSchedule;
    onTransferScheduleChange();
}

// Days drive the slot list; the student's own slot is preselected when the
// placement is unchanged.
function onTransferScheduleChange() {
    if (!_transferCtx) return;
    const branchName = _transferSelectedBranch()?.name;
    const schedule = document.getElementById('transferScheduleSelect').value;
    const coachName = _transferCoachName(_transferSelectedCoach());
    const timeSlots = branchName && schedule ? getTimeSlotsForBranch(branchName, schedule, coachName) : [];

    const slotSelect = document.getElementById('transferTimeSlotSelect');
    slotSelect.innerHTML = `
        <option value="">${t('admin.attendance.selectTimeSlot') || 'Select Time Slot'}</option>
        ${timeSlots.map((slot, index) => {
            const label = (typeof window.getTimeSlotLabel === 'function')
                ? window.getTimeSlotLabel(branchName, schedule, coachName, slot)
                : null;
            return `<option value="${index}">${label ? `${slot} · ${label}` : slot}</option>`;
        }).join('')}
    `;
    const current = _transferCtx.fromSlotIndex;
    if (_transferSamePlacement() && current !== null && current < timeSlots.length) {
        slotSelect.value = String(current);
    }
    refreshTransferPreview();
}

// Selected branch + coach + days equal the source placement.
function _transferSamePlacement() {
    const ctx = _transferCtx;
    return _transferSelectedBranch()?.id === ctx.fromBranchObj.id &&
        (_transferSelectedCoach()?.id || null) === ctx.currentCoachId &&
        document.getElementById('transferScheduleSelect').value === ctx.fromSchedule;
}

// Nothing would change (transfer_student_v2 rejects it): same branch + days for
// a marks-only move, else also the same coach and slot.
function isTransferNoop() {
    const ctx = _transferCtx;
    if (!ctx) return false;
    const schedule = document.getElementById('transferScheduleSelect').value;
    if (ctx.marksOnly) {
        return _transferSelectedBranch()?.id === ctx.fromBranchObj.id && schedule === ctx.fromSchedule;
    }
    return _transferSamePlacement() &&
        document.getElementById('transferTimeSlotSelect').value === String(ctx.fromSlotIndex);
}

// RPC params for the current modal selection. The slot is optional for a dry
// run (the mapping only depends on branches, schedules and month).
function buildTransferRpcParams(dryRun) {
    const ctx = _transferCtx;
    const branch = _transferSelectedBranch();
    const schedule = document.getElementById('transferScheduleSelect').value;
    const coach = _transferSelectedCoach();
    const coachName = _transferCoachName(coach);
    const position = parseInt(document.getElementById('transferTimeSlotSelect').value);
    const hasSlot = !Number.isNaN(position);
    const physicalIndex = hasSlot ? getSlotIndexForPosition(branch.name, schedule, coachName, position) : null;
    return {
        p_student_id: ctx.studentId,
        p_from_branch_id: ctx.fromBranchObj.id,
        p_from_schedule: ctx.fromSchedule,
        p_from_chains: ctx.fromChains,
        p_to_branch_id: branch.id,
        p_to_coach_id: coach?.id || null,
        p_to_schedule: schedule,
        p_to_slot_index: hasSlot ? (physicalIndex !== null ? physicalIndex : position) : null,
        p_to_logical_slot_id: hasSlot ? getLogicalSlotIdForPosition(branch.name, schedule, coachName, position) : null,
        p_month: ctx.monthStart,
        p_dry_run: dryRun,
        p_marks_only: ctx.marksOnly
    };
}

async function refreshTransferPreview() {
    const preview = document.getElementById('transferPreview');
    const confirmBtn = document.getElementById('transferConfirmBtn');
    const schedule = document.getElementById('transferScheduleSelect').value;
    const seq = ++_transferPreviewSeq;
    const noop = isTransferNoop();
    if (confirmBtn) confirmBtn.disabled = noop;
    if (!_transferCtx || !schedule || !_transferSelectedBranch() || !window.supabaseClient?.rpc) {
        preview.innerHTML = '';
        return;
    }
    if (noop) {
        preview.textContent = t('admin.attendance.transfer.nothingToChange');
        return;
    }
    preview.textContent = t('admin.attendance.transfer.loading');
    const { data, error } = await window.supabaseClient.rpc('transfer_student_v2', buildTransferRpcParams(true));
    if (seq !== _transferPreviewSeq) return; // a newer selection superseded this one
    if (error) {
        console.error('Transfer preview failed:', error);
        preview.textContent = t('admin.attendance.transfer.error');
        return;
    }
    preview.innerHTML = renderTransferPreview(data, _transferCtx.fromSchedule);
}

const TRANSFER_STATUS_ICONS = {
    present: { icon: '✓', color: '#16a34a', key: 'admin.attendance.present' },
    excused: { icon: '✓', color: '#2563eb', key: 'admin.attendance.excused' },
    absent: { icon: '✗', color: '#dc2626', key: 'admin.attendance.absent' },
    no_homework: { icon: '✓', color: '#d97706', key: 'admin.attendance.noHomework' }
};

// "Mon 7" for an ISO date, in the active language.
function formatTransferDay(isoDate) {
    const [y, m, d] = String(isoDate).split('-').map(Number);
    const names = t('admin.attendance.transfer.weekdaysShort');
    const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    return `${Array.isArray(names) ? names[weekday] : ''} ${d}`.trim();
}

// "Debut · Azamat → Gagarin Park · Vasily, Пн-Ср → Вт-Чт" from the from/to of a
// transfer_student_v2 result (coach by first name, as coaches call each other).
function formatTransferHeader(result) {
    const from = result?.from;
    const to = result?.to;
    if (!from || !to) return '';
    const side = (p) => {
        const coach = (window.coaches || []).find(c => c.id === p.coach_id);
        const coachName = coach ? coach.firstName : (p.coach_name || '').split(' ')[0];
        return [i18n.translateBranchName(p.branch_name || ''), coachName].filter(Boolean).join(' · ');
    };
    return `${side(from)} → ${side(to)}, ` +
        `${t(scheduleTypeI18nKey(from.schedule))} → ${t(scheduleTypeI18nKey(to.schedule))}`;
}

// Preview HTML from a transfer_student_v2 dry-run result.
function renderTransferPreview(result, fromSchedule) {
    const moved = result?.moved || [];
    const overflow = result?.overflow || [];
    const header = formatTransferHeader(result);
    let html = header ? `<div style="font-weight: 600; margin-bottom: 0.5rem;">${escapeHtml(header)}</div>` : '';
    if (moved.length === 0 && overflow.length === 0) {
        return html + `<div style="color: #64748b;">${t('admin.attendance.transfer.noMarks')}</div>`;
    }
    const statusIcon = (status) => {
        const s = TRANSFER_STATUS_ICONS[status];
        return s ? `<span title="${t(s.key)}" style="color: ${s.color}; font-weight: 700;">${s.icon}</span>` : '';
    };
    html += `<div style="font-weight: 600; margin-bottom: 0.25rem;">${t('admin.attendance.transfer.marksToMove', { count: moved.length })}</div>`;
    html += moved.map(m =>
        `<div>${statusIcon(m.status)} ${formatTransferDay(m.from_date)} → ${formatTransferDay(m.to_date)}</div>`
    ).join('');
    if (overflow.length > 0) {
        html += `<div style="margin-top: 0.5rem; color: #b45309;">⚠ ${t('admin.attendance.transfer.overflow', {
            count: overflow.length,
            schedule: t(scheduleTypeI18nKey(fromSchedule))
        })}</div>`;
    }
    return html;
}

// Mirror a coach/branch change into the loaded students list.
function applyTransferPlacement(studentId, branchObj, coachId) {
    const student = window.students?.find(s => s.id === studentId);
    if (!student || !branchObj) return;
    const coach = (window.coaches || []).find(c => c.id === coachId);
    student.branchId = branchObj.id;
    student.branch = branchObj.name;
    student.coachId = coachId || null;
    student.coach = coach ? `${coach.firstName} ${coach.lastName}` : '';
}

// Switch the attendance page to a branch / coach / schedule table.
async function openTransferTargetTable(branchName, coachId, schedule) {
    const coach = (window.coaches || []).find(c => c.id === coachId);
    attendanceCurrentBranch = branchName;
    attendanceCurrentCoach = coachId || 'all';
    attendanceCurrentCoachName = coach ? `${coach.firstName} ${coach.lastName}` : null;
    attendanceCurrentSchedule = schedule;
    mobileCalendarOffset = 0;
    saveAttendanceFilterState();
    populateAttendanceBranchDropdown();
    populateAttendanceCoachDropdown();
    populateAttendanceScheduleDropdown();
    const scheduleFilter = document.getElementById('attendanceScheduleFilter');
    if (scheduleFilter) scheduleFilter.value = schedule;
    populateAttendanceTimeSlots();
    await loadAttendanceData();
}

async function submitTransferStudent() {
    const ctx = _transferCtx;
    if (!ctx || !window.supabaseClient?.rpc) return;
    const branch = _transferSelectedBranch();
    const coach = _transferSelectedCoach();
    const schedule = document.getElementById('transferScheduleSelect').value;
    const slotValue = document.getElementById('transferTimeSlotSelect').value;
    if (!branch || !schedule) {
        showToast(t('admin.attendance.selectScheduleError') || 'Please select a schedule', 'error');
        return;
    }
    if (!coach && ctx.currentCoachId && !ctx.marksOnly) {
        showToast(t('admin.attendance.selectCoachError') || 'Please select a coach', 'error');
        return;
    }
    if (slotValue === '' && !ctx.marksOnly) {
        showToast(t('admin.attendance.selectTimeSlotError') || 'Please select a time slot', 'error');
        return;
    }
    if (isTransferNoop()) {
        showToast(t('admin.attendance.transfer.nothingToChange'), 'error');
        return;
    }

    // Capacity check — copied from submitAddStudentToCalendar, for the target
    // branch. Marks-only moves add the student nowhere.
    if (!ctx.marksOnly) {
        const timeSlotIndex = parseInt(slotValue);
        const studentsInSlot = (window.students || []).filter(s => {
            const assignments = s.timeSlotAssignments || {};
            const slotsForSchedule = assignments[schedule];
            const inThisSlot = Array.isArray(slotsForSchedule)
                ? slotsForSchedule.includes(timeSlotIndex)
                : slotsForSchedule instanceof Set
                    ? slotsForSchedule.has(timeSlotIndex)
                    : slotsForSchedule === timeSlotIndex;
            return s.branchId === branch.id &&
                   s.status === 'active' &&
                   inThisSlot &&
                   s.id !== ctx.studentId;
        });
        const coachName = _transferCoachName(coach);
        const branchName = (branch.name || '').toLowerCase();
        const branchIsDebut = branchName.includes('debut') || branchName.includes('дебют');
        const maxCapacity = isVasilyCoach(coachName)
            ? VASILY_MAX_TIME_SLOT_CAPACITY
            : (branchIsDebut ? DEBUT_MAX_TIME_SLOT_CAPACITY : MAX_TIME_SLOT_CAPACITY);
        if (studentsInSlot.length >= maxCapacity) {
            showToast(t('admin.attendance.slotFull', { max: maxCapacity }), 'error');
            return;
        }
    }

    const confirmBtn = document.getElementById('transferConfirmBtn');
    confirmBtn.disabled = true;
    try {
        const { data, error } = await window.supabaseClient.rpc('transfer_student_v2', buildTransferRpcParams(false));
        if (error) {
            console.error('Transfer failed:', error);
            showToast(t('admin.attendance.transfer.error'), 'error');
            return;
        }
        closeTransferStudentModal();

        const toCoachId = coach?.id || null;
        const placementChanged = !ctx.marksOnly &&
            (branch.id !== ctx.fromBranchObj.id || toCoachId !== ctx.currentCoachId);
        if (placementChanged) applyTransferPlacement(ctx.studentId, branch, toCoachId);
        const previousBranch = (window.branches || []).find(b => b.id === ctx.currentBranchId) || ctx.fromBranchObj;
        showTransferUndoToast(data, ctx.studentName, {
            onUndone: placementChanged
                ? () => applyTransferPlacement(ctx.studentId, previousBranch, ctx.currentCoachId)
                : null,
            openTarget: (placementChanged || ctx.marksOnly)
                ? () => openTransferTargetTable(branch.name, toCoachId, schedule)
                : null
        });
        await loadAttendanceData();
    } finally {
        confirmBtn.disabled = false;
    }
}

// Success toast with an Undo button (undo_attendance_transfer) and, when the
// student landed in another table, an "Open table" button.
function showTransferUndoToast(result, studentName, { onUndone = null, openTarget = null } = {}) {
    const toast = document.createElement('div');
    toast.className = 'attendance-transfer-toast';
    toast.style.cssText = `
        position: fixed; top: 2rem; right: 2rem; z-index: 2000; max-width: 480px;
        display: flex; align-items: center; gap: 1rem;
        padding: 1rem 1.25rem; border-radius: 0.75rem; color: white; font-weight: 600;
        background: linear-gradient(135deg, #10b981 0%, #059669 100%);
        box-shadow: 0 10px 25px -5px rgba(16, 185, 129, 0.3);
    `;
    const buttonCss = 'background: white; color: #047857; border: none; border-radius: 0.5rem; padding: 0.375rem 0.75rem; font-weight: 700; cursor: pointer; white-space: nowrap;';
    const text = document.createElement('span');
    text.textContent = t('admin.attendance.transfer.success', { name: studentName, count: result?.moved_count || 0 });
    const undoBtn = document.createElement('button');
    undoBtn.type = 'button';
    undoBtn.textContent = t('admin.attendance.transfer.undo');
    undoBtn.style.cssText = buttonCss;
    toast.append(text, undoBtn);
    if (openTarget) {
        const openBtn = document.createElement('button');
        openBtn.type = 'button';
        openBtn.textContent = t('admin.attendance.transfer.openTarget');
        openBtn.style.cssText = buttonCss;
        openBtn.onclick = async () => {
            clearTimeout(timer);
            toast.remove();
            await openTarget();
        };
        toast.append(openBtn);
    }
    document.body.appendChild(toast);

    const timer = setTimeout(() => toast.remove(), 10000);
    undoBtn.onclick = async () => {
        clearTimeout(timer);
        toast.remove();
        const { data, error } = await window.supabaseClient.rpc('undo_attendance_transfer', {
            p_transfer_id: result?.transfer_id
        });
        if (error) {
            console.error('Undo transfer failed:', error);
            const placementChanged = /changed again/.test(error.message || '');
            showToast(t(placementChanged
                ? 'admin.attendance.transfer.undoPlacementChanged'
                : 'admin.attendance.transfer.undoError'), 'error');
            return;
        }
        if (onUndone) onUndone();
        showToast(t('admin.attendance.transfer.undone', { restored: data?.restored || 0, skipped: data?.skipped || 0 }), 'success');
        await loadAttendanceData();
    };
}

// P3: after a successful add, a delete + re-add within the displayed month
// leaves the old placement's marks behind — in this branch or, after a branch
// change, in another one. Offer to carry them over (marks only — the add
// already placed the student). Never undoes the add.
async function offerPendingMarkTransfer(studentId, studentName, branchId, toSchedule, toSlot) {
    if (!window.supabaseClient?.rpc) return;
    const monthStart = _transferMonthStart(attendanceCurrentYear, attendanceCurrentMonth);
    const coachId = window.students?.find(s => s.id === studentId)?.coachId || null;
    try {
        const { data: pending, error } = await window.supabaseClient.rpc('get_pending_mark_transfer', {
            p_student_id: studentId,
            p_branch_id: branchId,
            p_to_schedule: toSchedule,
            p_month: monthStart
        });
        if (error) {
            // PGRST202: migration 111 not applied yet — nothing to offer.
            if (error.code === 'PGRST202') return;
            throw error;
        }
        let moved = false;
        for (const p of pending || []) {
            const fromBranchId = p.branch_id || branchId;
            const scheduleLabel = t(scheduleTypeI18nKey(p.schedule));
            const message = t('admin.attendance.transfer.pendingConfirm', {
                name: studentName,
                count: p.mark_count,
                schedule: fromBranchId === branchId
                    ? scheduleLabel
                    : `${i18n.translateBranchName(p.branch_name || '')} · ${scheduleLabel}`
            });
            if (!confirm(message)) continue;
            const { data, error: transferError } = await window.supabaseClient.rpc('transfer_student_v2', {
                p_student_id: studentId,
                p_from_branch_id: fromBranchId,
                p_from_schedule: p.schedule,
                p_from_chains: [],
                p_to_branch_id: branchId,
                p_to_coach_id: coachId,
                p_to_schedule: toSchedule,
                p_to_slot_index: toSlot.index,
                p_to_logical_slot_id: toSlot.logical,
                p_month: monthStart,
                p_dry_run: false,
                p_marks_only: true
            });
            if (transferError) throw transferError;
            showTransferUndoToast(data, studentName);
            moved = true;
        }
        if (moved) await loadAttendanceData();
    } catch (e) {
        console.error('Carrying marks over after add failed:', e);
        showToast(t('admin.attendance.transfer.error'), 'error');
    }
}

// First day of the current month in Asia/Almaty (UTC+5, no DST).
function almatyMonthStart(now = new Date()) {
    const almaty = new Date(now.getTime() + 5 * 60 * 60 * 1000);
    return _transferMonthStart(almaty.getUTCFullYear(), almaty.getUTCMonth());
}

// PRD_ATTENDANCE_TRANSFER_V2.md P3: a coach / branch change saved from the
// profile leaves this month's marks in the old placement. Offer to move them;
// "yes" opens the Transfer modal pre-filled on the marks-only path (the save
// already reassigned the student). Declining keeps today's behaviour.
async function offerProfileMarkTransfer(studentId, studentName, before, after) {
    if (!window.supabaseClient?.from || !before.branchId) return;
    if (before.branchId === after.branchId && before.coachId === after.coachId) return;
    const monthStart = almatyMonthStart();
    const [y, m] = monthStart.split('-').map(Number);
    const nextMonthStart = _transferMonthStart(m === 12 ? y + 1 : y, m % 12);
    try {
        const { data, error } = await window.supabaseClient
            .from('attendance')
            .select('schedule_type')
            .eq('student_id', studentId)
            .eq('branch_id', before.branchId)
            .gte('attendance_date', monthStart)
            .lt('attendance_date', nextMonthStart);
        if (error) throw error;
        // The day-group holding most of the marks is the old placement.
        const counts = {};
        for (const row of data || []) counts[row.schedule_type] = (counts[row.schedule_type] || 0) + 1;
        const [fromSchedule, count] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0] || [];
        if (!count) return;
        if (!confirm(t('admin.attendance.transfer.profileConfirm', { name: studentName, count }))) return;
        openTransferStudentModal(studentId, studentName, null, {
            fromBranchId: before.branchId,
            fromSchedule,
            monthStart,
            branchId: after.branchId,
            coachId: after.coachId
        });
    } catch (e) {
        console.error('Checking marks after the profile save failed:', e);
    }
}

// Update attendance rate for a specific student row
function updateRowAttendanceRate(studentId) {
    const studentData = attendanceCalendarData.find(s => s.id === studentId);
    if (!studentData) return;

    const scheduleDates = getScheduleDates(attendanceCurrentYear, attendanceCurrentMonth, attendanceCurrentSchedule, mobileCalendarOffset);
    const LESSONS_PER_MONTH = 8; // Fixed: every student is eligible for 8 lessons per month

    let presentCount = 0;
    scheduleDates.forEach(day => {
        const dateStr = `${attendanceCurrentYear}-${String(attendanceCurrentMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        const attendance = findAttendanceRecord(studentData.attendance, dateStr);
        if (attendance && attendance.status === 'present') {
            presentCount++;
        }
    });

    const rate = Math.round((presentCount / LESSONS_PER_MONTH) * 100);
    const rateClass = rate >= 70 ? 'good' : rate >= 50 ? 'warning' : 'low';

    // Find the rate badge in this student's row and update it
    const rows = document.querySelectorAll('#attendanceCalendarBody tr');
    rows.forEach(row => {
        const firstCell = row.querySelector('.attendance-checkbox-cell');
        if (firstCell && firstCell.dataset.studentId === studentId) {
            const rateBadge = row.querySelector('.attendance-rate-badge');
            if (rateBadge) {
                rateBadge.textContent = `${rate}%`;
                rateBadge.className = `attendance-rate-badge ${rateClass}`;
            }
        }
    });
}

// Open attendance import modal
function openAttendanceImportModal() {
    const modal = document.getElementById('attendanceImportModal');
    if (modal) {
        modal.classList.add('active');

        // Reset to step 1
        attendanceImportCurrentStep = 1;
        updateImportWizardStep();

        // Populate branch dropdown
        populateImportBranchDropdown();

        // Reset file input
        const fileInput = document.getElementById('attendanceFileInput');
        if (fileInput) fileInput.value = '';

        // Clear preview
        const previewContainer = document.getElementById('sheetPreviewContainer');
        if (previewContainer) previewContainer.innerHTML = '<p style="padding: 2rem; text-align: center; color: #64748b;">Select a sheet to preview</p>';
        const nameMatchingBody = document.getElementById('nameMatchingBody');
        if (nameMatchingBody) nameMatchingBody.innerHTML = '';
    }
}

// Close attendance import modal
function closeAttendanceImportModal() {
    const modal = document.getElementById('attendanceImportModal');
    if (modal) {
        modal.classList.remove('active');
        attendanceExcelParsedData = null;
        attendanceMatchedNames = [];
    }
}

// Populate import branch dropdown
function populateImportBranchDropdown() {
    const select = document.getElementById('importBranchSelect');
    if (!select) return;

    const uniqueBranches = [...new Set(window.students.map(s => s.branch))].filter(Boolean);

    select.innerHTML = `
        <option value="">${t('admin.attendance.selectBranch')}</option>
        ${uniqueBranches.map(branch => `
            <option value="${branch}">${i18n.translateBranchName(branch)}</option>
        `).join('')}
    `;
}

// Update import wizard step
function updateImportWizardStep() {
    // Update step indicators
    document.querySelectorAll('.wizard-step').forEach((step, index) => {
        const stepNum = index + 1;
        step.classList.toggle('active', stepNum === attendanceImportCurrentStep);
        step.classList.toggle('completed', stepNum < attendanceImportCurrentStep);
    });

    // Show/hide step content
    document.querySelectorAll('.import-step').forEach((content, index) => {
        content.style.display = (index + 1) === attendanceImportCurrentStep ? 'block' : 'none';
    });

    // Update buttons
    const backBtn = document.getElementById('importBackBtn');
    const nextBtn = document.getElementById('importNextBtn');
    const submitBtn = document.getElementById('importSubmitBtn');

    if (backBtn) backBtn.style.display = attendanceImportCurrentStep > 1 ? 'inline-flex' : 'none';

    // Show Next button for steps 1-2, Submit button for step 3
    if (nextBtn) nextBtn.style.display = attendanceImportCurrentStep < 3 ? 'inline-flex' : 'none';
    if (submitBtn) submitBtn.style.display = attendanceImportCurrentStep === 3 ? 'inline-flex' : 'none';
}

// Navigate wizard back
function importWizardBack() {
    if (attendanceImportCurrentStep > 1) {
        attendanceImportCurrentStep--;
        updateImportWizardStep();
    }
}

// Navigate wizard next
async function importWizardNext() {
    if (attendanceImportCurrentStep === 1) {
        // Validate branch and file
        const branchSelect = document.getElementById('importBranchSelect');
        const fileInput = document.getElementById('attendanceFileInput');

        if (!branchSelect.value) {
            showToast(t('admin.attendance.selectBranchError'), 'error');
            return;
        }

        if (!fileInput.files || fileInput.files.length === 0) {
            showToast(t('admin.attendance.selectFileError'), 'error');
            return;
        }

        // Parse Excel file
        const success = await parseExcelFile(fileInput.files[0]);
        if (!success) return;

        attendanceImportCurrentStep = 2;
        updateImportWizardStep();

    } else if (attendanceImportCurrentStep === 2) {
        // Process selected sheet
        await processSelectedSheet();
        attendanceImportCurrentStep = 3;
        updateImportWizardStep();

    } else if (attendanceImportCurrentStep === 3) {
        // Submit import
        await submitAttendanceImport();
    }
}

// Parse Excel file using SheetJS
async function parseExcelFile(file) {
    try {
        const data = await file.arrayBuffer();
        const workbook = XLSX.read(data, { type: 'array' });

        attendanceExcelParsedData = {
            workbook,
            sheetNames: workbook.SheetNames,
            currentSheet: 0
        };

        // Render sheet tabs
        renderSheetTabs();

        // Preview first sheet
        previewSheet(0);

        return true;

    } catch (error) {
        console.error('Error parsing Excel file:', error);
        showToast(t('admin.attendance.parseError'), 'error');
        return false;
    }
}

// Render sheet tabs
function renderSheetTabs() {
    const container = document.getElementById('sheetTabsContainer');
    if (!container || !attendanceExcelParsedData) return;

    container.innerHTML = attendanceExcelParsedData.sheetNames.map((name, index) => `
        <button class="sheet-tab ${index === 0 ? 'active' : ''}" onclick="selectSheet(${index})">
            ${name}
        </button>
    `).join('');
}

// Select a sheet
function selectSheet(index) {
    if (!attendanceExcelParsedData) return;

    attendanceExcelParsedData.currentSheet = index;

    // Update tab styling
    document.querySelectorAll('.sheet-tab').forEach((tab, i) => {
        tab.classList.toggle('active', i === index);
    });

    // Preview selected sheet
    previewSheet(index);
}

// Preview sheet data
function previewSheet(index) {
    const container = document.getElementById('sheetPreviewContainer');
    if (!container || !attendanceExcelParsedData) return;

    const sheetName = attendanceExcelParsedData.sheetNames[index];
    const sheet = attendanceExcelParsedData.workbook.Sheets[sheetName];
    const jsonData = XLSX.utils.sheet_to_json(sheet, { header: 1 });

    if (jsonData.length === 0) {
        container.innerHTML = `<div style="color: #94a3b8; padding: 1rem;">${t('admin.attendance.emptySheet')}</div>`;
        return;
    }

    // Show first 10 rows as preview
    const previewRows = jsonData.slice(0, 10);

    let html = '<table style="width: 100%; font-size: 0.75rem; border-collapse: collapse;">';
    previewRows.forEach((row, rowIndex) => {
        html += '<tr>';
        row.forEach((cell, colIndex) => {
            const tag = rowIndex < 2 ? 'th' : 'td';
            html += `<${tag} style="padding: 0.25rem 0.5rem; border: 1px solid #e2e8f0; max-width: 100px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${cell || ''}</${tag}>`;
        });
        html += '</tr>';
    });
    html += '</table>';

    if (jsonData.length > 10) {
        html += `<div style="color: #64748b; font-size: 0.75rem; margin-top: 0.5rem;">... ${jsonData.length - 10} ${t('admin.attendance.moreRows')}</div>`;
    }

    container.innerHTML = html;
}

// Process selected sheet for name matching
async function processSelectedSheet() {
    if (!attendanceExcelParsedData) return;

    const sheetName = attendanceExcelParsedData.sheetNames[attendanceExcelParsedData.currentSheet];
    const sheet = attendanceExcelParsedData.workbook.Sheets[sheetName];
    const jsonData = XLSX.utils.sheet_to_json(sheet, { header: 1 });

    // Determine schedule type from sheet name
    let scheduleType = 'mon_wed';
    const sheetLower = sheetName.toLowerCase();
    if (sheetLower.includes('вт') && sheetLower.includes('чт') || sheetLower.includes('tue') && sheetLower.includes('thu')) {
        scheduleType = 'tue_thu';
    } else if (sheetLower.includes('сб') || sheetLower.includes('вс') || sheetLower.includes('sat') || sheetLower.includes('sun')) {
        scheduleType = 'sat_sun';
    }

    // Extract student names and attendance data
    const parsedAttendance = parseAttendanceSheet(jsonData);

    // Get selected branch
    const branchName = document.getElementById('importBranchSelect').value;
    const branchStudents = window.students.filter(s => s.branch === branchName);

    // Match names
    attendanceMatchedNames = await matchStudentNames(parsedAttendance.students, branchStudents);

    // Store schedule type
    attendanceExcelParsedData.scheduleType = scheduleType;
    attendanceExcelParsedData.parsedData = parsedAttendance;

    // Render name matching table
    renderNameMatchingTable();
}

// ============================================
// EXCEL PARSING HELPER FUNCTIONS
// ============================================

// Extract branch name from filename using common patterns
// Returns the branch name if found, or null if not detectable
function extractBranchFromFilename(filename) {
    if (!filename) return null;

    const normalizedFilename = filename.toLowerCase();

    // Common branch patterns found in filenames
    // Format: { pattern: regex/string, branches: array of possible branch names to try }
    const branchPatterns = [
        // Хан-Армия / Khan-Army variations
        { pattern: /ха|хан|khan|han[-_\s]?arm/i, keywords: ['хан-армия', 'khan-army', 'han-army', 'хан армия', 'khan army'] },
        // Halyk Arena variations
        { pattern: /halyk|khalyk|халык/i, keywords: ['halyk arena', 'khalyk arena', 'халык арена', 'halyk'] },
        // Dostyk variations
        { pattern: /достык|dostyk|dost/i, keywords: ['достык', 'dostyk'] },
        // Add more branch patterns as needed
    ];

    for (const { pattern, keywords } of branchPatterns) {
        if (pattern.test(normalizedFilename)) {
            // Try to find a matching branch from the available branches
            const availableBranches = [...new Set(window.students?.map(s => s.branch) || [])].filter(Boolean);

            for (const keyword of keywords) {
                const matchedBranch = availableBranches.find(branch =>
                    branch.toLowerCase().includes(keyword.toLowerCase()) ||
                    keyword.toLowerCase().includes(branch.toLowerCase())
                );
                if (matchedBranch) {
                    console.log(`Auto-detected branch "${matchedBranch}" from filename "${filename}"`);
                    return matchedBranch;
                }
            }
        }
    }

    return null;
}

// Check if a row is a time slot header row
// Time slot headers contain: schedule type (Пн-Ср) or time pattern (10:00-11:00)
// and typically have Excel serial dates in subsequent columns
function isTimeSlotHeaderRow(row) {
    if (!row || row.length === 0) return false;

    const firstCell = String(row[0] || '').trim();

    // Check for time pattern like "10:00-11:00" or "10:00 - 11:00"
    if (/\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}/.test(firstCell)) {
        return true;
    }

    // Check for schedule type keywords (Russian/English) in first cell
    const hasScheduleKeyword = /пн|ср|вт|чт|сб|вс|mon|wed|tue|thu|sat|sun/i.test(firstCell);

    // Check if row has Excel serial dates (numbers between 40000-50000)
    const hasDateInRow = row.some((cell, idx) =>
        idx > 0 && typeof cell === 'number' && cell > 40000 && cell < 50000
    );

    return hasScheduleKeyword && hasDateInRow;
}

// Extract time slot string from a row (e.g., "10:00-11:00")
function extractTimeSlotFromRow(row) {
    if (!row) return null;

    // Check first few cells for time pattern
    for (let i = 0; i < Math.min(3, row.length); i++) {
        const cell = String(row[i] || '');
        const timeMatch = cell.match(/(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})/);
        if (timeMatch) {
            return `${timeMatch[1]}-${timeMatch[2]}`;
        }
    }
    return null;
}

// Normalize time slot for comparison (remove spaces, lowercase)
function normalizeTimeSlot(slot) {
    if (!slot) return '';
    return slot.replace(/\s/g, '').toLowerCase();
}

// Find the index of a time slot in the branch's time slot list
function findTimeSlotIndexForBranch(extractedSlot, branchName, scheduleType = null) {
    if (!extractedSlot) return -1;

    // Excel import context: no coach filter, use null to get default time slots
    const timeSlots = getTimeSlotsForBranch(branchName, scheduleType, null);
    const normalizedExtracted = normalizeTimeSlot(extractedSlot);

    return timeSlots.findIndex(slot =>
        normalizeTimeSlot(slot) === normalizedExtracted
    );
}

// Check if a row is a student row (has a name in column B, typically numbered)
function isStudentRow(row, nameColumnIndex = 1) {
    if (!row || row.length <= nameColumnIndex) return false;

    const name = row[nameColumnIndex];
    if (!name || typeof name !== 'string') return false;

    const trimmedName = name.trim();
    // Student names should have at least 2 characters and contain letters
    return trimmedName.length >= 2 && /[a-zA-Zа-яА-ЯёЁ]/.test(trimmedName);
}

// Extract dates from a header row
function extractDatesFromRow(row, startColIndex = 2) {
    const dates = [];

    for (let j = startColIndex; j < row.length; j++) {
        const cell = row[j];
        if (typeof cell === 'number' && cell > 40000 && cell < 50000) {
            const jsDate = excelSerialToDate(cell);
            dates.push({
                colIndex: j,
                date: jsDate.toISOString().split('T')[0]
            });
        }
    }

    return dates;
}

// Parse attendance marks from a row
function parseAttendanceMarks(row, dates) {
    const attendance = [];

    dates.forEach(dateInfo => {
        const mark = row[dateInfo.colIndex];
        if (mark) {
            const markStr = String(mark).toLowerCase().trim();
            if (markStr === 'v' || markStr === 'в' || markStr === '+' || markStr === '1') {
                attendance.push({ date: dateInfo.date, status: 'present' });
            } else if (markStr === 'н' || markStr === 'x' || markStr === '-' || markStr === '0') {
                attendance.push({ date: dateInfo.date, status: 'absent' });
            } else if (markStr === 'б' || markStr === 'e') {
                attendance.push({ date: dateInfo.date, status: 'excused' });
            } else if (markStr === 'о' || markStr === 'l') {
                attendance.push({ date: dateInfo.date, status: 'late' });
            }
        }
    });

    return attendance;
}

// ============================================
// MAIN SHEET PARSING FUNCTION
// ============================================

// Parse attendance data from sheet - detects multiple time slot sections
function parseAttendanceSheet(jsonData) {
    const result = {
        students: [],           // Flat list of all students (for backwards compatibility)
        dates: [],              // All unique dates found
        timeSlot: null,         // First time slot found (for backwards compatibility)
        timeSlotSections: []    // NEW: Array of time slot sections with their students
    };

    if (jsonData.length < 3) return result;

    const nameColumnIndex = 1;
    let currentSection = null;
    let allDates = new Map(); // Track all unique dates by column index

    // First pass: identify all time slot sections and their students
    for (let i = 0; i < jsonData.length; i++) {
        const row = jsonData[i];

        // Check if this is a time slot header row
        if (isTimeSlotHeaderRow(row)) {
            // Save previous section if exists
            if (currentSection && currentSection.students.length > 0) {
                result.timeSlotSections.push(currentSection);
            }

            // Extract time slot from this row or previous row
            let timeSlot = extractTimeSlotFromRow(row);

            // If no time slot in this row, check previous row
            if (!timeSlot && i > 0) {
                timeSlot = extractTimeSlotFromRow(jsonData[i - 1]);
            }

            // Extract dates from this header row
            const sectionDates = extractDatesFromRow(row, nameColumnIndex + 1);

            // Add to all dates tracking
            sectionDates.forEach(d => {
                if (!allDates.has(d.colIndex)) {
                    allDates.set(d.colIndex, d);
                }
            });

            // Start new section
            currentSection = {
                timeSlot: timeSlot,
                timeSlotIndex: result.timeSlotSections.length, // Sequential index
                students: [],
                dates: sectionDates,
                headerRowIndex: i
            };

            // Set first time slot for backwards compatibility
            if (!result.timeSlot && timeSlot) {
                result.timeSlot = timeSlot;
            }
        }
        // Check if this is a student row
        else if (currentSection && isStudentRow(row, nameColumnIndex)) {
            const name = row[nameColumnIndex].trim();

            // Parse attendance marks for this student
            const attendance = parseAttendanceMarks(row, currentSection.dates);

            // Only add students with attendance data
            if (attendance.length > 0) {
                const student = {
                    originalName: name,
                    attendance: attendance,
                    timeSlotIndex: currentSection.timeSlotIndex,
                    timeSlot: currentSection.timeSlot
                };

                currentSection.students.push(student);

                // Also add to flat list for backwards compatibility
                result.students.push(student);
            }
        }
    }

    // Push last section
    if (currentSection && currentSection.students.length > 0) {
        result.timeSlotSections.push(currentSection);
    }

    // If no sections were found, fall back to old parsing method
    if (result.timeSlotSections.length === 0) {
        return parseAttendanceSheetLegacy(jsonData);
    }

    // Compile all unique dates
    result.dates = Array.from(allDates.values()).sort((a, b) => a.colIndex - b.colIndex);

    console.log(`Parsed ${result.timeSlotSections.length} time slot sections with ${result.students.length} total students`);

    return result;
}

// Legacy parsing method for backwards compatibility
function parseAttendanceSheetLegacy(jsonData) {
    const result = {
        students: [],
        dates: [],
        timeSlot: null,
        timeSlotSections: []
    };

    if (jsonData.length < 3) return result;

    // Try to find header row with dates
    let headerRowIndex = -1;
    const nameColumnIndex = 1;

    for (let i = 0; i < Math.min(5, jsonData.length); i++) {
        const row = jsonData[i];
        for (let j = 0; j < row.length; j++) {
            const cell = row[j];
            // Check if cell contains a time pattern like "10:00-11:00"
            if (typeof cell === 'string' && /\d{1,2}:\d{2}/.test(cell)) {
                result.timeSlot = cell;
            }
            // Check for Excel serial date numbers (dates appear as numbers > 40000)
            if (typeof cell === 'number' && cell > 40000 && cell < 50000) {
                headerRowIndex = i;
                break;
            }
        }
        if (headerRowIndex !== -1) break;
    }

    if (headerRowIndex === -1) {
        headerRowIndex = 1;
    }

    // Extract dates from header row
    const headerRow = jsonData[headerRowIndex] || [];
    for (let j = nameColumnIndex + 1; j < headerRow.length; j++) {
        const cell = headerRow[j];
        if (typeof cell === 'number' && cell > 40000 && cell < 50000) {
            const jsDate = excelSerialToDate(cell);
            result.dates.push({
                colIndex: j,
                date: jsDate.toISOString().split('T')[0]
            });
        }
    }

    // Extract student names and attendance
    for (let i = headerRowIndex + 1; i < jsonData.length; i++) {
        const row = jsonData[i];
        const name = row[nameColumnIndex];

        if (name && typeof name === 'string' && name.trim()) {
            const student = {
                originalName: name.trim(),
                attendance: [],
                timeSlotIndex: 0,  // Default to first slot
                timeSlot: result.timeSlot
            };

            // Get attendance marks for each date
            student.attendance = parseAttendanceMarks(row, result.dates);

            if (student.attendance.length > 0) {
                result.students.push(student);
            }
        }
    }

    // Create a single section for backwards compatibility
    if (result.students.length > 0) {
        result.timeSlotSections.push({
            timeSlot: result.timeSlot,
            timeSlotIndex: 0,
            students: [...result.students],
            dates: result.dates,
            headerRowIndex: headerRowIndex
        });
    }

    return result;
}

// Convert Excel serial date to JavaScript Date
function excelSerialToDate(serial) {
    // Excel dates start from 1900-01-01 (serial 1)
    // But there's a bug where Excel thinks 1900 was a leap year
    const utcDays = Math.floor(serial - 25569);
    const utcValue = utcDays * 86400;
    return new Date(utcValue * 1000);
}

// Match student names from Excel to database
async function matchStudentNames(excelStudents, dbStudents) {
    const matched = [];

    for (const excelStudent of excelStudents) {
        const name = excelStudent.originalName;
        let match = null;
        let confidence = 0;
        let matchType = 'unmatched';

        // 1. Check exact alias match (aliasName is camelCase from supabase-data.js)
        const aliasMatch = attendanceStudentAliases.find(a =>
            a.aliasName.toLowerCase() === name.toLowerCase()
        );
        if (aliasMatch) {
            const student = dbStudents.find(s => s.id === aliasMatch.studentId);
            if (student) {
                match = student;
                confidence = 100;
                matchType = 'alias';
            }
        }

        // 2. Try exact English name match (check for duplicates)
        if (!match) {
            const exactMatches = dbStudents.filter(s =>
                `${s.firstName} ${s.lastName}`.toLowerCase() === name.toLowerCase()
            );
            if (exactMatches.length === 1) {
                match = exactMatches[0];
                confidence = 100;
                matchType = 'exact';
            } else if (exactMatches.length > 1) {
                // Multiple exact matches — show disambiguation modal
                const selected = await showDisambiguationModal(name, exactMatches);
                if (selected) {
                    match = selected;
                    confidence = 100;
                    matchType = 'exact';
                }
            }
        }

        // 3. Try transliteration + fuzzy match
        if (!match) {
            const transliterated = transliterateRussian(name);
            const fuzzyResult = findBestFuzzyMatch(transliterated, dbStudents);
            // Lower threshold to 60% to account for transliteration variations
            if (fuzzyResult && fuzzyResult.confidence >= 60) {
                if (fuzzyResult.ambiguous && fuzzyResult.candidates.length > 1) {
                    // Multiple fuzzy matches — show disambiguation modal
                    const selected = await showDisambiguationModal(name, fuzzyResult.candidates);
                    if (selected) {
                        match = selected;
                        confidence = fuzzyResult.confidence;
                        matchType = 'fuzzy';
                    }
                } else {
                    match = fuzzyResult.student;
                    confidence = fuzzyResult.confidence;
                    matchType = 'fuzzy';
                }
            }
        }

        matched.push({
            originalName: name,
            match,
            confidence,
            matchType,
            attendance: excelStudent.attendance,
            selectedStudentId: match ? match.id : null,
            // Preserve time slot info from Excel parsing
            timeSlotIndex: excelStudent.timeSlotIndex,
            timeSlot: excelStudent.timeSlot
        });
    }

    return matched;
}

// Transliterate Russian text to Latin
function transliterateRussian(text) {
    return text.split('').map(char => CYRILLIC_TO_LATIN[char] || char).join('');
}

// Calculate Levenshtein distance
function levenshteinDistance(str1, str2) {
    const m = str1.length;
    const n = str2.length;
    const dp = Array(m + 1).fill(null).map(() => Array(n + 1).fill(0));

    for (let i = 0; i <= m; i++) dp[i][0] = i;
    for (let j = 0; j <= n; j++) dp[0][j] = j;

    for (let i = 1; i <= m; i++) {
        for (let j = 1; j <= n; j++) {
            if (str1[i - 1] === str2[j - 1]) {
                dp[i][j] = dp[i - 1][j - 1];
            } else {
                dp[i][j] = Math.min(
                    dp[i - 1][j - 1] + 1,
                    dp[i - 1][j] + 1,
                    dp[i][j - 1] + 1
                );
            }
        }
    }

    return dp[m][n];
}

// Find best fuzzy match for a name
// Handles Russian name order (LastName FirstName) vs English (FirstName LastName)
function findBestFuzzyMatch(transliteratedName, students) {
    const nameLower = transliteratedName.toLowerCase().trim();

    // Also try reversed name order (Russian: "Иванов Демьян" → "Demyan Ivanov")
    const nameParts = nameLower.split(/\s+/);
    const nameReversed = nameParts.length >= 2
        ? nameParts.slice(1).join(' ') + ' ' + nameParts[0]
        : nameLower;

    // Score all students
    const scored = [];
    for (const student of students) {
        // Try both "FirstName LastName" and "LastName FirstName" formats
        const fullNameNormal = `${student.firstName} ${student.lastName}`.toLowerCase();
        const fullNameReversed = `${student.lastName} ${student.firstName}`.toLowerCase();

        // Calculate similarity for normal order
        const distanceNormal = levenshteinDistance(nameLower, fullNameNormal);
        const maxLenNormal = Math.max(nameLower.length, fullNameNormal.length);
        const similarityNormal = ((maxLenNormal - distanceNormal) / maxLenNormal) * 100;

        // Calculate similarity for reversed input against normal DB order
        const distanceReversed = levenshteinDistance(nameReversed, fullNameNormal);
        const maxLenReversed = Math.max(nameReversed.length, fullNameNormal.length);
        const similarityReversed = ((maxLenReversed - distanceReversed) / maxLenReversed) * 100;

        // Calculate similarity for normal input against reversed DB order
        const distanceDbReversed = levenshteinDistance(nameLower, fullNameReversed);
        const maxLenDbReversed = Math.max(nameLower.length, fullNameReversed.length);
        const similarityDbReversed = ((maxLenDbReversed - distanceDbReversed) / maxLenDbReversed) * 100;

        // Take the best match from all three comparisons
        const bestSimilarity = Math.max(similarityNormal, similarityReversed, similarityDbReversed);
        scored.push({ student, confidence: bestSimilarity });
    }

    if (scored.length === 0) return null;

    // Find the best confidence
    const bestConfidence = Math.max(...scored.map(s => s.confidence));
    if (bestConfidence < 60) return null;

    // Collect all students within 2% of the best score (effectively tied)
    const topMatches = scored.filter(s => s.confidence >= bestConfidence - 2 && s.confidence >= 60);

    if (topMatches.length === 1) {
        return { student: topMatches[0].student, confidence: Math.round(bestConfidence) };
    }

    // Multiple students tied — return as ambiguous
    return {
        student: topMatches[0].student,
        confidence: Math.round(bestConfidence),
        ambiguous: true,
        candidates: topMatches.map(m => m.student)
    };
}

// Render name matching table
function renderNameMatchingTable() {
    const tbody = document.getElementById('nameMatchingBody');
    if (!tbody) return;

    const branchName = document.getElementById('importBranchSelect').value;
    const branchStudents = window.students.filter(s => s.branch === branchName);
    const scheduleType = attendanceExcelParsedData?.scheduleType || null;
    // Excel import context: no coach filter, use null to get default time slots
    const timeSlots = getTimeSlotsForBranch(branchName, scheduleType, null);

    tbody.innerHTML = attendanceMatchedNames.map((item, index) => {
        const statusClass = item.matchType === 'unmatched' ? 'unmatched' :
                           item.confidence === 100 ? 'matched' : 'partial';

        const statusBadge = item.matchType === 'alias' ? t('admin.attendance.aliasMatch') :
                           item.matchType === 'exact' ? t('admin.attendance.exactMatch') :
                           item.matchType === 'fuzzy' ? `${item.confidence}% ${t('admin.attendance.match')}` :
                           t('admin.attendance.unmatched');

        // Get time slot display - either from Excel parsing or unknown
        const timeSlotDisplay = item.timeSlot || (item.timeSlotIndex !== undefined ? timeSlots[item.timeSlotIndex] : null);
        const timeSlotBadgeColor = timeSlotDisplay ? '#3b82f6' : '#94a3b8';

        return `
            <tr class="name-matching-row ${statusClass}">
                <td style="padding: 0.75rem;">
                    <strong>${item.originalName}</strong>
                </td>
                <td style="padding: 0.75rem; text-align: center;">
                    <span style="display: inline-block; padding: 0.25rem 0.5rem; background: ${timeSlotBadgeColor}20; color: ${timeSlotBadgeColor}; border-radius: 0.25rem; font-size: 0.75rem; font-weight: 500;">
                        ${timeSlotDisplay || '—'}
                    </span>
                </td>
                <td style="padding: 0.75rem;">
                    <select class="name-match-select" onchange="updateNameMatch(${index}, this.value)">
                        <option value="">${t('admin.attendance.selectStudent')}</option>
                        ${branchStudents.map(s => `
                            <option value="${s.id}" ${item.selectedStudentId === s.id ? 'selected' : ''}>
                                ${s.firstName} ${s.lastName}
                            </option>
                        `).join('')}
                    </select>
                </td>
                <td style="padding: 0.75rem;">
                    <span class="match-status-badge ${statusClass}">${statusBadge}</span>
                </td>
                <td style="padding: 0.75rem;">
                    ${item.selectedStudentId && item.matchType !== 'alias' ? `
                        <button class="btn-icon" onclick="saveNameAlias(${index})" title="${t('admin.attendance.saveAlias')}">
                            <i data-lucide="save" style="width: 16px; height: 16px;"></i>
                        </button>
                    ` : ''}
                </td>
            </tr>
        `;
    }).join('');

    lucide.createIcons();

    // Update summary with time slot info
    const matchedCount = attendanceMatchedNames.filter(m => m.selectedStudentId).length;
    const unmatchedCount = attendanceMatchedNames.filter(m => !m.selectedStudentId).length;
    const withTimeSlot = attendanceMatchedNames.filter(m => m.timeSlot || m.timeSlotIndex !== undefined).length;

    const summary = document.getElementById('nameMatchingSummary');
    if (summary) {
        let summaryHtml = `
            <span style="color: #10b981;">${matchedCount} ${t('admin.attendance.matched')}</span> |
            <span style="color: #ef4444;">${unmatchedCount} ${t('admin.attendance.unmatched')}</span>
        `;
        if (withTimeSlot > 0) {
            summaryHtml += ` | <span style="color: #3b82f6;">${withTimeSlot} with time slots</span>`;
        }
        summary.innerHTML = summaryHtml;
    }
}

// Update name match selection
function updateNameMatch(index, studentId) {
    if (index >= 0 && index < attendanceMatchedNames.length) {
        attendanceMatchedNames[index].selectedStudentId = studentId || null;
        if (studentId) {
            attendanceMatchedNames[index].matchType = 'manual';
            attendanceMatchedNames[index].confidence = 100;
        } else {
            attendanceMatchedNames[index].matchType = 'unmatched';
            attendanceMatchedNames[index].confidence = 0;
        }
        renderNameMatchingTable();
    }
}

// Save name alias for future imports
async function saveNameAlias(index) {
    const item = attendanceMatchedNames[index];
    if (!item || !item.selectedStudentId) return;

    try {
        if (window.supabaseData && typeof window.supabaseData.addStudentNameAlias === 'function') {
            await window.supabaseData.addStudentNameAlias(item.selectedStudentId, item.originalName);

            // Add to local aliases list (use camelCase to match supabase-data.js format)
            attendanceStudentAliases.push({
                studentId: item.selectedStudentId,
                aliasName: item.originalName
            });

            // Update match type
            item.matchType = 'alias';
            renderNameMatchingTable();

            showToast(t('admin.attendance.aliasSaved'), 'success');
        }
    } catch (error) {
        console.error('Error saving alias:', error);
        showToast(t('admin.attendance.aliasSaveError'), 'error');
    }
}

// Submit attendance import
async function submitAttendanceImport() {
    const matchedStudents = attendanceMatchedNames.filter(m => m.selectedStudentId);

    if (matchedStudents.length === 0) {
        showToast(t('admin.attendance.noMatchedStudents'), 'error');
        return;
    }

    const branchName = document.getElementById('importBranchSelect').value;
    const branchObj = window.branches.find(b => b.name === branchName);
    if (!branchObj) {
        showToast(t('admin.attendance.branchNotFound'), 'error');
        return;
    }

    const nextBtn = document.getElementById('importNextBtn');
    if (nextBtn) {
        nextBtn.disabled = true;
        nextBtn.innerHTML = '<i data-lucide="loader" class="spin" style="width: 18px; height: 18px;"></i>';
    }

    try {
        // Prepare records for bulk insert
        const records = [];

        // Track time slot assignments from Excel
        const timeSlotAssignments = new Map(); // studentId -> { timeSlotIndex, timeSlot }

        for (const item of matchedStudents) {
            // Use the student's individual time slot from Excel parsing
            const studentTimeSlot = item.timeSlot || attendanceExcelParsedData.parsedData.timeSlot;

            // Calculate the actual time slot index for this branch (use schedule type for Sat-Sun)
            const timeSlotIndex = item.timeSlotIndex !== undefined
                ? findTimeSlotIndexForBranch(studentTimeSlot, branchName, attendanceExcelParsedData.scheduleType)
                : -1;

            // Store assignment for later application
            if (timeSlotIndex >= 0) {
                timeSlotAssignments.set(item.selectedStudentId, {
                    timeSlotIndex: timeSlotIndex,
                    timeSlot: studentTimeSlot
                });
            }

            for (const att of item.attendance) {
                records.push({
                    studentId: item.selectedStudentId,
                    branchId: branchObj.id,
                    attendanceDate: att.date,
                    scheduleType: attendanceExcelParsedData.scheduleType,
                    timeSlot: studentTimeSlot,
                    status: att.status
                });
            }
        }

        // Bulk upsert attendance records
        if (window.supabaseData && typeof window.supabaseData.bulkUpsertAttendance === 'function') {
            const result = await window.supabaseData.bulkUpsertAttendance(records);

            // Apply time slot assignments to calendar data
            if (timeSlotAssignments.size > 0) {
                await applyTimeSlotAssignmentsFromImport(timeSlotAssignments, branchObj.id);
            }

            showToast(t('admin.attendance.importSuccess', { count: records.length }), 'success');
            closeAttendanceImportModal();

            // Reload attendance data
            attendanceCurrentBranch = branchName;
            loadAttendanceData();
        }

    } catch (error) {
        console.error('Error importing attendance:', error);
        showToast(t('admin.attendance.importError'), 'error');
    } finally {
        if (nextBtn) {
            nextBtn.disabled = false;
            nextBtn.innerHTML = t('admin.attendance.import');
        }
        lucide.createIcons();
    }
}

// Apply time slot assignments from Excel import to students in calendar.
// Migration 061 multi-slot: write into student.timeSlotIndexes (Set-like
// array). Importing a slot ADDS to the student's slot membership instead
// of overwriting it, matching the new multi-slot semantics.
async function applyTimeSlotAssignmentsFromImport(assignments, branchId) {
    console.log(`Applying time slot assignments to ${assignments.size} students`);

    for (const [studentId, slotInfo] of assignments) {
        const student = attendanceCalendarData.find(s => s.id === studentId);
        if (student) {
            if (!Array.isArray(student.timeSlotIndexes)) student.timeSlotIndexes = [];
            const next = new Set(student.timeSlotIndexes);
            next.add(slotInfo.timeSlotIndex);
            student.timeSlotIndexes = Array.from(next);
            console.log(`Assigned ${student.first_name} ${student.last_name} to slot ${slotInfo.timeSlotIndex} (${slotInfo.timeSlot})`);
        }
    }

    // For now, the assignment persists via the attendance records' time_slot
    // field and will be reloaded from getTimeSlotAssignments when the
    // calendar refreshes.
}

// Export current ratings (active + frozen students) to Excel.
// Format matches Alex's rating files: A1="Name", B1=Date cell with latest rating_date,
// then rows of [full_name, rating] sorted by rating DESC.
// ===== Download Student Info (multi-filter stats export) =====
// Opens a modal with its own filters (status multi-select, branch, coach, level,
// optional parent-contact columns) and exports a 3-sheet XLSX:
//   Summary  — Branch × Coach counts per selected status + totals
//   Roster   — filtered students sorted by branch → coach → last name
//   Totals   — per-branch and per-coach status breakdowns
function openStudentExportModal() {
    const modal = document.getElementById('studentExportModal');
    if (!modal) return;

    // Branch dropdown (from all loaded students, any status)
    const branchSel = document.getElementById('exportBranchFilter');
    branchSel.querySelectorAll('option[data-branch]').forEach(o => o.remove());
    [...new Set(students.map(s => s.branch).filter(b => b && String(b).trim()))]
        .sort((a, b) => i18n.translateBranchName(a).localeCompare(i18n.translateBranchName(b)))
        .forEach(branch => {
            const o = document.createElement('option');
            o.value = branch;
            o.textContent = i18n.translateBranchName(branch);
            o.dataset.branch = branch;
            branchSel.appendChild(o);
        });
    branchSel.value = 'all';

    // Coach dropdown
    const coachSel = document.getElementById('exportCoachFilter');
    coachSel.querySelectorAll('option[data-coach]').forEach(o => o.remove());
    [...new Set(students.map(s => s.coach).filter(c => c && String(c).trim()))]
        .sort((a, b) => a.localeCompare(b))
        .forEach(coach => {
            const o = document.createElement('option');
            o.value = coach;
            o.textContent = coach;
            o.dataset.coach = coach;
            coachSel.appendChild(o);
        });
    coachSel.value = 'all';

    // Level dropdown (1-8)
    const levelSel = document.getElementById('exportLevelFilter');
    levelSel.querySelectorAll('option[data-level]').forEach(o => o.remove());
    for (let lvl = 1; lvl <= 8; lvl++) {
        const o = document.createElement('option');
        o.value = String(lvl);
        o.textContent = t('admin.filters.level.option', { level: lvl });
        o.dataset.level = lvl;
        levelSel.appendChild(o);
    }
    levelSel.value = 'all';

    // Defaults: active-only, contacts off
    document.querySelectorAll('.export-status').forEach(cb => { cb.checked = cb.value === 'active'; });
    const contactsCb = document.getElementById('exportIncludeContacts');
    if (contactsCb) contactsCb.checked = false;

    modal.classList.add('active');
    updateExportPreviewCount();
    setTimeout(() => { if (typeof lucide !== 'undefined') lucide.createIcons(); }, 50);
}
window.openStudentExportModal = openStudentExportModal;

function closeStudentExportModal() {
    const modal = document.getElementById('studentExportModal');
    if (modal) modal.classList.remove('active');
}
window.closeStudentExportModal = closeStudentExportModal;

function getExportSelectedStatuses() {
    return [...document.querySelectorAll('.export-status:checked')].map(cb => cb.value);
}

function getExportFilteredStudents() {
    const statuses = getExportSelectedStatuses();
    const branch = document.getElementById('exportBranchFilter')?.value || 'all';
    const coach = document.getElementById('exportCoachFilter')?.value || 'all';
    const level = document.getElementById('exportLevelFilter')?.value || 'all';

    return students.filter(s => {
        if (statuses.length && !statuses.includes(s.status)) return false;
        if (branch !== 'all' && s.branch !== branch) return false;
        if (coach !== 'all' && s.coach !== coach) return false;
        if (level !== 'all' && s.currentLevel !== parseInt(level)) return false;
        return true;
    });
}

function updateExportPreviewCount() {
    const el = document.getElementById('exportMatchCount');
    if (!el) return;
    if (getExportSelectedStatuses().length === 0) {
        el.textContent = t('admin.export.selectStatus');
        return;
    }
    el.textContent = t('admin.export.matchCount', { count: getExportFilteredStudents().length });
}
window.updateExportPreviewCount = updateExportPreviewCount;

function exportStudentsExcel() {
    if (typeof XLSX === 'undefined') {
        showToast(t('admin.export.error'), 'error');
        return;
    }
    const statuses = getExportSelectedStatuses();
    if (statuses.length === 0) {
        showToast(t('admin.export.selectStatus'), 'error');
        return;
    }
    const includeContacts = !!document.getElementById('exportIncludeContacts')?.checked;
    const rows = getExportFilteredStudents();
    if (rows.length === 0) {
        showToast(t('admin.export.empty'), 'info');
        return;
    }

    const bName = (b) => (typeof i18n !== 'undefined' && i18n.translateBranchName)
        ? i18n.translateBranchName(b || '') : (b || '');
    // Fixed column order, restricted to the statuses actually selected.
    const STATUS_ORDER = ['active', 'frozen', 'left'].filter(s => statuses.includes(s));

    const sorted = [...rows].sort((a, b) => {
        const bc = bName(a.branch).localeCompare(bName(b.branch));
        if (bc) return bc;
        const cc = (a.coach || '').localeCompare(b.coach || '');
        if (cc) return cc;
        return (a.lastName || '').localeCompare(b.lastName || '');
    });

    const wb = XLSX.utils.book_new();

    // ---- Sheet 1: Summary (Branch × Coach) ----
    const summaryHeader = [t('admin.export.col.branch'), t('admin.export.col.coach')];
    STATUS_ORDER.forEach(st => summaryHeader.push(translateStatus(st)));
    summaryHeader.push(t('admin.export.col.total'));

    const groupMap = new Map();
    sorted.forEach(s => {
        const key = `${s.branch}||${s.coach}`;
        if (!groupMap.has(key)) groupMap.set(key, { branch: s.branch, coach: s.coach, counts: {} });
        const g = groupMap.get(key);
        g.counts[s.status] = (g.counts[s.status] || 0) + 1;
    });

    const summaryAoa = [summaryHeader];
    const grand = {};
    [...groupMap.values()].forEach(g => {
        const row = [bName(g.branch), g.coach || '—'];
        let total = 0;
        STATUS_ORDER.forEach(st => {
            const c = g.counts[st] || 0;
            row.push(c);
            total += c;
            grand[st] = (grand[st] || 0) + c;
        });
        row.push(total);
        summaryAoa.push(row);
    });
    const grandRow = [t('admin.export.grandTotal'), ''];
    let grandTotal = 0;
    STATUS_ORDER.forEach(st => { const c = grand[st] || 0; grandRow.push(c); grandTotal += c; });
    grandRow.push(grandTotal);
    summaryAoa.push(grandRow);

    const wsSummary = XLSX.utils.aoa_to_sheet(summaryAoa);
    wsSummary['!cols'] = [{ wch: 22 }, { wch: 24 }, ...STATUS_ORDER.map(() => ({ wch: 10 })), { wch: 10 }];
    XLSX.utils.book_append_sheet(wb, wsSummary, t('admin.export.sheet.summary'));

    // ---- Sheet 2: Roster ----
    const rosterHeader = [
        t('admin.export.col.num'),
        t('admin.export.col.lastName'),
        t('admin.export.col.firstName'),
        t('admin.export.col.age'),
        t('admin.export.col.branch'),
        t('admin.export.col.coach'),
        t('admin.export.col.level'),
        t('admin.export.col.razryad'),
        t('admin.export.col.status')
    ];
    if (includeContacts) {
        rosterHeader.push(t('admin.export.col.parentName'), t('admin.export.col.parentPhone'));
    }
    const rosterAoa = [rosterHeader];
    sorted.forEach((s, i) => {
        const row = [
            i + 1,
            s.lastName || '',
            s.firstName || '',
            (s.age != null && s.age !== '') ? s.age : '',
            bName(s.branch),
            s.coach || '',
            (s.currentLevel != null && s.currentLevel !== '') ? s.currentLevel : '',
            translateRazryad(s.razryad || 'None'),
            translateStatus(s.status)
        ];
        if (includeContacts) row.push(s.parentName || '', s.parentPhone || '');
        rosterAoa.push(row);
    });
    const wsRoster = XLSX.utils.aoa_to_sheet(rosterAoa);
    const rosterCols = [{ wch: 5 }, { wch: 18 }, { wch: 18 }, { wch: 6 }, { wch: 22 }, { wch: 24 }, { wch: 8 }, { wch: 10 }, { wch: 12 }];
    if (includeContacts) rosterCols.push({ wch: 22 }, { wch: 18 });
    wsRoster['!cols'] = rosterCols;
    XLSX.utils.book_append_sheet(wb, wsRoster, t('admin.export.sheet.roster'));

    // ---- Sheet 3: Totals (by branch, by coach) ----
    const totalsAoa = [];
    const statusHead = STATUS_ORDER.map(st => translateStatus(st));

    totalsAoa.push([t('admin.export.byBranch')]);
    totalsAoa.push([t('admin.export.col.branch'), ...statusHead, t('admin.export.col.total')]);
    const byBranch = new Map();
    sorted.forEach(s => {
        if (!byBranch.has(s.branch)) byBranch.set(s.branch, {});
        const c = byBranch.get(s.branch);
        c[s.status] = (c[s.status] || 0) + 1;
    });
    [...byBranch.entries()]
        .sort((a, b) => bName(a[0]).localeCompare(bName(b[0])))
        .forEach(([branch, counts]) => {
            let total = 0;
            const row = [bName(branch)];
            STATUS_ORDER.forEach(st => { const c = counts[st] || 0; row.push(c); total += c; });
            row.push(total);
            totalsAoa.push(row);
        });

    totalsAoa.push([]);
    totalsAoa.push([t('admin.export.byCoach')]);
    totalsAoa.push([t('admin.export.col.coach'), ...statusHead, t('admin.export.col.total')]);
    const byCoach = new Map();
    sorted.forEach(s => {
        const k = s.coach || '—';
        if (!byCoach.has(k)) byCoach.set(k, {});
        const c = byCoach.get(k);
        c[s.status] = (c[s.status] || 0) + 1;
    });
    [...byCoach.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .forEach(([coach, counts]) => {
            let total = 0;
            const row = [coach];
            STATUS_ORDER.forEach(st => { const c = counts[st] || 0; row.push(c); total += c; });
            row.push(total);
            totalsAoa.push(row);
        });

    const wsTotals = XLSX.utils.aoa_to_sheet(totalsAoa);
    wsTotals['!cols'] = [{ wch: 24 }, ...STATUS_ORDER.map(() => ({ wch: 10 })), { wch: 10 }];
    XLSX.utils.book_append_sheet(wb, wsTotals, t('admin.export.sheet.totals'));

    // ---- Filename ----
    const today = new Date();
    const dd = String(today.getDate()).padStart(2, '0');
    const mm = String(today.getMonth() + 1).padStart(2, '0');
    const yyyy = today.getFullYear();
    const filename = _sanitizeFilename(`chess-empire-students-${STATUS_ORDER.join('-')}-${yyyy}-${mm}-${dd}`) + '.xlsx';

    XLSX.writeFile(wb, filename);
    showToast(t('admin.export.success'), 'success');
    closeStudentExportModal();
}
window.exportStudentsExcel = exportStudentsExcel;

async function exportRatingsExcel() {
    const userRole = window.supabaseAuth?.getCurrentUserRole();
    const isAdmin = userRole?.role === 'admin';
    if (!userRole || (!isAdmin && userRole.can_manage_ratings !== true)) {
        showToast(t('admin.ratings.exportError'), 'error');
        return;
    }

    try {
        // Paginate client-side because PostgREST hard-caps responses
        // at db-max-rows=1000 (server-side). See ops/students-1000-row-cap-20260531.md.
        const PAGE = 1000;
        const HARD_CEILING = 50;
        const data = [];
        for (let page = 0; page < HARD_CEILING; page++) {
            const from = page * PAGE;
            const to   = from + PAGE - 1;
            const { data: chunk, error } = await window.supabaseClient
                .from('students')
                .select('first_name, last_name, status, student_current_ratings(rating, rating_date)')
                .in('status', ['active', 'frozen'])
                .range(from, to);
            if (error) throw error;
            if (!chunk || chunk.length === 0) break;
            data.push(...chunk);
            if (chunk.length < PAGE) break;
        }
        if (data.length === 0) {
            showToast(t('admin.ratings.exportEmpty'), 'info');
            return;
        }

        const rows = data
            .map(s => {
                const r = s.student_current_ratings?.[0];
                return r ? {
                    name: `${s.last_name || ''} ${s.first_name || ''}`.trim(),
                    rating: r.rating,
                    rating_date: r.rating_date
                } : null;
            })
            .filter(r => r && r.name && typeof r.rating === 'number')
            .sort((a, b) => b.rating - a.rating);

        if (rows.length === 0) {
            showToast(t('admin.ratings.exportEmpty'), 'info');
            return;
        }

        // Latest rating_date across the export — goes in B1 as a real Excel date.
        let latestDate = null;
        for (const r of rows) {
            if (r.rating_date && (!latestDate || r.rating_date > latestDate)) {
                latestDate = r.rating_date;
            }
        }
        const headerDate = latestDate ? new Date(latestDate + 'T00:00:00') : new Date();

        const aoa = [['Name', headerDate]];
        for (const r of rows) {
            aoa.push([r.name, r.rating]);
        }

        // cellDates: true keeps the Date object in cell.v (otherwise SheetJS
        // converts it to a numeric serial, and forcing .t='d' afterwards
        // breaks the writer because cell.v is no longer Date-typed).
        const ws = XLSX.utils.aoa_to_sheet(aoa, { cellDates: true });
        if (ws['B1']) {
            ws['B1'].t = 'd';
            ws['B1'].z = 'yyyy-mm-dd';
        }

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');

        const today = new Date();
        const dd = String(today.getDate()).padStart(2, '0');
        const mm = String(today.getMonth() + 1).padStart(2, '0');
        const yyyy = today.getFullYear();
        const filename = `Рейтинг ${dd}.${mm}.${yyyy}.xlsx`;

        XLSX.writeFile(wb, filename);
        showToast(t('admin.ratings.exportSuccess'), 'success');
    } catch (err) {
        console.error('Error exporting ratings:', err);
        showToast(t('admin.ratings.exportError'), 'error');
    }
}

// Export attendance to Excel
async function exportAttendanceExcel() {
    if (!attendanceCurrentBranch) {
        showToast(t('admin.attendance.selectBranchError'), 'error');
        return;
    }

    const branchObj = window.branches.find(b => b.name === attendanceCurrentBranch);
    if (!branchObj) return;

    try {
        // Create workbook
        const wb = XLSX.utils.book_new();

        // Get days in month
        const daysInMonth = new Date(attendanceCurrentYear, attendanceCurrentMonth + 1, 0).getDate();

        // Create header row
        const headers = [t('admin.table.student')];
        for (let day = 1; day <= daysInMonth; day++) {
            headers.push(day.toString());
        }
        headers.push('%');

        // Create data rows
        const data = [headers];

        attendanceCalendarData.forEach(student => {
            const row = [`${student.first_name} ${student.last_name}`];
            let presentCount = 0;
            let totalDays = 0;

            for (let day = 1; day <= daysInMonth; day++) {
                const dateStr = `${attendanceCurrentYear}-${String(attendanceCurrentMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
                const attendance = findAttendanceRecord(student.attendance, dateStr);

                if (attendance) {
                    totalDays++;
                    switch (attendance.status) {
                        case 'present':
                            row.push('V');
                            presentCount++;
                            break;
                        case 'absent':
                            row.push('X');
                            break;
                        case 'late':
                            row.push('L');
                            presentCount += 0.5;
                            break;
                        case 'excused':
                            row.push('E');
                            break;
                        default:
                            row.push('');
                    }
                } else {
                    row.push('');
                }
            }

            const rate = totalDays > 0 ? Math.round((presentCount / totalDays) * 100) : 0;
            row.push(`${rate}%`);

            data.push(row);
        });

        // Create worksheet
        const ws = XLSX.utils.aoa_to_sheet(data);

        // Add to workbook with schedule name
        const currentLang = (typeof i18n !== 'undefined' && i18n.getCurrentLanguage) ? i18n.getCurrentLanguage() : 'en';
        const scheduleNames = {
            'mon_wed': currentLang === 'ru' ? 'Пн-Ср' : 'Mon-Wed',
            'tue_thu': currentLang === 'ru' ? 'Вт-Чт' : 'Tue-Thu',
            'sat_sun': currentLang === 'ru' ? 'Сб-Вс' : 'Sat-Sun'
        };
        XLSX.utils.book_append_sheet(wb, ws, scheduleNames[attendanceCurrentSchedule]);

        // Generate filename
        const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        const filename = `attendance_${attendanceCurrentBranch}_${monthNames[attendanceCurrentMonth]}_${attendanceCurrentYear}.xlsx`;

        // Download
        XLSX.writeFile(wb, filename);

        showToast(t('admin.attendance.exportSuccess'), 'success');

    } catch (error) {
        console.error('Error exporting attendance:', error);
        showToast(t('admin.attendance.exportError'), 'error');
    }
}

// Handle file drop for attendance import
function setupAttendanceFileDrop() {
    const dropZone = document.getElementById('attendanceDropZone');
    const fileInput = document.getElementById('attendanceFileInput');

    if (!dropZone || !fileInput) return;

    dropZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropZone.classList.add('drag-over');
    });

    dropZone.addEventListener('dragleave', () => {
        dropZone.classList.remove('drag-over');
    });

    dropZone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropZone.classList.remove('drag-over');

        const files = e.dataTransfer.files;
        if (files.length > 0 && files[0].name.endsWith('.xlsx')) {
            fileInput.files = files;
            onAttendanceFileSelect();
        } else {
            showToast(t('admin.attendance.invalidFileType'), 'error');
        }
    });
}

// Handle file selection
async function onAttendanceFileSelect() {
    const fileInput = document.getElementById('attendanceFileInput');
    const fileNameDisplay = document.getElementById('attendanceFileName');
    const nextBtn = document.getElementById('importNextBtn');
    const branchSelect = document.getElementById('importBranchSelect');

    if (fileInput.files && fileInput.files.length > 0) {
        const file = fileInput.files[0];
        if (fileNameDisplay) {
            fileNameDisplay.textContent = file.name;
        }

        // Try to auto-detect branch from filename
        const detectedBranch = extractBranchFromFilename(file.name);
        if (detectedBranch && branchSelect) {
            // Check if the branch exists in the dropdown options
            const branchOption = Array.from(branchSelect.options).find(opt => opt.value === detectedBranch);
            if (branchOption) {
                branchSelect.value = detectedBranch;
                showToast(`Auto-selected branch: ${i18n.translateBranchName(detectedBranch)}`, 'success');
            }
        }

        // Parse the Excel file
        const success = await parseExcelFile(file);

        // Enable Next button only if file is parsed and branch is selected
        if (nextBtn && success && branchSelect && branchSelect.value) {
            nextBtn.disabled = false;
        }
    }
}

// Initialize attendance file drop zone when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
    setupAttendanceFileDrop();
});

// Close attendance search dropdown when clicking outside
document.addEventListener('click', function(event) {
    if (!attendanceSearchDropdownVisible) return;

    const dropdown = document.getElementById('attendanceSearchDropdown');
    const searchInput = document.getElementById('attendanceStudentSearch');

    // If click is outside dropdown and search input, close dropdown
    if (dropdown && searchInput &&
        !dropdown.contains(event.target) &&
        !searchInput.contains(event.target)) {
        dropdown.style.display = 'none';
        attendanceSearchDropdownVisible = false;
    }
});

// Close attendance search dropdown on Escape key
document.addEventListener('keydown', function(event) {
    if (event.key === 'Escape' && attendanceSearchDropdownVisible) {
        const dropdown = document.getElementById('attendanceSearchDropdown');
        if (dropdown) {
            dropdown.style.display = 'none';
        }
        attendanceSearchDropdownVisible = false;

        // Also clear the search input
        const searchInput = document.getElementById('attendanceStudentSearch');
        if (searchInput) {
            searchInput.value = '';
            searchInput.blur();
        }
    }
});

// Initialize attendance month navigation buttons
document.addEventListener('DOMContentLoaded', () => {
    const prevBtn = document.getElementById('attendancePrevMonthBtn');
    const nextBtn = document.getElementById('attendanceNextMonthBtn');

    if (prevBtn) {
        prevBtn.addEventListener('click', function(e) {
            e.preventDefault();
            e.stopPropagation();
            navigateMobileCalendar(-1);
        });
    }

    if (nextBtn) {
        nextBtn.addEventListener('click', function(e) {
            e.preventDefault();
            e.stopPropagation();
            navigateMobileCalendar(1);
        });
    }

    // Initialize month display
    updateAttendanceMonthDisplay();
});

// ===================================
// ACTIVITY LOG (AUDIT LOG) FUNCTIONS
// ===================================

// Activity log state
// ===================================

/**
 * Show Status History section
 */
function showStatusHistory() {
    showSection('statusHistory');
    loadStatusHistory();
}

/**
 * Load status history with filters
 */
async function loadStatusHistory() {
    try {
        const tbody = document.getElementById('statusHistoryTableBody');
        if (!tbody) return;

        // Show loading state
        tbody.innerHTML = `
            <tr>
                <td colspan="6" style="text-align: center; padding: 2rem; color: #94a3b8;">
                    <i data-lucide="loader" style="width: 24px; height: 24px; margin: 0 auto; animation: spin 1s linear infinite;"></i>
                    <p style="margin-top: 0.5rem;">${i18n.t('common.loading')}</p>
                </td>
            </tr>
        `;

        // Build filters
        const oldStatus = document.getElementById('statusHistoryOldStatusFilter')?.value || '';
        const newStatus = document.getElementById('statusHistoryNewStatusFilter')?.value || '';
        const dateFilter = document.getElementById('statusHistoryDateFilter')?.value || '30d';

        const filters = { limit: 100 };
        if (oldStatus) filters.oldStatus = oldStatus;
        if (newStatus) filters.newStatus = newStatus;

        // Calculate date range
        const now = new Date();
        if (dateFilter === '7d') {
            filters.fromDate = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
        } else if (dateFilter === '30d') {
            filters.fromDate = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();
        } else if (dateFilter === '90d') {
            filters.fromDate = new Date(now - 90 * 24 * 60 * 60 * 1000).toISOString();
        } else if (dateFilter === 'custom') {
            const fromInput = document.getElementById('statusHistoryFromDate');
            const toInput = document.getElementById('statusHistoryToDate');
            if (fromInput?.value && toInput?.value) {
                filters.fromDate = new Date(fromInput.value).toISOString();
                filters.toDate = new Date(toInput.value + 'T23:59:59').toISOString();
            } else {
                filters.fromDate = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();
            }
        }

        // Fetch status history
        const entries = await window.supabaseData.getStatusHistory(filters);

        // Render table
        if (entries.length === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="6" style="text-align: center; padding: 2rem; color: #94a3b8;">
                        <i data-lucide="inbox" style="width: 48px; height: 48px; margin: 0 auto 1rem;"></i>
                        <p>${i18n.t('admin.statusHistory.noEntries')}</p>
                    </td>
                </tr>
            `;
            lucide.createIcons();
        } else {
            tbody.innerHTML = entries.map(entry => {
                const timestamp = new Date(entry.changedAt).toLocaleString();
                const oldStatusBadge = entry.oldStatus ? getStatusBadge(entry.oldStatus) : getStatusBadge('new');
                const newStatusBadge = getStatusBadge(entry.newStatus);

                return `
                    <tr>
                        <td style="white-space: nowrap;">${timestamp}</td>
                        <td>${entry.studentName}</td>
                        <td>${entry.studentBranch || '—'}</td>
                        <td>${oldStatusBadge}</td>
                        <td>${newStatusBadge}</td>
                        <td>${entry.changedByEmail}</td>
                    </tr>
                `;
            }).join('');
            lucide.createIcons();
        }
    } catch (error) {
        console.error('Error loading status history:', error);
        const tbody = document.getElementById('statusHistoryTableBody');
        if (tbody) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="6" style="text-align: center; padding: 2rem; color: #dc2626;">
                        <i data-lucide="alert-circle" style="width: 48px; height: 48px; margin: 0 auto 1rem;"></i>
                        <p>${i18n.t('common.error')}: ${error.message}</p>
                    </td>
                </tr>
            `;
            lucide.createIcons();
        }
    }
}

/**
 * Get badge HTML for status
 */
function getStatusBadge(status) {
    const styles = {
        'active': 'background: #dcfce7; color: #15803d;',
        'frozen': 'background: #dbeafe; color: #1e40af;',
        'trial': 'background: #fef3c7; color: #92400e;',
        'left': 'background: #fee2e2; color: #991b1b;',
        'graduated': 'background: #f3e8ff; color: #6b21a8;',
        'inactive': 'background: #f1f5f9; color: #475569;',
        'new': 'background: #fef3c7; color: #92400e;'
    };
    const style = styles[status] || '';
    const label = (i18n && i18n.translateStatus) ? i18n.translateStatus(status, 'badge') : status;
    const icon = status === 'new' ? '✨ ' : '';
    return `<span style="display: inline-flex; align-items: center; padding: 0.25rem 0.75rem; border-radius: 9999px; font-size: 0.75rem; font-weight: 500; ${style}">${icon}${label}</span>`;
}

/**
 * Refresh status history
 */
function refreshStatusHistory() {
    loadStatusHistory();
}

/**
 * Filter status history
 */
function filterStatusHistory() {
    loadStatusHistory();
}

/**
 * Toggle custom date picker for Status History
 */
function toggleStatusHistoryCustomDates() {
    const select = document.getElementById('statusHistoryDateFilter');
    const picker = document.getElementById('statusHistoryCustomDates');
    if (!select || !picker) return;
    if (select.value === 'custom') {
        picker.style.display = 'block';
        const today = new Date().toISOString().split('T')[0];
        const monthAgo = new Date(); monthAgo.setMonth(monthAgo.getMonth() - 1);
        document.getElementById('statusHistoryFromDate').value = document.getElementById('statusHistoryFromDate').value || monthAgo.toISOString().split('T')[0];
        document.getElementById('statusHistoryToDate').value = document.getElementById('statusHistoryToDate').value || today;
        if (lucide && lucide.createIcons) lucide.createIcons();
    } else {
        picker.style.display = 'none';
        filterStatusHistory();
    }
}

/**
 * Apply custom dates for Status History
 */
function applyStatusHistoryCustomDates() {
    filterStatusHistory();
}

// ===================================
// USER SESSIONS FUNCTIONS
// ===================================

/**
 * Show User Sessions section
 */
function showSessions() {
    showSection('sessions');
    loadSessionUsers(); // Populate user dropdown first
    loadSessions();      // Then load session data
}

/**
 * Load user sessions with filters and stats
 */
async function loadSessions() {
    try {
        const tbody = document.getElementById('sessionsTableBody');
        if (!tbody) return;

        // Show loading state
        tbody.innerHTML = `
            <tr>
                <td colspan="7" style="text-align: center; padding: 2rem; color: #94a3b8;">
                    <i data-lucide="loader" style="width: 24px; height: 24px; margin: 0 auto; animation: spin 1s linear infinite;"></i>
                    <p style="margin-top: 0.5rem;">${i18n.t('common.loading')}</p>
                </td>
            </tr>
        `;

        // Build filters
        const status = document.getElementById('sessionsStatusFilter')?.value || '';
        const deviceType = document.getElementById('sessionsDeviceFilter')?.value || '';
        const userFilter = document.getElementById('sessionsUserFilter')?.value || '';
        const dateFilter = document.getElementById('sessionsDateFilter')?.value || '7d';

        const filters = { limit: 50 };
        if (status) filters.status = status;
        if (deviceType) filters.deviceType = deviceType;
        if (userFilter) filters.userEmail = userFilter;

        // Calculate date range
        const now = new Date();
        if (dateFilter === '24h') {
            filters.fromDate = new Date(now - 24 * 60 * 60 * 1000).toISOString();
        } else if (dateFilter === '7d') {
            filters.fromDate = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
        } else if (dateFilter === '30d') {
            filters.fromDate = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();
        } else if (dateFilter === 'custom') {
            const fromInput = document.getElementById('sessionsFromDate');
            const toInput = document.getElementById('sessionsToDate');
            if (fromInput?.value && toInput?.value) {
                filters.fromDate = new Date(fromInput.value).toISOString();
                filters.toDate = new Date(toInput.value + 'T23:59:59').toISOString();
            } else {
                filters.fromDate = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();
            }
        }

        // Fetch sessions and stats in parallel
        const [sessions, stats] = await Promise.all([
            window.supabaseData.getUserSessions(filters),
            window.supabaseData.getSessionStats(filters.fromDate, filters.toDate)
        ]);

        // Update stats cards
        if (stats) {
            document.getElementById('sessionsTotalCount').textContent = stats.totalSessions || 0;
            document.getElementById('sessionsUniqueUsers').textContent = stats.uniqueUsers || 0;
            document.getElementById('sessionsAvgDuration').textContent = stats.avgSessionDurationMinutes ? `${stats.avgSessionDurationMinutes} min` : '—';
            const activeCount = sessions.filter(s => s.status === 'active').length;
            document.getElementById('sessionsActiveCount').textContent = activeCount;
        }

        // Render table
        if (sessions.length === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="7" style="text-align: center; padding: 2rem; color: #94a3b8;">
                        <i data-lucide="inbox" style="width: 48px; height: 48px; margin: 0 auto 1rem;"></i>
                        <p>${i18n.t('admin.sessions.noSessions')}</p>
                    </td>
                </tr>
            `;
            lucide.createIcons();
        } else {
            tbody.innerHTML = sessions.map(session => {
                const loginTime = new Date(session.loginAt).toLocaleString();
                const duration = session.sessionDurationMinutes ? `${session.sessionDurationMinutes} min` : '—';
                const statusBadge = getSessionStatusBadge(session.status);
                const deviceInfo = `${session.deviceType || '—'}`;
                const browserInfo = session.browser ? `${session.browser} ${session.browserVersion || ''}` : '—';
                const osInfo = session.os ? `${session.os} ${session.osVersion || ''}` : '—';

                return `
                    <tr>
                        <td>${session.userEmail}</td>
                        <td style="white-space: nowrap;">${loginTime}</td>
                        <td>${duration}</td>
                        <td>${deviceInfo}</td>
                        <td>${browserInfo}</td>
                        <td>${osInfo}</td>
                        <td>${statusBadge}</td>
                    </tr>
                `;
            }).join('');
            lucide.createIcons();
        }
    } catch (error) {
        console.error('Error loading sessions:', error);
        const tbody = document.getElementById('sessionsTableBody');
        if (tbody) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="7" style="text-align: center; padding: 2rem; color: #dc2626;">
                        <i data-lucide="alert-circle" style="width: 48px; height: 48px; margin: 0 auto 1rem;"></i>
                        <p>${i18n.t('common.error')}: ${error.message}</p>
                    </td>
                </tr>
            `;
            lucide.createIcons();
        }
    }
}

/**
 * Populate the user filter dropdown with unique users from sessions
 */
async function loadSessionUsers() {
    try {
        const userSelect = document.getElementById('sessionsUserFilter');
        if (!userSelect) return;

        // Get all sessions (with reasonable date limit to avoid huge queries)
        const sessions = await window.supabaseData.getUserSessions({
            fromDate: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString(), // Last 90 days
            limit: 1000
        });

        if (!sessions || sessions.length === 0) return;

        // Extract unique user emails
        const uniqueUsers = [...new Set(sessions.map(s => s.userEmail))].sort();

        // Clear existing options except "All Users"
        userSelect.innerHTML = '<option value="">All Users</option>';

        // Add user options
        uniqueUsers.forEach(email => {
            const option = document.createElement('option');
            option.value = email;
            option.textContent = email;
            userSelect.appendChild(option);
        });
    } catch (error) {
        console.error('Error loading session users:', error);
    }
}

/**
 * Get badge HTML for session status
 */
function getSessionStatusBadge(status) {
    const badges = {
        'active': '<span style="display: inline-flex; align-items: center; padding: 0.25rem 0.75rem; border-radius: 9999px; font-size: 0.75rem; font-weight: 500; background: #dcfce7; color: #15803d;">Active</span>',
        'logged_out': '<span style="display: inline-flex; align-items: center; padding: 0.25rem 0.75rem; border-radius: 9999px; font-size: 0.75rem; font-weight: 500; background: #f1f5f9; color: #475569;">Logged Out</span>',
        'expired': '<span style="display: inline-flex; align-items: center; padding: 0.25rem 0.75rem; border-radius: 9999px; font-size: 0.75rem; font-weight: 500; background: #fee2e2; color: #991b1b;">Expired</span>'
    };
    return badges[status] || status;
}

/**
 * Refresh sessions
 */
function refreshSessions() {
    loadSessions();
}

/**
 * Filter sessions
 */
function filterSessions() {
    loadSessions();
}

/**
 * Toggle custom date picker for Sessions
 */
function toggleSessionsCustomDates() {
    const select = document.getElementById('sessionsDateFilter');
    const picker = document.getElementById('sessionsCustomDates');
    if (!select || !picker) return;
    if (select.value === 'custom') {
        picker.style.display = 'block';
        const today = new Date().toISOString().split('T')[0];
        const monthAgo = new Date(); monthAgo.setMonth(monthAgo.getMonth() - 1);
        document.getElementById('sessionsFromDate').value = document.getElementById('sessionsFromDate').value || monthAgo.toISOString().split('T')[0];
        document.getElementById('sessionsToDate').value = document.getElementById('sessionsToDate').value || today;
        if (lucide && lucide.createIcons) lucide.createIcons();
    } else {
        picker.style.display = 'none';
        filterSessions();
    }
}

/**
 * Apply custom dates for Sessions
 */
function applySessionsCustomDates() {
    filterSessions();
}

// ============================================
// USER ACTIVITY ANALYTICS FUNCTIONS
// ============================================

/**
 * Current activity period (day, week, month, 2months, custom)
 */
let currentActivityPeriod = 'day';
let customActivityFromDate = null;
let customActivityToDate = null;

/**
 * Current selected user email
 */
let currentActivityUser = null;

/**
 * Show User Activity section
 */
function showUserActivity() {
    showSection('userActivity');
    loadUserActivityUsers(); // Load users for dropdown
    clearActivityData(); // Clear any previous data
}

/**
 * Clear activity data when no user selected
 */
function clearActivityData() {
    // Clear summary cards
    document.getElementById('lastSessionDate').textContent = '-';
    document.getElementById('lastSessionDuration').textContent = '-';
    document.getElementById('sessions30d').textContent = '0';
    document.getElementById('actions30d').textContent = '0';
    document.getElementById('avgDuration').textContent = '0min';

    // Clear activity stats table
    const statsTableBody = document.getElementById('activityStatsTableBody');
    if (statsTableBody) {
        statsTableBody.innerHTML = `
            <tr>
                <td colspan="6" style="text-align: center; padding: 2rem; color: #94a3b8;">
                    <i data-lucide="user-x" style="width: 24px; height: 24px; margin: 0 auto;"></i>
                    <p style="margin-top: 0.5rem;">${i18n.t('admin.userActivity.selectUserFirst')}</p>
                </td>
            </tr>
        `;
    }

    // Clear session history table
    const historyTableBody = document.getElementById('sessionHistoryTableBody');
    if (historyTableBody) {
        historyTableBody.innerHTML = `
            <tr>
                <td colspan="5" style="text-align: center; padding: 2rem; color: #94a3b8;">
                    <i data-lucide="user-x" style="width: 24px; height: 24px; margin: 0 auto;"></i>
                    <p style="margin-top: 0.5rem;">${i18n.t('admin.userActivity.selectUserFirst')}</p>
                </td>
            </tr>
        `;
    }
}

/**
 * Load admin and coach users for the dropdown
 */
async function loadUserActivityUsers() {
    try {
        const select = document.getElementById('userActivityUserSelect');
        if (!select) return;

        const currentUserEmail = sessionStorage.getItem('userEmail');
        const userRole = window.supabaseAuth ? window.supabaseAuth.getCurrentUserRole() : null;
        const isAdmin = userRole && userRole.role === 'admin';

        if (isAdmin) {
            // Admins see all users in dropdown
            const users = await supabaseData.getAdminAndCoachUsers();
            select.innerHTML = `<option value="" data-i18n="admin.userActivity.selectUserPlaceholder">Select a user...</option>`;
            users.forEach(user => {
                const displayName = user.role === 'coach'
                    ? `${user.first_name || ''} ${user.last_name || ''} (${user.email})`
                    : `Admin (${user.email})`;
                select.innerHTML += `<option value="${user.email}">${displayName}</option>`;
            });
            select.addEventListener('change', onUserActivityUserChange);
        } else {
            // Coaches only see their own activity - hide dropdown, auto-load
            select.innerHTML = `<option value="${currentUserEmail}">My Activity (${currentUserEmail})</option>`;
            select.disabled = true;
            currentActivityUser = currentUserEmail;
            loadUserActivityData(currentUserEmail);
        }
    } catch (error) {
        console.error('Error loading users for activity:', error);
    }
}

/**
 * Handle user selection change
 */
async function onUserActivityUserChange() {
    const select = document.getElementById('userActivityUserSelect');
    if (!select) return;

    currentActivityUser = select.value;

    if (!currentActivityUser) {
        clearActivityData();
        return;
    }

    // Load all activity data for the selected user
    await Promise.all([
        loadUserSummary(),
        loadUserActivityStats(),
        loadUserSessionHistory()
    ]);
}

/**
 * Load user summary statistics
 */
async function loadUserSummary() {
    if (!currentActivityUser) return;

    try {
        const summary = await supabaseData.getUserSummary(currentActivityUser);
        
        // Update summary cards
        const lastSessionDate = document.getElementById('lastSessionDate');
        const lastSessionDuration = document.getElementById('lastSessionDuration');
        const sessions30d = document.getElementById('sessions30d');
        const actions30d = document.getElementById('actions30d');
        const avgDuration = document.getElementById('avgDuration');

        if (summary && summary.length > 0) {
            const data = summary[0];

            // Last session
            if (data.last_session_date) {
                const date = new Date(data.last_session_date);
                lastSessionDate.textContent = date.toLocaleDateString();
                lastSessionDuration.textContent = data.last_session_duration_minutes 
                    ? `${data.last_session_duration_minutes}min` 
                    : 'Active';
            } else {
                lastSessionDate.textContent = 'Never';
                lastSessionDuration.textContent = '-';
            }

            // 30-day stats
            sessions30d.textContent = data.total_sessions_30d || '0';
            actions30d.textContent = data.total_actions_30d || '0';
            avgDuration.textContent = data.avg_session_duration_30d 
                ? `${data.avg_session_duration_30d}min` 
                : '0min';
        } else {
            // No data
            lastSessionDate.textContent = 'Never';
            lastSessionDuration.textContent = '-';
            sessions30d.textContent = '0';
            actions30d.textContent = '0';
            avgDuration.textContent = '0min';
        }
    } catch (error) {
        console.error('Error loading user summary:', error);
    }
}

/**
 * Load user activity statistics for the current period
 */
async function loadUserActivityStats() {
    if (!currentActivityUser) return;

    try {
        const statsTableBody = document.getElementById('activityStatsTableBody');
        if (!statsTableBody) return;

        // Show loading
        statsTableBody.innerHTML = `
            <tr>
                <td colspan="6" style="text-align: center; padding: 2rem; color: #94a3b8;">
                    <i data-lucide="loader" style="width: 24px; height: 24px; margin: 0 auto; animation: spin 1s linear infinite;"></i>
                    <p style="margin-top: 0.5rem;">${i18n.t('common.loading')}</p>
                </td>
            </tr>
        `;

        // Calculate date range based on current period
        const { fromDate, toDate } = getActivityDateRange(currentActivityPeriod);

        // Get activity stats
        const stats = await supabaseData.getUserActivityStats(currentActivityUser, fromDate.toISOString(), toDate.toISOString());

        if (stats && stats.length > 0) {
            statsTableBody.innerHTML = '';
            stats.forEach(stat => {
                const row = document.createElement('tr');
                row.innerHTML = `
                    <td>${new Date(stat.activity_date).toLocaleDateString()}</td>
                    <td><span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-blue-100 text-blue-800">${stat.session_count}</span></td>
                    <td><span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-800">${stat.crud_create_count}</span></td>
                    <td><span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-yellow-100 text-yellow-800">${stat.crud_update_count}</span></td>
                    <td><span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-800">${stat.crud_delete_count}</span></td>
                    <td><span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-800">${stat.total_actions}</span></td>
                `;
                statsTableBody.appendChild(row);
            });
        } else {
            statsTableBody.innerHTML = `
                <tr>
                    <td colspan="6" style="text-align: center; padding: 2rem; color: #94a3b8;">
                        <i data-lucide="calendar-x" style="width: 24px; height: 24px; margin: 0 auto;"></i>
                        <p style="margin-top: 0.5rem;">${i18n.t('admin.userActivity.noActivityData')}</p>
                    </td>
                </tr>
            `;
        }

        // Re-render icons
        if (typeof lucide !== 'undefined' && lucide.createIcons) {
            lucide.createIcons();
        }
    } catch (error) {
        console.error('Error loading activity stats:', error);
        const statsTableBody = document.getElementById('activityStatsTableBody');
        if (statsTableBody) {
            statsTableBody.innerHTML = `
                <tr>
                    <td colspan="6" style="text-align: center; padding: 2rem; color: #ef4444;">
                        <i data-lucide="alert-circle" style="width: 24px; height: 24px; margin: 0 auto;"></i>
                        <p style="margin-top: 0.5rem;">Error loading activity data</p>
                    </td>
                </tr>
            `;
        }
    }
}

/**
 * Load user session history
 */
async function loadUserSessionHistory() {
    if (!currentActivityUser) return;

    try {
        const historyTableBody = document.getElementById('sessionHistoryTableBody');
        if (!historyTableBody) return;

        // Show loading
        historyTableBody.innerHTML = `
            <tr>
                <td colspan="5" style="text-align: center; padding: 2rem; color: #94a3b8;">
                    <i data-lucide="loader" style="width: 24px; height: 24px; margin: 0 auto; animation: spin 1s linear infinite;"></i>
                    <p style="margin-top: 0.5rem;">${i18n.t('common.loading')}</p>
                </td>
            </tr>
        `;

        // Get recent sessions for this user
        const sessions = await supabaseData.getUserSessions(currentActivityUser);

        if (sessions && sessions.length > 0) {
            historyTableBody.innerHTML = '';
            sessions.forEach(session => {
                const row = document.createElement('tr');
                const loginTime = new Date(session.login_at);
                const duration = session.session_duration_minutes ? `${session.session_duration_minutes}min` : 'Active';
                const device = session.device_type ? `${session.device_type} (${session.browser || 'Unknown'})` : 'Unknown';
                
                row.innerHTML = `
                    <td>${loginTime.toLocaleString()}</td>
                    <td>${duration}</td>
                    <td>${device}</td>
                    <td><span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-blue-100 text-blue-800">${session.actions_count || 0}</span></td>
                    <td>
                        <button class="btn btn-sm btn-secondary" onclick="showSessionActions('${session.id}')">
                            <i data-lucide="eye" style="width: 16px; height: 16px;"></i>
                            View Actions
                        </button>
                    </td>
                `;
                historyTableBody.appendChild(row);
            });
        } else {
            // No sessions — show fallback with "View All Actions" button
            historyTableBody.innerHTML = `
                <tr>
                    <td colspan="5" style="text-align: center; padding: 2rem; color: #94a3b8;">
                        <i data-lucide="calendar-x" style="width: 24px; height: 24px; margin: 0 auto;"></i>
                        <p style="margin-top: 0.5rem;">No session history found (session tracking starts from first login after Feb 13, 2026)</p>
                        <button class="btn btn-sm btn-secondary" style="margin-top: 0.75rem;" onclick="showAllUserActions()">
                            <i data-lucide="list" style="width: 16px; height: 16px;"></i>
                            View All Actions (from audit log)
                        </button>
                    </td>
                </tr>
            `;
        }

        // Re-render icons
        if (typeof lucide !== 'undefined' && lucide.createIcons) {
            lucide.createIcons();
        }
    } catch (error) {
        console.error('Error loading session history:', error);
    }
}

/**
 * Set activity period filter
 */
function setActivityPeriod(period) {
    // Update active button
    document.querySelectorAll('.period-btn').forEach(btn => btn.classList.remove('active'));
    document.querySelector(`.period-btn[data-period="${period}"]`).classList.add('active');
    
    currentActivityPeriod = period;

    // Toggle custom date range picker
    const customPicker = document.getElementById('customDateRange');
    if (customPicker) {
        if (period === 'custom') {
            customPicker.style.display = 'block';
            // Set defaults: 2 months ago to today
            const today = new Date().toISOString().split('T')[0];
            const twoMonthsAgo = new Date();
            twoMonthsAgo.setMonth(twoMonthsAgo.getMonth() - 2);
            document.getElementById('activityFromDate').value = document.getElementById('activityFromDate').value || twoMonthsAgo.toISOString().split('T')[0];
            document.getElementById('activityToDate').value = document.getElementById('activityToDate').value || today;
            if (lucide && lucide.createIcons) lucide.createIcons();
            return; // Don't reload until Apply is clicked
        } else {
            customPicker.style.display = 'none';
        }
    }

    // Reload activity stats with new period
    if (currentActivityUser) {
        loadUserActivityStats();
    }
}

/**
 * Apply custom date range for user activity
 */
function applyCustomDateRange() {
    const from = document.getElementById('activityFromDate').value;
    const to = document.getElementById('activityToDate').value;
    if (!from || !to) return;
    customActivityFromDate = new Date(from);
    customActivityToDate = new Date(to + 'T23:59:59');
    currentActivityPeriod = 'custom';
    if (currentActivityUser) {
        loadUserActivityStats();
    }
}

/**
 * Get date range for activity period
 */
function getActivityDateRange(period) {
    const now = new Date();
    let fromDate = new Date();

    switch (period) {
        case 'day':
            fromDate.setHours(0, 0, 0, 0);
            break;
        case 'week':
            fromDate.setDate(now.getDate() - 7);
            break;
        case 'month':
            fromDate.setMonth(now.getMonth() - 1);
            break;
        case '2months':
            fromDate.setMonth(now.getMonth() - 2);
            break;
        case 'custom':
            if (customActivityFromDate && customActivityToDate) {
                return { fromDate: customActivityFromDate, toDate: customActivityToDate };
            }
            // Fallback to 2 months
            fromDate.setMonth(now.getMonth() - 2);
            break;
        default:
            fromDate.setDate(now.getDate() - 1);
    }

    return { fromDate, toDate: now };
}

/**
 * Show session actions in modal
 */
async function showSessionActions(sessionId) {
    try {
        const modal = document.getElementById('sessionActionsModal');
        const tableBody = document.getElementById('sessionActionsTableBody');
        
        if (!modal || !tableBody) return;

        // Show modal
        modal.classList.add('active');
        
        // Show loading
        tableBody.innerHTML = `
            <tr>
                <td colspan="5" style="text-align: center; padding: 2rem; color: #94a3b8;">
                    <i data-lucide="loader" style="width: 24px; height: 24px; margin: 0 auto; animation: spin 1s linear infinite;"></i>
                    <p style="margin-top: 0.5rem;">${i18n.t('common.loading')}</p>
                </td>
            </tr>
        `;

        // Load session actions
        const actions = await supabaseData.getUserSessionWithActions(sessionId);

        if (actions && actions.length > 0) {
            tableBody.innerHTML = '';
            actions.forEach(action => {
                const row = document.createElement('tr');
                const timestamp = new Date(action.changed_at);
                const change = action.field_name 
                    ? `${action.old_value || ''} → ${action.new_value || ''}`
                    : action.action === 'CREATE' ? 'Created' : action.action === 'DELETE' ? 'Deleted' : '';

                row.innerHTML = `
                    <td>${timestamp.toLocaleString()}</td>
                    <td><span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-blue-100 text-blue-800">${action.entity_type}</span></td>
                    <td><span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${getActionBadgeClass(action.action)}">${action.action}</span></td>
                    <td>${action.field_name || '-'}</td>
                    <td style="max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${change}</td>
                `;
                tableBody.appendChild(row);
            });
        } else {
            tableBody.innerHTML = `
                <tr>
                    <td colspan="5" style="text-align: center; padding: 2rem; color: #94a3b8;">
                        <i data-lucide="activity" style="width: 24px; height: 24px; margin: 0 auto;"></i>
                        <p style="margin-top: 0.5rem;">No actions recorded for this session</p>
                    </td>
                </tr>
            `;
        }

        // Re-render icons
        if (typeof lucide !== 'undefined' && lucide.createIcons) {
            lucide.createIcons();
        }
    } catch (error) {
        console.error('Error loading session actions:', error);
    }
}

/**
 * Close session actions modal
 */
function closeSessionActionsModal(event) {
    const modal = document.getElementById('sessionActionsModal');
    if (!modal) return;

    // Only close if clicked outside modal content or on close button
    if (!event || event.target === modal || event.target.closest('.modal-close')) {
        modal.classList.remove('active');
    }
}

/**
 * Get CSS class for action badge
 */
function getActionBadgeClass(action) {
    const classes = {
        'CREATE': 'bg-green-100 text-green-800',
        'UPDATE': 'bg-yellow-100 text-yellow-800',
        'DELETE': 'bg-red-100 text-red-800'
    };
    return classes[action] || 'bg-gray-100 text-gray-800';
}

/**
 * Show all actions for a user (fallback when no sessions exist)
 * Uses the current activity period to determine date range
 */
async function showAllUserActions() {
    if (!currentActivityUser) return;
    
    try {
        const modal = document.getElementById('sessionActionsModal');
        const tableBody = document.getElementById('sessionActionsTableBody');
        const modalTitle = document.querySelector('#sessionActionsModal .modal-header h2, #sessionActionsModal h2');
        
        if (!modal || !tableBody) return;

        // Update title to show it's all actions
        if (modalTitle) {
            modalTitle.textContent = `All Actions — ${currentActivityUser}`;
        }

        modal.classList.add('active');
        
        tableBody.innerHTML = `
            <tr>
                <td colspan="5" style="text-align: center; padding: 2rem; color: #94a3b8;">
                    <i data-lucide="loader" style="width: 24px; height: 24px; margin: 0 auto; animation: spin 1s linear infinite;"></i>
                    <p style="margin-top: 0.5rem;">Loading...</p>
                </td>
            </tr>
        `;

        // Use current period for date range
        const { fromDate, toDate } = getActivityDateRange(currentActivityPeriod || '2months');

        const { data: actions, error } = await window.supabaseClient
            .rpc('get_user_actions_by_date', {
                p_user_email: currentActivityUser,
                p_from_date: fromDate.toISOString(),
                p_to_date: toDate.toISOString()
            });

        if (error) {
            console.error('Error loading user actions:', error);
            tableBody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:#ef4444;">Error loading actions</td></tr>`;
            return;
        }

        if (actions && actions.length > 0) {
            tableBody.innerHTML = '';
            actions.forEach(action => {
                const row = document.createElement('tr');
                const timestamp = new Date(action.changed_at);
                const change = action.field_name 
                    ? `${action.old_value || ''} → ${action.new_value || ''}`
                    : action.action === 'CREATE' ? 'Created' : action.action === 'DELETE' ? 'Deleted' : '';

                row.innerHTML = `
                    <td>${timestamp.toLocaleString()}</td>
                    <td><span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-blue-100 text-blue-800">${action.entity_type}</span></td>
                    <td><span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${getActionBadgeClass(action.action)}">${action.action}</span></td>
                    <td>${action.field_name || '-'}</td>
                    <td style="max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${change}</td>
                `;
                tableBody.appendChild(row);
            });
        } else {
            tableBody.innerHTML = `<tr><td colspan="5" style="text-align:center;padding:2rem;color:#94a3b8;">No actions found in this period</td></tr>`;
        }

        if (typeof lucide !== 'undefined' && lucide.createIcons) {
            lucide.createIcons();
        }
    } catch (error) {
        console.error('Error in showAllUserActions:', error);
    }
}

/**
 * Refresh user activity data
 */
function refreshUserActivity() {
    if (currentActivityUser) {
        onUserActivityUserChange();
    }
}
// ==========================================
// COACH ACTIVITY TRACKER
// ==========================================

let caOffset = 0;
const caLimit = 100;
let caAllEntries = [];
let caCoaches = [];
let caStudentsCache = {};
let caInitialized = false;

function showCoachActivity() {
    showSection('coachActivity');
}

// Coach Performance dashboard — toggles the .content-section.hidden contract
// for #section-coach-kpi and hands off rendering to window.initCoachKpi.
function showCoachPerformance(event) {
    if (event && typeof event.preventDefault === 'function') {
        event.preventDefault();
    }

    document.querySelectorAll('.content-section').forEach(s => {
        s.classList.remove('active');
    });

    const section = document.getElementById('section-coach-kpi');
    if (section) {
        section.classList.remove('hidden');
        section.classList.add('active');
    }

    document.querySelectorAll('.nav-item').forEach(item => item.classList.remove('active'));
    const menuItem = document.getElementById('menuCoachPerformance');
    if (menuItem) menuItem.classList.add('active');

    // Keep the mobile "More" tab highlighted when entering from the More menu.
    document.querySelectorAll('.mobile-nav-item').forEach(i => i.classList.remove('active'));
    const moreBtn = document.querySelector('.mobile-nav-item[data-section="settings"]');
    if (moreBtn) moreBtn.classList.add('active');

    if (typeof updateMobileHeaderTitle === 'function') {
        updateMobileHeaderTitle('coachKpi');
    }

    history.pushState({ section: 'coach-kpi' }, '', '#coach-kpi');

    const userRole = window.supabaseAuth ? window.supabaseAuth.getCurrentUserRole() : null;
    const roleInfo = {
        isAdmin: !!(userRole && userRole.role === 'admin'),
        isCoach: !!(userRole && userRole.role === 'coach'),
        coachId: (userRole && userRole.coachId) || null
    };

    if (typeof window.initCoachKpi === 'function') {
        window.initCoachKpi(roleInfo, window.supabaseClient);
    }

    if (typeof lucide !== 'undefined') lucide.createIcons();
    if (typeof i18n !== 'undefined' && typeof i18n.applyTranslations === 'function') {
        i18n.applyTranslations();
    }
}

async function initCoachActivity() {
    if (!caInitialized) {
        await loadCaUsers();
        caInitialized = true;
    }
    loadCoachActivity();
}

async function loadCaUsers() {
    try {
        // Fetch all unique changed_by_email values from audit_log
        const { data, error } = await window.supabaseClient
            .from('audit_log')
            .select('changed_by_email');
        if (!error && data) {
            const uniqueEmails = [...new Set(data.map(r => r.changed_by_email).filter(Boolean))].sort();
            // Also load coaches for name resolution
            const { data: coachData } = await window.supabaseClient
                .from('coaches')
                .select('id, first_name, last_name, email');
            caCoaches = coachData || [];

            const sel = document.getElementById('caCoachFilter');
            if (sel) {
                sel.innerHTML = '<option value="all">' + (window.t ? window.t('common.all') : 'All') + '</option>';
                uniqueEmails.forEach(email => {
                    const coach = caCoaches.find(c => c.email === email);
                    if (!coach) return; // Skip non-coach emails (admin accounts etc.)
                    const opt = document.createElement('option');
                    opt.value = email;
                    opt.textContent = `${coach.first_name} ${coach.last_name}`;
                    sel.appendChild(opt);
                });
            }
        }
    } catch (e) {
        console.error('Error loading users for activity:', e);
    }
}

function onCaDateFilterChange() {
    const val = document.getElementById('caDateFilter').value;
    const customGroup = document.getElementById('caCustomDateGroup');
    const customToGroup = document.getElementById('caCustomDateToGroup');
    if (val === 'custom') {
        customGroup.style.display = '';
        customToGroup.style.display = '';
    } else {
        customGroup.style.display = 'none';
        customToGroup.style.display = 'none';
    }
    loadCoachActivity();
}

function getCaDateRange() {
    const val = document.getElementById('caDateFilter').value;
    const now = new Date();
    if (val === '1d') {
        const from = new Date(now);
        from.setDate(from.getDate() - 1);
        return { from: from.toISOString(), to: now.toISOString() };
    } else if (val === '7d') {
        const from = new Date(now);
        from.setDate(from.getDate() - 7);
        return { from: from.toISOString(), to: now.toISOString() };
    } else if (val === '30d') {
        const from = new Date(now);
        from.setDate(from.getDate() - 30);
        return { from: from.toISOString(), to: now.toISOString() };
    } else {
        const fromVal = document.getElementById('caDateFrom').value;
        const toVal = document.getElementById('caDateTo').value;
        return {
            from: fromVal ? new Date(fromVal).toISOString() : null,
            to: toVal ? new Date(toVal + 'T23:59:59').toISOString() : null
        };
    }
}

async function loadCoachActivity() {
    caOffset = 0;
    caAllEntries = [];
    await fetchCoachActivityPage();
}

function refreshCoachActivity() {
    loadCoachActivity();
}

async function fetchCoachActivityPage() {
    const tbody = document.getElementById('caTableBody');
    if (caOffset === 0) {
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:2rem;color:#94a3b8;"><i data-lucide="loader" style="width:24px;height:24px;animation:spin 1s linear infinite;"></i></td></tr>';
        lucide.createIcons();
    }

    try {
        const dateRange = getCaDateRange();
        const coachFilter = document.getElementById('caCoachFilter').value;

        // Build query - show all users (unified activity log)
        let query = window.supabaseClient
            .from('audit_log')
            .select('*', { count: 'exact' });

        // User filter
        if (coachFilter !== 'all') {
            query = query.eq('changed_by_email', coachFilter);
        }

        // Entity type filter
        const entityFilter = document.getElementById('caEntityFilter')?.value || 'all';
        if (entityFilter !== 'all') {
            query = query.eq('entity_type', entityFilter);
        }

        // Action type filter
        const actionFilter = document.getElementById('caActionFilter')?.value || 'all';
        if (actionFilter !== 'all') {
            query = query.eq('action', actionFilter);
        }

        // Field name filter
        const fieldFilter = document.getElementById('caFieldFilter')?.value;
        if (fieldFilter) query = query.eq('field_name', fieldFilter);

        if (dateRange.from) query = query.gte('changed_at', dateRange.from);
        if (dateRange.to) query = query.lte('changed_at', dateRange.to);

        query = query.order('changed_at', { ascending: false })
                     .range(caOffset, caOffset + caLimit - 1);

        const { data, error, count } = await query;

        if (error) {
            console.error('Coach activity query error:', error);
            tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:2rem;color:#ef4444;">Error loading data</td></tr>';
            return;
        }

        const entries = data || [];
        caAllEntries = caOffset === 0 ? entries : caAllEntries.concat(entries);

        // Resolve student names
        await resolveStudentNames(entries);

        // Update summary cards
        updateCaSummary(count || 0);

        // Render table
        renderCaTable();

        // Show/hide load more
        const loadMoreBtn = document.getElementById('caLoadMoreBtn');
        const resultInfo = document.getElementById('caResultInfo');
        if (loadMoreBtn) loadMoreBtn.style.display = caAllEntries.length < (count || 0) ? '' : 'none';
        if (resultInfo) resultInfo.textContent = `${caAllEntries.length} / ${count || 0}`;

    } catch (e) {
        console.error('Error loading coach activity:', e);
    }
}

async function resolveStudentNames(entries) {
    // For attendance entries, extract student name from new_value (format: "name | status | date")
    entries.forEach(e => {
        if (e.entity_type === 'attendance' && e.entity_id && !caStudentsCache[e.entity_id]) {
            const val = e.new_value || e.old_value || '';
            if (val.includes('|')) {
                const name = val.split('|')[0].trim();
                if (name) caStudentsCache[e.entity_id] = name;
            }
        }
    });

    // For students entries, look up entity_id in students table
    const studentIds = new Set();
    entries.forEach(e => {
        if (e.entity_type === 'students' && e.entity_id && !caStudentsCache[e.entity_id]) {
            studentIds.add(e.entity_id);
        }
    });
    if (studentIds.size === 0) return;

    try {
        const { data } = await window.supabaseClient
            .from('students')
            .select('id, first_name, last_name')
            .in('id', Array.from(studentIds));
        if (data) {
            data.forEach(s => {
                caStudentsCache[s.id] = `${s.first_name} ${s.last_name}`;
            });
        }
    } catch (e) {
        console.error('Error resolving student names:', e);
    }
}

function updateCaSummary(total) {
    document.getElementById('caTotal').textContent = total;

    // Last action date
    const lastEntry = caAllEntries.length > 0 ? caAllEntries[0] : null;
    const el = document.getElementById('caDaysActive');
    if (lastEntry && lastEntry.changed_at) {
        const lastDate = new Date(lastEntry.changed_at);
        const now = new Date();
        const diffDays = Math.floor((now - lastDate) / 86400000);
        const dateStr = lastDate.toLocaleDateString();
        let ago;
        if (diffDays === 0) {
            ago = window.t ? window.t('admin.coachActivity.today') : 'Today';
        } else if (diffDays === 1) {
            ago = window.t ? window.t('admin.coachActivity.yesterday') : 'Yesterday';
        } else {
            const tmpl = window.t ? window.t('admin.coachActivity.daysAgo') : '{n} days ago';
            ago = tmpl.replace('{n}', diffDays);
        }
        el.textContent = ago;
        el.title = dateStr;
    } else {
        el.textContent = '-';
    }

    // Most active coach
    const coachCounts = {};
    caAllEntries.forEach(e => {
        const email = e.changed_by_email;
        if (email) coachCounts[email] = (coachCounts[email] || 0) + 1;
    });
    let mostActive = '-';
    let maxCount = 0;
    for (const [email, count] of Object.entries(coachCounts)) {
        if (count > maxCount) {
            maxCount = count;
            const coach = caCoaches.find(c => c.email === email);
            mostActive = coach ? `${coach.first_name} ${coach.last_name}` : email;
        }
    }
    document.getElementById('caMostActive').textContent = mostActive;

    // Level & Lesson update counts
    const levelCount = caAllEntries.filter(e => e.field_name === 'current_level').length;
    const lessonCount = caAllEntries.filter(e => e.field_name === 'current_lesson').length;
    document.getElementById('caLevelUpdates').textContent = levelCount;
    document.getElementById('caLessonUpdates').textContent = lessonCount;
}

function renderCaTable() {
    const tbody = document.getElementById('caTableBody');
    if (caAllEntries.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:2rem;color:#94a3b8;">' + (window.t ? window.t('admin.coachActivity.noData') : 'No activity found') + '</td></tr>';
        return;
    }

    tbody.innerHTML = caAllEntries.map(e => {
        const dt = e.changed_at ? new Date(e.changed_at).toLocaleString() : '-';
        const coach = caCoaches.find(c => c.email === e.changed_by_email);
        const coachName = coach ? `${coach.first_name} ${coach.last_name}` : (e.changed_by_email || '-');

        // Action badge
        const actionColors = { CREATE: '#16a34a', UPDATE: '#2563eb', DELETE: '#dc2626' };
        const actionBg = { CREATE: '#dcfce7', UPDATE: '#dbeafe', DELETE: '#fee2e2' };
        const action = e.action || '';
        const actionKey = {CREATE:'admin.coachActivity.actionCreate', UPDATE:'admin.coachActivity.actionUpdate', DELETE:'admin.coachActivity.actionDelete'}[action] || '';
        const actionLabel = (window.t && actionKey) ? window.t(actionKey) : action;
        const badge = `<span style="display:inline-block;padding:2px 8px;border-radius:9999px;font-size:0.75rem;font-weight:600;color:${actionColors[action] || '#475569'};background:${actionBg[action] || '#f1f5f9'};">${actionLabel}</span>`;

        // Entity
        const entityMap = {students:'admin.coachActivity.entityStudents', attendance:'admin.coachActivity.entityAttendance', coaches:'admin.coachActivity.entityCoaches', branches:'admin.coachActivity.entityBranches'};
        const entityLabel = (window.t && entityMap[e.entity_type]) ? window.t(entityMap[e.entity_type]) : (e.entity_type || '');
        const entity = entityLabel;

        // Details
        let details = '';
        if (action === 'UPDATE' && e.field_name) {
            const fieldMap = {current_level:'admin.coachActivity.fieldCurrentLevel', current_lesson:'admin.coachActivity.fieldCurrentLesson', status:'admin.coachActivity.fieldStatus', branch:'admin.coachActivity.fieldBranch', coach:'admin.coachActivity.fieldCoach', phone:'admin.coachActivity.fieldPhone', notes:'admin.coachActivity.fieldNotes', first_name:'admin.coachActivity.fieldFirstName', last_name:'admin.coachActivity.fieldLastName'};
            const fieldLabel = (window.t && fieldMap[e.field_name]) ? window.t(fieldMap[e.field_name]) : (e.field_name || '');
            const oldVal = e.old_value || '-';
            const newVal = e.new_value || '-';
            details = `<span style="color:#64748b;font-size:0.8125rem;">${fieldLabel}: ${truncate(oldVal, 20)} → ${truncate(newVal, 20)}</span>`;
        } else if (action === 'CREATE') {
            const createdLabel = window.t ? window.t('admin.coachActivity.detailCreated') : 'Created';
            details = `<span style="color:#16a34a;font-size:0.8125rem;">${createdLabel} ${entityLabel}</span>`;
        } else if (action === 'DELETE') {
            const deletedLabel = window.t ? window.t('admin.coachActivity.detailDeleted') : 'Deleted';
            details = `<span style="color:#dc2626;font-size:0.8125rem;">${deletedLabel} ${entityLabel}</span>`;
        }

        // Student name
        let studentName = '';
        if (e.entity_type === 'students' || e.entity_type === 'attendance') {
            studentName = caStudentsCache[e.entity_id] || e.entity_id || '-';
        }

        return `<tr>
            <td style="white-space:nowrap;font-size:0.8125rem;">${dt}</td>
            <td style="font-weight:500;">${coachName}</td>
            <td>${badge}</td>
            <td style="font-size:0.875rem;">${entity}</td>
            <td>${details}</td>
            <td style="font-size:0.875rem;">${studentName}</td>
        </tr>`;
    }).join('');

    lucide.createIcons();
}

function truncate(str, len) {
    if (!str) return '';
    str = String(str);
    return str.length > len ? str.substring(0, len) + '…' : str;
}

async function loadMoreCoachActivity() {
    caOffset += caLimit;
    await fetchCoachActivityPage();
}


// Shared HTML-escape helper used by ratings/uploads previews.
function _escapeHtml(s) {
    return String(s || '').replace(/[&<>"']/g, ch => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
}

// ============================================================
// Tournament Management (admin CRUD)
// ============================================================

// In-memory caches for the Tournament Management section.
let tournamentsAdminList = [];                  // [{ id, branch_id, branch_name, name, ... }]
let tournamentsAdminBranches = [];              // [{ id, name }]
let tournamentsAdminRegCounts = new Map();      // tournament_id -> count
let tournamentsAdminCurrentRegRows = [];        // [{ id, registered_at, students: {...} }]
let tournamentsAdminCurrentTournament = null;   // snapshot of selected tournament for Excel export
let tournamentsAdminStatusTab = 'active';       // 'active' | 'closed' — sub-tab filter inside the Tournaments tab

function _tt(key) {
    return (typeof t === 'function') ? t(key) : key;
}

function _tournamentsAdminToast(msg, type) {
    if (typeof showToast === 'function') showToast(msg, type);
}

async function showTournamentManagement(updateHash = true) {
    const userRole = window.supabaseAuth?.getCurrentUserRole();
    const isAdmin = userRole?.role === 'admin';
    const canManageTournaments = userRole?.can_manage_tournaments === true;
    if (!userRole || (!isAdmin && !canManageTournaments)) {
        _tournamentsAdminToast(_tt('admin.tournaments.accessDenied'), 'error');
        return;
    }

    switchToSection('tournamentsAdmin', updateHash);

    // Highlight sidebar nav item
    document.querySelectorAll('.nav-item').forEach(item => item.classList.remove('active'));
    const navItem = document.getElementById('menuTournamentsAdmin');
    if (navItem) navItem.classList.add('active');

    // Default to the tournaments tab, and reset the status sub-tab to Active
    // on every dashboard load so admins always land on the actionable view.
    tournamentsAdminStatusTab = 'active';
    switchTournamentAdminTab('tournaments');
    if (typeof switchTournamentsAdminStatusTab === 'function') {
        switchTournamentsAdminStatusTab('active', /*skipRender=*/true);
    }

    await loadTournamentsAdminList();

    if (typeof lucide !== 'undefined') lucide.createIcons();
}
window.showTournamentManagement = showTournamentManagement;

function switchTournamentAdminTab(tabName) {
    const tournamentsTab = document.getElementById('tournamentsAdminTabTournaments');
    const registrationsTab = document.getElementById('tournamentsAdminTabRegistrations');
    if (!tournamentsTab || !registrationsTab) return;

    const isReg = tabName === 'registrations';
    tournamentsTab.style.display = isReg ? 'none' : '';
    registrationsTab.style.display = isReg ? '' : 'none';

    document.querySelectorAll('[data-tournaments-admin-tab]').forEach(btn => {
        const active = btn.getAttribute('data-tournaments-admin-tab') === tabName;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });

    if (isReg) {
        _populateTournamentsAdminRegDropdown();
    }
}
window.switchTournamentAdminTab = switchTournamentAdminTab;

// Sub-tab strip inside the Tournaments tab — splits the list into
// Active (status = 'open') and Closed (status in {'closed','cancelled'}).
function switchTournamentsAdminStatusTab(tabName, skipRender) {
    const normalized = (tabName === 'closed') ? 'closed' : 'active';
    tournamentsAdminStatusTab = normalized;

    document.querySelectorAll('[data-tournaments-admin-status-tab]').forEach(btn => {
        const active = btn.getAttribute('data-tournaments-admin-status-tab') === normalized;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });

    if (!skipRender && typeof renderTournamentsAdminTable === 'function') {
        renderTournamentsAdminTable();
    }
}
window.switchTournamentsAdminStatusTab = switchTournamentsAdminStatusTab;

async function loadTournamentsAdminList() {
    const tbody = document.getElementById('tournamentsAdminTableBody');
    if (!tbody) return;
    const supabase = window.supabaseClient;
    if (!supabase) {
        tbody.innerHTML = `<tr><td colspan="10" style="text-align:center; padding:1.5rem; color:#dc2626;">${_escapeHtml(_tt('admin.tournaments.error'))}</td></tr>`;
        return;
    }

    try {
        // Auto-close any expired tournaments so the admin view reflects current
        // state immediately — pg_cron handles the long-tail, this catches rows
        // whose deadlines elapsed since the last cron tick. Failure here must
        // never block the read path (e.g. cron-only env without the RPC grant).
        try {
            await supabase.rpc('close_expired_tournaments');
        } catch (_) { /* non-fatal — proceed to read */ }

        // Fetch branches (all of them, including excluded ones for admin view).
        const { data: branchesData, error: bErr } = await supabase
            .from('branches')
            .select('id, name')
            .order('name', { ascending: true });
        if (bErr) throw bErr;
        tournamentsAdminBranches = branchesData || [];

        // Fetch all tournaments.
        const { data: tData, error: tErr } = await supabase
            .from('tournaments')
            .select('id, branch_id, name, info, tournament_date, start_time, time_format, registration_fee, rounds, capacity, status, league, registration_deadline')
            .order('tournament_date', { ascending: false });
        if (tErr) throw tErr;

        const branchById = new Map(tournamentsAdminBranches.map(b => [b.id, b.name]));
        tournamentsAdminList = (tData || []).map(row => ({
            ...row,
            branch_name: branchById.get(row.branch_id) || '—'
        }));

        // Registration counts
        const ids = tournamentsAdminList.map(t => t.id);
        tournamentsAdminRegCounts = new Map();
        if (ids.length > 0) {
            const { data: rData, error: rErr } = await supabase
                .from('tournament_registrations')
                .select('tournament_id')
                .in('tournament_id', ids);
            if (!rErr) {
                for (const r of rData || []) {
                    tournamentsAdminRegCounts.set(
                        r.tournament_id,
                        (tournamentsAdminRegCounts.get(r.tournament_id) || 0) + 1
                    );
                }
            }
        }

        renderTournamentsAdminTable();
    } catch (e) {
        console.error('Failed to load tournaments admin list:', e);
        tbody.innerHTML = `<tr><td colspan="10" style="text-align:center; padding:1.5rem; color:#dc2626;">${_escapeHtml(_tt('admin.tournaments.error'))}</td></tr>`;
    }
}
window.loadTournamentsAdminList = loadTournamentsAdminList;

function renderTournamentsAdminTable() {
    // Mobile Option C cards render from the same list + status tab, independently
    // of the desktop table below (CSS media queries decide which one is visible).
    if (typeof renderTournamentsAdminMobileCards === 'function') renderTournamentsAdminMobileCards();

    const tbody = document.getElementById('tournamentsAdminTableBody');
    if (!tbody) return;
    if (tournamentsAdminList.length === 0) {
        tbody.innerHTML = `<tr><td colspan="10" style="text-align:center; padding:1.5rem; color:#94a3b8;">${_escapeHtml(_tt('admin.tournaments.noTournaments'))}</td></tr>`;
        return;
    }

    const statusTab = (tournamentsAdminStatusTab === 'closed') ? 'closed' : 'active';
    const filteredRows = tournamentsAdminList.filter(row => {
        if (statusTab === 'active') return row.status === 'open';
        return row.status === 'closed' || row.status === 'cancelled';
    });
    if (filteredRows.length === 0) {
        tbody.innerHTML = `<tr><td colspan="10" style="text-align:center; padding:1.5rem; color:#94a3b8;">${_escapeHtml(_tt('admin.tournaments.noTournaments'))}</td></tr>`;
        return;
    }

    const _composeName = (window.i18n && typeof window.i18n.composeTournamentName === 'function')
        ? window.i18n.composeTournamentName
        : ((t) => t && t.name ? t.name : '');
    const _translateTimeFormat = (window.i18n && typeof window.i18n.translateTimeFormat === 'function')
        ? window.i18n.translateTimeFormat
        : (f => f);
    const _translateBranchAdmin = (window.i18n && typeof window.i18n.translateBranchName === 'function')
        ? window.i18n.translateBranchName
        : (n => n);
    tbody.innerHTML = filteredRows.map(row => {
        const count = tournamentsAdminRegCounts.get(row.id) || 0;
        const statusLabel = _tt('admin.tournaments.status.' + row.status) || row.status;
        const statusColor = row.status === 'open' ? '#16a34a'
            : row.status === 'cancelled' ? '#dc2626' : '#64748b';
        const time = row.start_time ? String(row.start_time).slice(0, 5) : '—';
        const displayName = _composeName({ league: row.league, name: row.name }, row.branch_name);
        const displayTimeFormat = _translateTimeFormat(row.time_format || '');
        const displayBranch = _translateBranchAdmin(row.branch_name || '');
        return `
            <tr data-tournament-id="${_escapeHtml(row.id)}">
                <td>${_escapeHtml(displayBranch)}</td>
                <td>${_escapeHtml(displayName)}</td>
                <td>${_escapeHtml(row.tournament_date || '')}</td>
                <td>${_escapeHtml(time)}</td>
                <td>${_escapeHtml(displayTimeFormat)}</td>
                <td>${_escapeHtml(String(row.registration_fee ?? 0))}</td>
                <td>${_escapeHtml(String(row.rounds ?? ''))}</td>
                <td><span style="color:${statusColor}; font-weight:600;">${_escapeHtml(statusLabel)}</span></td>
                <td>${count} / ${_escapeHtml(String(row.capacity ?? 0))}</td>
                <td>
                    <div class="action-buttons" style="display:flex; gap:0.4rem;">
                        <button class="icon-button" onclick="showTournamentParticipants('${_escapeHtml(row.id)}')" title="${_escapeHtml(_tt('admin.tournaments.action.viewParticipants'))}" style="color:#2563eb;">
                            <i data-lucide="eye"></i>
                        </button>
                        <button class="icon-button" onclick="showEditTournamentModal('${_escapeHtml(row.id)}')" title="${_escapeHtml(_tt('admin.tournaments.action.edit'))}">
                            <i data-lucide="edit"></i>
                        </button>
                        <button class="icon-button" onclick="cancelTournament('${_escapeHtml(row.id)}')" title="${_escapeHtml(_tt('admin.tournaments.action.cancel'))}" style="color:#d97706;">
                            <i data-lucide="ban"></i>
                        </button>
                        <button class="icon-button" onclick="deleteTournament('${_escapeHtml(row.id)}')" title="${_escapeHtml(_tt('admin.tournaments.action.delete'))}" style="color:#dc2626;">
                            <i data-lucide="trash-2"></i>
                        </button>
                    </div>
                </td>
            </tr>
        `;
    }).join('');

    if (typeof lucide !== 'undefined') lucide.createIcons();
}

// ---- Mobile Option C: dashboard stat strip + tournament cards + FAB --------

// Returns [saturdayISO, sundayISO] for the current weekend. On weekdays this is
// the upcoming Sat/Sun; on Sunday it looks back to the day before so "this
// weekend" still matches. Dates are compared against tournaments.tournament_date
// which is stored as a 'YYYY-MM-DD' string.
function _tournamentsWeekendRange() {
    const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const now = new Date();
    const day = now.getDay();                       // 0 = Sun … 6 = Sat
    const satOffset = (day === 0) ? -1 : (6 - day); // Sunday: Saturday was yesterday
    const sat = new Date(now.getFullYear(), now.getMonth(), now.getDate() + satOffset);
    const sun = new Date(sat.getFullYear(), sat.getMonth(), sat.getDate() + 1);
    return [iso(sat), iso(sun)];
}

function _computeTournamentsAdminStats() {
    const active = tournamentsAdminList.filter(t => t.status === 'open').length;
    let registrations = 0;
    tournamentsAdminRegCounts.forEach(n => { registrations += (n || 0); });
    const [sat, sun] = _tournamentsWeekendRange();
    const weekend = tournamentsAdminList.filter(t => {
        const d = t.tournament_date || '';
        return d === sat || d === sun;
    }).length;
    return { active, registrations, weekend };
}

// Close any open card kebab menus (shared by outside-click + action handlers).
function _closeTournamentCardMenus() {
    document.querySelectorAll('.tc-menu.is-open').forEach(m => m.classList.remove('is-open'));
}
window._closeTournamentCardMenus = _closeTournamentCardMenus;

function _toggleTournamentCardMenu(id, ev) {
    if (ev) ev.stopPropagation();
    const menu = document.getElementById('tcMenu-' + id);
    if (!menu) return;
    const wasOpen = menu.classList.contains('is-open');
    _closeTournamentCardMenus();
    if (!wasOpen) menu.classList.add('is-open');
}
window._toggleTournamentCardMenu = _toggleTournamentCardMenu;

// One-time global listener so tapping outside a kebab menu closes it.
function _wireTournamentCardMenuDismiss() {
    if (window.__tcMenuDismissWired) return;
    window.__tcMenuDismissWired = true;
    document.addEventListener('click', (e) => {
        if (!e.target.closest || !e.target.closest('.tc-menu-wrap')) {
            _closeTournamentCardMenus();
        }
    });
}

function renderTournamentsAdminMobileCards() {
    const statsBox = document.getElementById('tournamentsAdminMobileStats');
    const cardsBox = document.getElementById('tournamentsAdminMobileCards');
    if (!statsBox && !cardsBox) return;
    _wireTournamentCardMenuDismiss();

    // Summary stat strip — computed from the full list (independent of the tab).
    if (statsBox) {
        const s = _computeTournamentsAdminStats();
        statsBox.innerHTML = `
            <div class="tm-stat"><div class="tm-stat-v">${s.active}</div><div class="tm-stat-l">${_escapeHtml(_tt('admin.tournaments.mobile.statActive'))}</div></div>
            <div class="tm-stat"><div class="tm-stat-v">${s.registrations}</div><div class="tm-stat-l">${_escapeHtml(_tt('admin.tournaments.mobile.statRegistrations'))}</div></div>
            <div class="tm-stat"><div class="tm-stat-v">${s.weekend}</div><div class="tm-stat-l">${_escapeHtml(_tt('admin.tournaments.mobile.statWeekend'))}</div></div>
        `;
    }

    if (!cardsBox) return;

    const statusTab = (tournamentsAdminStatusTab === 'closed') ? 'closed' : 'active';
    const filteredRows = tournamentsAdminList.filter(row => {
        if (statusTab === 'active') return row.status === 'open';
        return row.status === 'closed' || row.status === 'cancelled';
    });

    if (filteredRows.length === 0) {
        cardsBox.innerHTML = `
            <div class="tm-empty">
                <i data-lucide="trophy"></i>
                <div>${_escapeHtml(_tt('admin.tournaments.noTournaments'))}</div>
            </div>`;
        if (typeof lucide !== 'undefined') lucide.createIcons();
        return;
    }

    const _composeName = (window.i18n && typeof window.i18n.composeTournamentName === 'function')
        ? window.i18n.composeTournamentName
        : ((t) => t && t.name ? t.name : '');
    const _translateTimeFormat = (window.i18n && typeof window.i18n.translateTimeFormat === 'function')
        ? window.i18n.translateTimeFormat
        : (f => f);
    const _translateBranchAdmin = (window.i18n && typeof window.i18n.translateBranchName === 'function')
        ? window.i18n.translateBranchName
        : (n => n);
    const roundsSuffix = _tt('admin.tournaments.mobile.roundsSuffix');
    const filledLabel = _tt('admin.tournaments.mobile.filled');
    const participantsLabel = _tt('admin.tournaments.mobile.participants');

    cardsBox.innerHTML = filteredRows.map(row => {
        const id = _escapeHtml(row.id);
        const count = tournamentsAdminRegCounts.get(row.id) || 0;
        const capacity = Number(row.capacity ?? 0);
        const pct = capacity > 0 ? Math.min(100, Math.round((count / capacity) * 100)) : 0;
        const statusLabel = _tt('admin.tournaments.status.' + row.status) || row.status;
        const statusClass = row.status === 'open' ? 'is-open'
            : row.status === 'cancelled' ? 'is-cancelled' : 'is-closed';
        const time = row.start_time ? String(row.start_time).slice(0, 5) : '';
        const displayName = _composeName({ league: row.league, name: row.name }, row.branch_name);
        const displayTimeFormat = _translateTimeFormat(row.time_format || '');
        const displayBranch = _translateBranchAdmin(row.branch_name || '');
        const whenParts = [row.tournament_date, time].filter(Boolean).join(' · ');
        const whenLine = [whenParts, displayBranch].filter(Boolean).join(' · ');

        const tags = [];
        if (displayTimeFormat) tags.push(`<span class="tm-tag">${_escapeHtml(displayTimeFormat)}</span>`);
        if (row.rounds != null && row.rounds !== '') tags.push(`<span class="tm-tag">${_escapeHtml(String(row.rounds))} ${_escapeHtml(roundsSuffix)}</span>`);
        if (row.registration_fee != null) tags.push(`<span class="tm-tag">${_escapeHtml(String(row.registration_fee))} ₸</span>`);

        return `
            <div class="tc" data-tournament-id="${id}">
                <div class="tc-top">
                    <div class="tc-nameblock">
                        <div class="tc-name">${_escapeHtml(displayName)}</div>
                        <div class="tc-when">${_escapeHtml(whenLine)}</div>
                    </div>
                    <div class="tc-top-right">
                        <span class="tc-status ${statusClass}">${_escapeHtml(statusLabel)}</span>
                        <div class="tc-menu-wrap">
                            <button class="tc-kebab" onclick="_toggleTournamentCardMenu('${id}', event)" aria-label="${_escapeHtml(_tt('admin.tournaments.col.actions'))}">⋯</button>
                            <div class="tc-menu" id="tcMenu-${id}">
                                <button onclick="_closeTournamentCardMenus();showEditTournamentModal('${id}')">${_escapeHtml(_tt('admin.tournaments.action.edit'))}</button>
                                <button onclick="_closeTournamentCardMenus();cancelTournament('${id}')">${_escapeHtml(_tt('admin.tournaments.action.cancel'))}</button>
                                <button class="danger" onclick="_closeTournamentCardMenus();deleteTournament('${id}')">${_escapeHtml(_tt('admin.tournaments.action.delete'))}</button>
                            </div>
                        </div>
                    </div>
                </div>
                <div class="tc-tags">${tags.join('')}</div>
                <div class="tc-cap">
                    <div class="tc-cap-line"><span>${_escapeHtml(filledLabel)}</span><b>${count} / ${_escapeHtml(String(capacity))}</b></div>
                    <div class="tc-bar"><i class="${pct >= 100 ? 'hot' : ''}" style="width:${pct}%"></i></div>
                </div>
                <div class="tc-act">
                    <button class="pri" onclick="showTournamentParticipants('${id}')">${_escapeHtml(participantsLabel)} (${count})</button>
                </div>
            </div>`;
    }).join('');

    if (typeof lucide !== 'undefined') lucide.createIcons();
}
window.renderTournamentsAdminMobileCards = renderTournamentsAdminMobileCards;

function _populateTournamentsAdminBranchSelect(selectedId) {
    const sel = document.getElementById('tournamentAdminBranch');
    if (!sel) return;
    const opts = [`<option value="">—</option>`].concat(
        tournamentsAdminBranches.map(b =>
            `<option value="${_escapeHtml(b.id)}"${b.id === selectedId ? ' selected' : ''}>${_escapeHtml(b.name)}</option>`
        )
    );
    sel.innerHTML = opts.join('');
}

// Build the auto-fill name from the structured (league, branch) pair using
// English branch names so the stored DB value is locale-independent — the
// display layer composes a localized title at render time.
function _autoTournamentName(league, branchName) {
    if (!league) return '';
    return branchName ? `League ${league} — ${branchName}` : `League ${league}`;
}

// Wire one-time listeners on the create/edit modal so that whenever the
// admin changes league or branch, the name field auto-fills from those
// values — but only when the field is empty OR still holds the value we
// last auto-filled. An admin's custom name is never silently overwritten.
function _wireTournamentAutoFillName() {
    if (window.__tournamentAutoFillWired) return;
    const branchEl = document.getElementById('tournamentAdminBranch');
    const leagueEl = document.getElementById('tournamentAdminLeague');
    const nameEl = document.getElementById('tournamentAdminName');
    if (!branchEl || !leagueEl || !nameEl) return;
    window.__tournamentAutoFillWired = true;

    const refresh = () => {
        const league = (leagueEl.value || '').trim();
        const branch = tournamentsAdminBranches.find(b => b.id === branchEl.value);
        const branchName = branch ? branch.name : '';
        const auto = _autoTournamentName(league, branchName);
        if (!auto) return;
        const cur = nameEl.value.trim();
        const lastAuto = nameEl.dataset.autoFilled || '';
        if (cur && cur !== lastAuto) return;  // preserve admin custom name
        nameEl.value = auto;
        nameEl.dataset.autoFilled = auto;
    };
    branchEl.addEventListener('change', refresh);
    leagueEl.addEventListener('change', refresh);
    nameEl.addEventListener('input', () => {
        if (nameEl.value.trim() !== (nameEl.dataset.autoFilled || '')) {
            delete nameEl.dataset.autoFilled;
        }
    });
}

function _populateTournamentsAdminRegDropdown() {
    const sel = document.getElementById('tournamentsAdminRegSelect');
    if (!sel) return;
    const placeholder = `<option value="">${_escapeHtml(_tt('admin.tournaments.selectTournament'))}</option>`;
    const _composeName = (window.i18n && typeof window.i18n.composeTournamentName === 'function')
        ? window.i18n.composeTournamentName
        : ((t) => t && t.name ? t.name : '');
    const _translateBranch = (window.i18n && typeof window.i18n.translateBranchName === 'function')
        ? window.i18n.translateBranchName
        : (n => n);
    const opts = tournamentsAdminList.map(t => {
        const displayBranch = _translateBranch(t.branch_name || '');
        const displayName = _composeName({ league: t.league, name: t.name }, t.branch_name);
        return `<option value="${_escapeHtml(t.id)}">${_escapeHtml(displayBranch)} — ${_escapeHtml(displayName)} (${_escapeHtml(t.tournament_date || '')})</option>`;
    });
    sel.innerHTML = placeholder + opts.join('');
}

async function onTournamentsAdminRegSelectChange() {
    const sel = document.getElementById('tournamentsAdminRegSelect');
    if (!sel) return;
    const id = sel.value;
    if (!id) {
        const body = document.getElementById('tournamentsAdminRegBody');
        if (body) {
            body.innerHTML = `<tr><td colspan="9" style="text-align:center; padding:2rem; color:#94a3b8;">${_escapeHtml(_tt('admin.tournaments.selectTournament'))}</td></tr>`;
        }
        _setRegMobilePlaceholder('admin.tournaments.selectTournament');
        _setRegDownloadEnabled(false);
        _setRegAddGuestEnabled(false);
        return;
    }
    _setRegAddGuestEnabled(true);
    await showTournamentRegistrations(id);
}
window.onTournamentsAdminRegSelectChange = onTournamentsAdminRegSelectChange;

function _setRegDownloadEnabled(enabled) {
    const btn = document.getElementById('tournamentsAdminRegDownloadBtn');
    if (btn) btn.disabled = !enabled;
}

// Add-guest button shares the "select a tournament first" gate with the
// Download button, but stays enabled when a tournament has zero registrations
// — that's exactly the moment an admin wants to add the first guest.
function _setRegAddGuestEnabled(enabled) {
    const btn = document.getElementById('tournamentsAdminAddGuestBtn');
    if (btn) btn.disabled = !enabled;
}

// DOB-prioritised age; falls back to students.age, then blank.
// refDate = tournament date (so the list reflects age "as of tournament").
function _computeAge(dob, storedAge, refDate) {
    if (dob) {
        const d = new Date(dob);
        const r = refDate ? new Date(refDate) : new Date();
        if (!isNaN(d.getTime()) && !isNaN(r.getTime())) {
            let age = r.getFullYear() - d.getFullYear();
            const m = r.getMonth() - d.getMonth();
            if (m < 0 || (m === 0 && r.getDate() < d.getDate())) age--;
            if (age >= 0 && age < 150) return age;
        }
    }
    if (typeof storedAge === 'number' && storedAge >= 0) return storedAge;
    if (storedAge != null && storedAge !== '' && !isNaN(parseInt(storedAge, 10))) {
        return parseInt(storedAge, 10);
    }
    return null;
}

// ---- Mobile registrations list (≤768px) ------------------------------------

function _setRegMobilePlaceholder(msgKey) {
    const box = document.getElementById('tournamentsAdminRegMobileCards');
    if (box) box.innerHTML = `<div class="tm-empty"><div>${_escapeHtml(_tt(msgKey))}</div></div>`;
}

// Renders tournamentsAdminCurrentRegRows into simple mobile cards — mirrors the
// desktop roster table (name, tournament/branch, rating, age, status, remove).
function renderTournamentsAdminRegMobileCards(refDate) {
    const box = document.getElementById('tournamentsAdminRegMobileCards');
    if (!box) return;
    const rows = tournamentsAdminCurrentRegRows || [];
    if (rows.length === 0) {
        _setRegMobilePlaceholder('admin.tournaments.noRegistrations');
        return;
    }
    const translateBranch = (window.i18n && typeof window.i18n.translateBranchName === 'function')
        ? window.i18n.translateBranchName
        : (n => n);
    const guestBadge = _tt('admin.tournaments.guestBadge');
    const dash = '—';

    box.innerHTML = rows.map((row, i) => {
        const isGuest = !row.student_id;
        let name, meta, rating;
        if (isGuest) {
            const g = Array.isArray(row.tournament_guest_contacts)
                ? row.tournament_guest_contacts[0]
                : row.tournament_guest_contacts;
            name = `${g?.last_name || ''} ${g?.first_name || ''}`.trim() || dash;
            rating = (g && g.rating != null) ? String(g.rating) : dash;
            const age = (g && g.age != null) ? `${g.age}` : '';
            meta = [`<span class="badge badge-guest">${_escapeHtml(guestBadge)}</span>`, age].filter(Boolean).join(' · ');
        } else {
            const s = row.students || {};
            name = `${s.last_name || ''} ${s.first_name || ''}`.trim() || dash;
            const ratingObj = Array.isArray(s.student_current_ratings)
                ? s.student_current_ratings[0]
                : s.student_current_ratings;
            rating = ratingObj?.rating != null ? String(ratingObj.rating) : dash;
            const branchName = s.branches?.name ? translateBranch(s.branches.name) : '';
            const age = _computeAge(s.date_of_birth, s.age, refDate);
            meta = [branchName ? _escapeHtml(branchName) : '', age != null ? `${age}` : ''].filter(Boolean).join(' · ');
        }
        return `
            <div class="rm-card" data-registration-id="${_escapeHtml(row.id)}">
                <div class="rm-num">${i + 1}</div>
                <div class="rm-info">
                    <div class="rm-name">${_escapeHtml(name)}</div>
                    <div class="rm-meta">${meta || dash}</div>
                </div>
                <div class="rm-rating">${_escapeHtml(rating)}</div>
                <button class="rm-remove" onclick="removeRegistration('${_escapeHtml(row.id)}')" aria-label="${_escapeHtml(_tt('admin.tournaments.action.remove'))}">
                    <i data-lucide="trash-2"></i>
                </button>
            </div>`;
    }).join('');
    if (typeof lucide !== 'undefined') lucide.createIcons();
}
window.renderTournamentsAdminRegMobileCards = renderTournamentsAdminRegMobileCards;

async function showTournamentRegistrations(tournamentId) {
    const supabase = window.supabaseClient;
    const body = document.getElementById('tournamentsAdminRegBody');
    if (!body) return;
    if (!supabase) {
        body.innerHTML = `<tr><td colspan="9" style="text-align:center; padding:2rem; color:#dc2626;">${_escapeHtml(_tt('admin.tournaments.error'))}</td></tr>`;
        _setRegMobilePlaceholder('admin.tournaments.error');
        _setRegDownloadEnabled(false);
        return;
    }

    // Snapshot tournament metadata (used by Excel export — title row + filename).
    const t = tournamentsAdminList.find(x => String(x.id) === String(tournamentId));
    tournamentsAdminCurrentTournament = t || null;

    try {
        // Left-join students AND tournament_guest_contacts so guest rows
        // (student_id IS NULL) survive — an inner join would silently drop them.
        const { data, error } = await supabase
            .from('tournament_registrations')
            .select(`
                id, registered_at, student_id, display_name, source,
                students(
                    id, first_name, last_name, age, date_of_birth, branch_id, coach_id,
                    branches(name),
                    coaches(first_name, last_name),
                    student_current_ratings(rating, rating_date)
                ),
                tournament_guest_contacts(first_name, last_name, rating, age, phone, email)
            `)
            .eq('tournament_id', tournamentId)
            .order('registered_at', { ascending: true });
        if (error) throw error;

        tournamentsAdminCurrentRegRows = data || [];
        if (tournamentsAdminCurrentRegRows.length === 0) {
            body.innerHTML = `<tr><td colspan="9" style="text-align:center; padding:2rem; color:#94a3b8;">${_escapeHtml(_tt('admin.tournaments.noRegistrations'))}</td></tr>`;
            _setRegMobilePlaceholder('admin.tournaments.noRegistrations');
            _setRegDownloadEnabled(false);
            _setRegAddGuestEnabled(true);
            return;
        }

        const refDate = t?.tournament_date || null;
        const translateBranch = (window.i18n && typeof window.i18n.translateBranchName === 'function')
            ? window.i18n.translateBranchName
            : (n => n);
        const guestBadge = _tt('admin.tournaments.guestBadge');

        body.innerHTML = tournamentsAdminCurrentRegRows.map((row, i) => {
            const at = row.registered_at ? String(row.registered_at).replace('T', ' ').slice(0, 16) : '';
            const dash = '—';
            const isGuest = !row.student_id;

            if (isGuest) {
                // PostgREST may return the joined PII row as object or single-element array.
                const g = Array.isArray(row.tournament_guest_contacts)
                    ? row.tournament_guest_contacts[0]
                    : row.tournament_guest_contacts;
                const gFirst = g?.first_name || '';
                const gLast  = g?.last_name  || '';
                const gAge   = (g && g.age != null) ? g.age : null;
                const gRating = (g && g.rating != null) ? g.rating : null;
                const contactTip = [g?.phone, g?.email].filter(Boolean).join(' • ');
                return `
                <tr data-registration-id="${_escapeHtml(row.id)}" class="guest-row">
                    <td>${i + 1}</td>
                    <td title="${_escapeHtml(contactTip)}">${_escapeHtml(gLast || dash)}</td>
                    <td>${_escapeHtml(gFirst || dash)}</td>
                    <td>${gRating != null ? _escapeHtml(String(gRating)) : dash}</td>
                    <td><span class="badge badge-guest">${_escapeHtml(guestBadge)}</span></td>
                    <td>${dash}</td>
                    <td>${gAge != null ? gAge : dash}</td>
                    <td>${_escapeHtml(at)}</td>
                    <td>
                        <button class="icon-button" onclick="removeRegistration('${_escapeHtml(row.id)}')" title="${_escapeHtml(_tt('admin.tournaments.action.remove'))}" style="color:#dc2626;">
                            <i data-lucide="trash-2"></i>
                        </button>
                    </td>
                </tr>
                `;
            }

            const s = row.students || {};
            const last = s.last_name || '';
            const first = s.first_name || '';
            const ratingObj = Array.isArray(s.student_current_ratings)
                ? s.student_current_ratings[0]
                : s.student_current_ratings;
            const rating = ratingObj?.rating;
            const branchName = s.branches?.name ? translateBranch(s.branches.name) : '';
            const coach = s.coaches
                ? `${s.coaches.first_name || ''} ${s.coaches.last_name || ''}`.trim()
                : '';
            const age = _computeAge(s.date_of_birth, s.age, refDate);
            return `
                <tr data-registration-id="${_escapeHtml(row.id)}">
                    <td>${i + 1}</td>
                    <td>${_escapeHtml(last || dash)}</td>
                    <td>${_escapeHtml(first || dash)}</td>
                    <td>${rating != null ? _escapeHtml(String(rating)) : dash}</td>
                    <td>${branchName ? _escapeHtml(branchName) : dash}</td>
                    <td>${coach ? _escapeHtml(coach) : dash}</td>
                    <td>${age != null ? age : dash}</td>
                    <td>${_escapeHtml(at)}</td>
                    <td>
                        <button class="icon-button" onclick="removeRegistration('${_escapeHtml(row.id)}')" title="${_escapeHtml(_tt('admin.tournaments.action.remove'))}" style="color:#dc2626;">
                            <i data-lucide="trash-2"></i>
                        </button>
                    </td>
                </tr>
            `;
        }).join('');
        renderTournamentsAdminRegMobileCards(refDate);
        _setRegDownloadEnabled(true);
        _setRegAddGuestEnabled(true);
        if (typeof lucide !== 'undefined') lucide.createIcons();
    } catch (e) {
        console.error('Failed to load registrations:', e);
        body.innerHTML = `<tr><td colspan="9" style="text-align:center; padding:2rem; color:#dc2626;">${_escapeHtml(_tt('admin.tournaments.error'))}</td></tr>`;
        _setRegMobilePlaceholder('admin.tournaments.error');
        _setRegDownloadEnabled(false);
    }
}
window.showTournamentRegistrations = showTournamentRegistrations;

// Eye-icon entry point from the Tournaments tab: switch to Registrations tab,
// select the tournament in the dropdown, and load its participants.
async function showTournamentParticipants(tournamentId) {
    try {
        if (typeof switchTournamentAdminTab === 'function') {
            switchTournamentAdminTab('registrations');
        }
        // Wait a tick so the dropdown is populated by switchTournamentAdminTab.
        await new Promise(r => setTimeout(r, 0));
        const sel = document.getElementById('tournamentsAdminRegSelect');
        if (sel) sel.value = String(tournamentId);
        await showTournamentRegistrations(tournamentId);
    } catch (e) {
        console.error('showTournamentParticipants failed:', e);
        _tournamentsAdminToast(_tt('admin.tournaments.error'), 'error');
    }
}
window.showTournamentParticipants = showTournamentParticipants;

function _sanitizeFilename(s) {
    return String(s || '').replace(/[\\/:*?"<>|]/g, '_').trim();
}

async function downloadTournamentRegistrationsExcel() {
    const t = tournamentsAdminCurrentTournament;
    const rows = tournamentsAdminCurrentRegRows;
    if (!t || !rows || rows.length === 0) {
        _tournamentsAdminToast(_tt('admin.tournaments.noRegistrations'), 'info');
        return;
    }
    if (typeof XLSX === 'undefined') {
        _tournamentsAdminToast(_tt('admin.tournaments.error'), 'error');
        return;
    }

    const refDate = t.tournament_date || null;
    const translateBranch = (window.i18n && typeof window.i18n.translateBranchName === 'function')
        ? window.i18n.translateBranchName
        : (n => n);

    const branchLabelForTitle = translateBranch(t.branch_name || '');
    const titleParts = [t.name, t.tournament_date, t.time_format, branchLabelForTitle]
        .filter(p => p && String(p).trim());
    const titleRow = [titleParts.join(' — ')];

    const guestBadge = _tt('admin.tournaments.guestBadge');
    const headerRow = [
        '#',
        _tt('admin.tournaments.col.surname'),
        _tt('admin.tournaments.col.firstName'),
        _tt('admin.tournaments.col.rating'),
        _tt('admin.tournaments.col.branch'),
        _tt('admin.tournaments.col.coach'),
        _tt('admin.tournaments.col.age'),
        _tt('admin.tournaments.col.registered'),
        _tt('admin.tournaments.col.phone'),
        _tt('admin.tournaments.col.email')
    ];

    const aoa = [titleRow, [], headerRow];
    rows.forEach((row, i) => {
        const at = row.registered_at ? String(row.registered_at).replace('T', ' ').slice(0, 16) : '';
        const isGuest = !row.student_id;
        if (isGuest) {
            const g = Array.isArray(row.tournament_guest_contacts)
                ? row.tournament_guest_contacts[0]
                : row.tournament_guest_contacts;
            aoa.push([
                i + 1,
                g?.last_name || '',
                g?.first_name || '',
                (g && g.rating != null) ? g.rating : '',
                guestBadge,
                '',
                (g && g.age != null) ? g.age : '',
                at,
                g?.phone || '',
                g?.email || ''
            ]);
            return;
        }
        const s = row.students || {};
        const ratingObj = Array.isArray(s.student_current_ratings)
            ? s.student_current_ratings[0]
            : s.student_current_ratings;
        const rating = ratingObj?.rating;
        const branchName = s.branches?.name ? translateBranch(s.branches.name) : '';
        const coach = s.coaches
            ? `${s.coaches.first_name || ''} ${s.coaches.last_name || ''}`.trim()
            : '';
        const age = _computeAge(s.date_of_birth, s.age, refDate);
        aoa.push([
            i + 1,
            s.last_name || '',
            s.first_name || '',
            rating != null ? rating : '',
            branchName || '',
            coach || '',
            age != null ? age : '',
            at,
            '',
            ''
        ]);
    });

    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [
        { wch: 5 }, { wch: 18 }, { wch: 18 }, { wch: 8 },
        { wch: 22 }, { wch: 22 }, { wch: 6 }, { wch: 18 },
        { wch: 18 }, { wch: 26 }
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Participants');

    const filename = _sanitizeFilename(
        `${_tt('admin.tournaments.excelFilenamePrefix')} — ${t.name} — ${t.tournament_date || ''}`
    ) + '.xlsx';
    XLSX.writeFile(wb, filename);
}
window.downloadTournamentRegistrationsExcel = downloadTournamentRegistrationsExcel;

async function removeRegistration(registrationId) {
    if (!confirm(_tt('admin.tournaments.confirmRemove'))) return;
    const supabase = window.supabaseClient;
    if (!supabase) {
        _tournamentsAdminToast(_tt('admin.tournaments.error'), 'error');
        return;
    }
    try {
        const { data, error } = await supabase.rpc('admin_remove_tournament_registration', {
            p_registration_id: registrationId
        });
        if (error) throw error;
        if (!data || data.ok !== true) {
            const reason = (data && data.reason) ? data.reason : 'unknown';
            const key = `admin.tournaments.removeError.${reason}`;
            const msg = _tt(key);
            _tournamentsAdminToast(msg && msg !== key ? msg : _tt('admin.tournaments.error'), 'error');
            return;
        }
        _tournamentsAdminToast(_tt('admin.tournaments.registrationRemoved'), 'success');
        // Refresh tournament list (for capacity counter) and current roster.
        const sel = document.getElementById('tournamentsAdminRegSelect');
        const currentTournament = sel ? sel.value : null;
        await loadTournamentsAdminList();
        if (currentTournament) {
            await showTournamentRegistrations(currentTournament);
            _populateTournamentsAdminRegDropdown();
            if (sel) sel.value = currentTournament;
        }
    } catch (e) {
        console.error('removeRegistration failed:', e);
        _tournamentsAdminToast(_tt('admin.tournaments.error'), 'error');
    }
}
window.removeRegistration = removeRegistration;

// -------------------------------------------------------------
// Guest player registration (admin-only walk-in flow)
// -------------------------------------------------------------

function _normalisePhone(raw) {
    const v = String(raw || '').trim();
    return v;
}

function _handleGuestRpcReason(data) {
    const reason = (data && data.reason) ? data.reason : 'unknown';
    let msg;
    if (reason === 'invalid_input') {
        const field = data.field || '';
        const key = `admin.tournaments.invalid_${field}`;
        const t = _tt(key);
        msg = (t && t !== key) ? t : _tt('admin.tournaments.error');
    } else if (reason === 'duplicate_guest') {
        msg = _tt('admin.tournaments.duplicateGuest');
    } else if (reason === 'no_razryad') {
        msg = _tt('admin.tournaments.noRazryad');
    } else if (reason === 'guests_admin_only') {
        msg = _tt('admin.tournaments.guestsAdminOnly');
    } else if (reason === 'ineligible') {
        const lg = data.tournament_league || '';
        const rg = data.student_league || '';
        const tmpl = _tt('admin.tournaments.ineligibleGuest');
        msg = tmpl
            .replace('{tournament_league}', lg)
            .replace('{guest_league}', rg);
    } else {
        const key = `admin.tournaments.removeError.${reason}`;
        const t = _tt(key);
        msg = (t && t !== key) ? t : _tt('admin.tournaments.error');
    }
    _tournamentsAdminToast(msg, 'error');
}

function openAddGuestModal() {
    const sel = document.getElementById('tournamentsAdminRegSelect');
    if (!sel || !sel.value) return;
    const modal = document.getElementById('addGuestModal');
    const form = document.getElementById('addGuestForm');
    if (!modal || !form) return;
    form.reset();
    modal.classList.add('active');
    if (typeof lucide !== 'undefined') lucide.createIcons();
}
window.openAddGuestModal = openAddGuestModal;

function closeAddGuestModal() {
    const modal = document.getElementById('addGuestModal');
    if (modal) modal.classList.remove('active');
}
window.closeAddGuestModal = closeAddGuestModal;

async function submitAddGuest(ev) {
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
    const sel = document.getElementById('tournamentsAdminRegSelect');
    const tournamentId = sel ? sel.value : null;
    if (!tournamentId) {
        _tournamentsAdminToast(_tt('admin.tournaments.selectTournament'), 'error');
        return false;
    }
    const supabase = window.supabaseClient;
    if (!supabase) {
        _tournamentsAdminToast(_tt('admin.tournaments.error'), 'error');
        return false;
    }
    const f = (ev && ev.target) || document.getElementById('addGuestForm');
    const ratingRaw = f.rating ? String(f.rating.value).trim() : '';
    const payload = {
        p_tournament_id:    tournamentId,
        p_guest_first_name: f.first_name.value.trim(),
        p_guest_last_name:  f.last_name.value.trim(),
        p_guest_phone:      _normalisePhone(f.phone.value),
        p_guest_age:        parseInt(f.age.value, 10),
        p_guest_rating:     ratingRaw ? parseInt(ratingRaw, 10) : null,
        p_source:           'admin',
        // Admin override: bypass the league='R' guest gate so admins can add
        // any walk-in to a Titled tournament (spec decision #3).
        p_force:            true
    };
    try {
        const { data, error } = await supabase.rpc('register_for_tournament', payload);
        if (error) {
            console.error('register_for_tournament (guest) failed:', error);
            _tournamentsAdminToast(error.message || _tt('admin.tournaments.error'), 'error');
            return false;
        }
        if (data && data.ok === true) {
            _tournamentsAdminToast(_tt('admin.tournaments.guestRegistered'), 'success');
            closeAddGuestModal();
            await loadTournamentsAdminList();
            _populateTournamentsAdminRegDropdown();
            if (sel) sel.value = tournamentId;
            await showTournamentRegistrations(tournamentId);
        } else {
            _handleGuestRpcReason(data || {});
        }
    } catch (e) {
        console.error('submitAddGuest failed:', e);
        _tournamentsAdminToast(_tt('admin.tournaments.error'), 'error');
    }
    return false;
}
window.submitAddGuest = submitAddGuest;

// Convert an ISO timestamp (or null) to the "YYYY-MM-DDTHH:mm" string
// expected by <input type="datetime-local"> in the browser's local timezone.
function _isoToLocalDatetimeInput(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function showCreateTournamentModal() {
    const modal = document.getElementById('tournamentAdminModal');
    if (!modal) return;

    // Reset form
    document.getElementById('tournamentAdminId').value = '';
    const nameEl = document.getElementById('tournamentAdminName');
    nameEl.value = '';
    delete nameEl.dataset.autoFilled;
    document.getElementById('tournamentAdminInfo').value = '';
    document.getElementById('tournamentAdminDate').value = '';
    document.getElementById('tournamentAdminStartTime').value = '14:00';
    document.getElementById('tournamentAdminTimeFormat').value = 'Rapid 15+5';
    document.getElementById('tournamentAdminFee').value = '0';
    document.getElementById('tournamentAdminRounds').value = '7';
    document.getElementById('tournamentAdminCapacity').value = '24';
    document.getElementById('tournamentAdminStatus').value = 'open';
    document.getElementById('tournamentAdminLeague').value = 'C';
    document.getElementById('tournamentAdminDeadline').value = '';

    _populateTournamentsAdminBranchSelect(null);
    _wireTournamentAutoFillName();

    const titleEl = document.getElementById('tournamentAdminModalTitle');
    if (titleEl) titleEl.textContent = _tt('admin.tournaments.newButton');

    modal.classList.add('active');
    if (typeof lucide !== 'undefined') lucide.createIcons();
}
window.showCreateTournamentModal = showCreateTournamentModal;

function showEditTournamentModal(tournamentId) {
    const row = tournamentsAdminList.find(t => String(t.id) === String(tournamentId));
    if (!row) {
        _tournamentsAdminToast(_tt('admin.tournaments.error'), 'error');
        return;
    }
    const modal = document.getElementById('tournamentAdminModal');
    if (!modal) return;

    document.getElementById('tournamentAdminId').value = row.id;
    const nameEl = document.getElementById('tournamentAdminName');
    nameEl.value = row.name || '';
    // Clear auto-fill memo so we never overwrite an admin's chosen name when
    // they edit a tournament (any non-empty value is treated as custom).
    delete nameEl.dataset.autoFilled;
    document.getElementById('tournamentAdminInfo').value = row.info || '';
    document.getElementById('tournamentAdminDate').value = row.tournament_date || '';
    document.getElementById('tournamentAdminStartTime').value = row.start_time
        ? String(row.start_time).slice(0, 5) : '';
    document.getElementById('tournamentAdminTimeFormat').value = row.time_format || '';
    document.getElementById('tournamentAdminFee').value = row.registration_fee ?? 0;
    document.getElementById('tournamentAdminRounds').value = row.rounds ?? 7;
    document.getElementById('tournamentAdminCapacity').value = row.capacity ?? 24;
    document.getElementById('tournamentAdminStatus').value = row.status || 'open';
    document.getElementById('tournamentAdminLeague').value = row.league || 'C';
    // datetime-local needs local "YYYY-MM-DDTHH:mm" (no seconds, no Z).
    document.getElementById('tournamentAdminDeadline').value = _isoToLocalDatetimeInput(row.registration_deadline);

    _populateTournamentsAdminBranchSelect(row.branch_id);
    _wireTournamentAutoFillName();

    const titleEl = document.getElementById('tournamentAdminModalTitle');
    if (titleEl) titleEl.textContent = _tt('admin.tournaments.action.edit');

    modal.classList.add('active');
    if (typeof lucide !== 'undefined') lucide.createIcons();
}
window.showEditTournamentModal = showEditTournamentModal;

function closeTournamentAdminModal() {
    const modal = document.getElementById('tournamentAdminModal');
    if (modal) modal.classList.remove('active');
}
window.closeTournamentAdminModal = closeTournamentAdminModal;

async function submitTournamentAdminForm() {
    const supabase = window.supabaseClient;
    if (!supabase) {
        _tournamentsAdminToast(_tt('admin.tournaments.error'), 'error');
        return;
    }

    const id = document.getElementById('tournamentAdminId').value || null;
    const branchId = document.getElementById('tournamentAdminBranch').value || null;
    let name = document.getElementById('tournamentAdminName').value.trim();
    const info = document.getElementById('tournamentAdminInfo').value.trim();
    const date = document.getElementById('tournamentAdminDate').value;
    const startTime = document.getElementById('tournamentAdminStartTime').value;
    const timeFormat = document.getElementById('tournamentAdminTimeFormat').value.trim();
    const fee = parseFloat(document.getElementById('tournamentAdminFee').value);
    const rounds = parseInt(document.getElementById('tournamentAdminRounds').value, 10);
    const capacity = parseInt(document.getElementById('tournamentAdminCapacity').value, 10);
    const status = document.getElementById('tournamentAdminStatus').value;
    const league = document.getElementById('tournamentAdminLeague').value.trim();
    const deadlineRaw = document.getElementById('tournamentAdminDeadline').value;
    const registrationDeadline = deadlineRaw ? new Date(deadlineRaw).toISOString() : null;

    // Name is now optional in the UI; derive it from league + branch when
    // omitted so the unique-name DB constraint still gets a sensible value
    // (display layer composes a localized title at render time).
    if (!name && branchId && league) {
        const branch = tournamentsAdminBranches.find(b => b.id === branchId);
        const branchName = branch ? branch.name : '';
        name = branchName ? `League ${league} — ${branchName}` : `League ${league}`;
    }

    if (!branchId || !name || !date || !startTime || !timeFormat
        || isNaN(fee) || !rounds || rounds < 1 || !capacity || capacity < 1
        || !status || !league || !registrationDeadline) {
        _tournamentsAdminToast(_tt('admin.tournaments.error'), 'error');
        return;
    }

    const payload = {
        branch_id: branchId,
        name,
        info: info || null,
        tournament_date: date,
        start_time: startTime,
        time_format: timeFormat,
        registration_fee: fee,
        rounds,
        capacity,
        status,
        league,
        registration_deadline: registrationDeadline,
    };

    try {
        if (id) {
            const { error } = await supabase.from('tournaments').update(payload).eq('id', id);
            if (error) throw error;
            _tournamentsAdminToast(_tt('admin.tournaments.updated'), 'success');
        } else {
            const { error } = await supabase.from('tournaments').insert(payload);
            if (error) throw error;
            _tournamentsAdminToast(_tt('admin.tournaments.created'), 'success');
        }
        closeTournamentAdminModal();
        await loadTournamentsAdminList();
    } catch (e) {
        console.error('submitTournamentAdminForm failed:', e);
        _tournamentsAdminToast(_tt('admin.tournaments.error'), 'error');
    }
}
window.submitTournamentAdminForm = submitTournamentAdminForm;

async function deleteTournament(tournamentId) {
    const row = tournamentsAdminList.find(t => String(t.id) === String(tournamentId));
    const regCount = tournamentsAdminRegCounts.get(tournamentId) || 0;
    const baseMsg = _tt('admin.tournaments.confirmDelete');
    const msg = regCount > 0 ? `${baseMsg} (${regCount})` : baseMsg;
    if (!confirm(msg)) return;

    const supabase = window.supabaseClient;
    if (!supabase) {
        _tournamentsAdminToast(_tt('admin.tournaments.error'), 'error');
        return;
    }
    try {
        const { error } = await supabase.from('tournaments').delete().eq('id', tournamentId);
        if (error) throw error;
        _tournamentsAdminToast(_tt('admin.tournaments.deleted'), 'success');
        await loadTournamentsAdminList();
    } catch (e) {
        console.error('deleteTournament failed:', e);
        _tournamentsAdminToast(_tt('admin.tournaments.error'), 'error');
    }
}
window.deleteTournament = deleteTournament;

async function cancelTournament(tournamentId) {
    if (!confirm(_tt('admin.tournaments.confirmCancel'))) return;
    const supabase = window.supabaseClient;
    if (!supabase) {
        _tournamentsAdminToast(_tt('admin.tournaments.error'), 'error');
        return;
    }
    try {
        const { error } = await supabase
            .from('tournaments')
            .update({ status: 'cancelled' })
            .eq('id', tournamentId);
        if (error) throw error;
        _tournamentsAdminToast(_tt('admin.tournaments.cancelled'), 'success');
        await loadTournamentsAdminList();
    } catch (e) {
        console.error('cancelTournament failed:', e);
        _tournamentsAdminToast(_tt('admin.tournaments.error'), 'error');
    }
}
window.cancelTournament = cancelTournament;
