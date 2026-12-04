// node test/background.check.js: background.js (service worker) with chrome.* and fetch stubbed
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let onMessage, onCommand, onClicked;
const tabMessages = [];   // [tabId, message] sent to content scripts
const created = [];       // tabs opened
let tabs = {};            // id -> { active, windowId }
let capture = async () => 'data:image/jpeg;base64,AAAA';
let sessionRules;
const debugged = []; // chrome.debugger calls
let debuggerFails = '';
const store = {}; // chrome.storage.session: outlives the worker
global.importScripts = () => {};
global.chrome = {
    action: { onClicked: { addListener: l => { onClicked = l; } } },
    commands: { onCommand: { addListener: l => { onCommand = l; } } },
    declarativeNetRequest: { updateSessionRules: async options => { sessionRules = options; } },
    debugger: {
        attach: async (target, version) => { if (debuggerFails) throw new Error(debuggerFails); debugged.push(['attach', target.tabId, version]); },
        sendCommand: async (target, method, params) => {
            debugged.push(method === 'Page.captureScreenshot' ? [method, target.tabId] : [method, target.tabId, params.type, params.x, params.y, params.button]);
            return method === 'Page.captureScreenshot' ? { data: 'BBBB' } : {};
        },
        detach: async target => debugged.push(['detach', target.tabId])
    },
    storage: { session: { get: async key => ({ [key]: store[key] }), set: async values => Object.assign(store, structuredClone(values)) } },
    runtime: { id: 'ffcs', onMessage: { addListener: l => { onMessage = l; } }, getURL: file => `chrome-extension://ffcs/${file}` },
    tabs: {
        TAB_ID_NONE: -1,
        sendMessage: (id, message) => { tabMessages.push([id, message]); return Promise.resolve(); },
        get: async id => tabs[id],
        query: (query, callback) => callback(Object.entries(tabs).filter(([, tab]) => tab.active).map(([id]) => ({ id: Number(id) }))),
        create: options => created.push(options.url),
        captureVisibleTab: (...args) => capture(...args)
    }
};

