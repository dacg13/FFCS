// FFCS Automater - Main Automation Engine
// Event-driven FSM for VIT course registration (FFCS Mode) + continuous retry loop (Seat Sniper / Add Mode)

console.log('FFCS Automater initialized');

// ============================================================================
// CONSTANTS & SELECTORS
// ============================================================================

const SELECTORS = {
    // Page 1: Category Selection
    categoryRadio: 'input[name="registrationOption"]',
    proceedButton: 'button[type="button"][onclick*="viewRegistrationOption"]',

    // Page 2: Course List
    courseList: '#courseListForm, [id^="pageDivId"]', // the list itself, also when no row has a Proceed button
    courseTable: '.w3-table-all tbody tr',
    courseProceedButton: 'button[onclick*="callCourseRegistration"]',
    goBackButton: 'button[onclick*="goBack"]',
    homeButton: 'span.btn[onclick*="viewRegOption"]', // Green home button
    viewModifyButton: '[onclick*="modifySlots"]', // Header: View / Modify (registered courses with their slots)
    // View / Modify's Delete, then VTOP's "Do you want to delete above mentioned course ?" Yes, then the emailed code
    deleteButton: '[onclick*="processDeleteCourseRegistration"]',
    deleteYesButton: '[onclick*="processDeleteOTPCourseRegistration"]',
    otpBox: '#mailOTP:not([type="hidden"])',

    // Page 3: Registration
    theoryRadio: 'input[name="classnbr1"]',
    labRadio: 'input[name="classnbr2"]',
    projectRadio: 'input[name="classnbr3"]',
    courseOptionRadio: 'input[name="CourseOption"][value="RGR"]',
    registerButton: 'button[onclick*="registerCourse"]',

    // Loading indicator
    blockUI: '.blockUI',

    // Result dialog (SweetAlert v1 / sweetalert2 / swal v2)
    alertBox: '.sweet-alert, .swal2-popup, .swal-modal'
};

const PAGE_TYPES = {
    UNKNOWN: 'unknown',
    CATEGORY_SELECTION: 'category_selection',
    COURSE_LIST: 'course_list',
    REGISTRATION: 'registration',
    SUCCESS: 'success',
    ERROR: 'error'
};

// ============================================================================
// FSM STATE DEFINITIONS
// ============================================================================

const FSM_STATES = {
    IDLE: 'idle',
    NAVIGATE_CATEGORY: 'navigate_category',
    FIND_COURSE: 'find_course',
    SELECT_FACULTY: 'select_faculty',
    AWAIT_LAB_SLOTS: 'await_lab_slots',
    SELECT_LAB_SLOT: 'select_lab_slot',
    SUBMIT_REGISTRATION: 'submit_registration',
    VERIFY_SUCCESS: 'verify_success',
    NEXT_PRIORITY: 'next_priority',
    COMPLETE: 'complete',
    ERROR: 'error',
    SNIPER: 'add_mode' // Seat Sniper loop (outside the FFCS FSM)
};

let currentState = FSM_STATES.IDLE;
let stateData = {
    priorities: [],
    currentPriorityIndex: 0,
    currentFacultyIndex: 0,
    priorityRetries: 0, // FFCS re-runs of the current priority (see retryPriority)
    registrationSuccess: false,
    activityLog: []
};

let isRunning = false;
let isPaused = false;
let automationMode = 'standard'; // 'standard' = FFCS Mode, 'add' = Seat Sniper
let loopActive = false; // true until the current run's loop has fully unwound

const STOPPED_MESSAGE = 'Automation stopped';
// ponytail: fixed retry cap/backoff for Seat Sniper; make them settings if long unattended runs need more
const MAX_SNIPER_ERRORS = 10000000;
let SNIPER_ERROR_BACKOFF_MS = 2000; // let: test/mock-vtop.html shortens it

const POLL_MS = 10;
// ponytail: fixed backup limit. A request that fails is retried at once (see failedLoads); one that neither answers
// nor fails is treated as dead after LOAD_TIMEOUT_MS and clicked again, which sends a duplicate request when VTOP is
// merely slower than this (slow network, throttling); raise it if that happens
let LOAD_TIMEOUT_MS = 30000; // let: test/mock-vtop.html shortens it
const LOAD_RETRIES = 3;
const LOADING_MESSAGE = 'VTOP is stuck loading';
const MAX_PRIORITY_RETRIES = 3; // FFCS: re-runs of one course when VTOP is stuck or a result is unclear
const SETTLE_MS = 100; // time VTOP gets to start a load from a dialog's OK button, see waitForOwnLoad

// ============================================================================
// PAGE DETECTION
// ============================================================================

function detectCurrentPage() {
    // Category selection page
    if (document.querySelector(SELECTORS.categoryRadio)) {
        return PAGE_TYPES.CATEGORY_SELECTION;
    }

    // Course list page. Registered rows have no Proceed button, so a list whose courses are all registered
    // (e.g. the compulsory list after registering its one course) is recognised by the list itself
    if (document.querySelector(SELECTORS.courseProceedButton) || document.querySelector(SELECTORS.courseList)) {
        return PAGE_TYPES.COURSE_LIST;
    }

    // Registration page (has faculty/slot selection)
    if (document.querySelector(SELECTORS.theoryRadio) ||
        document.querySelector(SELECTORS.labRadio) ||
        document.querySelector(SELECTORS.registerButton)) {
        return PAGE_TYPES.REGISTRATION;
    }

    return PAGE_TYPES.UNKNOWN;
}

/**
 * The expected page is rendered and the previous view is gone.
 * VTOP renders each response before unblocking, so a loader that is still fading out doesn't count as loading.
 */
function pageReady(expectedPageType, staleElement = null) {
    return detectCurrentPage() === expectedPageType && !staleElement?.isConnected;
}

/**
 * Resolve true once condition() holds, false after timeout. Polls, and also re-checks on every DOM change,
 * because Chrome throttles timers in background tabs while DOM changes still arrive promptly
 */
function waitUntil(condition, timeout = LOAD_TIMEOUT_MS) {
    const deadline = Date.now() + timeout;

    return new Promise((resolve, reject) => {
        let timer = null;
        let settled = false;
        const observer = new MutationObserver(() => check());

        const finish = (settle, value) => {
            settled = true;
            clearTimeout(timer);
            observer.disconnect();
            settle(value);
        };

        const check = () => {
            if (settled) return;
            if (!isRunning) return finish(reject, new Error(STOPPED_MESSAGE));
            if (condition()) return finish(resolve, true);
            if (Date.now() > deadline) return finish(resolve, false);
            clearTimeout(timer);
            timer = setTimeout(check, POLL_MS);
        };

        observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
        check();
    });
}

// Page loads that failed so far, counted by scripts/vtop-requests.js in VTOP's own page (its jQuery's ajaxError)
const failedLoads = () => Number(document.documentElement.dataset.ffcsAjaxFailed) || 0;

/**
 * Click a VTOP control and wait until done() holds.
 * VTOP's $.ajax calls have no error handler, so a failed request leaves the loader up and the page unchanged:
 * the stuck loader is cleared and the click retried (at once when VTOP reports the failure, otherwise after
 * LOAD_TIMEOUT_MS), up to LOAD_RETRIES times. A slow request that is still loading is waited for.
 * VTOP can also answer with a dialog instead of the page (e.g. Proceed on a course: "Registration under grade
 * improvement is not permitted now."): its OK is pressed and the step fails with VTOP's words at once
 */
async function clickAndWait(element, done, what, { settleUnknownMs = 0, ignoreSamePageUnknown = false } = {}) {
    // Landed on an unknown page with nothing loading: fail now (FFCS goes Home and resumes) instead of timing out
    const unknownPage = () => detectCurrentPage() === PAGE_TYPES.UNKNOWN &&
        !document.querySelector(SELECTORS.blockUI) &&
        (!ignoreSamePageUnknown || !element.isConnected);

    for (let attempt = 1; ; attempt++) {
        await closeLeftoverDialog(); // so a dialog seen below is this click's answer
        await clickGap();
        const failedBefore = failedLoads();
        const failed = () => failedLoads() > failedBefore;
        instantClick(element);
        await waitUntil(() => done() || unknownPage() || failed() || !!findVisibleDialog());
        if (done()) return;

        if (settleUnknownMs && unknownPage() && !failed() && !findVisibleDialog()) {
            await waitUntil(() => done() || failed() || !!findVisibleDialog(), settleUnknownMs);
            if (done()) return;
        }

        const dialog = findVisibleDialog();
        if (dialog) {
            const text = dialogText(dialog);
            await waitAndClickSweetAlertOk(3000);
            // Only a notice if the page still arrives behind it (it was loading); otherwise VTOP said no
            await waitUntil(() => done() || !document.querySelector(SELECTORS.blockUI));
            if (done()) return;
            throw new Error(text);
        }

        if (unknownPage()) {
            throw new Error(`VTOP showed an unexpected page instead of the ${what}`);
        }
        if (!document.querySelector(SELECTORS.blockUI)) {
            throw new Error(`Timed out waiting for the ${what}`);
        }

        clearStuckLoader();
        // A button gone with its page can't be clicked again; a kept Proceed (openKeptCourse) never is on the page
        if (attempt > LOAD_RETRIES || (!element.isConnected && element.parentNode)) {
            throw new Error(LOADING_MESSAGE);
        }
        logActivity(`${failed() ? 'VTOP request failed' : 'VTOP not responding'} (${what}), retrying ${attempt}/${LOAD_RETRIES}`, 'warning');
    }
}

/**
 * VTOP's dialog OK button can start a page load of its own: give it SETTLE_MS to start and,
 * only if it does, wait until that response is rendered (or the load hangs past LOAD_TIMEOUT_MS).
 * Only an unknown page (e.g. the compulsory course's result page) does this; behind the dialog of a normal
 * result VTOP has already rendered the course list or registration page, so there's nothing to wait for
 */
async function waitForOwnLoad() {
    if (detectCurrentPage() !== PAGE_TYPES.UNKNOWN) return;

    const oldLoaders = new Set(document.querySelectorAll(SELECTORS.blockUI));
    const content = document.querySelector('#page-wrapper > *');
    const loading = () => Array.from(document.querySelectorAll(SELECTORS.blockUI)).some(loader => !oldLoaders.has(loader));
    const failedBefore = failedLoads();

    if (await waitUntil(loading, SETTLE_MS)) {
        logActivity('VTOP started loading after OK, waiting for it...', 'debug');
        await waitUntil(() => !loading() || (content && !content.isConnected) || failedLoads() > failedBefore);
    }
}

// A VTOP dialog still on screen before a click: the last one fading out (wait for it), or one nobody answered
// (press its OK), which would otherwise be read as the next click's answer
async function closeLeftoverDialog() {
    if (!findVisibleDialog() || await waitUntil(() => !findVisibleDialog(), 1000)) return;
    logActivity(`Closing a VTOP dialog left open: ${dialogText(findVisibleDialog())}`, 'debug');
    await waitAndClickSweetAlertOk(3000);
    await waitUntil(() => !findVisibleDialog(), 1000);
}

// Remove VTOP's loader overlay; its next $.blockUI call starts clean
function clearStuckLoader() {
    document.querySelectorAll(SELECTORS.blockUI).forEach(element => element.remove());
}

// ============================================================================
// LOGGING & ACTIVITY TRACKING
// ============================================================================

function logActivity(message, type = 'info', details = null, notify = null, outcome = null, taken = null) {
    const timestamp = new Date().toLocaleTimeString();
    const priority = stateData.priorities[stateData.currentPriorityIndex];

    const logEntry = {
        timestamp,
        message,
        type,
        priorityIndex: stateData.currentPriorityIndex + 1,
        totalPriorities: stateData.priorities.length,
        state: currentState,
        courseCode: priority?.courseCode || 'N/A',
        facultyIndex: stateData.currentFacultyIndex + 1,
        details: details,
        // Discord event for the overlay: { kind: 'check' | 'seatFound' | 'registered' | 'error' | 'trouble' | 'recovered' | 'stopped', ... }
        notify,
        // Final result of this priority for the overlay's highlight: see outcomeOf
        outcome,
        // A slot now taken, for the overlay's Slots Taken section: { courseCode, slot, source: 'before' | 'run' }
        taken
    };

    stateData.activityLog.push(logEntry);
    if (outcome) {
        stateData.lastOutcome = outcome; // read by NEXT_PRIORITY for "stop after an unsuccessful priority"
    }

    // Enhanced console logging with colors
    const colors = {
        info: '\x1b[36m',      // Cyan
        success: '\x1b[32m',   // Green
        warning: '\x1b[33m',   // Yellow
        error: '\x1b[31m',     // Red
        debug: '\x1b[90m'      // Gray
    };
    const reset = '\x1b[0m';
    const color = colors[type] || colors.info;

    console.log(
        `${color}[${type.toUpperCase()}]${reset} ` +
        `[Priority ${logEntry.priorityIndex}/${logEntry.totalPriorities}] ` +
        `[${currentState}] ${message}`
    );

    if (details) {
        console.log(`  └─ Details:`, details);
    }

    // Send to popup
    try {
        chrome.runtime.sendMessage({
            action: 'activityLog',
            log: logEntry
        });
    } catch (e) {
        // Popup might be closed
        console.log('  └─ (Popup not available for logging)');
    }
}

