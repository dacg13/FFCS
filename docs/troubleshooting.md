# Troubleshooting

Start with Live Activity: it shows one short line per step and the reason when something isn't registered. For more detail, open Chrome's console on the VTOP tab (F12, Console): every step, including the hidden debug ones, is logged there with `[Priority n/m]` and the engine state.

## The overlay doesn't appear

- You must be on a VIT page (`*.vit.ac.in`). The icon does nothing on other sites.
- Click the toolbar icon; the overlay starts hidden.
- After installing or updating the extension, reload the VTOP tab. A tab that was open before still has no extension scripts, or the old ones.
- Check `chrome://extensions` for an error on the FFCS NINJA card.

## "No open slot matches preference 1"

No row on the registration page had free seats **and** matched every part of that preference.

- **Check the spelling against VTOP.** Copy the faculty name from the registration page. Case and extra spaces don't matter, but dots and initials do.
- **Check the slot.** "Contains" `F1` matches `F1+TF1`; "Specific" needs the whole text, for example `F1+TF1`.
- **Check the seats.** Rows with 0 seats are skipped. If the only matching row is full, that's the answer; Seat Sniper can wait for it.
- **Check the course type.** For ETL, ELP and TH+LO a lab is needed too (`No open lab slot matches preference 1`).
- Add a broader fallback preference if any seat is acceptable.

## "Course not found in this category"

- The category is wrong, or VTOP lists the course under a different one. Open the category on VTOP and look for the course.
- The type is wrong. The course is found by code **and** type, so `CSE1001` as `ETL` doesn't match a `TH` row. For B.Tech pairs use `TH+LO`.

## "Category ... not found on VTOP"

The category text didn't match any option on the category page. Use the code (`PC`, `UC`, ...) or part of the label exactly as VTOP shows it. See [Course category](priorities.md#course-category).

## "Not registered" with a message from VTOP

Sometimes VTOP refuses a course before its registration page even opens, with a dialog on the course list, for example `Registration under grade improvement is not permitted now.` The extension presses OK, records VTOP's message as the reason and moves on to the next priority. Nothing in the extension can change that answer; register the course another way or remove it from the list.

## Rejected by VTOP

`Rejected: <VTOP's message>` means the selection was valid but VTOP refused it, most often:

- **Slot clash**: the slot overlaps a course you already have. Pick another slot, or delete the clashing course first.
- **Seats full**: someone else got the last seat between page load and Register. The next preference, if there is one, is tried automatically.
- **Already registered**: the course (or its pair) is already in your timetable.

## The run stops early

- **Stop after an unsuccessful priority** is on. Live Activity says so. Turn it off in Settings to continue past failures.
- **Seat Sniper keeps failing.** It doesn't give up on errors; after 5 failed checks in a row Discord says it is having trouble, with the page VTOP was on. Read the last error in Live Activity or the debug log.
- **Your VTOP session expired.** VTOP shows `Your session has expired!` with a Sign In button, or Live Activity says `VTOP signed you out`. With **Back to sign-in when signed out** on (the default), FFCS Ninja opens the sign-in page, signs in with Chrome's saved password and starts the run again (see [Signing in](how-it-works.md#signing-in-and-getting-to-the-course-categories)); without a saved password, sign in yourself and press START.
- **Signing in gave up.** Live Activity and Discord say `Could not sign in again` and why. A wrong password stops it at once: sign in yourself, let Chrome update the saved password, and turn Auto start on again. `Chrome did not let FFCS Ninja press Sign in`: close DevTools on that tab (or another extension that debugs it) and reload FFCS NINJA at `chrome://extensions`.
- **The page reloaded.** A run lives in the page, so a reload ends it. When the overlay opens again it says the run was interrupted, and so does Discord.

To see what happened while you were away: Settings, Debug, **Download** or **Send to Discord** (or `!log` in Discord). Each error line has the page VTOP was on.

## "VTOP request failed" / "VTOP not responding"

| Message | Meaning |
|---|---|
| `VTOP request failed (course list), retrying 1/3` | VTOP's server answered with an error (common during the rush). The click is repeated immediately. |
| `VTOP not responding (course list), retrying 1/3` | No answer and no error for 30 seconds. The click is repeated. |
| `Retrying CSE1001 from Home (1/3)` | The retries for one page ran out, or VTOP showed an unexpected page. The course is started again from Home. |
| `CSE1001 not registered: VTOP is stuck loading` | Even after three restarts from Home, VTOP didn't respond. |

