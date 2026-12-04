// FFCS Automater - Overlay Logic
import { discordService, COLORS } from './discord-service.js';

export function initOverlay(root) {
    console.log('Initializing FFCS Overlay Logic');

    // State
    let state = {
        isRunning: false,
        isPaused: false,
        priorities: [],
        currentPriority: null,
        currentAction: null,
        mode: 'standard',
        activeMode: 'standard',
        discordWebhook: '',
        discordEnabled: false,
        stopOnFailure: false, // FFCS Mode: end the run at the first unsuccessful priority
        gmailOtpEnabled: false, // scripts/gmail-otp.js: fill the delete / modify-slot OTP from Gmail
        gmailOtpAccount: '',
        clickDelayMs: 0, // gap before every click the engine makes
        registrationDelayMs: 0, // pause after every Register
        sniperWaitMs: 0, // Seat Sniper: wait after each check
        sniperPerMinute: 0, // Seat Sniper: at most this many checks a minute (0: no limit)
        sniperOrder: 'one', // Seat Sniper: 'one' = priority 1 until registered, then 2...; 'loop' = 1, 2, 3, 1, ...
        skipClashes: false, // read your slots from View / Modify at START and skip slots already taken
        signInAgain: true, // VTOP signed you out: open its sign-in page (mid-run: and sign in, start again)
        takenSlots: [], // slots the clash check knows: [{ courseCode, slot, source: 'before' | 'run' }] (chrome.storage.local)
        resetCourses: [], // View / Modify rows for Attendance Reset: [{ courseCode, slot, kind, category, faculty, canDelete }] (chrome.storage.local)
        resetOpen: false, // Attendance Reset opened (its dropdown), chrome.storage.local
        runReset: null, // this run's Attendance Reset: { priority, dropped }, also in activeRun so a sign-out can't lose it
        resumePriority: null, // a dropped course to take back once signed in again (reloginPending.resetPriority)
        autoStart: false, // armed: press START once VTOP's course category page appears (chrome.storage.local)
        discordScreenshots: true, // attach a screenshot of VTOP to the important Discord messages
        debugSteps: false, // show the engine's detailed (debug) lines in Live Activity too
        runStats: null, // this run, for Discord: { courses: { CODE: { checks, minute, last } }, totalChecks }
        stopEvent: null, // the engine's own "stopped" event, folded into the final Discord message
        // Last run's result per course (see outcomeKey): { status: 'registered' | 'failed', reason }
        outcomes: {},
        runStartedAt: null // Date.now() at START, for the run time next to Live Activity
    };

    const outcomeKey = priority => `${(priority.courseCode || '').toUpperCase()}|${priority.courseType || ''}`;

    // DOM Elements - Helper to get from root
    const getEl = (id) => root.getElementById(id);

    const elements = {

        priorityList: getEl('priorityList'),
        failedSection: getEl('failedSection'),
        failedTitle: getEl('failedTitle'),
        failedList: getEl('failedList'),
        takenSection: getEl('takenSection'),
        takenTitle: getEl('takenTitle'),
        takenList: getEl('takenList'),
        refreshTakenBtn: getEl('refreshTakenBtn'),
        resetSection: getEl('resetSection'),
        resetList: getEl('resetList'),
        resetToggle: getEl('resetToggle'),
        refreshResetBtn: getEl('refreshResetBtn'),
        discordScreenshotsToggle: getEl('discordScreenshotsToggle'),
        sendScreenshotBtn: getEl('sendScreenshotBtn'),
        sendScreenshotResult: getEl('sendScreenshotResult'),
        debugStepsToggle: getEl('debugStepsToggle'),
        copyDebugBtn: getEl('copyDebugBtn'),
        downloadDebugBtn: getEl('downloadDebugBtn'),
        sendDebugBtn: getEl('sendDebugBtn'),
        allowScreenshotsBtn: getEl('allowScreenshotsBtn'),
        discordBotTokenInput: getEl('discordBotTokenInput'),
        clearDebugBtn: getEl('clearDebugBtn'),
        debugResult: getEl('debugResult'),
        skipClashesToggle: getEl('skipClashesToggle'),
        signInAgainToggle: getEl('signInAgainToggle'),
        clearResultsBtn: getEl('clearResultsBtn'),
        addPriorityBtn: getEl('addPriorityBtn'),
        startBtn: getEl('startBtn'),
        pauseBtn: getEl('pauseBtn'),
        stopBtn: getEl('stopBtn'),
        activitySection: getEl('activitySection'),
        activityLog: getEl('activityLog'),
        clearActivityBtn: getEl('clearActivityBtn'),
        runTime: getEl('runTime'),
        modal: getEl('priorityModal'),
        modalTitle: getEl('modalTitle'),
        closeModal: getEl('closeModal'),
        cancelBtn: getEl('cancelBtn'),
        saveBtn: getEl('saveBtn'),
        courseCategoryInput: getEl('courseCategoryInput'),
        courseCodeInput: getEl('courseCodeInput'),
        courseTypeSelect: getEl('courseTypeSelect'),
        facultyRuleSelect: getEl('facultyRuleSelect'),
        facultySlotsContainer: getEl('facultySlotsContainer'),
        addFacultyBtn: getEl('addFacultyBtn'),
        modeToggle: getEl('modeToggle'),
        // Settings Elements
        settingsBtn: getEl('settingsBtn'),
        settingsModal: getEl('settingsModal'),
        closeSettingsModal: getEl('closeSettingsModal'),
        discordEnabledToggle: getEl('discordEnabledToggle'),
        stopOnFailureToggle: getEl('stopOnFailureToggle'),
        gmailOtpToggle: getEl('gmailOtpToggle'),
        gmailOtpAccountInput: getEl('gmailOtpAccountInput'),
        gmailOtpTestBtn: getEl('gmailOtpTestBtn'),
        gmailOtpTestResult: getEl('gmailOtpTestResult'),
        discordWebhookInput: getEl('discordWebhookInput'),
        testWebhookBtn: getEl('testWebhookBtn'),
        discordTestResult: getEl('discordTestResult'),
        sniperOrderSelect: getEl('sniperOrderSelect'),
        sniperOrderDesc: getEl('sniperOrderDesc'),
        clickDelayInput: getEl('clickDelayInput'),
        registrationDelayInput: getEl('registrationDelayInput'),
        sniperWaitInput: getEl('sniperWaitInput'),
        sniperPerMinuteInput: getEl('sniperPerMinuteInput'),
        autoStartToggle: getEl('autoStartToggle'),
        autoStartDesc: getEl('autoStartDesc'),
        saveSettingsBtn: getEl('saveSettingsBtn')
    };

    const SNIPER_ORDER_TEXT = {
        one: 'Checks priority 1 until it is registered, then priority 2, and so on.',
        loop: 'Checks every course in turn (1, 2, 3, 1, ...) and skips the ones already registered.'
    };
    const AUTO_START_TEXT = {
        off: "Signs in with Chrome's saved password, opens the course category page and starts the run by itself.",
        on: 'Armed: signs in and opens the course category page if needed, then starts the run.'
    };
    // Delay settings in ms: whole numbers from 0 to 60 s (automator.js clamps them the same way)
    const settingMs = value => Math.min(Math.max(Math.round(Number(value)) || 0, 0), 60000);
    // Seat Sniper checks per minute: 0 (no limit) to 1000 (automator.js clamps it the same way)
    const settingPerMinute = value => Math.min(Math.max(Math.round(Number(value)) || 0, 0), 1000);
    // Settings in chrome.storage.sync (priorities aside), see applySettings
    const SETTING_KEYS = ['mode', 'discordWebhook', 'discordEnabled', 'stopOnFailure', 'gmailOtpEnabled', 'gmailOtpAccount',
        'clickDelayMs', 'registrationDelayMs', 'sniperWaitMs', 'sniperPerMinute', 'sniperOrder', 'skipClashes', 'signInAgain', 'discordScreenshots', 'debugSteps'];

    // Initialize
    (async () => {
        await loadState();
        initializeEventListeners();
        renderPriorities();
        renderTaken();
        renderReset();
        updateUI();
        setAutoStart(state.autoStart); // armed before a reload: starts now if the category page is already here
        checkInterruptedRun(); // a run this browser had going when a page reloaded or VTOP signed out
        checkRelogin(); // the sign-in page mid-run, or just signed in again
        walkToCategoryPage(); // armed: already under way (setAutoStart); otherwise only a turned-down CAPTCHA on Progress Info
    })();

    // Alt+Shift+S (background.js, via overlay-injector.js): screenshot of this tab to Discord
    document.addEventListener('ffcs-send-screenshot', () => sendScreenshotNow('the keyboard shortcut'));

    // Commands typed in the webhook's channel, read with the bot token (background.js, DISCORD_COMMANDS):
    // "!ss", "@bot ss", "@bot !ss". Other messages are chat and get no answer
    const DISCORD_COMMANDS = {
        ss: () => sendScreenshotNow('!ss in Discord'),
        screenshot: () => sendScreenshotNow('!screenshot in Discord'),
        status: () => discordService.send({ title: 'FFCS Ninja status', color: COLORS.info,
            description: state.isRunning ? `${statusLine()}\n${resultsSummary()}` : statusLine() }),
        log: () => sendDebugLog(),
        help: () => discordService.send({ title: 'FFCS Ninja commands', color: COLORS.quiet,
            description: '!ss: a screenshot of VTOP\n!status: how the run is going\n!log: the debug log\nOr mention the bot: @bot ss' })
    };
    let discordCommandError = '';
    const commandTimer = setInterval(async () => {
        if (!chrome.runtime?.id) { // FFCS NINJA was reloaded at chrome://extensions and this page wasn't
            clearInterval(commandTimer);
            return logActivity('FFCS NINJA was reloaded: reload this page to use it again', 'warning');
        }
        if (!discordReady() || !state.discordBotToken) return;
        const reply = await chrome.runtime.sendMessage({ type: 'DISCORD_COMMANDS', token: state.discordBotToken, webhook: state.discordWebhook })
            .catch(error => ({ error: error.message }));
        const error = reply ? reply.error || '' : 'reload FFCS NINJA at chrome://extensions';
        if (error !== discordCommandError) {
            discordCommandError = error;
            if (error) logActivity(`Discord commands not read: ${error}`, 'warning');
        }
        for (const text of reply?.commands || []) {
            const word = text.match(/^\s*(?:<@!?\d+>\s*!?|!)(\w+)/)?.[1].toLowerCase();
            if (DISCORD_COMMANDS[word]) {
                logActivity(`Discord asked for ${word}`, 'info');
                DISCORD_COMMANDS[word]();
            }
        }
    }, 5000); // ponytail: polling, a Discord gateway connection only if 5 s ever feels slow

    // Load state from storage
    async function loadState() {
        try {
            const result = await chrome.storage.sync.get(['priorities', ...SETTING_KEYS]);
            console.log('Loading state from storage:', result);
            if (result.priorities) {
                state.priorities = result.priorities;
            }

            // ALWAYS reset running state on load - never auto-start
            state.isRunning = false;
            state.isPaused = false;

            applySettings(result);

            // Per browser, not synced: arming one computer must not start runs on another. Armed after loading (init)
            const local = await chrome.storage.local.get(['autoStart', 'takenSlots', 'resetCourses', 'resetOpen', 'reloginPending', 'debugLog', 'discordBotToken']);
            chrome.storage.local.remove('relogin'); // a password saved by an earlier version: signing in now uses Chrome's own
            state.autoStart = local.autoStart === true;
            state.discordBotToken = local.discordBotToken || ''; // a secret: this computer only, never synced
            elements.discordBotTokenInput.value = state.discordBotToken;
            state.takenSlots = Array.isArray(local.takenSlots) ? local.takenSlots : [];
            state.resetCourses = Array.isArray(local.resetCourses) ? local.resetCourses : [];
            state.resetOpen = local.resetOpen === true;
            state.resumePriority = local.reloginPending?.resetPriority || null;
            debugLines = Array.isArray(local.debugLog) ? local.debugLog : [];
        } catch (error) {
            console.error('Error loading state:', error);
        }
    }

    // Stored settings into state and the Settings panel: on load, and whenever another tab or Chrome sync changes
    // them (see storage.onChanged). Otherwise an overlay opened earlier keeps old values: it shows them, sends them
    // with START, and writes them back over the new ones on its next save
    function applySettings(values) {
        state.mode = values.mode === 'add' ? 'add' : 'standard';
        if (!state.isRunning) state.activeMode = state.mode;
        elements.modeToggle.checked = state.mode === 'add';

        state.discordWebhook = values.discordWebhook || '';
        state.discordEnabled = values.discordEnabled === true;
        elements.discordWebhookInput.value = state.discordWebhook;
        elements.discordEnabledToggle.checked = state.discordEnabled;
        discordService.init(state.discordWebhook, state.discordEnabled);

        state.stopOnFailure = values.stopOnFailure === true;
        elements.stopOnFailureToggle.checked = state.stopOnFailure;
        state.skipClashes = values.skipClashes === true;
        elements.skipClashesToggle.checked = state.skipClashes;
        state.signInAgain = values.signInAgain !== false; // on unless switched off
        elements.signInAgainToggle.checked = state.signInAgain;
        state.discordScreenshots = values.discordScreenshots !== false; // on unless switched off
        elements.discordScreenshotsToggle.checked = state.discordScreenshots;
        state.debugSteps = values.debugSteps === true;
        elements.debugStepsToggle.checked = state.debugSteps;
        renderTaken();
        renderReset();

        state.gmailOtpEnabled = values.gmailOtpEnabled === true;
        state.gmailOtpAccount = values.gmailOtpAccount || '';
        elements.gmailOtpToggle.checked = state.gmailOtpEnabled;
        elements.gmailOtpAccountInput.value = state.gmailOtpAccount;

        state.clickDelayMs = settingMs(values.clickDelayMs);
        state.registrationDelayMs = settingMs(values.registrationDelayMs);
        state.sniperWaitMs = settingMs(values.sniperWaitMs);
        state.sniperPerMinute = settingPerMinute(values.sniperPerMinute);
        elements.sniperWaitInput.value = state.sniperWaitMs;
        elements.sniperPerMinuteInput.value = state.sniperPerMinute;
        state.sniperOrder = values.sniperOrder === 'loop' ? 'loop' : 'one';
        elements.clickDelayInput.value = state.clickDelayMs;
        elements.registrationDelayInput.value = state.registrationDelayMs;
        elements.sniperOrderSelect.value = state.sniperOrder;
        elements.sniperOrderDesc.textContent = SNIPER_ORDER_TEXT[state.sniperOrder];
    }

    // Save state to storage
    async function saveState() {
        try {
            await chrome.storage.sync.set({
                priorities: state.priorities,
                mode: state.mode,
                activeMode: state.activeMode,
                discordWebhook: state.discordWebhook, // Save webhook URL
                discordEnabled: state.discordEnabled, // Save enabled state
                stopOnFailure: state.stopOnFailure,
                gmailOtpEnabled: state.gmailOtpEnabled,
                gmailOtpAccount: state.gmailOtpAccount,
                clickDelayMs: state.clickDelayMs,
                registrationDelayMs: state.registrationDelayMs,
                sniperWaitMs: state.sniperWaitMs,
                sniperPerMinute: state.sniperPerMinute,
                sniperOrder: state.sniperOrder,
                skipClashes: state.skipClashes,
                signInAgain: state.signInAgain,
                discordScreenshots: state.discordScreenshots,
                debugSteps: state.debugSteps
            });
            console.log('State saved to storage:', {
                priorities: state.priorities.length,
                mode: state.mode,
                discordWebhook: state.discordWebhook ? 'configured' : 'not configured',
                discordEnabled: state.discordEnabled
            });
        } catch (error) {
            // e.g. storage.sync quota exceeded: say so instead of silently losing the change
            console.error('Error saving state:', error);
            logActivity(`Could not save settings: ${error.message}`, 'error');
        }
    }

    // Event Listeners
    function initializeEventListeners() {
        // Priority management
        elements.addPriorityBtn.addEventListener('click', () => {
            state.editingIndex = undefined;
            openModal();
        });
        elements.closeModal.addEventListener('click', closeModal);
        elements.cancelBtn.addEventListener('click', closeModal);
        elements.saveBtn.addEventListener('click', savePriority);
        elements.modeToggle.addEventListener('change', (e) => {
            state.mode = e.target.checked ? 'add' : 'standard';
            state.activeMode = state.mode;
            saveState();
            renderReset();
        }); // Control buttons
        elements.startBtn.addEventListener('click', () => startAutomation());
        elements.pauseBtn.addEventListener('click', pauseAutomation);
        elements.stopBtn.addEventListener('click', stopAutomation);

        // Clear activity log button
        if (elements.clearActivityBtn) {
            elements.clearActivityBtn.addEventListener('click', () => {
                elements.activityLog.innerHTML = '';
                elements.activitySection.style.display = 'none';
                elements.runTime.textContent = '';
                clearResults();
            });
        }

        // Clears only the run results (red glow, green edges, status lines, unsuccessful list)
        if (elements.clearResultsBtn) {
            elements.clearResultsBtn.addEventListener('click', clearResults);
        }

        // Add faculty preference button
        elements.addFacultyBtn.addEventListener('click', () => addFacultySlot());

        // Theory/lab slot fields depend on the course type
        elements.courseTypeSelect.addEventListener('change', rebuildFacultySlots);

        // Click outside modal to close
        elements.modal.addEventListener('click', (e) => {
            if (e.target === elements.modal) closeModal();
        });

        // Settings Modal Event Listeners
        if (elements.settingsBtn) {
            elements.settingsBtn.addEventListener('click', () => {
                elements.settingsModal.classList.add('active');
            });
        }

        if (elements.closeSettingsModal) {
            elements.closeSettingsModal.addEventListener('click', () => {
                elements.settingsModal.classList.remove('active');
            });
        }

        if (elements.discordEnabledToggle) {
            elements.discordEnabledToggle.addEventListener('change', async (e) => {
                state.discordEnabled = e.target.checked;
                await saveState();

                if (discordService) {
                    discordService.init(state.discordWebhook, state.discordEnabled);
                }
            });
        }

        if (elements.stopOnFailureToggle) {
            elements.stopOnFailureToggle.addEventListener('change', async (e) => {
                state.stopOnFailure = e.target.checked;
                await saveState();
            });
        }

        elements.skipClashesToggle.addEventListener('change', async (e) => {
            state.skipClashes = e.target.checked;
            await saveState();
            renderTaken();
            if (state.skipClashes && !state.isRunning) readTakenSlots(); // show your slots right away
        });

        elements.resetToggle.addEventListener('click', () => {
            state.resetOpen = !state.resetOpen;
            chrome.storage.local.set({ resetOpen: state.resetOpen });
            renderReset();
        });
        elements.refreshResetBtn.addEventListener('click', readTakenSlots); // the same read of View / Modify
        elements.resetList.addEventListener('click', event => {
            const code = event.target.closest('button[data-code]')?.dataset.code;
            if (code) startAutomation({ priority: resetPriority(code), course: { courseCode: code, category: resetPriority(code).courseCategory } });
        });

        elements.refreshTakenBtn.addEventListener('click', () => {
            if (!state.isRunning) readTakenSlots();
        });

        for (const [toggle, key] of [[elements.discordScreenshotsToggle, 'discordScreenshots'], [elements.debugStepsToggle, 'debugSteps'],
            [elements.signInAgainToggle, 'signInAgain']]) {
            toggle.addEventListener('change', async (e) => {
                state[key] = e.target.checked;
                await saveState();
            });
        }

        elements.sendScreenshotBtn.addEventListener('click', () => sendScreenshotNow('the Settings button'));
        elements.allowScreenshotsBtn.addEventListener('click', () => chrome.runtime.sendMessage({ type: 'ALLOW_SCREENSHOTS' }));
        elements.discordBotTokenInput.addEventListener('change', () => {
            state.discordBotToken = elements.discordBotTokenInput.value.trim();
            chrome.storage.local.set({ discordBotToken: state.discordBotToken });
        });

        const showDebugResult = text => { elements.debugResult.textContent = text; };
        elements.copyDebugBtn.addEventListener('click', async () => {
            try {
                await navigator.clipboard.writeText(debugReport());
                showDebugResult(`Copied ${debugLines.length} lines.`);
            } catch (error) {
                showDebugResult(`Could not copy (${error.message}). Use Download instead.`);
            }
        });
        elements.downloadDebugBtn.addEventListener('click', () => {
            const link = document.createElement('a');
            link.href = URL.createObjectURL(new Blob([debugReport()], { type: 'text/plain' }));
            link.download = debugFileName();
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 10000);
            showDebugResult(`Saved ${link.download}.`);
        });
        elements.sendDebugBtn.addEventListener('click', () => {
            if (!discordReady()) {
                showDebugResult('Turn on Discord notifications with a webhook first.');
                return;
            }
            sendDebugLog();
            showDebugResult('Sent to Discord.');
        });
        elements.clearDebugBtn.addEventListener('click', () => {
            debugLines = [];
            chrome.storage.local.set({ debugLog: [] });
            showDebugResult('Debug log cleared.');
        });

        // Gmail OTP (scripts/gmail-otp.js reads these from storage on the delete page)
        if (elements.gmailOtpToggle) {
            elements.gmailOtpToggle.addEventListener('change', async (e) => {
                state.gmailOtpEnabled = e.target.checked;
                await saveState();
            });
        }

        if (elements.gmailOtpAccountInput) {
            elements.gmailOtpAccountInput.addEventListener('change', async (e) => {
                state.gmailOtpAccount = e.target.value.trim();
                await saveState();
            });
        }

        if (elements.gmailOtpTestBtn) {
            elements.gmailOtpTestBtn.addEventListener('click', async () => {
                const account = elements.gmailOtpAccountInput.value.trim();
                const result = elements.gmailOtpTestResult;
                result.textContent = 'Checking Gmail...';
                const reply = await chrome.runtime.sendMessage({ type: 'GMAIL_OTP', account })
                    .catch(error => ({ error: error.message }));
                result.textContent = reply?.error
                    ? `Not working: ${reply.error}.`
                    : `Connected to ${reply?.mailbox || account || 'Gmail'}. ` +
                      (reply?.gmailTab
                          ? 'Gmail tab open: OTPs are read from it (fastest).'
                          : 'No Gmail tab open: open this account in a Gmail tab for the fastest, most reliable fill.');
            });
        }

        elements.sniperOrderSelect.addEventListener('change', async (e) => {
            state.sniperOrder = e.target.value === 'loop' ? 'loop' : 'one';
            elements.sniperOrderDesc.textContent = SNIPER_ORDER_TEXT[state.sniperOrder];
            await saveState();
        });

        for (const [input, key, parse] of [[elements.clickDelayInput, 'clickDelayMs', settingMs],
            [elements.registrationDelayInput, 'registrationDelayMs', settingMs], [elements.sniperWaitInput, 'sniperWaitMs', settingMs],
            [elements.sniperPerMinuteInput, 'sniperPerMinute', settingPerMinute]]) {
            input.addEventListener('change', async () => {
                state[key] = parse(input.value);
                input.value = state[key];
                await saveState();
            });
        }

        elements.autoStartToggle.addEventListener('change', (e) => setAutoStart(e.target.checked));

        elements.discordWebhookInput.addEventListener('change', async () => {
            state.discordWebhook = elements.discordWebhookInput.value.trim();
            await saveState();
            discordService.init(state.discordWebhook, state.discordEnabled);
        });

        // Everything saves as it changes (a text box on leaving it, which clicking Done does first)
        if (elements.saveSettingsBtn) {
            elements.saveSettingsBtn.addEventListener('click', () => {
                elements.settingsModal.classList.remove('active');
            });
        }

        if (elements.testWebhookBtn) {
            elements.testWebhookBtn.addEventListener('click', async () => {
                const url = elements.discordWebhookInput.value.trim();
                const result = elements.discordTestResult;
                if (!url) {
                    result.textContent = 'Paste the webhook URL first.';
                    return;
                }
                result.textContent = 'Sending a test message...';

                try {
                    const response = await fetch(url, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            embeds: [{
                                title: 'FFCS Ninja connected',
                                description: 'Webhook works. Registration updates will appear in this channel.',
                                color: 0x00ff00, // Green
                                timestamp: new Date().toISOString()
                            }]
                        })
                    });

                    result.textContent = response.ok
                        ? 'Test message sent. Check your Discord channel.'
                        : `Discord refused it (HTTP ${response.status}). Check the URL.`;
                } catch (error) {
                    console.error('Webhook error:', error);
                    result.textContent = 'Could not reach Discord. Check the URL and your connection.';
                }
            });
        }
    }

    // Priority Management
    function renderPriorities() {
        elements.priorityList.innerHTML = '';
        renderFailures();

        if (state.priorities.length === 0) {
            elements.priorityList.innerHTML = `
                <div class="empty-state">
                    <div class="empty-state-icon">
                        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1" stroke-linecap="round" stroke-linejoin="round">
                            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                            <polyline points="14 2 14 8 20 8"></polyline>
                            <line x1="12" y1="18" x2="12" y2="12"></line>
                            <line x1="9" y1="15" x2="15" y2="15"></line>
                        </svg>
                    </div>
                    <p>No priorities configured.<br>Click + to add your first course.</p>
                </div>
            `;
            return;
        }

        state.priorities.forEach((priority, index) => {
            const priorityItem = document.createElement('div');
            priorityItem.className = 'priority-item';
            priorityItem.dataset.index = index;

            // Last run's result: failed priorities glow red
            const outcome = state.outcomes[outcomeKey(priority)];
            if (outcome) {
                priorityItem.classList.add(outcome.status === 'failed' ? 'priority-failed' : 'priority-registered');
            }

            // Build faculty/slot display
            let facultySlotDisplay = '';
            if (priority.facultySlots && priority.facultySlots.length > 0) {
                priority.facultySlots.forEach((slot, idx) => {
                    let html = `<div class="pref-row">`;

                    // Faculty
                    const facRule = slot.facultyRule;
                    const facVal = slot.facultyValue;
                    const facDisplay = facRule !== 'first' ? `${facRule} <span class="highlight">(${facVal})</span>` : facRule;
                    html += `<div class="pref-item"><span class="pref-label">Faculty</span><span class="pref-value">${facDisplay}</span></div>`;

                    // Theory Slot
                    if (['TH', 'ETL', 'ETP', 'ELP', 'SS', 'TH+LO', 'AUTO'].includes(priority.courseType)) {
                        const rule = slot.theorySlotRule;
                        const val = slot.theorySlotValue;
                        if (rule) {
                            const display = ['first', 'free'].includes(rule) ? (rule === 'free' ? 'first free' : rule) : `${rule} <span class="highlight">(${val})</span>`;
                            html += `<div class="pref-item"><span class="pref-label">Theory</span><span class="pref-value">${display}</span></div>`;
                        }
                    }

                    // Venue (Soft Skill)
                    if (priority.courseType === 'SS' && slot.venueRule) {
                        const display = slot.venueRule !== 'first' ? `${slot.venueRule} <span class="highlight">(${slot.venueValue})</span>` : slot.venueRule;
                        html += `<div class="pref-item"><span class="pref-label">Venue</span><span class="pref-value">${display}</span></div>`;
                    }

                    // Lab Slot
                    if (['LO', 'ETL', 'ETP', 'ELP', 'TH+LO', 'AUTO'].includes(priority.courseType)) {
                        const rule = slot.labSlotRule;
                        const val = slot.labSlotValue;
                        if (rule) {
                            const display = ['first', 'free'].includes(rule) ? (rule === 'free' ? 'first free' : rule) : `${rule} <span class="highlight">(${val})</span>`;
                            html += `<div class="pref-item"><span class="pref-label">Lab</span><span class="pref-value">${display}</span></div>`;
                        }
                    }

                    // Fallback
                    if (!html.includes('Theory') && !html.includes('Lab') && slot.slotRule) {
                        const display = slot.slotRule !== 'first' ? `${slot.slotRule} <span class="highlight">(${slot.slotValue})</span>` : slot.slotRule;
                        html += `<div class="pref-item"><span class="pref-label">Slot</span><span class="pref-value">${display}</span></div>`;
                    }

                    html += `</div>`;
                    facultySlotDisplay += html;
                });
            } else {
                // Legacy format
                const facInfo = priority.facultyRule !== 'first' ? ` ${priority.facultyRule} (${priority.facultyValue})` : ` ${priority.facultyRule}`;
                const needsSlot = ['ETL', 'ETP', 'ELP', 'LO'].includes(priority.courseType);
                const slotInfo = needsSlot && priority.slotRule ? `, slot: ${priority.slotRule}${priority.slotRule !== 'first' ? ` (${priority.slotValue})` : ''}` : '';
                facultySlotDisplay = `<div>Faculty 1:${facInfo}${slotInfo}</div>`;
            }

            // Disable Up button for first item, Down button for last item
            const isFirst = index === 0;
            const isLast = index === state.priorities.length - 1;

            priorityItem.innerHTML = `
                <div class="priority-header">
                    <span class="priority-number">Priority ${index + 1}</span>
                    <div class="priority-actions">
                        <button class="icon-btn-sm move-btn" data-action="up" data-index="${index}" data-tooltip="Move Up" ${isFirst ? 'disabled' : ''}>
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>
                        </button>
                        <button class="icon-btn-sm move-btn" data-action="down" data-index="${index}" data-tooltip="Move Down" ${isLast ? 'disabled' : ''}>
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12l7 7 7-7"/></svg>
                        </button>
                        <div class="separator"></div>
                        <button class="icon-btn-sm edit-btn" data-index="${index}" data-tooltip="Edit">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                        </button>
                        <button class="icon-btn-sm delete-btn" data-index="${index}" data-tooltip="Delete">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                        </button>
                    </div>
                </div>
                <div class="priority-content">
                    <div class="priority-grid">
                        <div class="priority-field">
                            <span class="field-label">Code</span>
                            <span class="field-value code">${priority.courseCode}</span>
                        </div>
                        <div class="priority-field">
                            <span class="field-label">Type</span>
                            <span class="field-value type-badge">${priority.courseType}</span>
                        </div>
                        <div class="priority-field">
                            <span class="field-label">Category</span>
                            <span class="field-value">${priority.courseCategory}</span>
                        </div>
                    </div>
                    
                    <div class="faculty-preferences-section">
                        <div class="section-label">Faculty Preferences (${priority.facultySlots ? priority.facultySlots.length : 1})</div>
                        <div class="faculty-list">
                            ${facultySlotDisplay}
                        </div>
                    </div>
                </div>
            `;

            if (outcome) {
                // The reason is VTOP's dialog text, so it goes in as text
                const status = document.createElement('div');
                status.className = `priority-status ${outcome.status}`;
                status.textContent = outcome.status === 'failed'
                    ? `Not registered: ${outcome.reason || 'unknown reason'}`
                    : (outcome.reason === 'Already registered' ? 'Already registered' : 'Registered');
                priorityItem.querySelector('.priority-header').after(status);
            }

            elements.priorityList.appendChild(priorityItem);
        });

        // Add event listeners for buttons
        root.querySelectorAll('.move-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const index = parseInt(e.currentTarget.dataset.index);
                const action = e.currentTarget.dataset.action;
                movePriority(index, action);
            });
        });

        root.querySelectorAll('.edit-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const index = parseInt(e.currentTarget.dataset.index);
                editPriority(index);
            });
        });

        root.querySelectorAll('.delete-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const index = parseInt(e.currentTarget.dataset.index);
                deletePriority(index);
            });
        });
    }

    // Forget the last run's results: priorities go back to their plain look
    function clearResults() {
        state.outcomes = {};
        renderPriorities();
    }

    // Slots Taken: the engine reads View / Modify now and reports each slot back (the list is replaced when it does)
    function readTakenSlots() {
        chrome.runtime.sendMessage({ type: 'RELAY_TO_CONTENT', payload: { action: 'readSlots' } });
    }

    function setTakenSlots(taken) {
        state.takenSlots = taken;
        chrome.storage.local.set({ takenSlots: taken });
        renderTaken();
    }

    // While "Skip slots that clash" is on: the slots the check knows, in the order they became known (yours, then runs')
    function renderTaken() {
        const taken = state.takenSlots;
        elements.takenSection.style.display = state.skipClashes ? 'block' : 'none';
        elements.takenTitle.textContent = `Slots Taken (${taken.length})`;
        if (!taken.length) {
            const empty = document.createElement('div');
            empty.className = 'taken-empty';
            empty.textContent = 'None known yet. Press REFRESH on a VTOP registration page, or START: your slots are read from View / Modify.';
            elements.takenList.replaceChildren(empty);
            return;
        }
        elements.takenList.replaceChildren(...taken.map(({ courseCode, slot, source }) => {
            const row = document.createElement('div');
            row.className = 'taken-item';
            row.innerHTML = '<span class="taken-slot"></span><span class="taken-course"></span>';
            row.querySelector('.taken-slot').textContent = slot;
            row.querySelector('.taken-course').textContent = source === 'run' ? `${courseCode} · this run` : courseCode;
            return row;
        }));
    }

    function setResetCourses(rows) {
        state.resetCourses = rows;
        chrome.storage.local.set({ resetCourses: rows });
        renderReset();
    }

    // Seat Sniper: Attendance Reset, your courses from View / Modify with a RESET each. RESET drops the course (you
    // enter the emailed code and press Enter) and Seat Sniper takes the same class straight back
    function renderReset() {
        elements.resetSection.style.display = state.mode === 'add' ? 'block' : 'none';
        elements.resetSection.classList.toggle('collapsed', !state.resetOpen);
        elements.resetToggle.setAttribute('aria-expanded', state.resetOpen);
        const codes = [...new Set(state.resetCourses.filter(row => row.canDelete).map(row => row.courseCode))];
        if (!codes.length) {
            const empty = document.createElement('div');
            empty.className = 'taken-empty';
            empty.textContent = 'Press REFRESH on a VTOP registration page: your courses are read from View / Modify.';
            elements.resetList.replaceChildren(empty);
            return;
        }
        elements.resetList.replaceChildren(...codes.map(code => {
            const rows = state.resetCourses.filter(row => row.courseCode === code);
            const row = document.createElement('div');
            row.className = 'taken-item reset-item';
            row.innerHTML = '<span class="taken-slot"></span><span class="taken-course"></span><button class="reset-btn" type="button">RESET</button>';
            row.querySelector('.taken-slot').textContent = [...new Set(rows.map(r => r.slot))].join(', '); // an embedded project row repeats the theory's slot
            row.querySelector('.taken-course').textContent = `${code} · ${rows[0].faculty}`;
            const button = row.querySelector('button');
            button.dataset.code = code;
            button.disabled = state.isRunning;
            button.dataset.tooltip = `Drop ${code} and take the same class back with Seat Sniper`;
            return row;
        }));
    }

    // The same class again: its faculty and exact slots. A theory + lab pair (BCSE301L / BCSE301P) is registered
    // together on VTOP, so the other half's slot goes in too; the type comes from VTOP (Auto)
    function resetPriority(code) {
        const rows = state.resetCourses;
        const half = rowCode => /[LP]$/.test(code) && /[LP]$/.test(rowCode) && rowCode.slice(0, -1) === code.slice(0, -1);
        const mine = rows.filter(row => row.courseCode === code || half(row.courseCode));
        const isLab = row => /^L\d/i.test(row.slot);
        const theory = mine.find(row => !isLab(row));
        const lab = mine.find(isLab);
        const own = rows.find(row => row.courseCode === code);
        return {
            courseCategory: own.category, courseCode: code, courseType: 'AUTO',
            facultySlots: [{
                facultyRule: 'contains', facultyValue: (theory || own).faculty,
                theorySlotRule: theory ? 'specific' : 'first', theorySlotValue: theory?.slot || '',
                labSlotRule: lab ? 'specific' : 'first', labSlotValue: lab?.slot || ''
            }]
        };
    }

    // Unsuccessful registrations of the last run, in priority order
    function renderFailures() {
        const failed = state.priorities
            .map((priority, index) => ({ priority, index, outcome: state.outcomes[outcomeKey(priority)] }))
            .filter(({ outcome }) => outcome?.status === 'failed');

        elements.failedSection.style.display = failed.length ? 'block' : 'none';
        elements.failedTitle.textContent = `Unsuccessful Registrations (${failed.length})`;
        elements.failedList.replaceChildren(...failed.map(({ priority, index, outcome }) => {
            const row = document.createElement('div');
            row.className = 'failed-item';
            row.innerHTML = '<span class="failed-course"></span><span class="failed-reason"></span>';
            row.querySelector('.failed-course').textContent = `Priority ${index + 1} · ${priority.courseCode} (${priority.courseType})`;
            row.querySelector('.failed-reason').textContent = outcome.reason || 'unknown reason';
            return row;
        }));
    }

    // Move priority up or down
    async function movePriority(index, direction) {
        if (direction === 'up' && index > 0) {
            // Swap with previous
            const temp = state.priorities[index];
            state.priorities[index] = state.priorities[index - 1];
            state.priorities[index - 1] = temp;
        } else if (direction === 'down' && index < state.priorities.length - 1) {
            // Swap with next
            const temp = state.priorities[index];
            state.priorities[index] = state.priorities[index + 1];
            state.priorities[index + 1] = temp;
        } else {
            return;
        }

        await saveState();
        renderPriorities();
    }

    // Edit and Delete functions
    function editPriority(index) {
        const priority = state.priorities[index];
        if (!priority) return;

        elements.modalTitle.textContent = 'Edit Priority';
        elements.courseCategoryInput.value = priority.courseCategory || '';
        elements.courseCodeInput.value = priority.courseCode || '';
        elements.courseTypeSelect.value = priority.courseType || '';

        // Load faculty slots
        elements.facultySlotsContainer.innerHTML = '';
        if (priority.facultySlots && priority.facultySlots.length > 0) {
            priority.facultySlots.forEach(slot => {
                addFacultySlot(slot);
            });
        } else {
            // Legacy format - convert to new format
            if (priority.facultyRule) {
                addFacultySlot({
                    facultyRule: priority.facultyRule,
                    facultyValue: priority.facultyValue || '',
                    slotRule: priority.slotRule || 'first',
                    slotValue: priority.slotValue || ''
                });
            }
        }

        state.editingIndex = index;
        openModal();
    }

    // Custom Modal Helpers
    function showConfirm(title, message) {
        return new Promise((resolve) => {
            const modal = getEl('confirmModal');
            const titleEl = getEl('confirmTitle');
            const messageEl = getEl('confirmMessage');
            const cancelBtn = getEl('confirmCancelBtn');
            const okBtn = getEl('confirmOkBtn');
            const closeBtn = getEl('closeConfirmModal');

            titleEl.textContent = title;
            messageEl.textContent = message;

            const cleanup = () => {
                modal.classList.remove('show');
                cancelBtn.removeEventListener('click', onCancel);
                okBtn.removeEventListener('click', onOk);
                closeBtn.removeEventListener('click', onCancel);
            };

            const onCancel = () => {
                cleanup();
                resolve(false);
            };

            const onOk = () => {
                cleanup();
                resolve(true);
            };

            cancelBtn.addEventListener('click', onCancel);
            okBtn.addEventListener('click', onOk);
            closeBtn.addEventListener('click', onCancel);

            // Close on click outside
            modal.onclick = (e) => {
                if (e.target === modal) onCancel();
            };

            modal.classList.add('show');
        });
    }

    function showAlert(title, message) {
        return new Promise((resolve) => {
            const modal = getEl('confirmModal');
            const titleEl = getEl('confirmTitle');
            const messageEl = getEl('confirmMessage');
            const cancelBtn = getEl('confirmCancelBtn');
            const okBtn = getEl('confirmOkBtn');
            const closeBtn = getEl('closeConfirmModal');

            titleEl.textContent = title;
            messageEl.textContent = message;

            // Hide cancel button for alerts
            cancelBtn.style.display = 'none';
            okBtn.textContent = 'OK';

            const cleanup = () => {
                modal.classList.remove('show');
                cancelBtn.style.display = ''; // Restore cancel button
                okBtn.removeEventListener('click', onOk);
                closeBtn.removeEventListener('click', onOk);
            };

            const onOk = () => {
                cleanup();
                resolve();
            };

            okBtn.addEventListener('click', onOk);
            closeBtn.addEventListener('click', onOk);

            // Close on click outside
            modal.onclick = (e) => {
                if (e.target === modal) onOk();
            };

            modal.classList.add('show');
        });
    }

    async function deletePriority(index) {
        if (index < 0 || index >= state.priorities.length) return;

        const priority = state.priorities[index];
        const confirmed = await showConfirm(
            'Delete Priority?',
            `Are you sure you want to delete priority ${index + 1}?\n\nCourse: ${priority.courseCode}\nType: ${priority.courseType}`
        );

        if (!confirmed) return;

        state.priorities.splice(index, 1);
        await saveState();
        renderPriorities();
    }

    function openModal() {
        const isEditing = typeof state.editingIndex === 'number';
        if (!isEditing) {
            elements.modalTitle.textContent = 'Add Priority';
            elements.courseCategoryInput.value = '';
            elements.courseCodeInput.value = '';
            elements.courseTypeSelect.value = '';
            elements.facultySlotsContainer.innerHTML = '';
        }
        elements.modal.classList.add('show');
    }

    // Preferences are numbered by their place in the dialog (1, 2, 3), again after one is added or removed
    function renumberFacultySlots() {
        elements.facultySlotsContainer.querySelectorAll('.faculty-slot-item').forEach((item, index) => {
            item.dataset.index = index + 1;
            item.querySelector('.faculty-slot-number').textContent = `Preference ${index + 1}`;
        });
    }

    // Faculty preference fields are built for the course type selected at the time,
    // so re-create existing preferences (keeping their values) when the type changes
    function rebuildFacultySlots() {
        const slots = Array.from(elements.facultySlotsContainer.querySelectorAll('.faculty-slot-item'), readFacultySlot);
        elements.facultySlotsContainer.innerHTML = '';
        slots.forEach(slot => addFacultySlot(slot));
    }

    // Read one faculty preference form into the stored preference shape
    function readFacultySlot(slotItem) {
        const facultySelect = slotItem.querySelector('.faculty-rule-select');
        const facultyInput = slotItem.querySelector('.faculty-value-input');
        const theorySlotSelect = slotItem.querySelector('.theory-slot-rule-select');
        const theorySlotInput = slotItem.querySelector('.theory-slot-value-input');
        const labSlotSelect = slotItem.querySelector('.lab-slot-rule-select');
        const labSlotInput = slotItem.querySelector('.lab-slot-value-input');
        const venueSelect = slotItem.querySelector('.venue-rule-select');
        const venueInput = slotItem.querySelector('.venue-value-input');

        const labSlotRule = labSlotSelect ? labSlotSelect.value : 'first';
        const labSlotValue = labSlotInput ? labSlotInput.value.trim() : '';

        return {
            facultyRule: facultySelect ? facultySelect.value : 'first',
            facultyValue: facultyInput ? facultyInput.value.trim() : '',
            theorySlotRule: theorySlotSelect ? theorySlotSelect.value : 'first',
            theorySlotValue: theorySlotInput ? theorySlotInput.value.trim() : '',
            venueRule: venueSelect ? venueSelect.value : 'first',
            venueValue: venueInput ? venueInput.value.trim() : '',
            labSlotRule,
            labSlotValue,
            slotRule: labSlotRule,
            slotValue: labSlotValue
        };
    }

    function addFacultySlot(slot = null) {
        const courseType = elements.courseTypeSelect.value;
        // Auto: the type is only known on VTOP, so both slot rules are offered (each is used if the course has it)
        const needsTheorySlot = ['ETL', 'ETP', 'TH', 'ELP', 'SS', 'TH+LO', 'AUTO'].includes(courseType);
        const needsLabSlot = ['ETL', 'ETP', 'ELP', 'LO', 'TH+LO', 'AUTO'].includes(courseType);
        const needsVenue = courseType === 'SS';

        const facultySlotItem = document.createElement('div');
        facultySlotItem.className = 'faculty-slot-item';

        facultySlotItem.innerHTML = `
            <div class="faculty-slot-header">
                <span class="faculty-slot-number"></span>
                <button type="button" class="faculty-slot-remove" aria-label="Remove this preference">×</button>
            </div>
            <div class="faculty-slot-fields">
                <div class="form-group">
                    <label>Faculty</label>
                    <select class="faculty-rule-select">
                        <option value="first">First available</option>
                        <option value="contains">Name contains</option>
                        <option value="starts">Name starts with</option>
                        <option value="exact">Exact name</option>
                    </select>
                </div>
                <div class="form-group faculty-value-group" style="display: none;">
                    <label>Name</label>
                    <input type="text" class="faculty-value-input" placeholder="VIVEK">
                </div>
                ${needsTheorySlot ? `
                <div class="form-group theory-slot-group-wrapper">
                    <label>Theory slot</label>
                    <select class="theory-slot-rule-select">
                        <option value="first">First available</option>
                        <option value="free">First free (no clash)</option>
                        <option value="contains">Contains</option>
                        <option value="specific">Exactly</option>
                    </select>
                </div>
                <div class="form-group theory-slot-value-group" style="display: none;">
                    <label>Slot</label>
                    <input type="text" class="theory-slot-value-input" placeholder="C1">
                </div>
                ` : ''}
                ${needsVenue ? `
                <div class="form-group">
                    <label>Venue</label>
                    <select class="venue-rule-select">
                        <option value="first">Any venue</option>
                        <option value="contains">Contains</option>
                        <option value="specific">Exactly</option>
                    </select>
                </div>
                <div class="form-group venue-value-group" style="display: none;">
                    <label>Room</label>
                    <input type="text" class="venue-value-input" placeholder="SJT404">
                </div>
                ` : ''}
                ${needsLabSlot ? `
                <div class="form-group lab-slot-group-wrapper">
                    <label>Lab slot</label>
                    <select class="lab-slot-rule-select">
                        <option value="first">First available</option>
                        <option value="free">First free (no clash)</option>
                        <option value="contains">Contains</option>
                        <option value="specific">Exactly</option>
                    </select>
                </div>
                <div class="form-group lab-slot-value-group" style="display: none;">
                    <label>Slot</label>
                    <input type="text" class="lab-slot-value-input" placeholder="L31+L32">
                </div>
                ` : ''}
            </div>
        `;

        elements.facultySlotsContainer.appendChild(facultySlotItem);
        renumberFacultySlots();

        const facultySelect = facultySlotItem.querySelector('.faculty-rule-select');
        const facultyInput = facultySlotItem.querySelector('.faculty-value-input');
        const theorySlotSelect = facultySlotItem.querySelector('.theory-slot-rule-select');
        const labSlotSelect = facultySlotItem.querySelector('.lab-slot-rule-select');
        const venueSelect = facultySlotItem.querySelector('.venue-rule-select');

        if (facultySelect && facultyInput) {
            facultySelect.addEventListener('change', (e) => {
                const needsValue = ['contains', 'starts', 'exact'].includes(e.target.value);
                facultyInput.closest('.faculty-value-group').style.display = needsValue ? 'block' : 'none';
            });
        }

        if (theorySlotSelect) {
            const theorySlotInputGroup = facultySlotItem.querySelector('.theory-slot-value-group');
            theorySlotSelect.addEventListener('change', (e) => {
                const needsValue = ['contains', 'specific'].includes(e.target.value);
                theorySlotInputGroup.style.display = needsValue ? 'block' : 'none';
            });
        }

        if (labSlotSelect) {
            const labSlotInputGroup = facultySlotItem.querySelector('.lab-slot-value-group');
            labSlotSelect.addEventListener('change', (e) => {
                const needsValue = ['contains', 'specific'].includes(e.target.value);
                labSlotInputGroup.style.display = needsValue ? 'block' : 'none';
            });
        }

        if (venueSelect) {
            const venueInputGroup = facultySlotItem.querySelector('.venue-value-group');
            venueSelect.addEventListener('change', (e) => {
                venueInputGroup.style.display = e.target.value === 'first' ? 'none' : 'block';
            });
        }

        const removeBtn = facultySlotItem.querySelector('.faculty-slot-remove');
        if (removeBtn) {
            removeBtn.addEventListener('click', () => {
                facultySlotItem.remove();
                renumberFacultySlots();
            });
        }

        if (slot) {
            if (facultySelect) facultySelect.value = slot.facultyRule || 'first';
            if (facultyInput) facultyInput.value = slot.facultyValue || '';

            if (theorySlotSelect) theorySlotSelect.value = slot.theorySlotRule || slot.slotRule || 'first';
            const theorySlotInput = facultySlotItem.querySelector('.theory-slot-value-input');
            if (theorySlotInput) theorySlotInput.value = slot.theorySlotValue || slot.slotValue || '';

            if (labSlotSelect) labSlotSelect.value = slot.labSlotRule || slot.slotRule || 'first';
            const labSlotInput = facultySlotItem.querySelector('.lab-slot-value-input');
            if (labSlotInput) labSlotInput.value = slot.labSlotValue || slot.slotValue || '';

            if (venueSelect) venueSelect.value = slot.venueRule || 'first';
            const venueInput = facultySlotItem.querySelector('.venue-value-input');
            if (venueInput) venueInput.value = slot.venueValue || '';

            if (facultySelect) facultySelect.dispatchEvent(new Event('change'));
            if (theorySlotSelect) theorySlotSelect.dispatchEvent(new Event('change'));
            if (labSlotSelect) labSlotSelect.dispatchEvent(new Event('change'));
            if (venueSelect) venueSelect.dispatchEvent(new Event('change'));
        }
    }

    function closeModal() {
        elements.modal.classList.remove('show');
    }

    async function savePriority() {
        const courseCategory = elements.courseCategoryInput.value.trim();
        const courseCode = elements.courseCodeInput.value.trim().toUpperCase();
        const courseType = elements.courseTypeSelect.value;

        if (!courseCategory || !courseCode || !courseType) {
            await showAlert('Missing Information', 'Please fill in all required fields');
            return;
        }

        const facultySlots = [];
        const slotItems = elements.facultySlotsContainer.querySelectorAll('.faculty-slot-item');

        if (slotItems.length === 0) {
            await showAlert('Missing Preferences', 'Please add at least one faculty preference');
            return;
        }

        let isValid = true;
        for (const slotItem of slotItems) {
            const slot = readFacultySlot(slotItem);

            if (['contains', 'starts', 'exact'].includes(slot.facultyRule) && !slot.facultyValue) {
                await showAlert('Missing Value', `Please enter a faculty name for preference ${slotItem.dataset.index}`);
                isValid = false;
                break; // Stop loop on first error
            }

            facultySlots.push(slot);
        }

        if (!isValid) return;

        const priority = {
            courseCategory,
            courseCode,
            courseType,
            facultySlots
        };

        if (state.editingIndex !== undefined) {
            state.priorities[state.editingIndex] = priority;
        } else {
            state.priorities.push(priority);
        }

        await saveState();
        renderPriorities();
        closeModal();
    }

    // Auto start: while armed, START is pressed once VTOP's course category page (registration "home") is on
    // screen, then it disarms. Armed state survives reloads, so it can wait across refreshes until registration opens
    const onCategoryPage = () => !!document.querySelector('input[name="registrationOption"]'); // automator.js SELECTORS.categoryRadio
    const autoStartWatcher = new MutationObserver(checkAutoStart); // VTOP renders each page into the DOM

    function setAutoStart(on) {
        state.autoStart = on;
        chrome.storage.local.set({ autoStart: on });
        elements.autoStartToggle.checked = on;
        elements.autoStartDesc.textContent = AUTO_START_TEXT[on ? 'on' : 'off'];
        root.querySelector('.overlay-wrapper')?.classList.toggle('auto-armed', on);
        setEdgeGlow(on);

        autoStartWatcher.disconnect();
        if (!on) { // START pressed (it disarms) or auto start turned off
            chrome.storage.local.remove('reloginPending');
            state.resumePriority = null;
        }
        if (on) {
            autoStartWatcher.observe(document.body, { childList: true, subtree: true });
            checkAutoStart();
            walkToCategoryPage();
        }
    }

    // While auto start is armed: a soft blue edge around the browser window with a band of small dots, its inner edge
    // waving, that drift and twinkle. On the page itself (its own shadow root, so VTOP's styles can't touch it; clicks go
    // through). Still when the system asks for reduced motion
    // The dot band's depth: an 18px strip along every edge plus soft, shallow bumps (32px deep, every 200px) that
    // travel clockwise round the window, so the band's inner edge waves gently
    const EDGE_WAVE_MASK = [
        'radial-gradient(50% 100% at 50% 0, #000 25%, transparent) 0 0 / 200px 32px repeat-x',
        'radial-gradient(50% 100% at 50% 100%, #000 25%, transparent) 0 100% / 200px 32px repeat-x',
        'radial-gradient(100% 50% at 0 50%, #000 25%, transparent) 0 0 / 32px 200px repeat-y',
        'radial-gradient(100% 50% at 100% 50%, #000 25%, transparent) 100% 0 / 32px 200px repeat-y',
        'linear-gradient(to right, #000, transparent 18px, transparent calc(100% - 18px), #000)',
        'linear-gradient(to bottom, #000, transparent 18px, transparent calc(100% - 18px), #000)'
    ].join(', ');
    const EDGE_WAVE_END = '200px 0, -200px 100%, 0 -200px, 100% 200px, 0 0, 0 0';
    const EDGE_GLOW_CSS = `
        :host { all: initial; }
        .edge {
            position: fixed; inset: 0;
            box-shadow: inset 0 0 0 1px rgba(59, 130, 246, 0.45), inset 0 0 18px 2px rgba(59, 130, 246, 0.28);
            animation: breathe 3.2s ease-in-out infinite;
        }
        .dots {
            position: fixed; inset: 0;
            background-image: radial-gradient(circle, rgba(59, 130, 246, 0.85) 0 1.1px, transparent 1.5px);
            background-size: 4px 4px;
            -webkit-mask: ${EDGE_WAVE_MASK};
            mask: ${EDGE_WAVE_MASK};
            animation: drift 2.4s linear infinite, twinkle 2.8s ease-in-out infinite, wave 7s linear infinite;
        }
        @keyframes breathe { 0%, 100% { opacity: 0.55; } 50% { opacity: 1; } }
        @keyframes drift { to { background-position: 4px 4px; } }
        @keyframes twinkle { 0%, 100% { opacity: 0.45; } 50% { opacity: 0.9; } }
        @keyframes wave { to { -webkit-mask-position: ${EDGE_WAVE_END}; mask-position: ${EDGE_WAVE_END}; } }
        @media (prefers-reduced-motion: reduce) { .edge, .dots { animation: none; } }`;

    function setEdgeGlow(on) {
        document.getElementById('ffcs-edge-glow')?.remove();
        if (!on) return;
        const host = document.createElement('div');
        host.id = 'ffcs-edge-glow';
        // Above VTOP (its loader and dialogs too), below the overlay (z-index 999999)
        host.style.cssText = 'position: fixed; inset: 0; pointer-events: none; z-index: 999998;';
        host.attachShadow({ mode: 'closed' }).innerHTML =
            `<style>${EDGE_GLOW_CSS}</style><div class="edge"></div><div class="dots"></div>`;
        document.body.appendChild(host);
    }

    function checkAutoStart() {
        if (!state.autoStart || state.isRunning || !onCategoryPage()) return;
        logActivity('Course category page found, auto starting', 'success');
        // Signed in again after an attendance reset dropped a course: that course, not the priority list
        startAutomation(state.resumePriority && { priority: state.resumePriority }); // disarms
    }

    // Automation Control. reset: Attendance Reset's { priority, course } (a Seat Sniper run of that one course)
    async function startAutomation(reset = null) {
        if (state.isRunning) return;
        // reset without course: a course already dropped, taken back after signing in again (no drop this time)
        const resetCode = reset && (reset.course?.courseCode || reset.priority.courseCode);
        if (state.autoStart) setAutoStart(false); // auto start is one-shot, and a manual START replaces it

        // Validate priorities
        if (state.priorities.length === 0 && !reset) {
            logActivity('No priorities configured', 'error'); // Changed showActivity to logActivity
            return;
        }

        state.isRunning = true;
        state.isPaused = false;
        state.activeMode = reset ? 'add' : state.mode;
        const mode = state.activeMode;
        const priorities = reset ? [reset.priority] : state.priorities;
        state.runReset = reset ? { priority: reset.priority, dropped: !reset.course } : null;
        state.outcomes = {}; // results (and red highlights) are per run
        // Slots Taken stays as it is: the run's own read of View / Modify replaces it once it has the new list
        state.runStartedAt = Date.now();
        elements.runTime.textContent = '';
        renderPriorities();
        updateUI();

        const count = `${priorities.length} course${priorities.length === 1 ? '' : 's'}`;
        // Settings that slow or shape the run go in the start line, so a slower run explains itself
        const settings = [
            !reset && mode === 'add' && state.sniperOrder === 'loop' && 'looping all',
            state.clickDelayMs && `${state.clickDelayMs} ms between clicks`,
            state.registrationDelayMs && `${state.registrationDelayMs} ms after Register`,
            mode === 'add' && state.sniperWaitMs && `${state.sniperWaitMs} ms between checks`,
            mode === 'add' && state.sniperPerMinute && `at most ${state.sniperPerMinute} checks a minute`,
            state.skipClashes && 'skipping clashes'
        ].filter(Boolean);
        logActivity(reset ? `${reset.course ? 'Attendance reset started for' : 'Signed in again: taking back the dropped'} ${resetCode}${settings.length ? ` (${settings.join(', ')})` : ''}`
            : `${mode === 'add' ? 'Seat Sniper' : 'FFCS Mode'} started (${[count, ...settings].join(', ')})`, 'success');

        // Discord: the courses at the start; Seat Sniper also reports every minute what it checked and how it went
        state.runBegan = Date.now();
        state.runStats = { courses: {}, totalChecks: 0 };
        state.stopEvent = null;
        const startEmbed = reset ? {
            title: `Attendance reset: ${resetCode}`,
            description: reset.course ? 'Dropping it (once you enter the emailed code), then Seat Sniper takes the same class back.'
                : 'Signed in again after VTOP signed you out. Seat Sniper is taking the same class back.',
            color: COLORS.info
        } : {
            title: `${mode === 'add' ? 'Seat Sniper' : 'FFCS Mode'} started (${count})`,
            description: [courseList(), settings.length && `Settings: ${settings.join(', ')}`].filter(Boolean).join('\n'),
            color: COLORS.info
        };
        if (mode === 'add') {
            discordService.startHeartbeat(() => state.isRunning, startEmbed, minuteReport);
        } else {
            discordService.send(startEmbed);
        }
        trackRun();

        // Send message to content script via background relay
        const action = mode === 'add' ? 'startAddMode' : 'start';
        chrome.runtime.sendMessage({
            type: 'RELAY_TO_CONTENT',
            payload: {
                action: action,
                config: {
                    priorities,
                    resetCourse: reset?.course,
                    mode,
                    stopOnFailure: state.stopOnFailure,
                    clickDelayMs: state.clickDelayMs,
                    registrationDelayMs: state.registrationDelayMs,
                    sniperWaitMs: state.sniperWaitMs,
                    sniperPerMinute: state.sniperPerMinute,
                    sniperOrder: state.sniperOrder,
                    skipClashes: state.skipClashes
                }
            }
        });
    }

    function stopAutomation() {
        state.isRunning = false;
        state.isPaused = false;
        updateUI();
        showRunTime('Stopped after');

        logActivity('Stopped', 'info');

        // Stop Discord Heartbeat
        discordService.stopHeartbeat();

        const action = state.activeMode === 'add' ? 'stopAddMode' : 'stop';
        chrome.runtime.sendMessage({
            type: 'RELAY_TO_CONTENT',
            payload: { action: action }
        });
    }

    // Wall-clock time since START (pauses included), e.g. "Done in 1.29 s"; once per run
    function showRunTime(label) {
        if (!state.runStartedAt) return;
        const seconds = (Date.now() - state.runStartedAt) / 1000;
        state.runStartedAt = null;
        elements.runTime.textContent = `${label} ${seconds < 60
            ? `${seconds.toFixed(2)} s`
            : `${Math.floor(seconds / 60)} min ${Math.floor(seconds % 60)} s`}`;
    }

    function pauseAutomation() {
        state.isPaused = !state.isPaused;
        saveState();
        updateUI();

        const isAddMode = state.activeMode === 'add';
        chrome.runtime.sendMessage({
            type: 'RELAY_TO_CONTENT',
            payload: {
                action: state.isPaused
                    ? (isAddMode ? 'pauseAddMode' : 'pause')
                    : (isAddMode ? 'resumeAddMode' : 'resume')
            }
        });

        logActivity(state.isPaused ? 'Paused' : 'Resumed', 'info');
    }

    // UI Updates
    function updateUI() {
        elements.startBtn.disabled = state.isRunning;
        elements.pauseBtn.disabled = !state.isRunning;
        elements.pauseBtn.textContent = state.isPaused ? 'RESUME' : 'PAUSE';
        elements.stopBtn.disabled = !state.isRunning;
        // Mode and run settings are fixed for the duration of a run (sent with START)
        for (const control of [elements.modeToggle, elements.stopOnFailureToggle, elements.sniperOrderSelect, elements.skipClashesToggle, elements.refreshTakenBtn,
            elements.refreshResetBtn, ...elements.resetList.querySelectorAll('button'), elements.clickDelayInput, elements.registrationDelayInput, elements.sniperWaitInput, elements.sniperPerMinuteInput, elements.autoStartToggle]) {
            control.disabled = state.isRunning;
        }
    }

    // Activity Logging: the overlay's own lines go to Live Activity and the debug log
    function logActivity(message, type = 'info') {
        recordDebug({ type, message });
        showActivity(message, type);
    }

    function showActivity(message, type = 'info') {
        const timestamp = new Date().toLocaleTimeString();
        const logEntry = document.createElement('div');
        logEntry.className = `log-entry ${type}`;
        // Messages carry VTOP page text, so insert them as text, never as HTML
        logEntry.innerHTML = '<span class="log-time"></span><span class="log-message"></span>';
        logEntry.querySelector('.log-time').textContent = timestamp;
        logEntry.querySelector('.log-message').textContent = message;

        if (elements.activityLog) {
            // Show the section if it's hidden
            if (elements.activitySection.style.display === 'none') {
                elements.activitySection.style.display = 'block';
            }

            elements.activityLog.insertBefore(logEntry, elements.activityLog.firstChild);

            // Keep log size manageable (more room when every step is shown)
            while (elements.activityLog.children.length > (state.debugSteps ? 300 : 50)) {
                elements.activityLog.removeChild(elements.activityLog.lastChild);
            }
        }
    }

    // ---- Discord ----
    const discordReady = () => state.discordEnabled && !!state.discordWebhook;
    const modeName = mode => (mode === 'add' ? 'Seat Sniper' : 'FFCS run');

    // "1. CSE3002 (LO), Programme Core", one line per priority
    const courseList = () => state.priorities
        .map((priority, index) => `${index + 1}. ${priority.courseCode} (${priority.courseType}), ${priority.courseCategory}`)
        .join('\n');

    const elapsed = () => {
        const seconds = Math.round((Date.now() - (state.runBegan || Date.now())) / 1000);
        return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
    };

    // Registered and not registered so far, from the results on the priority cards
    function resultsSummary() {
        const outcomes = Object.values(state.outcomes);
        const registered = outcomes.filter(outcome => outcome.status === 'registered').map(outcome => outcome.courseCode);
        const failed = outcomes.filter(outcome => outcome.status === 'failed')
            .map(outcome => `${outcome.courseCode} (${outcome.reason || 'no reason given'})`);
        return [
            `Registered: ${registered.length ? registered.join(', ') : 'none yet'}`,
            failed.length && `Not registered: ${failed.join('; ')}`
        ].filter(Boolean).join('\n');
    }

    // Where things stand, for screenshots and the debug log
    const statusLine = () => (state.isRunning
        ? `${modeName(state.activeMode)} running for ${elapsed()}. ${resultsSummary().split('\n')[0]}.`
        : 'No run going.');

    // Seat Sniper, every minute: each course checked in that minute and how its last check went
    function minuteReport() {
        const stats = state.runStats;
        if (!stats) return null;
        const courses = Object.entries(stats.courses);
        const lines = courses.filter(([, course]) => course.minute)
            .map(([code, course]) => `- ${code}: ${course.minute} check${course.minute === 1 ? '' : 's'}, last: ${course.last || '-'}`);
        courses.forEach(([, course]) => { course.minute = 0; });
        return {
            title: 'Seat Sniper running',
            description: [
                lines.length ? lines.join('\n') : 'No checks in the last minute (paused, or VTOP is not answering).',
                resultsSummary(),
                `${stats.totalChecks} checks in ${elapsed()}`
            ].join('\n'),
            color: lines.length ? COLORS.quiet : COLORS.warn
        };
    }

    const sendDebugLog = () => discordService.send(
        { title: 'FFCS Ninja debug log', description: `${debugLines.length} steps. ${statusLine()}`, color: COLORS.quiet },
        { file: { name: debugFileName(), text: debugReport() } }
    );

    // A screenshot of this tab (background.js), or null: quiet for the tab in front after Allow screenshots in Settings
    // (or the toolbar icon or the keyboard shortcut on this page), otherwise through DevTools
    let screenshotNote = '';
    async function captureScreenshot() {
        const reply = await chrome.runtime.sendMessage({ type: 'CAPTURE_TAB' }).catch(error => ({ error: error.message }));
        // No answer at all: Chrome still runs the old background.js (files reload from disk, it does not)
        screenshotNote = reply?.dataUrl ? '' : (reply?.error || 'reload FFCS NINJA at chrome://extensions, then this page');
        return reply?.dataUrl || null;
    }
    // For a message: a promise of a screenshot when the setting is on (the queue waits for it, in order)
    const screenshotFor = () => (state.discordScreenshots && discordReady() ? captureScreenshot() : null);

    async function sendScreenshotNow(source) {
        const show = text => { elements.sendScreenshotResult.textContent = text; };
        if (!discordReady()) {
            show('Turn on Discord notifications with a webhook first.');
            logActivity('Screenshot not sent: Discord notifications are off', 'warning');
            return;
        }
        const image = await captureScreenshot();
        if (!image) {
            show(`No screenshot: ${screenshotNote}.`);
            logActivity(`Screenshot not sent: ${screenshotNote}`, 'warning');
            if (/Discord/.test(source)) discordService.send({ title: 'No screenshot', description: screenshotNote, color: COLORS.warn });
            return;
        }
        discordService.send({ title: 'VTOP screenshot', description: `Asked for with ${source}. ${statusLine()}`, color: COLORS.info }, { image });
        show('Screenshot sent to Discord.');
        logActivity('Screenshot sent to Discord', 'success');
    }

    // Discord gets only the events automator.js flags on its log entries, not every log line
    function notifyDiscord(event) {
        const stats = state.runStats;
        switch (event.kind) {
            case 'check': {
                if (!stats) break;
                const course = stats.courses[event.courseCode] ||= { checks: 0, minute: 0, last: '' };
                course.checks++;
                course.minute++;
                course.last = event.result || '';
                stats.totalChecks++;
                break;
            }
            case 'seatFound':
                discordService.send({
                    title: `Seat open: ${event.courseCode}`,
                    description: `${[event.priority && `Priority ${event.priority}`, event.slot && `slot ${event.slot}`, event.faculty, event.venue,
                        Number.isFinite(event.seats) && `${event.seats} seats`].filter(Boolean).join(', ')}. Registering now.`,
                    color: COLORS.good
                });
                break;
            case 'registered':
                discordService.send({
                    title: `Registered: ${event.courseCode}`,
                    description: [[event.slot && `Slot ${event.slot}`, event.faculty].filter(Boolean).join(' with '),
                        event.message && `VTOP: ${event.message}`].filter(Boolean).join('\n'),
                    color: COLORS.good
                }, { image: screenshotFor() });
                break;
            case 'error':
                discordService.send({
                    title: event.title || 'Error',
                    description: [event.message, event.priority && `Priority ${event.priority}`, event.page && `VTOP showed: ${event.page}`]
                        .filter(Boolean).join('\n'),
                    color: COLORS.warn
                }, { image: screenshotFor() });
                break;
            case 'trouble':
                discordService.send({
                    title: 'Seat Sniper is having trouble',
                    description: `${event.failedChecks} checks in a row failed, the last on ${event.courseCode}: ${event.error}\n` +
                        `VTOP showed: ${event.page}\nStill trying.`,
                    color: COLORS.warn
                }, { image: screenshotFor() });
                break;
            case 'dropped':
                // From now the course is not yours: noted at once, so a sign-out right after still takes it back,
                // from the category it was found under
                if (state.runReset) {
                    state.runReset.dropped = true;
                    if (event.category) state.runReset.priority = { ...state.runReset.priority, courseCategory: event.category };
                    noteRun();
                }
                discordService.send({ title: `Dropped: ${event.courseCode}`, description: 'Attendance reset: Seat Sniper is taking the same class back now.', color: COLORS.warn });
                break;
            case 'recovered':
                discordService.send({ title: 'Seat Sniper is checking normally again', description: `After ${event.failedChecks} failed checks.`, color: COLORS.good });
                break;
            case 'stopped':
                state.stopEvent = event; // goes out with the run's summary when the engine reports the stop
                break;
        }
    }

    // The run ended (reason from automator.js): one Discord message with why, what registered and what didn't
    function finishRun(reason) {
        if (!state.runStats) return;
        untrackRun();
        const name = modeName(state.activeMode);
        const event = state.stopEvent;
        const finished = reason === 'finished';
        const byYou = reason === 'stopped by you';
        discordService.send({
            title: event?.title || (finished ? `${name} finished` : byYou ? `${name} stopped by you` : `${name} stopped: ${reason}`),
            description: [event?.message, resultsSummary(), state.runStats.totalChecks && `${state.runStats.totalChecks} checks`,
                `Run time: ${elapsed()}`].filter(Boolean).join('\n'),
            color: finished ? COLORS.good : byYou ? COLORS.info : COLORS.bad
        }, { image: screenshotFor() });
        state.runStats = null;
        state.stopEvent = null;
    }

    // While a run goes, this browser keeps a note of it (chrome.storage.local activeRun, refreshed every 10 s). If the
    // page reloads or VTOP signs out mid-run, the run is gone without a word: the next VTOP page finds the note gone
    // stale and says so (checkInterruptedRun)
    let runBeat = null;
    const noteRun = () => chrome.storage.local.set({
        activeRun: { mode: state.activeMode, startedAt: state.runBegan, lastBeat: Date.now(), summary: resultsSummary(), reset: state.runReset }
    });
    function trackRun() {
        noteRun();
        clearInterval(runBeat);
        runBeat = setInterval(() => (!chrome.runtime?.id ? clearInterval(runBeat) : state.isRunning ? noteRun() : untrackRun()), 10000);
    }

    function untrackRun() {
        clearInterval(runBeat);
        runBeat = null;
        chrome.storage.local.remove('activeRun');
    }

    // Checked 35 s after a VTOP page opens, so a run still going in another tab (fresh note) isn't mistaken for one
    async function checkInterruptedRun() {
        const { activeRun } = await chrome.storage.local.get(['activeRun']);
        if (!activeRun || state.isRunning) return;
        setTimeout(async () => {
            if (!chrome.runtime?.id) return; // FFCS NINJA reloaded meanwhile
            const { activeRun: run } = await chrome.storage.local.get(['activeRun']);
            if (!run || state.isRunning || Date.now() - run.lastBeat < 30000) return;
            chrome.storage.local.remove('activeRun');
            const when = new Date(run.lastBeat).toLocaleTimeString();
            logActivity(`The ${modeName(run.mode)} stopped around ${when} without finishing: the VTOP page reloaded or changed (for example VTOP signed you out). Press START to run again.`, 'error');
            discordService.send({
                title: `${modeName(run.mode)} interrupted`,
                description: [`Last seen running at ${when}. Then the VTOP page reloaded or changed (for example VTOP signed you out), which ends a run.`,
                    run.summary, `This page now: ${location.pathname}`].filter(Boolean).join('\n'),
                color: COLORS.bad
            }, { image: screenshotFor() });
        }, 35000);
    }

    // ---- Getting to the course category page: while auto start is armed, the overlay walks VTOP's pages one by one,
    // told apart by what is on them (their URLs vary): sign-in (Chrome's saved username and password, the CAPTCHA) →
    // instructions (Start Registration, shown after a 3 s countdown) → Progress Info (a second CAPTCHA, Proceed) → the
    // course categories, where auto start presses START. Sign in is pressed through Chrome's debugger (background.js
    // TRUSTED_CLICK): Chrome shows its autofilled username and password but keeps them from scripts until a real click,
    // and a debugger click counts as one. reloginPending in chrome.storage.local carries { mode, why, tries, signedIn }
    // across the page loads of signing in
    const RELOGIN_TRIES = 3;
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    const until = async (test, ms) => { for (const end = Date.now() + ms; !test(); await pause(250)) if (Date.now() > end) return false; return true; };
    const captchaIn = form => form?.querySelector('input[name*="captcha" i], input[id*="captcha" i]');
    // VTOP's sign-in form: a password box and a CAPTCHA box in one form (vtopreg: #username, #password, #captchaString)
    const loginForm = () => {
        const form = document.querySelector('input[type="password"]')?.form;
        return captchaIn(form) ? form : null;
    };
    // A signed-out page: VTOP's "Your session has expired!" (vtopreg: <a href="/content/">Sign In</a>, no form), or
    // any page whose way on is a Sign In button rather than the sign-in form itself
    const signInLink = () => (document.querySelector('input[type="password"]') ? null
        : [...document.querySelectorAll('a[href], button')].find(el => /^sign\s*in$/i.test(el.textContent.trim())));
    function openSignIn() {
        const link = signInLink();
        // The link (or, after a sign-out the engine saw, a plain GET of /content/: VTOP's pages are form posts)
        const to = link?.href || (location.pathname.startsWith('/content/') ? '/content/' : location.href);
        if (link && new URL(to).pathname === location.pathname) return; // it leads back here: don't loop
        location.assign(to);
    }

    // reset: the run was an Attendance Reset ({ priority, dropped }). Dropped: signing in again takes that course back.
    // Not dropped yet: the course is still yours, and starting the priority list instead would surprise you
    async function startRelogin(mode, why, reset = null) {
        if (reset && !reset.dropped) {
            const code = reset.priority.courseCode;
            logActivity(`VTOP signed you out before ${code} was dropped: it is still yours. Sign in and press RESET again.`, 'warning');
            discordService.send({ title: `Attendance reset: ${code} not dropped`, color: COLORS.warn,
                description: `VTOP signed you out before ${code} was dropped. It is still yours: sign in and press RESET again.` });
            return;
        }
        await chrome.storage.local.set({ reloginPending: { mode, why, tries: 0, resetPriority: reset?.priority } });
        state.resumePriority = reset?.priority || null;
        logActivity(`${why}. Signing in again with Chrome's saved password.`, 'warning');
        discordService.send({ title: 'Signing in again', color: COLORS.warn,
            description: `${why}. FFCS Ninja signs in by itself (up to ${RELOGIN_TRIES} tries) and starts the run again.` });
        setAutoStart(true); // on the sign-in page this signs in; the run starts again on the course category page
        if (loginForm()) return;
        await discordService.idle(15000); // queued messages would be lost with the page
        openSignIn();
    }

    // On every VTOP page load
    async function checkRelogin() {
        const { reloginPending: pending, activeRun } = await chrome.storage.local.get(['reloginPending', 'activeRun']);
        const midRun = state.signInAgain && !state.autoStart && activeRun && Date.now() - activeRun.lastBeat < 10 * 60000;
        if (loginForm()) {
            // The page turned into the sign-in page mid-run, without the engine seeing a sign-out first
            if (midRun) {
                chrome.storage.local.remove('activeRun'); // reported here, not as "interrupted"
                startRelogin(activeRun.mode, 'VTOP showed its sign-in page in the middle of the run', activeRun.reset);
            }
            return;
        }
        if (state.signInAgain && signInLink()) {
            if (midRun) {
                chrome.storage.local.remove('activeRun');
                return startRelogin(activeRun.mode, 'VTOP said your session expired in the middle of the run', activeRun.reset);
            }
            logActivity('VTOP signed you out: opening its sign-in page', 'warning');
            return openSignIn(); // with auto start armed, it signs in there
        }
        if (pending?.tries && !pending.signedIn) {
            await chrome.storage.local.set({ reloginPending: { ...pending, signedIn: true } });
            logActivity('Signed in again. The run starts once the course category page is on screen.', 'success');
            discordService.send({ title: 'Signed in again', color: COLORS.good,
                description: `Now on ${location.pathname}. The run starts once the course category page is on screen.` }, { image: screenshotFor() });
        }
    }

    // VTOP's dialog on screen, if any (SweetAlert v1 on vtopreg; automator.js SELECTORS.alertBox)
    const visibleDialog = () => [...document.querySelectorAll('.sweet-alert, .swal2-popup, .swal-modal')].find(box => box.getClientRects().length);
    // Progress Info's CAPTCHA box. Looked up each time: VTOP's refresh button swaps in a new one
    const progressCaptcha = () => document.querySelector('#captchaStringProgInfo');

    // Once per page load while armed (arming counts as one): press this page's button towards the course categories
    let walking = false;
    async function walkToCategoryPage() {
        if (walking || state.isRunning || onCategoryPage()) return;
        // A wrong CAPTCHA on Progress Info: VTOP sends the page again with a new CAPTCHA (content.js reads it) and an
        // "Invalid Captcha" dialog. Pressing Proceed again needs no auto start
        const retry = !!progressCaptcha() && /captcha/i.test(visibleDialog()?.innerText || '');
        if (!state.autoStart && !retry) return;
        const wanted = () => state.autoStart || retry;
        walking = true;
        try {
            const login = loginForm();
            if (login) return await signIn(login);
            const start = document.querySelector('form#checkRegistration [type="submit"]');
            if (start) {
                if (!await until(() => start.offsetParent !== null || !state.autoStart, 15000) || !state.autoStart) return;
                logActivity('Pressing Start Registration', 'info');
                return start.click();
            }
            if (progressCaptcha()) {
                if (retry) {
                    logActivity('VTOP said "Invalid Captcha": pressing Proceed again with the new CAPTCHA', 'warning');
                    visibleDialog()?.querySelector('button.confirm, .swal2-confirm, .swal-button')?.click(); // OK
                }
                // content.js reads this CAPTCHA too; if it can't, a new image (it reads that one by itself)
                while (!await until(() => progressCaptcha()?.value.trim().length >= 6 || !wanted(), 20000)) {
                    logActivity('The CAPTCHA was not read in time, asking VTOP for a new one', 'warning');
                    document.querySelector('#refreshCaptchaProcess')?.click();
                }
                if (!wanted()) return;
                logActivity('Pressing Proceed on Progress Info', 'info');
                progressCaptcha().form.querySelector('[type="submit"]').click(); // validateProgressCaptcha, then the form posts
            }
        } finally {
            walking = false;
        }
    }

    async function signIn(form) {
        const stored = (await chrome.storage.local.get(['reloginPending'])).reloginPending;
        const pending = stored || { mode: state.mode, why: 'Auto start is armed and VTOP is on its sign-in page', tries: 0 };
        const giveUp = reason => {
            setAutoStart(false); // and forgets reloginPending
            logActivity(`Could not sign in: ${reason}. Sign in yourself, then press START.`, 'error');
            discordService.send({ title: 'Could not sign in again', description: `${reason}. Sign in yourself, then press START.`,
                color: COLORS.bad }, { image: screenshotFor() });
        };
        // What VTOP said to the last try. Anything but a CAPTCHA complaint (a wrong password): stop, so the account
        // isn't locked by retries. The overlay's own text is in a shadow root, outside innerText
        const said = pending.tries ? document.body.innerText.match(/[^\n]*\b(invalid|incorrect|wrong|locked|blocked|not match)[^\n]*/i)?.[0].trim() : '';
        if (said && !/captcha/i.test(said)) return giveUp(`VTOP said "${said.slice(0, 150)}"`);
        if (pending.tries >= RELOGIN_TRIES) return giveUp(`${RELOGIN_TRIES} tries did not get in${said ? ` (VTOP said "${said.slice(0, 150)}")` : ''}`);

        // content.js reads the CAPTCHA into its box; if it can't within 20 s, a new page brings a new CAPTCHA.
        // By then Chrome has filled in the saved username and password too
        const captcha = captchaIn(form);
        if (!await until(() => captcha.value.trim().length >= 6 || !state.autoStart, 20000)) {
            logActivity('The CAPTCHA was not read in time, loading a new one', 'warning');
            return location.assign(location.href);
        }
        if (!state.autoStart) return;
        const password = form.querySelector('input[type="password"]');
        if (!password.value && !password.matches(':autofill')) {
            return giveUp('Chrome has no saved VTOP password to fill in (sign in once yourself and let Chrome save it)');
        }
        const button = form.querySelector('[type="submit"]'); // vtopreg: runs VTOP's validateLogin(), then posts the form
        button.scrollIntoView({ block: 'center' });
        const box = button.getBoundingClientRect();
        const x = box.left + box.width / 2;
        const y = box.top + box.height / 2;
        if (!button.contains(document.elementFromPoint(x, y))) return giveUp('something covers the Sign in button (move the overlay)');
        await chrome.storage.local.set({ reloginPending: { ...pending, tries: pending.tries + 1 } });
        logActivity(`Signing in (try ${pending.tries + 1} of ${RELOGIN_TRIES})`, 'info');
        const reply = await chrome.runtime.sendMessage({ type: 'TRUSTED_CLICK', x, y }).catch(error => ({ error: error.message }));
        if (!reply || reply.error) return giveUp(`Chrome did not let FFCS Ninja press Sign in (${reply?.error || 'reload FFCS NINJA at chrome://extensions'})`);
        // Signing in leaves this page. Still here: VTOP turned the form down in a dialog (e.g. "Enter Password")
        if (await until(() => !document.contains(form), 15000)) return;
        const dialog = visibleDialog()?.innerText.trim().replace(/\s+/g, ' ');
        giveUp(`pressing Sign in did not leave the sign-in page${dialog ? ` (VTOP said "${dialog.slice(0, 150)}")` : ''}`);
    }

    // ---- Debug log: every engine step (debug lines too) and the overlay's own lines; the last DEBUG_LIMIT are kept
    // in chrome.storage.local across page reloads. Settings > Debug copies, downloads or sends it ----
    const DEBUG_LIMIT = 1500;
    let debugLines = [];
    let debugSaveTimer = null;

    function recordDebug(entry) {
        const now = new Date();
        const time = `${now.toLocaleTimeString([], { hour12: false })}.${String(now.getMilliseconds()).padStart(3, '0')}`;
        const where = entry.priorityIndex ? ` [P${entry.priorityIndex}/${entry.totalPriorities} ${entry.state || ''}]` : '';
        let details = '';
        if (entry.details) {
            try {
                details = ` | ${JSON.stringify(entry.details).slice(0, 400)}`;
            } catch {
                details = '';
            }
        }
        debugLines.push(`${time} ${String(entry.type || 'info').padEnd(7)}${where} ${entry.message}${details}`);
        if (debugLines.length > DEBUG_LIMIT) debugLines.splice(0, debugLines.length - DEBUG_LIMIT);
        clearTimeout(debugSaveTimer);
        // Not after FFCS NINJA was reloaded at chrome://extensions: this old page's chrome.* calls would throw
        // "Extension context invalidated" (the reload warning itself is logged here)
        debugSaveTimer = setTimeout(() => chrome.runtime?.id && chrome.storage.local.set({ debugLog: debugLines }), 1500);
    }

    function debugReport() {
        return [
            `FFCS Ninja debug log, ${new Date().toString()}`,
            `Version ${chrome.runtime.getManifest?.().version || '?'}, page ${location.pathname}, ${statusLine()}`,
            `Settings: mode ${state.mode}, stop after unsuccessful ${state.stopOnFailure}, sniper order ${state.sniperOrder}, ` +
                `gap ${state.clickDelayMs} ms, pause ${state.registrationDelayMs} ms, sniper wait ${state.sniperWaitMs} ms, ${state.sniperPerMinute || 'any'} checks/min, skip clashes ${state.skipClashes}`,
            'Priorities:',
            courseList(),
            '',
            ...debugLines
        ].join('\n');
    }

    const debugFileName = () => `ffcs-ninja-debug-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.txt`;

    // Keep priorities and settings in sync when another tab (or Chrome sync) changes them
    chrome.storage.onChanged.addListener(async (changes, area) => {
        if (area !== 'sync') return;
        if (changes.priorities) {
            state.priorities = changes.priorities.newValue || [];
            renderPriorities();
        }
        if (SETTING_KEYS.some(key => key in changes)) {
            applySettings(await chrome.storage.sync.get(SETTING_KEYS));
        }
    });

    // Listen for messages from content script (relayed via background or direct)
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        // Handle 'activityLog' from automator.js
        if (message.action === 'activityLog' && message.log) {
            recordDebug(message.log);
            // Debug lines (state transitions, scans, clicks) only with Settings > "Show every step"
            if (message.log.type !== 'debug' || state.debugSteps) {
                showActivity(message.log.message, message.log.type);
            }
            if (message.log.notify) {
                notifyDiscord(message.log.notify);
            }
            if (message.log.outcome) {
                state.outcomes[outcomeKey(message.log.outcome)] = message.log.outcome;
                renderPriorities();
            }
            if (message.log.taken) {
                // { reset: true }: the engine has just read a fresh list, the slots for it follow
                // { courses: [] } alone: a read that got nothing, which empties Attendance Reset (no stale courses to
                // RESET) but leaves Slots Taken as it was
                const { taken } = message.log;
                if (taken.reset) setTakenSlots([]);
                else if (taken.slot) setTakenSlots([...state.takenSlots, taken]);
                if (taken.courses) setResetCourses(taken.courses);
            }
        }
        // Handle 'automationStopped' from automator.js
        else if (message.action === 'automationStopped') {
            // The engine already logged why it ended ("Finished: ...", "Stopped: ...")
            state.isRunning = false;
            state.isPaused = false;
            updateUI();
            showRunTime('Done in'); // no-op after STOP, which already showed "Stopped after"
            discordService.stopHeartbeat();
            if (message.reason) finishRun(message.reason); // no reason: a START the engine turned down
            if (state.signInAgain && /signed you out/.test(message.reason)) startRelogin(state.activeMode, 'VTOP signed you out', state.runReset);
        }
        // Handle legacy/other formats
        else if (message.type === 'activity') {
            logActivity(message.message, message.level);
        } else if (message.type === 'status') {
            state.isRunning = message.running;
            state.isPaused = message.paused;
            if (message.mode) {
                state.activeMode = message.mode;
            }
            updateUI();
        }
    });
}




// Discord Service is now loaded from discord-service.js