/**
 * Final result of the current priority: { courseCode, courseType, status: 'registered' | 'failed', reason }
 */
function outcomeOf(status, reason = '') {
    const priority = stateData.priorities[stateData.currentPriorityIndex];
    return { courseCode: priority?.courseCode, courseType: priority?.courseType, status, reason };
}

function logStateTransition(fromState, toState, reason = '') {
    const message = `State transition: ${fromState} → ${toState}${reason ? ` (${reason})` : ''}`;
    logActivity(message, 'debug', {
        fromState,
        toState,
        reason,
        priorityIndex: stateData.currentPriorityIndex,
        facultyIndex: stateData.currentFacultyIndex
    });
}

function logError(error, context = 'Unknown') {
    const errorMessage = error?.message || String(error);
    const errorStack = error?.stack || '';
    const errorDetails = {
        message: errorMessage,
        context: context,
        stack: errorStack,
        name: error?.name || 'Error',
        priority: stateData.currentPriorityIndex + 1,
        faculty: stateData.currentFacultyIndex + 1
    };

    console.error(`[ERROR] ${context}:`, error);
    logActivity(
        `${context}: ${errorMessage}`,
        'error',
        {
            error: errorMessage,
            fullDetails: errorStack ? errorStack.split('\n').slice(0, 3).join('\n') : errorMessage
        }
    );
}

// ============================================================================
// NAVIGATION FUNCTIONS
// ============================================================================

async function navigateToCategory(categoryValue) {
    logActivity(`Opening ${categoryValue}`, 'info', {
        categoryValue,
        currentPage: detectCurrentPage()
    });

    // Category mapping: user-friendly names to website codes
    const CATEGORY_MAP = {
        'compulsory': 'COMP',
        'compulsory course': 'COMP',
        'program core': 'PC',
        'programme core': 'PC',
        'program elective': 'PE',
        'programme elective': 'PE',
        'university core': 'UC',
        'uni core': 'UC',
        'university elective': 'UE',
        'uni elective': 'UE',
        'specialization elective': 'SPE',
        'bridge course': 'BC',
        'non credit': 'NC',
        'non credit course': 'NC',
        'cal to cbcs': 'CALCBCS',
        're-registration': 'RR',
        're registration': 'RR'
    };

    // Normalize and map the category value
    const normalized = categoryValue.toLowerCase().trim();
    const targetCode = CATEGORY_MAP[normalized] || categoryValue.toUpperCase();

    logActivity(`Mapped "${categoryValue}" → "${targetCode}"`, 'debug', {
        original: categoryValue,
        normalized,
        targetCode
    });

    const page = detectCurrentPage();
    logActivity(`Current page type: ${page}`, 'debug', { pageType: page });
    stateData.listCategory = null; // set again once this category's list is open

    if (page !== PAGE_TYPES.CATEGORY_SELECTION) {
        // Home sits in VTOP's header on every page, unknown ones too (e.g. VTOP's result page after a
        // compulsory course), and goes straight to category selection
        const homeBtn = document.querySelector(SELECTORS.homeButton);
        if (homeBtn) {
            logActivity('Going to category selection via Home', 'debug');
            await clickAndWait(homeBtn, () => pageReady(PAGE_TYPES.CATEGORY_SELECTION), 'category selection');
        } else {
            // Go Back: registration page → course list → category selection
            const goBackBtn = document.querySelector(SELECTORS.goBackButton);
            if (!goBackBtn || page === PAGE_TYPES.UNKNOWN) {
                throw new Error('Cannot reach the category page (no Home button)');
            }
            const target = page === PAGE_TYPES.REGISTRATION ? PAGE_TYPES.COURSE_LIST : PAGE_TYPES.CATEGORY_SELECTION;
            logActivity('Home button not found, using Go Back button...', 'debug');
            await clickAndWait(goBackBtn, () => pageReady(target), target.replace(/_/g, ' '));
            if (target === PAGE_TYPES.COURSE_LIST) {
                return navigateToCategory(categoryValue);
            }
        }
        logActivity('Category page loaded', 'debug');
    }

    // Find and select the radio button
    const radios = Array.from(document.querySelectorAll(SELECTORS.categoryRadio));
    logActivity(`Searching ${radios.length} categories for: ${targetCode}`, 'debug');

    const labelOf = radio => radio.parentElement?.textContent.trim() || '';
    const availableCategories = radios.map(radio => `${radio.value} - ${labelOf(radio)}`);

    // Match by code (exact) first; fall back to a label substring only when no code matches
    const targetRadio =
        radios.find(radio => radio.value === targetCode || radio.value.toLowerCase() === normalized) ||
        radios.find(radio => labelOf(radio).toLowerCase().includes(normalized));

    if (targetRadio) {
        logActivity(`Found matching category: ${labelOf(targetRadio)} [${targetRadio.value}]`, 'debug', {
            searchTerm: categoryValue,
            mappedCode: targetCode,
            foundValue: targetRadio.value,
            foundLabel: labelOf(targetRadio)
        });
    }

    if (!targetRadio) {
        logActivity(
            `Category not found: ${categoryValue} (mapped to ${targetCode})`,
            'debug',
            {
                searchTerm: categoryValue,
                mappedCode: targetCode,
                available: availableCategories
            }
        );
        throw new Error(`Category "${categoryValue}" not found on VTOP`);
    }

    await clickGap();
    const radioClickPromise = once(targetRadio, 'click', { timeout: 600 })
        .catch(error => {
            logActivity('Timeout waiting for category radio click confirmation (continuing)', 'debug', {
                categoryValue,
                error: error.message
            });
        });

    // Click the radio button
    instantClick(targetRadio);
    await radioClickPromise;
    logActivity(`Selected category: ${categoryValue}`, 'debug');

    // Click Proceed button
    const proceedBtn = document.querySelector(SELECTORS.proceedButton);
    if (!proceedBtn) {
        throw new Error('Proceed button not found on the category page');
    }

    logActivity('Clicking Proceed, waiting for course list...', 'debug');
    await clickAndWait(proceedBtn, () => pageReady(PAGE_TYPES.COURSE_LIST), 'course list');
    stateData.listCategory = normalizeText(categoryValue);
    logActivity('Course list loaded', 'debug');
}

// ============================================================================
// KEPT PROCEED BUTTONS
// VTOP's Proceed opens a course from any page, whatever list (if any) is showing: it posts the course id its button
// carries. So the Proceed button of each course in the run, seen in a list of the course's own category, is kept (a
// copy) and pressed later instead of Home → category → Proceed or Go Back → Proceed: one request instead of two or
// three (vtopreg, off-peak: about 60 ms instead of 175-285 ms)
// ============================================================================

// The open list's Proceed buttons for the run's courses of this category: { button, type } per priority
function keepProceedButtons() {
    if (!stateData.listCategory) return; // which category's list this is isn't known
    for (const row of document.querySelectorAll(SELECTORS.courseTable)) {
        const button = row.querySelector(SELECTORS.courseProceedButton);
        const parts = (row.querySelector('td')?.textContent || '').split('-').map(part => part.trim());
        if (!button || parts.length < 3) continue;
        for (const priority of stateData.priorities) {
            // Only from the priority's own category: a course listed in two categories counts for the one it's taken in
            if (normalizeText(priority.courseCategory) === stateData.listCategory &&
                courseMatches(parts[0], parts.at(-1), priority.courseCode, priority.courseType)) {
                stateData.proceeds.set(priority, { button: button.cloneNode(true), type: parts.at(-1) });
            }
        }
    }
}

// Open the priority's course with its kept Proceed button, from whatever page VTOP shows. False when there is none,
// or when it didn't work (it's forgotten and the caller opens the course from its list); a stop, a stuck VTOP or a
// sign-out is thrown as usual
async function openKeptCourse(priority) {
    const kept = stateData.proceeds.get(priority);
    if (!kept) return false;
    const code = priority.courseCode.toUpperCase();
    logActivity(`Opening ${code} with its kept Proceed button`, 'debug');
    stateData.listCategory = null; // where VTOP's Go Back leads from here isn't known
    if (!priority.detectedType) detectCourseType(priority, kept.type);
    const oldPage = document.getElementById('page-wrapper')?.firstElementChild; // replaced once the course page is in
    try {
        await clickAndWait(kept.button, () => pageReady(PAGE_TYPES.REGISTRATION, oldPage), 'registration page');
        // Never another course's page (an attendance reset's button is made, not seen in a list). VTOP's hidden
        // courseCodehid names the course on vtopreg (its crCourseCode, a theory + lab pair's other half)
        const opened = document.querySelector('#page-wrapper [name="courseCodehid"]')?.value;
        if (opened ? !sameCourse(opened, code)
            : !document.getElementById('page-wrapper')?.textContent.toUpperCase().includes(code.replace(/[LP]$/, ''))) {
            throw new Error(`VTOP opened another course, not ${code}`);
        }
    } catch (error) {
        if (!isRunning || error.message === LOADING_MESSAGE || signedOut()) throw error;
        stateData.proceeds.delete(priority);
        logActivity(`Kept Proceed for ${code} didn't work (${error.message}), opening it from its list`, 'debug');
        return false;
    }
    detectCourseType(priority);
    return true;
}

/**
 * Does a course-list row (code + type) belong to the priority?
 * TH+LO (B.Tech theory + lab pair, e.g. BECE204L - TH / BECE204P - LO): either row opens the same
 * theory + lab registration page, so match the code with or without its L/P suffix and accept TH or LO
 */
function courseMatches(rowCode, rowType, courseCode, courseType) {
    if (courseType.toUpperCase() === 'AUTO') {
        return rowCode.toUpperCase() === courseCode.toUpperCase(); // the row tells the type (detectCourseType)
    }
    if (courseType.toUpperCase() === 'TH+LO') {
        const pairBase = code => code.toUpperCase().replace(/[LP]$/, '');
        return pairBase(rowCode) === pairBase(courseCode) && ['TH', 'LO'].includes(rowType.toUpperCase());
    }
    return rowCode.toUpperCase() === courseCode.toUpperCase() && rowType.toUpperCase() === courseType.toUpperCase();
}

// The type the engine works with: the priority's own, or for "Auto" the one read from VTOP (detectCourseType)
const courseTypeOf = priority => (priority.detectedType || priority.courseType).toUpperCase();

/**
 * "Auto": the course's type from VTOP. The list row says it (TH, ETL, ELP, ETP, LO, SS, ...); a TH or LO row whose
 * registration page lists theory and lab classes together is a B.Tech theory + lab pair, handled as TH+LO.
 * Called with the row's type when the row is found, then again once its registration page is open
 */
function detectCourseType(priority, rowType) {
    if (priority.courseType.toUpperCase() !== 'AUTO') return;
    let type = rowType ? rowType.toUpperCase() : priority.detectedType;
    if (!rowType && ['TH', 'LO'].includes(type) &&
        document.querySelector(SELECTORS.theoryRadio) && document.querySelector(SELECTORS.labRadio)) {
        type = 'TH+LO';
    }
    if (!rowType && type !== priority.detectedType) {
        logActivity(`${priority.courseCode}: theory and lab together, registering as TH+LO`, 'info');
    } else if (rowType) {
        logActivity(`${priority.courseCode}: type ${type} on VTOP`, 'info');
    }
    priority.detectedType = type;
}

