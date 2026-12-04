// FFCS Automater - Background Script

// Gmail OTP autofill for the delete / modify-slot pages: reads the code from Gmail (see the file for details)
importScripts('scripts/gmail-otp.js');

// Listen for extension icon click
chrome.action.onClicked.addListener((tab) => {
    // Send message to content script to toggle overlay
    chrome.tabs.sendMessage(tab.id, { action: "toggle_overlay" })
        .catch(err => {
            console.log("Error sending toggle message (content script might not be ready):", err);
        });
});

// Alt+Shift+S (chrome://extensions/shortcuts): a screenshot of this tab to Discord, sent by the tab's overlay.
// Using the shortcut (like clicking the icon) also grants activeTab, which screenshots need (see CAPTURE_TAB)
chrome.commands.onCommand.addListener((command, tab) => {
    if (command === 'send-screenshot' && tab?.id) {
        chrome.tabs.sendMessage(tab.id, { action: 'sendScreenshot' }).catch(() => {});
    }
});

const within = (promise, ms, why) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(why)), ms))]);

// A screenshot of the sender's tab, for a Discord message. The quiet way is captureVisibleTab (with the optional
// <all_urls> permission, granted once on overlay/allow-screenshots.html, or activeTab after the toolbar icon or the
// shortcut), but it shows what the window shows: only the tab in front, and only while Chrome draws the window (it
// waits, minimized or with the display asleep). Otherwise DevTools' own screenshot, which draws the tab for itself
async function captureTab(tabId) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.active) {
        try {
            return { dataUrl: await within(chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 70 }), 3000, 'no window') };
        } catch {} // DevTools' screenshot below
    }
    try {
        return { dataUrl: await within(debuggerScreenshot(tabId), 10000, 'Chrome took no screenshot in 10 s') };
    } catch (error) {
        return { error: error.message };
    }
}

// Chrome shows its "started debugging this browser" bar while attached (a moment)
async function debuggerScreenshot(tabId) {
    const target = { tabId };
    await chrome.debugger.attach(target, '1.3');
    try {
        const { data } = await chrome.debugger.sendCommand(target, 'Page.captureScreenshot', { format: 'jpeg', quality: 70 });
        return `data:image/jpeg;base64,${data}`;
    } finally {
        await chrome.debugger.detach(target).catch(() => {});
    }
}

// Discord commands (!ss, !status, !log): the overlay of every VTOP tab asks every few seconds (a background tab about
// once a minute, as Chrome slows its timers). The bot reads the webhook's channel (the webhook URL tells which); each
// new message goes to one tab only. Where reading got to is kept in session storage: Chrome stops this worker when it
// is idle (between a background tab's asks), and a fresh start would skip what was typed meanwhile
const discordChannel = { webhook: '', id: '', guild: '', after: '' };
// Discord refuses a bot token sent with a browser's User-Agent (403, code 40333 "internal network error") and fetch
// cannot change that header, so a rule does, for this service worker's own requests only
chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [1], addRules: [{ id: 1,
    action: { type: 'modifyHeaders', requestHeaders: [{ header: 'user-agent', operation: 'set', value: 'DiscordBot (https://github.com/ffcsninja/ffcsninja, 2.5.0)' }] },
    condition: { urlFilter: '|https://discord.com/api/', tabIds: [chrome.tabs.TAB_ID_NONE], initiatorDomains: [chrome.runtime.id] } }] });