On a very slow connection a single page load can take longer than 30 seconds, mainly the course list. The engine then repeats the click, which sends the same request again. See [Slow networks](how-it-works.md#slow-networks-and-throttling).

## A course shows as registered but you didn't see it happen

After a lost Register response, the engine reopens the course list. If VTOP lists the course as registered, it counts as registered. Check **View / Modify** on VTOP to be sure.

## Gmail OTP isn't filled in

- The setting is off: Settings > **Fill delete / modify OTP from Gmail**.
- **No Gmail tab is open**, or it is signed in to a different account. Open the right inbox in a tab. With several Google accounts, enter the address under **Gmail account**.
- **Conversation view is on** in Gmail, so newer OTP emails stack under older ones. Turn it off.
- **The Gmail tab was opened before the extension was installed or updated.** Reload the Gmail tab once.
- **The email was already read.** Without an open Gmail tab, the fallback feed only sees unread email.
- **The prefix doesn't match.** The code is only taken from an email that has the same prefix as the page. Request a new OTP if the page was reloaded.
- **Check** (next to the Gmail account in Settings) tells you which mailbox is connected and whether a Gmail tab is open.

You can always type the code yourself; the extension doesn't block the box.

## Discord messages don't arrive

- **Notifications** (Settings, Discord) is off, or the URL is wrong. Paste it and press **Test**: the line under the box says what Discord answered.
- The webhook was deleted in Discord, or the URL is incomplete.
- FFCS Mode only sends a start message, results and errors. The minute-by-minute messages are for Seat Sniper.

## No screenshot

- `reload FFCS NINJA at chrome://extensions`: Chrome is still running the old version of the extension. Press reload on FFCS NINJA there, then reload the VTOP page.
- `Another debugger is already attached to the tab`: another extension (or a DevTools-based tool) is debugging the VTOP tab. Press **Allow screenshots** in Settings, Discord, and keep the VTOP tab in front, or close the other tool.
- `Chrome took no screenshot in 10 s`: Chrome didn't draw the tab; try again.

## Discord commands get no answer

- Live Activity says `Discord commands not read:` and why:
  - `the bot token is wrong`: copy it again (Bot, Reset Token).
  - `the bot is not in the webhook's server`: ticking permissions in the developer portal only builds the invite link. Open the link from OAuth2, URL Generator (scope `bot`) and pick the server that has the webhook's channel.
  - `the bot cannot read the webhook's channel`: give its role View Channel and Read Message History in that channel. If it adds `(Discord: internal network error)`, Discord turned the bot away for looking like a browser: reload FFCS NINJA at `chrome://extensions` (versions from before this fix sent Chrome's User-Agent).
- `!ss` is ignored but `@YourBot ss` works: turn on **Message Content Intent** for the bot (see [Settings](settings.md#commands-from-discord)).
- The VTOP tab is closed. A VTOP tab behind another, minimized or with the screen asleep answers within about a minute (Chrome slows its timers).

## Attendance Reset

**The section isn't in the overlay.**

- It shows only in **SEAT SNIPER** mode. Switch the toggle at the top.
- It starts closed: look for **› ATTENDANCE RESET** below the priority list and click it.
- After updating the extension, reload FFCS NINJA at `chrome://extensions` and then reload the VTOP tab.

**The list is empty, or a course has no RESET.**

- Press **REFRESH** on a VTOP registration page, outside a run. The list is whatever View / Modify showed at the last read, and a REFRESH that can't read it empties the list: Live Activity says why (`Could not read your registered slots (...)`).
- A course without RESET is one VTOP shows no Delete button for in View / Modify. FFCS Ninja can't drop it either.
- RESET and REFRESH are greyed out while a run is going. Press STOP first.

**Live Activity says `CODE not dropped: ...`.** The course is still yours. The reason follows:

| Reason | What to do |
|---|---|
| `CODE is in none of VTOP's course lists` | VTOP doesn't offer the course in any category now, so it couldn't be registered again. Nothing was deleted |
| `the delete was cancelled on VTOP` | Cancel or No was pressed. Press RESET again when ready |
| `no code entered in 15 minutes` | Press RESET again; VTOP emails a new code |
| `VTOP said "..."` | VTOP's own words. Read them on the page |

**VTOP says the code should be 5 characters.** The box still waits: type the whole code and press Enter again.

**The course was dropped but isn't back yet.** Seat Sniper keeps checking until the same class is free again (someone took the seat in between, or VTOP is slow). Leave it running. Pressing STOP leaves the course dropped: register it yourself, or add it as a priority and start Seat Sniper.

**VTOP signed you out during a reset.** If the course was already dropped, FFCS Ninja signs in again (with **Back to sign-in when signed out** on and a password saved in Chrome) and takes that course back. If it wasn't dropped yet, Live Activity says `VTOP signed you out before CODE was dropped: it is still yours`: sign in and press RESET again.

## The CAPTCHA is wrong

The reader is right most of the time but not always. Correct the text before you sign in. If a new CAPTCHA image appears, it is read again.

## Still stuck

Open an issue on GitHub with:

- the Live Activity lines around the problem,
- the console lines (F12) from the same time,
- the course type and what the registration page showed (remove your name and registration number).