async function findAndSelectCourse(priority) {
    const { courseCode, courseType } = priority;
    logActivity(`Looking for course: ${courseCode} (${courseType})`, 'debug', {
        courseCode,
        courseType
    });

    const page = detectCurrentPage();
    if (page !== PAGE_TYPES.COURSE_LIST) {
        throw new Error('Course list did not open');
    }
    keepProceedButtons();

    // Try to find the course across multiple pages
    const maxPages = 10; // Safety limit
    let currentPageNum = 1;
    const foundCourses = []; // Every course seen across pages, for the not-found report

    for (let pageAttempt = 0; pageAttempt < maxPages; pageAttempt++) {
        const rows = document.querySelectorAll(SELECTORS.courseTable);
        logActivity(`Scanning ${rows.length} courses on page ${currentPageNum}...`, 'debug');

        for (const row of rows) {
            const firstCell = row.querySelector('td:first-child');
            if (!firstCell) continue;

            const cellText = firstCell.textContent.trim();

            // Parse: "CSI2006 - Microprocessor and Interfacing Techniques - ETL"
            const parts = cellText.split('-').map(p => p.trim());

            if (parts.length >= 3) {
                const code = parts[0].trim();
                const name = parts.slice(1, -1).join(' - ').trim();
                const type = parts[parts.length - 1].trim();

                foundCourses.push({ code, type, name });

                // Case-insensitive matching
                if (courseMatches(code, type, courseCode, courseType)) {

                    logActivity(
                        `Found course: ${code} - ${name} (${type}) on page ${currentPageNum}`,
                        'debug',
                        { code, name, type, page: currentPageNum }
                    );

                    // Check if course is already registered
                    const statusCell = row.querySelector('td:nth-child(7)'); // STATUS column
                    if (statusCell) {
                        const statusText = statusCell.textContent.trim();
                        if (statusText.toLowerCase().includes('registered')) {
                            logActivity(
                                `${courseCode} already registered`,
                                'success',
                                { code, status: statusText },
                                null,
                                outcomeOf('registered', 'Already registered')
                            );
                            return 'ALREADY_REGISTERED'; // Special return value to indicate skip
                        }
                    }

                    // Find Proceed button in this row - try multiple selectors
                    let proceedBtn = row.querySelector(SELECTORS.courseProceedButton);
                    if (!proceedBtn) {
                        // Try alternative selector
                        proceedBtn = row.querySelector('button[type="button"][onclick*="callCourseRegistration"]');
                    }
                    if (!proceedBtn) {
                        // Try finding button in the last td
                        const lastCell = row.querySelector('td:last-child');
                        if (lastCell) {
                            proceedBtn = lastCell.querySelector('button');
                        }
                    }

                    if (!proceedBtn) {
                        logActivity(
                            'Proceed button not found for course',
                            'debug',
                            {
                                rowHTML: row.innerHTML.substring(0, 500), // First 500 chars
                                selector: SELECTORS.courseProceedButton
                            }
                        );
                        throw new Error('Course has no Proceed button');
                    }

                    detectCourseType(priority, type);
                    logActivity('Clicking Proceed, loading registration page...', 'debug');
                    await clickAndWait(proceedBtn, () => pageReady(PAGE_TYPES.REGISTRATION), 'registration page');
                    logActivity('Registration page loaded', 'debug');
                    detectCourseType(priority);

                    return true;
                }
            }
        }

        // Course not found on this page, try next page
        logActivity(
            `Course ${courseCode} not found on page ${currentPageNum}, checking for next page...`,
            'debug',
            { foundCourses: foundCourses.map(c => c.code) }
        );

        // VTOP renders every page of the list at once (pageDivId1..N, shown/hidden by getResults2),
        // so the scan above already covered them; only a server-paged list needs the "»" link
        const nextBtn = document.querySelector('.pagination li:last-child a');
        if (document.querySelector('[id^="pageDivId"]') || !nextBtn || nextBtn.parentElement.classList.contains('disabled')) {
            logActivity('No more pages to check', 'debug');
            break;
        }

        logActivity('Navigating to next page...', 'debug');
        // rows[0] detaches once the next page renders
        await clickAndWait(nextBtn, () => pageReady(PAGE_TYPES.COURSE_LIST, rows[0]), 'next page of courses');
        currentPageNum++;
    }

    logActivity(
        `Course not found: ${courseCode} (${courseType})`,
        'debug',
        {
            searchCode: courseCode,
            searchType: courseType,
            foundCourses: foundCourses.slice(0, 10) // Log first 10 found courses
        }
    );
    throw new Error('Course not found in this category');
}

// ============================================================================
// FACULTY & SLOT SELECTION
// ============================================================================

// VTOP pads some names with double spaces ("SURESH BABU  N"): compare with runs of whitespace collapsed
const normalizeText = text => (text || '').replace(/\s+/g, ' ').trim().toLowerCase();

function matchFaculty(facultyName, rule, pattern) {
    if (!facultyName) return false;
    if (!rule) return true; // No rule configured: accept any

    const name = normalizeText(facultyName);
    const pat = normalizeText(pattern);

    switch (rule) {
        case 'first':
            return true; // Match first available
        case 'contains':
            return name.includes(pat);
        case 'starts':
            return name.startsWith(pat);
        case 'exact':
            return name === pat;
        default:
            return false;
    }
}

function matchSlot(slotName, rule, pattern) {
    if (!slotName) return false;
    if (!rule) return true; // No rule configured: accept any

    const slot = normalizeText(slotName);
    const pat = normalizeText(pattern);

    switch (rule) {
        case 'first':
        case 'free': // first free: the clash check (rowClash) passes over taken slots
            return true;
        case 'contains':
            return slot.includes(pat);
        case 'specific':
            return slot === pat;
        default:
            return false;
    }
}

// ============================================================================
// SLOTS TAKEN AND CLASHES (setting "Skip slots that clash")
// A slot is read as its parts: "A1+TA1" takes A1 and TA1, "L31+L32" takes L31 and L32. Two slots clash when
// they share a part. Taken: your registered courses (View / Modify, read at START) and courses registered in the run.
// VTOP's hidden clash data for a slot row (clashSlots1 / clashSlots2, e.g. the lab hours a theory slot overlaps)
// counts too: a row whose clash data names a taken part is out, and so is a row in a part that the clash data of a
// course registered in the run names. Clash data is never compared with clash data
// ============================================================================

// "G1+TG1" -> ['G1', 'TG1']; anything that isn't a slot name (NIL, -, NA) is left out
const slotParts = slot => (slot || '').toUpperCase().split(/[+,\s/]+/).filter(part => /^[A-Z]{1,4}\d{1,2}$/.test(part));

// VIT's weekly timetable: the theory slot of each 50-minute period (- for none), and the times of the six
// 100-minute lab sessions a day, each a pair of lab slots (Monday L1+L2, L3+L4, L5+L6, L31+L32, ...).
// Checked against the FFCS planner's clash table (github.com/praveenkumar2K06/ffcs-planner, MIT)
const THEORY_GRID = {
    MON: 'A1 F1 D1 TB1 TG1 - - A2 F2 D2 TB2 TG2',
    TUE: 'B1 G1 E1 TC1 TAA1 - - B2 G2 E2 TC2 TAA2',
    WED: 'C1 A1 F1 - - - - C2 A2 F2 TD2 TBB2',
    THU: 'D1 B1 G1 TE1 TCC1 - - D2 B2 G2 TE2 TCC2',
    FRI: 'E1 C1 TA1 TF1 TD1 - - E2 C2 TA2 TF2 TDD2'
};
const THEORY_TIMES = ['08:00-08:50', '09:00-09:50', '10:00-10:50', '11:00-11:50', '12:00-12:50', null, null,
    '14:00-14:50', '15:00-15:50', '16:00-16:50', '17:00-17:50', '18:00-18:50'];
const LAB_TIMES = ['08:00-09:40', '09:50-11:30', '11:40-13:20', '14:00-15:40', '15:51-17:30', '17:40-19:20'];

// Theory and lab slot parts that meet: A1 <-> L1, L2, L13, L14 (Monday 8:00 and Wednesday 9:00), and back
const TIMETABLE_CLASHES = (() => {
    const minutes = range => range.split('-').map(time => time.split(':').reduce((h, m) => h * 60 + Number(m), 0));
    const clashes = new Map();
    const link = (a, b) => [[a, b], [b, a]].forEach(([x, y]) => clashes.set(x, (clashes.get(x) || new Set()).add(y)));
    Object.values(THEORY_GRID).forEach((periods, day) => periods.split(' ').forEach((theory, period) => {
        if (theory === '-') return;
        const [start, end] = minutes(THEORY_TIMES[period]);
        LAB_TIMES.forEach((session, index) => {
            const [labStart, labEnd] = minutes(session);
            if (start >= labEnd || labStart >= end) return;
            const first = (index < 3 ? 0 : 30) + 6 * day + 2 * (index % 3) + 1;
            link(theory, `L${first}`);
            link(theory, `L${first + 1}`);
        });
    }));
    return clashes;
})();

// Two slot parts clash: the same part, or a theory and a lab part that meet in the timetable
const partsClash = (a, b) => a === b || !!TIMETABLE_CLASHES.get(a)?.has(b);

// "A1 is taken by MAT1001" or, for a theory and lab meeting, "A1 meets L1 (PHY1001)"
const clashWords = clash => clash.part === clash.takenPart
    ? `${clash.part} is taken by ${clash.courseCode}`
    : `${clash.part} meets ${clash.takenPart} (${clash.courseCode})`;

// The same course (or the other half of its theory + lab pair) never clashes with itself
const sameCourse = (a, b) => a.toUpperCase().replace(/[LP]$/, '') === b.toUpperCase().replace(/[LP]$/, '');

// rows: [{ slot, clashSlots }], a registered course's slot rows (clashSlots only known for rows the run picked)
function takeSlots(courseCode, rows, source) {
    for (const { slot, clashSlots } of rows) {
        const parts = slotParts(slot);
        if (!parts.length) continue;
        stateData.takenSlots.push({ courseCode, slot, parts, clashParts: slotParts(clashSlots) });
        logActivity(`Slot ${slot} taken by ${courseCode}`, 'debug', null, null, null, { courseCode, slot, source });
    }
}

// What an own slot part or a clash data part runs into: { part, takenPart, courseCode } or null
function findClash(courseCode, ownParts, clashParts = []) {
    for (const taken of stateData.takenSlots) {
        if (sameCourse(taken.courseCode, courseCode)) continue;
        for (const part of ownParts) {
            const takenPart = taken.parts.find(other => partsClash(part, other)) || (taken.clashParts.includes(part) && part);
            if (takenPart) return { part, takenPart, courseCode: taken.courseCode };
        }
        const part = clashParts.find(p => taken.parts.includes(p));
        if (part) return { part, takenPart: part, courseCode: taken.courseCode };
    }
    return null;
}

// Slot rule "First free (no clash)": that preference skips slots that clash, with the setting on or off
const avoidsClashes = pref => stateData.skipClashes || [pref.theorySlotRule, pref.labSlotRule, pref.slotRule].includes('free');
// Your slots are read from View / Modify at START for the setting or a "First free" preference
const needsTakenSlots = () => stateData.skipClashes ||
    stateData.priorities.some(priority => getFacultyPrefs(priority).some(avoidsClashes));

// The taken slot a row (theory or lab) on the registration page runs into, by its slot or VTOP's clash data, or null
const rowClash = (priority, option, pref) => avoidsClashes(pref)
    ? findClash(priority.courseCode, slotParts(option.slot), slotParts(option.clashSlots))
    : null;

/**
 * The taken slot a preference names for sure, or null. Its "contains" / "specific" slot values are read as whole
 * slots ("G1" is the slot G1); ETL, ELP and TH+LO name a theory and a lab slot, and both have to be free
 */
function clashOfPreference(priority, pref) {
    if (!stateData.skipClashes) return null;
    const type = courseTypeOf(priority);
    const named = [];
    if (type !== 'LO' && ['contains', 'specific'].includes(pref.theorySlotRule)) named.push(pref.theorySlotValue);
    const labRule = pref.labSlotRule || pref.slotRule;
    // "Auto" before VTOP has told the type: a lab rule the preference sets counts too
    if (['ETL', 'ELP', 'LO', 'TH+LO', 'AUTO'].includes(type) && ['contains', 'specific'].includes(labRule)) {
        named.push(pref.labSlotRule ? pref.labSlotValue : pref.slotValue);
    }
    return findClash(priority.courseCode, named.flatMap(slotParts));
}

// Every preference of the priority names a taken slot: why it isn't even opened, or null
function clashSkipReason(priority) {
    const prefs = getFacultyPrefs(priority);
    const clashes = prefs.map(pref => clashOfPreference(priority, pref));
    if (!prefs.length || clashes.some(clash => !clash)) return null;
    const reasons = [...new Set(clashes.map(clashWords))];
    return `slot ${reasons.join(', ')}`;
}

// Your registered courses and their slots from VTOP's View / Modify table: [{ courseCode, slot }], or null
function registeredCourseRows(root = document.getElementById('page-wrapper')) {
    for (const table of root?.querySelectorAll('table') || []) {
        const header = Array.from(table.querySelectorAll('tr'))
            .find(tr => Array.from(tr.children).some(cell => normalizeText(cell.textContent) === 'slot'));
        if (!header) continue;
        const columns = Array.from(header.children, cell => normalizeText(cell.textContent));
        const slotColumn = columns.indexOf('slot');
        const courseColumn = columns.findIndex(text => text.startsWith('course detail'));
        if (courseColumn < 0) continue; // the registration page's slot table, not View / Modify

        const rows = Array.from(table.querySelectorAll('tr'));
        return rows.slice(rows.indexOf(header) + 1).map(tr => {
            const cells = Array.from(tr.children, cell => cell.textContent.trim());
            const cell = name => cells[columns.indexOf(name)] || '';
            return {
                courseCode: (cells[courseColumn] || '').split(/\s*-\s*/)[0].trim(),
                slot: cells[slotColumn] || '',
                // For Attendance reset: "BXYZ301L -Some Course - Theory Only", "NAME - 10001" (employee id)
                kind: (cells[courseColumn] || '').split(/\s+-\s+/).pop(),
                category: cell('course category'),
                faculty: cell('faculty').replace(/\s*-\s*\d+$/, ''),
                canDelete: !!tr.querySelector(SELECTORS.deleteButton)
            };
        }).filter(row => row.courseCode && slotParts(row.slot).length);
    }
    return null;
}

// Setting switched on, or Refresh in the overlay's Slots Taken: read View / Modify now, outside a run.
// waitUntil needs a running engine, so this holds it like a short run; START meanwhile is refused (see startAutomation)
let readingSlots = false;
async function readSlotsNow() {
    if (isRunning || loopActive) return; // a run reads them itself at START
    readingSlots = isRunning = loopActive = true;
    stateData = { ...stateData, priorities: [], currentPriorityIndex: 0, takenSlots: [], clickDelayMs: 0, activityLog: [] };
    try {
        await readRegisteredSlots();
    } finally {
        readingSlots = isRunning = loopActive = false;
    }
}

