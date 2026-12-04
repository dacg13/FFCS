# Architecture

This page is for developers. It describes how the extension is put together, which code runs where, and how the parts talk to each other. The user-facing behaviour is in [How it works](how-it-works.md).

## At a glance

FFCS Ninja is a Manifest V3 Chrome extension written in plain JavaScript. There is no build step, no bundler and no npm dependency: Chrome loads the files in the repository as they are.

```mermaid
flowchart LR
    subgraph vtop["VTOP tab"]
        direction TB
        Page["VTOP page<br/>(jQuery, blockUI, SweetAlert)"]
        Requests["scripts/vtop-requests.js<br/>(page world)"]
        subgraph content["Content scripts"]
            Engine["scripts/automator.js<br/>engine"]
            Captcha["scripts/content.js +<br/>captcha/*"]
            Injector["scripts/overlay-injector.js"]
            Overlay["overlay/*<br/>(closed shadow root)"]
            OtpPage["scripts/gmail-otp.js<br/>(VTOP part)"]
        end
    end
    subgraph gmail["Gmail tab"]
        OtpGmail["scripts/gmail-otp.js<br/>(Gmail part)"]
    end
    Background["background.js +<br/>scripts/gmail-otp.js<br/>(service worker)"]
    Discord[(Discord webhook)]
    Feed[(Gmail atom feed)]

    Requests -- "html data attribute" --> Engine
    Engine -- clicks --> Page
    Injector --> Overlay
    Overlay -- "RELAY_TO_CONTENT" --> Background
    Background -- "start / stop / ..." --> Engine
    Engine -- "activityLog, automationStopped" --> Background
    Background -- relayed --> Overlay
    Overlay --> Discord
    OtpPage -- GMAIL_OTP --> Background
    Background -- GMAIL_TAB_OTP --> OtpGmail
    OtpGmail -- GMAIL_OTP_ROWS_CHANGED --> Background
    Background -- GMAIL_OTP_NUDGE --> OtpPage
    Background --> Feed
```

## Files

| Path | Runs in | Purpose |
|---|---|---|
| `manifest.json` | Chrome | Permissions, content scripts, service worker |
| `background.js` | Service worker | Toolbar icon toggles the overlay; relays messages between the overlay and the engine; loads the Gmail lookup |
| `scripts/automator.js` | VTOP content script | The engine: page detection, waiting, FFCS Mode state machine, Seat Sniper loop |
| `scripts/vtop-requests.js` | VTOP page world | Counts failed VTOP requests for the engine; fetches View / Modify in the background for the clash check |
| `scripts/content.js` | VTOP content script | Fills the CAPTCHA box |
| `captcha/solver.js`, `captcha/bitmaps.js` | VTOP content script | CAPTCHA reader: a small neural network (`bitmaps.js` holds the weights) |
| `scripts/overlay-injector.js` | VTOP content script | Creates the overlay host and its closed shadow root, loads `overlay.html` and `overlay.css`, imports `overlay.js` |
| `overlay/overlay.html`, `overlay.css` | Shadow root | Overlay markup and styles |
| `overlay/overlay.js` | Shadow root (ES module) | Priority editor, controls, settings, auto start, Live Activity, results, run timer |
| `overlay/discord-service.js` | Shadow root (ES module) | Discord webhook queue and message texts |
| `scripts/gmail-otp.js` | Service worker, VTOP content script, Gmail content script | Gmail OTP autofill; one file with a part for each context |
| `test/mock-vtop.html` | Ordinary page | Fake VTOP and scenario runner, see [Testing](testing.md) |
| `test/run-mock.js` | Node | Serves the repository and runs `mock-vtop.html` in headless Chrome, printing its results |
| `test/gmail-otp.check.js` | Node | Self-check for the service-worker part of the OTP autofill |
| `test/background.check.js` | Node | Self-check for `background.js`: the Discord User-Agent rule, the Sign in click, Discord commands, screenshots, relays |
| `overlay/allow-screenshots.html`, `.js` | Extension page | Asks Chrome for the optional `<all_urls>` permission (screenshots at any time) |

## Manifest

