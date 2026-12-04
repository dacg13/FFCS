# Settings

Open Settings with the gear icon at the top right of the overlay. It has five groups: Run, Speed, Gmail OTP, Discord and Debug. Everything saves as you change it (a text box when you leave it); **Done** closes the panel. The Gmail account box, and Discord's webhook, screenshot and bot token settings, appear once their group's switch is on.

The Run and Speed settings are sent with START, so they can't be changed during a run.

## Run

### Stop after an unsuccessful priority

**Off by default.** FFCS Mode only.

| Off | On |
|---|---|
| A course that isn't registered (clash, full, no matching slot, not found) is marked red and the run continues with the next priority. | The run ends at the first course that isn't registered. Live Activity shows `Stopped: "Stop after an unsuccessful priority" is on`. |

Turn it on when your later priorities only make sense if the earlier ones succeed, for example when priority 2 is planned around the slot priority 1 takes. Courses that are already registered don't count as unsuccessful.

### Seat Sniper order

**Priority 1 first by default.** Seat Sniper only.

| Priority 1 first | Loop all |
|---|---|
| Checks priority 1 until it is registered, then priority 2, and so on. | Checks every course in turn (1, 2, 3, 1, ...) and skips the ones already registered. |

Live Activity keeps a tally after each registration (`Registered so far: 2 of 3`). [How it works](how-it-works.md#seat-sniper) has the details.

### Skip slots that clash

**Off by default.** FFCS Mode and Seat Sniper. To check only some courses, leave it off and set their slot rule to **First free (no clash)** instead ([Configuring priorities](priorities.md#how-matching-works)); steps 1, 2 and 4 below then apply to those preferences.

VTOP only finds a clash after you press Register, so a clashing course costs a full round of page loads and comes back rejected. With this on, the extension checks first:

1. **When you switch it on, and again at START**, it reads the slot of every course you already have from VTOP's **View / Modify** page (`Your registered slots: F2+TF2 (BCSE301L), L7+L8 (BCSE301P)`). It does this in the background: it sends the same request VTOP's View / Modify button sends, but keeps the answer to itself, so the page you are on stays as it is and no loading screen appears. If that request can't be made on your VTOP, it opens View / Modify instead (`Opening View / Modify to read your slots`).
2. **Every course it registers** during the run adds its slots too.
3. **A course whose every preference names a taken slot is not opened at all**: `CSI3024 skipped: slot G2 is taken by CSI1003`. It counts as not registered, with that reason. In Seat Sniper it is dropped from the run.
4. **On a registration page**, rows in a taken slot don't match, so the first free slot that fits your preference is picked. For **ETL, ELP and TH+LO** the theory and the lab both have to be free: if every lab of the first matching class is taken, the next matching class is tried.

How slots are compared: a slot is read as its parts, so `A1+TA1` takes A1 and TA1, and `L31+L32` takes L31 and L32. Two parts clash when they are the same, or when a theory part and a lab part meet in VIT's weekly timetable: A1 (Monday 8:00 and Wednesday 9:00) meets the lab sessions L1+L2 and L13+L14, for example. The timetable is built into the extension (checked against the clash table of the [FFCS planner](https://github.com/praveenkumar2K06/ffcs-planner)). A preference's "Contains" or "Exactly" slot is read the same way (`G1` means the slot G1). Rules set to "First available" name no slot, so those courses are always opened and filtered on the page.

On top of the timetable, the check reads VTOP's own clash data: every slot row on a registration page carries a hidden list of slots (`clashSlots1` for theory, `clashSlots2` for lab), which the extension collects from each row it looks at, just like it collects your slots from View / Modify. A row whose list names a slot you have is passed over, and once a course registers, its list rules out the slots it names for the rest of the run. If VTOP's list doesn't cover a clash, it still comes back as `Rejected: ...` after Register and the next preference is tried as usual.

Live Activity says which slot ruled a course out and why: `CSI3024 skipped: slot G2 is taken by CSI1003`, or for a theory and a lab at the same hour `CSI3024 skipped: slot A1 meets L1 (BCSE301P)`. When every open slot of a preference is ruled out: `Every open slot for preference 1 clashes: A1+TA1 (A1 meets L1 (BCSE301P))`.

While the setting is on, the overlay shows a **Slots Taken** section with what the check knows: each slot with its course, and `this run` after the courses a run registered. It fills in when you switch the setting on, and **REFRESH** reads your slots again whenever you like (on a VTOP registration page, outside a run). START reads them again too: the list stays as it is until that read is done, and is replaced only when it succeeds. The list is kept in this browser, so it is still there after a reload.

### Back to sign-in when signed out

**On by default.** When VTOP shows its "Your session has expired!" page, or any page whose only way on is a **Sign In** button, the extension follows that button to the sign-in page (`VTOP signed you out: opening its sign-in page`). That page has the same address as the page before it, so it is recognised by its content.

If a run was going (or the engine saw `VTOP signed you out`), Auto start is also turned on. It signs in with Chrome's saved password, gets to the course categories and starts the run again in the same mode: see [Signing in](how-it-works.md#signing-in-and-getting-to-the-course-categories). Discord hears `Signing in again` instead of `interrupted`.

Turn it off to handle sign-outs yourself: the run then stops and says so, as before.

## Speed

All are **0 by default** (as fast as VTOP answers). The start line in Live Activity mentions them when they are set, for example `Seat Sniper started (2 courses, 300 ms between clicks, 2000 ms between checks, at most 20 checks a minute)`.

| Setting | Modes | What it does |
|---|---|---|
| Gap between clicks | Both | Waits this long (ms, up to 60000) before every click the extension makes: categories, Proceed, Go Back, Home, theory and lab slots, Register and the OK of VTOP's result dialog. Clicks are at least this far apart. |
| Pause after each registration | Both | Waits this long (ms, up to 60000) after every Register, whatever VTOP answered, before the next course or preference. Live Activity shows `Pausing 1000 ms after Register`. |
| Seat Sniper: wait between checks | Seat Sniper | Waits this long (ms, up to 60000) after each check ends before the next one starts. |
| Seat Sniper: checks per minute | Seat Sniper | At most this many checks start in a minute (up to 1000), evenly spaced: 20 means a check every 3 seconds at most, however quick each one is. |

Each gap adds up: a course takes about 6 to 8 clicks, so a 300 ms gap adds about 2 seconds per course. STOP ends a pause or a wait at once.

The two Seat Sniper settings work together: the next check starts once both allow it. With a 2000 ms wait and 20 checks a minute, a check that takes 0.5 s is followed by the next 3 s after it started (the minute's limit); one that takes 2 s, 4 s after it started (the wait). The first check after START, or after an attendance reset drops its course, never waits. A Seat Sniper check is one page load (about 60 ms) when nothing is open, so with both at 0 it checks several times a second; these settings slow it down if you'd rather VTOP saw fewer requests.

## Gmail OTP autofill

Deleting a course or modifying a slot on VTOP asks for an email OTP. The page shows the first part (for example `EZN - `) and VTOP emails you the full code. With this setting on, FFCS Ninja reads that email and fills in the rest.

It needs no API key and no Google Cloud project. It uses the Gmail account that is already signed in to your browser, and nothing about your account is stored in the code.

### Set it up

1. Sign in to Gmail in the same Chrome profile with your `@vitstudent.ac.in` account.
2. In Gmail, turn off **Conversation view**: Settings (gear) > See all settings > General > Conversation view off > Save. VTOP sends every OTP with the same subject; with Conversation view on, they stack into one thread.
3. Keep that Gmail inbox **open in a tab** while you delete or modify courses.
4. In the overlay's Settings, turn on **Fill delete / modify OTP from Gmail**.
5. Under **Gmail account**, enter the address if more than one Google account is signed in to Chrome. You can also enter the account number from Gmail's address bar (the `3` in `mail.google.com/mail/u/3/`).
6. Press **Check** next to the Gmail account. You should see:

   ```
   Connected to 21abc0001@vitstudent.ac.in. Gmail tab open: OTPs are read from it (fastest).
   ```

   Check only tests the connection. It never shows a code.

After updating the extension, reload the Gmail tab once, so it runs the new version.

### What happens on a Delete or Modify Slot page

1. The page appears with its OTP box. The extension reads the prefix next to the box (for example `EZN`).
2. It asks Gmail for an unread email whose subject contains **Course Delete OTP** or **Course Modify OTP** and that contains `EZN - ` followed by a 5-character code. Emails with other subjects are ignored, even if they contain the same pattern.
3. While it waits, the open Gmail tab presses Gmail's Refresh button (at most every 2 seconds), and the page checks again every second. When a new email arrives in the Gmail tab, the page is told immediately.
4. When the code is found, it is typed into the box and a note appears under it:

   ```
   Code filled from 21abc0001@vitstudent.ac.in: prefix EZN matches this page. Check it, then press the button.
   ```

5. You press **Confirm** or **Update**. The extension never does.

It keeps working across several deletes or modifies in a row; you don't need to press Check again.

### Notes under the OTP box

| Note | Meaning |
|---|---|
| `Checking <mailbox> for the OTP email with prefix EZN...` | Waiting for the email. |
| `Checking <mailbox> for prefix EZN. For the fastest, most reliable fill, keep <mailbox> open in a Gmail tab ...` | 15 seconds passed without an open Gmail tab. Open one. |
| `Gmail OTP: not signed in to Gmail as <address> in this browser. Still trying; ...` | The address in Settings isn't signed in to this Chrome profile. |
| `Gmail OTP: could not reach Gmail (...). Still trying; ...` | Network problem. You can type the code yourself at any time. |
| `Code filled from ...` | Done. Check the code and press the button. |

### Without an open Gmail tab

The extension falls back to Gmail's unread-mail feed. The feed is slower (it is read at most every 3 seconds), only lists **unread** email, and groups emails with the same subject into one entry that previews the **oldest** unread one. A newer OTP can stay hidden behind an older unread one, so keep Gmail open in a tab.

### Privacy

- Only emails with VTOP's two OTP subjects are looked at, and only the code after the page's prefix is passed to the VTOP page.
- Nothing is stored or sent anywhere else. See [Architecture](architecture.md#gmail-otp-autofill) for the exact flow.

## Discord notifications

Discord messages let you follow a run from your phone, which is most useful for long Seat Sniper runs.

### Set it up

1. In a Discord server you manage: **Server Settings > Integrations > Webhooks > New Webhook**, pick a channel, **Copy Webhook URL**. Video guide: https://www.youtube.com/watch?v=fKksxz2Gdnc
2. In the overlay's Settings, under Discord, turn on **Notifications** and paste the URL into **Webhook URL**. It is saved when you leave the box.
3. Press **Test**. A test message should appear in the channel, and the line under the box says whether Discord accepted it.

Treat the webhook URL like a password: anyone who has it can post in that channel. It is stored in Chrome's synced extension storage and the overlay keeps it out of reach of VTOP's page scripts.

### What gets sent

| Message | When | Mode |
|---|---|---|
| FFCS Mode started / Seat Sniper started | You press START. Lists your priorities in order | Both |
| Seat Sniper running | Every 60 seconds: each course checked in that minute and how its last check went, or that none ran | Seat Sniper |
| Seat open: CODE | A matching open seat is found, with slot, faculty, venue and seats. Once per seat | Seat Sniper |
| Registered: CODE | VTOP confirms a registration, with slot, faculty and VTOP's message | Both |
| CODE not registered | A course ends unregistered, with the reason and the page VTOP was on | Both |
| CODE dropped from Seat Sniper | A course can't be checked any more (for example it clashes with a slot you now have) | Seat Sniper |
| Seat Sniper is having trouble | 5 checks in a row failed or got stuck loading | Seat Sniper |
| Seat Sniper is checking normally again | A check worked after trouble | Seat Sniper |
| ... stopped: VTOP signed you out | VTOP's session expired. With Chrome's saved password it signs in and starts again by itself ([Auto start](how-it-works.md#signing-in-and-getting-to-the-course-categories)) | Both |
| ... finished / stopped | The run ended, with why and what was registered | Both |
| ... interrupted | The page reloaded or closed while a run was going (sent when the overlay opens again) | Both |

If the "Seat Sniper running" messages stop arriving, the browser, the tab or the computer has stopped; check it.

### Screenshots

**Screenshots with messages** (off by default) adds a screenshot of the VTOP tab to registrations, failures, warnings and stops. **Send a screenshot now** sends one straight away; so does Alt+Shift+S on the VTOP page (Option+Shift+S on Mac; change it at `chrome://extensions/shortcuts`).

Screenshots work whether or not the VTOP tab is the one showing, with the window minimized and with the screen asleep. The tab in front is captured quietly once you pressed **Allow screenshots** (it opens a page where Chrome asks for access to all sites, which Chrome requires before an extension may capture a tab at any time), or after the shortcut or the FFCS NINJA icon on that page. Any other screenshot is taken through Chrome's DevTools, and Chrome shows its "FFCS NINJA started debugging this browser" bar for a moment; don't press Cancel on it. The extension still runs only on VTOP and captures only the VTOP tab.

### Commands from Discord

With a bot token, you can ask from your phone. Type in the webhook's channel:

| Command | Answer |
|---|---|
| `!ss` | A screenshot of VTOP |
| `!status` | Whether a run is going, for how long, and what is registered |
| `!log` | The debug log as a file |
| `!help` | This list |

Mentioning the bot works too: `@YourBot ss`. Anything else in the channel is ignored. The VTOP tab must be open (it needn't be the one showing); it checks for commands every 5 seconds, or about once a minute when the tab is behind another, minimized or the screen is asleep, as Chrome slows such tabs. A command typed meanwhile is answered at the next check.

To get a bot token:

1. https://discord.com/developers/applications > **New Application** > **Bot** > **Reset Token**, copy it. On the same page turn on **Message Content Intent** (without it only `@YourBot ss` works, not `!ss`).
2. **OAuth2 > URL Generator**: tick `bot`, then the permissions **View Channels** and **Read Message History**. Open the URL and add the bot to your server.
3. Paste the token into **Bot token** in Settings, Discord (shown once **Notifications** is on).

The token is kept in this computer's extension storage only (not synced). Treat it like a password.

Discord allows only a few webhook messages per second, so messages are queued and sent one every 2.1 seconds. If Discord still asks the extension to slow down, it waits as long as Discord says and sends the message again.

## Debug

Every step the engine takes is recorded (the last 1500), with the page VTOP was on at each error. It survives page reloads.

- **Show every step in Live Activity**: also lists the steps there, not only the main events.
- **Copy**, **Download**, **Send to Discord**: the log as text, for an issue report or to read what happened while you were away.
- **Clear**: starts a fresh log.
