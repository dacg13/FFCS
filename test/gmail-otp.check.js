// Self-check for the background half of scripts/gmail-otp.js: open Gmail tab first, then Gmail's feed.
// Run: node test/gmail-otp.check.js   (no network: fetch and chrome.tabs are stubbed; the page half is in mock-vtop.html)
const assert = require('assert');
const path = require('path');

let listener = null;
let openTabs = [];          // Gmail tabs { id, url, title, reply }  reply: what its content script answers (Error: none loaded)
let vtopTabs = [];          // VTOP tabs { id }
const askedTabs = [];
const vtopQueries = [];
globalThis.chrome = {
    runtime: { onMessage: { addListener: fn => { listener = fn; } } },
    tabs: {
        // Gmail tabs are looked up by 'https://mail.google.com/*', VTOP tabs by a list of patterns
        query: async ({ url }) => {
            if (Array.isArray(url)) {
                vtopQueries.push(url);
                return vtopTabs;
            }
            return openTabs;
        },
        sendMessage: async (id, message) => {
            askedTabs.push({ id, message });
            const reply = [...openTabs, ...vtopTabs].find(tab => tab.id === id).reply;
            if (reply instanceof Error) throw reply;
            return reply;
        }
    }
};
// The feed is fetched at most every 3 s: a fake clock moves 5 s per request unless a test says otherwise
let clock = 1_800_000_000_000;
Date.now = () => clock;
let fetches = 0;
let lastUrl = null;
let nextResponse = null;
globalThis.fetch = async url => {
    fetches++;
    lastUrl = url;
    if (nextResponse instanceof Error) throw nextResponse;
    return nextResponse;
};
require(path.join(__dirname, '../scripts/gmail-otp.js'));

const ask = (message, { sameMoment = false } = {}) => new Promise(resolve => {
    if (!sameMoment) clock += 5000;
    const async = listener({ type: 'GMAIL_OTP', ...message }, {}, resolve);
    assert.strictEqual(async, true, 'listener must keep the channel open');
});
const feed = (entries, mailbox = '21abc0001@vitstudent.ac.in') => new Response(`<?xml version="1.0" encoding="UTF-8"?><feed version="0.3" xmlns="http://purl.org/atom/ns#"><title>Gmail - Inbox for ${mailbox}</title>${entries
    .map(([title, summary]) => `<entry><title>${title}</title><summary>${summary}</summary><issued>2026-10-28T10:00:00Z</issued></entry>`)
    .join('')}</feed>`, { status: 200 });
const inbox = () => feed([ // newest first
    ['Course Modify OTP', 'Dear Student, the OTP to modify the slot is JPH-7A0C5 &amp; valid for 5 minutes'],
    ['Your bank OTP', 'OTP JPH-12345 for your card. Do not share.'],
    ['Hostel mess menu', 'JPH-99999 is not in an OTP email and must not be used'],
    ['Course Delete OTP', 'Dear Student, the OTP to delete the course is EZN-48213'],
    ['Course Delete OTP', 'Dear Student, the OTP to delete the course is EZN-11111 (older)']
]);
const mailbox = '21abc0001@vitstudent.ac.in';
const subject = 'Winter Semester 2026-27 - Course Modify OTP';