- **Permissions:** `storage`, `activeTab` (a screenshot after the toolbar icon or the shortcut), `debugger` (one real click on VTOP's Sign in, so Chrome hands its autofilled username and password to the form: attach, `Input.dispatchMouseEvent`, detach; and a screenshot `captureVisibleTab` can't take: attach, `Page.captureScreenshot`, detach), `declarativeNetRequestWithHostAccess` (one session rule gives the service worker's `discord.com/api/` requests a `DiscordBot (...)` User-Agent: Discord answers a bot token sent with a browser's User-Agent with 403, code 40333 "internal network error", and `fetch` cannot change that header).
- **Host permissions:** `*.vit.ac.in` (VTOP), `localhost` and `127.0.0.1` (the mock page), `mail.google.com` (OTP autofill), `discord.com` and `discordapp.com` (reading Discord commands). The service worker uses these to find VIT and Gmail tabs, to read the Gmail feed with your cookies, and to read the webhook's channel with the bot token.
- **Optional host permission:** `<all_urls>`, asked for only by **Allow screenshots**. `chrome.tabs.captureVisibleTab` needs it (or `activeTab`) to capture a tab. It captures only the active tab, and waits while Chrome doesn't draw the window (minimized, display asleep), so `captureTab()` gives it 3 s and otherwise uses the debugger's `Page.captureScreenshot`, which draws the tab for itself (10 s limit).
- **Commands:** `send-screenshot`, Alt+Shift+S by default (Option+Shift+S on Mac).
- **Content scripts** (all at `document_idle`):

  | Matches | Files | World |
  |---|---|---|
  | VIT, localhost, 127.0.0.1 | `captcha/bitmaps.js`, `captcha/solver.js`, `scripts/automator.js`, `scripts/content.js`, `scripts/overlay-injector.js`, `scripts/gmail-otp.js` | Isolated (default) |
  | VIT, localhost, 127.0.0.1 | `scripts/vtop-requests.js` | `MAIN` (the page's own) |
  | `mail.google.com` | `scripts/gmail-otp.js` | Isolated |

- **Web-accessible resources:** the overlay files, so `overlay-injector.js` can fetch and import them on VIT pages.

All isolated-world content scripts in a tab share one scope, which is how `content.js` finds the solver's `window.solveCaptchaFromBase64`.

## The engine (`scripts/automator.js`)

### Page detection

`detectCurrentPage()` looks at the content VTOP last rendered into `#page-wrapper`:

| Page type | Selector |
|---|---|
| `category_selection` | `input[name="registrationOption"]` |
| `course_list` | a row's `button[onclick*="callCourseRegistration"]`, or `#courseListForm` / `[id^="pageDivId"]` (a list where every course is registered has no Proceed buttons) |
| `registration` | `input[name="classnbr1"]`, `input[name="classnbr2"]` or `button[onclick*="registerCourse"]` |
| `unknown` | none of the above |

Other selectors: Home `span.btn[onclick*="viewRegOption"]`, Go Back `button[onclick*="goBack"]`, Regular option `input[name="CourseOption"][value="RGR"]`, loader `.blockUI`, result dialog `.sweet-alert, .swal2-popup, .swal-modal`. They are all in `SELECTORS` at the top of the file.

### Waiting

| Function | What it does |
|---|---|
| `waitUntil(condition, timeout)` | Resolves `true` when `condition()` holds, `false` at the timeout. Checks on every DOM change (a `MutationObserver` on the whole document) and every 10 ms. The observer matters in background tabs, where Chrome slows timers but still delivers DOM changes. Rejects as soon as the run is stopped. |
| `pageReady(type, stale)` | The expected page is showing and an element from the previous view is gone. A loader that is still fading out doesn't count as loading. |
| `clickAndWait(element, done, what)` | Clicks and waits for `done()`. Ends early if VTOP reports a failed request or lands on an unknown page. On a failed or lost request it removes the stuck `.blockUI` and clicks again, up to `LOAD_RETRIES` (3) times, then throws `VTOP is stuck loading`. |
| `waitForOwnLoad()` | After a result dialog's OK on an unknown page, gives VTOP `SETTLE_MS` (100 ms) to start a load of its own and waits for it. On known pages it returns at once. |
| `waitForRegistrationResult(failedBefore)` | Waits for the result dialog, reads its text, presses OK and classifies it: failure words first (`unsuccess`, `fail`, `error`, `already`, `full`, `clash`, `not available`, `invalid`), then success words (`success`, `registered`). No dialog (lost or failed request) gives `unknown`. |

### Failed request detection

VTOP's `$.ajax` calls have no error handler, so a failed request just leaves the loader up. `scripts/vtop-requests.js` runs in the page's own JavaScript world, where VTOP's jQuery lives, and listens to jQuery's global `ajaxError` event. It writes the running count to `<html data-ffcs-ajax-failed="n">`. The engine reads it with `failedLoads()`, compares it with the count before its click, and retries at once when it goes up. Changing the attribute is also a DOM change, so waiting code wakes up immediately.

A request that neither answers nor fails is caught by the backup timeout, `LOAD_TIMEOUT_MS` (30 s).

### Constants

| Constant | Value | Meaning |
|---|---|---|
| `POLL_MS` | 10 ms | Fallback check interval in `waitUntil` |
| `LOAD_TIMEOUT_MS` | 30 s | A page load without an answer or an error is treated as lost |
| `LOAD_RETRIES` | 3 | Extra clicks for one page load |
| `MAX_PRIORITY_RETRIES` | 3 | FFCS Mode restarts of one course from Home |
| `SETTLE_MS` | 100 ms | Time VTOP gets to start a load after OK on an unknown page |
| `MAX_SNIPER_ERRORS` | 10 | Consecutive errors that stop Seat Sniper |
| `SNIPER_ERROR_BACKOFF_MS` | 2 s | Seat Sniper pause after an error |

Two delays come from Settings with START instead (`settingMs()` clamps them to 0 to 60000 ms): `clickDelayMs`, waited by `clickGap()` before every engine click (`clickAfterGap()`, and inside `clickAndWait()`, the category radio, Register and the dialog's OK), and `registrationDelayMs`, waited at the end of `submitRegistration()`. Both wait through `pause()`, which is `waitUntil()` with a condition that never holds, so STOP ends them at once. Seat Sniper's pace comes the same way: `sniperWaitMs` (`settingMs()`) and `sniperPerMinute` (0 to 1000, 0 for no limit). Before each check after the first, `runSniper()`'s loop waits until both the last check's end plus `sniperWaitMs` and its start plus `60000 / sniperPerMinute` have passed (`pause()`, logged as `Next check in N ms`).

### FFCS Mode state machine

`runStateMachine()` loops over these states:

| State | Work | Next |
|---|---|---|
| `idle` | Start of a run | `navigate_category` |
| `navigate_category` | The course's kept Proceed button (`openKeptCourse()`), else reuse the open list of the same category, Go Back to it, or `navigateToCategory()` (Home, tick, Proceed) | `select_faculty` (kept button) or `find_course` |
| `find_course` | `findAndSelectCourse()`: keep the list's Proceed buttons (`keepProceedButtons()`), match code and type with `courseMatches()` (code only for `AUTO`, whose type `detectCourseType()` then reads from the row and the registration page into `priority.detectedType`; `courseTypeOf()` gives the type in use), skip registered rows, click Proceed | `select_faculty`, or `next_priority` if already registered |
| `select_faculty` | `selectFacultyAndSlot()` with the current preference; on no match, the next preference on the same page | `submit_registration` |
| `submit_registration` | `submitRegistration()`; success, rejection (next preference), or unclear result (`retryPriority()`) | `next_priority` or `select_faculty` |
| `next_priority` | Applies "stop after an unsuccessful priority", resets per-course counters | `navigate_category` or `complete` |
| `complete` | Logs `Finished: ...` and stops | |

Errors thrown in a state are caught at the bottom of the loop. A stuck loader or an unknown page restarts the course from Home through `retryPriority()` (up to 3 times); anything else ends the priority as not registered.

### Seat Sniper

`runSniper()` calls `sniperAttempt(priority)` in a loop. One attempt opens the course, tries every preference and registers on a match. It opens the course with its kept Proceed button when there is one; otherwise `stateData.listCategory` (whose course list `navigateToCategory()` opened last) decides: an attempt in that category goes Go Back to it (or reuses it), any other category goes through `navigateToCategory()`. An error clears it.

### Kept Proceed buttons

VTOP's `callCourseRegistration()` posts the course id its button carries (`data-parameter1`), whatever page is showing. `keepProceedButtons()`, called by `findAndSelectCourse()`, copies the Proceed button of every row that `courseMatches()` a priority of the open list's category (`stateData.listCategory`, compared with `normalizeText(priority.courseCategory)`) into `stateData.proceeds` (a `Map` of priority to `{ button, type }`). `openKeptCourse()` clicks the copy, which is never put on the page (so `detectCurrentPage()` never sees it), with `clickAndWait()` until a registration page replaces the one shown, then checks that the page is the course's (`sameCourse()` against VTOP's hidden `courseCodehid`, or the page text where that field is missing). It sets `listCategory` to null, since VTOP's Go Back from that course page may lead to any list. A copy that fails any other way than a stop, a stuck VTOP or a sign-out is deleted, and the caller opens the course from its list. `submitRegistration()` deletes the copy when the result is success or unclear. For an attendance reset, `dropForReset()` makes the copy before the delete: another row's Proceed with `data-parameter1` set to the id on the course's Delete button.

Registered priorities go into `stateData.sniperDone` (a set of indexes); the run ends when it holds every priority. After an attempt, `nextOpenPriority()` picks the next index that isn't done, wrapping around: with `sniperOrder` `one` only once the current priority is done, with `loop` after every attempt. Errors other than a stuck loader count toward `MAX_SNIPER_ERRORS`. Discord's open-seat message is sent once per course and slot (`stateData.notifiedSeats`).

### Slot clashes

`stateData.takenSlots` holds `{ courseCode, slot, parts }`: from `readRegisteredSlots()` (VTOP's View / Modify table, found by its `Course Details` and `Slot` headers; fetched in the background by `fetchRegisteredRows()`, which asks `scripts/vtop-requests.js` in the page world to run VTOP's own `modifySlots()` with its loader muted and its answer returned in `<html data-ffcs-registered>` instead of rendered, and only if that fails by clicking View / Modify) when `needsTakenSlots()`: `skipClashes` is on or a preference has the slot rule `free`, and from `takeSlots()` after every successful Register (the slots `selectFacultyAndSlot()` left in `stateData.lastSelection`). `slotParts()` splits a slot into its parts (`A1+TA1` into A1 and TA1); Each entry also keeps `clashParts`, the parts of VTOP's hidden clash data (`clashSlots1` / `clashSlots2`, read per row by `extractRegistrationOptions()`) for rows the run registered. `TIMETABLE_CLASHES` is built at load from `THEORY_GRID`, `THEORY_TIMES` and `LAB_TIMES`: a theory part and a lab part clash when their times overlap on the same day (checked against the FFCS planner's clash table). `partsClash()` is true for the same part or such a pair. `findClash()` finds a clashing part, ignoring the course's own entries: own parts against taken parts and taken clash parts, clash parts against taken parts, never clash parts against clash parts. `rowClash(priority, option, pref)` applies it to a registration page row when `avoidsClashes(pref)`: `skipClashes`, or the preference's theory or lab slot rule is `free` ("First free (no clash)", which `matchSlot()` otherwise treats like `first`). `clashSkipReason()` skips a priority before it is opened when every preference names a taken slot; on the page, `rowClash()` removes clashing rows. Each new taken slot goes to the overlay as the `taken` field of an `activityLog` entry.

