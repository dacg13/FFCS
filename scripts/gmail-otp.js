// FFCS Ninja - Gmail OTP autofill for VTOP's "Delete Registered Course(s)" and "Modify Slot" pages
//
// VTOP emails a one-time code (subject "... Course Delete OTP" / "... Course Modify OTP") and shows its prefix on
// the page ("EZN - "). This file fills in the rest of the code from Gmail, with the Google account already
// signed in to this browser: no API key. Turned on in the overlay's Settings.
//
// It runs in three places:
//  - background service worker (imported by background.js): asks an open Gmail tab for the code first, then
//    falls back to Gmail's unread-mail feed. Only the code after the page's prefix is passed on.
//  - Gmail tab (content script on mail.google.com): answers from Gmail's own inbox list, which shows every
//    email separately. While VTOP is waiting it presses Gmail's Refresh so new mail shows up at once, and it
//    reports each new OTP row immediately, so the waiting page fills without waiting for its next check.
//    (The feed can't do this: it groups VTOP's OTPs, same subject, into one conversation and previews only
//    its oldest unread email.)
//  - VTOP page (content script): whenever an OTP box appears, asks for that code until it arrives and fills
//    it in. It never presses Confirm / Update.

(() => {
    // Subjects of VTOP's OTP emails ("Winter Semester 2026-27 - Course Modify OTP", "Fwd: ..." all match)
    const VTOP_OTP_SUBJECT = /course (delete|modify) otp/i;
    // Background: the feed is a network request, fetched at most this often per account (pages ask every second)
    const FEED_MIN_MS = 3000;
    let feedCache = null; // { who, time, result }
    // Background: VTOP tabs to tell "a new OTP email is in" (the manifest's VTOP content-script matches)
    const VTOP_TABS = ['*://*.vit.ac.in/*', '*://localhost/*', '*://127.0.0.1/*'];

    if (typeof document === 'undefined') {
        // ---- Background service worker ----
        chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
            if (message?.type === 'GMAIL_OTP_ROWS_CHANGED') {
                nudgeVtopTabs();
                return false;
            }
            if (message?.type !== 'GMAIL_OTP') return false;
            findOtp(message).then(sendResponse);
            return true; // async response
        });
        return;
    }

    if (location.hostname === 'mail.google.com') {
        // ---- Gmail tab ----
        const REFRESH_MIN_MS = 2000;
        let lastRefresh = 0;

        chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
            if (message?.type !== 'GMAIL_TAB_OTP') return false;
            const reply = findOtpInGmailTab(message);
            // A VTOP page is waiting and the email isn't here yet: make Gmail fetch new mail now
            if (message.prefix && !reply.code && Date.now() - lastRefresh > REFRESH_MIN_MS) {
                lastRefresh = Date.now();
                pressGmailRefresh();
            }
            sendResponse(reply);
            return false;
        });

        // Report a new VTOP OTP row the moment Gmail shows it. Gmail's page changes constantly, so rows are
        // scanned at most every 200 ms (straight away after a quiet spell, then once more at the end)
        let signature = '';
        let lastScan = 0;
        let trailingScan = null;
        const scan = () => {
            lastScan = Date.now();
            const rows = otpRowTexts();
            const next = `${rows.length}|${rows[0] || ''}`;
            if (next === signature) return;
            signature = next;
            try {
                chrome.runtime.sendMessage({ type: 'GMAIL_OTP_ROWS_CHANGED' }).catch(() => {});
            } catch {
                // extension was updated: this old copy can't talk to it any more
            }
        };
        new MutationObserver(() => {
            if (Date.now() - lastScan > 200) scan();
            else if (!trailingScan) trailingScan = setTimeout(() => { trailingScan = null; scan(); }, 200);
        }).observe(document.body, { childList: true, subtree: true });
        return;
    }

    // ---- VTOP page ----
    const OTP_INPUTS = '#DeleteConfirmation #mailOTP:not([type="hidden"]), #ModifySlot #mailOTP:not([type="hidden"])';
    const POLL_MS = 1000;
    // Without an open Gmail tab only the feed is left, which hides newer OTPs behind older unread ones;
    // if nothing turns up for this long, suggest opening Gmail
    const HINT_MS = 15000;
    let watchedInput = null;
    // A Gmail tab just showed a new OTP email: check now instead of at the next poll
    let nudged = false;
    let wake = null;

    chrome.runtime.onMessage.addListener(message => {
        if (message?.type === 'GMAIL_OTP_NUDGE') {
            nudged = true;
            wake?.();
        }
        return false;
    });

    new MutationObserver(watchForOtpBox).observe(document.documentElement, { childList: true, subtree: true });
    watchForOtpBox();

    function watchForOtpBox() {
        const input = document.querySelector(OTP_INPUTS);
        if (!input || input === watchedInput) return;
        watchedInput = input;
        fillFromGmail(input);
    }

    // Runs as long as this OTP box is on screen and empty. Settings are read every round, so turning the
    // feature on, changing the account or signing in to Gmail takes effect without pressing anything.
    async function fillFromGmail(input) {
        // The prefix is the first text in the OTP row: "EZN - " -> "EZN"
        const prefix = input.closest('tr')?.querySelector('span')?.textContent.replace(/[\s\-–:]+$/, '').trim();
        const length = input.maxLength > 0 ? input.maxLength : 0;
        const started = Date.now();

        while (input.isConnected && !input.value.trim()) {
            nudged = false;
            const { gmailOtpEnabled, gmailOtpAccount = '' } = await chrome.storage.sync.get(['gmailOtpEnabled', 'gmailOtpAccount']);

            if (!gmailOtpEnabled) {
                showStatus(input, '');
            } else if (!prefix) {
                showStatus(input, 'Gmail OTP: could not read the code prefix on this page. Type the code.');
                return;
            } else {
                const reply = await chrome.runtime.sendMessage({ type: 'GMAIL_OTP', account: gmailOtpAccount, prefix, length })
                    .catch(() => null);
                if (!input.isConnected || input.value.trim()) break;

                const mailbox = reply?.mailbox || gmailOtpAccount || 'Gmail';
                if (reply?.code) {
                    input.value = reply.code;
                    input.dispatchEvent(new Event('input', { bubbles: true }));
                    input.dispatchEvent(new Event('change', { bubbles: true }));
                    showStatus(input, `Code filled from ${mailbox}: prefix ${prefix} matches this page. Check it, then press the button.`);
                    return;
                }
                const slow = !reply?.gmailTab && Date.now() - started > HINT_MS;
                showStatus(input, reply?.error
                    ? `Gmail OTP: ${reply.error}. Still trying; you can also type the code.`
                    : slow
                        ? `Checking ${mailbox} for prefix ${prefix}. For the fastest, most reliable fill, keep ${mailbox} ` +
                          'open in a Gmail tab (Conversation view off): Gmail\'s feed hides newer OTPs behind older unread ones.'
                        : `Checking ${mailbox} for the OTP email with prefix ${prefix}...`);
            }

            // Next check after POLL_MS, or right away when a Gmail tab reports a new OTP email
            if (!nudged) await new Promise(resolve => { wake = resolve; setTimeout(resolve, POLL_MS); });
            wake = null;
        }
        if (input.isConnected) showStatus(input, ''); // typed by hand: leave it alone
    }

    function showStatus(input, text) {
        let note = document.getElementById('ffcs-otp-status');
        if (!note) {
            if (!text) return;
            note = document.createElement('div');
            note.id = 'ffcs-otp-status';
            note.style.cssText = 'margin-top:6px;padding:4px 8px;border-radius:4px;font-size:13px;font-weight:normal;background:#fff;color:#095988;text-align:left;';
            input.after(note);
        }
        note.textContent = text;
        note.style.display = text ? 'block' : 'none';
    }

    // ---- shared ----

    // The code after `prefix` in the first text that has it ("EZN-48213", "PFR - zQyb8", "EZN48213"), or null
    function codeAfterPrefix(texts, prefix, length) {
        const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const pattern = new RegExp(`${escaped}\\s*[-–:]?\\s*([A-Za-z0-9]${length ? `{${length}}` : '+'})(?![A-Za-z0-9])`, 'i');
        for (const text of texts) {
            const match = text.match(pattern);
            if (match) return match[1];
        }
        return null;
    }

    // ---- Gmail tab helpers ----
    // Gmail's page structure (row "tr.zA", subject "h2.hP", Refresh "[act='20']") is not an API; if it changes,
    // the feed still works.

    // Text of the inbox rows with a VTOP OTP subject, newest first
    function otpRowTexts() {
        return Array.from(document.querySelectorAll('tr.zA'), row => row.textContent)
            .filter(text => VTOP_OTP_SUBJECT.test(text));
    }

    // { mailbox, code } from this Gmail tab: inbox rows and any opened email, VTOP OTP subjects only
    function findOtpInGmailTab({ prefix, length }) {
        const mailbox = document.title.match(/[\w.+-]+@[\w.-]+/)?.[0] || '';
        const texts = otpRowTexts();
        for (const subject of document.querySelectorAll('h2.hP')) {
            if (VTOP_OTP_SUBJECT.test(subject.textContent)) {
                texts.push(subject.closest('[role="main"]')?.textContent || '');
            }
        }
        return { mailbox, code: prefix ? codeAfterPrefix(texts, prefix, length) : null };
    }

    // Gmail's own Refresh button in the inbox toolbar (fetches new mail; nothing else changes)
    function pressGmailRefresh() {
        const button = Array.from(document.querySelectorAll('[act="20"], [data-tooltip="Refresh"], [aria-label="Refresh"]'))
            .find(element => element.getClientRects().length > 0);
        if (!button) return;
        for (const type of ['mousedown', 'mouseup', 'click']) {
            button.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
        }
    }

    // ---- background helpers ----

    /**
     * { mailbox, code, gmailTab } for the code that follows `prefix` (`length` characters when given) in a VTOP
     * OTP email, code null if not found yet; gmailTab: whether an open Gmail tab for this account was asked.
     * From the feed only: { otpEmails, prefixes } (unread VTOP OTP emails it shows, newest first; never codes).
     * Without a prefix (Settings "Check Gmail"): { mailbox, otpEmails, prefixes, gmailTab }.
     * Errors: { error } — the page keeps retrying, e.g. until you sign in to Gmail.
     */
    async function findOtp({ account, prefix, length }) {
        const who = (account || '').trim();
        if (who && !/^[\w.+-]+@[\w.-]+$|^\d+$/.test(who)) {
            return { error: 'the Gmail account in Settings is not a valid address' };
        }

        // 1) An open Gmail tab of this account: sees every email as soon as Gmail has it
        const tabReplies = await askGmailTabs(who, prefix, length);
        const gmailTab = tabReplies.length > 0;
        const fromTab = tabReplies.find(reply => reply.code);
        if (fromTab) return { mailbox: fromTab.mailbox || who, code: fromTab.code, gmailTab };

        // 2) Gmail's unread-mail feed
        const feed = await readFeed(who);
        if (feed.error) return { error: feed.error, gmailTab };
        const mailbox = feed.mailbox || tabReplies[0]?.mailbox || who;
        // Prefixes of the OTP emails the feed shows ("... is PFR - zQyb8 ..." -> "PFR"), newest first; never codes
        const prefixes = feed.otpEmails.map(email => email.match(/\b([A-Z]{2,6}) ?[-–] ?[A-Za-z0-9]{3,10}\b/)?.[1]).filter(Boolean);
        if (!prefix) return { mailbox, otpEmails: feed.otpEmails.length, prefixes, gmailTab };

        const code = codeAfterPrefix(feed.otpEmails, prefix, length);
        if (code) return { mailbox, code, gmailTab };
        // Not (yet) visible: still on its way, already opened (read), or behind an older unread OTP
        return { mailbox, code: null, otpEmails: feed.otpEmails.length, prefixes, gmailTab };
    }

    // Replies ({ mailbox, code }) from the open Gmail tabs of this account (email in the tab title, or /u/<index>/)
    async function askGmailTabs(who, prefix, length) {
        const tabs = await chrome.tabs.query({ url: 'https://mail.google.com/*' });
        const ofAccount = tabs.filter(tab => !who || (/^\d+$/.test(who)
            ? (tab.url || '').includes(`/mail/u/${who}/`)
            : (tab.title || '').toLowerCase().includes(who.toLowerCase())));
        const replies = await Promise.all(ofAccount.map(tab =>
            chrome.tabs.sendMessage(tab.id, { type: 'GMAIL_TAB_OTP', prefix, length }).catch(() => null)));
        return replies.filter(Boolean); // tabs opened before the extension loaded don't answer until reloaded
    }

    // A Gmail tab showed a new VTOP OTP row: tell VTOP tabs, so a waiting OTP box checks now
    async function nudgeVtopTabs() {
        const tabs = await chrome.tabs.query({ url: VTOP_TABS });
        for (const tab of tabs) {
            chrome.tabs.sendMessage(tab.id, { type: 'GMAIL_OTP_NUDGE' }).catch(() => {});
        }
    }

    // { mailbox, otpEmails } (texts of unread VTOP OTP emails, newest first) or { error }; at most every FEED_MIN_MS
    async function readFeed(who) {
        if (feedCache?.who === who && Date.now() - feedCache.time < FEED_MIN_MS) return feedCache.result;

        let result;
        try {
            // /mail/u/<email or index>/ picks the account when several are signed in
            const response = await fetch(`https://mail.google.com/mail/u/${who || '0'}/feed/atom`, {
                credentials: 'include',
                cache: 'no-store'
            });
            const text = response.ok ? await response.text() : '';
            if (!response.ok || !text.includes('<feed')) {
                // Signed out (or that account isn't signed in): 401, or a sign-in page instead of the feed
                result = { error: `not signed in to Gmail${who ? ` as ${who}` : ''} in this browser` };
            } else {
                // The feed's own title names the mailbox: "Gmail - Inbox for name@vitstudent.ac.in"
                const feedTitle = decodeXml(text.split('<entry>')[0].match(/<title>([\s\S]*?)<\/title>/)?.[1] || '');
                const otpEmails = [];
                for (const [, entry] of text.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
                    const field = name => decodeXml(entry.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1] || '');
                    const title = field('title');
                    if (VTOP_OTP_SUBJECT.test(title)) otpEmails.push(`${title} ${field('summary')}`);
                }
                result = { mailbox: feedTitle.match(/[\w.+-]+@[\w.-]+/)?.[0] || who, otpEmails };
            }
        } catch (error) {
            result = { error: `could not reach Gmail (${error.message})` };
        }

        feedCache = { who, time: Date.now(), result };
        return result;
    }

    function decodeXml(value) {
        return value
            .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
            .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
            .replace(/&amp;/g, '&')
            .trim();
    }
})();