// View / Modify fetched in the background by scripts/vtop-requests.js (VTOP's own request, the page stays where it
// is): its rows, or null when that didn't work here
async function fetchRegisteredRows() {
    const root = document.documentElement;
    if (!root.dataset.ffcsPageHelper) return null; // no VTOP jQuery on this page
    delete root.dataset.ffcsRegistered;
    document.dispatchEvent(new CustomEvent('ffcs-read-registered'));
    await waitUntil(() => root.dataset.ffcsRegistered !== undefined);
    const answer = root.dataset.ffcsRegistered || 'error:no answer';
    delete root.dataset.ffcsRegistered;
    if (!answer.startsWith('ok:')) {
        logActivity(`View / Modify in the background: ${answer.slice(6)}`, 'debug');
        return null;
    }
    return registeredCourseRows(new DOMParser().parseFromString(answer.slice(3), 'text/html').body);
}

// At START, with the setting on: the slots of courses you already have. A failure leaves only this run's slots
async function readRegisteredSlots() {
    try {
        logActivity('Reading your registered slots from View / Modify', 'info');
        let rows = await fetchRegisteredRows();
        if (!rows) {
            // The background request didn't work on this VTOP: open View / Modify like its button does
            const button = document.querySelector(SELECTORS.viewModifyButton);
            if (!button) throw new Error('View / Modify not found');
            logActivity('Opening View / Modify to read your slots', 'info');
            // Already on View / Modify (e.g. read a moment ago): wait for the fresh page, not the one on screen
            const shown = document.querySelector('#page-wrapper > *');
            await clickAndWait(button, () => !shown?.isConnected && !!registeredCourseRows(), 'View / Modify page');
            rows = registeredCourseRows();
        }
        // A fresh list: the overlay drops what it showed before (only now, so a failed read keeps it)
        // ...and gets the rows themselves for its Attendance Reset list
        logActivity('Registered slots read', 'debug', null, null, null, { reset: true, courses: rows });
        rows.forEach(row => takeSlots(row.courseCode, [{ slot: row.slot }], 'before'));
        logActivity(rows.length
            ? `Your registered slots: ${rows.map(row => `${row.slot} (${row.courseCode})`).join(', ')}`
            : 'No registered slots on View / Modify', 'info');
    } catch (error) {
        if (!isRunning) return; // stopped: the run loop ends on its own
        // Attendance Reset shows nothing rather than courses from an older read; Slots Taken keeps them for the clash check
        logActivity(`Could not read your registered slots (${error.message}); only slots registered in this run are checked`, 'warning',
            null, null, null, { courses: [] });
    }
}

