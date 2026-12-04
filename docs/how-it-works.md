# How it works

FFCS Ninja drives VTOP the way you would: it clicks the same buttons on the same pages, only faster and without hesitating. It never calls VTOP's server on its own; every request VTOP receives comes from a click on VTOP's own page.

## VTOP's registration pages

The registration site is one page whose middle part is replaced each time you click something. The engine knows four kinds of content:

| Page | How the engine recognises it | What it does there |
|---|---|---|
| Category selection | Category radio buttons | Ticks your category, clicks **Proceed** |
| Course list | The list form, or **Proceed** buttons in its rows | Finds your course, clicks its **Proceed** |
| Registration | Slot radio buttons or the **Register** button | Picks slots, ticks **Regular**, clicks **Register** |
| Anything else | None of the above | Treated as unknown: clicks **Home** and resumes |

Every click shows VTOP's "loading... Just a moment..." overlay until the new content arrives. The engine waits for the new content itself, not for a fixed time, so it moves on the moment VTOP has rendered the page.

## FFCS Mode

FFCS Mode makes one pass through your priority list.

For each priority:

1. **Open the category.**
   - The course's Proceed button was kept from a list opened earlier in the run (see [Kept Proceed buttons](#kept-proceed-buttons)): it is pressed from whatever page VTOP shows, and the course page opens (step 4).
   - Already on the course list of the same category (the previous course registered and VTOP showed the list again): nothing to do.
   - On the registration page of the same category (the previous course failed): click **Go Back** to the list.
   - Anywhere else, or a different category: click **Home**, tick the category, click **Proceed**.
2. **Find the course** in the list by code and type. All pages of VTOP's list are in the page at once, so no page clicks are needed.
   - Row says **Registered**: the priority is done (`already registered`), the run moves on.
   - Not in the list: the priority fails with `Course not found in this category`.
