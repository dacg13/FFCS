# Getting started

This guide takes you from a fresh download to your first registration run.

## Requirements

- Google Chrome (or another Chromium browser that loads unpacked extensions), version 111 or newer
- A VIT student account that can sign in to the VTOP registration site
- Optional: Gmail in the same browser for [OTP autofill](settings.md#gmail-otp-autofill), and a Discord server for [notifications](settings.md#discord-notifications)

## Install

FFCS Ninja is not on the Chrome Web Store. You load it straight from the source folder.

1. Download the code:

   ```bash
   git clone https://github.com/ffcsninja/ffcsninja.git
   ```

   Or download the ZIP from GitHub and unzip it.
2. Open `chrome://extensions`.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and pick the `ffcsninja` folder (the one that contains `manifest.json`).
5. Pin the extension: click the puzzle-piece icon in the toolbar and pin **FFCS NINJA**.

### Updating

After you pull new code or download a newer ZIP:

1. Click the reload arrow on the FFCS NINJA card in `chrome://extensions`.
2. Reload every VTOP tab, and every Gmail tab if you use OTP autofill. A tab that was open before the reload still runs the old scripts.

## Open the overlay

1. Sign in to the VTOP registration site. The CAPTCHA on the sign-in page is filled in for you (see [CAPTCHA](how-it-works.md#captcha-autofill)); check it and sign in.
2. Click the FFCS NINJA icon in the toolbar. The overlay opens at the top right of the page.
3. Click the icon again to hide it. The overlay remembers whether it was open, so it comes back after VTOP reloads the page.

The overlay only works on VIT pages (`*.vit.ac.in`). On other sites the icon does nothing.

## Your first run

1. **Add a priority.** Click **+** next to **Priority Configuration** and fill in:
   - **Code**, for example `CSE1001`
   - **Category**, for example `Programme Core` or its code `PC`
   - **Type**, for example `TH`
   - At least one **faculty preference**, for example faculty "Name contains" `KAVYA` with theory slot "Contains" `C1`

   [Configuring priorities](priorities.md) explains every field.
2. **Order your priorities.** The list runs top to bottom. Use the arrows on each card to move a course up or down. Put the courses you care most about first: in a busy registration window, seats go fast.
3. **Pick a mode** with the toggle at the top:
   - **FFCS MODE** goes through the list once and registers what it can.
   - **SEAT SNIPER** keeps checking a full course until a seat opens.

   [How it works](how-it-works.md) compares them in detail.
4. **Press START.** You can be on any page of the registration site; the engine goes to the category page by itself.
5. **Watch Live Activity.** Each step gets one short line, for example:

   ```
   Course 1/3: CSE1001 (TH)
   Opening PC
   Slot C1 at SJT-T3, KAVYA S (2 seats)
   CSE1001 registered
   ```

6. **Read the results.** When the run ends:
   - Registered courses get a green edge.
   - Courses that were not registered glow red, show the reason, and are listed under **Unsuccessful Registrations**.
   - The time the run took appears next to **Live Activity**, for example `Done in 1.29 s`.

7. **Check VTOP yourself.** Open **View / Modify** on VTOP and confirm your timetable. Always verify; the extension can only report what VTOP showed it.

## Reset a course's attendance

VTOP starts a course's attendance afresh when you drop it and register it again. FFCS Ninja does both: you only enter the code VTOP emails you.

1. Open the overlay on a VTOP registration page and switch the toggle at the top to **SEAT SNIPER**. The **Attendance Reset** section appears below the priority list, closed.
2. Click **› ATTENDANCE RESET** to open it (click again to close it; it stays as you left it).
3. Press **REFRESH**. Your courses are read from View / Modify, each with its slots and faculty, and a **RESET** next to every course VTOP lets you delete. If they can't be read (for example on a page without View / Modify), the list is left empty rather than showing an older read.
4. Press **RESET** on the course. FFCS Ninja finds the course in VTOP's lists, presses Delete and Yes, and VTOP emails you a code.
5. Type or paste the code into VTOP's box (or let the [Gmail OTP autofill](settings.md#gmail-otp-autofill) fill it) and press **Enter**. Nothing is deleted before you press Enter.
6. Seat Sniper starts at once and takes the same class back: same faculty, same slots. Live Activity says `CODE dropped. Seat Sniper is taking it back`, then `CODE registered`.
7. Check View / Modify on VTOP.

Your seat is free between the delete and the new registration (two page loads when VTOP is quick: the course page, then Register), and someone else could take it. Reset a course that has spare seats. [Attendance reset](how-it-works.md#attendance-reset) has the details, including what happens if you cancel.

Don't see the section? See [Troubleshooting](troubleshooting.md#attendance-reset).

## Controls

| Control | What it does |
|---|---|
| Auto start | Waits for VTOP's course category page, then presses START once. The edges of the browser window glow blue, with a band of small dots, while it waits. See [Auto start](how-it-works.md#auto-start). |
| START | Starts a run in the selected mode. Clears the previous run's results. |
| PAUSE / RESUME | Holds the run between two steps and continues from the same place. |
| STOP | Ends the run after the current step. Shows `Stopped after ...` next to Live Activity. |
| CLEAR (Live Activity) | Empties the log, the run time and the results. |
| CLEAR (Unsuccessful Registrations) | Removes only the results and the red and green highlights. |
| Gear icon | Opens [Settings](settings.md). |
| Attendance Reset (Seat Sniper mode) | Click the title to open or close it. REFRESH reads your courses from View / Modify; RESET drops one and takes the same class back. See [above](#reset-a-courses-attendance). |

While a run is going, the mode toggle, Auto start and the Run and Speed settings are locked. The run uses the priority list and settings as they were when you pressed START.

## Where your data lives

- Priorities and settings are saved in Chrome's synced extension storage. If Chrome sync is on, they follow your Google account to other computers.
- Nothing is sent anywhere except the Discord messages you turn on, and the Gmail reads you turn on. See [Architecture](architecture.md#network-requests).

## Next

- [Configuring priorities](priorities.md): categories, course types and matching rules
- [How it works](how-it-works.md): what each mode does on VTOP, step by step
- [Troubleshooting](troubleshooting.md): when a course isn't registered or a run stops
