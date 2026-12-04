# Testing

VTOP is only open during registration windows, and a mistake there costs real courses, so the extension is tested against a fake VTOP page that runs the real extension code. There is no test framework and nothing to install.

## The mock VTOP page

`test/mock-vtop.html` copies the parts of VTOP the engine depends on, and runs scenarios against `scripts/automator.js`, `scripts/vtop-requests.js`, `scripts/gmail-otp.js` and `overlay/discord-service.js`.

### Run it

From the repository folder:

```bash
node test/run-mock.js
```

It serves the repository, runs the page in headless Chrome, prints every line and a total, and exits with 1 if any check failed. A headless page counts as visible, so its timers aren't slowed, and you can use the computer meanwhile. Set `CHROME=/path/to/browser` for another Chromium browser.

To watch it in a tab instead:

```bash
python3 -m http.server 8765
```

Then open `http://localhost:8765/test/mock-vtop.html` in Chrome. The scenarios start by themselves and take about a minute. The results appear at the bottom of the page:

```
PASS  FFCS: registers ETL (lab loaded after theory), TH (after clash), LO on page 2 (legacy shape)
PASS  Navigation: Home on a category change, the kept Proceed within the same category
...
TIME  FFCS: 891 ms
TIME  TH+LO pair: 280 ms
```

Every line should say `PASS`. A failing check says `FAIL` and what it saw instead. The `TIME` lines show how long each scenario took.

Keep the tab in front while it runs. Chrome slows down timers in background tabs, which can make timing checks fail.

Open the page through the local server, not as a file: the overlay's Discord module is loaded as an ES module, which Chrome doesn't allow from `file://`.

### What it imitates