(async () => {
    // ---- Open Gmail tab: asked first, the feed isn't fetched when it has the code ----
    openTabs = [
        { id: 1, url: 'https://mail.google.com/mail/u/3/#inbox', title: 'Inbox (12) - someone.else@gmail.com - Gmail', reply: { mailbox: 'someone.else@gmail.com', code: 'WRONG' } },
        { id: 2, url: 'https://mail.google.com/mail/u/8/#inbox', title: `Inbox (4,447) - ${mailbox} - Vellore Institute of Technology Mail`, reply: { mailbox, code: 'zQyb8' } }
    ];
    lastUrl = null;
    assert.deepStrictEqual(await ask({ account: mailbox, prefix: 'PFR', length: 5 }), { mailbox, code: 'zQyb8', gmailTab: true });
    assert.strictEqual(lastUrl, null, 'feed must not be fetched when the tab has the code');
    assert.deepStrictEqual(askedTabs.map(a => a.id), [2], "another account's Gmail tab is never asked");
    assert.deepStrictEqual(askedTabs[0].message, { type: 'GMAIL_TAB_OTP', prefix: 'PFR', length: 5 });

    // Account given as an index (/mail/u/8/)
    askedTabs.length = 0;
    assert.strictEqual((await ask({ account: '8', prefix: 'PFR', length: 5 })).code, 'zQyb8');
    assert.deepStrictEqual(askedTabs.map(a => a.id), [2]);

    // The tab doesn't have it yet: the feed is tried too, and the page is told a Gmail tab is open
    openTabs = [{ id: 2, url: 'https://mail.google.com/mail/u/8/#inbox', title: `Inbox - ${mailbox}`, reply: { mailbox, code: null } }];
    nextResponse = feed([]);
    assert.deepStrictEqual(await ask({ account: mailbox, prefix: 'PFR', length: 5 }), { mailbox, code: null, otpEmails: 0, prefixes: [], gmailTab: true });

    // A Gmail tab opened before the extension loaded has no content script: ignored, feed used
    openTabs = [{ id: 2, url: 'https://mail.google.com/mail/u/8/#inbox', title: `Inbox - ${mailbox}`, reply: new Error('Receiving end does not exist') }];
    nextResponse = feed([[subject, 'Dear Student (21ABC0001), OTP to modify the course STS4022 is PFR - zQyb8 for Winter Semester 2026-27.']]);
    assert.deepStrictEqual(await ask({ account: mailbox, prefix: 'PFR', length: 5 }), { mailbox, code: 'zQyb8', gmailTab: false });

    // ---- Feed only (no Gmail tab open) ----
    openTabs = [];

    // The code after the page's prefix, from the newest OTP email that has it
    nextResponse = inbox();
    assert.deepStrictEqual(await ask({ account: mailbox, prefix: 'EZN', length: 5 }), { mailbox, code: '48213', gmailTab: false });
    assert.strictEqual(lastUrl, `https://mail.google.com/mail/u/${mailbox}/feed/atom`);

    // Modify-slot prefix, letters in the code, entities decoded; no account set: first signed-in account
    nextResponse = inbox();
    assert.deepStrictEqual(await ask({ account: '', prefix: 'JPH', length: 5 }), { mailbox, code: '7A0C5', gmailTab: false });
    assert.strictEqual(lastUrl, 'https://mail.google.com/mail/u/0/feed/atom');

    // Not visible: no code; the page gets the count and the prefixes the feed shows (never codes)
    nextResponse = inbox();
    assert.deepStrictEqual(await ask({ account: '', prefix: 'QRS', length: 5 }),
        { mailbox, code: null, otpEmails: 3, prefixes: ['JPH', 'EZN', 'EZN'], gmailTab: false });
    // Wrong length (page wants 6 characters) is not a match
    nextResponse = inbox();
    assert.strictEqual((await ask({ account: '', prefix: 'EZN', length: 6 })).code, null);
    // Only VTOP's two OTP subjects count: a bank OTP email with "JPH-12345" is never used
    nextResponse = feed([['Your bank OTP', 'OTP JPH-12345 for your card.']]);
    assert.strictEqual((await ask({ account: '', prefix: 'JPH', length: 5 })).code, null);

    // Feed groups same-subject emails: its one preview can be an older OTP (seen live: JPH shown, PFR hidden)
    nextResponse = feed([[subject, 'Dear Student (21ABC0001), OTP to modify the course STS4022 is JPH - ehXzQ for Winter Semester 2026-27.']]);
    assert.deepStrictEqual(await ask({ account: '', prefix: 'PFR', length: 5 }),
        { mailbox, code: null, otpEmails: 1, prefixes: ['JPH'], gmailTab: false });

    // Settings "Check Gmail" (no prefix): mailbox, count, prefixes, whether a Gmail tab is open; never codes
    nextResponse = inbox();
    const check = await ask({ account: '' });
    assert.deepStrictEqual(check, { mailbox, otpEmails: 3, prefixes: ['JPH', 'EZN', 'EZN'], gmailTab: false });
    assert.ok(!/7A0C5|48213/.test(JSON.stringify(check)), 'Check Gmail must not return codes');

    // Signed out (401) or Gmail's sign-in page instead of the feed
    nextResponse = new Response('Unauthorized', { status: 401 });
    assert.deepStrictEqual(await ask({ account: 'x@vitstudent.ac.in', prefix: 'EZN', length: 5 }),
        { error: 'not signed in to Gmail as x@vitstudent.ac.in in this browser', gmailTab: false });
    nextResponse = new Response('<html>Choose an account</html>', { status: 200 });
    assert.ok((await ask({ account: '', prefix: 'EZN' })).error.startsWith('not signed in'));

    // Network trouble
    nextResponse = new Error('offline');
    assert.deepStrictEqual(await ask({ account: '', prefix: 'EZN' }), { error: 'could not reach Gmail (offline)', gmailTab: false });

    // The feed is fetched at most every 3 s per account; the open Gmail tab is still asked every time
    openTabs = [{ id: 2, url: 'https://mail.google.com/mail/u/8/#inbox', title: `Inbox - ${mailbox}`, reply: { mailbox, code: null } }];
    askedTabs.length = 0;
    nextResponse = inbox();
    fetches = 0;
    await ask({ account: mailbox, prefix: 'QRS', length: 5 });
    nextResponse = inbox();
    await ask({ account: mailbox, prefix: 'QRS', length: 5 }, { sameMoment: true });
    assert.strictEqual(fetches, 1, 'second request within 3 s must reuse the feed');
    assert.strictEqual(askedTabs.length, 2, 'the Gmail tab is asked on every request');
    openTabs = [];

    // A Gmail tab reports a new OTP row: every VTOP tab is told to check now (a tab without the script is skipped)
    vtopTabs = [{ id: 10, reply: undefined }, { id: 11, reply: new Error('Receiving end does not exist') }];
    askedTabs.length = 0;
    assert.strictEqual(listener({ type: 'GMAIL_OTP_ROWS_CHANGED' }, {}, () => {}), false);
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.deepStrictEqual(vtopQueries.at(-1), ['*://*.vit.ac.in/*', '*://localhost/*', '*://127.0.0.1/*']);
    assert.deepStrictEqual(askedTabs, [{ id: 10, message: { type: 'GMAIL_OTP_NUDGE' } }, { id: 11, message: { type: 'GMAIL_OTP_NUDGE' } }]);
    vtopTabs = [];

    // A malformed account never becomes part of a URL
    lastUrl = null;
    assert.ok((await ask({ account: 'evil/../path', prefix: 'EZN' })).error);
    assert.strictEqual(lastUrl, null);

    console.log('gmail-otp background: all checks passed');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