### Matching

`selectFacultyAndSlot()` reads every slot row with `extractRegistrationOptions()` (slot, venue, faculty, seats, class id), then picks the first row with seats that passes `matchFaculty()` and `matchSlot()`. Both compare through `normalizeText()`: lower case, runs of whitespace collapsed. The venue rule (SS) also goes through `matchSlot()`. Course types that need a lab: `ETL`, `ELP`, `LO`, `TH+LO`.

### Logging

`logActivity(message, type, details, notify, outcome, taken)` writes to the console and sends an `activityLog` message. `type` is `info`, `success`, `warning`, `error` or `debug`; the overlay hides `debug`. `notify` marks a Discord event (`check`, `seatFound`, `registered`, `error`). `outcome` is a priority's final result (`registered` or `failed` with a reason) for the overlay's highlights.

## Messages

| From | To | Message | Purpose |
|---|---|---|---|
| Toolbar icon | VTOP tab (via `background.js`) | `{ action: 'toggle_overlay' }` | Show or hide the overlay |
| Overlay | `background.js` | `{ type: 'RELAY_TO_CONTENT', payload }` | Forward a control to the engine in the same tab |
| `background.js` | Engine | `start`, `startAddMode`, `pause`, `pauseAddMode`, `resume`, `resumeAddMode`, `stop`, `stopAddMode`, `readSlots`, `getStatus` | Run control; `start` carries `{ priorities, mode, stopOnFailure, clickDelayMs, registrationDelayMs, sniperWaitMs, sniperPerMinute, sniperOrder, skipClashes }` (and `resetCourse` for an attendance reset) |
| Engine | Overlay (via `background.js`) | `{ action: 'activityLog', log }` | One Live Activity entry, with optional `notify` and `outcome` |
| Engine | Overlay (via `background.js`) | `{ action: 'automationStopped' }` | The run ended; the overlay resets its buttons and shows the run time |
| Engine | Overlay (via `background.js`) | `{ type: 'status', ... }` | Running and paused state |
| VTOP OTP page | `background.js` | `{ type: 'GMAIL_OTP', account, prefix, length }` | Find the code; without `prefix` it is the Settings connection test |
| `background.js` | Gmail tab | `{ type: 'GMAIL_TAB_OTP', prefix, length }` | Read the code from the open inbox |
| Gmail tab | `background.js` | `{ type: 'GMAIL_OTP_ROWS_CHANGED' }` | A new OTP email row appeared |
| `background.js` | VTOP tabs | `{ type: 'GMAIL_OTP_NUDGE' }` | Check again now |
| Overlay | `background.js` | `{ type: 'TRUSTED_CLICK', x, y }` | Auto start on VTOP's sign-in page: a real click at that point of the sender's tab through `chrome.debugger`, `{ ok }` or `{ error }` |
| Overlay | `background.js` | `{ type: 'CAPTURE_TAB' }` | A screenshot of the sender's tab: `{ dataUrl }` or `{ error }` |
| Overlay | `background.js` | `{ type: 'ALLOW_SCREENSHOTS' }` | Open `overlay/allow-screenshots.html` |
| Overlay | `background.js` | `{ type: 'DISCORD_COMMANDS', token, webhook }` | Every 5 s with a bot token: new messages in the webhook's channel, `{ commands }` or `{ error }`. Every VTOP tab asks (one behind another about once a minute); each message goes to one tab. The read cursor is kept in `chrome.storage.session` (`discordChannel`), so a restarted service worker doesn't skip what was typed meanwhile |
| Shortcut | VTOP tab (via `background.js`) | `{ action: 'sendScreenshot' }` | Send a screenshot to Discord |