// ============================================================================
// ATTENDANCE RESET: drop a registered course and take it straight back with Seat Sniper (VTOP restarts its
// attendance). View / Modify, the course's Delete, VTOP's "Do you want to delete above mentioned course ?" Yes, then
// the emailed code: typed, pasted or filled from Gmail, and nothing is confirmed until you press Enter.
// View / Modify can name a category other than the one VTOP lists the course under (and one its category page
// doesn't have), so the course is found in a course list first: one that can't be found is never dropped
// ============================================================================
const OTP_WAIT_MS = 15 * 60000;
const visibleDialogText = () => {
    const dialog = findVisibleDialog();
    return dialog ? dialogText(dialog) : '';
};
// VTOP's Confirm; Cancel's function name starts the same ("...RegistrationRirect")
const deleteConfirmButton = () => Array.from(document.querySelectorAll('button'))
    .find(button => /processDeleteConfirmationCourseRegistration\s*\(/.test(button.getAttribute('onclick') || ''));
// Delete confirmation's Yes button: OTP-enabled VTOP uses processDeleteOTPCourseRegistration;
// non-OTP VTOP (e.g. vtopregcc) shows "Do you want to delete above mentioned course ?" with a Yes button/link
function findDeleteYesButton() {
    const otpYes = document.querySelector(SELECTORS.deleteYesButton);
    if (otpYes) return otpYes;
    if (document.querySelector(SELECTORS.otpBox)) return null;
    const roots = [document.getElementById('page-wrapper'), document.body].filter(Boolean);
    for (const page of roots) {
        if (!/do you want to delete/i.test(page.textContent || '')) continue;
        const directConfirm = page.querySelector('button[onclick*="processDeleteConfirmationCourseRegistration("], a[onclick*="processDeleteConfirmationCourseRegistration("]');
        if (directConfirm && directConfirm.getClientRects().length) return directConfirm;
        const found = Array.from(page.querySelectorAll('button, input[type="button"], input[type="submit"], a, span.btn, span.w3-btn, [role="button"], [onclick]'))
            .find(el => {
                if (el.closest(SELECTORS.alertBox) || !el.getClientRects().length) return false;
                const label = (el.tagName === 'INPUT' ? el.value : el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
                return /^[^\w]*yes$/i.test(label);
            });
        if (found) return found;
    }
    return null;
}
// Codes of the courses in the open course list
const listedCodes = () => Array.from(document.querySelectorAll(SELECTORS.courseTable),
    row => (row.querySelector('td')?.textContent.split('-')[0] || '').trim().toUpperCase());

// Enter in the code box presses Confirm. The box is in a form, which Enter would also submit the browser's way
// (a page load VTOP doesn't expect): that is stopped
function confirmOnEnter(event) {
    if (event.key !== 'Enter' || !event.target.matches?.(SELECTORS.otpBox)) return;
    event.preventDefault();
    const confirm = deleteConfirmButton();
    if (confirm) instantClick(confirm);
}

// The category value whose course list has the course: View / Modify's category first, then every other one
async function findCategoryOf(courseCode, hint) {
    const listsIt = async value => {
        try {
            await navigateToCategory(value);
        } catch (error) {
            if (!isRunning) throw error;
            return false; // not on this VTOP, or "Course Not Available/ Allotted"
        }
        return listedCodes().includes(courseCode);
    };
    if (hint && await listsIt(hint)) return hint;
    if (detectCurrentPage() !== PAGE_TYPES.CATEGORY_SELECTION) {
        const home = document.querySelector(SELECTORS.homeButton);
        if (!home) throw new Error('Cannot reach the category page (no Home button)');
        await clickAndWait(home, () => pageReady(PAGE_TYPES.CATEGORY_SELECTION), 'category selection');
    }
    const hintRadio = Array.from(document.querySelectorAll(SELECTORS.categoryRadio)) // the one tried already
        .find(radio => radio.parentElement?.textContent.trim().toLowerCase() === (hint || '').toLowerCase());
    const values = Array.from(document.querySelectorAll(SELECTORS.categoryRadio), radio => radio.value).filter(value => value !== hintRadio?.value);
    for (const value of values) {
        if (await listsIt(value)) return value;
    }
    throw new Error(`${courseCode} is in none of VTOP's course lists`);
}

// Drops the course once VTOP says it is deleted; throws, the course still yours, when it can't
async function dropForReset({ courseCode, category }) {
    const code = courseCode.toUpperCase();
    const priority = stateData.priorities[0];
    logActivity(`Attendance reset: finding ${code} in VTOP's course lists`, 'info');
    priority.courseCategory = await findCategoryOf(code, category);
    logActivity(`${code} is listed under ${priority.courseCategory}`, 'info');
    // For the take-back, made now: the course's own row has no Proceed while it is registered, so another course's
    // Proceed in this list is given its course id (View / Modify's Delete carries it). After the delete it opens in
    // one request instead of Home → category → Proceed; openKeptCourse checks it opened this course
    const template = document.querySelector(SELECTORS.courseProceedButton);
    const ownRow = Array.from(document.querySelectorAll(SELECTORS.courseTable),
        row => (row.querySelector('td')?.textContent || '').split('-').map(part => part.trim()))
        .find(parts => parts[0].toUpperCase() === code);

    const viewModify = document.querySelector(SELECTORS.viewModifyButton);
    if (!viewModify) throw new Error('View / Modify not found');
    const deleteOf = () => Array.from(document.querySelectorAll(SELECTORS.deleteButton))
        .find(button => (button.closest('tr')?.querySelector('td')?.textContent.split(/\s*-\s*/)[0] || '').trim().toUpperCase() === code);
    await clickAndWait(viewModify, () => !!deleteOf(), 'View / Modify page');
    const courseId = deleteOf().getAttribute('data-parameter1');
    if (template && courseId) {
        const button = template.cloneNode(true);
        button.setAttribute('data-parameter1', courseId);
        stateData.proceeds.set(priority, { button, type: ownRow?.at(-1) });
    }
    await clickAndWait(deleteOf(), () => !!findDeleteYesButton(), 'delete page', { ignoreSamePageUnknown: true, settleUnknownMs: 1500 });
    // Never another course: VTOP's delete page has to name this one
    const hasCourseCode = el => (el?.textContent || '').toUpperCase().includes(code);
    if (!hasCourseCode(document.getElementById('page-wrapper')) && !hasCourseCode(document.body)) {
        throw new Error(`VTOP's delete page does not name ${code}`);
    }
    const yesBtn = findDeleteYesButton();
    await clickAndWait(
        yesBtn,
        () => !!document.querySelector(SELECTORS.otpBox) || /successfully\s*deleted|deleted\s*successfully/i.test(visibleDialogText()),
        'delete confirmation',
        { ignoreSamePageUnknown: true, settleUnknownMs: 1500 }
    );

    if (document.querySelector(SELECTORS.otpBox)) {
        document.addEventListener('keydown', confirmOnEnter, true);
        document.querySelector(SELECTORS.otpBox).focus();
        logActivity(`Type or paste the code VTOP emailed (or let Gmail fill it), then press Enter: ${code} is dropped and Seat Sniper takes it back`, 'warning');
        try {
            let said = '';
            for (;;) {
                const answered = await waitUntil(() => {
                    const text = visibleDialogText();
                    return /successfully deleted/i.test(text) || !document.querySelector(SELECTORS.otpBox) || (text && text !== said);
                }, OTP_WAIT_MS);
                if (!answered) throw new Error(`no code entered in ${OTP_WAIT_MS / 60000} minutes`);
                const text = visibleDialogText();
                if (/successfully deleted/i.test(text)) break;
                // The OTP page is gone without VTOP's "deleted": Cancel, or VTOP turned the code down
                if (!document.querySelector(SELECTORS.otpBox)) throw new Error(text ? `VTOP said "${text}"` : 'the delete was cancelled on VTOP');
                said = text; // e.g. "Enter E-Mail OTP & it should be 5 charaters.": still on the page, you can try again
                logActivity(`VTOP says: ${text}`, 'warning');
            }
        } finally {
            document.removeEventListener('keydown', confirmOnEnter, true);
        }
    }
    await waitAndClickSweetAlertOk(3000);
    logActivity(`${code} dropped. Seat Sniper is taking it back`, 'success', null,
        { kind: 'dropped', courseCode: code, category: priority.courseCategory }); // the overlay keeps it in case VTOP signs you out
}

/**
 * Extract all available faculty/slot options from registration page
 * Returns { theory: [...], lab: [...] }
 */
function extractRegistrationOptions() {
    logActivity('Extracting all registration options from page...', 'debug');

    const options = {
        theory: [],
        lab: [],
        project: [],
        courseOptions: []
    };

    // Extract theory slots (classnbr1)
    const theoryRadios = document.querySelectorAll(SELECTORS.theoryRadio);
    logActivity(`  Found ${theoryRadios.length} theory options`, 'debug');

    for (const radio of theoryRadios) {
        const row = radio.closest('tr');
        if (!row) continue;

        const cells = row.querySelectorAll('td');
        const slotName = cells[0]?.textContent.trim() || '';
        const venue = cells[1]?.textContent.trim() || '';
        const facultyName = cells[2]?.textContent.trim() || '';

        // The radio button's parent TD contains both the radio and the seat count span
        const radioCell = radio.closest('td');
        const availableSpan = radioCell?.querySelector('span');
        const available = parseInt(availableSpan?.textContent.trim()) || 0;

        // Extract hidden clash slots
        const clashSlotsInput = row.querySelector('input[name="clashSlots1"]');
        const clashSlots = clashSlotsInput?.value || '';

        // Extract data attributes
        const dataParams = {
            parameter1: radio.getAttribute('data-parameter1') || '',
            parameter2: radio.getAttribute('data-parameter2') || '',
            parameter3: radio.getAttribute('data-parameter3') || '',
            parameter4: radio.getAttribute('data-parameter4') || '',
            parameter5: radio.getAttribute('data-parameter5') || ''
        };

        options.theory.push({
            classId: radio.value,
            slot: slotName,
            venue,
            faculty: facultyName,
            available,
            clashSlots,
            dataParams,
            element: radio
        });
    }

    // Extract lab slots (classnbr2)
    const labRadios = document.querySelectorAll(SELECTORS.labRadio);
    logActivity(`  Found ${labRadios.length} lab options`, 'debug');

    for (const radio of labRadios) {
        const row = radio.closest('tr');
        if (!row) continue;

        const cells = row.querySelectorAll('td');
        const slotName = cells[0]?.textContent.trim() || '';
        const venue = cells[1]?.textContent.trim() || '';
        const facultyName = cells[2]?.textContent.trim() || '';

        // The radio button's parent TD contains both the radio and the seat count span
        const radioCell = radio.closest('td');
        const availableSpan = radioCell?.querySelector('span');
        const available = parseInt(availableSpan?.textContent.trim()) || 0;

        const clashSlotsInput = row.querySelector('input[name="clashSlots2"]');
        const clashSlots = clashSlotsInput?.value || '';

        options.lab.push({
            classId: radio.value,
            slot: slotName,
            venue,
            faculty: facultyName,
            available,
            clashSlots,
            element: radio
        });
    }

    // Extract project slots (classnbr3)
    const projectRadios = document.querySelectorAll(SELECTORS.projectRadio);
    logActivity(`  Found ${projectRadios.length} project options`, 'debug');

    for (const radio of projectRadios) {
        const row = radio.closest('tr');
        if (!row) continue;

        const cells = row.querySelectorAll('td');
        const slotName = cells[0]?.textContent.trim() || '';
        const venue = cells[1]?.textContent.trim() || '';
        const facultyName = cells[2]?.textContent.trim() || '';

        // The radio button's parent TD contains both the radio and the seat count span
        const radioCell = radio.closest('td');
        const availableSpan = radioCell?.querySelector('span');
        const available = parseInt(availableSpan?.textContent.trim()) || 0;

        options.project.push({
            classId: radio.value,
            slot: slotName,
            venue,
            faculty: facultyName,
            available,
            element: radio
        });
    }

    // Extract course options (RGR, MIN, HON, etc.)
    const courseOptionRadios = document.querySelectorAll('input[name="CourseOption"]');
    for (const radio of courseOptionRadios) {
        options.courseOptions.push({
            value: radio.value,
            label: radio.parentElement?.textContent.trim() || radio.value,
            element: radio
        });
    }

    logActivity(
        `Extracted options: ${options.theory.length} theory, ${options.lab.length} lab, ${options.project.length} project`,
        'debug',
        { options }
    );

    return options;
}

/**
 * Select faculty/slot for one faculty preference (shared by FFCS Mode and Seat Sniper)
 * Theory is matched and clicked first: for ETL/ELP that click loads the class's lab slots via AJAX,
 * so lab options are only read after the loader clears
 */
async function selectFacultyAndSlot(priority, facultyPreferenceIndex = 0) {
    const facultyPrefs = getFacultyPrefs(priority);
    const facultyPref = facultyPrefs[facultyPreferenceIndex];

    if (!facultyPref) {
        throw new Error(`No more faculty preferences available (tried ${facultyPreferenceIndex}/${facultyPrefs.length})`);
    }

    // labSlotRule/labSlotValue, falling back to slotRule/slotValue for backward compatibility
    const labSlotRule = facultyPref.labSlotRule || facultyPref.slotRule;
    const labSlotValue = facultyPref.labSlotRule ? facultyPref.labSlotValue : facultyPref.slotValue;

    logActivity(
        `Selecting faculty/slot (preference #${facultyPreferenceIndex + 1}/${facultyPrefs.length})`,
        'debug',
        {
            courseCode: priority.courseCode,
            courseType: priority.courseType,
            preferenceIndex: facultyPreferenceIndex + 1,
            totalPreferences: facultyPrefs.length,
            facultyRule: facultyPref.facultyRule,
            facultyValue: facultyPref.facultyValue,
            theorySlotRule: facultyPref.theorySlotRule,
            theorySlotValue: facultyPref.theorySlotValue,
            venueRule: facultyPref.venueRule,
            venueValue: facultyPref.venueValue,
            labSlotRule,
            labSlotValue
        }
    );

    let options = extractRegistrationOptions();

    const courseType = courseTypeOf(priority);
    // TH+LO (B.Tech theory + lab pair) works like ETL; ETP and SS act like TH
    const needsLab = ['ETL', 'ELP', 'LO', 'TH+LO'].includes(courseType);

    // A lab-only course's rows can be VTOP's main radio group (classnbr1, as its Register check expects for LO
    // unless it is the lab half of a pair): read them as the lab rows
    if (courseType === 'LO' && !options.lab.length && options.theory.length) {
        logActivity('Lab-only course listed in the main slot table, reading it as the lab rows', 'debug');
        options.lab = options.theory;
        options.theory = [];
    }

    logActivity(
        `Course type: ${courseType} ${needsLab ? '(requires lab slot)' : '(theory only)'}`,
        'debug',
        { availableTheory: options.theory.length, availableLab: options.lab.length }
    );

    let selectedTheory = null;
    let selectedLab = null;

    // Setting "skip slots that clash": a preference that names a taken slot isn't tried, and taken rows don't match
    const clash = clashOfPreference(priority, facultyPref);
    if (clash) {
        throw new Error(`Slot ${clashWords(clash)}`);
    }

    // Why every open, wanted row ran into the clash check: "C2+TC2 (L13 is taken by PHY1001)"
    const clashText = option => {
        return `${option.slot} (${clashWords(rowClash(priority, option, facultyPref))})`;
    };

    // Open labs of the current options that the preference wants. ETL/ELP/TH+LO labs are already scoped to the
    // clicked theory class; only LO filters by faculty
    const wantedLabs = () => options.lab.filter(opt =>
        opt.available > 0 &&
        (courseType !== 'LO' || matchFaculty(opt.faculty, facultyPref.facultyRule, facultyPref.facultyValue)) &&
        matchSlot(opt.slot, labSlotRule, labSlotValue)
    );
    // The lab to take: free of clashes, the theory's own faculty first, in case VTOP still lists every faculty's labs
    const pickLab = () => {
        const labMatches = wantedLabs().filter(opt => !rowClash(priority, opt, facultyPref));
        const sameFaculty = opt => selectedTheory &&
            opt.faculty.replace(/\s+/g, ' ').toLowerCase() === selectedTheory.faculty.replace(/\s+/g, ' ').toLowerCase();
        return labMatches.find(sameFaculty) || labMatches[0] || null;
    };

    // Find and click the matching theory slot (every type except LO)
    if (courseType !== 'LO') {
        logActivity(`Scanning ${options.theory.length} theory options...`, 'debug');

        const theoryWanted = options.theory.filter(opt =>
            opt.available > 0 &&
            matchFaculty(opt.faculty, facultyPref.facultyRule, facultyPref.facultyValue) &&
            matchSlot(opt.slot, facultyPref.theorySlotRule, facultyPref.theorySlotValue) &&
            // Venue rule is only set for SS (Soft Skill), where every row has the same faculty
            matchSlot(opt.venue, facultyPref.venueRule, facultyPref.venueValue)
        );
        const theoryMatches = theoryWanted.filter(opt => !rowClash(priority, opt, facultyPref));

        if (!theoryMatches.length) {
            const available = options.theory
                .filter(o => o.available > 0)
                .map(o => `${o.faculty} (${o.slot}, ${o.venue})`)
                .join(', ');

            logActivity(
                `No matching theory slot found`,
                'debug',
                {
                    facultyRule: facultyPref.facultyRule,
                    facultyPattern: facultyPref.facultyValue,
                    theorySlotRule: facultyPref.theorySlotRule,
                    theorySlotPattern: facultyPref.theorySlotValue,
                    venueRule: facultyPref.venueRule,
                    venuePattern: facultyPref.venueValue,
                    availableOptions: available || 'None available'
                }
            );
            throw new Error(theoryWanted.length
                ? `Every open slot for preference ${facultyPreferenceIndex + 1} clashes: ${theoryWanted.map(clashText).join(', ')}`
                : `No open slot matches preference ${facultyPreferenceIndex + 1}`);
        }

        // ETL/ELP/TH+LO need a lab that fits as well: a class whose labs are all full, unwanted or taken gives way
        // to the next matching class
        for (const [index, theory] of theoryMatches.entries()) {
            selectedTheory = theory;
            logActivity(
                `Slot ${theory.slot} at ${theory.venue}, ${theory.faculty.replace(/\s+/g, ' ')} (${theory.available} seats)`,
                'info',
                {
                    classId: theory.classId,
                    slot: theory.slot,
                    faculty: theory.faculty,
                    available: theory.available,
                    clashSlots: theory.clashSlots
                }
            );

            if (!needsLab) {
                await clickAfterGap(theory.element);
                break;
            }

            // ETL/ELP/TH+LO: the theory click loads that class's lab slots via AJAX. A TH+LO click re-renders the
            // whole page, so the radio is looked up again for every class tried
            logActivity('Waiting for lab slots to load', 'debug');
            const theoryRadio = () => document.querySelector(`${SELECTORS.theoryRadio}[value="${CSS.escape(theory.classId)}"]`);
            const oldLab = document.querySelector(SELECTORS.labRadio);
            await clickAndWait(theoryRadio() || theory.element, () => {
                const lab = document.querySelector(SELECTORS.labRadio);
                // New lab rows rendered (the loader may still be fading out), or nothing is loading
                return (lab && lab !== oldLab) || !document.querySelector(SELECTORS.blockUI);
            }, 'lab slots');
            options = extractRegistrationOptions();
            logActivity('Lab slots loaded', 'debug');

            // VTOP's viewCorrespondingCourse re-renders the whole page: keep the theory choice ticked on the new one
            // (set directly, a click would reload the labs again)
            const theoryNow = theoryRadio();
            if (theoryNow) {
                theoryNow.checked = true;
                theory.element = theoryNow;
            }

            selectedLab = pickLab();
            if (selectedLab) break;
            if (index + 1 < theoryMatches.length) {
                logActivity(`No lab of ${theory.slot} fits preference ${facultyPreferenceIndex + 1}, trying the next class`, 'info');
            }
        }
        logActivity('Clicked theory radio button', 'debug');
    }

    // Find and click the matching lab slot (ETL/ELP/TH+LO/LO)
    if (needsLab) {
        logActivity(`Scanning ${options.lab.length} lab options...`, 'debug');
        selectedLab = selectedLab || pickLab();

        if (!selectedLab) {
            const available = options.lab
                .filter(o => o.available > 0)
                .map(o => `${o.faculty} (${o.slot})`)
                .join(', ');

            logActivity(
                `No matching lab slot found`,
                'debug',
                {
                    facultyRule: courseType === 'LO' ? facultyPref.facultyRule : 'N/A (scoped by theory)',
                    facultyPattern: facultyPref.facultyValue,
                    labSlotRule,
                    labSlotPattern: labSlotValue,
                    availableOptions: available || 'None available'
                }
            );
            const clashing = wantedLabs();
            throw new Error(clashing.length
                ? `Every open lab for preference ${facultyPreferenceIndex + 1} clashes: ${clashing.map(clashText).join(', ')}`
                : `No open lab slot matches preference ${facultyPreferenceIndex + 1}`);
        }

        logActivity(
            `Lab ${selectedLab.slot} at ${selectedLab.venue}, ${selectedLab.faculty.replace(/\s+/g, ' ')} (${selectedLab.available} seats)`,
            'info',
            {
                classId: selectedLab.classId,
                slot: selectedLab.slot,
                faculty: selectedLab.faculty,
                available: selectedLab.available,
                clashSlots: selectedLab.clashSlots
            }
        );

        await clickAfterGap(selectedLab.element);
        logActivity('Clicked lab radio button', 'debug');
    }

    // ETP / ELP: VTOP also wants the project component (classnbr3; "Select the required Embedded Project Component")
    // when it lists one. The theory class's own faculty first, else the first with seats
    let selectedProject = null;
    const projects = extractRegistrationOptions().project.filter(opt => opt.available > 0);
    if (projects.length && !projects.some(opt => opt.element.checked)) {
        const sameFaculty = opt => selectedTheory &&
            normalizeText(opt.faculty) === normalizeText(selectedTheory.faculty);
        selectedProject = projects.find(sameFaculty) || projects[0];
        logActivity(`Project ${selectedProject.slot || selectedProject.venue}, ${selectedProject.faculty.replace(/\s+/g, ' ')}`, 'info');
        await clickAfterGap(selectedProject.element);
    }

    // Ensure "Regular" course option is selected (by its label if VTOP names the value differently)
    const regularRadio = document.querySelector(SELECTORS.courseOptionRadio) ||
        Array.from(document.querySelectorAll('input[type="radio"]')).find(radio =>
            /course\s*option/i.test(radio.name) && /regular/i.test(radio.closest('label, td')?.textContent || ''));
    if (regularRadio) {
        if (!regularRadio.checked) {
            await clickAfterGap(regularRadio);
            logActivity('Selected "Regular" course option', 'debug');
        } else {
            logActivity('"Regular" option already selected', 'debug');
        }
    } else if (!document.querySelector('input[name="CourseOption"][type="hidden"]')) {
        // A hidden CourseOption is one VTOP set itself (a grade improvement: GI), nothing to pick
        logActivity('"Regular" option not found on the page', 'warning');
    }

    // Clicks don't wait for VTOP's loader to fade out; one cancelled by a still-active loader is redone once it clears
    const picked = [selectedTheory?.element, selectedLab?.element, selectedProject?.element, regularRadio].filter(Boolean);
    if (picked.some(radio => !radio.checked)) {
        await waitUntil(() => !document.querySelector(SELECTORS.blockUI));
        for (const radio of picked.filter(radio => !radio.checked)) {
            await clickAfterGap(radio);
        }
    }

    // Its slots count as taken once Register succeeds (submitRegistration)
    stateData.lastSelection = { theory: selectedTheory, lab: selectedLab };
    return {
        theory: selectedTheory,
        lab: selectedLab
    };
}

/**
 * Click Register and classify VTOP's result dialog
 * Returns 'success' | 'failed' | 'unknown'
 */
async function submitRegistration() {
    const priority = stateData.priorities[stateData.currentPriorityIndex];

    logActivity(
        `Submitting registration for ${priority.courseCode}...`,
        'debug',
        {
            courseCode: priority.courseCode,
            courseType: priority.courseType,
            category: priority.courseCategory,
            facultyPreferenceUsed: stateData.currentFacultyIndex + 1
        }
    );

    const registerBtn = document.querySelector(SELECTORS.registerButton);
    if (!registerBtn) {
        throw new Error('Register button not found');
    }

    // A previous dialog (closing, or left open) must not be read as this result
    await closeLeftoverDialog();

    await clickGap();
    const failedBefore = failedLoads();
    instantClick(registerBtn);
    logActivity('Clicked Register button, waiting for response...', 'debug');

    const result = await waitForRegistrationResult(failedBefore);

    if (result.status === 'success') {
        logActivity(
            `${priority.courseCode} registered`,
            'success',
            { courseCode: priority.courseCode, message: result.text },
            {
                kind: 'registered', courseCode: priority.courseCode, message: result.text, priority: stateData.currentPriorityIndex + 1,
                slot: [stateData.lastSelection?.theory?.slot, stateData.lastSelection?.lab?.slot].filter(Boolean).join(' + '),
                faculty: (stateData.lastSelection?.theory || stateData.lastSelection?.lab)?.faculty.replace(/\s+/g, ' ')
            },
            outcomeOf('registered', result.text)
        );
        stateData.registrationSuccess = true;
        const { theory, lab } = stateData.lastSelection || {};
        takeSlots(priority.courseCode, [theory, lab].filter(Boolean), 'run');
    } else if (result.status === 'failed') {
        logActivity(
            `Rejected: ${result.text}`,
            'warning',
            { courseCode: priority.courseCode }
        );
    } else {
        logActivity(
            'No clear result from VTOP',
            'warning',
            { courseCode: priority.courseCode, message: result.text }
        );
    }

    stateData.lastResultText = result.text; // VTOP's reason, shown if this ends the priority
    // Registered, or maybe: the course list says which, so the kept Proceed (which skips the list) goes
    if (result.status !== 'failed') stateData.proceeds.delete(priority);

    // Setting: a pause after every Register, whatever VTOP answered
    if (stateData.registrationDelayMs > 0) {
        logActivity(`Pausing ${stateData.registrationDelayMs} ms after Register`, 'info');
        await pause(stateData.registrationDelayMs);
    }
    return result.status;
}

/**
 * Wait for the result dialog after Register, dismiss it and classify its text
 * Only the dialog is read: page text like "Registered Courses" must not count as success
 */
async function waitForRegistrationResult(failedBefore) {
    const failed = () => failedLoads() > failedBefore;
    await waitUntil(() => findVisibleDialog() || failed());
    if (!findVisibleDialog()) {
        // Lost or failed response: never click Register again blindly, the course may have registered anyway
        clearStuckLoader();
        return { status: 'unknown', text: failed() ? 'VTOP request failed' : 'No result dialog within timeout' };
    }

    const text = dialogText(findVisibleDialog());
    await waitAndClickSweetAlertOk(3000);
    await waitForOwnLoad();

    // Failure words first, so "unsuccessful" / "already registered" aren't read as success;
    // word boundaries keep "successfully" from matching "full"
    const lower = text.toLowerCase();
    // "Select the ..." / "... is required" are VTOP's own checks before sending anything: nothing was registered
    if (/unsuccess|\bfail|\berror|\balready\b|\bfull\b|\bclash|not available|\binvalid|not permitted|\brequired\b|^select\b/.test(lower)) {
        return { status: 'failed', text };
    }
    if (/success|registered/.test(lower)) {
        return { status: 'success', text };
    }
    return { status: 'unknown', text };
}

// ============================================================================
// FSM STATE MACHINE
// ============================================================================

/**
 * FFCS: resume the current priority from category navigation (Home from any other page), keeping its
 * faculty preference. Used when VTOP is stuck, lands on an unknown page, or a result was unclear;
 * a course that did register shows as registered in the course list and is skipped there.
 * Returns false once MAX_PRIORITY_RETRIES is used up
 */
function retryPriority(fromState, reason) {
    if (stateData.priorityRetries >= MAX_PRIORITY_RETRIES) return false;

    stateData.priorityRetries++;
    logActivity(
        `${reason}. Retrying ${stateData.priorities[stateData.currentPriorityIndex]?.courseCode} from Home (${stateData.priorityRetries}/${MAX_PRIORITY_RETRIES})`,
        'warning',
        pageSnapshot()
    );
    currentState = FSM_STATES.NAVIGATE_CATEGORY;
    logStateTransition(fromState, currentState, 'Retrying priority');
    return true;
}

function isSameCategoryAsPrevious() {
    const index = stateData.currentPriorityIndex;
    const previousPriority = stateData.priorities[index - 1];
    const priority = stateData.priorities[index];

    return index > 0 && !!previousPriority &&
        previousPriority.courseCategory?.toLowerCase().trim() === priority?.courseCategory?.toLowerCase().trim();
}

async function runStateMachine() {
    while (isRunning && currentState !== FSM_STATES.COMPLETE) {
        // Paused: hold this loop rather than exiting it, so resume never starts a second loop
        if (isPaused) {
            await sleep(50);
            continue;
        }

        const previousState = currentState;

        try {
            switch (currentState) {
                case FSM_STATES.IDLE:
                    logActivity(
                        `Starting automation with ${stateData.priorities.length} priorities`,
                        'debug',
                        {
                            totalPriorities: stateData.priorities.length
                        }
                    );
                    if (needsTakenSlots()) await readRegisteredSlots();
                    currentState = FSM_STATES.NAVIGATE_CATEGORY;
                    logStateTransition(previousState, currentState);
                    break;

                case FSM_STATES.NAVIGATE_CATEGORY: {
                    const priority = stateData.priorities[stateData.currentPriorityIndex];
                    logActivity(
                        `Course ${stateData.currentPriorityIndex + 1}/${stateData.priorities.length}: ${priority.courseCode} (${priority.courseType})`,
                        'info',
                        { priority }
                    );

                    // Setting "skip slots that clash": every preference names a taken slot, so the course isn't opened
                    const skipReason = clashSkipReason(priority);
                    if (skipReason) {
                        logActivity(`${priority.courseCode} skipped: ${skipReason}`, 'error', null,
                            { kind: 'error', title: `${priority.courseCode} not registered`, message: skipReason },
                            outcomeOf('failed', skipReason));
                        currentState = FSM_STATES.NEXT_PRIORITY;
                        logStateTransition(previousState, currentState, 'Slot clash');
                        break;
                    }

                    // Its Proceed button kept from an earlier list: one request, from wherever VTOP is
                    if (await openKeptCourse(priority)) {
                        currentState = FSM_STATES.SELECT_FACULTY;
                        logStateTransition(previousState, currentState, 'Opened with its kept Proceed button');
                        break;
                    }

                    // CHECK IF WE'RE ALREADY ON THE COURSE LIST WITH THE SAME CATEGORY
                    const currentPage = detectCurrentPage();
                    const previousPriority = stateData.priorities[stateData.currentPriorityIndex - 1];
                    // No list category: the last course was opened with a kept Proceed, and VTOP's Go Back from it
                    // leads to a list we can't be sure of
                    const sameCategoryAsPrevious = isSameCategoryAsPrevious() && stateData.listCategory !== null;

                    // AGGRESSIVE DEBUG LOGGING
                    logActivity(
                        `[DEBUG] Same category check`,
                        'debug',
                        {
                            currentPage,
                            currentPriorityIndex: stateData.currentPriorityIndex,
                            previousPriorityExists: !!previousPriority,
                            previousCategory: previousPriority?.courseCategory,
                            currentCategory: priority.courseCategory,
                            sameCategoryAsPrevious,
                            willSkipNavigation: currentPage === PAGE_TYPES.COURSE_LIST && sameCategoryAsPrevious
                        }
                    );

                    // Same category but still on the registration page (e.g. after a rejected registration):
                    // Go Back to that list is one round trip instead of Home → category → Proceed
                    if (currentPage === PAGE_TYPES.REGISTRATION && sameCategoryAsPrevious) {
                        await goBackToCourseList();
                    }

                    if (detectCurrentPage() === PAGE_TYPES.COURSE_LIST && sameCategoryAsPrevious) {
                        logActivity(
                            `Already on the ${priority.courseCategory} course list`,
                            'debug',
                            {
                                currentCategory: priority.courseCategory,
                                previousCategory: previousPriority.courseCategory,
                                skipReason: 'Same category as previous priority'
                            }
                        );
                        // Skip directly to course search
                        currentState = FSM_STATES.FIND_COURSE;
                        logStateTransition(previousState, currentState, 'Same category - skipped navigation');
                        break;
                    }

                    // navigateToCategory maps the category name to its code
                    await navigateToCategory(priority.courseCategory);
                    currentState = FSM_STATES.FIND_COURSE;
                    logStateTransition(previousState, currentState, 'Category navigation complete');
                    break;
                }

                case FSM_STATES.FIND_COURSE: {
                    const priority = stateData.priorities[stateData.currentPriorityIndex];

                    const courseResult = await findAndSelectCourse(priority);

                    // Check if course is already registered
                    if (courseResult === 'ALREADY_REGISTERED') {
                        logActivity(
                            `Course ${priority.courseCode} already registered - moving to next priority`,
                            'debug',
                            { courseCode: priority.courseCode }
                        );
                        currentState = FSM_STATES.NEXT_PRIORITY;
                        logStateTransition(previousState, currentState, 'Course already registered');
                    } else {
                        currentState = FSM_STATES.SELECT_FACULTY;
                        logStateTransition(previousState, currentState, 'Course found');
                    }
                    break;
                }

                case FSM_STATES.SELECT_FACULTY: {
                    const priority = stateData.priorities[stateData.currentPriorityIndex];

                    try {
                        await selectFacultyAndSlot(priority, stateData.currentFacultyIndex);
                        currentState = FSM_STATES.SUBMIT_REGISTRATION;
                        logStateTransition(previousState, currentState, 'Faculty/slot selected');
                    } catch (error) {
                        // Off the registration page, the other preferences can't be tried here: resume via Home
                        if (!isRunning || error.message === LOADING_MESSAGE || detectCurrentPage() !== PAGE_TYPES.REGISTRATION) {
                            throw error;
                        }
                        // Try the next faculty preference on the same page
                        stateData.currentFacultyIndex++;
                        const totalPrefs = getFacultyPrefs(priority).length;

                        if (stateData.currentFacultyIndex < totalPrefs) {
                            logActivity(`${error.message}. Trying preference ${stateData.currentFacultyIndex + 1}`, 'warning');
                            currentState = FSM_STATES.SELECT_FACULTY;
                            logStateTransition(previousState, currentState, 'Retrying with next faculty preference (instant)');
                        } else {
                            throw new Error(totalPrefs > 1
                                ? `None of the ${totalPrefs} preferences has an open matching slot`
                                : error.message);
                        }
                    }
                    break;
                }

                case FSM_STATES.SUBMIT_REGISTRATION: {
                    const priority = stateData.priorities[stateData.currentPriorityIndex];
                    const result = await submitRegistration();
                    const hasNextPreference = stateData.currentFacultyIndex + 1 < getFacultyPrefs(priority).length;

                    if (result === 'success') {
                        logActivity('Registration successful, continuing to next priority', 'debug');
                        currentState = FSM_STATES.NEXT_PRIORITY;
                        logStateTransition(previousState, currentState, 'Moving to next priority');
                    } else if (result === 'failed' && hasNextPreference && detectCurrentPage() === PAGE_TYPES.REGISTRATION) {
                        // Rejected (clash, full, ...) while still on the registration page: try the next preference
                        stateData.currentFacultyIndex++;
                        logActivity(`Trying preference ${stateData.currentFacultyIndex + 1}`, 'warning');
                        currentState = FSM_STATES.SELECT_FACULTY;
                        logStateTransition(previousState, currentState, 'Registration rejected');
                    } else if (result === 'failed' && hasNextPreference && detectCurrentPage() === PAGE_TYPES.UNKNOWN) {
                        // Rejected and VTOP left an unknown page: go Home and resume with the next preference
                        stateData.currentFacultyIndex++;
                        if (!retryPriority(previousState, 'Registration rejected on an unknown page')) {
                            const reason = stateData.lastResultText || 'Registration rejected';
                            logActivity(`${priority.courseCode} not registered: ${reason}`, 'error', null,
                                { kind: 'error', title: `${priority.courseCode} not registered`, message: reason },
                                outcomeOf('failed', reason));
                            currentState = FSM_STATES.NEXT_PRIORITY;
                            logStateTransition(previousState, currentState, 'Registration failed');
                        }
                    } else if (result === 'unknown' && retryPriority(previousState, 'Registration result unclear')) {
                        // Re-opening the course list shows whether it registered after all
                    } else {
                        const reason = stateData.lastResultText || 'Registration not confirmed';
                        logActivity(`${priority.courseCode} not registered: ${reason}`, 'error', null,
                            { kind: 'error', title: `${priority.courseCode} not registered`, message: reason },
                            outcomeOf('failed', reason));
                        currentState = FSM_STATES.NEXT_PRIORITY;
                        logStateTransition(previousState, currentState, 'Registration failed/unclear');
                    }
                    break;
                }

                case FSM_STATES.NEXT_PRIORITY: {
                    // Optional setting: end the run at the first course that wasn't registered
                    const finished = stateData.lastOutcome;
                    stateData.lastOutcome = null;
                    if (stateData.stopOnFailure && finished?.status === 'failed') {
                        logActivity(
                            'Stopped: "Stop after an unsuccessful priority" is on',
                            'error',
                            { reason: finished.reason },
                            { kind: 'error', title: 'FFCS run stopped', message: `Stopped after ${finished.courseCode} ("Stop after an unsuccessful priority" is on).` }
                        );
                        stopAutomation('"Stop after an unsuccessful priority" is on');
                        break;
                    }

                    stateData.currentPriorityIndex++;
                    stateData.currentFacultyIndex = 0;
                    stateData.priorityRetries = 0;

                    if (stateData.currentPriorityIndex >= stateData.priorities.length) {
                        logActivity(
                            `All ${stateData.priorities.length} priorities processed`,
                            'debug'
                        );
                        currentState = FSM_STATES.COMPLETE;
                        logStateTransition(previousState, currentState, 'All priorities done');
                    } else {
                        const nextPriority = stateData.priorities[stateData.currentPriorityIndex];
                        logActivity(
                            `Moving to priority #${stateData.currentPriorityIndex + 1}: ${nextPriority.courseCode}`,
                            'debug'
                        );
                        currentState = FSM_STATES.NAVIGATE_CATEGORY;
                        logStateTransition(previousState, currentState, 'Processing next priority');
                    }
                    break;
                }
            }
        } catch (error) {
            if (!isRunning) break; // Stopped mid-step
            if (signedOut()) {
                stopSignedOut();
                break;
            }

            // Stuck VTOP or an unknown page: go Home and resume this course instead of skipping it
            const unknownPage = detectCurrentPage() === PAGE_TYPES.UNKNOWN;
            if ((error.message === LOADING_MESSAGE || unknownPage) && retryPriority(previousState, error.message)) {
                continue;
            }

            // A failing priority is skipped instead of aborting the rest of the list
            const priority = stateData.priorities[stateData.currentPriorityIndex];
            const courseCode = priority?.courseCode || 'Priority';
            console.error(`[ERROR] Priority #${stateData.currentPriorityIndex + 1}:`, error);
            const snapshot = pageSnapshot();
            logActivity(
                `${courseCode} not registered: ${error.message}`,
                'error',
                { error: error.message, failedState: previousState, ...snapshot },
                { kind: 'error', title: `${courseCode} not registered`, message: error.message, courseCode, priority: stateData.currentPriorityIndex + 1, page: describePage(snapshot) },
                outcomeOf('failed', error.message)
            );
            currentState = FSM_STATES.NEXT_PRIORITY;
            logStateTransition(previousState, currentState, 'Priority failed');
        }
    }

    if (isRunning && currentState === FSM_STATES.COMPLETE) {
        const outcomes = stateData.activityLog.filter(entry => entry.outcome).map(entry => entry.outcome.status);
        const registered = outcomes.filter(status => status === 'registered').length;
        logActivity(
            `Finished: ${registered} registered, ${outcomes.length - registered} not registered`,
            'success',
            {
                totalProcessed: stateData.priorities.length,
                hadSuccess: stateData.registrationSuccess
            }
        );
        stopAutomation('finished');
    }
}

// ============================================================================
// SEAT SNIPER (ADD MODE)
// Re-opens each priority's course until a preferred seat frees up, then registers.
// Order (setting): 'one' stays on a course until it is registered, then the next;
// 'loop' checks every course in turn (1, 2, 3, 1, ...). Registered courses are skipped either way
// ============================================================================

// Seat Sniper: after this many failed checks in a row (any cause, a stuck VTOP too) Discord hears about it once
const SNIPER_TROUBLE_AFTER = 5;

async function runSniper() {
    let consecutiveErrors = 0; // toward MAX_SNIPER_ERRORS: errors other than a stuck VTOP
    let failedChecks = 0; // any failed check, for the "having trouble" message
    const { priorities, sniperDone, sniperSkipped, sniperAttempts } = stateData;
    // Attendance reset: the course is dropped first; if it can't be, it stays yours and nothing is sniped
    if (stateData.resetCourse) {
        try {
            await dropForReset(stateData.resetCourse);
        } catch (error) {
            if (!isRunning) return;
            if (signedOut()) return stopSignedOut();
            const code = stateData.resetCourse.courseCode;
            logActivity(`${code} not dropped: ${error.message}`, 'error', null,
                { kind: 'error', title: `Attendance reset: ${code} not dropped`, message: error.message, page: describePage(pageSnapshot()) },
                outcomeOf('failed', `Not dropped: ${error.message}`));
            return stopAutomation(`attendance reset: ${code} not dropped`);
        }
    }
    if (needsTakenSlots()) await readRegisteredSlots();

    let lastCheck = null; // { start, end } of the last check, for the pace settings
    while (isRunning && sniperDone.size + sniperSkipped.size < priorities.length) {
        if (isPaused) {
            await sleep(25);
            continue;
        }

        // Settings: a wait after each check, and at most sniperPerMinute checks a minute (their starts evenly spaced).
        // The first check never waits
        const paceMs = lastCheck && Math.max(lastCheck.end + stateData.sniperWaitMs,
            lastCheck.start + (stateData.sniperPerMinute ? 60000 / stateData.sniperPerMinute : 0)) - Date.now();
        if (paceMs > 0) {
            logActivity(`Next check in ${Math.round(paceMs)} ms`, 'debug');
            await pause(paceMs).catch(() => {}); // STOP ends it
            if (!isRunning) break;
            if (isPaused) continue;
        }

        const index = stateData.currentPriorityIndex;
        const priority = priorities[index];

        // Setting "skip slots that clash": a course whose every preference names a taken slot (one you had, or one
        // registered meanwhile) is dropped from the run without being opened
        const skipReason = clashSkipReason(priority);
        if (skipReason) {
            sniperSkipped.add(index);
            logActivity(`${priority.courseCode} skipped: ${skipReason}`, 'error', null,
                { kind: 'error', title: `${priority.courseCode} dropped from Seat Sniper`, message: skipReason, courseCode: priority.courseCode, priority: index + 1 },
                outcomeOf('failed', skipReason));
            stateData.currentPriorityIndex = nextOpenPriority(index);
            continue;
        }

        sniperAttempts[index] = (sniperAttempts[index] || 0) + 1;
        // Discord's minute report counts these per course, with each check's result
        const check = { kind: 'check', courseCode: priority.courseCode, courseType: priority.courseType, priority: index + 1, attempt: sniperAttempts[index] };
        logActivity(`Attempt ${sniperAttempts[index]}: ${priority.courseCode}`, 'info');
        const checkStart = Date.now();

        try {
            const { done, result } = await sniperAttempt(priority);
            logActivity(`${priority.courseCode}: ${result}`, 'debug', null, { ...check, result });
            if (done) {
                sniperDone.add(index);
                if (priorities.length > 1) {
                    logActivity(`Registered so far: ${sniperDone.size} of ${priorities.length}`, 'success');
                }
            }
            if (failedChecks >= SNIPER_TROUBLE_AFTER) {
                logActivity('Seat Sniper is checking normally again', 'success', null, { kind: 'recovered', failedChecks });
            }
            consecutiveErrors = 0;
            failedChecks = 0;
        } catch (error) {
            if (!isRunning) break; // Stopped mid-attempt
            if (signedOut()) {
                stopSignedOut();
                break;
            }
            stateData.listCategory = null; // VTOP may be anywhere now: the next attempt opens its category afresh

            // Transient failures (slow VTOP, missing elements) are retried, not fatal;
            // a stuck VTOP is retried for as long as it takes and doesn't count toward the stop limit
            if (error.message !== LOADING_MESSAGE) consecutiveErrors += 1;
            failedChecks += 1;
            const snapshot = pageSnapshot();
            logActivity(
                `Attempt failed (${consecutiveErrors}/${MAX_SNIPER_ERRORS}): ${error.message}`,
                'warning',
                { error: error.message, ...snapshot },
                { ...check, result: `failed: ${error.message}` }
            );

            // Still trying, but you hear about it (once per streak) instead of finding out later
            if (failedChecks === SNIPER_TROUBLE_AFTER) {
                logActivity(`${failedChecks} checks in a row failed, still trying`, 'warning', null,
                    { kind: 'trouble', courseCode: priority.courseCode, failedChecks, error: error.message, page: describePage(snapshot) });
            }

            if (consecutiveErrors >= MAX_SNIPER_ERRORS) {
                logActivity(
                    `Seat Sniper stopped after ${MAX_SNIPER_ERRORS} errors in a row`,
                    'error',
                    { error: error.message, ...snapshot },
                    {
                        kind: 'stopped',
                        title: `Seat Sniper stopped: ${MAX_SNIPER_ERRORS} errors in a row`,
                        message: `Last error (${priority.courseCode}): ${error.message}. VTOP showed: ${describePage(snapshot)}.`
                    },
                    outcomeOf('failed', error.message)
                );
                stopAutomation(`${MAX_SNIPER_ERRORS} errors in a row`);
                break;
            }

            await sleep(SNIPER_ERROR_BACKOFF_MS);
        }
        lastCheck = { start: checkStart, end: Date.now() };

        if (stateData.sniperOrder === 'loop' || sniperDone.has(index)) {
            stateData.currentPriorityIndex = nextOpenPriority(index);
        }
    }

    if (isRunning) {
        stopAutomation('finished');
    }
}

// The next priority after index, wrapping around, that isn't registered or skipped yet (index itself if none)
function nextOpenPriority(index) {
    const count = stateData.priorities.length;
    for (let step = 1; step <= count; step++) {
        const next = (index + step) % count;
        if (!stateData.sniperDone.has(next) && !stateData.sniperSkipped.has(next)) return next;
    }
    return index;
}

/**
 * One sniper attempt for a priority
 * Resolves { done, result }: done once the priority is registered (now or before); result says what happened
 */
async function sniperAttempt(priority) {
    // Every check after the first: its kept Proceed button, one request from wherever VTOP is
    if (!await openKeptCourse(priority)) {
        // The course list of this category was open last (maybe with a course opened from it): Go Back to it and
        // reuse it. Another category goes Home straight from wherever VTOP is
        const category = normalizeText(priority.courseCategory);
        if (stateData.listCategory === category) {
            await goBackToCourseList();
        }

        if (stateData.listCategory === category && detectCurrentPage() === PAGE_TYPES.COURSE_LIST) {
            logActivity('Already on course list, skipping category selection', 'debug');
        } else {
            await navigateToCategory(priority.courseCategory);
        }

        const courseResult = await findAndSelectCourse(priority);
        if (courseResult === 'ALREADY_REGISTERED') {
            return { done: true, result: 'already registered' };
        }
    }

    const facultyPrefs = getFacultyPrefs(priority);
    let selection = null;
    let noSeat = 'no open seat matching your preferences';

    for (let index = 0; index < facultyPrefs.length && !selection; index++) {
        stateData.currentFacultyIndex = index;
        try {
            selection = await selectFacultyAndSlot(priority, index);
        } catch (error) {
            if (!isRunning || error.message === LOADING_MESSAGE) throw error;
            // No seat for this preference yet; try the next one. A clash says more than "no seat"
            if (!/^No open/.test(error.message)) noSeat = error.message;
        }
    }

    if (selection) {
        const slot = [selection.theory?.slot, selection.lab?.slot].filter(Boolean).join(' + ');
        // Discord hears about an open seat once, not on every retry while VTOP keeps rejecting it (clash, taken)
        const firstSighting = stateData.notifiedSeats[priority.courseCode] !== slot;
        stateData.notifiedSeats[priority.courseCode] = slot;
        const main = selection.theory || selection.lab;
        logActivity(
            `Seat open for ${priority.courseCode} (${slot}), registering`,
            'success',
            { preference: stateData.currentFacultyIndex + 1 },
            firstSighting ? {
                kind: 'seatFound', courseCode: priority.courseCode, slot, priority: stateData.currentPriorityIndex + 1,
                faculty: main?.faculty.replace(/\s+/g, ' '), venue: main?.venue, seats: main?.available
            } : null
        );

        if (await submitRegistration() === 'success') {
            return { done: true, result: `registered ${slot}` };
        }
        logActivity('Registration attempt failed, retrying', 'debug', pageSnapshot());
        return { done: false, result: `seat ${slot} was open, VTOP said: ${stateData.lastResultText || 'no clear answer'}` };
    }
    delete stateData.notifiedSeats[priority.courseCode]; // seat gone: a reopening is news again
    logActivity('No open seat yet, retrying', 'debug');
    return { done: false, result: noSeat };
}

async function goBackToCourseList() {
    if (detectCurrentPage() !== PAGE_TYPES.REGISTRATION) return;

    const goBackBtn = document.querySelector(SELECTORS.goBackButton);
    if (!goBackBtn) return; // The next attempt navigates from the category page instead

    await clickAndWait(goBackBtn, () => pageReady(PAGE_TYPES.COURSE_LIST), 'course list');
}

// ============================================================================
// UTILITY FUNCTIONS
// ============================================================================

// What VTOP shows right now, for the debug log and Discord: the page, a dialog on it, a loader, its heading
function pageSnapshot() {
    const dialog = findVisibleDialog();
    const heading = document.querySelector('#page-wrapper h1, #page-wrapper h2, #page-wrapper h3, #page-wrapper b') ||
        document.querySelector('h1, h2, h3');
    return {
        page: detectCurrentPage().replace(/_/g, ' '),
        dialog: dialog ? dialogText(dialog).slice(0, 160) : '',
        loading: !!document.querySelector(SELECTORS.blockUI),
        heading: (heading?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80),
        path: location.pathname
    };
}

// "course list, dialog "Slot clash ..."" or "unknown page "Your session has expired!""
function describePage(snapshot = pageSnapshot()) {
    return [
        snapshot.page === 'unknown' && snapshot.heading ? `unknown page "${snapshot.heading}"` : snapshot.page,
        snapshot.dialog && `dialog "${snapshot.dialog}"`,
        snapshot.loading && 'still loading'
    ].filter(Boolean).join(', ');
}

// VTOP signed you out: its "session has expired" page, or a sign-in form
function signedOut() {
    return /session (has )?expired|session timed out/i.test(document.body?.innerText || '') ||
        !!document.querySelector('input[type="password"]');
}

const SIGNED_OUT_MESSAGE = 'VTOP signed you out (session expired)';

function stopSignedOut() {
    logActivity(`${SIGNED_OUT_MESSAGE}. Sign in again, then press START.`, 'error', pageSnapshot(),
        { kind: 'stopped', title: `${automationMode === 'add' ? 'Seat Sniper' : 'FFCS run'} stopped: ${SIGNED_OUT_MESSAGE}`, message: `The page says: ${describePage()}. Sign in again, then press START.` });
    stopAutomation(SIGNED_OUT_MESSAGE);
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// A settings delay: STOP ends it at once (throws like every other wait), 0 waits nothing
function pause(ms) {
    return ms > 0 ? waitUntil(() => false, ms) : Promise.resolve();
}

// Setting: gap before every click the engine makes, so clicks are spaced out by at least that much
const clickGap = () => pause(stateData.clickDelayMs);

async function clickAfterGap(element) {
    await clickGap();
    instantClick(element);
}

// Delay settings in ms: whole numbers from 0 to 60 s
const settingMs = value => Math.min(Math.max(Math.round(Number(value)) || 0, 0), 60000);

function instantClick(element) {
    if (!element) return;

    const events = ['pointerdown', 'mousedown', 'mouseup', 'click'];

    events.forEach(eventType => {
        const event = new MouseEvent(eventType, {
            bubbles: true,
            cancelable: true,
            view: window
        });
        element.dispatchEvent(event);
    });

    console.log(`Clicked: ${element.textContent?.substring(0, 50) || element.tagName}`);
}

function once(target, eventName, options = {}) {
    const { timeout = 1200, capture = false } = options;

    if (!target || typeof target.addEventListener !== 'function') {
        return Promise.reject(new Error(`Cannot listen for ${eventName}, invalid target`));
    }

    return new Promise((resolve, reject) => {
        let timerId;
        const listenerOptions = { once: true, capture };

        const cleanup = () => {
            if (timerId) {
                clearTimeout(timerId);
                timerId = null;
            }
            target.removeEventListener(eventName, handler, listenerOptions);
        };

        const handler = event => {
            cleanup();
            resolve(event);
        };

        target.addEventListener(eventName, handler, listenerOptions);

        if (timeout && timeout > 0) {
            timerId = setTimeout(() => {
                cleanup();
                reject(new Error(`Timeout waiting for "${eventName}" event`));
            }, timeout);
        }
    });
}

/**
 * The SweetAlert dialog currently on screen, or null
 */
/**
 * A dialog's title and message, without button labels ("OK") or SweetAlert's hidden "Not valid!" text
 */
function dialogText(dialog) {
    const parts = dialog.querySelectorAll(':scope > h2, :scope > p, .swal2-title, .swal2-html-container, .swal-title, .swal-text');
    const text = Array.from(parts, part => part.textContent.trim()).filter(Boolean).join(' - ');
    return (text || dialog.innerText).replace(/\s+/g, ' ').trim();
}

function findVisibleDialog() {
    return Array.from(document.querySelectorAll(SELECTORS.alertBox))
        .find(dialog => dialog.getClientRects().length > 0) || null;
}

/**
 * Faculty preferences of a priority; legacy priorities stored one rule at the top level
 */
function getFacultyPrefs(priority) {
    if (priority.facultySlots?.length) return priority.facultySlots;
    if (!priority.facultyRule) return [];

    return [{
        facultyRule: priority.facultyRule,
        facultyValue: priority.facultyValue,
        slotRule: priority.slotRule,
        slotValue: priority.slotValue
    }];
}

/**
 * Wait for SweetAlert OK button and click it ASAP
 * The dialog is VTOP's rendered response, so a loader still fading out doesn't hold the click back
 */
async function waitAndClickSweetAlertOk(timeout = 5000) {
    const readyOkButton = () => {
        // Try all possible selectors with priority order
        const okBtn = document.querySelector('.sa-confirm-button-container button.confirm') ||
            document.querySelector('.sweet-alert button.confirm') ||
            document.querySelector('.swal2-actions button') ||
            document.querySelector('.swal-button');

        // Visible and not disabled (attribute or class)
        return okBtn && okBtn.offsetParent !== null && !okBtn.disabled && !okBtn.classList.contains('disabled')
            ? okBtn
            : null;
    };

    if (!await waitUntil(readyOkButton, timeout)) {
        logActivity('SweetAlert OK button not found/ready within timeout', 'debug');
        return false;
    }

    logActivity('SweetAlert OK button found and ready, clicking...', 'debug');
    await clickGap();
    instantClick(readyOkButton());
    return true;
}

// ============================================================================
// AUTOMATION CONTROL
// ============================================================================

function startAutomation(config, mode = 'standard') {
    if (readingSlots) {
        logActivity('Still reading your slots from View / Modify. Press START again in a moment.', 'warning');
        notifyAutomationStopped(false);
        return;
    }

    if (isRunning) {
        logActivity('Already running', 'warning');
        return;
    }

    if (loopActive) {
        // A stopped run is still finishing its current step; starting now would run two loops at once
        logActivity('Previous run is still stopping. Press START again in a moment.', 'warning');
        notifyAutomationStopped(false);
        return;
    }

    console.log('Starting automation with config:', config);

    automationMode = mode;
    stateData = {
        priorities: config.priorities || [],
        currentPriorityIndex: 0,
        currentFacultyIndex: 0,
        priorityRetries: 0,
        // Overlay settings, sent with START
        stopOnFailure: config.stopOnFailure === true, // off by default
        clickDelayMs: settingMs(config.clickDelayMs),
        registrationDelayMs: settingMs(config.registrationDelayMs),
        sniperWaitMs: settingMs(config.sniperWaitMs), // Seat Sniper: wait after each check
        sniperPerMinute: Math.min(Math.max(Math.round(Number(config.sniperPerMinute)) || 0, 0), 1000), // 0: no limit
        sniperOrder: config.sniperOrder === 'loop' ? 'loop' : 'one',
        skipClashes: config.skipClashes === true,
        resetCourse: mode === 'add' && config.resetCourse ? config.resetCourse : null, // Attendance reset: { courseCode, category }
        takenSlots: [], // [{ courseCode, slot, parts }], see takeSlots
        lastSelection: null, // the slots picked for the course being registered
        // Seat Sniper: registered and clash-skipped priority indexes, checks per priority, last open seat told to
        // Discord per course
        sniperDone: new Set(),
        sniperSkipped: new Set(),
        sniperAttempts: [],
        notifiedSeats: {},
        listCategory: null, // the category whose course list was opened last (null: not known), see navigateToCategory
        proceeds: new Map(), // priority -> { button, type }: its kept Proceed button, see keepProceedButtons
        lastOutcome: null,
        registrationSuccess: false,
        activityLog: []
    };

    if (stateData.priorities.length === 0) {
        logActivity('No priorities configured', 'error');
        alert('No priorities configured. Please configure priorities first.');
        return;
    }

    // Log initial configuration
    logActivity(
        mode === 'add' ? 'Seat Sniper initialized' : 'FFCS Automater initialized',
        'debug',
        {
            mode,
            totalPriorities: stateData.priorities.length,
            priorities: stateData.priorities.map((p, i) => ({
                index: i + 1,
                code: p.courseCode,
                type: p.courseType,
                category: p.courseCategory,
                facultyPrefs: getFacultyPrefs(p).length
            }))
        }
    );

    isRunning = true;
    isPaused = false;
    currentState = mode === 'add' ? FSM_STATES.SNIPER : FSM_STATES.IDLE;

    // Log all priorities
    stateData.priorities.forEach((p, i) => {
        logActivity(
            `  ${i + 1}. ${p.courseCode} (${p.courseType}) - ${p.courseCategory} [${getFacultyPrefs(p).length} faculty prefs]`,
            'debug'
        );
    });

    sendStatus();

    // Start the selected mode's loop: FFCS Mode FSM (one pass) or Seat Sniper (retry until registered)
    loopActive = true;
    const runLoop = mode === 'add' ? runSniper : runStateMachine;
    runLoop()
        .catch(error => {
            logError(error, 'Run stopped by an unexpected error');
            if (isRunning) stopAutomation(`unexpected error: ${error.message}`);
        })
        .finally(() => {
            loopActive = false;
        });
}

function pauseAutomation() {
    if (!isRunning) {
        logActivity('Automation not running, cannot pause', 'debug');
        return;
    }

    console.log('Automation paused');
    isPaused = true;
    logActivity(
        `Automation paused at state: ${currentState}`,
        'debug',
        {
            currentState,
            priority: stateData.currentPriorityIndex + 1,
            faculty: stateData.currentFacultyIndex + 1
        }
    );
    sendStatus();
}

function resumeAutomation() {
    if (!isRunning) {
        logActivity('Automation not running, cannot resume', 'debug');
        return;
    }

    if (!isPaused) {
        logActivity('Automation not paused', 'debug');
        return;
    }

    // The loop is still alive and waiting while paused; clearing the flag continues it
    console.log('Automation resumed');
    isPaused = false;
    logActivity(
        `Automation resumed from state: ${currentState}`,
        'debug',
        { resumedFrom: currentState }
    );
    sendStatus();
}

// reason: why the run ended, for the overlay and Discord ('finished', 'stopped by you', a sign-out, an error limit ...)
function stopAutomation(reason = 'stopped by you') {
    console.log('Automation stopped:', reason);

    const wasRunning = isRunning;
    const hadSuccess = stateData.registrationSuccess;

    isRunning = false;
    isPaused = false;

    if (wasRunning) {
        logActivity(
            'Automation stopped',
            'debug',
            {
                mode: automationMode,
                hadSuccess,
                prioritiesProcessed: stateData.currentPriorityIndex,
                totalPriorities: stateData.priorities.length,
                finalState: currentState,
                reason
            }
        );

    }

    notifyAutomationStopped(hadSuccess, reason);
}

// Tell the overlay the run is over so it resets its buttons
function notifyAutomationStopped(success, reason = '') {
    try {
        chrome.runtime.sendMessage({
            action: 'automationStopped',
            success,
            reason
        });
    } catch (e) {
        // Popup might be closed
        console.log('Popup not available for notification');
    }
}

// Tell the overlay the current running/paused state and mode
function sendStatus() {
    try {
        chrome.runtime.sendMessage({
            type: 'status',
            running: isRunning,
            paused: isPaused,
            mode: automationMode
        });
    } catch (e) {
        console.log('Popup not available for status');
    }
}

// ============================================================================
// MESSAGE LISTENER
// ============================================================================

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    console.log('Received message:', message);

    // One engine serves both overlay modes; the *AddMode actions select Seat Sniper
    switch (message.action) {
        case 'start':
        case 'startAddMode':
            startAutomation(message.config || {}, message.action === 'startAddMode' ? 'add' : 'standard');
            sendResponse({ success: true });
            break;

        case 'pause':
        case 'pauseAddMode':
            pauseAutomation();
            sendResponse({ success: true });
            break;

        case 'resume':
        case 'resumeAddMode':
            resumeAutomation();
            sendResponse({ success: true });
            break;

        case 'stop':
        case 'stopAddMode':
            stopAutomation();
            sendResponse({ success: true });
            break;

        case 'readSlots':
            readSlotsNow();
            sendResponse({ success: true });
            break;

        case 'getStatus':
            sendResponse({
                success: true,
                status: {
                    isRunning,
                    isPaused,
                    mode: automationMode,
                    currentState,
                    currentPriority: stateData.currentPriorityIndex + 1,
                    totalPriorities: stateData.priorities.length
                }
            });
            break;

        default:
            // Not an engine action (toggle_overlay, relayed logs): leave it to the other listeners
            return false;
    }

    return true;
});

// ============================================================================
// INITIALIZATION
// ============================================================================

logActivity('Automator loaded, waiting for START', 'debug');