- VTOP's Home button in the header, the category page, course lists with every page in the DOM (`pageDivId1..N`), registration pages with theory and lab rows, and the Register result dialog
- vtopreg's markup as read from the live site: its 12 add/drop categories (`p.radio-check` rows), course rows with code, name and type in spans (also "Name- TH" with no space before the dash), Proceed buttons carrying `data-parameter1..4`, the slot table with its section rows and the hidden clash data (`/`-separated) in the row itself, a full lab shown as "Full" with no radio, the course option as a Regular radio (RGR or RGA) or a hidden GI for a grade improvement, and View / Modify's 10 columns followed by a credits table
- vtopreg's delete pages as recorded on the live site: Delete, "Do you want to delete above mentioned course ?" Yes / No, the code box with its prefix and Confirm / Cancel, VTOP's 5-character check, and "Selected course successfully deleted." over View / Modify
- vtopreg's dialogs: "Course Not Available/ Allotted" over the category page for a category with nothing for you, and "You are not permitted to register since you have already earned the required number of credits" on Proceed
- The loading overlay: shown during each request, faded out for 400 ms after the response
- Registered rows without a Proceed button, as on VTOP
- The compulsory course's result page, with and without an OK button that loads the category page
- TH+LO pages, where clicking a theory class re-renders the page with only its labs
- Requests that fail (jQuery's `ajaxError` fires and the loader stays), requests that never answer, and requests that answer with an unknown page
- The Delete and Modify Slot OTP pages
- VTOP's own Register checks (project slot, lab-only rows in the main table), its session-expired page, and a sign-in form like vtopreg's (`#username`, `#password`, `#captchaString`, a submit button)

Each request takes 60 ms, so timings are about the engine, not the network.

### Scenarios

| Scenario | What it checks |
|---|---|
| FFCS | ETL, TH and LO courses register; a clash moves to the next preference; a missing course is skipped; Discord events; the run stops by itself; never two engine loops |
| Proceed answered by a VTOP dialog | A course VTOP refuses with a dialog fails at once with VTOP's words, the dialog is closed, the next course registers |
| Skip slots that clash | View / Modify read at START; courses naming a taken slot skipped unopened (one you had, one the run registered); taken rows passed over; an ETL class whose lab is taken gives way to the next |
| First free slot, with the setting off | View / Modify read at START for a "First free" preference; a TH's taken row passed over; an ETL class whose only lab is taken gives way to the next |
| Skip slots that clash, with VTOP's clash data | A theory whose clash data names your lab is passed over; a lab named by the clash data of a course the run registered is passed over; a preference whose every slot clashes says which |
| Skip slots that clash, by the timetable | Your slots read in the background outside a run (`readSlots`), page kept; a theory slot meeting your lab passed over; a preference naming it skipped with the lab it meets |
| Read slots by opening View / Modify | A VTOP whose `modifySlots()` needs the button's click: the page is opened instead and the slots still read |
| Seat Sniper skips a course that clashes | A clashing course is dropped unopened, the other registers, the run ends |
| FFCS with pause/resume spam | Pausing and resuming many times gives the same result without duplicate clicks |
| Seat Sniper | An LO course is retried until a seat opens, then registered once; already registered courses complete the run; each re-check is one request (the kept Proceed) |
| Seat Sniper, loop all | Courses are checked 1, 2, 3, 1; registered ones are skipped; the tally after each registration; courses seen in a list open with their kept Proceed from any page, Home only for a new category |
| Kept Proceed that fails | A kept Proceed answered with an unknown page, or opening another course, is forgotten and the course opened from its list in the same check; nothing is registered on the wrong course; for a course registered meanwhile, vtopreg's "already registered" dialog is answered and the run ends without Register |
| Seat Sniper pace from Settings | The first check at once; "wait between checks" leaves at least that long between checks; "checks per minute" spaces their starts (100 a minute: 600 ms apart) |
| Gaps from Settings | The click gap comes before every click, the pause after Register; nothing else changes |
| Stop during a long pause | STOP ends a 20 s pause at once and the next course never starts |
| Soft Skill | Slot and venue both have to match |
| Compulsory then others | The compulsory result page doesn't stop the remaining courses, with and without OK loading the category page |
| Per-course results | Live Activity wording, the registered and failed results, and Home versus kept Proceed navigation |
| Stop after an unsuccessful priority | The run ends at the first failure |
| Matching rules and a category VTOP does not list | Exact and starts-with names ignore case and runs of spaces; an exact slot must be the whole slot; a missing category fails that course only |
| Registered compulsory course | A list without Proceed buttons is recognised as a course list |
| vtopreg pages as seen live | A full lab is never picked; an ETL with every faculty's labs listed takes the picked theory's lab after the re-render; RGA, RGR and GI options (no warning for GI); "Name- TH" is read; the credits dialog on Proceed fails that course with VTOP's words; category names find CBCSACE, SPE, CBCSMIN and RR, and each empty one fails with "Course Not Available/ Allotted"; a category vtopreg lacks fails alone; `/`-separated clash data passes a class over |
| Attendance reset | View / Modify rows carry faculty (employee id left off), category and whether Delete is offered; a read that gets nothing sends an empty list; the course is found in its real category first (View / Modify names another); nothing is confirmed before Enter; a short code gets VTOP's dialog and the run waits; after "successfully deleted" the same class is sniped back (not the same faculty's class in another slot, nor another faculty's in the same slot, both open and listed first) and Discord hears of the drop; Cancel ends the run with the course kept; a course in no list is never dropped; after the delete the course opens with one Proceed (made from another row's button and the Delete button's course id) |
| Attendance reset: embedded lab, embedded project, theory + lab pair | One Delete drops the whole course (an embedded course's rows carry one course id; a pair's halves have their own, and deleting either drops both, as on vtopreg); an embedded lab course comes back with the same theory class and the same lab, an embedded project course with its theory class and its project, a pair with the same theory and lab class, its own lab half no clash with "Skip slots that clash" on |
| TH+LO pair | The lab code opens the pair; the theory stays ticked after the re-render; a name with a double space matches |
| Auto course type | Auto priorities register as the type VTOP lists: ETL, a TH+LO pair (LO row with theory and lab classes on its page), LO, TH |
| Unknown page mid-course | The engine goes Home and resumes the same course |
| Seat Sniper with a seat VTOP keeps rejecting | Retries continue; Discord hears about the seat once |
| Stop then immediate START | A new run is refused while the old one is still stopping; a plain stop also stops Seat Sniper |
| FFCS with failed requests | Failed requests are retried at once, without waiting out a timeout |
| FFCS with stuck loaders | Requests that never answer are retried; a lost Register response is not clicked again |
| Seat Sniper with stuck loaders | The sniper recovers from stuck requests |
| VTOP's own checks | An ETP registers with its project slot (same faculty); a lab-only course listed in the main table; VTOP's own refusals end the course with its words |
| Seat Sniper: VTOP signs you out | The run stops at once with the reason, and Discord hears about it |
| Seat Sniper: trouble, then back to normal | One warning after 5 failed checks, one "normal again", then registered |

After the scenarios, the overlay itself is loaded (several times, as separate page loads would) and checked:

| Area | What it checks |
|---|---|
| Auto start | The edge glow while armed; START pressed once the category page appears; disarmed after |
| Settings | Values (Seat Sniper pace included) load, show in the start line and go out with START; delays below 0 and above 60000, and checks per minute above 1000, are clamped; a switch changed in another tab is followed |
| Slots Taken | Hidden while off; read and listed when switched on; kept at START |
| Attendance Reset | Shown in Seat Sniper mode; closed until its title is clicked, and remembered; a REFRESH that reads nothing empties it (Slots Taken keeps its slots); a RESET only for courses VTOP lets you delete; RESET starts Seat Sniper for that one course with its faculty and exact slots (a pair's theory slot too); an embedded course is one RESET, its lab slot taken from its lab row, an embedded project's repeated slot shown once; VTOP signing you out after the drop: signing in again runs just that course, from the category it was found under (engine-seen sign-out and the session expired page); before the drop: nothing starts again |
| Discord messages | The start lists the courses; a registration names slot and faculty; the end sums up the run |
| Discord commands | `!status`, `@bot ss`, `!help` and `@bot !log` are answered; chat, unknown words and `ss` without `!` or `@` are not; the token stays local |
| Signing in | Waits for the CAPTCHA, presses Sign in with a real click on the button (Chrome's autofill posted); stops at a wrong password; retries a CAPTCHA complaint and stops after 3 tries; armed auto start on the sign-in page signs in; with no saved password nothing is pressed; a Sign in that stays on the page stops after 15 s quoting VTOP's dialog; once in, Discord hears it and START follows on the category page |
| VTOP's pages after sign-in | Start Registration pressed only after the countdown; Progress Info's Proceed pressed only once its CAPTCHA is read; nothing pressed with auto start off; after VTOP's "Invalid Captcha" dialog OK and Proceed are pressed again with the new CAPTCHA, auto start or not; any other dialog there is left alone |
| Signed out page | "Your session has expired!": its Sign In link is followed (setting on by default); mid-run auto start is armed to sign in and run again, Discord hears it, no "interrupted" notice; with the setting off nothing happens; the switch saves; a link back to the same page is not followed |
| Extension reloaded | A page's old overlay stops polling Discord, says to reload the page and touches no storage (each call would throw "Extension context invalidated" on Chrome) |
| Priority dialog | Required fields, at least one preference, a name for "contains"; preferences renumber; edit in place, move, delete (Cancel keeps it) |
| START with no priorities | Says so and sends nothing |

It also checks the Gmail OTP fill on Delete and Modify pages (Gmail answers stubbed), the Discord queue (`fetch` stubbed, so nothing is sent: 429 with and without `retry_after`, long titles, a rejected message), and that no Live Activity line contains an emoji.

### How a scenario is written

```js
await scenario('My scenario', async () => {
    resetMock({ error: { course: 1 } });         // fresh fake VTOP; the first course request fails
    const stopped = waitForStop();               // resolves when the engine reports automationStopped
    send('start', {                              // the same message the overlay sends
        priorities: [{ courseCategory: 'PC', courseCode: 'CSE1001', courseType: 'TH',
                       facultySlots: [{ facultyRule: 'first' }] }]
    });
    await stopped;
    check('CSE1001 registered', mock.registered.CSE1001 !== undefined, JSON.stringify(mock.registered));
});
```

Useful pieces:

| Name | What it is |
|---|---|
| `resetMock(overrides)` | Resets the fake VTOP to the category page. Overrides include `fail` (requests that never answer), `error` (requests that fail), `unknown` (requests that return an unknown page), `loSeats` (seat count by number of opens), `proceedAs` (`{ id: otherId }`: the next Proceed for id opens the other course), `compAutoHome`, `categories: VTOPREG_CATEGORIES` (vtopreg's category page and its "Course Not Available" dialog) |
| `mock.opened`, `mock.courseOption` | Category values opened in order; the course option each course was registered with |
| `mock.registered` | Course code to the class ids VTOP registered |
| `mock.registerCalls` | How many times Register was clicked |
| `mock.requests` | Names of the requests in order, for example `home, category, course, register` |
| `mock.failed` | The injected failures that actually happened |
| `send(action, config)` | Delivers a message to the engine as `background.js` would |
| `logs(text)`, `notifications(kind)` | Live Activity entries containing `text`, Discord events of a `kind` |
| `check(name, condition, detail)` | Records a PASS or FAIL line; `detail` is shown on failure |
| `LOAD_TIMEOUT_MS` | Shortened in the stuck-loader scenarios so they finish quickly |

When you change the engine, add or adjust a scenario that fails without your change and passes with it.

## The Gmail OTP check

```bash
node test/gmail-otp.check.js
```

It loads the service-worker part of `scripts/gmail-otp.js` in Node with `chrome.tabs`, `fetch` and the clock stubbed, and checks:

- an open Gmail tab of the right account is asked first, and other accounts' tabs never are,
- the feed fallback, including VTOP's real email wording and stacked threads,
- that only VTOP's two OTP subjects count, and only a code after the right prefix,
- that the Settings connection test never returns a code,
- errors (signed out, offline, malformed account),
- the feed rate limit and the nudge to VTOP tabs.

It prints `gmail-otp background: all checks passed` or the first failed assertion.

## The background check

```bash
node test/background.check.js
```

It loads `background.js` in Node with `chrome.*` and `fetch` stubbed and checks:

- the User-Agent rule: Discord's API sees a `DiscordBot (...)` User-Agent, for the service worker's own requests only,
- the Sign in click: the debugger is attached, the mouse pressed and released at the point, then detached; a debugger error comes back as `{ error }`, and only a tab's own overlay can ask,
- Discord commands: messages from before the first check are not commands, two tabs asking at once get a command only once, Discord's own and webhook messages are left out, a tab in the background gets commands too, a command typed while the service worker was stopped still comes after it starts again, and a wrong token, a bot outside the webhook's server and a bot without channel access are each reported as such,
- screenshots: the tab in front is captured with `captureVisibleTab`; a tab behind, a missing permission and a `captureVisibleTab` that never answers (a window Chrome isn't drawing) fall back to the debugger's `Page.captureScreenshot` (attach, capture, detach); a debugger error comes back as `{ error }`; and Allow screenshots opens its page,
- relays: engine messages reach only their own tab's overlay, overlay controls only their own tab's engine (or the active tab), and the toolbar icon and the shortcut reach the right tab.

## Before a release

1. Run `node test/run-mock.js` and both Node checks.
2. Load the unpacked extension and open the overlay on VTOP: priorities load, Settings open, Check (Gmail) answers.
3. If a registration window is open, try one low-stakes course first and verify it on VTOP's View / Modify page.
