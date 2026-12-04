// node test/run-mock.js: runs test/mock-vtop.html in headless Chrome and prints its results; exits 1 on a FAIL.
// A headless page counts as visible, so its timers aren't slowed the way a tab behind other windows is.
// CHROME=/path/to/chrome for another Chromium browser
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..');
const chromePath = process.env.CHROME || {
    darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    win32: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
}[process.platform] || 'google-chrome';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' };

// The page loads the overlay's ES module, which Chrome doesn't allow from file://, so it is served
const server = http.createServer((request, response) => {
    const file = path.join(root, decodeURIComponent(new URL(request.url, 'http://x').pathname));
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return response.writeHead(404).end();
    response.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(response);
});

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${server.address().port}/test/mock-vtop.html`;
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ffcs-mock-'));
    const chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', url]);
    const exited = new Promise(resolve => chrome.on('exit', resolve));
    const cleanUp = async () => {
        chrome.kill();
        await exited; // Chrome writes its profile until it is gone
        server.close();
        fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
    };

    try {
        // Chrome says where its DevTools endpoint is on stderr
        const port = await new Promise((resolve, reject) => {
            let said = '';
            chrome.stderr.on('data', chunk => {
                said += chunk;
                const found = said.match(/DevTools listening on ws:\/\/[^:]+:(\d+)\//);
                if (found) resolve(found[1]);
            });
            chrome.on('exit', () => reject(new Error(`Chrome exited: ${said.trim() || chromePath}`)));
        });
        const pages = await fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json());
        const socket = new WebSocket(pages.find(page => page.type === 'page').webSocketDebuggerUrl);
        await new Promise(resolve => socket.addEventListener('open', resolve));
        let id = 0;
        const evaluate = expression => new Promise(resolve => {
            const callId = ++id;
            const onMessage = event => {
                const message = JSON.parse(event.data);
                if (message.id !== callId) return;
                socket.removeEventListener('message', onMessage);
                resolve(message.result?.result?.value);
            };
            socket.addEventListener('message', onMessage);
            socket.send(JSON.stringify({ id: callId, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
        });

        // A few minutes; says how far it got every 15 s, gives up after ten
        let results;
        for (let second = 1, end = Date.now() + 600000; !(results = await evaluate('window.testResults')) && Date.now() < end; second++) {
            await sleep(1000);
            // A syntax error stops the page's script before it starts: say so now rather than after ten minutes
            if (second === 20 && await evaluate('typeof results') === 'undefined') {
                throw new Error('the test page\'s script never started: open it in a browser and look at the console (a syntax error?)');
            }
            if (second % 15 === 0) console.error(`  ${await evaluate('typeof results === "object" ? `${results.length} checks so far, last: ${results.at(-1) || "-"}` : "starting"')}`);
        }
        socket.close();
        if (!results) throw new Error('the page did not finish in 10 minutes');

        console.log(results.join('\n'));
        const failed = results.filter(line => line.startsWith('FAIL')).length;
        console.log(`\n${results.filter(line => line.startsWith('PASS')).length} passed, ${failed} failed`);
        process.exitCode = failed ? 1 : 0;
    } catch (error) {
        console.error(`mock-vtop: ${error.message}`);
        process.exitCode = 1;
    } finally {
        await cleanUp();
    }
})();