Engine messages go through `background.js` because a content script's `chrome.runtime.sendMessage` reaches the extension's service worker, not the other scripts in its own tab.

## Storage

| Area | Key | Written by | Content |
|---|---|---|---|
| `chrome.storage.sync` | `priorities` | Overlay | The priority list |
| | `mode`, `activeMode` | Overlay | `standard` (FFCS Mode) or `add` (Seat Sniper) |
| | `stopOnFailure` | Overlay | Settings switch |
| | `sniperOrder` | Overlay | Seat Sniper order: `one` or `loop` |
| | `skipClashes` | Overlay | Skip slots that clash |
| | `clickDelayMs`, `registrationDelayMs`, `sniperWaitMs` | Overlay | Speed settings in ms |
| | `sniperPerMinute` | Overlay | Seat Sniper: at most this many checks a minute (0: no limit) |
| | `discordEnabled`, `discordWebhook`, `discordScreenshots` | Overlay | Discord settings |
| | `debugSteps` | Overlay | Show every step in Live Activity |
| | `gmailOtpEnabled`, `gmailOtpAccount` | Overlay | Gmail OTP settings, read by `gmail-otp.js` on each check |
| `chrome.storage.local` | `ffcs_overlay_visible` | `overlay-injector.js` | Whether the overlay was open |
| | `autoStart` | Overlay | Auto start is armed; `overlay-injector.js` also opens the overlay on load while it is |
| | `takenSlots` | Overlay | The Slots Taken list: `[{ courseCode, slot, source }]` |
| | `activeRun` | Overlay | The run going in this browser, `{ mode, startedAt, lastBeat, summary, reset }`, beat every 10 s and at once when an attendance reset drops its course (`reset: { priority, dropped }`); a stale one on load means the run was interrupted |
| | `debugLog` | Overlay | The last 1500 engine steps |
| | `discordBotToken` | Overlay | Bot token for Discord commands (never synced) |
| | `reloginPending` | Overlay | A sign-in in progress across page loads: `{ mode, why, tries, signedIn, resetPriority }` (`resetPriority`: a course an attendance reset dropped, which auto start then runs alone); removed when START is pressed, auto start is turned off, or it gives up |
| `chrome.storage.session` | `discordChannel` | Service worker | Where reading Discord commands got to: `{ webhook, id, guild, after }`; survives a service worker restart, cleared when Chrome closes |
| Page DOM | `<html data-ffcs-ajax-failed>` | `vtop-requests.js` | Count of failed VTOP requests |
| | `<html data-ffcs-registered>` | `vtop-requests.js` | The background View / Modify answer (`ok:<html>` or `error:<reason>`), removed once read |