async function discordCommands({ token, webhook }) {
    if (discordChannel.webhook !== webhook) {
        Object.assign(discordChannel, (await chrome.storage.session.get('discordChannel')).discordChannel);
    }
    if (discordChannel.webhook !== webhook) {
        const hook = await fetch(webhook).then(response => response.json()).catch(() => ({}));
        if (!hook.channel_id) return { error: 'the webhook URL did not answer' };
        // Older messages are not commands: start after a Discord message id (snowflake) made from the current time
        Object.assign(discordChannel, { webhook, id: hook.channel_id, guild: hook.guild_id, after: String((BigInt(Date.now()) - 1420070400000n) << 22n) });
        await chrome.storage.session.set({ discordChannel });
    }
    const response = await fetch(`https://discord.com/api/v10/channels/${discordChannel.id}/messages?limit=20&after=${discordChannel.after}`,
        { headers: { Authorization: `Bot ${token}` } });
    if (response.status === 401) return { error: 'the bot token is wrong' };
    if (response.status === 403) return { error: await noAccessReason(token, response) };
    if (!response.ok) return { error: `Discord answered HTTP ${response.status}` };
    // Two tabs asking at once get the same messages back: only the first to get here hands them out
    const fresh = (await response.json()).filter(message => BigInt(message.id) > BigInt(discordChannel.after));
    if (fresh.length) {
        discordChannel.after = fresh.map(message => BigInt(message.id)).reduce((a, b) => (a > b ? a : b)).toString();
        await chrome.storage.session.set({ discordChannel });
    }
    return { commands: fresh.filter(message => !message.author?.bot && !message.webhook_id).map(message => message.content) };
}

// A 403 is usually a bot that was never added to the webhook's server (ticking permissions in the developer portal
// only builds the invite link): ask Discord which servers the bot is in
async function noAccessReason(token, response) {
    const said = (await response.json().catch(() => ({}))).message || 'no access';
    const guilds = await fetch('https://discord.com/api/v10/users/@me/guilds', { headers: { Authorization: `Bot ${token}` } })
        .then(reply => reply.json()).catch(() => null);
    if (Array.isArray(guilds) && !guilds.some(guild => guild.id === discordChannel.guild)) {
        return `the bot is not in the webhook's server (it is in ${guilds.length}). Open its invite link (OAuth2, URL Generator, scope "bot") and pick that server`;
    }
    return `the bot cannot read the webhook's channel (Discord: ${said}). Give it View Channel and Read Message History there`;
}

// A real click, for VTOP's Sign in: Chrome shows its autofilled username and password but keeps them from the page's
// scripts (so VTOP's validateLogin sees empty boxes) until the user clicks or types, and a click sent through the
// debugger counts as one. Chrome shows its "started debugging this browser" bar while attached
async function trustedClick(tabId, x, y) {
    const target = { tabId };
    await chrome.debugger.attach(target, '1.3');
    try {
        for (const type of ['mousePressed', 'mouseReleased']) {
            await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
        }
    } finally {
        await chrome.debugger.detach(target).catch(() => {});
    }
    return { ok: true };
}

// Generic Message Relay
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === 'CAPTURE_TAB' && sender.tab?.id) {
        captureTab(sender.tab.id).then(sendResponse, error => sendResponse({ error: error.message }));
        return true; // answered asynchronously
    }
    if (message.type === 'TRUSTED_CLICK' && sender.tab?.id) {
        trustedClick(sender.tab.id, message.x, message.y).then(sendResponse, error => sendResponse({ error: error.message }));
        return true;
    }
    if (message.type === 'DISCORD_COMMANDS' && sender.tab) {
        discordCommands(message).then(sendResponse, error => sendResponse({ error: error.message }));
        return true;
    }
    // Chrome asks for a permission only from an extension page
    if (message.type === 'ALLOW_SCREENSHOTS') {
        chrome.tabs.create({ url: chrome.runtime.getURL('overlay/allow-screenshots.html') });
        return false;
    }

    // Relay specific actions from automator.js
    if (message.action === 'activityLog' || message.action === 'automationStopped' || message.type === 'status') {
        if (sender.tab && sender.tab.id) {
            chrome.tabs.sendMessage(sender.tab.id, message);
        }
    }
    // If message is meant for relay to active tab (from overlay)
    else if (message.type === 'RELAY_TO_CONTENT') {
        if (sender.tab && sender.tab.id) {
            chrome.tabs.sendMessage(sender.tab.id, message.payload);
        } else {
            chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
                if (tabs[0]) {
                    chrome.tabs.sendMessage(tabs[0].id, message.payload);
                }
            });
        }
    }
});