3. **Open it** with the row's **Proceed**.
4. **Pick slots** with your first faculty preference (see [matching](priorities.md#how-matching-works)).
   - For ETL, ELP and TH+LO, clicking the theory class makes VTOP load its labs; the engine waits for them, then picks the lab.
   - The **Regular** course option is ticked.
5. **Click Register** and read VTOP's result dialog, then press its **OK**.
   - Success: `CSE1001 registered`, green edge.
   - Rejected (clash, full, already registered, ...): the next faculty preference is tried on the same page.
   - Every preference used up: `CSE1001 not registered: <VTOP's reason>`, red glow.
6. **Next priority**, until the list ends: `Finished: 2 registered, 1 not registered`.

With **Stop after an unsuccessful priority** on, the run ends at the first priority that isn't registered.

### Why the order of priorities matters

The first course of each category costs two extra page loads (Home, then the category). That list gives the run the Proceed buttons of your other courses in it, so they cost only the course page and Register, whatever their place in the list. Order your priorities by what you can least afford to lose; grouping by category saves little.

## Seat Sniper

Seat Sniper is for courses that are already full. It keeps reopening the course until a seat appears in a slot you accept, then registers it.

Each check of a course:

1. Open the course (same steps as FFCS Mode).
2. Already registered: that course is done.
3. Try every faculty preference against the open seats.
   - A match: `Seat open for CSE3002 (L5+L6), registering`, then Register.
   - No match: the next check opens the course again with its kept Proceed button, straight from the course page. That reload is what refreshes the seat counts.

The next check starts at once, unless **Seat Sniper: wait between checks** or **Seat Sniper: checks per minute** in [Settings](settings.md#speed) holds it back.

Which course is checked next depends on **Seat Sniper order** in [Settings](settings.md#run):

| Order | What it does | With priorities 1, 2, 3 |
|---|---|---|
| Priority 1 first (default) | Stays on one course until it is registered, then moves to the next | 1, 1, 1, ... until 1 registers, then 2, 2, ... |
| Loop all | Checks every course in turn, one check each, and skips the ones already registered | 1, 2, 3, 1, 2, 3, ... and once 2 registers: 1, 3, 1, 3, ... |

With more than one priority, every registration adds a tally to Live Activity: `Registered so far: 2 of 3`. The run ends when the tally is complete.

Things to know:

- **Loop all spreads the checks.** With three courses, each one is checked a third as often as Priority 1 first would check one course. Use it when any of several full courses would do; use Priority 1 first when one course matters most.
- **Navigation.** A course's first check opens its category's list (Home, the category, Proceed), which keeps the Proceed buttons of your courses in it. Every later check of those courses presses its kept button from wherever VTOP is: no Home, no category, no Go Back.
- **No pause between checks** unless you set one in [Settings](settings.md#speed). Each check is one page load (Proceed), as fast as VTOP answers.
- **A seat VTOP rejects** (for example it clashes with your timetable) is retried on the next check. Fix the preference or stop the run if that keeps happening.
- **It stops** when every priority is done, when you press STOP, or when VTOP signs you out. Errors (missing elements, unexpected pages, a stuck VTOP) don't stop it: it keeps trying, and after 5 failed checks in a row Discord hears that it is having trouble.
- After an error it waits 2 seconds before the next check. With Loop all, that next check is the next course.
- **Keep the tab visible if you can.** Chrome slows timers in background tabs. The engine also reacts to page changes directly, which Chrome doesn't slow down, but a visible tab is the safest.

## Kept Proceed buttons

VTOP's Proceed opens a course from any page, whichever course list (if any) is showing: it sends only the course's id, which its button carries. On vtopreg, off-peak, it took about 60 ms from the category page, from a course page and from another category's list.

So whenever a run opens a course list, it keeps a copy of the Proceed button of each of your courses in it, for the priorities of that category only (a course listed in two categories counts for the one you took it in). Later that copy is pressed instead of going through the list:

| | Before | With the kept button |
|---|---|---|
| Seat Sniper, checking the same course again | Go Back, Proceed (about 175-225 ms) | Proceed (about 60 ms) |
| A course in a category opened earlier | Home, the category, Proceed (about 225-285 ms) | Proceed (about 60 ms) |
| Attendance reset, after the delete | Home, the category, Proceed | Proceed (see [Attendance reset](#attendance-reset)) |

The times are off-peak; at peak, when each page load takes longer, the saving in page loads matters more.

- The page that opens must be the course's: VTOP's hidden course code on the registration page is checked (a theory + lab pair's two codes count as one course). A kept button that gets a VTOP dialog (for example "You had already registered this course." for a course registered elsewhere meanwhile), an unknown page or another course is forgotten, and the course is opened from its list in the same step. A stuck VTOP is retried as usual.
- A registered course, or one whose result was unclear, loses its kept button: its list says what happened.
- The buttons live for one run. START (or signing in again) begins without them.
- The kept copy runs VTOP's own Proceed code; the engine still sends no requests of its own.

Checked on vtopreg (read-only): the Proceed buttons of a list differ only in the course id; a copy given another row's course id, clicked the way the extension clicks, opened that course (or got that course's own refusal dialog); a registered course's id got "You had already registered this course." over the course list.

## Attendance reset

VTOP starts a course's attendance afresh when you drop it and register it again. In Seat Sniper mode, the **Attendance Reset** section (closed at first: click its title to open it) lists your courses from View / Modify (press **REFRESH** on a VTOP registration page to read them), with a **RESET** for each course VTOP lets you delete.

RESET does this:

1. Finds the course in VTOP's course lists. View / Modify can name a different category from the one VTOP lists the course under (and one the category page doesn't have), so it tries View / Modify's category first, then every other one. A course it can't find is not dropped. With that list open it prepares the take-back: the course's own row has no Proceed while it is registered, so it copies another course's Proceed button and gives it this course's id, which the course's Delete button on View / Modify carries too.
2. Opens View / Modify, presses that course's **Delete**, checks that VTOP's delete page names the course, and presses **Yes**. VTOP emails you a code.
3. Waits for you. Type or paste the code into the box, or let the [Gmail OTP autofill](settings.md#gmail-otp-autofill) fill it, then press **Enter**: Enter presses VTOP's Confirm. Nothing is confirmed before that.
4. Once VTOP says "Selected course successfully deleted.", Seat Sniper starts at once. Its first check presses the prepared Proceed, so the course page is one page load after the delete, then Register. It keeps checking that course until the same class is back: same faculty, and exactly the same slot (for a theory + lab pair, the other half's slot too). The slot is compared as a whole, so your faculty's class in another slot, or another faculty's class in your slot, is never taken, even with free seats and listed first. The run ends when it is registered.

The run uses only that course; your priority list is left as it is. The section is in Seat Sniper mode only, and closed until you click its title (see [Getting started](getting-started.md#reset-a-courses-attendance) for the steps).

| What happens | Result |
|---|---|
| A code shorter than 5 characters | VTOP's own dialog; Live Activity repeats it and the run keeps waiting for the right code |
| You press Cancel (or No) | The run ends: `... not dropped: the delete was cancelled on VTOP`. The course is still yours |
| No code in 15 minutes | The run ends, the course still yours |
| The course is in none of VTOP's course lists | The run ends before Delete is pressed |
| Someone takes the seat before Seat Sniper does | Seat Sniper keeps checking until it is free again. STOP leaves the course dropped |
| VTOP signs you out after the drop | With [Back to sign-in when signed out](settings.md#back-to-sign-in-when-signed-out) on, it signs in again and Seat Sniper takes the dropped course back (not your priority list), from the category it was found under |
| VTOP signs you out before the drop | Nothing starts again: the course is still yours. Sign in and press RESET again |

Discord hears when the course is dropped, then the usual Seat Sniper messages.

Your seat is free from the moment VTOP deletes the course until Seat Sniper takes it back (two page loads, the course page and Register, when VTOP is quick), and someone else can take it in between. Pick a course with spare seats.

Checked on the live site: the delete pages, the code box and VTOP's success dialog, on a theory-only course, that the Delete button carries the course id in the same form as Proceed, and the prepared Proceed after a real delete (a theory-only course was dropped and registered again in the same slot about a second later, opened with its prepared Proceed). Not checked there: what VTOP does with a wrong code, and whether dropping one half of a theory + lab pair drops the other half too. If VTOP doesn't open the course with the prepared Proceed, Seat Sniper opens the course from its list instead.

## Slot clashes

With **Skip slots that clash** on in [Settings](settings.md#skip-slots-that-clash), the run reads your timetable from View / Modify at START, skips any course whose every preference names a slot that clashes with one you already have (the same slot, or a theory and a lab at the same hour in VIT's timetable), and on each registration page only considers free slots (for ETL, ELP and TH+LO, both the theory and the lab). The **Slots Taken** section shows what it knows while the setting is on.

## Auto start

The **Auto start** switch above START waits for registration to open and starts the run for you.

1. Choose the mode and set up your priorities.
2. Turn on **Auto start**. While it waits, the edges of the browser window get a soft blue glow and a fine band of blue dots whose inner edge waves slowly around the window (it doesn't block clicks, and stays still if your system is set to reduce motion).
3. Keep the VTOP tab open. Refresh it, or sign in, whenever you like: the switch stays on across reloads, and the overlay opens by itself on VIT pages while it is on.
4. As soon as VTOP's course category page (the registration "home" with the category list) is on screen, Auto start presses START once, in the selected mode, and turns itself off. Live Activity shows `Course category page found, auto starting`.

If the category page is already open when you turn it on, the run starts at once. Pressing START yourself also turns Auto start off. The switch is saved in this browser only, not synced to your other computers.

### Signing in and getting to the course categories

While Auto start is on, the overlay also walks VTOP's pages to the course categories. It tells them apart by what is on them, because their addresses change:

| Page | What it has | What the overlay does |
|---|---|---|
| Sign-in | Username, password, CAPTCHA, **Sign in** | Waits for the CAPTCHA to be read, then presses Sign in with Chrome's saved username and password |
| Instructions | "Do not skip reading these important instructions", a 3 s countdown, then **Start Registration** | Presses Start Registration once it shows |
| Progress Info | Registration schedule and your programme, a second CAPTCHA, **Proceed** | Waits for that CAPTCHA, then presses Proceed (asks VTOP for a new image if it isn't read in 20 s). After VTOP's `Invalid Captcha` dialog, which comes with a new CAPTCHA, it presses OK and Proceed again once the new one is read, even with Auto start off |
| Course categories | The category list | Presses START |

So you can turn Auto start on at the sign-in page and leave. When VTOP signs you out in the middle of a run (the engine sees it, or the page turns into VTOP's "Your session has expired!" page or the sign-in page), Auto start turns on, the page goes to the sign-in page, and the same walk starts the run again (after an [attendance reset](#attendance-reset) that already dropped its course, a run of just that course). That's the [Back to sign-in when signed out](settings.md#back-to-sign-in-when-signed-out) setting, on by default. Discord hears `Signing in again` and `Signed in again`.

Sign in uses the username and password Chrome saved for VTOP (sign in once yourself and let Chrome save it). Chrome shows them in the boxes but keeps them from the page's scripts until someone clicks, so the overlay presses Sign in with a real click sent through Chrome's debugger. Chrome shows a "started debugging this browser" bar for that moment. FFCS Ninja never reads, stores or sends the password.

| Situation | What happens |
|---|---|
| CAPTCHA read wrongly | Tried again with a new CAPTCHA, up to 3 tries in all |
| CAPTCHA not read within 20 s | The page is loaded again for a new one |
| VTOP says the password or user is invalid, or the account is locked | Stops at once, so retries can't lock the account |
| Chrome has no saved VTOP password | Stops without pressing anything |
| Sign in pressed but the page stays (a VTOP dialog) | Stops after 15 s and quotes the dialog |
| Something covers the Sign in button | Stops: move the overlay |
| 3 tries without getting in | Stops |

When it stops, Auto start is turned off, and Live Activity and Discord say why (`Could not sign in again`). Sign in yourself and press START.

## When VTOP misbehaves

VTOP's page loads have no error handling of their own: when a request fails, the loading overlay simply stays up forever. The engine handles these cases:

| What happens | What the engine does | Live Activity |
|---|---|---|
| A request fails (server error, network error) | Notices at once through VTOP's own error event, removes the stuck overlay, clicks again (up to 3 retries) | `VTOP request failed (course list), retrying 1/3` |
| A request is slow but still loading | Waits for it | nothing until it arrives |
| A request neither answers nor fails for 30 s | Treats it as lost, removes the overlay, clicks again | `VTOP not responding (course list), retrying 1/3` |
| Retries used up | FFCS Mode: goes Home and starts this course again (up to 3 times); Seat Sniper: tries again on the next check | `Retrying CSE1001 from Home (1/3)` |
| VTOP shows a page the engine doesn't know | Goes Home and resumes the same course | `Retrying ... from Home` |
| VTOP answers a click with a dialog instead of the next page (for example Proceed on a course you can't take now) | Presses the dialog's OK at once; the course is not registered, with VTOP's message as the reason, and the run moves on | `CSI1003 not registered: Registration under grade improvement is not permitted now.` |
| No result after Register | Never clicks Register again on the same page. Goes Home and reopens the course list: if the course shows as registered, it counts as registered | `Registration result unclear. Retrying ...` |

The Register rule matters: a lost response doesn't mean the registration failed. Clicking Register twice could cause a duplicate request, so the engine checks the list instead.

### The compulsory course page

After a compulsory course registers, VTOP shows a result page that is not the course list, and its OK button can load the category page by itself. On unknown pages like this one, the engine gives VTOP a moment (0.1 s) after OK to start that load and waits for it if it does. On normal pages it doesn't wait at all.

### Slow networks and throttling

With a very slow connection (or Chrome's network throttling), the course list in particular can take a long time, because VTOP sends every page of the list in one response. The engine waits up to 30 seconds per page load before it decides a request is lost. Failed requests are still retried immediately, so a slow network only costs time, not retries.

## Results and the run timer

- Each priority's outcome is shown on its card: a green edge for registered (or already registered), a red glow and the reason for not registered.
- **Unsuccessful Registrations** lists the red ones in priority order.
- Next to **Live Activity**, `Done in 12.48 s` (or `Stopped after 4.10 s` when you press STOP) shows the time from START to the end of the run, pauses included. Runs over a minute show as `2 min 5 s`.
- START clears the previous results. The two CLEAR buttons clear them by hand.

## CAPTCHA autofill

On VTOP pages that show a CAPTCHA image with a text box (the sign-in page), the extension reads the image and types the 6 characters into the box. A small note on the page shows what it entered. It never presses the sign-in button; check the text and sign in yourself.

The reader is a small neural network that runs inside the browser, with its weights in `captcha/bitmaps.js`. The image is never sent anywhere.

## What the extension never does

- It never presses **Confirm** on a delete page by itself (in [Attendance reset](#attendance-reset), only when you press Enter in the code box) and never presses **Update** on a modify page.
- It never types, reads or stores your VTOP password: signing in uses Chrome's own autofill.
- It never sends requests to VTOP outside of clicks on VTOP's own page.