Every open overlay (one per VTOP tab) reloads its settings through `applySettings()` whenever `chrome.storage.sync` changes, so a setting changed in one tab, or synced from another computer, is what the other tabs show, save and send with START.

A priority looks like this:

```json
{
  "courseCategory": "Programme Core",
  "courseCode": "CSE1001",
  "courseType": "TH",
  "facultySlots": [
    {
      "facultyRule": "contains", "facultyValue": "KAVYA",
      "theorySlotRule": "contains", "theorySlotValue": "C1",
      "venueRule": "first", "venueValue": "",
      "labSlotRule": "first", "labSlotValue": "",
      "slotRule": "first", "slotValue": ""
    }
  ]
}
```

Rules: faculty `first`, `contains`, `starts`, `exact`; slots and venue `first`, `contains`, `specific`. `slotRule` / `slotValue` repeat the lab rule for older versions of the engine. Older saved priorities with a single top-level `facultyRule` / `slotRule` are still read (`getFacultyPrefs()`).

## Network requests

The engine sends no requests of its own. VTOP's server only receives the requests VTOP's page makes when the engine clicks, kept copies of Proceed buttons included (their onclick is VTOP's own `callCourseRegistration()`).

| Request | Made by | When |
|---|---|---|
| `POST` to the Discord webhook URL | Overlay (`discord-service.js`) | Notifications are on; queued, one every 2.1 s, retried after a 429 with Discord's `retry_after`. JSON, or multipart with a screenshot or the debug log |
| `GET` the webhook URL, then `GET https://discord.com/api/v10/channels/<id>/messages?after=<id>` | Service worker | A bot token is set: the first finds the webhook's channel, the second runs every 5 s per VTOP tab (about once a minute for a tab behind) with `Authorization: Bot <token>` |
| `GET https://mail.google.com/mail/u/<account>/feed/atom` | Service worker | OTP autofill is on, an OTP page is waiting and no Gmail tab has the code; at most every 3 s per account; sent with your Gmail cookies |
| Overlay files from the extension | `overlay-injector.js` | Once per page load |

The CAPTCHA reader runs locally; images are not uploaded.

## Gmail OTP autofill

`scripts/gmail-otp.js` checks where it runs:

- **Service worker** (`typeof document === 'undefined'`): answers `GMAIL_OTP`. It asks the Gmail tabs of the right account first (`chrome.tabs.query` for `mail.google.com`, matched by the address in the tab title or the `/mail/u/<n>/` number), then falls back to the atom feed. It returns only the code after the requested prefix, from emails whose subject matches `/course (delete|modify) otp/i`. It also forwards `GMAIL_OTP_ROWS_CHANGED` to every VIT tab as `GMAIL_OTP_NUDGE`.
- **Gmail tab** (`mail.google.com`): answers `GMAIL_TAB_OTP` by reading the inbox rows (`tr.zA`) and any open email's subject (`h2.hP`). When there's no code yet it presses Gmail's Refresh (at most every 2 s). A `MutationObserver` notices new OTP rows and sends `GMAIL_OTP_ROWS_CHANGED`.
- **VTOP page**: watches for `#DeleteConfirmation #mailOTP` and `#ModifySlot #mailOTP`. While the box is on the page and empty, it asks every second (or at once on a nudge), fills the code, fires `input` and `change`, and shows a status line under the box.

## Trust boundaries

- **VTOP's page** can't see the overlay or the webhook URL: the overlay lives in a closed shadow root and content scripts run in an isolated world. `vtop-requests.js` runs in the page's world but only writes a number.
- **Text from VTOP** (course names, dialog messages) is inserted into the overlay as text, never as HTML.
- **Gmail account values** are checked against an email or number pattern before they become part of a URL.
- **The Discord webhook URL** is stored in synced extension storage, readable by the extension only. The bot token is in local storage only.
- **Discord commands** come from anyone who can post in the webhook's channel. They only send a screenshot, the status or the debug log to that same channel.