const now = BigInt(Date.now());
const id = msAgo => String((now - BigInt(msAgo) - 1420070400000n) << 22n);
let messages = [];
const requests = [];
global.fetch = async (url, options) => {
    requests.push({ url, auth: options?.headers?.Authorization });
    if (url.includes('/webhooks/')) return { json: async () => ({ channel_id: '42', guild_id: '7' }) };
    if (options.headers.Authorization === 'Bot outsider') {
        return url.endsWith('/users/@me/guilds')
            ? { json: async () => [{ id: '99' }] }
            : { ok: false, status: 403, json: async () => ({ message: 'Missing Access', code: 50001 }) };
    }
    if (options.headers.Authorization === 'Bot member') {
        return url.endsWith('/users/@me/guilds')
            ? { json: async () => [{ id: '7' }] }
            : { ok: false, status: 403, json: async () => ({ message: 'Missing Access', code: 50001 }) };
    }
    if (options.headers.Authorization !== 'Bot good') return { ok: false, status: 401 };
    const after = BigInt(new URL(url).searchParams.get('after'));
    return { ok: true, json: async () => messages.filter(m => BigInt(m.id) > after) };
};
const startWorker = () => eval(fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8'));
startWorker();

// What the listener answers (undefined when it doesn't answer)
const call = (message, sender) => new Promise(resolve => {
    const async = onMessage(message, sender, resolve);
    if (async !== true) setTimeout(() => resolve(undefined), 20);
});
const ask = (token, active = true) => call({ type: 'DISCORD_COMMANDS', token, webhook: 'https://discord.com/api/webhooks/1/x' }, { tab: { id: 1, active } });

(async () => {
    // ---- Discord sees a bot, not a browser: the User-Agent rule covers this worker's API requests only ----
    const [rule] = sessionRules.addRules;
    assert.deepStrictEqual(sessionRules.removeRuleIds, [rule.id]);
    assert.match(rule.action.requestHeaders.find(h => h.header === 'user-agent' && h.operation === 'set').value, /^DiscordBot \(https:\/\/\S+, [\d.]+\)$/);
    assert.deepStrictEqual([rule.condition.urlFilter, rule.condition.tabIds, rule.condition.initiatorDomains], ['|https://discord.com/api/', [-1], ['ffcs']]);

    // ---- A real click for Sign in: attach, press and release at the point, detach ----
    assert.deepStrictEqual(await call({ type: 'TRUSTED_CLICK', x: 120, y: 340 }, { tab: { id: 5 } }), { ok: true });
    assert.deepStrictEqual(debugged, [['attach', 5, '1.3'], ['Input.dispatchMouseEvent', 5, 'mousePressed', 120, 340, 'left'],
        ['Input.dispatchMouseEvent', 5, 'mouseReleased', 120, 340, 'left'], ['detach', 5]]);
    debuggerFails = 'Another debugger is already attached to the tab';
    assert.deepStrictEqual(await call({ type: 'TRUSTED_CLICK', x: 1, y: 1 }, { tab: { id: 5 } }), { error: debuggerFails });
    assert.strictEqual(await call({ type: 'TRUSTED_CLICK', x: 1, y: 1 }, {}), undefined); // only for a tab's own overlay

    // ---- Discord commands ----
    messages = [{ id: id(60000), content: '!ss', author: {} }]; // sent before the first check: not a command
    assert.deepStrictEqual(await ask('good'), { commands: [] });
    assert.ok(requests[1].url.includes('/channels/42/messages') && requests[1].auth === 'Bot good');
    messages.push({ id: id(-1000), content: '!status', author: {} }, { id: id(-1001), content: 'Registered', author: { bot: true }, webhook_id: '1' });
    const [a, b] = await Promise.all([ask('good'), ask('good')]); // two tabs at once: the command goes to one
    assert.deepStrictEqual([...a.commands, ...b.commands], ['!status']);
    assert.deepStrictEqual(await ask('good'), { commands: [] }); // answered once only
    messages.push({ id: id(-1002), content: '!log', author: {} });
    assert.deepStrictEqual(await ask('good', false), { commands: ['!log'] }); // a tab in the background asks too
    // Chrome stops the idle worker; a command typed meanwhile still comes when it starts again a minute later
    messages.push({ id: id(-1003), content: '!ss', author: {} });
    const realNow = Date.now;
    Date.now = () => realNow() + 60000;
    startWorker();
    Date.now = realNow;
    assert.deepStrictEqual(await ask('good'), { commands: ['!ss'] });
    assert.deepStrictEqual(await ask('bad'), { error: 'the bot token is wrong' });
    assert.match((await ask('outsider')).error, /not in the webhook's server \(it is in 1\)/);
    assert.match((await ask('member')).error, /cannot read the webhook's channel \(Discord: Missing Access\)/);

    // ---- Screenshots ----
    tabs = { 5: { active: true, windowId: 2 }, 6: { active: false, windowId: 2 } };
    assert.deepStrictEqual(await call({ type: 'CAPTURE_TAB' }, { tab: { id: 5 } }), { dataUrl: 'data:image/jpeg;base64,AAAA' });
    // A tab behind, a missing permission, a window Chrome isn't drawing (waits forever): DevTools' screenshot instead
    debuggerFails = '';
    debugged.length = 0;
    const devTools = { dataUrl: 'data:image/jpeg;base64,BBBB' };
    assert.deepStrictEqual(await call({ type: 'CAPTURE_TAB' }, { tab: { id: 6 } }), devTools);
    assert.deepStrictEqual(debugged, [['attach', 6, '1.3'], ['Page.captureScreenshot', 6], ['detach', 6]]);
    capture = async () => { throw new Error("Either the '<all_urls>' or 'activeTab' permission is required."); };
    assert.deepStrictEqual(await call({ type: 'CAPTURE_TAB' }, { tab: { id: 5 } }), devTools);
    capture = () => new Promise(() => {});
    assert.deepStrictEqual(await call({ type: 'CAPTURE_TAB' }, { tab: { id: 5 } }), devTools);
    debuggerFails = 'Another debugger is already attached to the tab';
    assert.deepStrictEqual(await call({ type: 'CAPTURE_TAB' }, { tab: { id: 6 } }), { error: debuggerFails });
    await call({ type: 'ALLOW_SCREENSHOTS' }, { tab: { id: 5 } });
    assert.deepStrictEqual(created, ['chrome-extension://ffcs/overlay/allow-screenshots.html']);

    // ---- Relays: engine -> its own tab's overlay; overlay -> its own tab's engine; toolbar icon; shortcut ----
    tabMessages.length = 0;
    await call({ action: 'activityLog', log: { message: 'x' } }, { tab: { id: 5 } });
    await call({ action: 'automationStopped', reason: 'finished' }, { tab: { id: 6 } });
    await call({ type: 'RELAY_TO_CONTENT', payload: { action: 'start', config: {} } }, { tab: { id: 6 } });
    await call({ type: 'RELAY_TO_CONTENT', payload: { action: 'stop' } }, {}); // no tab: the active one
    onClicked({ id: 6 });
    onCommand('send-screenshot', { id: 5 });
    onCommand('something-else', { id: 5 });
    assert.deepStrictEqual(tabMessages.map(([tab, message]) => `${tab}:${message.action}`),
        ['5:activityLog', '6:automationStopped', '6:start', '5:stop', '6:toggle_overlay', '5:sendScreenshot']);

    console.log('background: all checks passed');
    process.exit(0); // without waiting for the screenshot time limits
})().catch(error => { console.error(error); process.exit(1); });
